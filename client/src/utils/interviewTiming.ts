import { InterviewQuestion, InterviewTimerMode, SessionTimingSummary } from '../types';

export const DEFAULT_QUESTION_COUNT = 5;
export const QUESTION_COUNT_PRESETS = [5, 10, 15] as const;
export const MIN_CUSTOM_QUESTIONS = 1;
export const MAX_CUSTOM_QUESTIONS = 30;

export const TARGET_ANSWER_SECONDS = 90; // ~1:30 target per answer
export const PRESSURE_WARNING_SECONDS = 120; // 2:00 gentle warning threshold
export const GOOD_MIN_SECONDS = 30; // under 0:30 -> "too short"
export const GOOD_MAX_SECONDS = 120; // over 2:00 -> "a bit long"

export type TimingVerdict = 'good' | 'too_short' | 'a_bit_long' | 'unanswered';

export interface TimingClassification {
  verdict: TimingVerdict;
  label: string;
  friendlyMessage: string;
  formattedTime: string;
  formattedTarget: string;
}

/**
 * Formats seconds as M:SS (e.g., 0:00, 0:01, 1:30, 2:40).
 */
export function formatTimeMMSS(totalSeconds: number | null | undefined): string {
  if (typeof totalSeconds !== 'number' || !Number.isFinite(totalSeconds) || totalSeconds < 0) {
    return '0:00';
  }
  const safeSeconds = Math.floor(totalSeconds);
  const minutes = Math.floor(safeSeconds / 60);
  const seconds = safeSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

/**
 * Validates custom question count input (allows integers from 1 to 30).
 */
export function validateCustomQuestionCount(rawValue: string): {
  valid: boolean;
  count: number | null;
  message?: string;
} {
  const trimmed = String(rawValue ?? '').trim();
  if (!trimmed) {
    return {
      valid: false,
      count: null,
      message: 'Please enter how many questions you want (between 1 and 30).'
    };
  }

  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) {
    return {
      valid: false,
      count: null,
      message: 'Please enter a whole number between 1 and 30.'
    };
  }

  if (parsed < MIN_CUSTOM_QUESTIONS) {
    return {
      valid: false,
      count: null,
      message: `Please pick at least ${MIN_CUSTOM_QUESTIONS} question so we can start your session.`
    };
  }

  if (parsed > MAX_CUSTOM_QUESTIONS) {
    return {
      valid: false,
      count: null,
      message: `You can practice up to ${MAX_CUSTOM_QUESTIONS} questions per session. Try ${MAX_CUSTOM_QUESTIONS} or fewer!`
    };
  }

  return {
    valid: true,
    count: parsed
  };
}

/**
 * Evaluates a single answer's duration against the ~1:30 target in a friendly tone.
 */
export function classifyAnswerTiming(
  seconds: number | null | undefined,
  hasAnswer: boolean = true
): TimingClassification {
  const formattedTarget = formatTimeMMSS(TARGET_ANSWER_SECONDS);

  if (!hasAnswer || typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
    return {
      verdict: 'unanswered',
      label: 'Not answered',
      friendlyMessage: `Aim for about ${formattedTarget} when you practice this question next time.`,
      formattedTime: '—',
      formattedTarget
    };
  }

  const safeSeconds = Math.round(seconds);
  const formattedTime = formatTimeMMSS(safeSeconds);

  if (safeSeconds < GOOD_MIN_SECONDS) {
    return {
      verdict: 'too_short',
      label: 'Too short',
      friendlyMessage: `You took ${formattedTime}, aim for about ${formattedTarget} — try adding an example or a bit more detail.`,
      formattedTime,
      formattedTarget
    };
  }

  if (safeSeconds > GOOD_MAX_SECONDS) {
    return {
      verdict: 'a_bit_long',
      label: 'A bit long',
      friendlyMessage: `You took ${formattedTime}, aim for about ${formattedTarget} — great depth, try trimming a little to stay concise.`,
      formattedTime,
      formattedTarget
    };
  }

  return {
    verdict: 'good',
    label: 'Good pace',
    friendlyMessage: `You took ${formattedTime}, aim for about ${formattedTarget} — right on target!`,
    formattedTime,
    formattedTarget
  };
}

/**
 * Computes session-level average and total answer timing across timed questions.
 */
export function buildSessionTimingSummary(
  questions: InterviewQuestion[] = [],
  timerMode: InterviewTimerMode = 'relaxed'
): SessionTimingSummary {
  const timedQuestions = (questions || []).filter(
    (q) =>
      typeof q.timeTakenSeconds === 'number' &&
      Number.isFinite(q.timeTakenSeconds) &&
      q.timeTakenSeconds >= 0 &&
      Boolean(q.candidateAnswer && q.candidateAnswer.trim().length > 0)
  );

  // Fallback: if a question has recorded timeTakenSeconds even without candidateAnswer check
  const fallbackTimed = timedQuestions.length > 0
    ? timedQuestions
    : (questions || []).filter(
        (q) => typeof q.timeTakenSeconds === 'number' && Number.isFinite(q.timeTakenSeconds) && q.timeTakenSeconds >= 0
      );

  const totalSeconds = fallbackTimed.reduce((sum, q) => sum + Math.round(q.timeTakenSeconds || 0), 0);
  const answeredTimedCount = fallbackTimed.length;
  const averageSeconds = answeredTimedCount > 0 ? Math.round(totalSeconds / answeredTimedCount) : null;

  return {
    targetSeconds: TARGET_ANSWER_SECONDS,
    averageSeconds,
    totalSeconds,
    answeredTimedCount,
    totalQuestions: (questions || []).length,
    timerMode
  };
}
