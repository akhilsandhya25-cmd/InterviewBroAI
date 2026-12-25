// =========================================================================
// Web Speech API Service (STT & TTS) for Voice-First Interview Engine
// Optimized for Mobile Chrome on Budget Android (4G/Wi-Fi)
// =========================================================================
import { storage } from './storage';

/**
 * Merge two transcript chunks, removing any duplicate overlapping words/phrases.
 * Solves the infamous Android Chrome Web Speech API duplicate-result / repeat bug.
 */
export function mergeTranscriptChunks(persisted: string, incoming: string): string {
  const p = (persisted || '').trim();
  const n = (incoming || '').trim();
  if (!p) return n;
  if (!n) return p;

  // Exact substring check: if persisted already ends with incoming, no-op
  if (p.toLowerCase().endsWith(n.toLowerCase())) {
    return p;
  }

  // If incoming contains persisted at the start, use incoming
  if (n.toLowerCase().startsWith(p.toLowerCase())) {
    return n;
  }

  const pWords = p.split(/\s+/);
  const nWords = n.split(/\s+/);

  // Look for overlapping suffix of p and prefix of n (up to 10 words)
  const maxOverlap = Math.min(10, pWords.length, nWords.length);
  let overlapCount = 0;

  for (let len = maxOverlap; len >= 1; len--) {
    const pSlice = pWords.slice(pWords.length - len).map(w => w.toLowerCase().replace(/[^\w]/g, ''));
    const nSlice = nWords.slice(0, len).map(w => w.toLowerCase().replace(/[^\w]/g, ''));
    if (pSlice.join(' ') === nSlice.join(' ')) {
      overlapCount = len;
      break;
    }
  }

  if (overlapCount > 0) {
    const nonOverlapping = nWords.slice(overlapCount);
    if (nonOverlapping.length === 0) {
      return p;
    }
    return `${p} ${nonOverlapping.join(' ')}`.trim();
  }

  return `${p} ${n}`.trim();
}

export interface SpeechRecognitionService {
  isSupported: boolean;
  start: (
    onTranscript: (fullTranscript: string, interimChunk: string, isFinal: boolean) => void,
    onError: (errorType: string, message: string) => void,
    onStatusChange?: (status: 'listening' | 'processing' | 'stopped') => void
  ) => void;
  startListening: (
    onTranscript: (fullTranscript: string, interimChunk: string, isFinal: boolean) => void,
    onError: (errorType: string, message: string) => void,
    onStatusChange?: (status: 'listening' | 'processing' | 'stopped') => void
  ) => void;
  stop: () => void;
  abort: () => void;
  isListening: () => boolean;
  getLatestTranscript?: () => string;
  reset?: () => void;
}

