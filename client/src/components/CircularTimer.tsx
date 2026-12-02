import React from 'react';
import { formatTimeMMSS, PRESSURE_WARNING_SECONDS } from '../utils/interviewTiming';

export const PRESSURE_QUESTION_BUDGET_SECONDS = 180; // 3:00 recommended envelope per answer

interface CircularTimerProps {
  elapsedSeconds: number;
  budgetSeconds?: number;
  warningRemainingSeconds?: number;
  compact?: boolean;
}

export const CircularTimer: React.FC<CircularTimerProps> = ({
  elapsedSeconds,
  budgetSeconds = PRESSURE_QUESTION_BUDGET_SECONDS,
  warningRemainingSeconds = PRESSURE_WARNING_SECONDS,
  compact = false,
}) => {
  const safeElapsed = Math.max(0, Math.round(elapsedSeconds));
  const safeBudget = Math.max(60, Math.round(budgetSeconds));
  const remainingSeconds = Math.max(0, safeBudget - safeElapsed);
  const overtimeSeconds = safeElapsed > safeBudget ? safeElapsed - safeBudget : 0;

  // Turn orange cleanly when remaining time enters the final 2 minutes
  const isFinalWarning = remainingSeconds <= warningRemainingSeconds;

  const progressRatio = safeBudget > 0 ? Math.min(1, remainingSeconds / safeBudget) : 0;
  const radius = compact ? 16 : 20;
  const svgSize = compact ? 40 : 48;
  const center = svgSize / 2;
  const strokeWidth = compact ? 3 : 3.5;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference * (1 - progressRatio);

  const ringStrokeClass = isFinalWarning
    ? 'stroke-orange-500 dark:stroke-orange-400'
    : 'stroke-indigo-600 dark:stroke-indigo-400';

  const textToneClass = isFinalWarning
    ? 'text-orange-700 dark:text-orange-300'
    : 'text-slate-900 dark:text-slate-100';

  const containerToneClass = isFinalWarning
    ? 'bg-orange-500/10 border-orange-500/35'
    : 'bg-indigo-500/10 border-indigo-500/30';

  const displayTime = overtimeSeconds > 0
    ? `+${formatTimeMMSS(overtimeSeconds)}`
    : formatTimeMMSS(remainingSeconds);

  const accessibleSummary = overtimeSeconds > 0
    ? `${formatTimeMMSS(safeElapsed)} elapsed, ${formatTimeMMSS(overtimeSeconds)} past target pace, no automatic cutoff`
    : `${formatTimeMMSS(remainingSeconds)} remaining in suggested pace (${formatTimeMMSS(safeElapsed)} elapsed)`;

  return (
    <div
      role="timer"
      aria-live="off"
      aria-label={accessibleSummary}
      title={accessibleSummary}
      className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-xl border transition-colors duration-300 motion-reduce:transition-none shrink-0 ${containerToneClass}`}
      data-testid="pressure-circular-timer"
      data-warning={isFinalWarning ? 'true' : 'false'}
    >
      <div className="relative flex items-center justify-center shrink-0" style={{ width: svgSize, height: svgSize }}>
        <svg
          width={svgSize}
          height={svgSize}
          viewBox={`0 0 ${svgSize} ${svgSize}`}
          className="-rotate-90"
          aria-hidden="true"
        >
          <circle
            cx={center}
            cy={center}
            r={radius}
            fill="none"
            strokeWidth={strokeWidth}
            className="stroke-slate-200 dark:stroke-slate-800"
          />
          <circle
            cx={center}
            cy={center}
            r={radius}
            fill="none"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={strokeDashoffset}
            className={`${ringStrokeClass} transition-all duration-700 ease-linear motion-reduce:transition-none`}
          />
        </svg>
        <span
          className={`absolute font-mono font-extrabold tabular-nums tracking-tight ${
            compact ? 'text-[10px]' : 'text-[11px]'
          } ${textToneClass}`}
        >
          {displayTime}
        </span>
      </div>

      <div className="hidden sm:flex flex-col leading-tight pr-0.5">
        <span className={`text-[10px] font-bold uppercase tracking-wider ${textToneClass}`}>
          {overtimeSeconds > 0 ? 'Overtime' : isFinalWarning ? 'Final 2m' : 'Pressure'}
        </span>
        <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
          {overtimeSeconds > 0 ? 'No cutoff' : `${formatTimeMMSS(safeElapsed)} used`}
        </span>
      </div>
    </div>
  );
};
