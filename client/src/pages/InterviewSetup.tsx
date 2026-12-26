import React, { useState, useEffect, useRef } from 'react';
import {
  Sparkles,
  Mic,
  FileText,
  Terminal,
  Users,
  GraduationCap,
  ArrowRight,
  Check,
  AlertCircle,
  CheckCircle2,
  Volume2,
  Briefcase,
  Building2,
  Sliders,
  ChevronDown,
  ChevronUp,
  Layers,
  Clock,
  EyeOff,
  Video
} from 'lucide-react';
import { FEATURE_FLAGS } from '../config/featureFlags';
import { getCompanyTrack } from '../data/companyTracks';
import {
  InterviewConfig,
  ExperienceLevel,
  InterviewType,
  CompanyCategory,
  DifficultyLevel,
  InterviewDeliveryMode,
  InterviewTimerMode
} from '../types';
import {
  DEFAULT_QUESTION_COUNT,
  QUESTION_COUNT_PRESETS,
  MIN_CUSTOM_QUESTIONS,
  MAX_CUSTOM_QUESTIONS,
  validateCustomQuestionCount
} from '../utils/interviewTiming';
import { useInterview } from '../context/InterviewContext';
import { useAuth } from '../context/AuthContext';
import {
  testMicrophoneAccess,
  createAudioMeter,
  releaseMediaStream,
  getBrowserVoiceCapabilities,
  MicrophoneErrorInfo,
  BrowserVoiceCapabilities
} from '../services/microphoneService';
import { tts } from '../services/speech';
import { analyticsService } from '../services/analytics';

interface InterviewSetupProps {
  onStart: () => void;
  onNavigate: (route: string) => void;
}

const POPULAR_ROLE_SUGGESTIONS = [
  'Software Engineer',
  'Frontend Developer (React)',
  'Backend Developer (Python/Node)',
  'Data Analyst',
  'Financial Analyst',
  'Business Analyst',
  'Marketing Specialist',
  'HR Executive',
  'Academic Viva / Project'
];

const POPULAR_COMPANY_SUGGESTIONS = [
  'Google',
  'Amazon',
  'TCS / Infosys',
  'Tech Startup',
  'Deloitte / Consulting',
  'University Examination Board'
];

type RoundFocusKey = 'mixed' | 'technical' | 'hr' | 'academic';

interface RoundFocusOption {
  id: RoundFocusKey;
  label: string;
  badge: string;
  desc: string;
  icon: React.ReactNode;
}

const ROUND_OPTIONS: RoundFocusOption[] = [
  {
    id: 'mixed',
    label: 'All-Round Comprehensive',
    badge: 'Recommended',
    desc: 'Balanced mix of technical knowledge, situational judgment, and communication',
    icon: <Sparkles className="w-4 h-4 text-[#C5F36B] dark:text-[#C5F36B]" />
  },
  {
    id: 'technical',
    label: 'Technical & Domain Deep-Dive',
    badge: 'Core Skills',
    desc: 'Domain problem solving, system architecture, core concepts & real-world tasks',
    icon: <Terminal className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
  },
  {
    id: 'hr',
    label: 'HR & Behavioral',
    badge: 'STAR Method',
    desc: 'Situational experiences, teamwork, cultural fit, strengths and career vision',
    icon: <Users className="w-4 h-4 text-amber-600 dark:text-amber-400" />
  },
  {
    id: 'academic',
    label: 'Academic Viva & Projects',
    badge: 'College / Degree',
    desc: 'Degree syllabus topics, final-year project defense, and theoretical fundamentals',
    icon: <GraduationCap className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
  }
];

