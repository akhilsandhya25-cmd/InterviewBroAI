import React, { useState, useEffect, useRef } from 'react';
import { 
  Camera, 
  CameraOff, 
  Mic, 
  MicOff, 
  Volume2, 
  VolumeX, 
  Clock, 
  Sparkles, 
  Send, 
  ChevronRight, 
  ChevronLeft, 
  CheckCircle2, 
  Pause, 
  Play, 
  AlertTriangle,
  UserCheck,
  Video,
  Shield,
  RotateCcw,
  Check,
  AlertCircle,
  Headphones,
  Radio,
  FileText,
  WifiOff,
  Wifi,
  RefreshCw,
  EyeOff
} from 'lucide-react';
import { useInterview } from '../context/InterviewContext';
import { useAuth } from '../context/AuthContext';
import { checkInterviewEligibility } from '../services/interviewEligibility';
import { createSpeechRecognition, tts } from '../services/speech';
import { CircularTimer } from '../components/CircularTimer';
import { AudioVisualizer } from '../components/AudioVisualizer';
import { VoiceInterviewerOrb, OrbState } from '../components/VoiceInterviewerOrb';
import { BrandIcon } from '../components/brand/BrandIcon';
import { api, isSubstantiveAnswer, analyzeFillerWords } from '../services/api';
import { getBrowserVoiceCapabilities } from '../services/microphoneService';
import { formatTimeMMSS, PRESSURE_WARNING_SECONDS } from '../utils/interviewTiming';

interface InterviewRoomProps {
  onComplete: () => void;
  onExit: () => void;
}