export const createSpeechRecognition = (): SpeechRecognitionService => {
  const SpeechRecognitionClass =
    (typeof window !== 'undefined' && ((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition)) ||
    null;

  if (!SpeechRecognitionClass) {
    return {
      isSupported: false,
      start: (_onTranscript, onError, onStatusChange) => {
        if (onError) {
          onError(
            'not-supported',
            'Speech recognition is not supported in this browser. Please use Chrome or type your answer using Text Mode.'
          );
        }
        if (onStatusChange) {
          onStatusChange('stopped');
        }
      },
      startListening: (_onTranscript, onError, onStatusChange) => {
        if (onError) {
          onError(
            'not-supported',
            'Speech recognition is not supported in this browser. Please use Chrome or type your answer using Text Mode.'
          );
        }
        if (onStatusChange) {
          onStatusChange('stopped');
        }
      },
      stop: () => {},
      abort: () => {},
      isListening: () => false,
      getLatestTranscript: () => '',
      reset: () => {}
    };
  }

  let activeRecognitionInstance: any = null;
  let shouldBeListening = false;
  let restartTimeoutId: any = null;
  let consecutiveRestarts = 0;

  // Transcript aggregation buffers
  let persistedFinalTranscript = '';
  let currentSessionFinalTranscript = '';
  let currentInterimTranscript = '';

  let activeOnTranscript: ((full: string, interim: string, isFinal: boolean) => void) | null = null;
  let activeOnError: ((errorType: string, message: string) => void) | null = null;
  let activeOnStatusChange: ((status: 'listening' | 'processing' | 'stopped') => void) | null = null;

  const safelyDetachInstance = () => {
    if (restartTimeoutId) {
      clearTimeout(restartTimeoutId);
      restartTimeoutId = null;
    }
    if (activeRecognitionInstance) {
      try {
        activeRecognitionInstance.onstart = null;
        activeRecognitionInstance.onresult = null;
        activeRecognitionInstance.onerror = null;
        activeRecognitionInstance.onend = null;
        activeRecognitionInstance.abort();
      } catch (e) {
        console.warn('[SpeechRecognition] Instance cleanup notice:', e);
      }
      activeRecognitionInstance = null;
    }
  };

  const setupRecognitionInstance = () => {
    const rec = new SpeechRecognitionClass();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = 'en-US';
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      console.log('[SpeechRecognition] onstart: microphone listener active and capturing audio');
      consecutiveRestarts = 0;
      if (activeOnStatusChange) {
        activeOnStatusChange('listening');
      }
    };

    rec.onresult = (event: any) => {
      let interim = '';
      let sessionFinal = '';

      for (let i = 0; i < event.results.length; ++i) {
        const result = event.results[i];
        if (!result || !result[0]) continue;
        const text = (result[0].transcript || '').trim();
        if (!text) continue;

        if (result.isFinal) {
          sessionFinal = sessionFinal ? `${sessionFinal} ${text}` : text;
        } else {
          interim = interim ? `${interim} ${text}` : text;
        }
      }

      currentSessionFinalTranscript = sessionFinal;
      currentInterimTranscript = interim;

      // Merge persisted text and current session final using overlap deduplication
      const combinedFinal = mergeTranscriptChunks(persistedFinalTranscript, currentSessionFinalTranscript);

      // Full transcript displays finalized text + trailing live interim chunk
      let fullTranscript = combinedFinal;
      if (currentInterimTranscript) {
        fullTranscript = mergeTranscriptChunks(combinedFinal, currentInterimTranscript);
      }

      const isFinalResult = Boolean(currentSessionFinalTranscript && !currentInterimTranscript);

      console.log('[SpeechRecognition] onresult:', {
        fullTranscript,
        interim: currentInterimTranscript,
        isFinal: isFinalResult
      });

      if (activeOnTranscript) {
        activeOnTranscript(fullTranscript, currentInterimTranscript, isFinalResult);
      }
    };

    rec.onerror = (event: any) => {
      const err = event.error || 'unknown';
      console.log('[SpeechRecognition] onerror event:', err, event.message || '');

      // 'no-speech' and 'aborted' are normal lifecycle occurrences in mobile Chrome
      // Mobile Chrome fires no-speech after ~8s of silence; onend will automatically handle restarting
      if (err === 'no-speech' || err === 'aborted') {
        console.log(`[SpeechRecognition] Non-fatal pause event: "${err}". Continuous listening preserved.`);
        return;
      }

      // Fatal hardware / permission errors
      console.warn('[SpeechRecognition] Fatal speech error:', err);
      shouldBeListening = false;
      if (restartTimeoutId) {
        clearTimeout(restartTimeoutId);
        restartTimeoutId = null;
      }

      const isMobile = typeof navigator !== 'undefined' && /Android|webOS|iPhone|iPad|iPod/i.test(navigator.userAgent);
      let userMsg = 'Microphone speech capture encountered an error.';
      if (err === 'not-allowed') {
        userMsg = isMobile
          ? 'Microphone permission was denied. Tap the lock/tune icon in Chrome\'s address bar > Permissions > Microphone > Allow. Or switch to Text Mode to type your answer.'
          : 'Microphone permission was denied. Please allow microphone permissions in your browser address bar (lock icon) or system privacy settings, or switch to Text Mode to type your answer.';
      } else if (err === 'audio-capture') {
        userMsg = 'No microphone was detected or your microphone is in exclusive use by another app. Please switch to Text Mode or check your audio device.';
      } else if (err === 'network') {
        userMsg = 'Network error occurred while connecting to browser speech recognition. Check your 4G/Wi-Fi connection or switch to Text Mode to continue.';
      } else if (err === 'service-not-allowed') {
        userMsg = 'Speech recognition service is disabled or blocked in your browser. Switch to Text Mode to type your response.';
      }

      if (activeOnError) {
        activeOnError(err, userMsg);
      }
      if (activeOnStatusChange) {
        activeOnStatusChange('stopped');
      }
    };

    rec.onend = () => {
      console.log('[SpeechRecognition] onend event fired. shouldBeListening =', shouldBeListening);

      // Consolidate current session finals into persistedFinalTranscript with deduplication.
      // Crucial fix for mobile Chrome: DO NOT commit incomplete interim into persistedFinalTranscript on internal restarts!
      if (currentSessionFinalTranscript) {
        persistedFinalTranscript = mergeTranscriptChunks(persistedFinalTranscript, currentSessionFinalTranscript);
        currentSessionFinalTranscript = '';
      }
      currentInterimTranscript = '';

      // If candidate is still in speaking mode, restart listener automatically
      if (shouldBeListening) {
        if (activeOnStatusChange) {
          activeOnStatusChange('processing');
        }

        if (restartTimeoutId) clearTimeout(restartTimeoutId);

        // Budget Android phones on 4G need a slightly longer gap (350ms) to ensure previous audio session is released by OS HAL
        const isMobile = typeof navigator !== 'undefined' && /Android|webOS|iPhone|iPad|iPod/i.test(navigator.userAgent);
        const restartDelay = isMobile ? 350 : 200;

        restartTimeoutId = setTimeout(() => {
          if (!shouldBeListening) return;
          try {
            console.log('[SpeechRecognition] Auto-restarting continuous listener...');
            safelyDetachInstance();
            activeRecognitionInstance = setupRecognitionInstance();
            activeRecognitionInstance.start();
          } catch (e: any) {
            console.warn('[SpeechRecognition] Auto-restart notice:', e?.message || e);
            consecutiveRestarts++;
            if (shouldBeListening && consecutiveRestarts < 5) {
              const backoffDelay = restartDelay * Math.min(consecutiveRestarts, 3);
              restartTimeoutId = setTimeout(() => {
                if (!shouldBeListening) return;
                try {
                  safelyDetachInstance();
                  activeRecognitionInstance = setupRecognitionInstance();
                  activeRecognitionInstance.start();
                } catch (secondErr) {
                  console.warn('[SpeechRecognition] Second restart failed:', secondErr);
                  shouldBeListening = false;
                  if (activeOnStatusChange) activeOnStatusChange('stopped');
                }
              }, backoffDelay);
            }
          }
        }, restartDelay);
      } else {
        if (activeOnStatusChange) {
          activeOnStatusChange('stopped');
        }
      }
    };

    return rec;
  };

  const startListening = (
    onTranscript: (fullTranscript: string, interimChunk: string, isFinal: boolean) => void,
    onError: (errorType: string, message: string) => void,
    onStatusChange?: (status: 'listening' | 'processing' | 'stopped') => void
  ) => {
    console.log('[SpeechRecognition] startListening / start invoked');
    activeOnTranscript = onTranscript;
    activeOnError = onError;
    activeOnStatusChange = onStatusChange || null;
    shouldBeListening = true;
    consecutiveRestarts = 0;

    // Safely stop or cancel any existing active recognition instance before creating a new one
    safelyDetachInstance();

    try {
      activeRecognitionInstance = setupRecognitionInstance();
      activeRecognitionInstance.start();
      console.log('[SpeechRecognition] Instance created and started successfully');
    } catch (err: any) {
      console.warn('[SpeechRecognition] Immediate start threw, queuing retry:', err);
      restartTimeoutId = setTimeout(() => {
        if (!shouldBeListening) return;
        try {
          safelyDetachInstance();
          activeRecognitionInstance = setupRecognitionInstance();
          activeRecognitionInstance.start();
          console.log('[SpeechRecognition] Delayed start succeeded');
        } catch (retryErr: any) {
          shouldBeListening = false;
          console.error('[SpeechRecognition] Start retry failed:', retryErr);
          onError('init_failed', retryErr.message || 'Speech recognition failed to initialize.');
          if (onStatusChange) onStatusChange('stopped');
        }
      }, 250);
    }
  };

  const stop = () => {
    console.log('[SpeechRecognition] stop requested');
    shouldBeListening = false;
    if (restartTimeoutId) {
      clearTimeout(restartTimeoutId);
      restartTimeoutId = null;
    }

    // When explicitly stopped by candidate, consolidate session finals and any trailing interim text
    let consolidated = mergeTranscriptChunks(persistedFinalTranscript, currentSessionFinalTranscript);
    if (currentInterimTranscript) {
      consolidated = mergeTranscriptChunks(consolidated, currentInterimTranscript);
    }
    persistedFinalTranscript = consolidated.trim();
    currentSessionFinalTranscript = '';
    currentInterimTranscript = '';

    if (activeOnTranscript) {
      activeOnTranscript(persistedFinalTranscript, '', true);
    }

    safelyDetachInstance();

    if (activeOnStatusChange) {
      activeOnStatusChange('stopped');
    }
  };

  const abort = () => {
    console.log('[SpeechRecognition] abort requested');
    shouldBeListening = false;
    if (restartTimeoutId) {
      clearTimeout(restartTimeoutId);
      restartTimeoutId = null;
    }
    persistedFinalTranscript = '';
    currentSessionFinalTranscript = '';
    currentInterimTranscript = '';

    safelyDetachInstance();

    if (activeOnStatusChange) {
      activeOnStatusChange('stopped');
    }
  };

  const getLatestTranscript = (): string => {
    let consolidated = mergeTranscriptChunks(persistedFinalTranscript, currentSessionFinalTranscript);
    if (currentInterimTranscript) {
      consolidated = mergeTranscriptChunks(consolidated, currentInterimTranscript);
    }
    return consolidated.trim();
  };

  const reset = () => {
    console.log('[SpeechRecognition] reset transcript');
    persistedFinalTranscript = '';
    currentSessionFinalTranscript = '';
    currentInterimTranscript = '';
  };

  return {
    isSupported: true,
    start: startListening,
    startListening,
    stop,
    abort,
    reset,
    getLatestTranscript,
    isListening: () => shouldBeListening
  };
};

