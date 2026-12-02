import React from 'react';
import { Award, Flame, Lock, Sparkles, TrendingDown, TrendingUp, Minus } from 'lucide-react';
import {
  AchievementBadge,
  GenuineImprovementResult,
  PracticeJourneyState,
  PracticeStreakResult,
} from '../utils/progressMetrics';

interface PracticeJourneyCardProps {
  journey: PracticeJourneyState;
  streak: PracticeStreakResult;
  improvement: GenuineImprovementResult;
  achievements: AchievementBadge[];
}

export const PracticeJourneyCard: React.FC<PracticeJourneyCardProps> = ({
  journey,
  streak,
  improvement,
  achievements,
}) => {
  const unlockedCount = achievements.filter((a) => a.unlocked).length;

  return (
    <section
      aria-label="Practice Journey and Milestones"
      className="w-full p-4 sm:p-6 rounded-2xl sm:rounded-3xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 shadow-sm space-y-5"
    >
      {/* Top Header Row: Practice Journey + Streak + Real Comparison */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Practice Stage Progress */}
        <div className="lg:col-span-2 p-4 rounded-2xl bg-slate-50 dark:bg-[#141D33] border border-slate-200/80 dark:border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center">
                <Sparkles className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              </div>
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Practice Journey
                </div>
                <div className="text-sm sm:text-base font-bold text-slate-950 dark:text-white">
                  {journey.stageName}
                </div>
              </div>
            </div>

            <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/30">
              {journey.completedSessions} {journey.completedSessions === 1 ? 'round' : 'rounds'} done
            </span>
          </div>

          <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-violet-500 transition-all duration-300"
              style={{ width: `${Math.max(4, journey.progressPercent)}%` }}
            />
          </div>

          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            {journey.encouragingLine}
          </p>
        </div>

        {/* Streak & Genuine Progress Column */}
        <div className="grid grid-cols-2 lg:grid-cols-1 gap-3">
          {/* Daily Practice Streak */}
          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-[#141D33] border border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                Daily Streak
              </div>
              <div className="text-lg sm:text-xl font-extrabold text-slate-950 dark:text-white leading-tight mt-0.5">
                {streak.currentStreak > 0
                  ? `${streak.currentStreak} day${streak.currentStreak === 1 ? '' : 's'}`
                  : '0 days'}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                {streak.currentStreak > 0
                  ? streak.practicedToday
                    ? 'Active today'
                    : 'Practice today to keep it'
                  : 'Complete a round today'}
              </div>
            </div>
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                streak.currentStreak > 0
                  ? 'bg-amber-500/15 border-amber-500/30 text-amber-500'
                  : 'bg-slate-200/70 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-400'
              }`}
            >
              <Flame className="w-5 h-5" />
            </div>
          </div>

          {/* Genuine Score Comparison (never fabricated) */}
          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-[#141D33] border border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                Recent Change
              </div>
              {improvement.hasComparison && improvement.delta !== null ? (
                <>
                  <div
                    className={`text-lg sm:text-xl font-extrabold leading-tight mt-0.5 ${
                      improvement.delta > 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : improvement.delta < 0
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {improvement.delta > 0 ? `+${improvement.delta}` : improvement.delta} pts
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {improvement.latestScore} vs prev {improvement.previousScore}
                  </div>
                </>
              ) : (
                <>
                  <div className="text-sm font-bold text-slate-800 dark:text-slate-200 mt-1">
                    {improvement.evaluatedCount === 1 ? `Latest: ${improvement.latestScore}/100` : 'No trend yet'}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {improvement.evaluatedCount === 1 ? 'Do 1 more round to compare' : 'Complete 2 rounds to track'}
                  </div>
                </>
              )}
            </div>
            <div className="w-10 h-10 rounded-xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center shrink-0 text-indigo-600 dark:text-indigo-400">
              {improvement.hasComparison && improvement.delta !== null ? (
                improvement.delta > 0 ? (
                  <TrendingUp className="w-5 h-5 text-emerald-500" />
                ) : improvement.delta < 0 ? (
                  <TrendingDown className="w-5 h-5 text-amber-500" />
                ) : (
                  <Minus className="w-5 h-5" />
                )
              ) : (
                <TrendingUp className="w-5 h-5" />
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Achievements / Milestones Strip */}
      <div>
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <span className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
            <Award className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            <span>Milestones</span>
          </span>
          <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            {unlockedCount} of {achievements.length} unlocked
          </span>
        </div>

        <div className="grid grid-cols-1 xs:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {achievements.map((badge) => (
            <div
              key={badge.id}
              className={`p-3 rounded-xl border transition-colors ${
                badge.unlocked
                  ? 'bg-indigo-50/70 dark:bg-indigo-500/10 border-indigo-200 dark:border-indigo-500/30'
                  : 'bg-slate-50/60 dark:bg-[#0B1120] border-slate-200/80 dark:border-slate-800/80 opacity-85'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                  {badge.title}
                </span>
                {badge.unlocked ? (
                  <Award className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                ) : (
                  <Lock className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
                )}
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug line-clamp-2">
                {badge.description}
              </p>
              <div className="mt-2 text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                {badge.progressText}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