export const InterviewRoom: React.FC<InterviewRoomProps> = ({ onComplete, onExit }) => {
  const {
    activeSession,
    currentQuestion,
    currentQuestionIndex,
    totalQuestions,
    elapsedSeconds,
    questionElapsedSeconds,
    isEvaluating,
    isPaused,
    videoStream,
    mediaError,
    isCameraOn,
    isMicOn,
    toggleCamera,
    toggleMic,
    togglePause,
    submitAnswer,
    stopQuestionTimer,
    requestFollowUp,
    replaceUpcomingQuestion,
    nextQuestion,
    previousQuestion,
    endInterview,
    isRecordingConsented,
    isVideoRecording,
    recordingError,
    videoProcessingStatus,
    setConsentToRecord,
    startVideoRecorder,
    captureLocalVideoSample,
    switchToVoiceOnlyMode,
    releaseMedia,
    switchToTextMode,
    clearMediaError
  } = useInterview();

  const timerMode = activeSession?.config.timerMode || 'relaxed';
  const isPressureMode = timerMode === 'pressure';
  const isOverPressureThreshold = questionElapsedSeconds >= PRESSURE_WARNING_SECONDS;

  const isVoiceOnly = activeSession?.config.mode === 'voice_only';
  const isTextOnly = activeSession?.config.mode === 'text_only';
  const isVideo = activeSession?.config.mode === 'video';

  // Voice & Transcript State
  const [spokenTranscript, setSpokenTranscript] = useState<string>('');
  const [interimText, setInterimText] = useState<string>('');
  const [candidateTypedText, setCandidateTypedText] = useState<string>('');
  const [isListening, setIsListening] = useState<boolean>(false);
  const [isSpeakingQuestion, setIsSpeakingQuestion] = useState<boolean>(false);
  const [speechError, setSpeechError] = useState<string | null>(null);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [speechRecognitionSupported, setSpeechRecognitionSupported] = useState<boolean>(true);
  const [detectedVoiceName, setDetectedVoiceName] = useState<string>('');
  const [isTestingSpeaker, setIsTestingSpeaker] = useState<boolean>(false);

  // Connectivity & Network Status (Lightweight 4G & Mobile Reliability)
  const [isOnline, setIsOnline] = useState<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [networkError, setNetworkError] = useState<string | null>(null);
  const [draftRestored, setDraftRestored] = useState<boolean>(false);

  // Browser capabilities detection (Safari / Firefox speech recognition check)
  const browserCaps = getBrowserVoiceCapabilities();
  const isUnsupportedBrowserForVoice = 
    !isTextOnly && 
    (browserCaps.browserName === 'Safari' || browserCaps.browserName === 'Firefox' || !browserCaps.hasSpeechRecognition);
  
  // Pre-interview check gate: instant entry for voice/text, explicit consent preflight for video mode
  const [preflightPassed, setPreflightPassed] = useState<boolean>(() => !isVideo);
  const [consentAcknowledged, setConsentAcknowledged] = useState<boolean>(false);

  useEffect(() => {
    if (isVideo) {
      setPreflightPassed(false);
      setConsentAcknowledged(false);
    } else {
      setPreflightPassed(true);
    }
  }, [activeSession?.id, isVideo]);

  const orbState: OrbState = isEvaluating 
    ? 'thinking' 
    : isSpeakingQuestion 
    ? 'speaking' 
    : isListening 
    ? 'listening' 
    : 'idle';

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const preflightVideoRef = useRef<HTMLVideoElement | null>(null);
  const recognitionRef = useRef<any>(null);
  const hasTypedManually = useRef<boolean>(false);

  const getDraftKey = (sessionId?: string, qId?: string) =>
    `interviewbro_draft_${sessionId || activeSession?.id}_${qId || currentQuestion?.id}`;

  const getAnswerSource = (): 'spoken' | 'typed' => {
    if (isTextOnly) return 'typed';
    if (isVoiceOnly) return 'spoken';
    if (hasTypedManually.current && candidateTypedText.trim()) return 'typed';
    const serviceTranscript = recognitionRef.current?.getLatestTranscript?.() || '';
    const resolvedSpoken = (serviceTranscript || spokenTranscript || interimText || '').trim();
    if (resolvedSpoken) return 'spoken';
    if (candidateTypedText.trim()) return 'typed';
    return isVoiceOnly ? 'spoken' : 'typed';
  };

  const saveDraftLocally = (text: string, source?: 'spoken' | 'typed') => {
    if (!activeSession?.id || !currentQuestion?.id || !text || !text.trim()) return;
    try {
      localStorage.setItem(
        getDraftKey(),
        JSON.stringify({
          sessionId: activeSession.id,
          questionId: currentQuestion.id,
          text: text.trim(),
          answerSource: source || getAnswerSource(),
          timeTakenSeconds: questionElapsedSeconds,
          savedAt: Date.now()
        })
      );
    } catch {
      // LocalStorage quota or access exception
    }
  };

  const clearDraftLocally = () => {
    if (!activeSession?.id || !currentQuestion?.id) return;
    try {
      localStorage.removeItem(getDraftKey());
    } catch {}
  };

  // Sync candidateAnswer to state when moving between questions, restoring local draft if present
  useEffect(() => {
    hasTypedManually.current = false;
    setNetworkError(null);
    setDraftRestored(false);
    const q = activeSession?.questions[currentQuestionIndex];
    if (q?.candidateAnswer) {
      setSpokenTranscript(q.candidateAnswer);
      setCandidateTypedText(q.candidateAnswer);
      setInterimText('');
    } else {
      // Check for locally saved draft from previous connection drops or accidental refresh
      const savedDraftJson = activeSession?.id && q?.id
        ? localStorage.getItem(`interviewbro_draft_${activeSession.id}_${q.id}`)
        : null;
      if (savedDraftJson) {
        try {
          const parsed = JSON.parse(savedDraftJson);
          if (parsed?.text) {
            setSpokenTranscript(parsed.text);
            setCandidateTypedText(parsed.text);
            setDraftRestored(true);
          } else {
            setSpokenTranscript('');
            setCandidateTypedText('');
          }
        } catch {
          setSpokenTranscript('');
          setCandidateTypedText('');
        }
      } else {
        setSpokenTranscript('');
        setCandidateTypedText('');
      }
      setInterimText('');
    }
    setSpeechError(null);
    setSubmissionError(null);
    if (recognitionRef.current?.reset) {
      recognitionRef.current.reset();
    }
  }, [currentQuestionIndex, activeSession?.id]);

  // Auto-save local draft whenever candidate transcript or typed text updates
  useEffect(() => {
    const textToSave = candidateTypedText.trim() || spokenTranscript.trim();
    if (textToSave && !currentQuestion?.candidateAnswer) {
      saveDraftLocally(textToSave);
    }
  }, [spokenTranscript, candidateTypedText, currentQuestion?.id]);

  // Network online/offline event listeners
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      setNetworkError(null);
    };
    const handleOffline = () => {
      setIsOnline(false);
      setNetworkError('Network connection lost (4G / Wi-Fi disconnected). Your answer draft is saved locally on this device.');
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Hook up video stream to local HTML video elements and run active recorder/checks in video mode
  useEffect(() => {
    if (isVideo) {
      if (videoRef.current && videoStream) {
        videoRef.current.srcObject = videoStream;
      }
      if (preflightVideoRef.current && videoStream) {
        preflightVideoRef.current.srcObject = videoStream;
      }
    }
  }, [videoStream, isCameraOn, preflightPassed, isVideo]);

  useEffect(() => {
    if (!isVideo || !preflightPassed || isPaused) return;
    if (isRecordingConsented && videoStream && !isVideoRecording) {
      startVideoRecorder();
    }
    const initialTimer = setTimeout(() => {
      captureLocalVideoSample(videoRef.current);
    }, 1200);
    const interval = setInterval(() => {
      captureLocalVideoSample(videoRef.current);
    }, 6000);
    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }, [isVideo, preflightPassed, isPaused, isRecordingConsented, videoStream, isCameraOn]);

  // Initialize Speech Recognition & TTS voices, and ensure hardware tracks are released on unmount
  useEffect(() => {
    tts.warmup();
    const recognition = createSpeechRecognition();
    recognitionRef.current = recognition;
    setSpeechRecognitionSupported(recognition.isSupported);
    setDetectedVoiceName(tts.getSelectedVoiceName());

    return () => {
      if (recognitionRef.current) {
        recognitionRef.current.abort();
      }
      tts.stop();
      releaseMedia();
    };
  }, []);

  const handleExit = () => {
    if (recognitionRef.current) {
      recognitionRef.current.abort();
    }
    tts.stop();
    releaseMedia();
    onExit();
  };

  // Automatically speak the question aloud when question changes (only in voice/video modes, not text_only)
  useEffect(() => {
    if (!preflightPassed || !currentQuestion || isPaused || isTextOnly) return;

    // Fast conversational turn: speak question promptly without unnecessary lag
    const timer = setTimeout(() => {
      speakCurrentQuestion();
    }, 350);

    return () => {
      clearTimeout(timer);
      tts.stop();
    };
  }, [currentQuestionIndex, preflightPassed, isPaused, isTextOnly]);

  const speakCurrentQuestion = () => {
    if (!currentQuestion) return;
    
    // Stop candidate mic while interviewer is speaking to prevent acoustic feedback / overlap
    if (recognitionRef.current && isListening) {
      recognitionRef.current.stop();
      setIsListening(false);
    }

    setIsSpeakingQuestion(true);
    const spokenText = currentQuestion.isFollowUp && !currentQuestion.questionText.toLowerCase().startsWith('you mentioned') && !currentQuestion.questionText.toLowerCase().startsWith('building on')
      ? `Thanks for sharing that. Building on what you just said: ${currentQuestion.questionText}`
      : currentQuestion.questionText;
    tts.speak(spokenText, {
      rate: 0.96, // natural conversational cadence
      onStart: () => setIsSpeakingQuestion(true),
      onEnd: () => {
        setIsSpeakingQuestion(false);
        // Prompt candidate to speak after question finishes (only in voice or video mode)
        if (!currentQuestion.candidateAnswer && !isTextOnly) {
          startSpeechCapture();
        }
      },
      onError: () => setIsSpeakingQuestion(false)
    });
  };

  const handleToggleQuestionAudio = () => {
    if (isSpeakingQuestion) {
      tts.stop();
      setIsSpeakingQuestion(false);
    } else {
      speakCurrentQuestion();
    }
  };

  const testSpeaker = () => {
    if (isTestingSpeaker) return;
    setIsTestingSpeaker(true);
    tts.speak('Audio check. The interviewer audio is working properly.', {
      rate: 1.0,
      onEnd: () => setIsTestingSpeaker(false),
      onError: () => setIsTestingSpeaker(false)
    });
  };

  const startSpeechCapture = () => {
    if (!recognitionRef.current?.isSupported) {
      setSpeechError('Speech recognition is not supported in this browser. Please use Google Chrome or Microsoft Edge.');
      return;
    }

    // Stop interviewer speech if candidate begins speaking
    if (isSpeakingQuestion) {
      tts.stop();
      setIsSpeakingQuestion(false);
    }

    setSpeechError(null);
    setIsListening(true);

    recognitionRef.current.start(
      (fullText: string, interimChunk: string, isFinal: boolean) => {
        if (fullText) {
          setSubmissionError(null);
        }
        setSpokenTranscript(fullText);
        // In video mode, update typed text as well unless candidate has manually edited it
        if (!isVoiceOnly && !hasTypedManually.current) {
          setCandidateTypedText(fullText);
        }
        setInterimText(interimChunk);
        if (isFinal) {
          setInterimText('');
        }
      },
      (errType: string, userMsg: string) => {
        setSpeechError(userMsg);
        if (errType !== 'no-speech' && errType !== 'aborted') {
          setIsListening(false);
        }
      },
      (status: string) => {
        if (status === 'stopped') {
          setIsListening(false);
        }
      }
    );
  };

  const stopSpeechCapture = () => {
    if (recognitionRef.current) {
      const latest = recognitionRef.current.getLatestTranscript?.() || '';
      recognitionRef.current.stop();
      if (latest) {
        setSpokenTranscript(latest);
        if (!isVoiceOnly && !hasTypedManually.current) {
          setCandidateTypedText(latest);
        }
      }
    }
    setIsListening(false);
    setInterimText('');
  };

  const handleClearAndRespeak = () => {
    hasTypedManually.current = false;
    if (recognitionRef.current) {
      recognitionRef.current.abort();
    }
    setSpokenTranscript('');
    setCandidateTypedText('');
    setInterimText('');
    setSpeechError(null);
    setSubmissionError(null);
    startSpeechCapture();
  };

  // Compute effective answer based on mode
  const effectiveAnswer = (
    isTextOnly
      ? candidateTypedText
      : isVoiceOnly 
      ? (spokenTranscript + (interimText ? ' ' + interimText : '')) 
      : (candidateTypedText || spokenTranscript + (interimText ? ' ' + interimText : ''))
  ).trim();

  const wordCount = effectiveAnswer.split(/\s+/).filter(Boolean).length;

  const getEffectiveAnswer = (): string => {
    const serviceTranscript = recognitionRef.current?.getLatestTranscript?.() || '';
    const resolvedSpoken = (
      serviceTranscript ||
      spokenTranscript ||
      interimText ||
      ''
    ).trim();

    return (
      isTextOnly
        ? candidateTypedText.trim()
        : isVoiceOnly
        ? resolvedSpoken
        : (candidateTypedText.trim() || resolvedSpoken)
    ).trim();
  };

  const handleSubmit = async () => {
    if (isEvaluating || isSubmitting) return;
    const session = activeSession;
    const question = currentQuestion;
    if (!session || !question) return;

    // 1. Immediately halt recording, TTS, and freeze the question timer
    const capturedTimeSeconds = questionElapsedSeconds;
    stopQuestionTimer();
    if (recognitionRef.current) {
      recognitionRef.current.stop();
    }
    setIsListening(false);
    tts.stop();

    // 2. Resolve latest transcript from service or React state
    const serviceTranscript = recognitionRef.current?.getLatestTranscript?.() || '';
    const resolvedSpoken = (
      serviceTranscript ||
      spokenTranscript ||
      interimText ||
      ''
    ).trim();

    if (resolvedSpoken && resolvedSpoken !== spokenTranscript) {
      setSpokenTranscript(resolvedSpoken);
    }
    setInterimText('');

    const effectiveCandidateAnswer = getEffectiveAnswer();

    // 3. Validation: if empty, show helpful message and do not submit
    if (!effectiveCandidateAnswer) {
      setSubmissionError(
        isTextOnly
          ? 'Please enter your answer in the response box before submitting.'
          : isVoiceOnly
          ? 'No spoken answer was detected. Please click "Start Speaking Answer", speak clearly into your microphone, and then click submit.'
          : 'Please provide or speak an answer before submitting.'
      );
      return;
    }

    const answerSource = getAnswerSource();

    // Immediately save local draft to protect candidate against network loss
    saveDraftLocally(effectiveCandidateAnswer, answerSource);
    setSubmissionError(null);

    // If device reports offline before submitting, notify immediately without losing draft
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setNetworkError('No internet connection. Your answer is safely saved locally. Tap "Retry Submission" when your 4G / Wi-Fi connection returns.');
      return;
    }

    setIsSubmitting(true);
    setNetworkError(null);

    try {
      const res = await submitAnswer(effectiveCandidateAnswer, answerSource, capturedTimeSeconds);
      if (!res.success) {
        setSubmissionError(res.error || 'Failed to record answer. Please try submitting again.');
      } else {
        setSubmissionError(null);
        setNetworkError(null);
        clearDraftLocally();
        setDraftRestored(false);
        setCandidateTypedText('');
        setSpokenTranscript('');
        setInterimText('');

        if (currentQuestionIndex < totalQuestions - 1) {
          // Dynamic adaptive question was already prepared by submitAnswer
          // Seamlessly advance to the next interview question
          nextQuestion();
        } else {
          // Final question answered: finish interview and synthesize comprehensive final report
          stopSpeechCapture();
          tts.stop();
          const report = await endInterview(undefined, undefined, undefined, capturedTimeSeconds);
          if (report) {
            onComplete();
          }
        }
      }
    } catch (e: any) {
      setNetworkError('Your answer is safely saved on this device. Please continue.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitRef = useRef(handleSubmit);
  handleSubmitRef.current = handleSubmit;

  // Support Ctrl+Enter / Cmd+Enter keyboard shortcut for answer submission
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        handleSubmitRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);



  const handleFinishEarly = async () => {
    const pendingAnswer = getEffectiveAnswer();
    const answerSource = getAnswerSource();
    const activeQuestionId = currentQuestion?.id;
    const hasPendingAnswer = isSubstantiveAnswer(pendingAnswer) && !currentQuestion?.candidateAnswer;
    const capturedTimeSeconds = questionElapsedSeconds;

    if (confirm('Finish this interview and generate your performance report?')) {
      stopQuestionTimer();
      stopSpeechCapture();
      tts.stop();
      setIsSubmitting(true);
      try {
        if (hasPendingAnswer && activeQuestionId) {
          saveDraftLocally(pendingAnswer, answerSource);
          await submitAnswer(pendingAnswer, answerSource, capturedTimeSeconds);
        }
        const report = await endInterview(pendingAnswer, activeQuestionId, answerSource, capturedTimeSeconds);
        if (report) {
          onComplete();
        }
      } catch (err) {
        console.error('Error during endInterview:', err);
      } finally {
        setIsSubmitting(false);
      }
    }
  };

  const handleNextQuestion = async () => {
    const pendingAnswer = getEffectiveAnswer();
    if (isSubstantiveAnswer(pendingAnswer) && !currentQuestion?.candidateAnswer) {
      await handleSubmit();
    } else {
      nextQuestion();
    }
  };

  const formatTimer = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const { user } = useAuth();
  const eligibility = checkInterviewEligibility(user || activeSession?.config);

  if (!eligibility.isEligible) {
    return (
      <div className="max-w-2xl mx-auto py-20 text-center space-y-4">
        <AlertTriangle className="w-12 h-12 text-amber-400 mx-auto" />
        <h2 className="text-xl font-bold text-slate-900 dark:text-white">Mock Interview Restricted</h2>
        <p className="text-sm text-slate-500 max-w-md mx-auto">{eligibility.reason}</p>
        <button
          onClick={onExit}
          className="px-6 py-2.5 rounded-xl font-bold text-xs bg-blue-600 hover:bg-blue-700 text-white shadow-lg transition-all cursor-pointer"
        >
          Exit to Setup
        </button>
      </div>
    );
  }

  if (!activeSession || !currentQuestion) {
    return (
      <div className="max-w-2xl mx-auto py-20 text-center space-y-4">
        <AlertTriangle className="w-12 h-12 text-amber-400 mx-auto" />
        <h2 className="text-xl font-bold text-slate-900">No Active Session Found</h2>
        <p className="text-sm text-slate-500">Please configure your interview parameters first.</p>
        <button
          onClick={onExit}
          className="px-6 py-2.5 rounded-xl font-bold text-xs bg-blue-600 hover:bg-blue-700 text-white shadow-lg shadow-blue-500/10 transition-all"
        >
          Go to Interview Setup
        </button>
      </div>
    );
  }

  // PRE-FLIGHT CHECK GATE
  if (!preflightPassed) {
    if (isTextOnly) {
      return (
        <div className="max-w-2xl mx-auto px-3 sm:px-4 py-6 sm:py-12 space-y-4 sm:space-y-6 text-center w-full max-w-full overflow-x-hidden">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-xs font-semibold">
            <FileText className="w-3.5 h-3.5 text-emerald-400" />
            <span>Text-Based Mode Ready</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900">
            Distraction-Free Interview Practice
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 max-w-lg mx-auto">
            You are ready to begin. The interviewer will present questions on screen, and you can formulate and submit your responses. Structured STAR evaluation and objective competency scoring are active.
          </p>

          <div className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 max-w-md mx-auto space-y-3 text-left">
            <div className="flex items-center justify-between text-xs text-slate-500 border-b border-slate-200/90 pb-2.5">
              <span>Target Role:</span>
              <strong className="text-slate-900">{activeSession.config.role}</strong>
            </div>
            <div className="flex items-center justify-between text-xs text-slate-500 border-b border-slate-200/90 pb-2.5">
              <span>Company:</span>
              <strong className="text-slate-900">{activeSession.config.companyName}</strong>
            </div>
            <div className="flex items-center justify-between text-xs text-slate-500 border-b border-slate-200/90 pb-2.5">
              <span>Questions:</span>
              <strong className="text-slate-900">{activeSession.questions.length}</strong>
            </div>
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Microphone & Camera:</span>
              <span className="text-emerald-400 font-semibold">Bypassed (Not Required)</span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <button
              type="button"
              onClick={handleExit}
              className="w-full sm:w-auto px-5 py-3 rounded-xl font-semibold text-xs bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 border border-slate-300 dark:border-slate-700 transition-colors"
            >
              Back to Setup
            </button>
            <button
              type="button"
              onClick={() => setPreflightPassed(true)}
              className="w-full sm:w-auto px-8 py-3.5 rounded-xl font-bold text-xs bg-blue-600 hover:bg-blue-700 text-white inline-flex items-center justify-center gap-2 shadow-lg shadow-blue-500/15 transition-all"
            >
              <span>Enter Text Interview Room</span>
              <Check className="w-4 h-4" />
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="max-w-3xl mx-auto px-3 sm:px-4 py-4 sm:py-8 space-y-4 sm:space-y-6 w-full max-w-full overflow-x-hidden">
        <div className="text-center space-y-2">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-violet-500/15 text-violet-800 dark:text-violet-300 border border-violet-500/30 text-xs font-semibold">
            {isVoiceOnly ? <Mic className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" /> : <Headphones className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />}
            <span>{isVoiceOnly ? 'Dedicated Voice-Only Pre-Flight Readiness' : 'Video Interview Pre-Flight Readiness'}</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white">
            {isVoiceOnly ? 'Audio & Microphone Readiness' : 'Camera & Microphone Readiness'}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-xl mx-auto">
            {isVoiceOnly 
              ? 'In this dedicated voice mode, all questions are spoken aloud and you respond verbally via your microphone. Please verify your audio settings below.'
              : 'Verify your camera stream and microphone input below before entering your live mock interview session.'}
          </p>
        </div>

        {/* Actionable Hardware Error Banner if getUserMedia failed */}
        {mediaError && (
          <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/40 text-xs space-y-3">
            <div className="flex items-start gap-2.5 text-rose-800 dark:text-rose-300">
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
              <div className="space-y-1">
                <strong className="block text-slate-900 dark:text-white font-bold text-sm">{mediaError.title}</strong>
                <p className="text-rose-900 dark:text-rose-200 leading-relaxed">{mediaError.message}</p>
                <p className="text-[11px] text-slate-800 dark:text-slate-200 bg-black/5 dark:bg-black/30 p-2.5 rounded-lg border border-slate-300 dark:border-slate-700">
                  <strong className="text-amber-700 dark:text-amber-300">Suggested Action:</strong> {mediaError.actionHint}
                </p>
              </div>
            </div>

            <div className="pt-1 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  switchToTextMode();
                  setPreflightPassed(true);
                }}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white transition-all flex items-center gap-1.5 shadow-lg shadow-emerald-900/30"
              >
                <FileText className="w-4 h-4" />
                <span>Switch to Text-Based Mode (No Mic Needed)</span>
              </button>
            </div>
          </div>
        )}

        {/* Device Check Grid */}
        <div className={`grid grid-cols-1 ${isVoiceOnly ? 'max-w-xl mx-auto' : 'md:grid-cols-2'} gap-6`}>
          {/* Camera Preview (Video Mode Only) */}
          {!isVoiceOnly && (
            <div className="p-5 rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 shadow-sm space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Camera className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  <span>Webcam Check</span>
                </span>
                <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                  isCameraOn ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30' : 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30'
                }`}>
                  {isCameraOn ? 'Camera Active' : 'Camera Off'}
                </span>
              </div>

              <div className="relative aspect-video rounded-xl bg-slate-100 dark:bg-[#0B1120] border border-slate-200 dark:border-slate-800 overflow-hidden flex items-center justify-center">
                {videoStream && isCameraOn ? (
                  <video
                    ref={preflightVideoRef}
                    autoPlay
                    playsInline
                    muted
                    className="w-full h-full object-cover -scale-x-100"
                  />
                ) : (
                  <div className="text-center p-4">
                    <CameraOff className="w-8 h-8 text-slate-500 mx-auto mb-2" />
                    <p className="text-xs text-slate-600 dark:text-slate-400">Webcam stream inactive</p>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={toggleCamera}
                className="w-full py-2 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 transition-colors"
              >
                {isCameraOn ? 'Disable Camera' : 'Enable Camera'}
              </button>
            </div>
          )}

          {/* Microphone & Voice Engine Check */}
          <div className="p-5 rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 shadow-sm space-y-4 flex flex-col justify-between">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Mic className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  <span>Microphone & Voice Engine</span>
                </span>
                <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                  speechRecognitionSupported ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30' : 'bg-rose-500/15 text-rose-800 dark:text-rose-300 border border-rose-500/30'
                }`}>
                  {speechRecognitionSupported ? 'STT Active' : 'STT Unsupported'}
                </span>
              </div>

              {/* Live Audio Level Meter */}
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="text-[11px] text-slate-600 dark:text-slate-400 flex items-center justify-between">
                  <span>Microphone Input Level:</span>
                  <span className={isMicOn && videoStream ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-slate-600 dark:text-slate-400'}>
                    {isMicOn && videoStream ? 'Listening to voice' : 'No Active Mic Stream'}
                  </span>
                </div>
                <AudioVisualizer stream={videoStream} isActive={isMicOn} />
                <p className="text-[10px] text-slate-600 dark:text-slate-400">
                  Speak a few words to confirm the frequency bars respond to your voice.
                </p>
              </div>

              {/* AI Voice Info & Speaker Test */}
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 text-xs space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-slate-600 dark:text-slate-400 text-[11px]">Interviewer Voice:</span>
                  <button
                    type="button"
                    onClick={testSpeaker}
                    disabled={isTestingSpeaker}
                    className="text-[11px] text-violet-700 hover:text-violet-800 dark:text-violet-400 dark:hover:text-violet-300 font-semibold flex items-center gap-1"
                  >
                    <Volume2 className="w-3 h-3" />
                    <span>{isTestingSpeaker ? 'Testing...' : 'Test Speaker Audio'}</span>
                  </button>
                </div>
                <div className="font-semibold text-indigo-600 dark:text-indigo-300 truncate">
                  {detectedVoiceName || 'Browser Natural Speech Synthesis'}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={toggleMic}
              className="w-full py-2 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 transition-colors"
            >
              {isMicOn ? 'Mute Microphone' : 'Unmute Microphone'}
            </button>
          </div>
        </div>

        {!speechRecognitionSupported && (
          <div className="p-3.5 sm:p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <strong className="block text-amber-300 font-bold">Browser Speech Recognition Not Supported</strong>
                <p className="text-[11px] text-amber-200/80 mt-0.5">
                  Your current browser does not support continuous speech recognition. Please <strong>use Chrome or type your answer</strong> by switching to Text-Based Mode.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                switchToTextMode();
                setPreflightPassed(true);
              }}
              className="w-full sm:w-auto px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shrink-0 flex items-center justify-center gap-1.5 shadow transition-colors"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Switch to Text Mode</span>
            </button>
          </div>
        )}

        {/* Explicit Consent & Privacy Safeguard (Video Mode) */}
        {!isVoiceOnly && (
          <div className="p-5 rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-start gap-3">
              <Shield className="w-5 h-5 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="text-xs font-bold text-slate-900 dark:text-white">
                  Explicit Recording & Temporary Upload Consent
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                  With your consent, active interview segments are recorded locally and temporarily uploaded to private storage solely for post-interview framing, lighting, clarity, and answer evaluation. Recordings are <strong>automatically deleted right after processing</strong> and never used to infer personality, honesty, or emotional state.
                </p>
              </div>
            </div>
            <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 cursor-pointer">
              <input
                type="checkbox"
                data-testid="video-upload-consent-checkbox"
                checked={consentAcknowledged}
                onChange={(e) => {
                  const nextVal = e.target.checked;
                  setConsentAcknowledged(nextVal);
                  setConsentToRecord(nextVal);
                }}
                className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <span className="text-xs font-medium text-slate-800 dark:text-slate-200 leading-snug">
                I explicitly consent to temporary video + audio recording and secure post-interview analysis with immediate verified deletion.
              </span>
            </label>
          </div>
        )}

        {/* Start Button & Escape Hatch */}
        <div className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div>
            <div className="text-sm font-bold text-slate-900 dark:text-white">
              {isVoiceOnly ? 'Ready for your voice interview?' : 'Ready for your video interview?'}
            </div>
            <div className="text-xs text-slate-500 mt-0.5">
              {activeSession.config.companyName} • {activeSession.config.role} ({activeSession.questions.length} questions)
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto justify-end">
            {!isVoiceOnly && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    switchToVoiceOnlyMode();
                    setPreflightPassed(true);
                  }}
                  className="px-4 py-3 rounded-xl font-semibold text-xs bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700 transition-colors"
                >
                  Use Voice-Only Instead
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConsentToRecord(false);
                    setPreflightPassed(true);
                  }}
                  className="px-4 py-3 rounded-xl font-semibold text-xs bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700 transition-colors"
                >
                  Continue Local Preview Only
                </button>
              </>
            )}

            <button
              type="button"
              disabled={!isVoiceOnly && !consentAcknowledged}
              onClick={() => {
                if (!isVoiceOnly) {
                  setConsentToRecord(consentAcknowledged);
                }
                setPreflightPassed(true);
              }}
              className="w-full sm:w-auto px-8 py-3.5 rounded-xl font-bold text-xs bg-blue-600 hover:bg-blue-700 disabled:opacity-45 disabled:cursor-not-allowed text-white flex items-center justify-center gap-2 shadow-lg shadow-blue-500/15 transition-all"
            >
              <span>{isVoiceOnly ? 'Enter Dedicated Voice Room' : 'Enter Live Video Room'}</span>
              <Check className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Graceful Fallback Link */}
        <div className="text-center pt-1">
          <button
            type="button"
            onClick={() => {
              switchToTextMode();
              setPreflightPassed(true);
            }}
            className="text-xs text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white underline font-medium transition-colors"
          >
            Microphone unavailable or in a noisy space? Switch to Text-Based Mode
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-2.5 sm:px-4 py-3 sm:py-4 space-y-3 sm:space-y-4 w-full max-w-full overflow-x-hidden">
      {/* Unsupported Browser Notice (Safari / Firefox) with Smooth Text Mode Fallback */}
      {isUnsupportedBrowserForVoice && (
        <div className="p-3 sm:p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-900 dark:text-amber-200 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 shadow-sm">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold text-amber-950 dark:text-amber-300">
                Voice recognition is not fully supported in {browserCaps.browserName || 'this browser'}.
              </span>
              <p className="text-[11px] text-amber-800 dark:text-amber-200/80 mt-0.5">
                For the best voice experience, please <strong>use Google Chrome</strong> (on Android or desktop), or type your answers directly using Text Mode.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={switchToTextMode}
            className="w-full sm:w-auto px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shrink-0 flex items-center justify-center gap-1.5 shadow transition-colors"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Switch to Text Mode</span>
          </button>
        </div>
      )}

      {/* Network Drop & Local Draft Friendly Retry Banner */}
      {(networkError || !isOnline) && (
        <div className="p-3 sm:p-3.5 rounded-xl bg-rose-500/15 border border-rose-500/35 text-rose-900 dark:text-rose-200 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 shadow-md">
          <div className="flex items-start gap-2.5">
            <WifiOff className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-rose-950 dark:text-rose-300">
                  {!isOnline ? 'Network Connection Lost (Offline)' : 'Network Connection Dropped'}
                </span>
                <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30">
                  Draft Saved Locally
                </span>
              </div>
              <p className="text-[11px] text-rose-800 dark:text-rose-200/80 mt-0.5">
                Your transcript draft has been saved safely on your phone. When your 4G / Wi-Fi signal reconnects, tap Retry to evaluate without losing your response.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isSubmitting || isEvaluating}
              onClick={handleSubmit}
              className="w-full sm:w-auto px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow transition-all disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSubmitting ? 'animate-spin' : ''}`} />
              <span>Retry Submission</span>
            </button>
          </div>
        </div>
      )}

      {/* Restored Draft Alert Banner */}
      {draftRestored && (
        <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-800 dark:text-emerald-300 text-[11px] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>Restored your saved answer draft from this device.</span>
          </div>
          <button
            type="button"
            onClick={() => setDraftRestored(false)}
            className="text-[10px] text-emerald-700 hover:text-emerald-950 dark:text-emerald-400/80 dark:hover:text-emerald-200 font-medium"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Privacy & Recording Consent Notice */}
      {!consentAcknowledged && (
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-violet-300 dark:border-violet-500/40 shadow-xl flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Shield className="w-5 h-5 text-violet-600 dark:text-violet-400 shrink-0 mt-0.5" />
            <div className="text-xs text-slate-700 dark:text-slate-300">
              <strong className="text-slate-900 dark:text-white">Privacy & Local Processing:</strong> Your audio is processed locally in your browser. Would you like to enable local session recording for self-review playback?
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => {
                setConsentToRecord(true);
                setConsentAcknowledged(true);
              }}
              className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-violet-600 hover:bg-violet-500 text-white transition-colors"
            >
              Consent & Enable
            </button>
            <button
              onClick={() => {
                setConsentToRecord(false);
                setConsentAcknowledged(true);
              }}
              className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors"
            >
              Practice Without Recording
            </button>
          </div>
        </div>
      )}

      {/* Actionable Hardware Error Banner if getUserMedia failed in active room */}
      {mediaError && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/40 text-xs space-y-3">
          <div className="flex items-start gap-2.5 text-rose-800 dark:text-rose-300">
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
            <div className="space-y-1">
              <strong className="block text-slate-900 dark:text-white font-bold text-sm">{mediaError.title}</strong>
              <p className="text-rose-900 dark:text-rose-200 leading-relaxed">{mediaError.message}</p>
              <p className="text-[11px] text-slate-800 dark:text-slate-200 bg-black/5 dark:bg-black/30 p-2.5 rounded-lg border border-slate-300 dark:border-slate-700">
                <strong className="text-amber-700 dark:text-amber-300">Suggested Action:</strong> {mediaError.actionHint}
              </p>
            </div>
          </div>

          <div className="pt-1 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                switchToTextMode();
                clearMediaError();
              }}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white transition-all flex items-center gap-1.5 shadow-lg shadow-emerald-900/30"
            >
              <FileText className="w-4 h-4" />
              <span>Switch to Text-Based Mode (No Mic Needed)</span>
            </button>
            <button
              type="button"
              onClick={() => setPreflightPassed(false)}
              className="px-3 py-2 rounded-xl text-xs font-medium bg-slate-200 hover:bg-slate-300 text-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 transition-colors"
            >
              Open Equipment Troubleshooter
            </button>
          </div>
        </div>
      )}

      {/* Top Header Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 sm:gap-3 p-2.5 sm:p-3.5 rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200/90 dark:border-slate-800 shadow-md w-full">
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          <BrandIcon size="sm" glow={false} />
          <div className="min-w-0">
            <h2 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
              {activeSession.config.companyName} • {activeSession.config.role}
            </h2>
            <div className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5 sm:gap-2">
              <span className="capitalize">{activeSession.config.interviewType} Round</span>
              <span>•</span>
              <span className="capitalize">{isTextOnly ? 'Text' : isVoiceOnly ? 'Voice' : 'Video'}</span>
              <span>•</span>
              <span className="capitalize">{activeSession.config.difficulty}</span>
              {currentQuestion.isFollowUp && (
                <span className="px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 font-semibold text-[9px] sm:text-[10px]">
                  Follow-Up
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Center: Question Progress & Mode-Aware Timer */}
        <div className="flex items-center justify-between sm:justify-center gap-2.5 pt-1 sm:pt-0 border-t sm:border-t-0 border-slate-200/70 dark:border-slate-800">
          {isPressureMode ? (
            <CircularTimer elapsedSeconds={questionElapsedSeconds} compact />
          ) : (
            <div
              data-testid="relaxed-mode-badge"
              className="px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300"
              title="Relaxed Mode: Timer is hidden while you answer, and recorded quietly for your summary"
            >
              <EyeOff className="w-3.5 h-3.5 shrink-0" />
              <span>Relaxed Mode</span>
            </div>
          )}

          <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">
            Q <strong className="text-slate-900 dark:text-white">{currentQuestionIndex + 1}</strong> of <strong>{totalQuestions}</strong>
          </div>
        </div>

        {/* Right Controls */}
        <div className="flex items-center justify-end gap-1.5 sm:gap-2 pt-1 sm:pt-0 border-t sm:border-t-0 border-slate-200/70 dark:border-slate-800">
          {!isTextOnly && (
            <button
              type="button"
              onClick={() => setPreflightPassed(false)}
              className="p-1.5 sm:px-2.5 sm:py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white border border-slate-200/90 dark:border-slate-700 text-xs font-medium flex items-center gap-1.5 transition-colors"
              title="Test microphone input level and sound"
            >
              <Headphones className="w-3.5 h-3.5 text-slate-400" />
              <span className="hidden md:inline">Audio Check</span>
            </button>
          )}

          {!isTextOnly && (
            <button
              type="button"
              onClick={switchToTextMode}
              className="p-1.5 sm:px-2.5 sm:py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white border border-slate-200/90 dark:border-slate-700 text-xs font-medium flex items-center gap-1.5 transition-colors"
              title="Switch to typing mode without losing interview progress"
            >
              <FileText className="w-3.5 h-3.5 text-emerald-400" />
              <span className="hidden md:inline">Text Mode</span>
            </button>
          )}

          <button
            onClick={togglePause}
            className={`p-1.5 sm:p-2 rounded-lg border text-xs font-semibold flex items-center gap-1.5 transition-colors ${
              isPaused 
                ? 'bg-amber-500/20 border-amber-500/50 text-amber-800 dark:text-amber-300' 
                : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:text-slate-950 dark:hover:text-white'
            }`}
            title={isPaused ? 'Resume Interview' : 'Pause Interview'}
          >
            {isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            <span className="hidden md:inline">{isPaused ? 'Resume' : 'Pause'}</span>
          </button>

          <button
            onClick={handleFinishEarly}
            disabled={isSubmitting || isEvaluating}
            className="px-2.5 sm:px-3 py-1.5 rounded-lg bg-rose-600/15 dark:bg-rose-600/25 hover:bg-rose-600/25 dark:hover:bg-rose-600/35 border border-rose-500/40 text-rose-700 dark:text-rose-200 hover:text-rose-900 dark:hover:text-white text-xs font-semibold transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            <span className="inline sm:hidden">End</span>
            <span className="hidden sm:inline">{isSubmitting ? 'Ending...' : 'End & Report'}</span>
          </button>
        </div>
      </div>

      {/* Main Split Layout: Left Interaction Column, Right AI Question & Response Column */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Column (5 cols) */}
        <div className="lg:col-span-5 space-y-4">
          {isTextOnly ? (
            /* Dedicated Text-Based Interface Hub */
            <div className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-xl space-y-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-2 uppercase tracking-wider">
                  <FileText className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                  <span>Text-Based Interview Hub</span>
                </span>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold border bg-emerald-500/10 text-emerald-800 dark:text-emerald-400 border-emerald-500/30 dark:border-emerald-500/20">
                  Mic-Free Mode
                </span>
              </div>

              {/* Central AI Evaluator Orb */}
              <div className="py-4 flex flex-col items-center justify-center space-y-4">
                <VoiceInterviewerOrb
                  state={orbState}
                  size="xl"
                  interviewerName="Lead Technical Interviewer"
                  company={activeSession.config.companyName}
                />

                <div className="w-full max-w-xs space-y-1 text-center">
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    {activeSession.config.companyName} • {activeSession.config.role}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Type your answer in the response editor and submit when ready.
                  </div>
                </div>
              </div>

              {/* Spoken Question Audio Player */}
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/90 dark:border-slate-700/80 flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <Volume2 className="w-4 h-4 text-slate-400" />
                  <span>Interviewer Speech:</span>
                </div>
                <button
                  type="button"
                  onClick={handleToggleQuestionAudio}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 border border-slate-300 dark:border-slate-700 transition-colors"
                >
                  {isSpeakingQuestion ? 'Stop Audio' : 'Play Question Aloud'}
                </button>
              </div>

              {/* Tips Banner */}
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/90 dark:border-slate-700/80 text-[11px] text-slate-600 dark:text-slate-400 space-y-1">
                <div className="text-slate-900 dark:text-white font-semibold flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Typing Answer Tips</span>
                </div>
                <p className="leading-relaxed">
                  Be clear and structured. Explain your architectural choices, trade-offs, and metrics. Press <strong>Ctrl+Enter</strong> to submit immediately.
                </p>
              </div>
            </div>
          ) : isVoiceOnly ? (
            /* Dedicated Voice-Only Interface Hub */
            <div className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-xl space-y-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-2 uppercase tracking-wider">
                  <Radio className="w-4 h-4 text-blue-600 dark:text-blue-400 animate-pulse" />
                  <span>Voice Interview Channel</span>
                </span>
                <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                  isSpeakingQuestion 
                    ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30 animate-pulse'
                    : isListening 
                    ? 'bg-rose-500/15 text-rose-800 dark:text-rose-300 border-rose-500/30 animate-pulse'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200/90 dark:border-slate-700'
                }`}>
                  {isSpeakingQuestion ? 'Interviewer Speaking' : isListening ? 'Listening to You' : 'Mic Ready'}
                </span>
              </div>

              {/* Central Voice Interviewer Orb */}
              <div className="py-4 flex flex-col items-center justify-center space-y-4">
                <VoiceInterviewerOrb
                  state={orbState}
                  size="xl"
                  interviewerName="Lead Technical Interviewer"
                  company={activeSession.config.companyName}
                />

                <div className="w-full max-w-xs space-y-1 text-center">
                  <AudioVisualizer stream={videoStream} isActive={isMicOn && !isPaused && isListening} />
                  <div className="text-[11px] text-slate-500 pt-1">
                    {isSpeakingQuestion 
                      ? 'Listen to the question... (Microphone pauses while interviewer speaks)' 
                      : isListening 
                      ? 'Listening to your response — speak clearly' 
                      : 'Microphone on standby'}
                  </div>
                </div>
              </div>

              {/* Voice Actions Toolbar */}
              <div className="pt-3 border-t border-slate-200/90 dark:border-slate-800 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={isListening ? stopSpeechCapture : startSpeechCapture}
                  className={`flex-1 sm:flex-none min-h-[48px] px-5 py-3 rounded-xl text-xs sm:text-sm font-bold transition-all flex items-center justify-center gap-2 shadow-md touch-manipulation ${
                    isListening
                      ? 'bg-rose-600 hover:bg-rose-500 text-white shadow-rose-600/30'
                      : 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg shadow-indigo-500/25'
                  }`}
                >
                  <Mic className="w-4 h-4 shrink-0" />
                  <span>{isListening ? 'Done Speaking (Pause Mic)' : 'Tap to Speak Answer'}</span>
                </button>

                <button
                  type="button"
                  onClick={toggleMic}
                  className={`min-h-[48px] min-w-[48px] p-3 rounded-xl border text-xs font-semibold transition-colors flex items-center justify-center touch-manipulation ${
                    isMicOn ? 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 border-slate-300 dark:border-slate-700' : 'bg-rose-500/20 text-rose-700 dark:text-rose-200 border-rose-500/40'
                  }`}
                  title={isMicOn ? 'Mute microphone' : 'Unmute microphone'}
                >
                  {isMicOn ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                </button>
              </div>

              {/* Voice Mode Rules Banner */}
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-400 space-y-2">
                <div className="text-slate-900 dark:text-white font-semibold flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                  <span>Voice Interview Guidelines</span>
                </div>
                <p className="leading-relaxed">
                  Your response is evaluated on technical correctness, structured reasoning, and communication clarity.
                </p>
                <div className="pt-1 border-t border-slate-200/60 dark:border-slate-700/60">
                  <button
                    type="button"
                    onClick={switchToTextMode}
                    className="text-[11px] text-violet-700 hover:text-violet-800 dark:text-violet-400 dark:hover:text-violet-300 underline font-medium transition-colors"
                  >
                    Microphone issue or noisy room? Switch to Text-Based Mode
                  </button>
                </div>
              </div>
            </div>
          ) : (
            /* Video Mode Webcam Box with AI Interviewer Overlay */
            <>
              <div className="preserve-dark relative aspect-video rounded-2xl bg-slate-950 border border-slate-200 dark:border-slate-800 overflow-hidden shadow-2xl flex flex-col items-center justify-center">
                {videoStream && isCameraOn ? (
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="w-full h-full object-cover -scale-x-100"
                  />
                ) : (
                  <div className="flex flex-col items-center justify-center text-center p-6 space-y-3">
                    <div className="w-16 h-16 rounded-full bg-slate-900 border border-slate-700 flex items-center justify-center text-slate-400">
                      <CameraOff className="w-8 h-8" />
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-slate-200">Camera is turned off</p>
                      <p className="text-[11px] text-slate-400 mt-0.5">Click below to toggle camera access</p>
                    </div>
                  </div>
                )}

                {/* Overlaid Candidate Badges */}
                <div className="absolute top-3 left-3 flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded-md bg-black/60 backdrop-blur-md text-white text-[10px] font-medium border border-white/10 flex items-center gap-1.5">
                    <span className={`w-2 h-2 rounded-full ${isPaused ? 'bg-amber-400' : 'bg-emerald-400 animate-pulse'}`}></span>
                    {isPaused ? 'Paused' : 'Live Interview'}
                  </span>
                  {isVideoRecording && isRecordingConsented ? (
                    <span className="px-2 py-0.5 rounded-md bg-rose-600/90 backdrop-blur-md text-white text-[10px] font-bold flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                      {isPaused ? 'REC PAUSED' : 'REC'}
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-md bg-slate-900/75 backdrop-blur-md text-slate-200 text-[10px] font-medium border border-white/10">
                      Local Preview
                    </span>
                  )}
                </div>

                {/* AI Interviewer Picture-in-Picture Avatar */}
                <div className="absolute top-3 right-3 p-2 rounded-2xl bg-white/85 dark:bg-slate-900/85 backdrop-blur-md border border-slate-200 dark:border-slate-700/80 shadow-2xl flex flex-col items-center">
                  <VoiceInterviewerOrb
                    state={orbState}
                    size="sm"
                    interviewerName="Lead Interviewer"
                    company={activeSession.config.companyName}
                  />
                </div>

                {/* Floating AV Controls */}
                <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-2 px-3 py-1.5 rounded-full bg-black/70 backdrop-blur-md border border-white/10">
                  <button
                    type="button"
                    onClick={toggleCamera}
                    className={`p-2 rounded-full transition-colors ${
                      isCameraOn ? 'bg-slate-800 text-white hover:bg-slate-700' : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                    }`}
                    title={isCameraOn ? 'Turn camera off' : 'Turn camera on'}
                  >
                    {isCameraOn ? <Camera className="w-4 h-4" /> : <CameraOff className="w-4 h-4" />}
                  </button>

                  <button
                    type="button"
                    onClick={toggleMic}
                    className={`p-2 rounded-full transition-colors ${
                      isMicOn ? 'bg-slate-800 text-white hover:bg-slate-700' : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                    }`}
                    title={isMicOn ? 'Mute microphone' : 'Unmute microphone'}
                  >
                    {isMicOn ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {/* Audio Waveform Visualizer */}
              <div className="flex items-center justify-between">
                <AudioVisualizer stream={videoStream} isActive={isMicOn && !isPaused} />
                <span className={`text-[11px] font-medium flex items-center gap-1.5 ${
                  isMicOn ? 'text-emerald-400' : 'text-slate-500'
                }`}>
                  <span className={`w-2 h-2 rounded-full ${isMicOn && !isPaused ? 'bg-emerald-400 animate-pulse' : 'bg-slate-600'}`} />
                  {isMicOn ? 'Microphone Active' : 'Microphone Muted'}
                </span>
              </div>

              {(recordingError || mediaError || videoProcessingStatus) && (
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-800 dark:text-amber-200 space-y-1.5">
                  <div className="flex items-center gap-2 font-semibold">
                    <AlertCircle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <span>{videoProcessingStatus || recordingError || mediaError?.message}</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => switchToVoiceOnlyMode()}
                      className="underline font-semibold text-indigo-600 dark:text-indigo-300"
                    >
                      Switch to Voice-Only
                    </button>
                    <button
                      type="button"
                      onClick={() => switchToTextMode()}
                      className="underline font-semibold text-emerald-600 dark:text-emerald-300"
                    >
                      Switch to Text Mode
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Right Column: AI Question & Response Interface (7 cols) */}
        <div className="lg:col-span-7 space-y-4">
          {/* AI Question Box */}
          <div className={`p-5 sm:p-6 rounded-2xl bg-white dark:bg-[#0C0E18]/90 dark:backdrop-blur-xl border shadow-xl space-y-3 transition-all ${
            isSpeakingQuestion
              ? 'border-violet-500 ring-2 ring-violet-500/25'
              : 'border-slate-200/90 dark:border-white/[0.10]'
          }`}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-violet-500/15 border border-slate-200/80 dark:border-violet-500/25 flex items-center justify-center text-indigo-600 dark:text-violet-300">
                  <UserCheck className="w-4 h-4" />
                </div>
                <span className="text-xs font-bold text-slate-900 dark:text-slate-100 uppercase tracking-wider">
                  Lead Interviewer {isSpeakingQuestion && '(Speaking...)'}
                </span>
              </div>

              {/* Replay Question Button */}
              <button
                type="button"
                onClick={handleToggleQuestionAudio}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all ${
                  isSpeakingQuestion
                    ? 'bg-rose-600/20 text-rose-700 dark:text-rose-200 border-rose-500/40'
                    : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 border-slate-300 dark:border-slate-700'
                }`}
                title="Replay spoken question"
              >
                {isSpeakingQuestion ? <VolumeX className="w-3.5 h-3.5" /> : <RotateCcw className="w-3.5 h-3.5" />}
                <span>{isSpeakingQuestion ? 'Stop Audio' : 'Replay Question'}</span>
              </button>
            </div>

            {/* Adaptive Interviewer Decision Pill */}
            {currentQuestion.adaptiveDecision ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className={`px-2.5 py-0.5 rounded-full font-bold text-[10px] flex items-center gap-1 border ${
                  currentQuestion.adaptiveDecision.decision === 'PROBE'
                    ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30'
                    : currentQuestion.adaptiveDecision.decision === 'CLARIFY'
                    ? 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/30'
                    : currentQuestion.adaptiveDecision.decision === 'CHALLENGE'
                    ? 'bg-purple-500/15 text-purple-700 dark:text-purple-300 border-purple-500/30'
                    : currentQuestion.adaptiveDecision.decision === 'ENCOURAGE'
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                    : 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30'
                }`}>
                  <Sparkles className="w-3 h-3" />
                  <span>
                    {currentQuestion.adaptiveDecision.decision === 'PROBE' && 'Follow-Up Probe'}
                    {currentQuestion.adaptiveDecision.decision === 'CLARIFY' && 'Seeking Clarification'}
                    {currentQuestion.adaptiveDecision.decision === 'CHALLENGE' && 'Practical Challenge'}
                    {currentQuestion.adaptiveDecision.decision === 'ENCOURAGE' && 'Foundational Calibration'}
                    {currentQuestion.adaptiveDecision.decision === 'MOVE_FORWARD' && `Competency: ${currentQuestion.adaptiveDecision.competencyAssessed || 'Core Domain'}`}
                  </span>
                </span>
                {currentQuestion.adaptiveDecision.calibratedDifficulty && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 dark:bg-white/[0.06] text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                    {currentQuestion.adaptiveDecision.calibratedDifficulty}
                  </span>
                )}
                {currentQuestion.adaptiveDecision.reason && (
                  <span className="text-[11px] text-slate-600 dark:text-slate-400 italic">
                    {currentQuestion.adaptiveDecision.reason}
                  </span>
                )}
              </div>
            ) : currentQuestion.isFollowUp ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 font-semibold text-[10px] flex items-center gap-1">
                  <Sparkles className="w-3 h-3 text-amber-500" />
                  <span>Follow-Up Deep Dive</span>
                </span>
                {currentQuestion.followUpReason && (
                  <span className="text-[11px] text-slate-500 italic">
                    Reason: {currentQuestion.followUpReason}
                  </span>
                )}
              </div>
            ) : null}

            <p className="text-base sm:text-xl font-bold text-slate-900 dark:text-white leading-relaxed">
              {currentQuestion.questionText}
            </p>

            {currentQuestion.contextOrHints && (
              <div className="pt-2 text-xs text-slate-600 dark:text-slate-300 flex items-start gap-1.5 border-t border-slate-200/70 dark:border-white/[0.08]">
                <span className="text-slate-500 dark:text-slate-400 uppercase font-semibold text-[10px] shrink-0">Context / Key Competencies:</span>
                <span>{currentQuestion.contextOrHints}</span>
              </div>
            )}
          </div>

          {/* Response Panel */}
          <div className="p-3.5 sm:p-5 rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200/90 dark:border-slate-800 space-y-3 sm:space-y-4 w-full">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div>
                <label className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <span>Your Answer</span>
                  <span className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${
                    isTextOnly
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                      : isVoiceOnly
                      ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-700'
                  }`}>
                    {isTextOnly ? 'Text Mode (Typing Only)' : isVoiceOnly ? 'Voice Mandatory' : 'Voice / Text Hybrid'}
                  </span>
                </label>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {isTextOnly 
                    ? 'Type your structured response. Press Ctrl+Enter when ready to submit.'
                    : isVoiceOnly 
                    ? 'Speak your answer verbally. Speech recognition transcribes your words in real time.'
                    : 'Speak your answer using the microphone or edit directly in the response box.'}
                </div>
              </div>

              {/* Dictation Toggle Button (Only in voice/video modes) */}
              {!isTextOnly && (
                <button
                  type="button"
                  onClick={isListening ? stopSpeechCapture : startSpeechCapture}
                  className={`w-full sm:w-auto min-h-[46px] flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all shadow-md shrink-0 touch-manipulation ${
                    isListening
                      ? 'bg-rose-600 hover:bg-rose-500 text-white shadow-rose-600/30 animate-pulse'
                      : 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-indigo-500/25'
                  }`}
                >
                  <Mic className="w-4 h-4" />
                  <span>{isListening ? 'Done Speaking' : 'Tap to Speak'}</span>
                </button>
              )}
            </div>

            {/* Speech Recognition Error Notification with Text Mode Fallback */}
            {speechError && (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-900 dark:text-amber-300 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span>{speechError}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={startSpeechCapture}
                    className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-900 dark:text-amber-200 text-[11px] font-semibold"
                  >
                    Try Mic Again
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      switchToTextMode();
                      setSpeechError(null);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold flex items-center gap-1 shadow"
                  >
                    <FileText className="w-3 h-3" />
                    <span>Switch to Text Mode</span>
                  </button>
                </div>
              </div>
            )}

            {/* Answer Display: Text-Only Editor vs Voice-Only Transcript vs Video Editable Textarea */}
            {isTextOnly ? (
              /* Text-Based Mode: Direct Rich Typing Editor */
              <div className="space-y-2">
                <textarea
                  rows={6}
                  value={candidateTypedText}
                  onChange={(e) => setCandidateTypedText(e.target.value)}
                  placeholder="Type your technical response here (Ctrl+Enter to submit)..."
                  className="w-full p-4 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 leading-relaxed font-sans"
                />
                <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-400 px-1">
                  <span>Press <kbd className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-900 dark:text-slate-300 border border-slate-300 dark:border-slate-700 font-mono text-[10px]">Ctrl+Enter</kbd> to submit</span>
                  <span>{candidateTypedText.length} characters • {wordCount} words</span>
                </div>
              </div>
            ) : isVoiceOnly ? (
              /* Voice-Only Mode: Live Spoken Transcript (Typing disabled) */
              <div className="space-y-1.5">
                <div className="relative min-h-[140px] max-h-[220px] p-4 rounded-xl bg-white dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 overflow-y-auto font-sans">
                  {effectiveAnswer ? (
                    <div className="text-sm text-slate-900 dark:text-slate-100 leading-relaxed">
                      <span>{spokenTranscript}</span>
                      {interimText && (
                        <span className="text-violet-700 dark:text-violet-400 italic"> {interimText}</span>
                      )}
                    </div>
                  ) : (
                    <div className="flex flex-col items-center justify-center h-full text-center py-6 text-slate-600 dark:text-slate-400 space-y-2">
                      <Mic className={`w-8 h-8 ${isListening ? 'text-violet-600 dark:text-violet-400 animate-pulse' : 'text-slate-500 dark:text-slate-400'}`} />
                      <p className="text-xs">
                        {isListening 
                          ? 'Listening to your microphone... Speak clearly.' 
                          : 'Click "Start Speaking" or use microphone to dictate your verbal answer.'}
                      </p>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-400 px-1">
                  <span>Microphone voice transcription active</span>
                  <button
                    type="button"
                    onClick={switchToTextMode}
                    className="text-violet-700 hover:text-violet-800 dark:text-violet-400 dark:hover:text-violet-300 underline font-medium transition-colors"
                  >
                    Microphone trouble? Switch to Text-Based Mode
                  </button>
                </div>
              </div>
            ) : (
              /* Video Mode: Editable Textarea (Speech + Text Fallback) */
              <div className="space-y-1">
                <textarea
                  rows={5}
                  value={candidateTypedText || spokenTranscript}
                  onChange={(e) => {
                    hasTypedManually.current = true;
                    setCandidateTypedText(e.target.value);
                  }}
                  placeholder="Speak via microphone or type your technical answer here..."
                  className="w-full p-4 rounded-xl bg-white dark:bg-[#0B1120] border border-slate-200 dark:border-slate-700 text-base sm:text-sm text-slate-900 dark:text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500 leading-relaxed"
                />
                {interimText && (
                  <div className="text-xs text-violet-700 dark:text-violet-400 italic px-2">
                    Transcribing: {interimText}...
                  </div>
                )}
              </div>
            )}

            {/* Inline Submission Error Banner */}
            {submissionError && (
              <div 
                role="alert"
                aria-live="assertive"
                className="p-3.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-900 dark:text-rose-300 text-xs flex items-center justify-between gap-3 shadow-lg"
              >
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
                  <span className="font-semibold">{submissionError}</span>
                </div>
                {effectiveAnswer && (
                  <button
                    type="button"
                    onClick={handleSubmit}
                    className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 dark:bg-rose-500/25 dark:hover:bg-rose-500/35 text-white text-[11px] font-semibold shrink-0 transition-colors"
                  >
                    Retry Submit
                  </button>
                )}
              </div>
            )}

            {/* Actions & Submit Row */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 sm:gap-3 pt-2 border-t border-slate-200/80 dark:border-slate-800 text-xs">
              <div className="flex flex-wrap items-center justify-between sm:justify-start gap-2.5">
                <span className={`text-[11px] font-medium ${
                  wordCount > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-600 dark:text-slate-400'
                }`}>
                  Answer: <strong>{wordCount} {wordCount === 1 ? 'word' : 'words'}</strong>
                </span>

                {/* Real-time Filler Words & Delivery Indicator */}
                {(() => {
                  const fillerCheck = analyzeFillerWords(effectiveAnswer);
                  if (fillerCheck.fillerCount > 0) {
                    return (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200 border border-amber-200 dark:border-amber-800 text-[10px] font-semibold shadow-xs">
                        <Sparkles className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                        <span>{fillerCheck.fillerCount} filler {fillerCheck.fillerCount === 1 ? 'sound' : 'sounds'} ({Object.keys(fillerCheck.fillerWords).slice(0, 2).join(', ')})</span>
                      </span>
                    );
                  } else if (wordCount >= 6) {
                    return (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800 text-[10px] font-semibold shadow-xs">
                        <Check className="w-3 h-3 text-emerald-700 dark:text-emerald-400" />
                        <span>Clean delivery</span>
                      </span>
                    );
                  }
                  return null;
                })()}

                {effectiveAnswer && (
                  <button
                    type="button"
                    onClick={handleClearAndRespeak}
                    className="text-[11px] text-slate-600 dark:text-slate-400 hover:text-rose-700 dark:hover:text-rose-400 transition-colors flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Clear & Re-speak</span>
                  </button>
                )}
              </div>

              {/* Submit & Follow-Up Buttons */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <button
                  type="button"
                  disabled={isEvaluating || isSubmitting}
                  onClick={handleSubmit}
                  className="w-full sm:w-auto px-5 py-3 min-h-[46px] rounded-xl font-bold text-xs sm:text-sm bg-indigo-600 hover:bg-indigo-500 text-white flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed shadow-lg shadow-indigo-500/25 transition-transform active:scale-[0.98] touch-manipulation"
                  title="Submit your answer for evaluation (Ctrl+Enter)"
                >
                  {isEvaluating || isSubmitting ? (
                    <>
                      <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                      <span>{isVoiceOnly ? 'Reviewing Spoken Response...' : 'Reviewing Response...'}</span>
                    </>
                  ) : (
                    <>
                      <Send className="w-4 h-4" />
                      <span>{isVoiceOnly ? 'Submit Spoken Answer' : 'Submit Answer'}</span>
                      <kbd className="hidden sm:inline-block px-1.5 py-0.5 text-[9px] font-mono bg-black/20 border border-black/20 rounded text-white font-bold ml-1">
                        Ctrl+↵
                      </kbd>
                    </>
                  )}
                </button>

                {/* Follow-Up Probe */}
                {currentQuestion.candidateAnswer && !currentQuestion.isFollowUp && (
                  <button
                    type="button"
                    disabled={isEvaluating || isSubmitting}
                    onClick={requestFollowUp}
                    className="w-full sm:w-auto px-3.5 py-2.5 min-h-[44px] rounded-xl font-semibold text-xs bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200/90 dark:border-slate-700 text-slate-900 dark:text-slate-100 transition-colors flex items-center justify-center gap-1.5 touch-manipulation"
                    title="Explore deeper with a realistic follow-up question"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                    <span>Explore Follow-Up Question</span>
                  </button>
                )}
              </div>
            </div>

            {/* Sticky Thumb-Reach Navigation Bar on Mobile */}
            <div className="sticky bottom-2 sm:static z-20 p-2 sm:p-0 rounded-2xl sm:rounded-none bg-white/95 dark:bg-[#0B1120]/95 sm:bg-transparent sm:dark:bg-transparent backdrop-blur-md sm:backdrop-blur-none border border-slate-200 dark:border-slate-800 sm:border-0 shadow-lg sm:shadow-none flex items-center justify-between gap-2 pt-2">
              <button
                type="button"
                onClick={previousQuestion}
                disabled={currentQuestionIndex === 0}
                className="px-3.5 py-2.5 min-h-[44px] rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-semibold flex items-center gap-1 touch-manipulation"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Previous</span>
              </button>

              {currentQuestionIndex < totalQuestions - 1 ? (
                <button
                  type="button"
                  onClick={handleNextQuestion}
                  disabled={isSubmitting || isEvaluating}
                  className="flex-1 sm:flex-none px-5 py-2.5 min-h-[44px] rounded-xl bg-indigo-600 hover:bg-indigo-500 sm:bg-slate-100 sm:dark:bg-slate-800 sm:hover:bg-slate-200 sm:dark:hover:bg-slate-700 sm:border sm:border-slate-300 sm:dark:border-slate-700 text-white sm:text-slate-900 sm:dark:text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-1 disabled:opacity-50 touch-manipulation"
                >
                  <span>Next Question</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleFinishEarly}
                  disabled={isSubmitting || isEvaluating}
                  className="flex-1 sm:flex-none px-5 py-2.5 min-h-[44px] rounded-xl font-bold text-xs sm:text-sm bg-indigo-600 hover:bg-indigo-500 text-white transition-colors shadow-md shadow-indigo-500/25 disabled:opacity-50 touch-manipulation"
                >
                  {isSubmitting ? 'Finalizing...' : 'Finish Interview'}
                </button>
              )}
            </div>
          </div>

          {/* Answer Recorded Confirmation Banner (No intermediate report; full report given on completion) */}
          {currentQuestion.candidateAnswer && (
            <div className="p-4 rounded-xl bg-emerald-50/70 dark:bg-white/[0.04] border border-emerald-200 dark:border-slate-700 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-slate-800 dark:text-slate-200">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>
                  Response recorded for Question {currentQuestionIndex + 1} of {totalQuestions}. Performance scores and full debrief will be provided in your <strong>Final Performance Report</strong> at the end of the session.
                </span>
              </div>
              {currentQuestionIndex < totalQuestions - 1 && (
                <button
                  type="button"
                  onClick={nextQuestion}
                  className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-1.5 shrink-0 transition-colors"
                >
                  <span>Next Question</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
