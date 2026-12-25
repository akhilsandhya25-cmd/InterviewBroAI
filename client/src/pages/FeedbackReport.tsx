import React, { useEffect } from 'react';
import {
  Award,
  Mic,
  MicOff,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  Sparkles,
  BookOpen,
  RefreshCw,
  Download,
  MessageSquare,
  Lightbulb,
  Check,
  Calendar,
  Film,
  Shield,
  FileText,
  Clock,
  Video,
  Sun,
  Eye
} from 'lucide-react';
import { useInterview } from '../context/InterviewContext';
import { useAuth } from '../context/AuthContext';
import { ShareResultsCard } from '../components/ShareResultsCard';
import { FeedbackReport as FeedbackReportType, RubricPillar, InterviewQuestion } from '../types';
import { analyticsService } from '../services/analytics';
import { storage } from '../services/storage';
import {
  buildSessionTimingSummary,
  classifyAnswerTiming,
  formatTimeMMSS,
  TARGET_ANSWER_SECONDS
} from '../utils/interviewTiming';

interface FeedbackReportProps {
  report?: FeedbackReportType;
  onStartNew: () => void;
  onNavigate: (route: string) => void;
}

function getReportPillars(report: FeedbackReportType): RubricPillar[] {
  if (report.rubricPillars && report.rubricPillars.length > 0) {
    return report.rubricPillars.map(p => ({
      ...p,
      description: p.description
    }));
  }

  const roundType = report.interviewType || 'technical';

  if (roundType === 'technical') {
    return [
      {
        key: 'correctness',
        label: 'Technical Correctness',
        score: report.technicalAccuracyScore ?? null,
        description: (report.technicalAccuracyScore ?? 0) >= 80 ? 'Strong conceptual grasp' : 'Solid technical understanding',
        color: 'text-blue-600'
      },
      {
        key: 'depthAndEdgeCases',
        label: 'Depth & Edge Cases',
        score: report.relevanceScore ?? null,
        description: (report.relevanceScore ?? 0) >= 80 ? 'Thorough boundary handling' : 'Covers fundamental cases',
        color: 'text-emerald-600'
      },
      {
        key: 'tradeoffAwareness',
        label: 'Complexity & Tradeoffs',
        score: report.overallScore != null ? Math.round((report.overallScore + (report.technicalAccuracyScore || report.overallScore)) / 2) : null,
        description: 'Algorithmic & design balance',
        color: 'text-indigo-600'
      },
      {
        key: 'communicationClarity',
        label: 'Communication Clarity',
        score: report.communicationScore ?? null,
        description: (report.communicationScore ?? 0) >= 80 ? 'Clear, composed articulation' : 'Natural delivery style',
        color: 'text-blue-600'
      }
    ];
  }

  if (roundType === 'system_design') {
    return [
      {
        key: 'requirementsClarification',
        label: 'Requirements & Scope',
        score: report.relevanceScore ?? null,
        description: 'Clarified constraints & capacity',
        color: 'text-blue-600'
      },
      {
        key: 'architecture',
        label: 'System Architecture',
        score: report.technicalAccuracyScore ?? null,
        description: 'Solid component decomposition',
        color: 'text-blue-600'
      },
      {
        key: 'scalabilityAndTradeoffs',
        label: 'Scalability & Resilience',
        score: report.overallScore != null ? Math.round((report.overallScore + (report.technicalAccuracyScore || report.overallScore)) / 2) : null,
        description: 'Addressed bottlenecks & failover',
        color: 'text-emerald-600'
      },
      {
        key: 'communicationClarity',
        label: 'Articulation & Defensibility',
        score: report.communicationScore ?? null,
        description: 'Articulate whiteboard walkthrough',
        color: 'text-blue-600'
      }
    ];
  }

  if (roundType === 'behavioral' || roundType === 'hr') {
    return [
      {
        key: 'starStructure',
        label: 'STAR Methodology',
        score: report.structureStarScore ?? null,
        description: (report.structureStarScore ?? 0) >= 80 ? 'Well-structured narrative' : 'Good story elements',
        color: 'text-indigo-600'
      },
      {
        key: 'ownership',
        label: 'Ownership & Impact',
        score: report.technicalAccuracyScore ?? report.relevanceScore ?? null,
        description: 'Demonstrated personal agency',
        color: 'text-blue-600'
      },
      {
        key: 'relevance',
        label: 'Question Relevance',
        score: report.relevanceScore ?? null,
        description: 'Directly addressed prompt',
        color: 'text-emerald-600'
      },
      {
        key: 'communicationClarity',
        label: 'Delivery & Composure',
        score: report.communicationScore ?? null,
        description: 'Composed, empathetic articulation',
        color: 'text-blue-600'
      }
    ];
  }

  // Mixed round
  return [
    {
      key: 'technicalDepth',
      label: 'Technical Depth',
      score: report.technicalAccuracyScore ?? null,
      description: 'Strong conceptual grasp',
      color: 'text-blue-600'
    },
    {
      key: 'systemTradeoffs',
      label: 'Architecture & Tradeoffs',
      score: report.relevanceScore ?? null,
      description: 'Design & complexity balance',
      color: 'text-emerald-600'
    },
    {
      key: 'ownershipAndDelivery',
      label: 'STAR & Ownership',
      score: report.structureStarScore ?? null,
      description: 'Structured delivery & ownership',
      color: 'text-indigo-600'
    },
    {
      key: 'communicationClarity',
      label: 'Communication Clarity',
      score: report.communicationScore ?? null,
      description: 'Clear, composed articulation',
      color: 'text-blue-600'
    }
  ];
}

