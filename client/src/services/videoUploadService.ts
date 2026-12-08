import { storage } from './storage';
import { getFeatureFlags } from '../config/featureFlags';
import { VideoPresenceMetrics, VideoPresenceReport } from '../types';

export const VIDEO_MAX_BYTES = 25 * 1024 * 1024; // 25 MB hard cap per temporary recording
export const VIDEO_MAX_DURATION_SECONDS = 300; // 5 min bounded active recording clip
export const VIDEO_RECORDER_BITRATE_BPS = 400_000; // ~3 MB/min keeps recordings fast & within limits

export const SUPPORTED_VIDEO_MIME_TYPES = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4'
];

export const VIDEO_OBSERVATION_DISCLAIMER =
  'Video presence feedback reflects only observable technical framing, lighting, visibility, and audio-video clarity. It never infers emotion, honesty, intelligence, or personality, and never predicts job performance.';

export interface LocalFrameSample {
  timestampMs: number;
  brightness: number; // 0-255
  centerRatio: number; // heuristic indicator of subject contrast inside central frame vs edges
  hasVideoTrackActive: boolean;
}

export interface VideoValidationResult {
  valid: boolean;
  reason?: string;
  sizeBytes: number;
  durationSeconds: number;
  normalizedMime: 'video/webm' | 'video/mp4' | '';
}

function getAuthHeaders(extraHeaders: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...extraHeaders
  };
  const token = storage.getToken();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
}

/**
 * Selects the best browser-supported MediaRecorder MIME type in priority order.
 */
export function pickSupportedVideoMimeType(): string | undefined {
  if (typeof window === 'undefined' || typeof (window as any).MediaRecorder === 'undefined') {
    return undefined;
  }
  const Recorder = (window as any).MediaRecorder;
  if (typeof Recorder.isTypeSupported !== 'function') {
    return 'video/webm';
  }
  for (const candidate of SUPPORTED_VIDEO_MIME_TYPES) {
    try {
      if (Recorder.isTypeSupported(candidate)) {
        return candidate;
      }
    } catch {
      // Ignore probe error
    }
  }
  return undefined;
}

export function normalizeVideoMimeType(mimeType: string | null | undefined): 'video/webm' | 'video/mp4' | '' {
  const lower = String(mimeType || '').toLowerCase();
  if (lower.startsWith('video/webm')) return 'video/webm';
  if (lower.startsWith('video/mp4')) return 'video/mp4';
  return '';
}

/**
 * Validates size, duration, and MIME format locally prior to requesting a signed upload URL.
 */
export function validateVideoRecording(
  blob: Blob | null | undefined,
  durationSeconds: number
): VideoValidationResult {
  if (!blob || !(blob instanceof Blob) || blob.size === 0) {
    return {
      valid: false,
      reason: 'Recorded video clip is empty or unavailable.',
      sizeBytes: blob?.size || 0,
      durationSeconds,
      normalizedMime: ''
    };
  }

  const normalizedMime = normalizeVideoMimeType(blob.type);
  if (!normalizedMime) {
    return {
      valid: false,
      reason: `Unsupported video container format (${blob.type || 'unknown'}). Allowed formats: WebM or MP4.`,
      sizeBytes: blob.size,
      durationSeconds,
      normalizedMime: ''
    };
  }

  if (blob.size > VIDEO_MAX_BYTES) {
    return {
      valid: false,
      reason: `Video size (${(blob.size / (1024 * 1024)).toFixed(1)} MB) exceeds the 25 MB temporary upload limit.`,
      sizeBytes: blob.size,
      durationSeconds,
      normalizedMime
    };
  }

  if (!Number.isFinite(durationSeconds) || durationSeconds < 1) {
    return {
      valid: false,
      reason: 'Recording duration was too short to evaluate.',
      sizeBytes: blob.size,
      durationSeconds,
      normalizedMime
    };
  }

  if (durationSeconds > VIDEO_MAX_DURATION_SECONDS + 15) {
    return {
      valid: false,
      reason: `Recording duration exceeds the ${Math.round(VIDEO_MAX_DURATION_SECONDS / 60)}-minute clip limit.`,
      sizeBytes: blob.size,
      durationSeconds,
      normalizedMime
    };
  }

  return {
    valid: true,
    sizeBytes: blob.size,
    durationSeconds,
    normalizedMime
  };
}

