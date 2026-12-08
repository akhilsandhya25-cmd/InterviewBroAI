import { createClient } from '@supabase/supabase-js';
import { validateVideoMagicBytes } from './security.js';
import {
  analyzeInterviewVideoWithGemini,
  sanitizeVideoPresenceOutput,
  VIDEO_OBSERVABLE_DISCLAIMER
} from './gemini.js';

export const VIDEO_TEMP_BUCKET = (process.env.SUPABASE_TEMP_VIDEO_BUCKET || 'interview-videos-temp').trim();
export const MAX_TEMP_VIDEO_BYTES = 25 * 1024 * 1024;
export const MAX_TEMP_VIDEO_DURATION_SECONDS = 315;
export const ALLOWED_VIDEO_MIME_TYPES = new Set(['video/webm', 'video/mp4']);

export function isVideoFeatureEnabled() {
  return (
    String(process.env.ENABLE_VIDEO_INTERVIEW || '').trim().toLowerCase() === 'true' ||
    String(process.env.VITE_ENABLE_VIDEO_INTERVIEW || '').trim().toLowerCase() === 'true'
  );
}

export function normalizeVideoMime(mimeType) {
  const clean = String(mimeType || '').toLowerCase().split(';')[0].trim();
  return ALLOWED_VIDEO_MIME_TYPES.has(clean) ? clean : '';
}

function sanitizePathSegment(val, fallback) {
  const clean = String(val || '').replace(/[^a-zA-Z0-9._-]/g, '');
  return clean || fallback;
}

/**
 * Enforces strict `${userId}/${sessionId}/${file}` storage ownership so candidates
 * cannot read, overwrite, or delete another user's temporary upload path (IDOR prevention).
 */
export function validateStorageOwnershipPath(storagePath, userId) {
  if (!storagePath || !userId || typeof storagePath !== 'string') {
    return { valid: false, reason: 'Missing storagePath or authenticated userId.' };
  }
  if (storagePath.includes('..') || storagePath.startsWith('/') || storagePath.includes('\\')) {
    return { valid: false, reason: 'Invalid storage path characters.' };
  }
  if (!/^[a-zA-Z0-9._/-]+$/.test(storagePath)) {
    return { valid: false, reason: 'Storage path contains disallowed characters.' };
  }
  const parts = storagePath.split('/');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    return { valid: false, reason: 'Storage path must match userId/sessionId/filename.' };
  }
  if (parts[0] !== String(userId)) {
    return { valid: false, reason: 'Storage path owner does not match authenticated candidate.' };
  }
  return {
    valid: true,
    userFolder: parts[0],
    sessionFolder: `${parts[0]}/${parts[1]}`,
    fileName: parts[2]
  };
}

