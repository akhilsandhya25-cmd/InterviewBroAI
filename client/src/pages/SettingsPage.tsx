import React, { useState, useEffect } from 'react';
import {
  Trash2,
  Camera,
  Mic,
  Volume2,
  Play,
  Square,
  Download,
  Lock,
  FileText,
  Palette,
  MessageSquare,
  ShieldCheck,
  Check,
  User
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { tts, INTERVIEWER_VOICES, InterviewerVoicePersona } from '../services/speech';
import { storage } from '../services/storage';
import { PrivacyPreferences } from '../types';
import { ThemeToggle } from '../components/ThemeToggle';

interface VoiceOption {
  voice_id: string;
  name: string;
  accent?: string;
  gender?: string;
  style?: string;
  description?: string;
}

interface SettingsPageProps {
  onNavigate?: (route: string) => void;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({ onNavigate }) => {
  const { user } = useAuth();
  const [deviceTestSuccess, setDeviceTestSuccess] = useState<string | null>(null);
  const [consentPrefs, setConsentPrefs] = useState<PrivacyPreferences>(() =>
    storage.getPrivacyPreferences(user?.id)
  );
  const [consentSavedNotice, setConsentSavedNotice] = useState<string | null>(null);

  useEffect(() => {
    setConsentPrefs(storage.getPrivacyPreferences(user?.id));
  }, [user?.id]);

  const handleOptionalConsentChange = (
    key: 'marketingEmailsOptIn' | 'anonymizedImprovementOptIn',
    value: boolean
  ) => {
    const now = new Date().toISOString();
    const patch: Partial<PrivacyPreferences> =
      key === 'marketingEmailsOptIn'
        ? { marketingEmailsOptIn: value, marketingEmailsUpdatedAt: now }
        : { anonymizedImprovementOptIn: value, anonymizedImprovementUpdatedAt: now };
    storage.savePrivacyPreferences(patch, user?.id);
    setConsentPrefs(storage.getPrivacyPreferences(user?.id));
    setConsentSavedNotice('Consent preference saved.');
    setTimeout(() => setConsentSavedNotice(null), 2500);
  };

  // Voice Engine States (pre-populated immediately with 5 Woman & Man personas)
  const [voiceList, setVoiceList] = useState<VoiceOption[]>(() =>
    INTERVIEWER_VOICES.map((v: InterviewerVoicePersona) => ({
      voice_id: v.voice_id,
      name: v.name,
      gender: v.gender,
      accent: v.accent,
      style: v.style,
      description: v.description
    }))
  );
  const [selectedVoiceId, setSelectedVoiceId] = useState<string>(() => tts.getElevenLabsVoice());
  const [isVoiceTesting, setIsVoiceTesting] = useState<boolean>(false);
  const [voiceStatus, setVoiceStatus] = useState<{ isConfigured: boolean; message: string; provider: string } | null>(null);

  useEffect(() => {
    const loadVoiceData = async () => {
      try {
        const [statusRes, voicesRes] = await Promise.all([
          fetch('/api/voice/status').then(async r => {
            if (!r.ok) return null;
            const text = await r.text();
            return text ? JSON.parse(text) : null;
          }).catch(() => null),
          fetch('/api/voice/voices').then(async r => {
            if (!r.ok) return null;
            const text = await r.text();
            return text ? JSON.parse(text) : null;
          }).catch(() => null)
        ]);

        if (statusRes) {
          setVoiceStatus(statusRes);
        }
        if (voicesRes && Array.isArray(voicesRes.voices) && voicesRes.voices.length > 0) {
          setVoiceList(voicesRes.voices);
        }
      } catch (e) {
        console.warn('Could not load voice metadata:', e);
      }
    };
    loadVoiceData();
  }, []);

  const handleSelectVoice = (id: string) => {
    setSelectedVoiceId(id);
    tts.setElevenLabsVoice(id);
  };

  const testInterviewerSpeech = async (overrideVoiceId?: string) => {
    if (isVoiceTesting && !overrideVoiceId) {
      tts.stop();
      setIsVoiceTesting(false);
      return;
    }

    if (overrideVoiceId) {
      tts.stop();
      handleSelectVoice(overrideVoiceId);
    }

    const activePersona = voiceList.find((v) => v.voice_id === (overrideVoiceId || selectedVoiceId));
    setIsVoiceTesting(true);
    const testPhrase = activePersona
      ? `Hi! I'm ${activePersona.name}, your InterviewBro interviewer. Ready whenever you are!`
      : "Hello! I am your InterviewBro interviewer. Let's begin your practice session.";

    tts.speak(testPhrase, {
      onStart: () => setIsVoiceTesting(true),
      onEnd: () => setIsVoiceTesting(false),
      onError: () => setIsVoiceTesting(false)
    });
  };

  const testMediaDevices = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      const videoTracks = stream.getVideoTracks();
      const audioTracks = stream.getAudioTracks();
      setDeviceTestSuccess(`Success! Detected camera (${videoTracks[0]?.label || 'Active'}) and microphone (${audioTracks[0]?.label || 'Active'}).`);
      stream.getTracks().forEach(t => t.stop());
    } catch (e: any) {
      setDeviceTestSuccess(`Device check note: ${e.message || 'Permission denied or no webcam/mic found'}`);
    }
  };

  const handleResetData = () => {
    if (confirm('Are you sure you want to reset all cached mock interview sessions and resumes? This cannot be undone.')) {
      localStorage.clear();
      window.location.reload();
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-4 py-8 space-y-6 sm:space-y-8 pb-20">
      {/* Header */}
      <div className="pb-5 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-2 mb-1.5">
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/30">
            Preferences & Privacy
          </span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight">
          Settings
        </h1>
        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-1 font-medium">
          Customize your theme, interviewer voice persona, camera/mic permissions, and privacy options.
        </p>
      </div>

      {/* Appearance & Color Mode Selector */}
      <div className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-[#1C1C1F] border border-zinc-200 dark:border-[#2E2E33] shadow-sm space-y-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200 dark:border-indigo-500/30 text-indigo-600 dark:text-indigo-400">
            <Palette className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex flex-wrap items-center gap-2">
              <span>Appearance & Color Theme</span>
              <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/30">
                Dark / Light / Auto
              </span>
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
              Choose dark mode, daylight light mode, or follow your device preference.
            </p>
          </div>
        </div>

        <div className="pt-1">
          <ThemeToggle variant="expanded" />
        </div>
      </div>

      {/* Interviewer Voice Engine & Personas (5 Woman & Man Voices) */}
      <div className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-[#1C1C1F] border border-zinc-200 dark:border-[#2E2E33] shadow-sm space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200 dark:border-indigo-500/30 text-indigo-600 dark:text-indigo-400 shrink-0">
              <Volume2 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex flex-wrap items-center gap-2">
                <span>Interviewer Voice Engine & Personas</span>
                <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30">
                  5 Voices • Women & Men
                </span>
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                {voiceStatus?.isConfigured
                  ? 'High-fidelity neural voice active'
                  : 'Pick your preferred interviewer voice and test how it sounds before starting'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => testInterviewerSpeech()}
            className={`px-4 py-2.5 min-h-[42px] rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all shadow-md shrink-0 cursor-pointer touch-manipulation ${
              isVoiceTesting
                ? 'bg-rose-600 hover:bg-rose-500 text-white animate-pulse shadow-rose-600/30'
                : 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-indigo-500/25'
            }`}
          >
            {isVoiceTesting ? <Square className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current" />}
            <span>{isVoiceTesting ? 'Stop Speaking' : 'Test Selected Voice'}</span>
          </button>
        </div>

        {/* 5 Curated Woman & Man Voice Personas */}
        <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B1120] border border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <label className="block text-xs font-bold text-slate-900 dark:text-white">
              Choose Interviewer Voice ({voiceList.length} options)
            </label>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Click any card to select or preview
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {voiceList.map((voice) => {
              const isSelected = selectedVoiceId === voice.voice_id;
              const genderNormalized = (voice.gender || '').toLowerCase();
              const isWoman = genderNormalized === 'woman' || genderNormalized === 'female';
              const genderLabel = isWoman ? 'Woman' : 'Man';

              return (
                <div
                  key={voice.voice_id}
                  role="button"
                  tabIndex={0}
                  onClick={() => handleSelectVoice(voice.voice_id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleSelectVoice(voice.voice_id);
                    }
                  }}
                  className={`p-3.5 rounded-xl border text-left cursor-pointer transition-all flex flex-col justify-between gap-2 ${
                    isSelected
                      ? 'bg-indigo-50 dark:bg-indigo-500/15 border-indigo-600 dark:border-indigo-400 shadow-sm ring-1 ring-indigo-600/30 dark:ring-indigo-400/30'
                      : 'bg-white dark:bg-[#141D33] border-slate-200 dark:border-slate-800 hover:border-indigo-300 dark:hover:border-slate-600'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                          {voice.name}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border shrink-0 ${
                            isWoman
                              ? 'bg-violet-50 dark:bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-500/30'
                              : 'bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-500/30'
                          }`}
                        >
                          <User className="w-2.5 h-2.5" />
                          {genderLabel}
                        </span>
                      </div>

                      {isSelected && (
                        <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-indigo-600 text-white font-bold shrink-0">
                          <Check className="w-2.5 h-2.5" />
                          Selected
                        </span>
                      )}
                    </div>

                    {voice.style && (
                      <div className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
                        {voice.style} {voice.accent ? `• ${voice.accent}` : ''}
                      </div>
                    )}

                    <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                      {voice.description || `${genderLabel} interviewer voice`}
                    </p>
                  </div>

                  <div className="flex justify-end pt-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        testInterviewerSpeech(voice.voice_id);
                      }}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Play className="w-3 h-3 text-indigo-600 dark:text-indigo-400" />
                      <span>Preview Voice</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Hardware / Media Permissions Test */}
      <div className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-[#1C1C1F] border border-zinc-200 dark:border-[#2E2E33] shadow-sm space-y-4">
        <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <Camera className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
          <span>Webcam & Microphone Hardware Check</span>
        </h2>
        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          Verify browser permissions before entering a live mock interview.
        </p>

        <button
          type="button"
          onClick={testMediaDevices}
          className="px-4 py-2.5 min-h-[42px] rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-white transition-colors flex items-center gap-2 border border-slate-300 dark:border-slate-700 cursor-pointer"
        >
          <Mic className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
          <span>Test Camera & Mic Access</span>
        </button>

        {deviceTestSuccess && (
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0B1120] border border-slate-200 dark:border-slate-800 text-xs text-slate-800 dark:text-slate-200">
            {deviceTestSuccess}
          </div>
        )}
      </div>

      {/* Consent Choices */}
      <div className="p-5 sm:p-6 rounded-xl bg-white dark:bg-[#1C1C1F] border border-zinc-200 dark:border-[#2E2E33] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#5E6AD2]" />
              <span>Your Consent Choices</span>
            </h2>
            <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-0.5">
              Required consent is recorded at signup. Optional preferences below can be changed anytime.
            </p>
          </div>
          {consentSavedNotice && (
            <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
              <Check className="w-3.5 h-3.5" />
              {consentSavedNotice}
            </span>
          )}
        </div>

        <div className="p-3.5 rounded-lg bg-[#FAFAF9] dark:bg-[#141416] border border-zinc-200 dark:border-[#2E2E33] text-xs space-y-1">
          <div className="font-medium text-zinc-900 dark:text-zinc-100">
            Required: Privacy Policy & Terms of Service
          </div>
          <p className="text-zinc-600 dark:text-zinc-400 text-[11px]">
            {consentPrefs.consentAcknowledgedAt
              ? `Agreed on ${new Date(consentPrefs.consentAcknowledgedAt).toLocaleString()} (version ${consentPrefs.consentVersion || '1.2'}).`
              : 'No local signup consent timestamp found in this browser yet.'}
          </p>
        </div>

        <div className="space-y-3">
          <label className="flex items-start gap-3 cursor-pointer p-3 rounded-lg border border-zinc-200 dark:border-[#2E2E33] hover:bg-zinc-50 dark:hover:bg-[#242428] transition-colors min-h-[44px]">
            <input
              type="checkbox"
              checked={Boolean(consentPrefs.marketingEmailsOptIn)}
              onChange={(e) => handleOptionalConsentChange('marketingEmailsOptIn', e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded border-zinc-300 dark:border-[#3F3F46] accent-[#5E6AD2] shrink-0 cursor-pointer"
            />
            <span className="text-xs">
              <span className="block font-medium text-zinc-900 dark:text-zinc-100">
                Product & marketing emails (Optional)
              </span>
              <span className="block text-[11px] text-zinc-600 dark:text-zinc-400 mt-0.5">
                Occasional updates about new InterviewBro features and practice tracks.
                {consentPrefs.marketingEmailsUpdatedAt
                  ? ` Last updated: ${new Date(consentPrefs.marketingEmailsUpdatedAt).toLocaleString()}.`
                  : ''}
              </span>
            </span>
          </label>

          <label className="flex items-start gap-3 cursor-pointer p-3 rounded-lg border border-zinc-200 dark:border-[#2E2E33] hover:bg-zinc-50 dark:hover:bg-[#242428] transition-colors min-h-[44px]">
            <input
              type="checkbox"
              checked={Boolean(consentPrefs.anonymizedImprovementOptIn)}
              onChange={(e) => handleOptionalConsentChange('anonymizedImprovementOptIn', e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded border-zinc-300 dark:border-[#3F3F46] accent-[#5E6AD2] shrink-0 cursor-pointer"
            />
            <span className="text-xs">
              <span className="block font-medium text-zinc-900 dark:text-zinc-100">
                Anonymised answers to improve InterviewBro (Optional)
              </span>
              <span className="block text-[11px] text-zinc-600 dark:text-zinc-400 mt-0.5">
                Allow stripped, non-identifying answer patterns to help improve rubric quality.
                {consentPrefs.anonymizedImprovementUpdatedAt
                  ? ` Last updated: ${new Date(consentPrefs.anonymizedImprovementUpdatedAt).toLocaleString()}.`
                  : ''}
              </span>
            </span>
          </label>
        </div>

        <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
          Note: Optional consent preferences are currently stored in this browser only until dedicated consent columns are added to the Supabase database.
        </p>
      </div>

      {/* Trust, Legal & Compliance */}
      <div className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-[#1C1C1F] border border-zinc-200 dark:border-[#2E2E33] shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span>Privacy & Fair Scoring Notices</span>
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
              Transparent AI scoring principles, media handling, and your data rights.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onNavigate && (
              <>
                <button
                  type="button"
                  onClick={() => onNavigate('legal:terms')}
                  className="px-3 py-2 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 transition-colors border border-slate-300 dark:border-slate-700 flex items-center gap-1.5 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Terms & Policies</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('privacy-center')}
                  className="px-3 py-2 rounded-lg text-xs font-bold bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/30 transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                  <span>Privacy Center</span>
                </button>
              </>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <button
            type="button"
            onClick={() => onNavigate && onNavigate('legal:ai-disclaimer')}
            className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0B1120] border border-slate-200 dark:border-slate-800 text-left hover:border-indigo-300 dark:hover:border-slate-600 transition-colors cursor-pointer"
          >
            <div className="text-xs font-semibold text-slate-900 dark:text-white">AI Scoring Disclaimer</div>
            <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">Practice feedback simulation without hiring guarantees</div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate && onNavigate('legal:voice-video')}
            className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0B1120] border border-slate-200 dark:border-slate-800 text-left hover:border-indigo-300 dark:hover:border-slate-600 transition-colors cursor-pointer"
          >
            <div className="text-xs font-semibold text-slate-900 dark:text-white">Media & Biometrics Notice</div>
            <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">Local browser video mirror; zero facial biometric scanning</div>
          </button>
        </div>
      </div>

      {/* Tester & Friend Feedback Management */}
      <div className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-[#1C1C1F] border border-zinc-200 dark:border-[#2E2E33] shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              <span>Feedback & Suggestions</span>
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Share notes, feature requests, or bug reports, or view submitted feedback.
            </p>
          </div>
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('open_feedback_modal', { detail: { viewOnly: true } }))}
            className="px-4 py-2.5 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white flex items-center justify-center gap-2 transition-colors shadow-sm cursor-pointer shrink-0"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Open Feedback Inbox</span>
          </button>
        </div>
      </div>

      {/* Reset, Data Export & Account Deletion */}
      <div className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-[#1C1C1F] border border-rose-200 dark:border-rose-500/30 shadow-sm space-y-4">
        <h2 className="text-sm font-bold text-rose-700 dark:text-rose-400 flex items-center gap-2">
          <Trash2 className="w-4 h-4" />
          <span>Data Export & Account Erasure</span>
        </h2>
        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          Download a portable JSON archive of your interview questions, evaluation reports, and resume analyses, or permanently delete your account.
        </p>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            onClick={() => storage.exportAllUserData(user?.id)}
            className="px-4 py-2.5 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white flex items-center gap-2 transition-all shadow-sm cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Data Archive (.JSON)</span>
          </button>

          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('privacy-center')}
              className="px-4 py-2.5 rounded-xl text-xs font-semibold bg-rose-50 dark:bg-rose-500/15 hover:bg-rose-100 dark:hover:bg-rose-500/25 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-500/35 transition-colors flex items-center gap-2 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Manage Erasure / Delete Account</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleResetData}
            className="px-4 py-2.5 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
          >
            Clear Browser Cache Only
          </button>
        </div>
      </div>
    </div>
  );
};
