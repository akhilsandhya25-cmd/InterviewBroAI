import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import {
  InterviewConfig,
  InterviewSession,
  InterviewQuestion,
  FeedbackReport,
  QuestionEvaluation,
  AdaptiveDecisionInfo,
  InterviewBlueprint,
  InterviewSessionMemory
} from '../types';
import { storage } from '../services/storage';
import { api, isSubstantiveAnswer } from '../services/api';
import { useAuth } from './AuthContext';
import confetti from 'canvas-confetti';
import { releaseMediaStream, parseMicrophoneError, MicrophoneErrorInfo } from '../services/microphoneService';
import { analyticsService } from '../services/analytics';
import { checkInterviewEligibility } from '../services/interviewEligibility';
import { buildSessionTimingSummary } from '../utils/interviewTiming';
import {
  pickSupportedVideoMimeType,
  VIDEO_RECORDER_BITRATE_BPS,
  sampleVideoFramePresence,
  processPostInterviewVideo,
  LocalFrameSample
} from '../services/videoUploadService';

interface InterviewContextType {
  activeSession: InterviewSession | null;
  currentQuestion: InterviewQuestion | null;
  currentQuestionIndex: number;
  totalQuestions: number;
  elapsedSeconds: number;
  questionElapsedSeconds: number;
  isEvaluating: boolean;
  isGeneratingQuestions: boolean;
  isPaused: boolean;
  isSpeechActive: boolean;
  currentTranscript: string;
  isRecordingConsented: boolean;
  videoStream: MediaStream | null;
  mediaError: MicrophoneErrorInfo | null;
  isCameraOn: boolean;
  isMicOn: boolean;
  recordedBlobs: Blob[];
  recordedVideoUrl: string | null;
  isVideoRecording: boolean;
  recordingError: string | null;
  videoProcessingStatus: string | null;
  activeReport: FeedbackReport | null;
  latestAdaptiveDecision: AdaptiveDecisionInfo | null;
  startNewSession: (config: InterviewConfig) => Promise<boolean>;
  submitAnswer: (answerText: string, answerSource?: 'spoken' | 'typed', timeTakenSeconds?: number) => Promise<{ success: boolean; error?: string; evaluation?: QuestionEvaluation; adaptiveDecision?: AdaptiveDecisionInfo }>;
  stopQuestionTimer: () => void;
  requestFollowUp: () => Promise<void>;
  replaceUpcomingQuestion: (targetIndex: number, newQuestion: InterviewQuestion) => void;
  nextQuestion: () => void;
  previousQuestion: () => void;
  togglePause: () => void;
  endInterview: (pendingAnswer?: string, activeQuestionId?: string, answerSource?: 'spoken' | 'typed', timeTakenSeconds?: number) => Promise<FeedbackReport | null>;
  setConsentToRecord: (consent: boolean) => void;
  startVideoRecorder: () => boolean;
  captureLocalVideoSample: (videoEl: HTMLVideoElement | null) => void;
  switchToVoiceOnlyMode: () => Promise<void>;
  toggleCamera: () => Promise<void>;
  toggleMic: () => void;
  setTranscript: (text: string) => void;
  setIsSpeechActive: (active: boolean) => void;
  loadReport: (reportId: string) => void;
  releaseMedia: () => void;
  switchToTextMode: () => void;
  clearMediaError: () => void;
}

const InterviewContext = createContext<InterviewContextType | undefined>(undefined);