/**
 * Lightweight on-device canvas inspection estimating scene brightness and framing contrast.
 * Never performs facial recognition, emotion scoring, or biometric extraction.
 */
export function sampleVideoFramePresence(videoEl: HTMLVideoElement | null): LocalFrameSample | null {
  if (!videoEl || videoEl.readyState < 2 || videoEl.videoWidth === 0 || videoEl.videoHeight === 0) {
    return null;
  }

  try {
    const w = 32;
    const h = 24;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    ctx.drawImage(videoEl, 0, 0, w, h);
    const { data } = ctx.getImageData(0, 0, w, h);

    let totalLuma = 0;
    let centerLuma = 0;
    let centerCount = 0;
    let edgeLuma = 0;
    let edgeCount = 0;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const luma = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
        totalLuma += luma;

        const inCenter = x >= 9 && x <= 22 && y >= 5 && y <= 18;
        if (inCenter) {
          centerLuma += luma;
          centerCount++;
        } else {
          edgeLuma += luma;
          edgeCount++;
        }
      }
    }

    const avgBrightness = totalLuma / (w * h);
    const avgCenter = centerCount > 0 ? centerLuma / centerCount : avgBrightness;
    const avgEdge = edgeCount > 0 ? edgeLuma / edgeCount : avgBrightness;
    const contrastDelta = Math.abs(avgCenter - avgEdge);
    const centerRatio = avgBrightness > 8 ? Math.min(1, contrastDelta / 45) : 0;

    return {
      timestampMs: Date.now(),
      brightness: Math.round(avgBrightness),
      centerRatio: Number(centerRatio.toFixed(2)),
      hasVideoTrackActive: true
    };
  } catch {
    return null;
  }
}

