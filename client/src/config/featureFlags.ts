/**
 * Central Feature Flags for safe progressive rollouts.
 * Disabled by default until temporary video storage infrastructure & env flags are enabled.
 */
export interface FeatureFlags {
  videoInterviewIntelligence: boolean;
}

function readBooleanFlag(envValue: unknown, storageKey?: string): boolean {
  if (typeof window !== 'undefined' && storageKey) {
    try {
      const override = window.localStorage?.getItem(storageKey);
      if (override === 'true') return true;
      if (override === 'false') return false;
    } catch {
      // Ignore storage access restrictions
    }
  }
  return String(envValue ?? '').trim().toLowerCase() === 'true';
}

export function getFeatureFlags(): FeatureFlags {
  const viteEnv =
    typeof import.meta !== 'undefined' && (import.meta as any).env
      ? (import.meta as any).env
      : {};
  return {
    videoInterviewIntelligence: readBooleanFlag(
      viteEnv.VITE_ENABLE_VIDEO_INTERVIEW,
      'interviewbro_flag_video_interview'
    ),
  };
}

export const FEATURE_FLAGS: FeatureFlags = getFeatureFlags();