// -------------------------------------------------------------------------
// Natural Interviewer Voice (TTS)
// -------------------------------------------------------------------------

export interface InterviewerVoicePersona {
  voice_id: string;
  name: string;
  gender: 'woman' | 'man';
  accent: string;
  style: string;
  description: string;
  webPitch: number;
  webRate: number;
}

export const INTERVIEWER_VOICES: InterviewerVoicePersona[] = [
  {
    voice_id: 'cgSgspJ2msm6clMCkdW9',
    name: 'Jessica',
    gender: 'woman',
    accent: 'Warm English',
    style: 'Expressive & Natural',
    description: 'Playful, bright, warm conversational tone — default interviewer voice for all rounds.',
    webPitch: 1.03,
    webRate: 0.98
  },
  {
    voice_id: '21m00Tcm4TlvDq8ikWAM',
    name: 'Rachel',
    gender: 'woman',
    accent: 'Warm English',
    style: 'Warm & Encouraging',
    description: 'Supportive, clear conversational pacing — great for HR & behavioral rounds.',
    webPitch: 1.05,
    webRate: 0.98
  },
  {
    voice_id: 'ErXwobaYiN019PkySvjV',
    name: 'Antoni',
    gender: 'man',
    accent: 'Neutral English',
    style: 'Friendly & Structured',
    description: 'Steady, approachable technical lead — great for campus & SWE interviews.',
    webPitch: 0.92,
    webRate: 0.97
  },
  {
    voice_id: 'EXAVITQu4vr4xnSDxMaL',
    name: 'Bella',
    gender: 'woman',
    accent: 'Crisp English',
    style: 'Calm & Direct',
    description: 'Polished, focused interviewer cadence for product & placement screening.',
    webPitch: 1.0,
    webRate: 0.95
  },
  {
    voice_id: 'pNInz6obpgDQGcFmaJgB',
    name: 'Adam',
    gender: 'man',
    accent: 'Deep English',
    style: 'Executive & Grounded',
    description: 'Deep, composed senior interviewer tone for architecture & pressure rounds.',
    webPitch: 0.84,
    webRate: 0.94
  },
  {
    voice_id: 'piTKgcLEGmPE4e6mEKli',
    name: 'Nicole',
    gender: 'woman',
    accent: 'Bright English',
    style: 'Analytical & Crisp',
    description: 'Articulate academic & problem-solving tone with brisk pacing.',
    webPitch: 1.09,
    webRate: 1.01
  }
];