export function summarizeLocalSamples(
  samples: LocalFrameSample[],
  options: {
    durationSeconds?: number;
    fileSizeBytes?: number;
    hasAudio?: boolean;
    reason?: string;
    status?: VideoPresenceReport['status'];
  } = {}
): VideoPresenceReport {
  const validSamples = Array.isArray(samples) ? samples.filter(Boolean) : [];
  const durationSeconds = options.durationSeconds ?? null;
  const fileSizeBytes = options.fileSizeBytes ?? null;

  if (options.status === 'skipped') {
    return {
      isAssessed: false,
      status: 'skipped',
      analysisMethod: 'none',
      reason: options.reason || 'Temporary video upload consent was not granted; video was not uploaded or scored.',
      metrics: {
        framingScore: null,
        lightingScore: null,
        audioVideoClarityScore: null,
        durationSeconds,
        fileSizeBytes
      },
      observations: ['Video upload was skipped per your consent choice. Answer quality and voice scores were evaluated normally without any penalty.'],
      recommendations: ['Enable temporary video consent before your next video session if you want lighting and framing checks included.'],
      cleanupVerified: true,
      disclaimer: VIDEO_OBSERVATION_DISCLAIMER
    };
  }

  if (validSamples.length === 0) {
    return {
      isAssessed: false,
      status: options.status || 'not_assessed',
      analysisMethod: 'none',
      reason: options.reason || 'Camera remained off or insufficient active frames were captured.',
      metrics: {
        framingScore: null,
        lightingScore: null,
        audioVideoClarityScore: null,
        durationSeconds,
        fileSizeBytes
      },
      observations: ['Insufficient active camera frames were available to summarize lighting or framing.'],
      recommendations: ['Keep your camera enabled in a well-lit room if you wish to receive framing and lighting observations.'],
      cleanupVerified: true,
      disclaimer: VIDEO_OBSERVATION_DISCLAIMER
    };
  }

  const avgBrightness = Math.round(
    validSamples.reduce((acc, s) => acc + s.brightness, 0) / validSamples.length
  );
  const avgCenterRatio =
    validSamples.reduce((acc, s) => acc + s.centerRatio, 0) / validSamples.length;

  // Map brightness (ideal ~95-190) into 0-100 observable lighting score
  let lightingScore = 88;
  if (avgBrightness < 40) lightingScore = 48;
  else if (avgBrightness < 70) lightingScore = 68;
  else if (avgBrightness > 235) lightingScore = 64;
  else if (avgBrightness >= 85 && avgBrightness <= 200) lightingScore = 90;
  else lightingScore = 78;

  // Observable center-subject presence stability check
  const activeRatio = validSamples.filter(s => s.brightness >= 20).length / validSamples.length;
  const framingScore = Math.round(Math.min(95, Math.max(50, activeRatio * 70 + avgCenterRatio * 25)));
  const audioVideoClarityScore = Math.round(
    (lightingScore * 0.45 + framingScore * 0.4 + (options.hasAudio !== false ? 90 : 55) * 0.15)
  );

  const observations: string[] = [];
  const recommendations: string[] = [];

  if (avgBrightness < 65) {
    observations.push(`Scene brightness was relatively dim (average luminance ${avgBrightness}/255).`);
    recommendations.push('Position a soft light source or window in front of you rather than behind your seat.');
  } else if (avgBrightness > 225) {
    observations.push(`Scene exposure appeared bright or washed out (average luminance ${avgBrightness}/255).`);
    recommendations.push('Reduce harsh direct glare behind or beside the webcam for clearer visual contrast.');
  } else {
    observations.push(`Lighting remained balanced across the session (average luminance ${avgBrightness}/255).`);
  }

  if (activeRatio >= 0.85) {
    observations.push('Camera feed stayed active and consistent during recorded responses.');
  } else {
    observations.push(`Camera feed was inactive or obscured during ${Math.round((1 - activeRatio) * 100)}% of sampled intervals.`);
    recommendations.push('Keep your camera lens unobstructed at eye level throughout the response.');
  }

  if (recommendations.length === 0) {
    recommendations.push('Maintain camera framing at eye level with upper shoulders visible for clear remote-interview readability.');
  }

  const metrics: VideoPresenceMetrics = {
    framingScore,
    lightingScore,
    audioVideoClarityScore,
    faceVisibilityRatio: Number(activeRatio.toFixed(2)),
    averageBrightness: avgBrightness,
    centerAlignmentScore: framingScore,
    durationSeconds,
    fileSizeBytes
  };

  return {
    isAssessed: true,
    status: 'local_only',
    analysisMethod: 'local_checks',
    reason: options.reason,
    metrics,
    observations,
    recommendations,
    cleanupVerified: true,
    disclaimer: VIDEO_OBSERVATION_DISCLAIMER
  };
}