export const FeedbackReportView: React.FC<FeedbackReportProps> = ({ report: propReport, onStartNew, onNavigate }) => {
  const { user } = useAuth();
  const { activeReport, activeSession, recordedVideoUrl } = useInterview();
  const report = propReport || activeReport;
  const pillars = report ? getReportPillars(report) : [];

  // Track privacy-respecting report view
  useEffect(() => {
    if (report) {
      analyticsService.trackReportViewed({
        interviewType: report.interviewType || 'technical',
        scoreTier: report.overallScore != null
          ? (report.overallScore >= 80 ? 'strong' : report.overallScore >= 60 ? 'developing' : 'needs_work')
          : 'unscored',
        source: report.source || 'ai'
      });
    }
  }, [report?.id]);

  if (!report) {
    return (
      <div className="max-w-2xl mx-auto py-20 px-4 text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 flex items-center justify-center text-slate-500 mx-auto">
          <Award className="w-6 h-6 text-slate-500" />
        </div>
        <h2 className="text-xl font-bold text-slate-900 dark:text-white">No Evaluation Report Available</h2>
        <p className="text-xs text-slate-500 max-w-sm mx-auto">
          Complete a full mock interview session to unlock your structured interview evaluation.
        </p>
        <button
          onClick={onStartNew}
          className="btn-primary text-xs py-2.5 px-5 mt-2"
        >
          Start Practice Session
        </button>
      </div>
    );
  }

  const handlePrint = () => {
    window.print();
  };

  const isTextSession =
    (report as any).config?.mode === 'text_only' ||
    (report as any).config?.mode === 'text' ||
    activeSession?.config?.mode === 'text_only' ||
    activeSession?.config?.mode === 'text' ||
    report.speechFluency?.isAssessed === false ||
    report.speechFluency?.status === 'not_assessed';

  const totalQuestions =
    report.interviewCoverage?.totalQuestions ||
    activeSession?.questions?.length ||
    report.questionsEvaluated?.length ||
    3;

  const answeredCount =
    report.interviewCoverage?.answeredCount ??
    activeSession?.questions?.filter((q: any) => q.candidateAnswer && q.candidateAnswer.trim().length >= 3).length ??
    ((report.overallScore ?? 0) > 0 ? 1 : 0);

  const coveragePercent =
    report.interviewCoverage?.coveragePercent ??
    Math.min(100, Math.round((answeredCount / Math.max(1, totalQuestions)) * 100));

  const isProvisional =
    report.interviewCoverage?.isProvisional ??
    (answeredCount > 0 && (answeredCount === 1 || answeredCount < Math.ceil(totalQuestions / 2)));

  // Resolve session questions with per-question timing metadata
  const linkedSession =
    (activeSession && activeSession.id === report.sessionId ? activeSession : undefined) ||
    storage.getSessionById(report.sessionId, user?.id);

  const sessionQuestions: InterviewQuestion[] = (() => {
    const baseList =
      report.questionsEvaluated && report.questionsEvaluated.length > 0
        ? report.questionsEvaluated
        : linkedSession?.questions || [];
    const fallbackList = linkedSession?.questions || [];
    return baseList.map((q, idx) => {
      const match = fallbackList.find((sq) => sq.id === q.id) || fallbackList[idx];
      return {
        ...match,
        ...q,
        timeTakenSeconds: typeof q.timeTakenSeconds === 'number' ? q.timeTakenSeconds : match?.timeTakenSeconds
      };
    });
  })();

  const resolvedTimerMode =
    report.timingSummary?.timerMode || linkedSession?.config?.timerMode || 'relaxed';
  const timingSummary = buildSessionTimingSummary(sessionQuestions, resolvedTimerMode);
  const averageTimingClassification =
    timingSummary.averageSeconds != null
      ? classifyAnswerTiming(timingSummary.averageSeconds, true)
      : null;

  const displayCandidateName = (report.candidateName || user?.full_name || user?.name || '').trim() || 'Candidate';
  const displayCompany = (report.company || linkedSession?.config?.companyName || '').trim();
  const displayRole = (report.role || linkedSession?.config?.role || '').trim();
  const roundLabel = (report.interviewType || linkedSession?.config?.interviewType || '').replace(/_/g, ' ').trim();

  return (
    <div className="max-w-5xl mx-auto px-4 py-8 space-y-8">
      {/* Provisional Assessment Banner */}
      {isProvisional && (report.overallScore ?? 0) > 0 && (
        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 flex items-start sm:items-center gap-3 shadow-sm">
          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5 sm:mt-0" />
          <div className="text-xs space-y-0.5">
            <div className="font-bold text-amber-900 dark:text-amber-200 text-sm">
              Provisional Assessment — Limited Evidence
            </div>
            <p className="text-[11px] text-amber-700/80 dark:text-amber-300/80">
              This score reflects your performance on the {answeredCount} question(s) answered ({coveragePercent}% coverage). Complete the full practice interview to unlock a comprehensive placement readiness tier.
            </p>
          </div>
        </div>
      )}
      {/* Session Incomplete / 0 Answers Banner */}
      {report.overallScore === 0 && (
        <div className="p-4 sm:p-5 rounded-2xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-amber-900 dark:text-amber-200 flex items-start sm:items-center gap-3 shadow-lg">
          <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
          <div className="text-xs space-y-0.5">
            <div className="font-bold text-amber-950 dark:text-amber-200 text-sm">
              Session Incomplete: No Answers Recorded (0 / 100)
            </div>
            <p className="text-[11px] text-amber-800 dark:text-amber-300/80">
              No verbal or typed answers were recorded during this session. To uphold academic integrity and prevent fake scores, InterviewBro never fabricates scores for blank responses. Start a new session and speak or type your answers to receive full placement scoring!
            </p>
          </div>
        </div>
      )}

      {/* 1. Header Banner */}
      <div className="p-6 sm:p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-sm relative overflow-hidden">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 relative z-10">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 text-emerald-600 border border-emerald-500/20 text-xs font-semibold mb-3">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Interview Session Completed & Evaluated</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              Performance Evaluation Report
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <span>
                Candidate: <strong className="text-slate-900 dark:text-white">{displayCandidateName}</strong>
              </span>
              {(displayCompany || displayRole) && (
                <>
                  <span>•</span>
                  <span>
                    Target:{' '}
                    {displayCompany && (
                      <strong className="text-slate-900 dark:text-white">{displayCompany}</strong>
                    )}
                    {displayCompany && displayRole ? ' ' : ''}
                    {displayRole && (
                      <span className="text-slate-700 dark:text-slate-200 font-medium">
                        {displayCompany ? `(${displayRole})` : displayRole}
                      </span>
                    )}
                  </span>
                </>
              )}
              {roundLabel && (
                <>
                  <span>•</span>
                  <span className="capitalize">{roundLabel} Round</span>
                </>
              )}
            </p>
          </div>

          {/* Overall Score Badge */}
          <div className="flex items-center gap-4 bg-slate-50 dark:bg-slate-800/60 p-4 rounded-xl border border-slate-200/90 dark:border-slate-700/80 shrink-0">
            {report.overallScore === 0 ? (
              <div className="w-16 h-16 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex flex-col items-center justify-center text-slate-500 dark:text-slate-400 shadow-md">
                <span className="text-2xl font-black leading-none text-slate-900 dark:text-white">0</span>
                <span className="text-[10px] font-bold text-slate-500">/ 100</span>
              </div>
            ) : (
              <div className="w-16 h-16 rounded-xl bg-indigo-600 flex flex-col items-center justify-center text-white shadow-md shadow-indigo-500/25">
                <span className="text-2xl font-black leading-none">{report.overallScore ?? 75}</span>
                <span className="text-[10px] font-bold text-indigo-100">/ 100</span>
              </div>
            )}
            <div className="space-y-0.5">
              <div className="text-xs font-bold text-slate-900 dark:text-white">
                {isProvisional ? 'Answer Quality Score' : 'Overall Readiness'}
              </div>
              <div className="text-[11px] font-medium text-emerald-600">
                {report.overallScore === 0 ? (
                  <span className="text-amber-600 font-semibold">No Answers Submitted (0%)</span>
                ) : isProvisional ? (
                  <span className="text-amber-600 font-semibold">Provisional • {coveragePercent}% Interview Coverage</span>
                ) : (
                  (report.overallScore ?? 75) >= 80
                    ? 'Exceptional Progress • Placement Ready'
                    : (report.overallScore ?? 75) >= 65
                      ? 'Solid Foundation • Ready to Polish'
                      : 'Developing Track • High Growth'
                )}
              </div>
              <div className="text-[10px] text-slate-500">
                {report.overallScore === 0
                  ? 'Session Incomplete'
                  : isProvisional
                  ? `Based on ${answeredCount} of ${totalQuestions} questions answered`
                  : 'Full Session AI Evaluation'}
              </div>
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-3 pt-6 mt-6 border-t border-slate-200/90 dark:border-slate-800">
          <button
            onClick={onStartNew}
            className="btn-primary text-xs py-2 px-4 shadow-sm"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Practice Another Session</span>
          </button>

          <button
            onClick={handlePrint}
            className="btn-secondary text-xs py-2 px-4"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Save / Print PDF Report</span>
          </button>
        </div>
      </div>

      {/* 1.5 Mobile-Friendly Results Snapshot & Privacy-Safe Share Card */}
      <ShareResultsCard
        roleLabel={displayRole || displayCompany || 'Mock Interview Practice'}
        roundLabel={roundLabel}
        overallScore={report.overallScore}
        averageSeconds={timingSummary.averageSeconds}
        questionsAnswered={answeredCount}
        totalQuestions={totalQuestions}
        topStrength={report.strengths?.[0]}
        topImprovement={report.weaknesses?.[0]}
      />

      {/* 2. Dynamic Competency Pillars Score Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {pillars.map((pillar) => {
          const isNotAssessed = pillar.score == null || pillar.isAssessed === false || pillar.status === 'not_assessed';
          return (
            <div key={pillar.key} className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800">
              <div className="text-xs text-slate-500 font-medium">{pillar.label}</div>
              <div className={`text-xl font-bold mt-1 ${isNotAssessed ? 'text-slate-600 dark:text-slate-400' : (pillar.color || 'text-blue-600')}`}>
                {isNotAssessed ? (
                  <span className="text-xs font-semibold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-500 border border-slate-200 dark:border-slate-700">
                    Not Assessed
                  </span>
                ) : (
                  `${pillar.score}%`
                )}
              </div>
              <div className="text-[11px] text-slate-500 font-medium mt-1 truncate" title={pillar.description}>
                {isNotAssessed ? 'Not tested in answered questions' : pillar.description}
              </div>
            </div>
          );
        })}
      </div>

      {/* 2.5 Response Timing & Pacing Summary */}
      {sessionQuestions.length > 0 && (
        <section
          data-testid="timing-summary-section"
          className="p-5 sm:p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-sm space-y-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
            <div>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-xs font-semibold mb-1.5">
                <Clock className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>Response Pacing • {resolvedTimerMode === 'pressure' ? 'Pressure Mode' : 'Relaxed Mode'}</span>
              </div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Question-by-Question Timing Summary
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Aim for about {formatTimeMMSS(TARGET_ANSWER_SECONDS)} per answer for crisp, focused interview storytelling.
              </p>
            </div>

            {/* Session Average Card */}
            <div className="flex items-center gap-3">
              <div className="px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 text-center min-w-[140px]">
                <div className="text-[11px] text-slate-500 font-medium">Average Time / Answer</div>
                <div className="text-xl font-black text-slate-900 dark:text-white font-mono mt-0.5">
                  {timingSummary.averageSeconds != null ? formatTimeMMSS(timingSummary.averageSeconds) : '—'}
                </div>
                {averageTimingClassification ? (
                  <div
                    className={`text-[10px] font-bold mt-0.5 ${
                      averageTimingClassification.verdict === 'good'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : averageTimingClassification.verdict === 'a_bit_long'
                        ? 'text-orange-600 dark:text-orange-400'
                        : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {averageTimingClassification.label} (target ~{formatTimeMMSS(TARGET_ANSWER_SECONDS)})
                  </div>
                ) : (
                  <div className="text-[10px] text-slate-500 mt-0.5">No timed answers</div>
                )}
              </div>
            </div>
          </div>

          {/* Per-question timing breakdown */}
          <div className="space-y-2.5">
            {sessionQuestions.map((q, idx) => {
              const hasAnswer = Boolean(q.candidateAnswer && q.candidateAnswer.trim().length > 0);
              const timing = classifyAnswerTiming(q.timeTakenSeconds, hasAnswer || typeof q.timeTakenSeconds === 'number');
              const badgeStyles =
                timing.verdict === 'good'
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                  : timing.verdict === 'a_bit_long'
                  ? 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30'
                  : timing.verdict === 'too_short'
                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700';

              return (
                <div
                  key={q.id || idx}
                  className="p-3.5 sm:p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-extrabold text-blue-600 dark:text-[#C5F36B]">
                        Q{idx + 1}
                      </span>
                      {q.isFollowUp && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-[10px] font-semibold">
                          Follow-Up
                        </span>
                      )}
                      <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${badgeStyles}`}>
                        {timing.label}
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                      {q.questionText}
                    </p>
                  </div>

                  <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-200/70 dark:border-slate-700/60">
                    <div className="flex items-center gap-1.5 font-mono text-sm font-black text-slate-900 dark:text-white">
                      <Clock className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                      <span>{timing.formattedTime}</span>
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-400 sm:text-right font-medium">
                      {timing.verdict === 'unanswered'
                        ? timing.friendlyMessage
                        : `You took ${timing.formattedTime}, aim for about ${timing.formattedTarget}`}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 3. Speech Fluency & Verbal Delivery Breakdown */}
      {isTextSession ? (
        <section className="p-6 sm:p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
            <div>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 text-xs font-semibold mb-1">
                <MicOff className="w-3.5 h-3.5 text-slate-500" />
                <span>Speech Delivery & Articulation</span>
              </div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Speech Fluency Analysis
              </h2>
            </div>
            <span className="px-3 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-bold border border-slate-200 dark:border-slate-700">
              Not Assessed — Text-Only Mode
            </span>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed">
            Verbal articulation, speech pacing, and filler sound analysis are evaluated exclusively in Voice Mode. Because this session was completed in Text Mode, no spoken fluency metrics were assessed. Select Voice Mode in your next session to practice spoken delivery.
          </p>
        </section>
      ) : (
        <section className="p-6 sm:p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-sm space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
            <div>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-xs font-semibold mb-1">
                <Mic className="w-3.5 h-3.5 text-blue-600" />
                <span>Speech Delivery & Articulation</span>
              </div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Speech Fluency & Filler Words Analysis
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Objective evaluation of hesitation sounds ("hum", "aaa", "um", "uh") and verbal delivery pacing
                {report.speechFluency?.spokenCount ? ` • Based on ${report.speechFluency.spokenCount} verified spoken response(s)` : ''}
              </p>
            </div>

            <div className="flex items-center gap-3">
                <div className="px-4 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 text-center">
                <div className="text-[11px] text-slate-600 dark:text-slate-400 font-medium">Fluency Score</div>
                <div className="text-xl font-black text-blue-600 dark:text-blue-400">
                  {report.speechFluency?.overallFluencyScore != null ? `${report.speechFluency.overallFluencyScore}%` : 'N/A'}
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 space-y-1">
              <div className="text-xs text-slate-600 dark:text-slate-400 font-medium">Total Filler Sounds</div>
              <div className="text-2xl font-black text-slate-900 dark:text-white">
                {report.speechFluency?.totalFillers ?? 0}
              </div>
              <div className="text-[11px] text-slate-600 dark:text-slate-400">
                Across spoken answers
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 space-y-1">
              <div className="text-xs text-slate-600 dark:text-slate-400 font-medium">Filler Speech Density</div>
              <div className="text-2xl font-black text-slate-900 dark:text-white">
                {report.speechFluency?.fillerDensity ?? 0}%
              </div>
              <div className="text-[11px] text-slate-600 dark:text-slate-400">
                {(report.speechFluency?.fillerDensity ?? 0) <= 5 ? 'Excellent verbal control' : 'Practice deliberate silent pauses'}
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 space-y-1">
              <div className="text-xs text-slate-600 dark:text-slate-400 font-medium">Most Frequent Hesitations</div>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {report.speechFluency?.topFillers && report.speechFluency.topFillers.length > 0 ? (
                  report.speechFluency.topFillers.map((tf, i) => (
                    <span key={i} className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 font-semibold text-xs shadow-xs">
                      "{tf.word}" × {tf.count}
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">Zero filler words detected!</span>
                )}
              </div>
            </div>
          </div>

          {report.speechFluency?.deliveryAdvice && (
            <div className="p-4 rounded-xl bg-blue-50/80 dark:bg-blue-950/40 border border-blue-200/80 dark:border-blue-800/60 text-xs text-blue-950 dark:text-blue-200 flex items-start gap-2.5">
              <Sparkles className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
              <div className="leading-relaxed">
                <strong className="text-blue-950 dark:text-blue-100 font-bold block mb-0.5">Delivery Coach Insight:</strong>
                {report.speechFluency.deliveryAdvice}
              </div>
            </div>
          )}
        </section>
      )}

      {/* 3.5 Video Presence & Observable Presentation Summary (Shown only for video sessions / reports) */}
      {report.videoPresence && (
        <section
          data-testid="video-presence-section"
          className="p-6 sm:p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-sm space-y-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
            <div>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-violet-50 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300 border border-violet-200 dark:border-violet-800 text-xs font-semibold mb-1">
                <Video className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                <span>Optional Video Presence Observations</span>
              </div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Separated Delivery Channels: Answer vs. Voice vs. Video Framing
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Video observations reflect camera framing, lighting, and audio-video clarity only — missing or skipped video never lowers your voice or answer quality scores.
              </p>
            </div>

            {report.videoPresence.cleanupVerified && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[11px] font-bold shrink-0">
                <Shield className="w-3.5 h-3.5" />
                <span>Temp Video Deleted & Verified</span>
              </span>
            )}
          </div>

          {/* Separate Score Strip across Answer Quality, Voice Fluency, and Video Observations */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80">
              <div className="text-[11px] text-slate-500 font-medium">Answer Quality Score</div>
              <div className="text-xl font-black text-indigo-600 dark:text-indigo-400 mt-0.5">
                {report.answerQualityScore != null
                  ? `${report.answerQualityScore}%`
                  : report.overallScore != null
                  ? `${report.overallScore}%`
                  : 'N/A'}
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80">
              <div className="text-[11px] text-slate-500 font-medium">Voice & Speech Fluency</div>
              <div className="text-xl font-black text-blue-600 dark:text-blue-400 mt-0.5">
                {report.speechFluency?.overallFluencyScore != null
                  ? `${report.speechFluency.overallFluencyScore}%`
                  : 'N/A'}
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80">
              <div className="text-[11px] text-slate-500 font-medium">Video Analysis Source</div>
              <div className="text-xs font-bold text-slate-800 dark:text-slate-200 mt-1.5">
                {report.videoPresence.analysisMethod === 'gemini_video'
                  ? 'Gemini Observable Video Review'
                  : report.videoPresence.analysisMethod === 'local_checks'
                  ? 'On-Device Framing & Lighting Checks'
                  : 'Skipped / Not Assessed'}
              </div>
            </div>
          </div>

          {report.videoPresence.isAssessed && report.videoPresence.metrics ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 space-y-1">
                <div className="text-xs text-slate-500 font-medium flex items-center gap-1.5">
                  <Eye className="w-3.5 h-3.5 text-violet-500" />
                  <span>Camera Framing & Visibility</span>
                </div>
                <div className="text-2xl font-black text-slate-900 dark:text-white">
                  {report.videoPresence.metrics.framingScore != null
                    ? `${report.videoPresence.metrics.framingScore}%`
                    : 'N/A'}
                </div>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 space-y-1">
                <div className="text-xs text-slate-500 font-medium flex items-center gap-1.5">
                  <Sun className="w-3.5 h-3.5 text-amber-500" />
                  <span>Lighting & Exposure Balance</span>
                </div>
                <div className="text-2xl font-black text-slate-900 dark:text-white">
                  {report.videoPresence.metrics.lightingScore != null
                    ? `${report.videoPresence.metrics.lightingScore}%`
                    : 'N/A'}
                </div>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 space-y-1">
                <div className="text-xs text-slate-500 font-medium flex items-center gap-1.5">
                  <Video className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Audio-Video Clarity</span>
                </div>
                <div className="text-2xl font-black text-slate-900 dark:text-white">
                  {report.videoPresence.metrics.audioVideoClarityScore != null
                    ? `${report.videoPresence.metrics.audioVideoClarityScore}%`
                    : 'N/A'}
                </div>
              </div>
            </div>
          ) : (
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 text-xs text-slate-600 dark:text-slate-300">
              {report.videoPresence.reason || 'Video presence metrics were not assessed for this session.'}
            </div>
          )}

          {report.videoPresence.observations && report.videoPresence.observations.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/80 space-y-2">
                <div className="text-xs font-bold text-slate-900 dark:text-white">Observable Notes</div>
                <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                  {report.videoPresence.observations.map((obs, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="text-violet-500 font-bold">•</span>
                      <span>{obs}</span>
                    </li>
                  ))}
                </ul>
              </div>
              {report.videoPresence.recommendations && report.videoPresence.recommendations.length > 0 && (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/80 space-y-2">
                  <div className="text-xs font-bold text-slate-900 dark:text-white">Practical Video Framing Exercises</div>
                  <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                    {report.videoPresence.recommendations.map((rec, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="text-emerald-500 font-bold">→</span>
                        <span>{rec}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          <p className="text-[11px] text-slate-500 leading-relaxed flex items-start gap-2 pt-1">
            <Shield className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0 mt-0.5" />
            <span>{report.videoPresence.disclaimer}</span>
          </p>
        </section>
      )}

      {/* 4. Verbal Mentor Debrief & Summary */}
      <section className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-blue-600" />
            <span>Interviewer Debrief & Verbal Feedback</span>
          </h2>
          <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-slate-700 font-medium">
            Objective Coaching
          </span>
        </div>
        <div className="p-4 sm:p-5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border-l-4 border-l-indigo-500 border-t border-r border-b border-slate-200/70 dark:border-slate-700/80">
          <p className="text-xs sm:text-sm text-slate-900 dark:text-slate-100 leading-relaxed italic">
            "{report.summary}"
          </p>
        </div>
      </section>

      {/* 4. Recorded Video Playback (if saved locally) */}
      {recordedVideoUrl && (
        <section className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Film className="w-4 h-4 text-blue-600" />
                <span>Recorded Mock Interview Session</span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Review your delivery, camera posture, and speaking pace
              </p>
            </div>
            <a
              href={recordedVideoUrl}
              download={`interviewbro-${(displayCompany || 'interview').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-session.webm`}
              className="btn-secondary text-xs py-1.5 px-3"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download Recording (.webm)</span>
            </a>
          </div>

          <div className="relative aspect-video max-w-2xl mx-auto rounded-2xl bg-black border border-slate-200/90 overflow-hidden shadow-xl">
            <video
              src={recordedVideoUrl}
              controls
              playsInline
              className="w-full h-full object-cover"
            />
          </div>

          <p className="text-[11px] text-slate-500 text-center flex items-center justify-center gap-1.5">
            <Shield className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            <span>Recording is stored locally in your browser memory and is never transmitted to remote servers.</span>
          </p>
        </section>
      )}

      {/* 5. Strengths & Growth Opportunities */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Strengths */}
        <div className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 space-y-3">
          <div>
            <h2 className="text-sm font-bold text-emerald-600 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              <span>What You Did Really Well</span>
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Standout competencies demonstrated during your session
            </p>
          </div>
          <ul className="space-y-2 text-xs text-slate-900 dark:text-slate-200 pt-1">
            {report.strengths.map((str, idx) => (
              <li key={idx} className="flex items-start gap-2.5 p-2.5 rounded-xl bg-emerald-500/5 border border-emerald-500/15">
                <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                <span className="leading-relaxed">{str}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* Growth Opportunities */}
        <div className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 space-y-3">
          <div>
            <h2 className="text-sm font-bold text-amber-700 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-amber-600" />
              <span>Opportunities to Polish & Elevate</span>
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              High-impact refinements to elevate your response to top percentile
            </p>
          </div>
          <ul className="space-y-2 text-xs text-slate-900 dark:text-slate-200 pt-1">
            {report.weaknesses.map((w, idx) => (
              <li key={idx} className="flex items-start gap-2.5 p-2.5 rounded-xl bg-amber-500/5 border border-amber-500/15">
                <Sparkles className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                <span className="leading-relaxed">{w}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* 6. Actionable Suggestions & Key Topics */}
      <section className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 space-y-4">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Lightbulb className="w-4 h-4 text-blue-600" />
            <span>Actionable Coaching Tips & Next Steps</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Practical habits you can practice right away for immediate impact
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 space-y-2.5">
            <div className="text-xs font-bold text-slate-900 dark:text-white">Actionable Delivery Habits:</div>
            <ul className="space-y-2 text-xs text-slate-700 dark:text-slate-300">
              {report.actionableImprovements.map((tip, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="text-blue-600 font-bold">•</span>
                  <span className="leading-relaxed">{tip}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80/70 space-y-2.5">
            <div className="text-xs font-bold text-slate-900 dark:text-white">Key Topics to Review for Next Time:</div>
            <div className="flex flex-wrap gap-2 pt-1">
              {report.recommendedTopics.map((topic, idx) => (
                <span key={idx} className="px-2.5 py-1 rounded-lg text-xs bg-white dark:bg-slate-800 border border-slate-200/90 dark:border-slate-700 text-slate-900 dark:text-slate-100 font-medium">
                  {topic}
                </span>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 7. Question-by-Question Model Comparisons */}
      {report.exampleImprovedAnswers && report.exampleImprovedAnswers.length > 0 && (
        <section className="space-y-4">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-blue-600" />
              <span>Question-by-Question Coaching & Model Answers</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Compare your answer with a structured model response calibrated to the round type
            </p>
          </div>

          <div className="space-y-4">
            {report.exampleImprovedAnswers.map((ex, idx) => (
              <div key={idx} className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 space-y-3">
                <div className="text-xs font-bold text-slate-900 dark:text-white">
                  Q{idx + 1}: {ex.question}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80">
                    <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">What You Shared:</div>
                    <p className="text-slate-600 dark:text-slate-300 italic leading-relaxed">{ex.originalSummary}</p>
                  </div>

                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-blue-200 dark:border-blue-800/60">
                    <div className="text-[11px] font-semibold text-blue-600 mb-1">
                      {report.interviewType === 'technical'
                        ? 'Coaching Model (Technical Best Practice):'
                        : report.interviewType === 'system_design'
                        ? 'Coaching Model (System Architecture Approach):'
                        : report.interviewType === 'behavioral' || report.interviewType === 'hr'
                        ? 'Coaching Model (STAR Framework):'
                        : 'Coaching Model (Structured Delivery):'}
                    </div>
                    <p className="text-slate-900 dark:text-slate-100 font-medium leading-relaxed">{ex.improvedAnswer}</p>
                    <div className="mt-2 text-[10px] text-blue-600">
                      <strong>Why this elevates your response:</strong> {ex.whyBetter}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 8. 7-Day Growth Plan */}
      {report.prepPlan && report.prepPlan.length > 0 && (
        <section className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 space-y-4">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Calendar className="w-4 h-4 text-blue-600" />
              <span>Your 7-Day Placement Growth Plan</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Take small, steady steps each day to build confidence and polish your technical communication
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {report.prepPlan.map((phase, idx) => (
              <div key={idx} className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 space-y-2">
                <div className="text-xs font-bold text-blue-600 dark:text-blue-400">{phase.dayOrPhase}</div>
                <div className="text-xs text-slate-900 dark:text-slate-100 font-medium">{phase.focus}</div>
                <ul className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300 pt-1">
                  {phase.actionItems.map((act, i) => (
                    <li key={i} className="flex items-start gap-1.5">
                      <span className="text-blue-600">•</span>
                      <span>{act}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
