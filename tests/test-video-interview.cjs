const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

async function loadEsm(relPath) {
  return import(pathToFileURL(path.resolve(__dirname, '..', relPath)).href);
}

function createMockStorageAdapter() {
  const files = new Map();

  return {
    files,
    bucketName: 'interview-videos-temp',
    putDirect(storagePath, buffer, createdAtIso = new Date().toISOString()) {
      files.set(storagePath, {
        buffer,
        created_at: createdAtIso,
        updated_at: createdAtIso
      });
    },
    async createSignedUploadUrl(storagePath) {
      return {
        signedUrl: `https://mock-storage.local/upload/${storagePath}?token=short-lived`,
        token: 'short-lived'
      };
    },
    async download(storagePath) {
      const entry = files.get(storagePath);
      if (!entry) throw new Error(`Object not found: ${storagePath}`);
      return entry.buffer;
    },
    async remove(paths) {
      for (const p of paths) {
        files.delete(p);
      }
      return paths.map(name => ({ name }));
    },
    async list(prefix = '', options = {}) {
      const cleanPrefix = String(prefix || '').replace(/^\/+|\/+$/g, '');
      const results = [];
      const seenFolders = new Set();

      const sortedKeys = Array.from(files.keys()).sort();
      for (const fullPath of sortedKeys) {
        const entry = files.get(fullPath);
        let rest = fullPath;
        if (cleanPrefix) {
          if (!fullPath.startsWith(cleanPrefix + '/')) continue;
          rest = fullPath.slice(cleanPrefix.length + 1);
        }
        const parts = rest.split('/');
        if (parts.length === 1) {
          if (!options.search || parts[0].includes(options.search)) {
            results.push({
              name: parts[0],
              id: fullPath,
              created_at: entry.created_at,
              updated_at: entry.updated_at,
              metadata: { size: entry.buffer.length }
            });
          }
        } else if (parts[0] && !seenFolders.has(parts[0]) && !options.search) {
          seenFolders.add(parts[0]);
          results.push({ name: parts[0], id: null });
        }
      }
      const offset = Number(options.offset || 0);
      const limit = Number(options.limit || 100);
      return results.slice(offset, offset + limit);
    }
  };
}

function createMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    headersSent: false,
    setHeader(k, v) { this.headers[k] = v; },
    getHeader(k) { return this.headers[k]; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; this.headersSent = true; return this; },
    end() { this.headersSent = true; return this; }
  };
  return res;
}