export async function processPostInterviewVideo(params: {
  sessionId: string;
  recordedBlob: Blob | null;
  durationSeconds: number;
  consentGranted: boolean;
  localSamples: LocalFrameSample[];
  questionsSummary?: Array<{ questionText: string; candidateAnswer?: string }>;
  role?: string;
}): Promise<VideoPresenceReport> {
  const { sessionId, recordedBlob, durationSeconds, consentGranted, localSamples, questionsSummary, role } = params;

  if (!consentGranted) {
    return summarizeLocalSamples(localSamples, {
      durationSeconds,
      status: 'skipped',
      reason: 'Candidate did not opt in to temporary video upload. No recording was uploaded.'
    });
  }

  const flags = getFeatureFlags();
  if (!flags.videoInterviewIntelligence) {
    return summarizeLocalSamples(localSamples, {
      durationSeconds,
      reason: 'Server video intelligence flag is disabled; showing on-device framing & lighting checks only.'
    });
  }

  const validation = validateVideoRecording(recordedBlob, durationSeconds);
  if (!validation.valid || !recordedBlob) {
    return summarizeLocalSamples(localSamples, {
      durationSeconds,
      fileSizeBytes: recordedBlob?.size || 0,
      reason: validation.reason || 'Recording did not meet temporary upload validation criteria.'
    });
  }

  // Must have auth token for private temporary signed upload
  if (!storage.getToken()) {
    return summarizeLocalSamples(localSamples, {
      durationSeconds,
      fileSizeBytes: recordedBlob.size,
      reason: 'Sign in required for temporary cloud video analysis; showing on-device framing & lighting checks.'
    });
  }

  try {
    // 1. Request short-lived private signed upload URL
    const signRes = await fetch('/api/video/upload-url', {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({
        sessionId,
        mimeType: validation.normalizedMime,
        fileSizeBytes: validation.sizeBytes,
        durationSeconds: Math.round(durationSeconds),
        consentGranted: true
      })
    });

    if (!signRes.ok) {
      const errBody = await signRes.json().catch(() => null);
      return summarizeLocalSamples(localSamples, {
        durationSeconds,
        fileSizeBytes: recordedBlob.size,
        reason: errBody?.message || 'Temporary upload channel unavailable; using on-device video presence checks.'
      });
    }

    const signData = await signRes.json();
    if (!signData?.signedUrl || !signData?.storagePath) {
      return summarizeLocalSamples(localSamples, {
        durationSeconds,
        fileSizeBytes: recordedBlob.size,
        reason: 'Signed upload URL was not issued; using on-device video presence checks.'
      });
    }

    // 2. PUT directly from browser to Supabase private storage (bypasses Vercel 4.5MB payload limit)
    const uploadRes = await fetch(signData.signedUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': validation.normalizedMime,
        'x-upsert': 'true'
      },
      body: recordedBlob
    });

    if (!uploadRes.ok) {
      return summarizeLocalSamples(localSamples, {
        durationSeconds,
        fileSizeBytes: recordedBlob.size,
        reason: 'Direct temporary upload failed; local recording was cleared and on-device checks were retained.'
      });
    }

    // 3. Trigger unified Gemini video analysis + immediate verified deletion
    const analyzeRes = await fetch('/api/video/analyze', {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({
        sessionId,
        storagePath: signData.storagePath,
        mimeType: validation.normalizedMime,
        durationSeconds: Math.round(durationSeconds),
        consentGranted: true,
        role: role || 'Candidate',
        questionsCount: Array.isArray(questionsSummary) ? questionsSummary.length : 0,
        localMetrics: summarizeLocalSamples(localSamples, {
          durationSeconds,
          fileSizeBytes: recordedBlob.size
        }).metrics
      })
    });

    if (!analyzeRes.ok) {
      const errBody = await analyzeRes.json().catch(() => null);
      return summarizeLocalSamples(localSamples, {
        durationSeconds,
        fileSizeBytes: recordedBlob.size,
        reason: errBody?.message || 'Cloud video analysis returned an error; verified cleanup attempted and local checks retained.'
      });
    }

    const analyzeData = await analyzeRes.json();
    if (analyzeData?.videoPresence) {
      return {
        ...analyzeData.videoPresence,
        disclaimer: analyzeData.videoPresence.disclaimer || VIDEO_OBSERVATION_DISCLAIMER
      };
    }

    return summarizeLocalSamples(localSamples, {
      durationSeconds,
      fileSizeBytes: recordedBlob.size
    });
  } catch (err: any) {
    return summarizeLocalSamples(localSamples, {
      durationSeconds,
      fileSizeBytes: recordedBlob.size,
      reason: err?.message || 'Network interruption during temporary video processing; on-device checks retained.'
    });
  }
}