export function createDefaultSupabaseStorageAdapter(supaUrl, serviceRoleKey, bucketName = VIDEO_TEMP_BUCKET) {
  if (!supaUrl || !serviceRoleKey) {
    throw new Error('SUPABASE_SERVICE_ROLE_MISSING');
  }
  const client = createClient(supaUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const bucket = client.storage.from(bucketName);

  return {
    bucketName,
    async createSignedUploadUrl(path) {
      const { data, error } = await bucket.createSignedUploadUrl(path);
      if (error) throw error;
      return data;
    },
    async download(path) {
      const { data, error } = await bucket.download(path);
      if (error) throw error;
      const arrayBuf = await data.arrayBuffer();
      return Buffer.from(arrayBuf);
    },
    async remove(paths) {
      const { data, error } = await bucket.remove(paths);
      if (error) throw error;
      return data;
    },
    async list(prefix = '', options = {}) {
      const { data, error } = await bucket.list(prefix, {
        limit: options.limit || 100,
        offset: options.offset || 0,
        sortBy: { column: 'name', order: 'asc' },
        search: options.search
      });
      if (error) throw error;
      return Array.isArray(data) ? data : [];
    }
  };
}

/**
 * Issues a short-lived signed upload URL scoped strictly to `${userId}/${sessionId}/clip-...`
 * in the private temporary bucket after verifying consent, MIME, size, and duration limits.
 */
export async function createSignedVideoUpload(params, deps = {}) {
  const { userId, sessionId, mimeType, fileSizeBytes, durationSeconds, consentGranted } = params || {};

  if (consentGranted !== true) {
    return {
      ok: false,
      status: 403,
      error: 'CONSENT_REQUIRED',
      message: 'Explicit user consent is required before issuing a temporary video upload URL.'
    };
  }

  const normalizedMime = normalizeVideoMime(mimeType);
  if (!normalizedMime) {
    return {
      ok: false,
      status: 400,
      error: 'UNSUPPORTED_VIDEO_TYPE',
      message: 'Only video/webm and video/mp4 recordings are allowed.'
    };
  }

  if (typeof fileSizeBytes !== 'number' || fileSizeBytes <= 0 || fileSizeBytes > MAX_TEMP_VIDEO_BYTES) {
    return {
      ok: false,
      status: 413,
      error: 'VIDEO_TOO_LARGE',
      message: 'Temporary video recording must be between 1 byte and 25 MB.'
    };
  }

  if (typeof durationSeconds !== 'number' || durationSeconds < 1 || durationSeconds > MAX_TEMP_VIDEO_DURATION_SECONDS) {
    return {
      ok: false,
      status: 400,
      error: 'INVALID_VIDEO_DURATION',
      message: `Temporary video duration must be between 1 and ${MAX_TEMP_VIDEO_DURATION_SECONDS} seconds.`
    };
  }

  const safeUser = sanitizePathSegment(userId, '');
  const safeSession = sanitizePathSegment(sessionId, `sess-${Date.now()}`);
  if (!safeUser) {
    return { ok: false, status: 401, error: 'UNAUTHORIZED', message: 'Valid user ID required.' };
  }

  const ext = normalizedMime === 'video/mp4' ? 'mp4' : 'webm';
  const storagePath = `${safeUser}/${safeSession}/clip-${Date.now()}.${ext}`;

  const storage =
    deps.storageAdapter ||
    createDefaultSupabaseStorageAdapter(deps.supaUrl, deps.serviceRoleKey, deps.bucketName || VIDEO_TEMP_BUCKET);

  const signed = await storage.createSignedUploadUrl(storagePath);
  if (!signed?.signedUrl) {
    throw new Error('Failed to create short-lived signed upload URL.');
  }

  return {
    ok: true,
    status: 200,
    signedUrl: signed.signedUrl,
    token: signed.token || null,
    storagePath,
    bucket: storage.bucketName || VIDEO_TEMP_BUCKET,
    expiresInSeconds: 120
  };
}

/**
 * Deletes an object from private storage and confirms via subsequent list check that it is gone.
 */
export async function deleteAndVerifySupabaseObject(storageAdapter, storagePath) {
  if (!storageAdapter || !storagePath) {
    return { deleted: false, verified: false };
  }

  const parts = storagePath.split('/');
  const fileName = parts[parts.length - 1];
  const folderPrefix = parts.slice(0, -1).join('/');

  try {
    await storageAdapter.remove([storagePath]);
    const remaining = await storageAdapter.list(folderPrefix, { limit: 100, search: fileName });
    const stillExists = Array.isArray(remaining) && remaining.some(item => item?.name === fileName);
    return {
      deleted: !stillExists,
      verified: !stillExists
    };
  } catch (err) {
    console.warn('[Video Storage Cleanup] Error removing/verifying temp object:', err.message);
    return { deleted: false, verified: false, error: err.message };
  }
}

/**
 * Recovers and deletes abandoned temporary video uploads older than `maxAgeMinutes`
 * using the supported Supabase Storage API (`list` pagination + batched `remove()` with retry
 * and failure logging). Strictly refuses to operate on any bucket other than `expectedBucket`.
 */
export async function cleanupExpiredVideoUploads(
  storageAdapter,
  {
    prefix = '',
    maxAgeMinutes = 15,
    nowMs = Date.now(),
    pageSize = 100,
    batchSize = 50,
    maxRetries = 2,
    maxPages = 200,
    expectedBucket = VIDEO_TEMP_BUCKET
  } = {}
) {
  if (!storageAdapter) {
    return {
      ok: false,
      bucket: expectedBucket,
      inspected: 0,
      expiredFound: 0,
      recentSkipped: 0,
      cleanedCount: 0,
      verifiedCount: 0,
      retriedCount: 0,
      failedPaths: [],
      errors: ['Storage adapter is unavailable.']
    };
  }

  if (storageAdapter.bucketName && expectedBucket && storageAdapter.bucketName !== expectedBucket) {
    const bucketErr = `Refusing cleanup on unexpected bucket "${storageAdapter.bucketName}" (expected "${expectedBucket}").`;
    console.error('[Video Cleanup Job]', bucketErr);
    return {
      ok: false,
      bucket: storageAdapter.bucketName,
      inspected: 0,
      expiredFound: 0,
      recentSkipped: 0,
      cleanedCount: 0,
      verifiedCount: 0,
      retriedCount: 0,
      failedPaths: [],
      errors: [bucketErr]
    };
  }

  const cutoffMs = nowMs - maxAgeMinutes * 60 * 1000;
  const expiredItems = [];
  const errors = [];
  let inspected = 0;
  let recentSkipped = 0;
  let truncated = false;

  async function collectFolder(folderPrefix) {
    const cleanPrefix = String(folderPrefix || '').replace(/^\/+|\/+$/g, '');
    let offset = 0;
    let pageCount = 0;

    while (pageCount < maxPages) {
      pageCount++;
      const entries = await storageAdapter.list(cleanPrefix, {
        limit: pageSize,
        offset
      });
      if (!Array.isArray(entries) || entries.length === 0) {
        break;
      }

      for (const entry of entries) {
        if (!entry?.name || entry.name === '.emptyFolderPlaceholder') continue;
        const fullPath = cleanPrefix ? `${cleanPrefix}/${entry.name}` : entry.name;
        const isFile = Boolean(entry.id || entry.metadata || /\.(webm|mp4)$/i.test(entry.name));
        if (isFile) {
          inspected++;
          const tsRaw = entry.updated_at || entry.created_at;
          const tsMs = tsRaw ? Date.parse(tsRaw) : NaN;
          if (Number.isFinite(tsMs) && tsMs <= cutoffMs) {
            expiredItems.push({
              path: fullPath,
              folder: cleanPrefix,
              fileName: entry.name
            });
          } else {
            recentSkipped++;
          }
        } else {
          await collectFolder(fullPath);
        }
      }

      if (entries.length < pageSize) {
        break;
      }
      if (pageCount >= maxPages) {
        truncated = true;
        const msg = `Pagination limit (${maxPages} pages x ${pageSize}) reached for prefix "${cleanPrefix || '/'}". Re-run cleanup to sweep remaining items.`;
        console.warn('[Video Cleanup Job]', msg);
        errors.push(msg);
        break;
      }
      offset += entries.length;
    }
  }

  try {
    await collectFolder(prefix);
  } catch (err) {
    console.error('[Video Cleanup Job] Listing error:', err?.message || err);
    errors.push(`Listing failed: ${err?.message || String(err)}`);
  }

  let cleanedCount = 0;
  let verifiedCount = 0;
  let retriedCount = 0;
  const failedPaths = [];

  async function verifyBatchAbsent(items) {
    const byFolder = new Map();
    for (const item of items) {
      if (!byFolder.has(item.folder)) byFolder.set(item.folder, []);
      byFolder.get(item.folder).push(item);
    }
    const remainingPaths = new Set();
    for (const [folder, folderItems] of byFolder.entries()) {
      try {
        let verifyOffset = 0;
        let verifyPages = 0;
        const foundNames = new Set();
        while (verifyPages < maxPages) {
          verifyPages++;
          const listed = await storageAdapter.list(folder, { limit: pageSize, offset: verifyOffset });
          if (!Array.isArray(listed) || listed.length === 0) break;
          for (const row of listed) {
            if (row?.name) foundNames.add(row.name);
          }
          if (listed.length < pageSize) break;
          verifyOffset += listed.length;
        }
        for (const item of folderItems) {
          if (foundNames.has(item.fileName)) {
            remainingPaths.add(item.path);
          }
        }
      } catch (verifyErr) {
        // Conservatively treat folder as unverified if verification list fails
        for (const item of folderItems) {
          remainingPaths.add(item.path);
        }
        errors.push(`Post-delete verification list failed for "${folder}": ${verifyErr?.message || String(verifyErr)}`);
      }
    }
    return remainingPaths;
  }

  for (let i = 0; i < expiredItems.length; i += batchSize) {
    const batch = expiredItems.slice(i, i + batchSize);
    let pending = [...batch];
    let attempt = 0;
    let lastBatchError = null;

    while (pending.length > 0 && attempt <= maxRetries) {
      if (attempt > 0) {
        retriedCount += pending.length;
      }
      try {
        await storageAdapter.remove(pending.map(item => item.path));
        const stillRemaining = await verifyBatchAbsent(pending);
        const removedThisAttempt = pending.filter(item => !stillRemaining.has(item.path));
        cleanedCount += removedThisAttempt.length;
        verifiedCount += removedThisAttempt.length;
        pending = pending.filter(item => stillRemaining.has(item.path));
        if (pending.length > 0) {
          lastBatchError = `Storage object(s) remained present after remove(): ${pending.map(p => p.path).join(', ')}`;
          console.warn('[Video Cleanup Job]', lastBatchError);
        }
      } catch (batchErr) {
        lastBatchError = batchErr?.message || String(batchErr);
        console.error(`[Video Cleanup Job] remove() batch attempt ${attempt + 1} failed:`, lastBatchError);
      }
      attempt++;
    }

    // If a batch still has failing items after batch retries, isolate single-item remove() so one bad key does not block valid deletions
    if (pending.length > 0) {
      for (const item of pending) {
        try {
          retriedCount++;
          await storageAdapter.remove([item.path]);
          const stillThere = await verifyBatchAbsent([item]);
          if (!stillThere.has(item.path)) {
            cleanedCount++;
            verifiedCount++;
          } else {
            const msg = lastBatchError || 'Object remained after isolated single-item remove()';
            console.error(`[Video Cleanup Job] Failed to remove "${item.path}": ${msg}`);
            failedPaths.push({ path: item.path, error: msg });
            errors.push(`${item.path}: ${msg}`);
          }
        } catch (singleErr) {
          const msg = singleErr?.message || String(singleErr);
          console.error(`[Video Cleanup Job] Failed to remove "${item.path}": ${msg}`);
          failedPaths.push({ path: item.path, error: msg });
          errors.push(`${item.path}: ${msg}`);
        }
      }
    }
  }

  return {
    ok: failedPaths.length === 0 && errors.length === 0,
    bucket: storageAdapter.bucketName || expectedBucket,
    inspected,
    expiredFound: expiredItems.length,
    recentSkipped,
    cleanedCount,
    verifiedCount,
    retriedCount,
    truncated,
    failedPaths,
    errors
  };
}

/**
 * Independent server-only scheduled cleanup entrypoint using SUPABASE_SERVICE_ROLE_KEY.
 * Sweeps the entire private `interview-videos-temp` bucket for abandoned objects >= maxAgeMinutes old.
 */
export async function runScheduledExpiredVideoCleanup(options = {}, deps = {}) {
  const targetBucket = (options.bucketName || VIDEO_TEMP_BUCKET).trim();
  if (targetBucket !== VIDEO_TEMP_BUCKET) {
    return {
      ok: false,
      status: 400,
      error: 'INVALID_TARGET_BUCKET',
      message: `Scheduled video cleanup only operates on "${VIDEO_TEMP_BUCKET}".`
    };
  }

  const supaUrl = (deps.supaUrl || process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const serviceRoleKey = (deps.serviceRoleKey || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

  if (!deps.storageAdapter && (!supaUrl || !serviceRoleKey)) {
    return {
      ok: false,
      status: 503,
      error: 'SERVICE_ROLE_KEY_MISSING',
      message: 'Server-side SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for scheduled Storage API cleanup.'
    };
  }

  const storage =
    deps.storageAdapter ||
    createDefaultSupabaseStorageAdapter(supaUrl, serviceRoleKey, targetBucket);

  const summary = await cleanupExpiredVideoUploads(storage, {
    prefix: '',
    maxAgeMinutes: options.maxAgeMinutes ?? 15,
    nowMs: options.nowMs ?? Date.now(),
    pageSize: options.pageSize ?? 100,
    batchSize: options.batchSize ?? 50,
    maxRetries: options.maxRetries ?? 2,
    maxPages: options.maxPages ?? 200,
    expectedBucket: targetBucket
  });

  return {
    ok: summary.ok,
    status: summary.ok ? 200 : 207,
    ...summary
  };
}

/**
 * Downloads a consented temporary video upload, validates magic bytes & size,
 * runs observable-only Gemini analysis, and performs VERIFIED deletion on BOTH
 * Supabase Storage and Gemini Files API across success AND failure paths.
 */
export async function processAndCleanupTemporaryVideo(params, deps = {}) {
  const {
    userId,
    sessionId,
    storagePath,
    mimeType,
    durationSeconds = 0,
    consentGranted,
    role = 'Candidate',
    localMetrics = null
  } = params || {};

  if (consentGranted !== true) {
    return {
      ok: false,
      status: 403,
      error: 'CONSENT_REQUIRED',
      message: 'Explicit consent is required to analyze a temporary video recording.',
      cleanupVerified: true,
      videoPresence: sanitizeVideoPresenceOutput(null, localMetrics, {
        status: 'skipped',
        analysisMethod: 'none',
        reason: 'Video analysis skipped because consent was not provided.',
        durationSeconds,
        cleanupVerified: true
      })
    };
  }

  const ownership = validateStorageOwnershipPath(storagePath, userId);
  if (!ownership.valid) {
    return {
      ok: false,
      status: 403,
      error: 'FORBIDDEN_STORAGE_PATH',
      message: ownership.reason || 'Access denied for this temporary storage path.',
      cleanupVerified: false
    };
  }

  const normalizedMime = normalizeVideoMime(mimeType);
  if (!normalizedMime) {
    return {
      ok: false,
      status: 400,
      error: 'UNSUPPORTED_VIDEO_TYPE',
      message: 'Unsupported temporary video format.',
      cleanupVerified: false
    };
  }

  const storage =
    deps.storageAdapter ||
    createDefaultSupabaseStorageAdapter(deps.supaUrl, deps.serviceRoleKey, deps.bucketName || VIDEO_TEMP_BUCKET);
  const analyzeFn = deps.analyzeWithGemini || analyzeInterviewVideoWithGemini;

  let storageCleanup = { deleted: false, verified: false };
  let geminiCleanup = { deleted: true, verified: true };
  let expiredCleanup = { inspected: 0, cleanedCount: 0, verifiedCount: 0 };
  let result = null;

  try {
    const buffer = await storage.download(storagePath);
    const sigCheck = validateVideoMagicBytes(buffer, normalizedMime, MAX_TEMP_VIDEO_BYTES);
    if (!sigCheck.valid) {
      result = {
        ok: false,
        status: sigCheck.error === 'VIDEO_TOO_LARGE' ? 413 : 400,
        error: sigCheck.error,
        message: sigCheck.message,
        videoPresence: sanitizeVideoPresenceOutput(null, localMetrics, {
          status: localMetrics ? 'local_only' : 'failed',
          analysisMethod: localMetrics ? 'local_checks' : 'none',
          reason: sigCheck.message,
          durationSeconds
        })
      };
    } else {
      const analysisResult = await analyzeFn(
        {
          buffer,
          mimeType: normalizedMime,
          role,
          durationSeconds,
          localMetrics: {
            ...(localMetrics || {}),
            fileSizeBytes: buffer.length,
            durationSeconds
          }
        },
        deps.geminiDeps || {}
      );

      geminiCleanup = analysisResult?.geminiCleanup || { deleted: true, verified: true };

      result = {
        ok: true,
        status: 200,
        videoPresence: {
          ...(analysisResult.report || {}),
          disclaimer: VIDEO_OBSERVABLE_DISCLAIMER
        }
      };
    }
  } catch (err) {
    if (err && typeof err === 'object' && err.geminiCleanup) {
      geminiCleanup = err.geminiCleanup;
    }
    result = {
      ok: false,
      status: err?.code === 'AI_TIMEOUT' || err?.name === 'AbortError' ? 504 : 500,
      error: err?.code || 'VIDEO_ANALYSIS_FAILED',
      message: err?.message || 'Temporary video analysis failed.',
      videoPresence: sanitizeVideoPresenceOutput(null, localMetrics, {
        status: localMetrics ? 'local_only' : 'failed',
        analysisMethod: localMetrics ? 'local_checks' : 'none',
        reason: err?.message || 'Cloud video analysis failed; temporary recording cleaned up.',
        durationSeconds
      })
    };
  } finally {
    storageCleanup = await deleteAndVerifySupabaseObject(storage, storagePath);
    expiredCleanup = await cleanupExpiredVideoUploads(storage, {
      prefix: ownership.userFolder,
      maxAgeMinutes: deps.expiredMaxAgeMinutes ?? 15,
      nowMs: deps.nowMs ?? Date.now()
    });
  }

  const verifiedAll = Boolean(storageCleanup.verified && geminiCleanup.verified);
  if (result?.videoPresence) {
    result.videoPresence.cleanupVerified = verifiedAll;
  }

  return {
    ...result,
    cleanupVerified: verifiedAll,
    storageCleanup,
    geminiCleanup,
    expiredCleanup
  };
}