export const InterviewProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, decrementInterviewQuota } = useAuth();
  const [activeSession, setActiveSession] = useState<InterviewSession | null>(null);
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState<number>(0);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [questionElapsedSeconds, setQuestionElapsedSeconds] = useState<number>(0);
  const [isQuestionTimerStopped, setIsQuestionTimerStopped] = useState<boolean>(false);
  const questionSecondsMapRef = useRef<Record<string, number>>({});
  const [isEvaluating, setIsEvaluating] = useState<boolean>(false);
  const [isGeneratingQuestions, setIsGeneratingQuestions] = useState<boolean>(false);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [isSpeechActive, setIsSpeechActive] = useState<boolean>(false);
  const [currentTranscript, setCurrentTranscript] = useState<string>('');
  const [isRecordingConsented, setIsRecordingConsented] = useState<boolean>(false);
  
  // Media states
  const [videoStream, setVideoStream] = useState<MediaStream | null>(null);
  const [mediaError, setMediaError] = useState<MicrophoneErrorInfo | null>(null);
  const [isCameraOn, setIsCameraOn] = useState<boolean>(true);
  const [isMicOn, setIsMicOn] = useState<boolean>(true);
  const [recordedBlobs, setRecordedBlobs] = useState<Blob[]>([]);
  const [recordedVideoUrl, setRecordedVideoUrl] = useState<string | null>(null);
  const [isVideoRecording, setIsVideoRecording] = useState<boolean>(false);
  const [recordingError, setRecordingError] = useState<string | null>(null);
  const [videoProcessingStatus, setVideoProcessingStatus] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recorderMimeRef = useRef<string>('video/webm');
  const localFrameSamplesRef = useRef<LocalFrameSample[]>([]);
  const videoStreamRef = useRef<MediaStream | null>(null);
  const recorderOnStopPromiseRef = useRef<(() => void) | null>(null);

  // Active Report state
  const [activeReport, setActiveReport] = useState<FeedbackReport | null>(null);
  const [latestAdaptiveDecision, setLatestAdaptiveDecision] = useState<AdaptiveDecisionInfo | null>(null);

  const activeQuestion = activeSession?.questions[currentQuestionIndex] || null;
  const activeQuestionId = activeQuestion?.id;
  const activeQuestionHasAnswer = Boolean(activeQuestion?.candidateAnswer);
  const activeQuestionSavedTime = activeQuestion?.timeTakenSeconds;

  // Reset/restore per-question timer whenever a new question appears
  useEffect(() => {
    if (!activeSession || !activeQuestionId) {
      setQuestionElapsedSeconds(0);
      setIsQuestionTimerStopped(false);
      return;
    }

    if (activeQuestionHasAnswer && typeof activeQuestionSavedTime === 'number') {
      setQuestionElapsedSeconds(activeQuestionSavedTime);
      setIsQuestionTimerStopped(true);
    } else if (activeQuestionHasAnswer) {
      setQuestionElapsedSeconds(questionSecondsMapRef.current[activeQuestionId] ?? 0);
      setIsQuestionTimerStopped(true);
    } else {
      const resumed = questionSecondsMapRef.current[activeQuestionId] ?? 0;
      setQuestionElapsedSeconds(resumed);
      setIsQuestionTimerStopped(false);
    }
  }, [activeSession?.id, activeQuestionId, activeQuestionHasAnswer, activeQuestionSavedTime]);

  // Timer loop (session elapsed + per-question count-up timer; never cuts off)
  useEffect(() => {
    let interval: any = null;
    if (activeSession && activeSession.status === 'in_progress' && !isPaused) {
      interval = setInterval(() => {
        setElapsedSeconds(prev => prev + 1);
        if (activeQuestionId && !activeQuestionHasAnswer && !isQuestionTimerStopped) {
          setQuestionElapsedSeconds(prev => {
            const nextVal = prev + 1;
            questionSecondsMapRef.current[activeQuestionId] = nextVal;
            return nextVal;
          });
        }
      }, 1000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [activeSession?.id, activeSession?.status, isPaused, activeQuestionId, activeQuestionHasAnswer, isQuestionTimerStopped]);

  const stopQuestionTimer = () => {
    setIsQuestionTimerStopped(true);
  };

  // Clean up media streams on unmount and beforeunload
  const releaseMedia = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch (e) {
        console.warn('Error stopping media recorder during release:', e);
      }
    }
    if (videoStream) {
      releaseMediaStream(videoStream);
      setVideoStream(null);
    }
  };

  useEffect(() => {
    videoStreamRef.current = videoStream;
    const handleBeforeUnload = () => {
      if (videoStream) {
        releaseMediaStream(videoStream);
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      if (videoStream) {
        releaseMediaStream(videoStream);
      }
    };
  }, [videoStream]);

  const setConsentToRecord = (consent: boolean) => {
    setIsRecordingConsented(consent);
    setActiveSession(prev => {
      if (!prev) return prev;
      const updated: InterviewSession = {
        ...prev,
        config: {
          ...prev.config,
          videoUploadConsent: consent
        }
      };
      storage.saveSession(updated, user?.id);
      return updated;
    });
    if (!consent && mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // Ignore stop errors
      }
      recordedChunksRef.current = [];
      setRecordedBlobs([]);
      setIsVideoRecording(false);
    }
  };

  const captureLocalVideoSample = (videoEl: HTMLVideoElement | null) => {
    if (!videoEl || isPaused || !isCameraOn) return;
    const sample = sampleVideoFramePresence(videoEl);
    if (sample) {
      localFrameSamplesRef.current = [...localFrameSamplesRef.current.slice(-59), sample];
    }
  };

  const startVideoRecorder = (): boolean => {
    const stream = videoStreamRef.current;
    if (!isRecordingConsented || activeSession?.config.mode !== 'video') {
      return false;
    }
    if (!stream || typeof (window as any).MediaRecorder === 'undefined') {
      setRecordingError('This browser does not support video recording. On-device framing checks and voice AI remain active.');
      return false;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      return true;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'paused') {
      try {
        mediaRecorderRef.current.resume();
        setIsVideoRecording(true);
        return true;
      } catch {
        // Fall through to recreate
      }
    }

    try {
      const mimeType = pickSupportedVideoMimeType();
      const options: MediaRecorderOptions = mimeType
        ? { mimeType, videoBitsPerSecond: VIDEO_RECORDER_BITRATE_BPS }
        : { videoBitsPerSecond: VIDEO_RECORDER_BITRATE_BPS };

      const recorder = new MediaRecorder(stream, options);
      recorderMimeRef.current = mimeType || recorder.mimeType || 'video/webm';
      recordedChunksRef.current = [];
      setRecordedBlobs([]);
      setRecordingError(null);

      recorder.ondataavailable = (e: BlobEvent) => {
        if (e.data && e.data.size > 0) {
          recordedChunksRef.current.push(e.data);
        }
      };

      recorder.onerror = () => {
        setIsVideoRecording(false);
        setRecordingError('Video recorder encountered an interruption. Voice transcription and on-device checks remain active.');
      };

      recorder.onstop = () => {
        setIsVideoRecording(false);
        const chunks = [...recordedChunksRef.current];
        setRecordedBlobs(chunks);
        if (recorderOnStopPromiseRef.current) {
          recorderOnStopPromiseRef.current();
          recorderOnStopPromiseRef.current = null;
        }
      };

      recorder.start(1000);
      mediaRecorderRef.current = recorder;
      setIsVideoRecording(true);
      return true;
    } catch (recErr: any) {
      setIsVideoRecording(false);
      setRecordingError(recErr?.message || 'Unable to start video recording on this device.');
      return false;
    }
  };

  const stopAndCollectRecordedBlob = (): Promise<Blob | null> => {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state === 'inactive') {
      const chunks = recordedChunksRef.current;
      if (chunks.length === 0) return Promise.resolve(null);
      return Promise.resolve(new Blob(chunks, { type: recorderMimeRef.current || 'video/webm' }));
    }

    return new Promise((resolve) => {
      const timeoutId = setTimeout(() => {
        recorderOnStopPromiseRef.current = null;
        const chunks = recordedChunksRef.current;
        resolve(chunks.length > 0 ? new Blob(chunks, { type: recorderMimeRef.current || 'video/webm' }) : null);
      }, 1500);

      recorderOnStopPromiseRef.current = () => {
        clearTimeout(timeoutId);
        const chunks = recordedChunksRef.current;
        resolve(chunks.length > 0 ? new Blob(chunks, { type: recorderMimeRef.current || 'video/webm' }) : null);
      };

      try {
        recorder.stop();
      } catch {
        clearTimeout(timeoutId);
        recorderOnStopPromiseRef.current = null;
        const chunks = recordedChunksRef.current;
        resolve(chunks.length > 0 ? new Blob(chunks, { type: recorderMimeRef.current || 'video/webm' }) : null);
      }
    });
  };

  const switchToVoiceOnlyMode = async () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // Ignore stop errors
      }
    }
    recordedChunksRef.current = [];
    setRecordedBlobs([]);
    setIsRecordingConsented(false);
    setIsVideoRecording(false);
    setRecordingError(null);

    if (videoStreamRef.current) {
      videoStreamRef.current.getVideoTracks().forEach(t => t.stop());
    }
    setIsCameraOn(false);

    if (activeSession) {
      const updatedSession: InterviewSession = {
        ...activeSession,
        config: {
          ...activeSession.config,
          mode: 'voice_only',
          videoUploadConsent: false
        }
      };
      storage.saveSession(updatedSession, user?.id);
      setActiveSession(updatedSession);
    }
  };

  const clearMediaError = () => {
    setMediaError(null);
    setRecordingError(null);
  };

  const switchToTextMode = () => {
    releaseMedia();
    setMediaError(null);
    if (activeSession) {
      const updatedSession: InterviewSession = {
        ...activeSession,
        config: {
          ...activeSession.config,
          mode: 'text_only'
        }
      };
      storage.saveSession(updatedSession, user?.id);
      setActiveSession(updatedSession);
    }
  };

  const toggleCamera = async () => {
    if (videoStream) {
      const videoTrack = videoStream.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.enabled = !videoTrack.enabled;
        setIsCameraOn(videoTrack.enabled);
      }
    } else {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        setVideoStream(stream);
        setIsCameraOn(true);
      } catch (err) {
        const parsed = parseMicrophoneError(err);
        setMediaError(parsed);
        console.warn('Could not access webcam:', err);
      }
    }
  };

  const toggleMic = () => {
    if (videoStream) {
      const audioTrack = videoStream.getAudioTracks()[0];
      if (audioTrack) {
        audioTrack.enabled = !audioTrack.enabled;
        setIsMicOn(audioTrack.enabled);
      }
    }
  };

  const startNewSession = async (config: InterviewConfig): Promise<boolean> => {
    // Enforce interview eligibility (B.Tech & recognised degree students only)
    const eligibility = checkInterviewEligibility(config.isAcademic ? config : (user || config));
    if (!eligibility.isEligible) {
      const err: any = new Error(eligibility.reason);
      err.code = 'INELIGIBLE_STUDENT_CATEGORY';
      throw err;
    }

    setIsGeneratingQuestions(false);
    setMediaError(null);
    try {
      // Collect previously asked questions to enforce non-repetition across sessions
      const pastSessions = storage.getSessions(user?.id);
      const previousQuestions: string[] = [];
      pastSessions.forEach(s => {
        if (s.questions) {
          s.questions.forEach(q => {
            if (q.questionText && !previousQuestions.includes(q.questionText)) {
              previousQuestions.push(q.questionText);
            }
          });
        }
      });

      // 1. INSTANT START: Generate tailored initial questions in 0ms so the interview room opens immediately
      const initialQuestions = api.getInstantInitialQuestions(config, previousQuestions);

      const blueprint = api.getInterviewBlueprint(config);
      const sessionMemory: InterviewSessionMemory = {
        blueprint,
        previousQuestions: [],
        topicsExplored: [blueprint.competencies[0]?.name || 'Introduction'],
        demonstratedCompetencies: [],
        knowledgeGaps: [],
        decisionsHistory: [],
        currentDifficulty: config.difficulty || 'intermediate',
        currentCompetency: blueprint.competencies[0]?.name || 'Introduction'
      };

      const sessionId = `sess-${Date.now()}`;
      const session: InterviewSession = {
        id: sessionId,
        userId: user?.id || 'usr-guest',
        title: `${config.companyName} ${config.role} Mock Interview`,
        config,
        status: 'in_progress',
        questions: initialQuestions,
        currentQuestionIndex: 0,
        blueprint,
        sessionMemory,
        startedAt: new Date().toISOString(),
        elapsedSeconds: 0
      };

      storage.saveSession(session);
      questionSecondsMapRef.current = {};
      recordedChunksRef.current = [];
      localFrameSamplesRef.current = [];
      setRecordedBlobs([]);
      if (recordedVideoUrl) {
        try { URL.revokeObjectURL(recordedVideoUrl); } catch {}
      }
      setRecordedVideoUrl(null);
      setIsRecordingConsented(Boolean(config.videoUploadConsent));
      setIsVideoRecording(false);
      setRecordingError(null);
      setVideoProcessingStatus(null);
      setActiveSession(session);
      setLatestAdaptiveDecision(null);
      setCurrentQuestionIndex(0);
      setElapsedSeconds(0);
      setQuestionElapsedSeconds(0);
      setIsQuestionTimerStopped(false);
      setIsPaused(false);

      // Track interview started
      analyticsService.trackInterviewStarted({
        category: config.interviewType,
        difficulty: config.difficulty,
        questionCount: session.questions.length
      });

      // Initialize media hardware concurrently in the background without blocking the room entry
      if (config.mode === 'text_only') {
        releaseMedia();
      } else {
        (async () => {
          try {
            if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
              const isVoiceOnly = config.mode === 'voice_only';
              const stream = await navigator.mediaDevices.getUserMedia(
                isVoiceOnly
                  ? {
                      audio: {
                        echoCancellation: true,
                        noiseSuppression: true,
                        autoGainControl: true
                      },
                      video: false
                    }
                  : {
                      video: { width: { ideal: 1280 }, height: { ideal: 720 } },
                      audio: {
                        echoCancellation: true,
                        noiseSuppression: true,
                        autoGainControl: true
                      }
                    }
              );

              // Detect interrupted camera/mic devices mid-session cleanly
              stream.getTracks().forEach(track => {
                track.onended = () => {
                  setRecordingError(
                    track.kind === 'video'
                      ? 'Webcam stream was interrupted. Re-enable camera or continue in voice/text mode.'
                      : 'Microphone stream was interrupted. Check your device connection.'
                  );
                  if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
                    try {
                      mediaRecorderRef.current.pause();
                    } catch {
                      // Ignore pause error
                    }
                  }
                };
              });

              setVideoStream(stream);
              setIsCameraOn(!isVoiceOnly);
              setIsMicOn(true);
              setMediaError(null);
            }
          } catch (mediaErr: any) {
            const parsed = parseMicrophoneError(mediaErr);
            setMediaError(parsed);
            console.warn('Camera/mic access encountered an issue:', parsed.title, mediaErr);
          }
        })();
      }

      // 2. BACKGROUND ENRICHMENT: Asynchronously call serverless API to consume quota atomically
      // and enrich upcoming questions with Gemini generation without blocking room entry
      api.generateQuestions(config, previousQuestions)
        .then((aiQuestions) => {
          if (aiQuestions && aiQuestions.length > 0) {
            setActiveSession(prev => {
              if (!prev || prev.id !== sessionId || prev.status !== 'in_progress') return prev;

              // Safely merge: keep questions that have already been answered or are currently active,
              // replace/enrich upcoming unasked questions
              const currentIdx = prev.currentQuestionIndex || 0;
              const merged = [...prev.questions];

              aiQuestions.forEach((aiQ, idx) => {
                if (idx > currentIdx) {
                  if (idx < merged.length) {
                    if (!merged[idx].candidateAnswer) {
                      merged[idx] = {
                        ...aiQ,
                        orderIndex: idx,
                        id: merged[idx].id
                      };
                    }
                  } else {
                    merged.push({ ...aiQ, orderIndex: idx });
                  }
                }
              });

              const updatedSession = { ...prev, questions: merged };
              storage.saveSession(updatedSession, user?.id);
              return updatedSession;
            });
          }
        })
        .catch((err) => {
          console.warn('[Background Question Enrichment] Non-blocking notice:', err.message || err);
        });

      return true;
    } catch (err: any) {
      console.error('Error starting session:', err);
      if (err?.code === 'QUOTA_EXCEEDED' || err?.status === 402 || String(err?.message || '').includes('QUOTA')) {
        analyticsService.trackQuotaHit({ context: 'start_session_api' });
      }
      return false;
    }
  };

  const submitAnswer = async (
    answerText: string,
    answerSource?: 'spoken' | 'typed',
    explicitTimeTakenSeconds?: number
  ): Promise<{ success: boolean; error?: string; evaluation?: any; adaptiveDecision?: AdaptiveDecisionInfo }> => {
    if (!activeSession) {
      return { success: false, error: 'No active interview session found.' };
    }
    const currentQ = activeSession.questions[currentQuestionIndex];
    if (!currentQ) {
      return { success: false, error: 'Current question is unavailable.' };
    }

    const trimmedAnswer = (answerText || '').trim();
    if (!trimmedAnswer) {
      return { success: false, error: 'Please provide an answer before submitting.' };
    }

    // Freeze question timer immediately upon submission
    setIsQuestionTimerStopped(true);
    const recordedTimeSeconds =
      typeof explicitTimeTakenSeconds === 'number' && Number.isFinite(explicitTimeTakenSeconds)
        ? Math.max(0, Math.round(explicitTimeTakenSeconds))
        : (typeof currentQ.timeTakenSeconds === 'number'
            ? currentQ.timeTakenSeconds
            : (questionSecondsMapRef.current[currentQ.id] ?? questionElapsedSeconds ?? 0));

    const resolvedSource = answerSource || (activeSession.config.mode === 'text_only' ? 'typed' : undefined);

    // 1. Immediately record candidate's answer and time taken into session
    const updatedQuestions = [...activeSession.questions];
    updatedQuestions[currentQuestionIndex] = {
      ...currentQ,
      candidateAnswer: trimmedAnswer,
      answerSource: resolvedSource,
      timeTakenSeconds: recordedTimeSeconds
    };

    let updatedSession: InterviewSession = {
      ...activeSession,
      questions: updatedQuestions,
      elapsedSeconds
    };

    let adaptiveDecision: AdaptiveDecisionInfo | undefined;

    // 2. Dynamic Adaptive Question Progression:
    // If not the last question, generate the next question adaptively based on this response
    if (currentQuestionIndex < activeSession.questions.length - 1) {
      try {
        const mem: InterviewSessionMemory = activeSession.sessionMemory || {
          blueprint: activeSession.blueprint || api.getInterviewBlueprint(activeSession.config),
          previousQuestions: activeSession.questions.map(q => q.questionText),
          topicsExplored: [activeSession.config.role || 'Introduction'],
          demonstratedCompetencies: [],
          knowledgeGaps: [],
          decisionsHistory: [],
          currentDifficulty: activeSession.config.difficulty || 'intermediate'
        };

        const adaptiveResult = await api.getNextAdaptiveQuestion(
          activeSession.config,
          currentQ,
          trimmedAnswer,
          mem
        );

        if (adaptiveResult && adaptiveResult.nextQuestion) {
          adaptiveDecision = adaptiveResult.nextQuestion.adaptiveDecision || {
            decision: adaptiveResult.decision,
            reason: adaptiveResult.decisionReason
          };

          const nextQuestionObj: InterviewQuestion = {
            ...adaptiveResult.nextQuestion,
            orderIndex: currentQuestionIndex + 1
          };

          updatedQuestions[currentQuestionIndex + 1] = nextQuestionObj;
          updatedQuestions[currentQuestionIndex] = {
            ...updatedQuestions[currentQuestionIndex],
            adaptiveDecision
          };

          updatedSession = {
            ...updatedSession,
            questions: updatedQuestions,
            sessionMemory: adaptiveResult.updatedMemory
          };

          setLatestAdaptiveDecision(adaptiveDecision);
        }
      } catch (adaptErr) {
        console.warn('[Adaptive Engine] Context update notice:', adaptErr);
      }
    }

    storage.saveSession(updatedSession, user?.id);
    setActiveSession(updatedSession);

    // 3. Perform background evaluation asynchronously so rich rubric metrics are saved for final report synthesis
    const targetQuestionId = currentQ.id; // Capture stable question ID
    api.evaluateAnswer(currentQ, trimmedAnswer, activeSession.config)
      .then((evaluation) => {
        if (evaluation) {
          let updatedWithEval: InterviewSession | null = null;
          setActiveSession(prev => {
            if (!prev) return prev;
            const targetIdx = prev.questions.findIndex(q => q.id === targetQuestionId);
            if (targetIdx === -1) return prev; // Missing question safety

            const fresh = [...prev.questions];
            fresh[targetIdx] = {
              ...fresh[targetIdx],
              candidateAnswer: fresh[targetIdx].candidateAnswer || trimmedAnswer,
              answerSource: fresh[targetIdx].answerSource || resolvedSource,
              timeTakenSeconds: fresh[targetIdx].timeTakenSeconds ?? recordedTimeSeconds,
              evaluation
            };
            updatedWithEval = { ...prev, questions: fresh };
            return updatedWithEval;
          });

          // Controlled external persistence outside React state updater (FIX 5)
          if (updatedWithEval) {
            storage.saveSession(updatedWithEval, user?.id);
          }
        }
      })
      .catch((err) => {
        console.warn('[Background Eval] Non-blocking evaluation note:', err.message || err);
      });

    return { success: true, adaptiveDecision };
  };

  const requestFollowUp = async () => {
    if (!activeSession) return;
    const currentQ = activeSession.questions[currentQuestionIndex];
    if (!currentQ || !currentQ.candidateAnswer) return;

    setIsEvaluating(true);
    try {
      const sessionQuestions = activeSession.questions.map(q => q.questionText);
      const conversationHistory = activeSession.questions
        .filter(q => q.candidateAnswer && q.candidateAnswer.trim().length > 0)
        .map(q => ({
          questionText: q.questionText,
          candidateAnswer: q.candidateAnswer!,
          category: q.category,
          score: q.evaluation?.score ?? undefined
        }));

      const followUp = await api.generateFollowUp(
        currentQ, 
        currentQ.candidateAnswer, 
        activeSession.config,
        sessionQuestions,
        (currentQ.evaluation?.score != null ? currentQ.evaluation.score : undefined),
        conversationHistory
      );
      if (followUp) {
        const updatedQuestions = [...activeSession.questions];
        // Insert follow up right after current question
        updatedQuestions.splice(currentQuestionIndex + 1, 0, followUp);
        
        // Re-index questions
        updatedQuestions.forEach((q, idx) => {
          q.orderIndex = idx;
        });

        const updatedSession = {
          ...activeSession,
          questions: updatedQuestions
        };
        storage.saveSession(updatedSession);
        setActiveSession(updatedSession);
        setCurrentQuestionIndex(prev => prev + 1);
      }
    } catch (e) {
      console.error('Error requesting follow-up:', e);
    } finally {
      setIsEvaluating(false);
    }
  };

  const replaceUpcomingQuestion = (targetIndex: number, newQuestion: InterviewQuestion) => {
    if (!activeSession) return;
    if (targetIndex < 0 || targetIndex >= activeSession.questions.length) return;
    const updatedQuestions = [...activeSession.questions];
    updatedQuestions[targetIndex] = {
      ...newQuestion,
      orderIndex: targetIndex
    };
    const updatedSession = {
      ...activeSession,
      questions: updatedQuestions
    };
    storage.saveSession(updatedSession, user?.id);
    setActiveSession(updatedSession);
  };

  const nextQuestion = () => {
    if (!activeSession) return;
    if (currentQuestionIndex < activeSession.questions.length - 1) {
      const nextIdx = currentQuestionIndex + 1;
      setCurrentQuestionIndex(nextIdx);
      setCurrentTranscript('');
      const updated = { ...activeSession, currentQuestionIndex: nextIdx };
      storage.saveSession(updated, user?.id);
      setActiveSession(updated);
    }
  };

  const previousQuestion = () => {
    if (!activeSession) return;
    if (currentQuestionIndex > 0) {
      const prevIdx = currentQuestionIndex - 1;
      setCurrentQuestionIndex(prevIdx);
      setCurrentTranscript('');
      const updated = { ...activeSession, currentQuestionIndex: prevIdx };
      storage.saveSession(updated, user?.id);
      setActiveSession(updated);
    }
  };

  const togglePause = () => {
    setIsPaused(prev => {
      const nextPaused = !prev;
      const recorder = mediaRecorderRef.current;
      if (recorder) {
        try {
          if (nextPaused && recorder.state === 'recording') {
            recorder.pause();
          } else if (!nextPaused && recorder.state === 'paused' && isRecordingConsented) {
            recorder.resume();
          }
        } catch {
          // Ignore browser recorder pause/resume quirk
        }
      }
      return nextPaused;
    });
  };

  const endInterview = async (
    pendingAnswer?: string,
    activeQuestionIdParam?: string,
    answerSource?: 'spoken' | 'typed',
    explicitTimeTakenSeconds?: number
  ): Promise<FeedbackReport | null> => {
    let session = activeSession ? (storage.getSessionById(activeSession.id, user?.id) || activeSession) : null;
    if (!session) return null;
    
    setIsQuestionTimerStopped(true);
    // Stop active recording cleanly before releasing camera/mic tracks
    const finalVideoBlob = session.config.mode === 'video' ? await stopAndCollectRecordedBlob() : null;
    // Stop and release all microphone and camera media tracks
    releaseMedia();

    const questionsToEvaluate = [...session.questions];

    // 1. Commit pending answer & timeTakenSeconds to the target active question using its stable ID
    if (pendingAnswer && pendingAnswer.trim()) {
      const targetId = activeQuestionIdParam || session.questions[currentQuestionIndex]?.id;
      const targetIdx = targetId
        ? questionsToEvaluate.findIndex(q => q.id === targetId)
        : currentQuestionIndex;

      if (targetIdx !== -1 && questionsToEvaluate[targetIdx] && !questionsToEvaluate[targetIdx].candidateAnswer) {
        const fallbackTime =
          typeof explicitTimeTakenSeconds === 'number' && Number.isFinite(explicitTimeTakenSeconds)
            ? Math.max(0, Math.round(explicitTimeTakenSeconds))
            : (targetId ? (questionSecondsMapRef.current[targetId] ?? questionElapsedSeconds ?? 0) : questionElapsedSeconds ?? 0);

        questionsToEvaluate[targetIdx] = {
          ...questionsToEvaluate[targetIdx],
          candidateAnswer: pendingAnswer.trim(),
          answerSource: answerSource || (session.config.mode === 'text_only' ? 'typed' : undefined),
          timeTakenSeconds: questionsToEvaluate[targetIdx].timeTakenSeconds ?? fallbackTime
        };
      }
    }

    // 2. Fallback draft recovery & ensure recorded times from questionSecondsMapRef are preserved
    questionsToEvaluate.forEach((q, idx) => {
      const cachedTime = questionSecondsMapRef.current[q.id];
      if (!q.candidateAnswer || !isSubstantiveAnswer(q.candidateAnswer)) {
        try {
          const draftKey = `interviewbro_draft_${session!.id}_${q.id}`;
          const draftStr = localStorage.getItem(draftKey);
          if (draftStr) {
            const parsed = JSON.parse(draftStr);
            if (parsed?.text && isSubstantiveAnswer(parsed.text)) {
              questionsToEvaluate[idx] = {
                ...q,
                candidateAnswer: parsed.text.trim(),
                answerSource: parsed.answerSource || (session!.config.mode === 'text_only' ? 'typed' : undefined),
                timeTakenSeconds: q.timeTakenSeconds ?? parsed.timeTakenSeconds ?? cachedTime
              };
            }
          }
        } catch {}
      } else if (typeof q.timeTakenSeconds !== 'number' && typeof cachedTime === 'number') {
        questionsToEvaluate[idx] = {
          ...q,
          timeTakenSeconds: cachedTime
        };
      }
    });

    session = {
      ...session,
      questions: questionsToEvaluate
    };
    storage.saveSession(session, user?.id);
    setActiveSession(session);

    setIsEvaluating(true);
    try {
      const report = await api.generateFinalReport(
        session.questions,
        session.config,
        user?.full_name || 'Candidate'
      );
      report.sessionId = session.id;
      const mergedQuestionsEvaluated = (report.questionsEvaluated && report.questionsEvaluated.length > 0
        ? report.questionsEvaluated
        : session.questions
      ).map((rq, idx) => {
        const match = session!.questions.find(sq => sq.id === rq.id) || session!.questions[idx];
        return {
          ...match,
          ...rq,
          timeTakenSeconds: rq.timeTakenSeconds ?? match?.timeTakenSeconds
        };
      });
      report.questionsEvaluated = mergedQuestionsEvaluated;
      report.timingSummary = buildSessionTimingSummary(
        mergedQuestionsEvaluated,
        session.config.timerMode || 'relaxed'
      );

      // Post-interview Video Presence Evaluation (strictly after interview; zero impact on voice/answer scores)
      if (session.config.mode === 'video') {
        setVideoProcessingStatus('Evaluating observable video framing & verifying temporary cleanup...');
        try {
          report.videoPresence = await processPostInterviewVideo({
            sessionId: session.id,
            recordedBlob: finalVideoBlob,
            durationSeconds: elapsedSeconds,
            consentGranted: isRecordingConsented,
            localSamples: localFrameSamplesRef.current,
            questionsSummary: mergedQuestionsEvaluated,
            role: session.config.role
          });
        } catch (videoErr) {
          console.warn('Video post-processing notice:', videoErr);
        } finally {
          setVideoProcessingStatus(null);
          recordedChunksRef.current = [];
          setRecordedBlobs([]);
        }
      }

      const completedSession: InterviewSession = {
        ...session,
        questions: mergedQuestionsEvaluated,
        status: 'completed',
        completedAt: new Date().toISOString(),
        elapsedSeconds,
        feedbackReport: report
      };

      // Await persistence BEFORE resolving/navigating so Dashboard & Supabase never see stale in_progress rows
      await Promise.all([
        storage.saveSession(completedSession, user?.id),
        storage.saveReport(report, user?.id)
      ]);
      setActiveSession(completedSession);
      setActiveReport(report);

      // Track interview completion
      analyticsService.trackInterviewCompleted({
        category: session.config.interviewType,
        questionCount: session.questions.length,
        durationSeconds: elapsedSeconds,
        source: report.source || 'ai'
      });

      // Trigger celebratory confetti only if candidate actually answered questions and scored > 0
      if (report && typeof report.overallScore === 'number' && report.overallScore > 0) {
        try {
          confetti({
            particleCount: 100,
            spread: 70,
            origin: { y: 0.6 }
          });
        } catch (e) {
          // Safe check
        }
      }

      return report;
    } catch (e) {
      console.error('Error ending interview and generating report:', e);
      return null;
    } finally {
      setIsEvaluating(false);
    }
  };

  const loadReport = (reportId: string) => {
    const reports = storage.getReports(user?.id);
    const foundFromReports = reports.find(r => r.id === reportId || r.sessionId === reportId);
    if (foundFromReports) {
      setActiveReport(foundFromReports);
      return;
    }
    const sessions = storage.getSessions(user?.id);
    const foundFromSession = sessions.find(s => s.id === reportId || s.feedbackReport?.id === reportId)?.feedbackReport;
    if (foundFromSession) {
      setActiveReport(foundFromSession);
    }
  };

  const currentQuestion = activeSession?.questions[currentQuestionIndex] || null;
  const totalQuestions = activeSession?.questions.length || 0;

  return (
    <InterviewContext.Provider
      value={{
        activeSession,
        currentQuestion,
        currentQuestionIndex,
        totalQuestions,
        elapsedSeconds,
        questionElapsedSeconds,
        isEvaluating,
        isGeneratingQuestions,
        isPaused,
        isSpeechActive,
        currentTranscript,
        isRecordingConsented,
        videoStream,
        mediaError,
        isCameraOn,
        isMicOn,
        recordedBlobs,
        recordedVideoUrl,
        isVideoRecording,
        recordingError,
        videoProcessingStatus,
        activeReport,
        latestAdaptiveDecision,
        startNewSession,
        submitAnswer,
        stopQuestionTimer,
        requestFollowUp,
        replaceUpcomingQuestion,
        nextQuestion,
        previousQuestion,
        togglePause,
        endInterview,
        setConsentToRecord,
        startVideoRecorder,
        captureLocalVideoSample,
        switchToVoiceOnlyMode,
        toggleCamera,
        toggleMic,
        setTranscript: setCurrentTranscript,
        setIsSpeechActive,
        loadReport,
        releaseMedia,
        switchToTextMode,
        clearMediaError
      }}
    >
      {children}
    </InterviewContext.Provider>
  );
};

export const useInterview = () => {
  const context = useContext(InterviewContext);
  if (!context) {
    throw new Error('useInterview must be used within an InterviewProvider');
  }
  return context;
};