async function runTests() {
  let passed = 0;
  function check(name, fn) {
    return Promise.resolve()
      .then(fn)
      .then(() => {
        passed++;
        console.log(`PASS: ${name}`);
      });
  }

  const security = await loadEsm('api/_lib/security.js');
  const gemini = await loadEsm('api/_lib/gemini.js');
  const videoAnalysis = await loadEsm('api/_lib/videoAnalysis.js');
  const handlerMod = await loadEsm('api/index.js');
  const handler = handlerMod.default;

  const validWebmBuffer = Buffer.from([
    0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0x01, 0x00, 0x00, 0x00
  ]);
  const validMp4Buffer = Buffer.from([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0x00, 0x00, 0x00, 0x00
  ]);
  const fakePngBuffer = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52
  ]);

  await check('1. Feature flag defaults off and honors ENABLE_VIDEO_INTERVIEW=true', () => {
    const prevA = process.env.ENABLE_VIDEO_INTERVIEW;
    const prevB = process.env.VITE_ENABLE_VIDEO_INTERVIEW;
    delete process.env.ENABLE_VIDEO_INTERVIEW;
    delete process.env.VITE_ENABLE_VIDEO_INTERVIEW;
    assert.strictEqual(videoAnalysis.isVideoFeatureEnabled(), false);
    process.env.ENABLE_VIDEO_INTERVIEW = 'true';
    assert.strictEqual(videoAnalysis.isVideoFeatureEnabled(), true);
    if (prevA === undefined) delete process.env.ENABLE_VIDEO_INTERVIEW; else process.env.ENABLE_VIDEO_INTERVIEW = prevA;
    if (prevB === undefined) delete process.env.VITE_ENABLE_VIDEO_INTERVIEW; else process.env.VITE_ENABLE_VIDEO_INTERVIEW = prevB;
  });

  await check('2. Unified API rejects video routes with 403 FEATURE_DISABLED when flag is off', async () => {
    const prev = process.env.ENABLE_VIDEO_INTERVIEW;
    delete process.env.ENABLE_VIDEO_INTERVIEW;
    delete process.env.VITE_ENABLE_VIDEO_INTERVIEW;
    const req = {
      method: 'POST',
      url: '/api/video/upload-url',
      headers: { host: 'localhost:3000', origin: 'http://localhost:5173' }
    };
    const res = createMockRes();
    await handler(req, res);
    assert.strictEqual(res.statusCode, 403);
    assert.strictEqual(res.body.error, 'FEATURE_DISABLED');
    if (prev !== undefined) process.env.ENABLE_VIDEO_INTERVIEW = prev;
  });

  await check('3. Unified API rejects unauthenticated video upload/analyze requests with 401', async () => {
    const prevFlag = process.env.ENABLE_VIDEO_INTERVIEW;
    process.env.ENABLE_VIDEO_INTERVIEW = 'true';
    for (const url of ['/api/video/upload-url', '/api/video/analyze']) {
      const req = {
        method: 'POST',
        url,
        headers: { host: 'localhost:3000', origin: 'http://localhost:5173' }
      };
      const res = createMockRes();
      await handler(req, res);
      assert.strictEqual(res.statusCode, 401, `${url} should return 401`);
      assert.strictEqual(res.body.error, 'UNAUTHORIZED');
    }
    if (prevFlag === undefined) delete process.env.ENABLE_VIDEO_INTERVIEW; else process.env.ENABLE_VIDEO_INTERVIEW = prevFlag;
  });

  await check('4. Magic byte & size validation rejects fake binary and oversized payloads', () => {
    assert.strictEqual(security.validateVideoMagicBytes(validWebmBuffer, 'video/webm').valid, true);
    assert.strictEqual(security.validateVideoMagicBytes(validMp4Buffer, 'video/mp4').valid, true);

    const fakeCheck = security.validateVideoMagicBytes(fakePngBuffer, 'video/webm');
    assert.strictEqual(fakeCheck.valid, false);
    assert.strictEqual(fakeCheck.error, 'INVALID_VIDEO_SIGNATURE');

    const tooLarge = security.validateVideoMagicBytes(validWebmBuffer, 'video/webm', 8);
    assert.strictEqual(tooLarge.valid, false);
    assert.strictEqual(tooLarge.error, 'VIDEO_TOO_LARGE');
  });

  await check('5. Signed upload creation requires consent, allowed mime, valid size & duration', async () => {
    const mockStorage = createMockStorageAdapter();
    const denied = await videoAnalysis.createSignedVideoUpload(
      { userId: 'usr-1', sessionId: 'sess-1', mimeType: 'video/webm', fileSizeBytes: 1024, durationSeconds: 30, consentGranted: false },
      { storageAdapter: mockStorage }
    );
    assert.strictEqual(denied.ok, false);
    assert.strictEqual(denied.error, 'CONSENT_REQUIRED');

    const badMime = await videoAnalysis.createSignedVideoUpload(
      { userId: 'usr-1', sessionId: 'sess-1', mimeType: 'image/png', fileSizeBytes: 1024, durationSeconds: 30, consentGranted: true },
      { storageAdapter: mockStorage }
    );
    assert.strictEqual(badMime.ok, false);
    assert.strictEqual(badMime.error, 'UNSUPPORTED_VIDEO_TYPE');

    const allowed = await videoAnalysis.createSignedVideoUpload(
      { userId: 'usr-1', sessionId: 'sess-1', mimeType: 'video/webm', fileSizeBytes: 10240, durationSeconds: 45, consentGranted: true },
      { storageAdapter: mockStorage }
    );
    assert.strictEqual(allowed.ok, true);
    assert.ok(allowed.storagePath.startsWith('usr-1/sess-1/clip-'));
    assert.strictEqual(allowed.bucket, 'interview-videos-temp');
  });

  await check('6. Ownership path check blocks cross-user IDOR and path traversal', async () => {
    const mockStorage = createMockStorageAdapter();
    assert.strictEqual(videoAnalysis.validateStorageOwnershipPath('../usr-2/sess/a.webm', 'usr-1').valid, false);
    assert.strictEqual(videoAnalysis.validateStorageOwnershipPath('usr-2/sess/a.webm', 'usr-1').valid, false);
    assert.strictEqual(videoAnalysis.validateStorageOwnershipPath('usr-1/sess/a.webm', 'usr-1').valid, true);

    const idorResult = await videoAnalysis.processAndCleanupTemporaryVideo(
      {
        userId: 'usr-1',
        sessionId: 'sess-1',
        storagePath: 'usr-2/sess-99/secret.webm',
        mimeType: 'video/webm',
        durationSeconds: 30,
        consentGranted: true
      },
      { storageAdapter: mockStorage }
    );
    assert.strictEqual(idorResult.ok, false);
    assert.strictEqual(idorResult.status, 403);
    assert.strictEqual(idorResult.error, 'FORBIDDEN_STORAGE_PATH');
  });

  await check('7. End-to-end mocked video analysis deletes & verifies Supabase + Gemini temp files AND sweeps expired uploads', async () => {
    const mockStorage = createMockStorageAdapter();
    const now = Date.now();
    const staleIso = new Date(now - 25 * 60 * 1000).toISOString();
    const freshIso = new Date(now - 2 * 60 * 1000).toISOString();

    const activePath = 'usr-1/sess-active/clip-1.webm';
    const staleAbandonedPath = 'usr-1/sess-abandoned/stale.webm';
    const recentSiblingPath = 'usr-1/sess-other/recent.webm';
    const otherUserPath = 'usr-2/sess-other/clip.webm';

    mockStorage.putDirect(activePath, validWebmBuffer, freshIso);
    mockStorage.putDirect(staleAbandonedPath, validWebmBuffer, staleIso);
    mockStorage.putDirect(recentSiblingPath, validWebmBuffer, freshIso);
    mockStorage.putDirect(otherUserPath, validWebmBuffer, staleIso);

    const geminiTempFiles = new Set();

    const result = await videoAnalysis.processAndCleanupTemporaryVideo(
      {
        userId: 'usr-1',
        sessionId: 'sess-active',
        storagePath: activePath,
        mimeType: 'video/webm',
        durationSeconds: 42,
        consentGranted: true,
        role: 'Software Engineer',
        localMetrics: { framingScore: 84, lightingScore: 80, audioVideoClarityScore: 82 }
      },
      {
        storageAdapter: mockStorage,
        nowMs: now,
        geminiDeps: {
          apiKey: 'mock-key',
          uploadFile: async () => {
            const name = 'files/mock-video-123';
            geminiTempFiles.add(name);
            return { name, uri: `https://generativelanguage.googleapis.com/v1beta/${name}` };
          },
          waitForActive: async () => ({ state: 'ACTIVE' }),
          generateFromVideo: async () => JSON.stringify({
            framingScore: 88,
            lightingScore: 82,
            audioVideoClarityScore: 85,
            observations: [
              'Upper body and face stayed centered in the webcam frame.',
              'Candidate looks anxious and dishonest.' // must be stripped by sanitizer!
            ],
            recommendations: [
              'Add soft front fill lighting to reduce screen reflection.',
              'This eye contact predicts job performance success.' // must be stripped!
            ]
          }),
          deleteAndVerify: async (name) => {
            geminiTempFiles.delete(name);
            return { deleted: true, verified: !geminiTempFiles.has(name) };
          }
        }
      }
    );

    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.cleanupVerified, true);
    assert.strictEqual(result.videoPresence.cleanupVerified, true);
    assert.strictEqual(result.videoPresence.metrics.framingScore, 88);
    assert.strictEqual(mockStorage.files.has(activePath), false, 'Active temp clip must be deleted');
    assert.strictEqual(mockStorage.files.has(staleAbandonedPath), false, 'Expired >15m upload must be swept');
    assert.strictEqual(mockStorage.files.has(recentSiblingPath), true, 'Recent <15m sibling upload must stay');
    assert.strictEqual(mockStorage.files.has(otherUserPath), true, 'Other user bucket objects must not be touched');
    assert.strictEqual(geminiTempFiles.size, 0, 'Gemini temp file must be removed and verified absent');

    const obsJoined = result.videoPresence.observations.join(' ').toLowerCase();
    const recJoined = result.videoPresence.recommendations.join(' ').toLowerCase();
    assert.strictEqual(obsJoined.includes('anxious') || obsJoined.includes('dishonest'), false);
    assert.strictEqual(recJoined.includes('job performance'), false);
  });

  await check('8. Forced Gemini failure STILL performs verified deletion on both Gemini and Supabase Storage', async () => {
    const mockStorage = createMockStorageAdapter();
    const activePath = 'usr-1/sess-fail/clip-fail.webm';
    mockStorage.putDirect(activePath, validWebmBuffer);
    const geminiTempFiles = new Set();

    const result = await videoAnalysis.processAndCleanupTemporaryVideo(
      {
        userId: 'usr-1',
        sessionId: 'sess-fail',
        storagePath: activePath,
        mimeType: 'video/webm',
        durationSeconds: 20,
        consentGranted: true,
        localMetrics: { framingScore: 76, lightingScore: 74, audioVideoClarityScore: 78 }
      },
      {
        storageAdapter: mockStorage,
        geminiDeps: {
          apiKey: 'mock-key',
          uploadFile: async () => {
            const name = 'files/mock-video-fail';
            geminiTempFiles.add(name);
            return { name, uri: `https://generativelanguage.googleapis.com/v1beta/${name}` };
          },
          waitForActive: async () => ({ state: 'ACTIVE' }),
          generateFromVideo: async () => {
            throw new Error('GEMINI_FORCED_PROCESSING_ERROR');
          },
          deleteAndVerify: async (name) => {
            geminiTempFiles.delete(name);
            return { deleted: true, verified: !geminiTempFiles.has(name) };
          }
        }
      }
    );

    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.cleanupVerified, true, 'Cleanup must be verified even on failure');
    assert.strictEqual(result.videoPresence.cleanupVerified, true);
    assert.strictEqual(result.videoPresence.status, 'local_only');
    assert.strictEqual(mockStorage.files.has(activePath), false, 'Supabase temp video must be deleted on error');
    assert.strictEqual(geminiTempFiles.size, 0, 'Gemini temp file must be deleted on error');
  });

  await check('9. UI defaults, consent checkbox, separated report UI, and non-destructive SQL migration checks', () => {
    const setupSrc = fs.readFileSync(path.resolve(__dirname, '../client/src/pages/InterviewSetup.tsx'), 'utf8');
    const roomSrc = fs.readFileSync(path.resolve(__dirname, '../client/src/pages/InterviewRoom.tsx'), 'utf8');
    const reportSrc = fs.readFileSync(path.resolve(__dirname, '../client/src/pages/FeedbackReport.tsx'), 'utf8');
    const storageSrc = fs.readFileSync(path.resolve(__dirname, '../client/src/services/storage.ts'), 'utf8');
    const sqlSrc = fs.readFileSync(path.resolve(__dirname, '../supabase/migrations/008_temp_video_storage_rls.sql'), 'utf8');

    assert.ok(setupSrc.includes("useState<InterviewDeliveryMode>('voice_only')"), 'Voice-only must remain default mode');
    assert.ok(setupSrc.includes('FEATURE_FLAGS.videoInterviewIntelligence'), 'Video mode option must be behind feature flag');
    assert.ok(setupSrc.includes('videoUploadConsent: false'), 'Initial config must not pre-grant upload consent');
    assert.ok(roomSrc.includes('useState<boolean>(() => !isVideo)'), 'Video mode must require preflight check');
    assert.ok(roomSrc.includes('const [consentAcknowledged, setConsentAcknowledged] = useState<boolean>(false)'), 'Video consent checkbox must start unchecked');
    assert.ok(reportSrc.includes('data-testid="video-presence-section"'), 'FeedbackReport must include Video Presence section');
    assert.ok(reportSrc.includes('Answer Quality Score') && reportSrc.includes('Voice & Speech Fluency'), 'Report must separate answer, voice, and video sections');
    assert.ok(storageSrc.includes('videoPresence: reportToSave.videoPresence || null'), 'Storage sync must persist videoPresence inside pillars JSONB');
    assert.ok(sqlSrc.includes('public, file_size_limit, allowed_mime_types') && sqlSrc.includes('false') && sqlSrc.includes('auth.uid()::text'), 'SQL migration must provision private bucket + strict folder RLS');
  });

  await check('10. Timeout (AI_TIMEOUT) deletes & verifies temp files AND unverified Gemini deletion reports cleanupVerified=false', async () => {
    const mockStorage = createMockStorageAdapter();
    const timeoutPath = 'usr-1/sess-timeout/clip-timeout.webm';
    mockStorage.putDirect(timeoutPath, validWebmBuffer);
    const geminiTempFiles = new Set();

    const timeoutRes = await videoAnalysis.processAndCleanupTemporaryVideo(
      {
        userId: 'usr-1',
        sessionId: 'sess-timeout',
        storagePath: timeoutPath,
        mimeType: 'video/webm',
        durationSeconds: 30,
        consentGranted: true
      },
      {
        storageAdapter: mockStorage,
        geminiDeps: {
          apiKey: 'mock-key',
          uploadFile: async () => {
            const name = 'files/mock-timeout';
            geminiTempFiles.add(name);
            return { name, uri: `https://generativelanguage.googleapis.com/v1beta/${name}` };
          },
          waitForActive: async () => {
            const err = new Error('Timed out before ACTIVE');
            err.code = 'AI_TIMEOUT';
            throw err;
          },
          deleteAndVerify: async (name) => {
            geminiTempFiles.delete(name);
            return { deleted: true, verified: !geminiTempFiles.has(name) };
          }
        }
      }
    );

    assert.strictEqual(timeoutRes.ok, false);
    assert.strictEqual(timeoutRes.status, 504);
    assert.strictEqual(timeoutRes.cleanupVerified, true);
    assert.strictEqual(mockStorage.files.has(timeoutPath), false);
    assert.strictEqual(geminiTempFiles.size, 0);

    // Negative test: when Gemini delete fails verification, cleanupVerified MUST report false
    const unverifiedPath = 'usr-1/sess-unver/clip-unver.webm';
    mockStorage.putDirect(unverifiedPath, validWebmBuffer);
    const unverifiedRes = await videoAnalysis.processAndCleanupTemporaryVideo(
      {
        userId: 'usr-1',
        sessionId: 'sess-unver',
        storagePath: unverifiedPath,
        mimeType: 'video/webm',
        durationSeconds: 15,
        consentGranted: true
      },
      {
        storageAdapter: mockStorage,
        geminiDeps: {
          apiKey: 'mock-key',
          uploadFile: async () => ({ name: 'files/stuck-file', uri: 'https://example.invalid/stuck' }),
          waitForActive: async () => { throw new Error('boom'); },
          deleteAndVerify: async () => ({ deleted: false, verified: false })
        }
      }
    );
    assert.strictEqual(unverifiedRes.ok, false);
    assert.strictEqual(unverifiedRes.cleanupVerified, false, 'Must NOT claim cleanupVerified=true if Gemini delete failed');
    assert.strictEqual(mockStorage.files.has(unverifiedPath), false, 'Supabase storage clip must still be deleted');
  });

  await check('11. Voice-only interviews, production feature flags, and existing storage policies remain untouched', () => {
    const contextSrc = fs.readFileSync(path.resolve(__dirname, '../client/src/context/InterviewContext.tsx'), 'utf8');
    const reportSrc = fs.readFileSync(path.resolve(__dirname, '../client/src/pages/FeedbackReport.tsx'), 'utf8');
    const sqlSrc = fs.readFileSync(path.resolve(__dirname, '../supabase/migrations/008_temp_video_storage_rls.sql'), 'utf8');
    const envExample = fs.readFileSync(path.resolve(__dirname, '../.env.example'), 'utf8');
    const clientEnvExample = fs.readFileSync(path.resolve(__dirname, '../client/.env.example'), 'utf8');

    assert.ok(contextSrc.includes("if (session.config.mode === 'video')"), 'Video post-processing must run ONLY in video mode');
    assert.ok(reportSrc.includes('{report.videoPresence && ('), 'Voice-only reports without videoPresence must not render video section');
    const sqlWithoutComments = sqlSrc.replace(/--.*$/gm, '');
    assert.strictEqual(sqlWithoutComments.includes('academy-videos'), false, 'Migration 008 SQL statements must not touch academy-videos');
    assert.ok(sqlSrc.includes("bucket_id = 'interview-videos-temp'"), 'Migration 008 policies must scope strictly to interview-videos-temp');
    assert.strictEqual(/DELETE\s+FROM\s+storage\.objects/i.test(sqlSrc), false, 'Migration 008 must NOT directly delete from storage.objects');
    assert.ok(envExample.includes('ENABLE_VIDEO_INTERVIEW=false') && clientEnvExample.includes('VITE_ENABLE_VIDEO_INTERVIEW=false'));
  });

  await check('12. Scheduled cleanup sweeps expired uploads across pages/batches, keeps recent uploads, refuses other buckets, and requires CRON_SECRET', async () => {
    const prevCron = process.env.CRON_SECRET;
    process.env.CRON_SECRET = 'test-cron-secret-value';

    const unauthReq = {
      method: 'POST',
      url: '/api/video/cleanup',
      headers: { host: 'localhost:3000', origin: 'http://localhost:5173', authorization: 'Bearer wrong-secret' }
    };
    const unauthRes = createMockRes();
    await handler(unauthReq, unauthRes);
    assert.strictEqual(unauthRes.statusCode, 401);
    assert.strictEqual(unauthRes.body.error, 'UNAUTHORIZED');
    if (prevCron === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = prevCron;

    // Must refuse operating on any bucket other than interview-videos-temp
    const otherBucketAdapter = createMockStorageAdapter();
    otherBucketAdapter.bucketName = 'academy-videos';
    otherBucketAdapter.putDirect('u1/s1/keep.webm', validWebmBuffer, new Date(Date.now() - 60 * 60 * 1000).toISOString());
    const wrongBucketRes = await videoAnalysis.cleanupExpiredVideoUploads(otherBucketAdapter, {
      prefix: '',
      maxAgeMinutes: 15
    });
    assert.strictEqual(wrongBucketRes.ok, false);
    assert.strictEqual(otherBucketAdapter.files.size, 1, 'Objects in other buckets must NEVER be deleted');

    const mockStorage = createMockStorageAdapter();
    const now = Date.now();
    const expiredIso = new Date(now - 20 * 60 * 1000).toISOString();
    const recentIso = new Date(now - 5 * 60 * 1000).toISOString();

    // Seed 5 expired uploads across 3 users (forces pagination with pageSize=2 and multi-batch remove with batchSize=2)
    mockStorage.putDirect('u1/s1/old-1.webm', validWebmBuffer, expiredIso);
    mockStorage.putDirect('u1/s1/old-2.webm', validWebmBuffer, expiredIso);
    mockStorage.putDirect('u1/s2/old-3.webm', validWebmBuffer, expiredIso);
    mockStorage.putDirect('u2/s1/old-4.mp4', validMp4Buffer, expiredIso);
    mockStorage.putDirect('u3/s1/old-5.webm', validWebmBuffer, expiredIso);
    // Recent < 15 min uploads must remain untouched
    mockStorage.putDirect('u1/s3/fresh-1.webm', validWebmBuffer, recentIso);
    mockStorage.putDirect('u3/s2/fresh-2.mp4', validMp4Buffer, recentIso);

    const removeBatches = [];
    const origRemove = mockStorage.remove.bind(mockStorage);
    mockStorage.remove = async (paths) => {
      removeBatches.push(paths);
      return origRemove(paths);
    };

    const res = await videoAnalysis.runScheduledExpiredVideoCleanup(
      { maxAgeMinutes: 15, nowMs: now, pageSize: 2, batchSize: 2, maxRetries: 1 },
      { storageAdapter: mockStorage }
    );

    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.expiredFound, 5);
    assert.strictEqual(res.recentSkipped, 2);
    assert.strictEqual(res.cleanedCount, 5);
    assert.strictEqual(res.verifiedCount, 5);
    assert.strictEqual(res.failedPaths.length, 0);
    assert.ok(removeBatches.length >= 3, 'Should issue multiple batches for batchSize=2 over 5 files');
    assert.strictEqual(mockStorage.files.has('u1/s3/fresh-1.webm'), true);
    assert.strictEqual(mockStorage.files.has('u3/s2/fresh-2.mp4'), true);
    assert.strictEqual(mockStorage.files.size, 2);
  });

  await check('13. Cleanup retries failed removals, isolates bad keys without blocking valid deletions, and recovers cleanly on retry run', async () => {
    const mockStorage = createMockStorageAdapter();
    const now = Date.now();
    const expiredIso = new Date(now - 30 * 60 * 1000).toISOString();

    mockStorage.putDirect('u1/s1/good-a.webm', validWebmBuffer, expiredIso);
    mockStorage.putDirect('u1/s1/stuck-b.webm', validWebmBuffer, expiredIso);
    mockStorage.putDirect('u1/s1/good-c.webm', validWebmBuffer, expiredIso);

    let failStuck = true;
    let firstBatchThrow = true;
    const origRemove = mockStorage.remove.bind(mockStorage);

    mockStorage.remove = async (paths) => {
      if (firstBatchThrow) {
        firstBatchThrow = false;
        throw new Error('Transient 503 storage error');
      }
      if (failStuck && paths.includes('u1/s1/stuck-b.webm')) {
        throw new Error('Persistent object lock error on stuck-b');
      }
      return origRemove(paths);
    };

    // Run 1: batch retries, falls back to isolated single-item remove, cleans good-a & good-c, reports stuck-b failed
    const run1 = await videoAnalysis.runScheduledExpiredVideoCleanup(
      { maxAgeMinutes: 15, nowMs: now, batchSize: 10, maxRetries: 1 },
      { storageAdapter: mockStorage }
    );

    assert.strictEqual(run1.ok, false);
    assert.strictEqual(run1.cleanedCount, 2, 'Valid expired files must still be cleaned when one item fails');
    assert.strictEqual(run1.verifiedCount, 2);
    assert.ok(run1.retriedCount > 0, 'Must record retry attempts');
    assert.strictEqual(run1.failedPaths.length, 1);
    assert.strictEqual(run1.failedPaths[0].path, 'u1/s1/stuck-b.webm');
    assert.strictEqual(mockStorage.files.has('u1/s1/good-a.webm'), false);
    assert.strictEqual(mockStorage.files.has('u1/s1/good-c.webm'), false);
    assert.strictEqual(mockStorage.files.has('u1/s1/stuck-b.webm'), true);

    // Run 2 (idempotent retry once lock clears): cleans remaining stuck-b cleanly
    failStuck = false;
    const run2 = await videoAnalysis.runScheduledExpiredVideoCleanup(
      { maxAgeMinutes: 15, nowMs: now, batchSize: 10, maxRetries: 1 },
      { storageAdapter: mockStorage }
    );

    assert.strictEqual(run2.ok, true);
    assert.strictEqual(run2.expiredFound, 1);
    assert.strictEqual(run2.cleanedCount, 1);
    assert.strictEqual(run2.verifiedCount, 1);
    assert.strictEqual(run2.failedPaths.length, 0);
    assert.strictEqual(mockStorage.files.size, 0);
  });

  console.log(`\nALL VIDEO INTERVIEW TESTS PASSED: ${passed}/13`);
}

runTests().catch(err => {
  console.error('VIDEO INTERVIEW TEST FAILED:', err);
  process.exit(1);
});
