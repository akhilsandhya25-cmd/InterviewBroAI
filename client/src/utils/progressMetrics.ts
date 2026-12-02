import { FeedbackReport, InterviewSession } from '../types';
import { buildSessionTimingSummary } from './interviewTiming';

export interface PracticeStreakResult {
  currentStreak: number;
  longestStreak: number;
  totalPracticeDays: number;
  practicedToday: boolean;
}

export interface GenuineImprovementResult {
  hasComparison: boolean;
  latestScore: number | null;
  previousScore: number | null;
  delta: number | null;
  evaluatedCount: number;
}

export interface AchievementBadge {
  id: string;
  title: string;
  description: string;
  unlocked: boolean;
  progressText: string;
}

export interface PracticeJourneyState {
  stageName: string;
  nextMilestoneSessions: number;
  completedSessions: number;
  progressPercent: number;
  encouragingLine: string;
}

function toLocalDayKey(dateInput: Date | string | undefined): string | null {
  if (!dateInput) return null;
  const date = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (Number.isNaN(date.getTime())) return null;
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function shiftDayKey(dayKey: string, deltaDays: number): string {
  const [y, m, d] = dayKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d + deltaDays);
  const year = dt.getFullYear();
  const month = String(dt.getMonth() + 1).padStart(2, '0');
  const day = String(dt.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Calculates daily practice streak strictly from real completed sessions.
 * Returns 0 if the user has not completed a session today or yesterday.
 */
export function calculatePracticeStreak(
  sessions: InterviewSession[],
  now: Date = new Date()
): PracticeStreakResult {
  const dayKeysSet = new Set<string>();
  for (const session of sessions) {
    if (session.status !== 'completed' && !session.completedAt) continue;
    const key = toLocalDayKey(session.completedAt || session.startedAt);
    if (key) dayKeysSet.add(key);
  }

  const totalPracticeDays = dayKeysSet.size;
  if (totalPracticeDays === 0) {
    return {
      currentStreak: 0,
      longestStreak: 0,
      totalPracticeDays: 0,
      practicedToday: false,
    };
  }

  const todayKey = toLocalDayKey(now)!;
  const yesterdayKey = shiftDayKey(todayKey, -1);
  const practicedToday = dayKeysSet.has(todayKey);

  // Longest streak across all recorded days
  const sortedDays = Array.from(dayKeysSet).sort();
  let longestStreak = 1;
  let running = 1;
  for (let i = 1; i < sortedDays.length; i++) {
    if (sortedDays[i] === shiftDayKey(sortedDays[i - 1], 1)) {
      running += 1;
      if (running > longestStreak) longestStreak = running;
    } else {
      running = 1;
    }
  }

  // Active streak anchored at today or yesterday
  let currentStreak = 0;
  let cursor = practicedToday ? todayKey : (dayKeysSet.has(yesterdayKey) ? yesterdayKey : null);
  while (cursor && dayKeysSet.has(cursor)) {
    currentStreak += 1;
    cursor = shiftDayKey(cursor, -1);
  }

  return {
    currentStreak,
    longestStreak,
    totalPracticeDays,
    practicedToday,
  };
}

/**
 * Compares the most recent evaluated report score against the immediately prior evaluated score.
 * Returns hasComparison: false if fewer than 2 real evaluated sessions exist.
 */
export function calculateGenuineImprovement(
  reports: FeedbackReport[]
): GenuineImprovementResult {
  const evaluated = reports
    .filter(
      (r) =>
        typeof r.overallScore === 'number' &&
        Number.isFinite(r.overallScore)
    )
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

  if (evaluated.length === 0) {
    return {
      hasComparison: false,
      latestScore: null,
      previousScore: null,
      delta: null,
      evaluatedCount: 0,
    };
  }

  if (evaluated.length === 1) {
    return {
      hasComparison: false,
      latestScore: Math.round(evaluated[0].overallScore!),
      previousScore: null,
      delta: null,
      evaluatedCount: 1,
    };
  }

  const latestScore = Math.round(evaluated[evaluated.length - 1].overallScore!);
  const previousScore = Math.round(evaluated[evaluated.length - 2].overallScore!);

  return {
    hasComparison: true,
    latestScore,
    previousScore,
    delta: latestScore - previousScore,
    evaluatedCount: evaluated.length,
  };
}

/**
 * Builds milestone indicators strictly from verified user session and report records.
 */
export function deriveAuthenticAchievements(
  sessions: InterviewSession[],
  reports: FeedbackReport[],
  streak: PracticeStreakResult
): AchievementBadge[] {
  const completedSessions = sessions.filter(
    (s) => s.status === 'completed' || Boolean(s.completedAt)
  );
  const completedCount = completedSessions.length;

  const evaluatedScores = reports
    .filter(
      (r) =>
        typeof r.overallScore === 'number' &&
        Number.isFinite(r.overallScore)
    )
    .map((r) => r.overallScore!);
  const bestScore = evaluatedScores.length > 0 ? Math.max(...evaluatedScores) : null;

  const hasSteadyPaceSession = completedSessions.some((session) => {
    const summary =
      session.feedbackReport?.timingSummary ||
      buildSessionTimingSummary(session.questions || [], session.config?.timerMode || 'relaxed');
    return (
      summary.answeredTimedCount >= 3 &&
      summary.averageSeconds !== null &&
      summary.averageSeconds >= 60 &&
      summary.averageSeconds <= 110
    );
  });

  return [
    {
      id: 'first-mock',
      title: 'First Round Complete',
      description: 'Finish your first full practice session',
      unlocked: completedCount >= 1,
      progressText: completedCount >= 1 ? 'Unlocked' : '0/1 done',
    },
    {
      id: 'three-day-streak',
      title: '3-Day Habit',
      description: 'Practice on 3 consecutive days',
      unlocked: streak.longestStreak >= 3,
      progressText: streak.longestStreak >= 3 ? 'Unlocked' : `${Math.min(streak.longestStreak, 3)}/3 days`,
    },
    {
      id: 'steady-pace',
      title: 'Crisp Pacer',
      description: 'Average ~1:00-1:50 per answer across 3+ questions',
      unlocked: hasSteadyPaceSession,
      progressText: hasSteadyPaceSession ? 'Unlocked' : 'Aim ~1:30/ans',
    },
    {
      id: 'strong-score',
      title: 'High Performer (75+)',
      description: 'Score 75 or higher on an evaluated session',
      unlocked: bestScore !== null && bestScore >= 75,
      progressText: bestScore !== null && bestScore >= 75
        ? `Best: ${Math.round(bestScore)}%`
        : bestScore !== null
          ? `Best: ${Math.round(bestScore)}%`
          : 'No score yet',
    },
  ];
}

/**
 * Computes the user's current practice journey stage from actual completed sessions.
 */
export function computePracticeJourney(
  sessions: InterviewSession[],
  streak: PracticeStreakResult
): PracticeJourneyState {
  const completedSessions = sessions.filter(
    (s) => s.status === 'completed' || Boolean(s.completedAt)
  ).length;

  if (completedSessions === 0) {
    return {
      stageName: 'Day 1 Warm-Up',
      nextMilestoneSessions: 1,
      completedSessions,
      progressPercent: 0,
      encouragingLine: 'Pick a quick 5-question round to unlock your first feedback report.',
    };
  }
  if (completedSessions < 3) {
    return {
      stageName: 'Building Momentum',
      nextMilestoneSessions: 3,
      completedSessions,
      progressPercent: Math.round((completedSessions / 3) * 100),
      encouragingLine: streak.practicedToday
        ? 'Great work showing up today — keep the habit going.'
        : `${3 - completedSessions} more round${3 - completedSessions === 1 ? '' : 's'} to reach Momentum Tier.`,
    };
  }
  if (completedSessions < 5) {
    return {
      stageName: 'Placement Contender',
      nextMilestoneSessions: 5,
      completedSessions,
      progressPercent: Math.round((completedSessions / 5) * 100),
      encouragingLine: 'You are building real interview muscle across rounds.',
    };
  }
  return {
    stageName: 'Interview Sharp',
    nextMilestoneSessions: Math.ceil((completedSessions + 1) / 5) * 5,
    completedSessions,
    progressPercent: 100,
    encouragingLine: `${completedSessions} completed sessions in your track record. Stay consistent!`,
  };
}