export interface TTSOptions {
  rate?: number;
  pitch?: number;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (err: any) => void;
}

class NaturalTTS {
  public isSupported: boolean;
  private voices: SpeechSynthesisVoice[] = [];
  private selectedVoice: SpeechSynthesisVoice | null = null;
  private isSpeakingNow = false;
  private currentAudio: HTMLAudioElement | null = null;
  private activeElevenLabsVoiceId: string = typeof localStorage !== 'undefined'
    ? localStorage.getItem('interviewbro_voice_id') || 'cgSgspJ2msm6clMCkdW9'
    : 'cgSgspJ2msm6clMCkdW9';
  private useElevenLabs = false;
  private checkedBackendStatus = false;

  constructor() {
    this.isSupported = typeof window !== 'undefined';
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      this.loadVoices();
      if (window.speechSynthesis.onvoiceschanged !== undefined) {
        window.speechSynthesis.onvoiceschanged = () => this.loadVoices();
      }
    }
    this.checkBackendVoiceStatus();
  }

  public async checkBackendVoiceStatus(): Promise<boolean> {
    if (typeof window === 'undefined') return false;
    try {
      const res = await fetch('/api/voice/status');
      if (res.ok) {
        const text = await res.text();
        const data = text ? JSON.parse(text) : {};
        this.useElevenLabs = Boolean(data.isConfigured);
        this.checkedBackendStatus = true;
        return this.useElevenLabs;
      }
    } catch {
      this.useElevenLabs = false;
    }
    this.checkedBackendStatus = true;
    return false;
  }

  private getActivePersona(): InterviewerVoicePersona {
    return (
      INTERVIEWER_VOICES.find((v) => v.voice_id === this.activeElevenLabsVoiceId) ||
      INTERVIEWER_VOICES[0]
    );
  }

  private loadVoices(): void {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      this.voices = window.speechSynthesis.getVoices();
      const persona = this.getActivePersona();
      this.selectedVoice = this.pickBestInterviewerVoice(this.voices, persona.gender);
    } catch (e) {
      console.warn('Error loading speech voices:', e);
    }
  }

  public getAvailableVoices(): SpeechSynthesisVoice[] {
    if (this.voices.length === 0 && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      this.voices = window.speechSynthesis.getVoices();
    }
    return this.voices;
  }

  public getSelectedVoiceName(): string {
    if (!this.selectedVoice) {
      this.selectedVoice = this.pickBestInterviewerVoice(this.getAvailableVoices());
    }
    return this.selectedVoice ? `${this.selectedVoice.name} (${this.selectedVoice.lang})` : 'Default System Voice';
  }

  /**
   * Lazily primes the speech synthesis engine in the background without blocking UI rendering
   */
  public warmup(): void {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      this.loadVoices();
      if (!window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
        const silentUtterance = new SpeechSynthesisUtterance(' ');
        silentUtterance.volume = 0.01;
        silentUtterance.rate = 2.0;
        window.speechSynthesis.speak(silentUtterance);
      }
    } catch {
      // Non-fatal background warm-up
    }
  }

  public setElevenLabsVoice(voiceId: string): void {
    this.activeElevenLabsVoiceId = voiceId;
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('interviewbro_voice_id', voiceId);
    }
    const persona = INTERVIEWER_VOICES.find((v) => v.voice_id === voiceId);
    if (persona) {
      const available = this.getAvailableVoices();
      if (available.length > 0) {
        this.selectedVoice = this.pickBestInterviewerVoice(available, persona.gender);
      }
    }
  }

  public getElevenLabsVoice(): string {
    return this.activeElevenLabsVoiceId;
  }

  public setUseElevenLabs(enabled: boolean): void {
    this.useElevenLabs = enabled;
  }

  public getUseElevenLabs(): boolean {
    return this.useElevenLabs;
  }

  /**
   * Selects the highest quality natural interviewer voice, matching preferred persona gender when available.
   */
  public pickBestInterviewerVoice(
    voiceList: SpeechSynthesisVoice[],
    preferredGender?: 'woman' | 'man'
  ): SpeechSynthesisVoice | null {
    if (!voiceList || voiceList.length === 0) return null;

    const englishVoices = voiceList.filter((v) => v.lang.startsWith('en'));
    const pool = englishVoices.length > 0 ? englishVoices : voiceList;

    const womanKeywords = ['jenny', 'aria', 'sonia', 'samantha', 'karen', 'serena', 'zira', 'neerja', 'heera', 'libby', 'ava', 'natasha', 'susan', 'hazel', 'female', 'woman'];
    const manKeywords = ['guy', 'andrew', 'daniel', 'david', 'brian', 'christopher', 'mark', 'prabhat', 'ravi', 'george', 'ryan', 'william', 'alex', 'male', 'man'];

    if (preferredGender) {
      const genderWords = preferredGender === 'woman' ? womanKeywords : manKeywords;
      const genderNatural = pool.find((v) => {
        const n = v.name.toLowerCase();
        return (n.includes('natural') || n.includes('neural') || n.includes('online')) &&
          genderWords.some((k) => n.includes(k));
      });
      if (genderNatural) return genderNatural;

      const genderMatch = pool.find((v) => {
        const n = v.name.toLowerCase();
        return genderWords.some((k) => n.includes(k));
      });
      if (genderMatch) return genderMatch;
    }

    // 1. Natural / Neural voices
    const naturalKeywords = ['natural', 'online', 'neural', 'google us english'];
    const naturalVoice = pool.find((v) => {
      const name = v.name.toLowerCase();
      return naturalKeywords.some((keyword) => name.includes(keyword));
    });
    if (naturalVoice) return naturalVoice;

    // 2. Renowned clear interview voices
    const preferredNames = [...womanKeywords, ...manKeywords];
    const preferredVoice = pool.find((v) => {
      const name = v.name.toLowerCase();
      return preferredNames.some((p) => name.includes(p));
    });
    if (preferredVoice) return preferredVoice;

    // 3. Any US/UK/English voice
    return (
      pool.find((v) => v.lang.toLowerCase() === 'en-us' || v.lang.toLowerCase() === 'en-gb') ||
      pool[0] ||
      null
    );
  }

  /**
   * Sanitizes text for conversational speech.
   * Strips formatting gimmicks (markdown bolding, italics, code ticks, bullets, numbered lists, emojis)
   * and expands technical acronyms for clean, natural Text-to-Speech audio.
   */
  public sanitizeTextForSpeech(text: string): string {
    if (!text) return '';
    return text
      .replace(/[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E6}-\u{1F1FF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{1FA70}-\u{1FAFF}]/gu, '') // remove emojis
      .replace(/^[\s*•\-–—\d.]+\s+/gm, '') // remove bullet points & list numbers
      .replace(/\*\*(.*?)\*\*/g, '$1') // remove bold asterisks
      .replace(/\*(.*?)\*/g, '$1') // remove italic asterisks
      .replace(/`([^`]+)`/g, '$1') // remove code backticks
      .replace(/#+\s/g, '') // remove markdown headings
      .replace(/<[^>]+>/g, '') // remove HTML tags
      .replace(/\[(.*?)\]\(.*?\)/g, '$1') // clean markdown links
      .replace(/[*_~`#]/g, '') // remove lingering markdown symbols
      .replace(/\bSTAR\b/g, 'S-T-A-R') // pronounce acronyms clearly
      .replace(/\bAPI\b/g, 'A-P-I')
      .replace(/\bOOPs?\b/gi, 'Object Oriented Programming')
      .replace(/\bSQL\b/gi, 'Sequel')
      .replace(/\bNoSQL\b/gi, 'No Sequel')
      .replace(/\bAWS\b/g, 'A-W-S')
      .replace(/\bCI\/CD\b/g, 'Continuous Integration and Continuous Delivery')
      .replace(/\bDSA\b/g, 'D-S-A')
      .replace(/\bDBMS\b/g, 'D-B-M-S')
      .replace(/\bTCS\b/g, 'T-C-S')
      .replace(/\bLLD\b/g, 'Low Level Design')
      .replace(/\bHLD\b/g, 'High Level Design')
      .replace(/\bJWT\b/g, 'J-W-T')
      .replace(/\bPR\b/g, 'Pull Request')
      .replace(/\bUI\b/g, 'U-I')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Speaks the interview question aloud using ElevenLabs if available,
   * with automatic fallback to Web Speech API.
   */
  public async speak(text: string, options: TTSOptions = {}): Promise<void> {
    this.stop(); // Stop any pending utterances or audio

    // Check candidate privacy preferences: if voice synthesis is silenced, exit immediately
    try {
      const prefs = storage.getPrivacyPreferences();
      if (prefs.voiceSynthesisEnabled === false || prefs.allowVoiceSimulation === false) {
        if (options.onEnd) options.onEnd();
        return;
      }
    } catch {
      // Proceed if preference lookup is unavailable
    }

    const cleaned = this.sanitizeTextForSpeech(text);
    if (!cleaned) {
      if (options.onEnd) options.onEnd();
      return;
    }

    // Try ElevenLabs backend TTS if enabled
    if (this.useElevenLabs) {
      try {
        const response = await fetch('/api/voice/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: cleaned,
            voiceId: this.activeElevenLabsVoiceId
          })
        });

        if (response.ok) {
          const contentType = response.headers.get('Content-Type') || '';
          if (contentType.includes('audio')) {
            const blob = await response.blob();
            const audioUrl = URL.createObjectURL(blob);
            const audio = new Audio(audioUrl);
            this.currentAudio = audio;
            this.isSpeakingNow = true;

            audio.onplay = () => {
              if (options.onStart) options.onStart();
            };

            audio.onended = () => {
              this.isSpeakingNow = false;
              this.currentAudio = null;
              URL.revokeObjectURL(audioUrl);
              if (options.onEnd) options.onEnd();
            };

            audio.onerror = (e) => {
              console.warn('Audio playback error, falling back to Web Speech API:', e);
              this.currentAudio = null;
              URL.revokeObjectURL(audioUrl);
              this.speakWithWebSpeech(cleaned, options);
            };

            try {
              await audio.play();
              return; // Successfully played ElevenLabs audio
            } catch (playErr) {
              console.warn('Audio autoplay blocked or failed, falling back:', playErr);
              // continue to Web Speech fallback
            }
          } else {
            // Server returned JSON fallback indication
            this.speakWithWebSpeech(cleaned, options);
            return;
          }
        }
      } catch (networkErr) {
        console.warn('ElevenLabs TTS network issue, falling back to Web Speech API:', networkErr);
      }
    }

    // Default Web Speech API Fallback
    this.speakWithWebSpeech(cleaned, options);
  }

  /**
   * Free Browser / OS Web Speech API Speech Synthesis
   */
  public speakWithWebSpeech(cleaned: string, options: TTSOptions = {}): void {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      if (options.onEnd) options.onEnd();
      return;
    }

    try {
      const persona = this.getActivePersona();
      const utterance = new SpeechSynthesisUtterance(cleaned);
      utterance.rate = options.rate !== undefined ? options.rate : persona.webRate;
      utterance.pitch = options.pitch !== undefined ? options.pitch : persona.webPitch;

      const available = this.getAvailableVoices();
      const matched = this.pickBestInterviewerVoice(available, persona.gender);
      if (matched) {
        this.selectedVoice = matched;
        utterance.voice = matched;
        utterance.lang = matched.lang;
      } else if (this.selectedVoice) {
        utterance.voice = this.selectedVoice;
        utterance.lang = this.selectedVoice.lang;
      }

      utterance.onstart = () => {
        this.isSpeakingNow = true;
        if (options.onStart) options.onStart();
      };

      utterance.onend = () => {
        this.isSpeakingNow = false;
        if (options.onEnd) options.onEnd();
      };

      utterance.onerror = (e) => {
        this.isSpeakingNow = false;
        console.warn('Speech synthesis utterance notice:', e);
        if (options.onError) options.onError(e);
        if (options.onEnd) options.onEnd();
      };

      this.isSpeakingNow = true;
      window.speechSynthesis.speak(utterance);
    } catch (e) {
      this.isSpeakingNow = false;
      console.warn('TTS speech synthesis execution exception:', e);
      if (options.onEnd) options.onEnd();
    }
  }

  public stop(): void {
    this.isSpeakingNow = false;

    // Stop HTML5 Audio if playing
    if (this.currentAudio) {
      try {
        this.currentAudio.pause();
        this.currentAudio.currentTime = 0;
        this.currentAudio = null;
      } catch (e) {
        // ignore
      }
    }

    // Stop Web Speech Synthesis
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch (e) {
        console.warn('TTS cancel notice:', e);
      }
    }
  }

  public pause(): void {
    if (this.currentAudio) {
      this.currentAudio.pause();
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.pause();
    }
  }

  public resume(): void {
    if (this.currentAudio) {
      this.currentAudio.play().catch(() => {});
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.resume();
    }
  }

  public isSpeaking(): boolean {
    const isAudioPlaying = Boolean(this.currentAudio && !this.currentAudio.paused);
    const isUtteranceSpeaking = typeof window !== 'undefined' && 'speechSynthesis' in window && window.speechSynthesis.speaking;
    return this.isSpeakingNow || isAudioPlaying || isUtteranceSpeaking;
  }
}

export const tts = new NaturalTTS();
