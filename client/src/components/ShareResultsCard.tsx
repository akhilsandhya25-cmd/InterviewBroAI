import React, { useState } from 'react';
import { Award, Check, Clock, Copy, Share2, Sparkles, TrendingUp, AlertCircle } from 'lucide-react';
import { formatTimeMMSS } from '../utils/interviewTiming';

interface ShareResultsCardProps {
  roleLabel: string;
  roundLabel: string;
  overallScore?: number | null;
  averageSeconds?: number | null;
  questionsAnswered: number;
  totalQuestions: number;
  topStrength?: string;
  topImprovement?: string;
}

export const ShareResultsCard: React.FC<ShareResultsCardProps> = ({
  roleLabel,
  roundLabel,
  overallScore,
  averageSeconds,
  questionsAnswered,
  totalQuestions,
  topStrength,
  topImprovement,
}) => {
  const [shareStatus, setShareStatus] = useState<'idle' | 'shared' | 'copied' | 'failed'>('idle');
  const [statusMessage, setStatusMessage] = useState<string>('');

  const hasScore = typeof overallScore === 'number' && Number.isFinite(overallScore) && overallScore > 0;
  const formattedAvg = averageSeconds != null ? formatTimeMMSS(averageSeconds) : null;

  // Strictly privacy-safe summary text (no email, no answers, no user/session IDs)
  const buildShareText = (): string => {
    const lines = [
      `InterviewBro Practice Snapshot`,
      `Track: ${roleLabel || 'Mock Interview'}${roundLabel ? ` (${roundLabel})` : ''}`,
      hasScore ? `Score: ${Math.round(overallScore!)}/100` : `Completed: ${questionsAnswered}/${totalQuestions} questions`,
    ];
    if (formattedAvg) {
      lines.push(`Average Pace: ${formattedAvg} per answer`);
    }
    if (topStrength) {
      lines.push(`Strength: ${topStrength}`);
    }
    if (topImprovement) {
      lines.push(`Next Focus: ${topImprovement}`);
    }
    lines.push(`Practicing consistently on InterviewBro`);
    return lines.join('\n');
  };

  const handleCopySummary = async () => {
    const text = buildShareText();
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        setShareStatus('copied');
        setStatusMessage('Summary copied to clipboard (private info excluded).');
        setTimeout(() => setShareStatus('idle'), 3500);
        return;
      }
      throw new Error('Clipboard unavailable');
    } catch {
      setShareStatus('failed');
      setStatusMessage('Could not copy automatically — take a screenshot of this card to share.');
    }
  };

  const handleNativeShare = async () => {
    const text = buildShareText();
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({
          title: 'My InterviewBro Practice Snapshot',
          text,
        });
        setShareStatus('shared');
        setStatusMessage('Shared successfully!');
        setTimeout(() => setShareStatus('idle'), 3500);
        return;
      }
      await handleCopySummary();
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setShareStatus('idle');
        setStatusMessage('');
        return;
      }
      await handleCopySummary();
    }
  };

  return (
    <section
      aria-label="Results Overview and Shareable Summary"
      className="preserve-dark rounded-2xl sm:rounded-3xl bg-gradient-to-br from-indigo-950 via-[#0F172A] to-violet-950/80 border border-indigo-500/30 p-5 sm:p-7 text-white shadow-xl space-y-5 print:hidden"
      data-testid="shareable-results-card"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-indigo-500/20 border border-indigo-400/30 text-[11px] font-bold text-indigo-200">
            <Sparkles className="w-3 h-3 text-indigo-300" />
            <span>Session Snapshot</span>
          </div>
          <h2 className="text-lg sm:text-xl font-extrabold tracking-tight text-white">
            {roleLabel || 'Mock Interview Practice'}
          </h2>
          <p className="text-xs text-slate-300 capitalize">
            {roundLabel ? `${roundLabel} Round` : 'Practice Round'} • {questionsAnswered} of {totalQuestions} questions answered
          </p>
        </div>

        <div className="flex items-center gap-3">
          {hasScore && (
            <div className="px-4 py-2.5 rounded-2xl bg-white/10 border border-white/15 text-center min-w-[92px]">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-indigo-200 flex items-center justify-center gap-1">
                <Award className="w-3 h-3" />
                <span>Score</span>
              </div>
              <div className="text-2xl font-black text-white tabular-nums mt-0.5">
                {Math.round(overallScore!)}
                <span className="text-xs font-semibold text-indigo-200">/100</span>
              </div>
            </div>
          )}

          <div className="px-4 py-2.5 rounded-2xl bg-white/10 border border-white/15 text-center min-w-[92px]">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-indigo-200 flex items-center justify-center gap-1">
              <Clock className="w-3 h-3" />
              <span>Avg Time</span>
            </div>
            <div className="text-2xl font-black text-white font-mono tabular-nums mt-0.5">
              {formattedAvg || '—'}
            </div>
          </div>
        </div>
      </div>

      {/* 1 Genuine Strength + 1 Key Area to Improve */}
      {(topStrength || topImprovement) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {topStrength && (
            <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-400/25 space-y-1">
              <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
                <Check className="w-3.5 h-3.5" />
                <span>Standout Strength</span>
              </div>
              <p className="text-xs text-slate-100 leading-relaxed">{topStrength}</p>
            </div>
          )}

          {topImprovement && (
            <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-400/25 space-y-1">
              <div className="text-[11px] font-bold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                <TrendingUp className="w-3.5 h-3.5" />
                <span>Next Focus Area</span>
              </div>
              <p className="text-xs text-slate-100 leading-relaxed">{topImprovement}</p>
            </div>
          )}
        </div>
      )}

      {/* Privacy-Safe Share Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-white/10">
        <span className="text-[11px] text-slate-300">
          Privacy-safe: omits your email, full answers, and account details.
        </span>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCopySummary}
            className="px-3.5 py-2 min-h-[40px] rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-semibold text-white flex items-center gap-1.5 transition-colors touch-manipulation cursor-pointer"
          >
            {shareStatus === 'copied' ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{shareStatus === 'copied' ? 'Copied' : 'Copy Summary'}</span>
          </button>

          <button
            type="button"
            onClick={handleNativeShare}
            className="px-4 py-2 min-h-[40px] rounded-xl bg-indigo-500 hover:bg-indigo-400 text-xs font-bold text-white shadow-md shadow-indigo-500/30 flex items-center gap-1.5 transition-colors touch-manipulation cursor-pointer"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>{shareStatus === 'shared' ? 'Shared!' : 'Share Snapshot'}</span>
          </button>
        </div>
      </div>

      {statusMessage && (
        <div
          role="status"
          className={`text-xs flex items-center gap-1.5 px-3 py-2 rounded-xl border ${
            shareStatus === 'failed'
              ? 'bg-amber-500/15 border-amber-400/30 text-amber-200'
              : 'bg-emerald-500/15 border-emerald-400/30 text-emerald-200'
          }`}
        >
          {shareStatus === 'failed' ? (
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <Check className="w-3.5 h-3.5 shrink-0" />
          )}
          <span>{statusMessage}</span>
        </div>
      )}
    </section>
  );
};