export const InterviewSetup: React.FC<InterviewSetupProps> = ({ onStart, onNavigate }) => {
  const { user, quota, candidateProfile } = useAuth();
  const { startNewSession } = useInterview();

  useEffect(() => {
    tts.warmup();
  }, []);

  // Target Role & Company
  const rawDefaultRole = candidateProfile?.targetRole || user?.target_role || user?.role_target;
  const defaultRole = (rawDefaultRole && !/mpc|entrance\s*examination|jee\s*\/\s*neet/i.test(rawDefaultRole))
    ? rawDefaultRole
    : 'Software Engineer';
  const [role, setRole] = useState<string>(defaultRole);
  const [company, setCompany] = useState<string>('Google');

  // Round Focus & Format
  const [roundFocus, setRoundFocus] = useState<RoundFocusKey>('mixed');
  const [mode, setMode] = useState<InterviewDeliveryMode>('voice_only');
  const [experienceLevel, setExperienceLevel] = useState<ExperienceLevel>(
    () => user?.experience_level || (candidateProfile?.currentStatus === 'Student' ? 'student' : 'fresher')
  );

  // Settings
  const [difficulty, setDifficulty] = useState<DifficultyLevel>('intermediate');
  const [questionCountMode, setQuestionCountMode] = useState<'preset' | 'custom'>('preset');
  const [questionCount, setQuestionCount] = useState<number>(DEFAULT_QUESTION_COUNT);
  const [customQuestionInput, setCustomQuestionInput] = useState<string>('');
  const [timerMode, setTimerMode] = useState<InterviewTimerMode>('relaxed');
  const [durationMinutes, setDurationMinutes] = useState<number>(15);
  const [language, setLanguage] = useState<string>(candidateProfile?.preferredLanguage || 'English');

  // Optional Context
  const [showAdvanced, setShowAdvanced] = useState<boolean>(false);
  const [jobDescription, setJobDescription] = useState<string>('');
  const [resumeText, setResumeText] = useState<string>(() => {
    try {
      return sessionStorage.getItem('interviewbro_active_resume_text') || candidateProfile?.resumeText || '';
    } catch {
      return candidateProfile?.resumeText || '';
    }
  });

  // State & Loading
  const [isStartingSession, setIsStartingSession] = useState<boolean>(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [showQuotaModal, setShowQuotaModal] = useState<boolean>(false);

  // Pre-interview Microphone Test
  const [voiceCapabilities] = useState<BrowserVoiceCapabilities>(() => getBrowserVoiceCapabilities());
  const [isTestingMic, setIsTestingMic] = useState<boolean>(false);
  const [testAudioLevel, setTestAudioLevel] = useState<number>(0);
  const [testMicPassed, setTestMicPassed] = useState<boolean>(false);
  const [testMicError, setTestMicError] = useState<MicrophoneErrorInfo | null>(null);
  const testStreamRef = useRef<MediaStream | null>(null);
  const testMeterRef = useRef<{ stop: () => void } | null>(null);

  useEffect(() => {
    return () => {
      if (testMeterRef.current) testMeterRef.current.stop();
      if (testStreamRef.current) releaseMediaStream(testStreamRef.current);
    };
  }, []);

  const stopMicTest = () => {
    if (testMeterRef.current) {
      testMeterRef.current.stop();
      testMeterRef.current = null;
    }
    if (testStreamRef.current) {
      releaseMediaStream(testStreamRef.current);
      testStreamRef.current = null;
    }
    setIsTestingMic(false);
    setTestAudioLevel(0);
  };

  const startMicTest = async () => {
    stopMicTest();
    setTestMicError(null);
    setTestMicPassed(false);
    setIsTestingMic(true);

    const result = await testMicrophoneAccess();
    if (result.success && result.stream) {
      testStreamRef.current = result.stream;
      setTestMicPassed(true);
      const meter = createAudioMeter(result.stream, (volume) => {
        setTestAudioLevel(volume);
      });
      testMeterRef.current = meter;
    } else {
      setIsTestingMic(false);
      setTestMicError(result.error || null);
    }
  };

  // Matched company track if available
  const matchedTrack = getCompanyTrack(company.trim());
  const companyCategory: CompanyCategory = (matchedTrack?.category as CompanyCategory) || 'Product Unicorn';

  const customValidation = questionCountMode === 'custom'
    ? validateCustomQuestionCount(customQuestionInput)
    : { valid: true, count: questionCount };

  const effectiveQuestionCount = questionCountMode === 'custom'
    ? (customValidation.count ?? questionCount)
    : questionCount;

  const handleStartInterview = async (quickPresetOverrides?: { questionCount?: number }) => {
    stopMicTest();
    setStartError(null);

    const useQuickCount = quickPresetOverrides?.questionCount;
    if (!useQuickCount && questionCountMode === 'custom' && !customValidation.valid) {
      setStartError(customValidation.message || `Please enter between ${MIN_CUSTOM_QUESTIONS} and ${MAX_CUSTOM_QUESTIONS} questions.`);
      return;
    }

    const isAcademic = roundFocus === 'academic';
    const effectiveInterviewType: InterviewType =
      roundFocus === 'academic' ? 'technical' : (roundFocus === 'hr' ? 'hr' : (roundFocus === 'technical' ? 'technical' : 'mixed'));

    const effectiveRole = role.trim() || 'Software Engineer';
    const effectiveCompany = company.trim() || 'Top Tech Employer';
    const finalQuestionCount = useQuickCount || effectiveQuestionCount;

    const config: InterviewConfig = {
      role: effectiveRole,
      experienceLevel,
      interviewType: effectiveInterviewType,
      companyName: effectiveCompany,
      companyCategory: isAcademic ? 'Academic Preparation' : companyCategory,
      difficulty,
      durationMinutes: Math.max(5, Math.round(finalQuestionCount * 2)),
      questionCount: finalQuestionCount,
      language,
      mode,
      videoUploadConsent: false,
      timerMode,
      jobDescription: jobDescription.trim() || undefined,
      resumeText: resumeText.trim() || candidateProfile?.resumeText || (user as any)?.resume_text || undefined,
      resumeFileName: candidateProfile?.resumeFileName || (user as any)?.resume_file_name || undefined,
      companyTrack: isAcademic ? undefined : (matchedTrack || undefined),

      // Profile context & stream metadata
      isAcademic,
      educationLevel: candidateProfile?.educationLevel || (user as any)?.education_level || 'UG',
      academicStream: candidateProfile?.degreeStream || (user as any)?.degree_stream || undefined,
      degreeCourse: candidateProfile?.degreeStream || (user as any)?.degree_stream || effectiveRole,
      candidateProfile: candidateProfile || undefined
    };

    setIsStartingSession(true);
    try {
      await startNewSession(config);
      try {
        sessionStorage.removeItem('interviewbro_active_resume_text');
      } catch {
        // Ignore storage errors
      }
      onStart();
    } catch (err: any) {
      if (err.code === 'QUOTA_EXCEEDED' || err.status === 402) {
        analyticsService.trackQuotaHit({ context: 'setup_api_rejected' });
        setShowQuotaModal(true);
      } else if (err.code === 'RATE_LIMIT_EXCEEDED' || err.status === 429) {
        setStartError(err.message || 'Rate limit reached. Please wait a moment before trying again.');
      } else if (err.code === 'UNAUTHORIZED' || err.status === 401) {
        setStartError('Please sign in to start your AI mock interview session.');
      } else {
        setStartError(err.message || 'Failed to start interview session. Please check your network connection.');
      }
    } finally {
      setIsStartingSession(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-3 sm:px-4 py-4 sm:py-8 space-y-4 sm:space-y-6">
      {/* Header (Fully visible & responsive in both light & dark themes) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 sm:pb-5 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2 mb-1.5">
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/30 flex items-center gap-1.5">
              <Sparkles className="w-3 h-3 text-indigo-600 dark:text-indigo-400" />
              <span>AI Interview Studio</span>
            </span>
          </div>
          <h1 className="text-xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            Ready to Practice?
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-0.5 font-medium">
            Jump right into a 5-question round in one tap, or fine-tune every setting below.
          </p>
        </div>

        <div className="self-start sm:self-auto flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-[#1C1C1F] border border-zinc-200 dark:border-[#2E2E33] text-xs font-semibold text-slate-700 dark:text-slate-300">
          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
          <span>
            Plan: <strong className="text-emerald-700 dark:text-emerald-400 font-extrabold">Unlimited Practice</strong>
          </span>
        </div>
      </div>

      {/* ONE-TAP QUICK START HERO CARD */}
      <div className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl bg-gradient-to-br from-indigo-600/10 via-white to-violet-600/10 dark:from-indigo-500/15 dark:via-[#0F172A] dark:to-violet-500/10 border border-indigo-200 dark:border-indigo-500/30 shadow-md flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1.5 min-w-0">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-indigo-600 text-white text-[10px] font-extrabold uppercase tracking-wider">
            One-Tap Start
          </div>
          <h2 className="text-base sm:text-xl font-extrabold text-slate-900 dark:text-white">
            Start {DEFAULT_QUESTION_COUNT}-Question Round for {role.trim() || 'Software Engineer'}
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-300 flex flex-wrap items-center gap-1.5">
            <span>{company.trim() || 'Top Tech Employer'}</span>
            <span>•</span>
            <span className="capitalize">{roundFocus} round</span>
            <span>•</span>
            <span>{mode === 'voice_only' ? 'Voice' : 'Text'}</span>
            <span>•</span>
            <span>{timerMode === 'pressure' ? 'Pressure timer' : 'Relaxed timer'}</span>
          </p>
        </div>

        <button
          type="button"
          disabled={isStartingSession}
          onClick={() => handleStartInterview({ questionCount: DEFAULT_QUESTION_COUNT })}
          className="w-full md:w-auto px-6 py-3.5 min-h-[50px] rounded-xl sm:rounded-2xl bg-indigo-600 hover:bg-indigo-500 text-white font-extrabold text-sm sm:text-base shadow-lg shadow-indigo-500/30 transition-all flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer touch-manipulation shrink-0"
        >
          {isStartingSession ? (
            <>
              <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              <span>Starting Session...</span>
            </>
          ) : (
            <>
              <span>Start 5-Question Interview</span>
              <ArrowRight className="w-4 h-4" />
            </>
          )}
        </button>
      </div>

      <div className="flex items-center gap-3 pt-1">
        <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Customize Your Setup (Optional)
        </span>
        <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
      </div>

      {/* CARD 1: ROLE & COMPANY (Primary Target) */}
      <div className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl bg-white dark:bg-[#1C1C1F] border border-zinc-200 dark:border-[#2E2E33] shadow-sm space-y-4 sm:space-y-5">
        {/* Target Role */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between flex-wrap gap-1">
            <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-[#9AA4B2] flex items-center gap-2">
              <Briefcase className="w-3.5 h-3.5 text-blue-600 dark:text-[#C5F36B]" />
              <span>1. Target Job Role or Domain</span>
            </label>
            {candidateProfile?.degreeStream && (
              <span className="text-[11px] text-slate-600 dark:text-[#9AA4B2]">
                Aligned with <strong className="text-slate-900 dark:text-white font-semibold">{candidateProfile.degreeStream}</strong>
              </span>
            )}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {POPULAR_ROLE_SUGGESTIONS.map((r) => {
              const isSelected = role.toLowerCase() === r.toLowerCase();
              return (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRole(r)}
                  className={`px-3 py-1.5 min-h-[34px] rounded-xl text-xs font-semibold border transition-all touch-manipulation flex items-center ${
                    isSelected
                      ? 'bg-[#C5F36B] border-[#C5F36B] text-[#080B11] font-bold shadow-md shadow-[#C5F36B]/20'
                      : 'bg-slate-100 dark:bg-[#121826] border-slate-200 dark:border-white/[0.06] text-slate-700 dark:text-[#9AA4B2] hover:bg-slate-200 dark:hover:bg-white/[0.05] hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {r}
                </button>
              );
            })}
          </div>

          <input
            type="text"
            value={role}
            onChange={(e) => setRole(e.target.value)}
            placeholder="Or type custom role (e.g. Flutter Developer, Cloud Engineer, Tax Associate)..."
            className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#121826] border border-slate-200 dark:border-white/[0.08] text-base sm:text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-[#9AA4B2]/50 focus:outline-none focus:border-[#C5F36B] transition-colors touch-manipulation"
          />
        </div>

        {/* Target Company or Exam Board */}
        <div className="space-y-2.5 pt-3 border-t border-slate-100 dark:border-white/[0.06]">
          <div className="flex items-center justify-between flex-wrap gap-1">
            <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-[#9AA4B2] flex items-center gap-2">
              <Building2 className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
              <span>2. Target Company or Pattern</span>
            </label>
            <span className="text-[11px] text-slate-500 dark:text-[#9AA4B2]">Adapts question difficulty & style</span>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {POPULAR_COMPANY_SUGGESTIONS.map((c) => {
              const isSelected = company.toLowerCase() === c.toLowerCase();
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCompany(c)}
                  className={`px-3 py-1.5 min-h-[34px] rounded-xl text-xs font-semibold border transition-all touch-manipulation flex items-center ${
                    isSelected
                      ? 'bg-[#C5F36B] border-[#C5F36B] text-[#080B11] font-bold shadow-md shadow-[#C5F36B]/20'
                      : 'bg-slate-100 dark:bg-[#121826] border-slate-200 dark:border-white/[0.06] text-slate-700 dark:text-[#9AA4B2] hover:bg-slate-200 dark:hover:bg-white/[0.05] hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {c}
                </button>
              );
            })}
          </div>

          <input
            type="text"
            value={company}
            onChange={(e) => setCompany(e.target.value)}
            placeholder="Or enter specific employer (e.g. Microsoft, Flipkart, Swiggy, TCS Ninja, AIIMS)..."
            className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#121826] border border-slate-200 dark:border-white/[0.08] text-base sm:text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-[#9AA4B2]/50 focus:outline-none focus:border-[#C5F36B] transition-colors touch-manipulation"
          />
        </div>
      </div>

      {/* CARD 2: ROUND FOCUS & DELIVERY MODE */}
      <div className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl bg-white dark:bg-[#0B0F19] border border-slate-200 dark:border-white/[0.08] shadow-sm space-y-4 sm:space-y-5">
        {/* Round Focus Options */}
        <div className="space-y-3">
          <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-[#9AA4B2] flex items-center gap-2">
            <Layers className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            <span>3. Interview Round Focus</span>
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {ROUND_OPTIONS.map((opt) => {
              const isSelected = roundFocus === opt.id;
              return (
                <div
                  key={opt.id}
                  onClick={() => setRoundFocus(opt.id)}
                  className={`p-3.5 rounded-2xl border cursor-pointer transition-all flex flex-col justify-between ${
                    isSelected
                      ? 'bg-indigo-50/80 dark:bg-indigo-500/15 border-indigo-600 dark:border-indigo-400 shadow-sm ring-1 ring-indigo-600/40 dark:ring-indigo-400/40'
                      : 'bg-slate-50 dark:bg-[#0F172A] border-slate-200 dark:border-slate-800 hover:border-indigo-300 dark:hover:border-slate-600'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <div className="flex items-center gap-2">
                        {opt.icon}
                        <span className="text-xs font-bold text-slate-900 dark:text-white">{opt.label}</span>
                      </div>
                      <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                        isSelected
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                      }`}>
                        {opt.badge}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">{opt.desc}</p>
                  </div>
                  {isSelected && (
                    <div className="mt-2 pt-2 border-t border-indigo-500/20 flex items-center justify-end gap-1 text-[11px] text-indigo-700 dark:text-indigo-300 font-bold">
                      <Check className="w-3 h-3" />
                      <span>Active Selection</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Practice Mode (Voice vs Text) */}
        <div className="space-y-3 pt-3 border-t border-slate-100 dark:border-white/[0.06]">
          <div className="flex items-center justify-between">
            <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-[#9AA4B2] flex items-center gap-2">
              <Mic className="w-3.5 h-3.5 text-rose-500 dark:text-rose-400" />
              <span>4. Practice Delivery Format</span>
            </label>
            <span className="text-[11px] text-slate-500 dark:text-[#9AA4B2]">
              {FEATURE_FLAGS.videoInterviewIntelligence
                ? 'Voice (default), optional Video + Voice, or silent Text'
                : 'Interactive verbal or silent keyboard'}
            </span>
          </div>

          <div className={`grid grid-cols-1 ${FEATURE_FLAGS.videoInterviewIntelligence ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-3`}>
            {/* Interactive Voice Mode */}
            <div
              onClick={() => {
                setMode('voice_only');
                setTestMicError(null);
              }}
              className={`p-4 rounded-2xl border cursor-pointer transition-all ${
                mode === 'voice_only'
                  ? 'bg-indigo-50/80 dark:bg-indigo-500/15 border-indigo-600 dark:border-indigo-400 ring-1 ring-indigo-600/40 dark:ring-indigo-400/40'
                  : 'bg-slate-50 dark:bg-[#0F172A] border-slate-200 dark:border-slate-800 hover:border-indigo-300 dark:hover:border-slate-600'
              }`}
            >
              <div className="flex items-center justify-between mb-1.5">
                <div className="flex items-center gap-2">
                  <div className="p-2 rounded-xl bg-rose-500/15 text-rose-600 dark:text-rose-400">
                    <Mic className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <span>Interactive Voice</span>
                      <span className="text-[9px] px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 font-bold">
                        Popular
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-[#9AA4B2]">Spoken Q&A with live transcription</div>
                  </div>
                </div>
                {mode === 'voice_only' && <Check className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />}
              </div>
              <p className="text-[11px] text-slate-600 dark:text-[#9AA4B2] mt-2 leading-relaxed">
                Interviewer reads questions aloud. You speak naturally to simulate realistic verbal interviews.
              </p>

              {/* Inline Quick Mic Test */}
              {mode === 'voice_only' && (
                <div className="mt-3 pt-3 border-t border-slate-200 dark:border-white/[0.06] flex items-center justify-between gap-2">
                  {isTestingMic ? (
                    <div className="flex items-center gap-2 w-full">
                      <div className="flex-1 h-2 rounded-full bg-slate-200 dark:bg-black/40 overflow-hidden border border-slate-300 dark:border-white/[0.06]">
                        <div
                          className="h-full bg-emerald-500 dark:bg-[#C5F36B] transition-all duration-75"
                          style={{ width: `${Math.max(testAudioLevel, 8)}%` }}
                        />
                      </div>
                      <span className="text-[10px] font-mono text-emerald-700 dark:text-[#C5F36B] font-bold">{testAudioLevel}%</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          stopMicTest();
                        }}
                        className="text-[10px] text-rose-700 dark:text-rose-300 font-bold px-2 py-0.5 rounded bg-rose-500/15 hover:bg-rose-500/25"
                      >
                        Done
                      </button>
                    </div>
                  ) : (
                    <>
                      <span className="text-[10px] text-slate-600 dark:text-[#9AA4B2] flex items-center gap-1">
                        {testMicPassed ? (
                          <span className="text-emerald-600 dark:text-emerald-400 font-bold flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3" /> Mic Verified
                          </span>
                        ) : (
                          'Microphone ready'
                        )}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          startMicTest();
                        }}
                        className="text-[10px] font-bold text-slate-700 dark:text-white px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-white/[0.06] hover:bg-slate-300 dark:hover:bg-white/[0.12] flex items-center gap-1 transition-colors"
                      >
                        <Volume2 className="w-3 h-3 text-emerald-600 dark:text-[#C5F36B]" />
                        <span>Quick Mic Test</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Text Mode */}
            <div
              onClick={() => {
                setMode('text_only');
                stopMicTest();
                setTestMicError(null);
              }}
              className={`p-4 rounded-2xl border cursor-pointer transition-all ${
                mode === 'text_only'
                  ? 'bg-indigo-50/80 dark:bg-indigo-500/15 border-indigo-600 dark:border-indigo-400 ring-1 ring-indigo-600/40 dark:ring-indigo-400/40'
                  : 'bg-slate-50 dark:bg-[#0F172A] border-slate-200 dark:border-slate-800 hover:border-indigo-300 dark:hover:border-slate-600'
              }`}
            >
              <div className="flex items-center justify-between mb-1.5">
                <div className="flex items-center gap-2">
                  <div className="p-2 rounded-xl bg-cyan-500/15 text-cyan-600 dark:text-cyan-400">
                    <FileText className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <span>Text-Based Mode</span>
                      <span className="text-[9px] px-1.5 py-0.2 rounded bg-cyan-500/15 text-cyan-700 dark:text-cyan-400 font-bold">
                        Silent
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-[#9AA4B2]">No mic required • Type answers</div>
                  </div>
                </div>
                {mode === 'text_only' && <Check className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />}
              </div>
              <p className="text-[11px] text-slate-600 dark:text-[#9AA4B2] mt-2 leading-relaxed">
                Read questions on-screen and type answers. Ideal for libraries, quiet rooms, or non-mic devices.
              </p>
            </div>

            {FEATURE_FLAGS.videoInterviewIntelligence && (
              <div
                onClick={() => {
                  setMode('video');
                  stopMicTest();
                  setTestMicError(null);
                }}
                data-testid="delivery-mode-video"
                className={`p-4 rounded-2xl border cursor-pointer transition-all ${
                  mode === 'video'
                    ? 'bg-indigo-50/80 dark:bg-indigo-500/15 border-indigo-600 dark:border-indigo-400 ring-1 ring-indigo-600/40 dark:ring-indigo-400/40'
                    : 'bg-slate-50 dark:bg-[#0F172A] border-slate-200 dark:border-slate-800 hover:border-indigo-300 dark:hover:border-slate-600'
                }`}
              >
                <div className="flex items-center justify-between mb-1.5">
                  <div className="flex items-center gap-2">
                    <div className="p-2 rounded-xl bg-violet-500/15 text-violet-600 dark:text-violet-400">
                      <Video className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <span>Video + Voice</span>
                        <span className="text-[9px] px-1.5 py-0.2 rounded bg-violet-500/15 text-violet-700 dark:text-violet-300 font-bold">
                          Optional Beta
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-[#9AA4B2]">Webcam framing & lighting checks</div>
                    </div>
                  </div>
                  {mode === 'video' && <Check className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />}
                </div>
                <p className="text-[11px] text-slate-600 dark:text-[#9AA4B2] mt-2 leading-relaxed">
                  Practice with camera preview plus voice AI. Temporary video upload requires explicit consent and deletes immediately after post-interview feedback.
                </p>
              </div>
            )}
          </div>

          {testMicError && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                <span>{testMicError.message || 'Microphone access denied.'}</span>
              </div>
              <button
                type="button"
                onClick={() => setMode('text_only')}
                className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 hover:underline shrink-0"
              >
                Use Text Mode Instead
              </button>
            </div>
          )}
        </div>
      </div>

      {/* CARD 3: QUICK PARAMETERS & OPTIONAL RESUME/JD */}
      <div className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl bg-white dark:bg-[#0B0F19] border border-slate-200 dark:border-white/[0.08] shadow-sm space-y-4 sm:space-y-5">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-[#9AA4B2] flex items-center gap-2">
            <Sliders className="w-3.5 h-3.5 text-blue-600 dark:text-[#C5F36B]" />
            <span>5. Session Parameters</span>
          </label>

          <button
            type="button"
            onClick={() => setShowAdvanced(!showAdvanced)}
            className="text-xs text-blue-600 dark:text-[#C5F36B] hover:underline font-bold flex items-center gap-1 py-1 touch-manipulation"
          >
            <span>{showAdvanced ? 'Hide Custom Inputs' : '+ Add Job Description or Resume'}</span>
            {showAdvanced ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* Difficulty */}
          <div>
            <label className="block text-[11px] text-slate-600 dark:text-[#9AA4B2] mb-1.5 font-semibold">Difficulty</label>
            <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#121826] border border-slate-200 dark:border-white/[0.06]">
              {(['beginner', 'intermediate', 'advanced'] as DifficultyLevel[]).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDifficulty(d)}
                  className={`py-2 sm:py-1.5 text-xs sm:text-[11px] font-bold rounded-lg capitalize transition-all touch-manipulation min-h-[36px] flex items-center justify-center ${
                    difficulty === d
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>

          {/* Language */}
          <div>
            <label className="block text-[11px] text-slate-600 dark:text-[#9AA4B2] mb-1.5 font-semibold">Language</label>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="w-full px-3 py-2 min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#121826] border border-slate-200 dark:border-white/[0.06] text-base sm:text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#C5F36B] font-medium touch-manipulation"
            >
              <option value="English">English</option>
              <option value="Hindi">Hindi</option>
              <option value="Hinglish">Hinglish</option>
              <option value="Telugu">Telugu</option>
              <option value="Tamil">Tamil</option>
            </select>
          </div>
        </div>

        {/* Number of Questions (5 default, 10, 15, or Custom 1-30) */}
        <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-white/[0.06]">
          <div className="flex items-center justify-between flex-wrap gap-1">
            <label className="block text-[11px] text-slate-600 dark:text-[#9AA4B2] font-semibold">
              Number of Questions
            </label>
            <span className="text-[11px] text-slate-500 dark:text-[#9AA4B2]">
              Pick a preset or enter 1–30 custom questions
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-[#121826] border border-slate-200 dark:border-white/[0.06]">
            {QUESTION_COUNT_PRESETS.map((count) => {
              const isSelected = questionCountMode === 'preset' && questionCount === count;
              return (
                <button
                  key={count}
                  type="button"
                  onClick={() => {
                    setQuestionCountMode('preset');
                    setQuestionCount(count);
                    setDurationMinutes(Math.max(10, count * 2));
                    setStartError(null);
                  }}
                  className={`py-2 px-2.5 text-xs font-bold rounded-lg transition-all touch-manipulation min-h-[38px] flex items-center justify-center ${
                    isSelected
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                  }`}
                >
                  {count} Questions{count === DEFAULT_QUESTION_COUNT ? ' (Default)' : ''}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => {
                setQuestionCountMode('custom');
                if (!customQuestionInput) {
                  setCustomQuestionInput(String(questionCount));
                }
                setStartError(null);
              }}
              className={`py-2 px-2.5 text-xs font-bold rounded-lg transition-all touch-manipulation min-h-[38px] flex items-center justify-center ${
                questionCountMode === 'custom'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
              }`}
            >
              Custom
            </button>
          </div>

          {questionCountMode === 'custom' && (
            <div className="pt-1 space-y-1.5">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <input
                  type="number"
                  min={MIN_CUSTOM_QUESTIONS}
                  max={MAX_CUSTOM_QUESTIONS}
                  step={1}
                  inputMode="numeric"
                  value={customQuestionInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    setCustomQuestionInput(val);
                    const check = validateCustomQuestionCount(val);
                    if (check.valid && check.count !== null) {
                      setQuestionCount(check.count);
                      setDurationMinutes(Math.max(5, check.count * 2));
                      setStartError(null);
                    }
                  }}
                  placeholder={`Enter ${MIN_CUSTOM_QUESTIONS} to ${MAX_CUSTOM_QUESTIONS} questions`}
                  aria-label="Custom number of questions"
                  className={`w-full sm:w-56 px-3.5 py-2.5 min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#121826] border text-base sm:text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-[#9AA4B2]/50 focus:outline-none transition-colors touch-manipulation ${
                    !customValidation.valid
                      ? 'border-amber-500 dark:border-amber-400 focus:border-amber-500'
                      : 'border-slate-200 dark:border-white/[0.08] focus:border-[#C5F36B]'
                  }`}
                />
                <span className="text-[11px] text-slate-500 dark:text-[#9AA4B2]">
                  Allowed range: <strong>{MIN_CUSTOM_QUESTIONS}–{MAX_CUSTOM_QUESTIONS}</strong> questions
                </span>
              </div>

              {!customValidation.valid && customValidation.message && (
                <div role="status" className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-300 font-medium">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span>{customValidation.message}</span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Pacing & Timer Mode (Relaxed vs Pressure) */}
        <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-white/[0.06]">
          <div className="flex items-center justify-between flex-wrap gap-1">
            <label className="text-[11px] text-slate-600 dark:text-[#9AA4B2] font-semibold flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-blue-600 dark:text-[#C5F36B]" />
              <span>Interview Timer Mode</span>
            </label>
            <span className="text-[11px] text-slate-500 dark:text-[#9AA4B2]">Tracks answer time without ever cutting you off</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Relaxed Mode */}
            <button
              type="button"
              onClick={() => setTimerMode('relaxed')}
              className={`p-3.5 rounded-2xl border text-left transition-all touch-manipulation ${
                timerMode === 'relaxed'
                  ? 'bg-indigo-50/80 dark:bg-indigo-500/15 border-indigo-600 dark:border-indigo-400 ring-1 ring-indigo-600/40 dark:ring-indigo-400/40'
                  : 'bg-slate-50 dark:bg-[#0F172A] border-slate-200 dark:border-slate-800 hover:border-indigo-300 dark:hover:border-slate-600'
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <div className="flex items-center gap-2">
                  <div className="p-1.5 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                    <EyeOff className="w-3.5 h-3.5" />
                  </div>
                  <span className="text-xs font-bold text-slate-900 dark:text-white">Relaxed Mode</span>
                </div>
                <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                  timerMode === 'relaxed'
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                }`}>
                  Timer Hidden
                </span>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-[#9AA4B2] leading-snug">
                No ticking clock on screen while you answer. Your time is saved quietly for your summary.
              </p>
            </button>

            {/* Pressure Mode */}
            <button
              type="button"
              onClick={() => setTimerMode('pressure')}
              className={`p-3.5 rounded-2xl border text-left transition-all touch-manipulation ${
                timerMode === 'pressure'
                  ? 'bg-orange-500/10 border-orange-500 ring-1 ring-orange-500'
                  : 'bg-slate-50 dark:bg-[#121826] border-slate-200 dark:border-white/[0.06] hover:border-slate-300 dark:hover:border-white/[0.15]'
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <div className="flex items-center gap-2">
                  <div className="p-1.5 rounded-lg bg-orange-500/15 text-orange-600 dark:text-orange-400">
                    <Clock className="w-3.5 h-3.5" />
                  </div>
                  <span className="text-xs font-bold text-slate-900 dark:text-white">Pressure Mode</span>
                </div>
                <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                  timerMode === 'pressure'
                    ? 'bg-orange-500 text-white'
                    : 'bg-slate-200 dark:bg-white/[0.05] text-slate-600 dark:text-[#9AA4B2]'
                }`}>
                  Live Timer
                </span>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-[#9AA4B2] leading-snug">
                Circular countdown ring for each question. Turns orange in the final 2 minutes, and never cuts you off.
              </p>
            </button>
          </div>
        </div>

        {/* Collapsible JD and Resume Context */}
        {showAdvanced && (
          <div className="pt-4 border-t border-slate-100 dark:border-white/[0.06] space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-800 dark:text-white mb-1">
                Target Job Description (Optional)
              </label>
              <textarea
                rows={3}
                value={jobDescription}
                onChange={(e) => setJobDescription(e.target.value)}
                placeholder="Paste the key responsibilities or skills from a job posting to generate exact interview questions..."
                className="w-full p-3 rounded-xl bg-slate-50 dark:bg-[#121826] border border-slate-200 dark:border-white/[0.08] text-base sm:text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-[#9AA4B2]/50 focus:outline-none focus:border-[#C5F36B] touch-manipulation"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-bold text-slate-800 dark:text-white">
                  Resume Summary / Key Projects (Optional)
                </label>
                {resumeText && (
                  <button
                    type="button"
                    onClick={() => setResumeText('')}
                    className="text-[11px] text-rose-600 dark:text-rose-400 hover:text-rose-700 dark:hover:text-rose-300 font-bold py-1 touch-manipulation"
                  >
                    Clear
                  </button>
                )}
              </div>
              <textarea
                rows={3}
                value={resumeText}
                onChange={(e) => setResumeText(e.target.value)}
                placeholder="Paste your key projects, tech stack, or achievements so the AI can ask you direct resume questions..."
                className="w-full p-3 rounded-xl bg-slate-50 dark:bg-[#121826] border border-slate-200 dark:border-white/[0.08] text-base sm:text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-[#9AA4B2]/50 focus:outline-none focus:border-[#C5F36B] touch-manipulation"
              />
            </div>
          </div>
        )}

        {/* Sync Indicator */}
        <div className="pt-2 flex items-center gap-2 text-[11px] text-slate-600 dark:text-[#9AA4B2] font-medium">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span>
            Candidate profile & skills automatically personalized for this interview.
          </span>
        </div>
      </div>

      {/* Error Banner */}
      {startError && (
        <div role="alert" className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-3 shadow-lg">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <span className="font-medium">{startError}</span>
          </div>
          <button
            type="button"
            onClick={() => setStartError(null)}
            className="text-[11px] underline text-rose-700 dark:text-rose-400 hover:text-rose-800 dark:hover:text-rose-200 font-bold py-1 touch-manipulation"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Pre-Interview Data & Permission Notice */}
      <div className="p-4 rounded-xl bg-[#FAFAF9] dark:bg-[#1C1C1F] border border-zinc-200 dark:border-[#2E2E33] space-y-1.5 text-xs text-zinc-700 dark:text-zinc-300">
        <div className="font-semibold text-zinc-900 dark:text-zinc-100">
          Before you start: how your data is used
        </div>
        <p className="leading-relaxed text-zinc-600 dark:text-zinc-400">
          Your voice or typed answers are transcribed and scored by AI (Google Gemini) to generate feedback, and interviewer questions may be spoken using ElevenLabs or your browser's speech engine. Your resume and profile details are used only to personalise questions for this session.
        </p>
        <p className="leading-relaxed text-zinc-600 dark:text-zinc-400">
          Microphone and camera permissions are handled separately by your browser when you enter the interview room — nothing is recorded until you explicitly allow it there.
        </p>
      </div>

      {/* LAUNCH ACTION BAR (Sticky & full-width on mobile) */}
      <div className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl bg-white dark:bg-[#1C1C1F] border border-zinc-200 dark:border-[#2E2E33] flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4 shadow-xl">
        <div className="min-w-0">
          <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400 font-bold">
            Custom Session Ready
          </div>
          <div className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white mt-0.5 truncate">
            {company} • {role}
          </div>
          <div className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 flex flex-wrap items-center gap-1.5 sm:gap-2 font-medium">
            <span className="capitalize">{roundFocus} Round</span>
            <span>•</span>
            <span>{mode === 'voice_only' ? 'Voice Mode' : 'Text Mode'}</span>
            <span>•</span>
            <span>{questionCountMode === 'custom' && !customValidation.valid ? 'Custom Questions' : `${effectiveQuestionCount} ${effectiveQuestionCount === 1 ? 'Question' : 'Questions'}`}</span>
            <span>•</span>
            <span>{timerMode === 'pressure' ? 'Pressure Mode' : 'Relaxed Mode'}</span>
            <span>•</span>
            <span className="capitalize">{difficulty}</span>
          </div>
        </div>

        <button
          type="button"
          disabled={isStartingSession || (questionCountMode === 'custom' && !customValidation.valid)}
          onClick={() => handleStartInterview()}
          className="w-full sm:w-auto px-8 py-3.5 min-h-[48px] rounded-xl sm:rounded-2xl bg-indigo-600 hover:bg-indigo-500 text-white font-extrabold text-sm sm:text-base shadow-lg shadow-indigo-500/25 transition-all flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer touch-manipulation"
        >
          {isStartingSession ? (
            <>
              <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              <span>Preparing AI Interviewer...</span>
            </>
          ) : (
            <>
              <span>Start Mock Interview</span>
              <ArrowRight className="w-4 h-4" />
            </>
          )}
        </button>
      </div>

      {/* Quota Modal */}
      {showQuotaModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="w-full max-w-md p-6 rounded-3xl bg-white dark:bg-[#0B0F19] border border-slate-200 dark:border-white/[0.12] space-y-4 text-left shadow-2xl">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-600 dark:text-amber-400">
                <Sparkles className="w-5 h-5 text-emerald-600 dark:text-[#C5F36B]" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">Free Practice Limit Reached</h3>
                <p className="text-xs text-slate-500 dark:text-[#9AA4B2]">Upgrade for unlimited practice sessions</p>
              </div>
            </div>

            <p className="text-xs text-slate-600 dark:text-[#9AA4B2] leading-relaxed">
              You have completed all 5 of your free mock interview sessions. Upgrade to unlimited practice to continue interview preparation without limits.
            </p>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setShowQuotaModal(false);
                  onNavigate('pricing');
                }}
                className="flex-1 py-2.5 rounded-xl bg-[#C5F36B] text-[#080B11] font-bold text-xs flex items-center justify-center gap-2"
              >
                <span>Upgrade Plan</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setShowQuotaModal(false)}
                className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-[#121826] border border-slate-200 dark:border-white/[0.08] text-xs text-slate-700 dark:text-[#9AA4B2] hover:text-slate-900 dark:hover:text-white"
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default InterviewSetup;
