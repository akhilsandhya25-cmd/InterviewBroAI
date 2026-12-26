import { UserProfile, CandidateProfile, InterviewSession, FeedbackReport, ResumeAnalysis, UsageQuota, PrivacyPreferences, UserAcademyProgress, LessonProgress, QuizAttempt, PracticeAttempt, ResumeBuilderData, UserFeedback } from '../types';
import { TOTAL_ACADEMY_LESSONS } from '../data/academyCurriculum';
import { supabase, isSupabaseConfigured, checkSupabaseTablesStatus, CloudSyncStatus, CloudHealthCheckResult } from './supabase';

const CURRENT_USER_KEY = 'interviewbro_current_user';
const SESSION_TOKEN_KEY = 'interviewbro_session_token';
const LOGGED_OUT_KEY = 'interviewbro_logged_out';

const DEFAULT_QUOTA: UsageQuota = {
  freeInterviewsTotal: 9999,
  interviewsUsed: 0,
  interviewsRemaining: 9999,
  planName: 'Unlimited Practice'
};

function handleCloudStorageError(action: string, error: any): string | null {
  if (!error) return null;
  if (error.code === 'PGRST205' || (error.message && error.message.includes('schema cache'))) {
    // Database table not yet provisioned in Supabase project.
    // Local storage is safely preserving candidate state until schema.sql is executed.
    return null;
  }
  console.warn(`Supabase ${action} notice:`, error.message);
  return error.message || 'Cloud sync encountered a temporary issue.';
}

const syncInFlightMap = new Map<string, Promise<{ ok: boolean; error?: string }>>();
const syncStateMap = new Map<string, { isSyncing: boolean; error: string | null }>();

function emitStorageSynced() {
  if (typeof window !== 'undefined') {
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent('interviewbro_storage_synced'));
    }, 0);
  }
}

function buildCloudReportPayload(reportToSave: FeedbackReport, uid: string) {
  return {
    id: reportToSave.id,
    user_id: uid,
    session_id: reportToSave.sessionId,
    candidate_name: reportToSave.candidateName || '',
    role: reportToSave.role || '',
    company: reportToSave.company || '',
    interview_type: reportToSave.interviewType || 'technical',
    source: reportToSave.source || 'ai',
    overall_score: typeof reportToSave.overallScore === 'number' ? Math.round(reportToSave.overallScore) : 0,
    pillars: {
      rubricPillars: reportToSave.rubricPillars || [],
      technicalAccuracyScore: reportToSave.technicalAccuracyScore ?? null,
      communicationScore: reportToSave.communicationScore ?? null,
      structureStarScore: reportToSave.structureStarScore ?? null,
      relevanceScore: reportToSave.relevanceScore ?? null,
      weaknesses: reportToSave.weaknesses || [],
      missedConcepts: reportToSave.missedConcepts || [],
      recommendedTopics: reportToSave.recommendedTopics || [],
      exampleImprovedAnswers: reportToSave.exampleImprovedAnswers || [],
      prepPlan: reportToSave.prepPlan || [],
      timingSummary: reportToSave.timingSummary || null,
      interviewCoverage: reportToSave.interviewCoverage || null,
      speechFluency: reportToSave.speechFluency || null,
      answerQualityScore: reportToSave.answerQualityScore ?? null,
      videoPresence: reportToSave.videoPresence || null
    },
    strengths: reportToSave.strengths || [],
    growth_areas: reportToSave.weaknesses || [],
    actionable_drills: reportToSave.actionableImprovements || [],
    report_summary: reportToSave.summary || '',
    question_evaluations: reportToSave.questionsEvaluated || [],
    created_at: reportToSave.createdAt || new Date().toISOString()
  };
}

function parseCloudReportRow(row: any): FeedbackReport {
  const pillarsObj = row?.pillars && typeof row.pillars === 'object' ? row.pillars : {};
  return {
    id: row.id,
    sessionId: row.session_id,
    candidateName: row.candidate_name || '',
    role: row.role || '',
    company: row.company || '',
    interviewType: row.interview_type || 'technical',
    source: row.source || (row.overall_score && row.overall_score > 0 ? 'ai' : 'fallback'),
    overallScore: (row.source === 'fallback' || row.overall_score === 0) ? (row.overall_score === 0 ? 0 : null) : row.overall_score,
    rubricPillars: Array.isArray(pillarsObj.rubricPillars) ? pillarsObj.rubricPillars : undefined,
    technicalAccuracyScore: pillarsObj.technicalAccuracyScore ?? row.technical_accuracy_score ?? null,
    communicationScore: pillarsObj.communicationScore ?? row.communication_score ?? null,
    structureStarScore: pillarsObj.structureStarScore ?? row.structure_star_score ?? null,
    relevanceScore: pillarsObj.relevanceScore ?? row.relevance_score ?? null,
    summary: row.report_summary || row.summary || '',
    strengths: row.strengths || [],
    weaknesses: pillarsObj.weaknesses || row.growth_areas || row.weaknesses || [],
    missedConcepts: pillarsObj.missedConcepts || row.missed_concepts || [],
    actionableImprovements: row.actionable_drills || row.actionable_improvements || [],
    recommendedTopics: pillarsObj.recommendedTopics || row.recommended_topics || [],
    exampleImprovedAnswers: pillarsObj.exampleImprovedAnswers || row.example_improved_answers || [],
    prepPlan: pillarsObj.prepPlan || row.prep_plan || [],
    questionsEvaluated: row.question_evaluations || row.questions_evaluated || [],
    timingSummary: pillarsObj.timingSummary || undefined,
    interviewCoverage: pillarsObj.interviewCoverage || undefined,
    speechFluency: pillarsObj.speechFluency || undefined,
    answerQualityScore: pillarsObj.answerQualityScore ?? null,
    videoPresence: pillarsObj.videoPresence || undefined,
    createdAt: row.created_at
  };
}

function mergeSessionRecords(localList: InterviewSession[], cloudList: InterviewSession[]): InterviewSession[] {
  const merged = new Map<string, InterviewSession>();
  const rankStatus = (s: InterviewSession) =>
    s.status === 'completed' || Boolean(s.feedbackReport) || Boolean(s.completedAt) ? 2 : 1;

  for (const s of cloudList) {
    if (s && s.id) merged.set(s.id, s);
  }
  for (const local of localList) {
    if (!local || !local.id) continue;
    const cloud = merged.get(local.id);
    if (!cloud) {
      merged.set(local.id, local);
      continue;
    }
    const localRank = rankStatus(local);
    const cloudRank = rankStatus(cloud);
    if (localRank > cloudRank) {
      merged.set(local.id, local);
    } else if (localRank === cloudRank) {
      const localTimedCount = (local.questions || []).filter(q => typeof q.timeTakenSeconds === 'number').length;
      const cloudTimedCount = (cloud.questions || []).filter(q => typeof q.timeTakenSeconds === 'number').length;
      const localAnswersCount = (local.questions || []).filter(q => Boolean(q.candidateAnswer)).length;
      const cloudAnswersCount = (cloud.questions || []).filter(q => Boolean(q.candidateAnswer)).length;
      if (localAnswersCount > cloudAnswersCount || localTimedCount > cloudTimedCount || (local.feedbackReport && !cloud.feedbackReport)) {
        merged.set(local.id, local);
      }
    }
  }

  return Array.from(merged.values()).sort(
    (a, b) => new Date(b.startedAt || 0).getTime() - new Date(a.startedAt || 0).getTime()
  );
}

function mergeReportRecords(localList: FeedbackReport[], cloudList: FeedbackReport[]): FeedbackReport[] {
  const merged = new Map<string, FeedbackReport>();
  const getKey = (r: FeedbackReport) => r.sessionId || r.id;

  for (const r of cloudList) {
    if (r && (r.id || r.sessionId)) merged.set(getKey(r), r);
  }
  for (const local of localList) {
    if (!local || (!local.id && !local.sessionId)) continue;
    const key = getKey(local);
    const cloud = merged.get(key);
    if (!cloud) {
      merged.set(key, local);
    } else {
      const localHasTiming = Boolean(local.timingSummary) || (local.questionsEvaluated || []).some(q => typeof q.timeTakenSeconds === 'number');
      const cloudHasTiming = Boolean(cloud.timingSummary) || (cloud.questionsEvaluated || []).some(q => typeof q.timeTakenSeconds === 'number');
      if ((localHasTiming && !cloudHasTiming) || (!cloud.candidateName && local.candidateName)) {
        merged.set(key, local);
      }
    }
  }

  return Array.from(merged.values()).sort(
    (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
  );
}


function isMpcOrEntranceDefault(val?: string | null): boolean {
  if (!val) return false;
  return /mpc\s*student|entrance\s*examination|jee\s*\/\s*neet|cuet\s*\/\s*clat/i.test(val);
}

export const storage = {
  // Session Token
  getToken(): string | null {
    try {
      return localStorage.getItem(SESSION_TOKEN_KEY);
    } catch {
      return null;
    }
  },

  setToken(token: string | null): void {
    try {
      if (token) {
        localStorage.setItem(SESSION_TOKEN_KEY, token);
      } else {
        localStorage.removeItem(SESSION_TOKEN_KEY);
      }
    } catch (e) {
      console.error('Failed to set token', e);
    }
  },

  // Active User Profile
  getUser(): UserProfile | null {
    try {
      const loggedOut = localStorage.getItem(LOGGED_OUT_KEY);
      if (loggedOut === 'true') return null;

      const data = localStorage.getItem(CURRENT_USER_KEY);
      if (!data) return null;

      const parsed: UserProfile = JSON.parse(data);
      let changed = false;
      if (isMpcOrEntranceDefault(parsed.role_target) || isMpcOrEntranceDefault((parsed as any).target_role)) {
        parsed.role_target = 'Software Engineer';
        (parsed as any).target_role = 'Software Engineer';
        changed = true;
      }
      if (isMpcOrEntranceDefault(parsed.degree_stream) || isMpcOrEntranceDefault((parsed as any).degreeStream) || (parsed.degree_stream && /^mpc(\s*student)?$/i.test(parsed.degree_stream.trim()))) {
        parsed.degree_stream = 'B.Tech Computer Science';
        (parsed as any).degreeStream = 'B.Tech Computer Science';
        changed = true;
      }
      if (parsed.education_level === 'intermediate' || (parsed as any).educationLevel === 'intermediate') {
        parsed.education_level = 'undergraduate';
        (parsed as any).educationLevel = 'undergraduate';
        changed = true;
      }
      if ((parsed as any).intermediate_group || (parsed as any).intermediateGroup) {
        delete (parsed as any).intermediate_group;
        delete (parsed as any).intermediateGroup;
        changed = true;
      }
      if (changed) {
        localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(parsed));
      }
      return parsed;
    } catch {
      return null;
    }
  },

  setUser(user: UserProfile | null): void {
    try {
      if (!user) {
        localStorage.removeItem(CURRENT_USER_KEY);
        localStorage.removeItem(SESSION_TOKEN_KEY);
        localStorage.setItem(LOGGED_OUT_KEY, 'true');
        try {
          if (typeof window !== 'undefined' && window.sessionStorage) {
            window.sessionStorage.removeItem('interviewbro_active_resume_text');
          }
        } catch {
          // sessionStorage guard
        }
      } else {
        localStorage.removeItem(LOGGED_OUT_KEY);
        localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(user));
      }
    } catch (e) {
      console.error('Failed to save user', e);
    }
  },

  getActiveUserId(): string | null {
    const user = this.getUser();
    return user ? user.id : null;
  },

  // =========================================================================
  // Simple Candidate Profile Operations
  // =========================================================================
  getCandidateProfile(userId?: string | null): CandidateProfile {
    const uid = userId || this.getActiveUserId() || 'guest-user';
    const cachedUser = this.getUser();
    try {
      const stored = localStorage.getItem(`interviewbro_candidate_profile_${uid}`);
      if (stored) {
        const parsed: CandidateProfile = JSON.parse(stored);
        let changed = false;
        if (isMpcOrEntranceDefault(parsed.targetRole)) {
          parsed.targetRole = 'Software Engineer';
          changed = true;
        }
        if (isMpcOrEntranceDefault(parsed.degreeStream) || (parsed.degreeStream && /^mpc(\s*student)?$/i.test(parsed.degreeStream.trim()))) {
          parsed.degreeStream = 'B.Tech Computer Science';
          changed = true;
        }
        if (parsed.educationLevel === 'intermediate' as any) {
          parsed.educationLevel = 'UG';
          changed = true;
        }
        if (changed) {
          localStorage.setItem(`interviewbro_candidate_profile_${uid}`, JSON.stringify(parsed));
        }
        return parsed;
      }
    } catch {
      // ignore
    }

    const rawDegreeStream = cachedUser?.degree_stream || cachedUser?.degreeCourse || cachedUser?.degree_course;
    const defaultDegreeStream = (rawDegreeStream && !isMpcOrEntranceDefault(rawDegreeStream) && !/^mpc(\s*student)?$/i.test(rawDegreeStream.trim()))
      ? rawDegreeStream
      : 'B.Tech Computer Science';

    const rawEduLevel = (cachedUser?.education_level || cachedUser?.educationLevel);
    const defaultEduLevel = (rawEduLevel && rawEduLevel !== 'intermediate') ? rawEduLevel as any : 'UG';

    const rawTargetRole = cachedUser?.target_role || cachedUser?.role_target;
    const defaultTargetRole = (rawTargetRole && !isMpcOrEntranceDefault(rawTargetRole))
      ? rawTargetRole
      : 'Software Engineer';

    const defaultStatus = (cachedUser?.current_status || (cachedUser?.experience_level === 'student' ? 'Student' : 'Fresher')) as any;

    const initialProfile: CandidateProfile = {
      id: uid,
      email: cachedUser?.email || '',
      fullName: cachedUser?.full_name || 'Candidate',
      avatarUrl: cachedUser?.avatar_url,
      currentStatus: defaultStatus,
      educationLevel: defaultEduLevel,
      degreeStream: defaultDegreeStream,
      targetRole: defaultTargetRole,
      college: cachedUser?.college || '',
      graduationYear: cachedUser?.graduation_year || '',
      city: cachedUser?.city || cachedUser?.location || '',
      preferredLanguage: cachedUser?.preferred_language || cachedUser?.preferred_interview_language || 'English',
      interviewMode: (cachedUser?.interview_mode || 'voice') as any,
      skills: Array.isArray(cachedUser?.skills) ? cachedUser.skills : ['Problem Solving', 'Communication'],
      resumeFileName: (cachedUser as any)?.resume_file_name,
      resumeText: (cachedUser as any)?.resume_text,
      readinessScore: typeof cachedUser?.readiness_score === 'number' ? cachedUser.readiness_score : 70,
      readinessBreakdown: cachedUser?.readiness_breakdown || { hr: 70, technical: 70, communication: 70 },
      strengths: cachedUser?.strengths || ['Foundational domain knowledge'],
      weakAreas: cachedUser?.weak_areas || [],
      interviewsRemaining: cachedUser?.interviews_remaining ?? 5,
      totalInterviewsTaken: cachedUser?.total_interviews_taken ?? 0,
      profileCompleted: Boolean(cachedUser?.profile_completed || (cachedUser?.role_target && cachedUser.skills?.length > 0)),
      createdAt: cachedUser?.created_at || new Date().toISOString(),
      updatedAt: cachedUser?.updated_at || new Date().toISOString()
    };

    return initialProfile;
  },

  saveCandidateProfile(profile: CandidateProfile): void {
    const uid = profile.id || this.getActiveUserId();
    if (!uid) return;

    try {
      localStorage.setItem(`interviewbro_candidate_profile_${uid}`, JSON.stringify(profile));

      const currentUser = this.getUser();
      const updatedUser: UserProfile = {
        ...(currentUser || {}),
        id: uid,
        email: profile.email || currentUser?.email || '',
        full_name: profile.fullName || currentUser?.full_name || 'Candidate',
        avatar_url: profile.avatarUrl || currentUser?.avatar_url,
        current_status: profile.currentStatus,
        education_level: profile.educationLevel,
        degree_stream: profile.degreeStream,
        target_role: profile.targetRole,
        role_target: profile.targetRole,
        experience_level: profile.currentStatus === 'Student' ? 'student' : (profile.currentStatus === 'Fresher' ? 'fresher' : 'junior'),
        college: profile.college,
        graduation_year: profile.graduationYear,
        city: profile.city,
        preferred_language: profile.preferredLanguage,
        interview_mode: profile.interviewMode,
        skills: profile.skills,
        readiness_score: profile.readinessScore,
        readiness_breakdown: profile.readinessBreakdown,
        strengths: profile.strengths,
        weak_areas: profile.weakAreas,
        interviews_remaining: profile.interviewsRemaining,
        total_interviews_taken: profile.totalInterviewsTaken,
        profile_completed: profile.profileCompleted,
        created_at: profile.createdAt,
        updated_at: new Date().toISOString()
      };

      this.setUser(updatedUser);
      window.dispatchEvent(new CustomEvent('interviewbro_candidate_profile_updated', { detail: profile }));
    } catch (e) {
      console.error('Failed to save candidate profile:', e);
    }
  },

  exportAllCandidateData(userId?: string | null): Record<string, any> {
    const uid = userId || this.getActiveUserId();
    return {
      exportedAt: new Date().toISOString(),
      candidateProfile: this.getCandidateProfile(uid),
      sessions: this.getSessions(uid),
      feedbackReports: this.getReports(uid),
      resumes: this.getResumes(uid),
      quota: this.getQuota(uid)
    };
  },

  clearAllCandidateData(userId?: string | null): void {
    const uid = userId || this.getActiveUserId();
    if (!uid) return;
    try {
      localStorage.removeItem(`interviewbro_candidate_profile_${uid}`);
      localStorage.removeItem(`interviewbro_sessions_${uid}`);
      localStorage.removeItem(`interviewbro_reports_${uid}`);
      localStorage.removeItem(`interviewbro_resumes_${uid}`);
      localStorage.removeItem(`interviewbro_quota_${uid}`);
      localStorage.removeItem(`interviewbro_academy_progress_${uid}`);
    } catch (e) {
      console.warn('Storage purge error:', e);
    }
  },

  // User-Isolated Quota
  getQuota(userId?: string | null): UsageQuota {
    const uid = userId || this.getActiveUserId();
    if (!uid) return DEFAULT_QUOTA;

    try {
      const data = localStorage.getItem(`interviewbro_quota_${uid}`);
      if (data) {
        return JSON.parse(data);
      }
      const user = this.getUser();
      if (user && user.id === uid) {
        const remaining = typeof user.interviews_remaining === 'number' ? user.interviews_remaining : 5;
        const used = typeof user.total_interviews_taken === 'number' ? user.total_interviews_taken : 0;
        const q: UsageQuota = {
          freeInterviewsTotal: 9999,
          interviewsUsed: used,
          interviewsRemaining: 9999,
          planName: 'Unlimited Practice'
        };
        localStorage.setItem(`interviewbro_quota_${uid}`, JSON.stringify(q));
        return q;
      }
      return DEFAULT_QUOTA;
    } catch {
      return DEFAULT_QUOTA;
    }
  },

  setQuota(quota: UsageQuota, userId?: string | null): void {
    const uid = userId || this.getActiveUserId();
    if (!uid) return;
    try {
      localStorage.setItem(`interviewbro_quota_${uid}`, JSON.stringify(quota));
      const user = this.getUser();
      if (user && user.id === uid) {
        user.interviews_remaining = quota.interviewsRemaining;
        user.total_interviews_taken = quota.interviewsUsed;
        this.setUser(user);
      }
      window.dispatchEvent(new CustomEvent('interviewbro_storage_synced'));
    } catch (e) {
      console.error('Failed to set quota', e);
    }
  },

  decrementQuota(userId?: string | null): UsageQuota {
    const uid = userId || this.getActiveUserId();
    const quota = this.getQuota(uid);
    quota.interviewsUsed += 1;
    quota.interviewsRemaining = Math.max(0, quota.freeInterviewsTotal - quota.interviewsUsed);

    if (uid) {
      try {
        localStorage.setItem(`interviewbro_quota_${uid}`, JSON.stringify(quota));
        const user = this.getUser();
        if (user && user.id === uid) {
          user.interviews_remaining = quota.interviewsRemaining;
          user.total_interviews_taken = quota.interviewsUsed;
          this.setUser(user);

          // If Supabase is active, persist quota stats to profiles table
          if (isSupabaseConfigured && supabase) {
            supabase
              .from('profiles')
              .update({
                interviews_remaining: quota.interviewsRemaining,
                total_interviews_taken: quota.interviewsUsed,
                updated_at: new Date().toISOString()
              })
              .eq('id', uid)
              .then(({ error }: any) => {
                handleCloudStorageError('profile quota update', error);
              });
          }
        }
      } catch (e) {
        console.error('Failed to update quota', e);
      }
    }
    return quota;
  },

  // User-Isolated Interview Sessions
  getSessions(userId?: string | null): InterviewSession[] {
    const uid = userId || this.getActiveUserId();
    if (!uid) return [];

    try {
      const data = localStorage.getItem(`interviewbro_sessions_${uid}`);
      if (!data) return [];
      const parsed: InterviewSession[] = JSON.parse(data);
      const deduped = new Map<string, InterviewSession>();
      for (const s of parsed) {
        if (!s || !s.id) continue;
        if (s.userId && s.userId !== uid) continue;
        if (!deduped.has(s.id)) {
          const normalizedStatus =
            s.status === 'completed' || s.completedAt || s.feedbackReport ? 'completed' : s.status;
          deduped.set(s.id, { ...s, status: normalizedStatus });
        }
      }
      return Array.from(deduped.values());
    } catch {
      return [];
    }
  },

  getSessionById(id: string, userId?: string | null): InterviewSession | undefined {
    const sessions = this.getSessions(userId);
    return sessions.find(s => s.id === id);
  },

  async saveSession(session: InterviewSession, userId?: string | null): Promise<boolean> {
    const uid = userId || session.userId || this.getActiveUserId();
    if (!uid) return false;

    // Attach user ownership
    session.userId = uid;

    // Check candidate privacy preferences for Ephemeral Practice Mode (Zero Transcript Retention)
    const prefs = this.getPrivacyPreferences(uid);
    let sessionToSave = session;
    if (prefs.ephemeralPracticeMode) {
      sessionToSave = {
        ...session,
        questions: (session.questions || []).map(q => ({
          ...q,
          userAnswer: '[Scrubbed under Ephemeral Practice Mode]',
          transcript: '[Scrubbed under Ephemeral Practice Mode]'
        }))
      };
    }

    try {
      const sessions = this.getSessions(uid);
      const index = sessions.findIndex(s => s.id === sessionToSave.id);
      if (index >= 0) {
        sessions[index] = sessionToSave;
      } else {
        sessions.unshift(sessionToSave);
      }
      localStorage.setItem(`interviewbro_sessions_${uid}`, JSON.stringify(sessions));
      emitStorageSynced();

      // Persist to Supabase cloud if configured and return completion status
      if (isSupabaseConfigured && supabase) {
        const { error } = await supabase
          .from('interview_sessions')
          .upsert({
            id: sessionToSave.id,
            user_id: uid,
            title: sessionToSave.title,
            config: sessionToSave.config,
            status: sessionToSave.status,
            started_at: sessionToSave.startedAt,
            completed_at: sessionToSave.completedAt || null,
            elapsed_seconds: sessionToSave.elapsedSeconds || 0,
            current_question_index: sessionToSave.currentQuestionIndex || 0,
            questions: sessionToSave.questions || [],
            feedback_report: sessionToSave.feedbackReport || null,
            source: (sessionToSave as any).source || 'ai'
          });
        const errMsg = handleCloudStorageError('saveSession', error);
        if (errMsg) return false;
      }
      return true;
    } catch (e) {
      console.error('Failed to save session', e);
      return false;
    }
  },

  deleteSession(id: string, userId?: string | null): void {
    const uid = userId || this.getActiveUserId();
    if (!uid) return;

    try {
      const sessions = this.getSessions(uid).filter(s => s.id !== id);
      localStorage.setItem(`interviewbro_sessions_${uid}`, JSON.stringify(sessions));
      const reports = this.getReports(uid).filter(r => r.sessionId !== id && r.id !== id);
      localStorage.setItem(`interviewbro_reports_${uid}`, JSON.stringify(reports));
      emitStorageSynced();

      // Asynchronously delete from Supabase cloud if configured
      if (isSupabaseConfigured && supabase) {
        supabase
          .from('interview_sessions')
          .delete()
          .eq('id', id)
          .eq('user_id', uid)
          .then(({ error }: any) => {
            handleCloudStorageError('deleteSession', error);
          });
        supabase
          .from('feedback_reports')
          .delete()
          .eq('session_id', id)
          .eq('user_id', uid)
          .then(({ error }: any) => {
            handleCloudStorageError('deleteReport', error);
          });
      }
    } catch (e) {
      console.error('Failed to delete session', e);
    }
  },

  // User-Isolated Feedback Reports
  getReports(userId?: string | null): FeedbackReport[] {
    const uid = userId || this.getActiveUserId();
    if (!uid) return [];

    try {
      const data = localStorage.getItem(`interviewbro_reports_${uid}`);
      if (!data) return [];
      const parsed: FeedbackReport[] = JSON.parse(data);
      const deduped = new Map<string, FeedbackReport>();
      for (const r of parsed) {
        if (!r || (!r.id && !r.sessionId)) continue;
        const key = r.sessionId || r.id;
        if (!deduped.has(key)) {
          deduped.set(key, r);
        }
      }
      return Array.from(deduped.values());
    } catch {
      return [];
    }
  },

  async saveReport(report: FeedbackReport, userId?: string | null): Promise<boolean> {
    const uid = userId || this.getActiveUserId();
    if (!uid) return false;

    // Check candidate privacy preferences for Ephemeral Practice Mode (Zero Transcript Retention)
    const prefs = this.getPrivacyPreferences(uid);
    let reportToSave: FeedbackReport = {
      ...report,
      id: report.id || `rep-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      createdAt: report.createdAt || new Date().toISOString()
    };
    if (prefs.ephemeralPracticeMode) {
      reportToSave = {
        ...reportToSave,
        questionsEvaluated: (reportToSave.questionsEvaluated || []).map((q: any) => ({
          ...q,
          userAnswer: '[Scrubbed under Ephemeral Practice Mode]',
          transcript: '[Scrubbed under Ephemeral Practice Mode]'
        }))
      };
    }

    try {
      const reports = this.getReports(uid);
      const index = reports.findIndex(r => r.id === reportToSave.id || (r.sessionId && r.sessionId === reportToSave.sessionId));
      if (index >= 0) {
        reports[index] = reportToSave;
      } else {
        reports.unshift(reportToSave);
      }
      localStorage.setItem(`interviewbro_reports_${uid}`, JSON.stringify(reports));
      emitStorageSynced();

      // Persist to Supabase cloud if configured using exact schema.sql columns
      if (isSupabaseConfigured && supabase) {
        const { error } = await supabase
          .from('feedback_reports')
          .upsert(buildCloudReportPayload(reportToSave, uid));
        const errMsg = handleCloudStorageError('saveReport', error);
        if (errMsg) return false;
      }
      return true;
    } catch (e) {
      console.error('Failed to save report', e);
      return false;
    }
  },

  // User-Isolated Resumes
  getResumes(userId?: string | null): ResumeAnalysis[] {
    const uid = userId || this.getActiveUserId();
    if (!uid) return [];

    try {
      const data = localStorage.getItem(`interviewbro_resumes_${uid}`);
      return data ? JSON.parse(data) : [];
    } catch {
      return [];
    }
  },

  saveResume(resume: ResumeAnalysis, userId?: string | null): void {
    const uid = userId || resume.userId || this.getActiveUserId();
    if (!uid) return;

    resume.userId = uid;

    try {
      const resumes = this.getResumes(uid);
      const index = resumes.findIndex(r => r.id === resume.id);
      if (index >= 0) {
        resumes[index] = resume;
      } else {
        resumes.unshift(resume);
      }
      localStorage.setItem(`interviewbro_resumes_${uid}`, JSON.stringify(resumes));

      // Asynchronously persist to Supabase cloud if configured
      if (isSupabaseConfigured && supabase) {
        supabase
          .from('resume_analyses')
          .upsert({
            id: resume.id,
            user_id: uid,
            file_name: resume.fileName,
            file_size: resume.fileSize || 0,
            source: resume.source || 'ai',
            extracted_skills: resume.extractedSkills || [],
            missing_skills_for_role: resume.missingSkillsForRole || [],
            ats_score_estimate: resume.atsScoreEstimate || 0,
            education_found: resume.educationFound || [],
            experience_summary: resume.experienceSummary || '',
            projects_detected: resume.projectsDetected || [],
            strengths: resume.strengths || [],
            keyword_gaps: resume.keywordGaps || [],
            actionable_improvements: resume.actionableImprovements || [],
            tailored_interview_questions: resume.tailoredInterviewQuestions || [],
            created_at: resume.createdAt || new Date().toISOString()
          })
          .then(({ error }: any) => {
            handleCloudStorageError('saveResume', error);
          });
      }
    } catch (e) {
      console.error('Failed to save resume analysis', e);
    }
  },

  deleteResume(id: string, userId?: string | null): void {
    const uid = userId || this.getActiveUserId();
    if (!uid) return;

    try {
      const resumes = this.getResumes(uid).filter(r => r.id !== id);
      localStorage.setItem(`interviewbro_resumes_${uid}`, JSON.stringify(resumes));

      // Asynchronously delete from Supabase cloud if configured
      if (isSupabaseConfigured && supabase) {
        supabase
          .from('resume_analyses')
          .delete()
          .eq('id', id)
          .eq('user_id', uid)
          .then(({ error }: any) => {
            handleCloudStorageError('deleteResume', error);
          });
      }
    } catch (e) {
      console.error('Failed to delete resume', e);
    }
  },

  // User-Isolated Resume Builder Drafts
  getResumeDraft(userId?: string | null): ResumeBuilderData | null {
    const uid = userId || this.getActiveUserId();
    if (!uid) return null;
    try {
      const data = localStorage.getItem(`interviewbro_resume_draft_${uid}`);
      return data ? JSON.parse(data) : null;
    } catch {
      return null;
    }
  },

  saveResumeDraft(draft: ResumeBuilderData, userId?: string | null): void {
    const uid = userId || draft.userId || this.getActiveUserId();
    if (!uid) return;
    try {
      draft.updatedAt = new Date().toISOString();
      localStorage.setItem(`interviewbro_resume_draft_${uid}`, JSON.stringify(draft));
    } catch (e) {
      console.error('Failed to save resume draft', e);
    }
  },

  clearResumeDraft(userId?: string | null): void {
    const uid = userId || this.getActiveUserId();
    if (!uid) return;
    try {
      localStorage.removeItem(`interviewbro_resume_draft_${uid}`);
    } catch (e) {
      console.error('Failed to clear resume draft', e);
    }
  },

  /**
   * Converts a structured resume draft into clean, formatted text
   * for passing into mock interview setups and plain text exports.
   */
  formatResumeForInterview(draft: ResumeBuilderData): string {
    const parts: string[] = [];

    // Header
    parts.push(`CANDIDATE: ${draft.fullName}`);
    if (draft.location) parts.push(`LOCATION: ${draft.location}`);
    if (draft.resumeType) parts.push(`PROFILE TYPE: ${draft.resumeType}`);

    // Objective
    if (draft.summaryOrObjective && !draft.hiddenSections.includes('objective')) {
      parts.push(`\nOBJECTIVE / SUMMARY:\n${draft.summaryOrObjective}`);
    }

    // Education
    if (draft.education && draft.education.length > 0 && !draft.hiddenSections.includes('education')) {
      parts.push('\nEDUCATION:');
      draft.education.forEach(edu => {
        let eduStr = `- ${edu.degreeOrGroup} | ${edu.institution} (${edu.yearOfCompletion})`;
        if (edu.scoreOrGrade) eduStr += ` - Grade: ${edu.scoreOrGrade}`;
        parts.push(eduStr);
      });
    }

    // Subjects
    if (draft.subjects && draft.subjects.length > 0 && !draft.hiddenSections.includes('subjects')) {
      parts.push(`\nCORE SUBJECTS / COURSEWORK: ${draft.subjects.join(', ')}`);
    }

    // Projects
    if (draft.projects && draft.projects.length > 0 && !draft.hiddenSections.includes('projects')) {
      parts.push('\nACADEMIC & TECHNICAL PROJECTS:');
      draft.projects.forEach(proj => {
        let pStr = `- ${proj.title}`;
        if (proj.toolsOrTech) pStr += ` [Tools: ${proj.toolsOrTech}]`;
        pStr += `: ${proj.description}`;
        if (proj.outcomeMetric) pStr += ` (Outcome: ${proj.outcomeMetric})`;
        parts.push(pStr);
      });
    }

    // Skills
    if (draft.skills && draft.skills.length > 0 && !draft.hiddenSections.includes('skills')) {
      parts.push(`\nSKILLS & TOOLS: ${draft.skills.join(', ')}`);
    }

    // Experience / Practical Training / Apprenticeships
    if (draft.experience && draft.experience.length > 0 && !draft.hiddenSections.includes('experience')) {
      parts.push('\nPRACTICAL EXPERIENCE / TRAINING:');
      draft.experience.forEach(exp => {
        parts.push(`- ${exp.roleTitle} at ${exp.organization} (${exp.startDate} - ${exp.endDate})`);
        if (exp.keyResponsibilities && exp.keyResponsibilities.length > 0) {
          exp.keyResponsibilities.forEach(resp => parts.push(`  * ${resp}`));
        }
      });
    }

    // Certifications
    if (draft.certifications && draft.certifications.length > 0 && !draft.hiddenSections.includes('certifications')) {
      parts.push(`\nCERTIFICATIONS & TRAINING: ${draft.certifications.join(', ')}`);
    }

    // Achievements & Extracurricular
    if (draft.achievements && draft.achievements.length > 0 && !draft.hiddenSections.includes('achievements')) {
      parts.push(`\nACHIEVEMENTS & HONORS: ${draft.achievements.join(', ')}`);
    }

    if (draft.extracurricular && draft.extracurricular.length > 0 && !draft.hiddenSections.includes('extracurricular')) {
      parts.push(`\nACTIVITIES & LEADERSHIP: ${draft.extracurricular.join(', ')}`);
    }

    return parts.join('\n');
  },

  getSyncStatus(userId?: string | null): { isSyncing: boolean; error: string | null } {
    const uid = userId || this.getActiveUserId();
    if (!uid) return { isSyncing: false, error: null };
    return syncStateMap.get(uid) || { isSyncing: false, error: null };
  },

  /**
   * Bidirectional cloud synchronization:
   * Merges Supabase cloud records with local browser cache without overwriting newer local completions.
   */
  async syncWithCloud(userId?: string | null): Promise<{ ok: boolean; error?: string }> {
    const uid = userId || this.getActiveUserId();
    if (!uid || !isSupabaseConfigured || !supabase) return { ok: true };

    const existing = syncInFlightMap.get(uid);
    if (existing) return existing;

    const runSync = (async (): Promise<{ ok: boolean; error?: string }> => {
      syncStateMap.set(uid, { isSyncing: true, error: null });
      emitStorageSynced();

      let syncError: string | null = null;

      try {
        // 1. Synchronize Sessions (merge safely so local completed state is never clobbered by stale cloud rows)
        const { data: sessionRows, error: sErr } = await supabase
          .from('interview_sessions')
          .select('*')
          .eq('user_id', uid)
          .order('started_at', { ascending: false });

        const sErrMsg = handleCloudStorageError('syncSessions', sErr);
        if (sErrMsg) syncError = sErrMsg;

        const localSessions = this.getSessions(uid);
        if (!sErr) {
          const parsedCloudSessions: InterviewSession[] = (sessionRows || []).map((row: any) => ({
            id: row.id,
            userId: row.user_id,
            title: row.title,
            config: row.config,
            status: row.status === 'completed' || row.completed_at || row.feedback_report ? 'completed' : row.status,
            startedAt: row.started_at,
            completedAt: row.completed_at || undefined,
            elapsedSeconds: row.elapsed_seconds || 0,
            currentQuestionIndex: row.current_question_index || 0,
            questions: row.questions || [],
            feedbackReport: row.feedback_report || undefined
          }));
          const mergedSessions = mergeSessionRecords(localSessions, parsedCloudSessions);
          localStorage.setItem(`interviewbro_sessions_${uid}`, JSON.stringify(mergedSessions));

          // Push any newer completed local sessions back up if cloud row was missing or stale
          const cloudMap = new Map(parsedCloudSessions.map(c => [c.id, c]));
          for (const s of mergedSessions) {
            const c = cloudMap.get(s.id);
            const needsPush =
              !c ||
              (s.status === 'completed' && c.status !== 'completed') ||
              (Boolean(s.feedbackReport) && !c.feedbackReport);
            if (needsPush) {
              await supabase.from('interview_sessions').upsert({
                id: s.id,
                user_id: uid,
                title: s.title || 'Practice Interview Session',
                config: s.config || {},
                status: s.status || 'completed',
                started_at: s.startedAt || new Date().toISOString(),
                completed_at: s.completedAt || null,
                elapsed_seconds: s.elapsedSeconds || 0,
                current_question_index: s.currentQuestionIndex || 0,
                questions: s.questions || [],
                feedback_report: s.feedbackReport || null,
                source: (s as any).source || 'ai'
              });
            }
          }
        }

        // 2. Synchronize Reports (merge safely & parse schema.sql columns)
        const { data: reportRows, error: rErr } = await supabase
          .from('feedback_reports')
          .select('*')
          .eq('user_id', uid)
          .order('created_at', { ascending: false });

        const rErrMsg = handleCloudStorageError('syncReports', rErr);
        if (rErrMsg && !syncError) syncError = rErrMsg;

        const localReports = this.getReports(uid);
        if (!rErr) {
          const parsedCloudReports: FeedbackReport[] = (reportRows || []).map(parseCloudReportRow);
          const mergedReports = mergeReportRecords(localReports, parsedCloudReports);
          localStorage.setItem(`interviewbro_reports_${uid}`, JSON.stringify(mergedReports));
        }

        // 3. Synchronize Resumes
        const { data: resumeRows, error: resErr } = await supabase
          .from('resume_analyses')
          .select('*')
          .eq('user_id', uid)
          .order('created_at', { ascending: false });

        handleCloudStorageError('syncResumes', resErr);

        if (!resErr && resumeRows && resumeRows.length > 0) {
          const parsedResumes: ResumeAnalysis[] = resumeRows.map((row: any) => ({
            id: row.id,
            userId: row.user_id,
            fileName: row.file_name,
            fileSize: row.file_size,
            extractedSkills: row.extracted_skills || [],
            missingSkillsForRole: row.missing_skills_for_role || [],
            source: row.source || (row.ats_score_estimate && row.ats_score_estimate > 0 ? 'ai' : 'fallback'),
            atsScoreEstimate: (row.source === 'fallback' || row.ats_score_estimate === 0) ? null : row.ats_score_estimate,
            educationFound: row.education_found || [],
            experienceSummary: row.experience_summary || '',
            projectsDetected: row.projects_detected || [],
            strengths: row.strengths || [],
            keywordGaps: row.keyword_gaps || [],
            actionableImprovements: row.actionable_improvements || [],
            tailoredInterviewQuestions: row.tailored_interview_questions || [],
            createdAt: row.created_at
          }));
          localStorage.setItem(`interviewbro_resumes_${uid}`, JSON.stringify(parsedResumes));
        }

        // 4. One-Time Migration of legacy guest localStorage sessions to Supabase
        const migrationFlagKey = `interviewbro_cloud_migrated_${uid}`;
        const isAlreadyMigrated = localStorage.getItem(migrationFlagKey) === 'true';

        if (!sErr && !isAlreadyMigrated) {
          try {
            const localSessionsUid: InterviewSession[] = JSON.parse(localStorage.getItem(`interviewbro_sessions_${uid}`) || '[]');
            const localSessionsGuest: InterviewSession[] = JSON.parse(localStorage.getItem('interviewbro_sessions') || '[]');

            const combinedLocalSessionsMap = new Map<string, InterviewSession>();
            [...localSessionsUid, ...localSessionsGuest].forEach(s => {
              if (s && s.id) combinedLocalSessionsMap.set(s.id, s);
            });

            const cloudSessionIds = new Set((sessionRows || []).map((r: any) => r.id));
            const sessionsToMigrate = Array.from(combinedLocalSessionsMap.values())
              .filter(s => !cloudSessionIds.has(s.id));

            if (sessionsToMigrate.length > 0) {
              for (const s of sessionsToMigrate) {
                await supabase
                  .from('interview_sessions')
                  .upsert({
                    id: s.id,
                    user_id: uid,
                    title: s.title || 'Practice Interview Session',
                    config: s.config || {},
                    status: s.status || 'completed',
                    started_at: s.startedAt || new Date().toISOString(),
                    completed_at: s.completedAt || null,
                    elapsed_seconds: s.elapsedSeconds || 0,
                    current_question_index: s.currentQuestionIndex || 0,
                    questions: s.questions || [],
                    feedback_report: s.feedbackReport || null,
                    source: (s as any).source || 'ai'
                  });
              }
            }

            const localReportsUid: FeedbackReport[] = JSON.parse(localStorage.getItem(`interviewbro_reports_${uid}`) || '[]');
            const localReportsGuest: FeedbackReport[] = JSON.parse(localStorage.getItem('interviewbro_reports') || '[]');
            const combinedReportsMap = new Map<string, FeedbackReport>();
            [...localReportsUid, ...localReportsGuest].forEach(r => {
              if (r && r.id) combinedReportsMap.set(r.id, r);
            });

            const cloudReportIds = new Set((reportRows || []).map((r: any) => r.id));
            const reportsToMigrate = Array.from(combinedReportsMap.values())
              .filter(r => !cloudReportIds.has(r.id));

            if (reportsToMigrate.length > 0) {
              for (const r of reportsToMigrate) {
                await supabase
                  .from('feedback_reports')
                  .upsert(buildCloudReportPayload(r, uid));
              }
            }

            localStorage.setItem(migrationFlagKey, 'true');
            localStorage.removeItem('interviewbro_sessions');
            localStorage.removeItem('interviewbro_reports');
          } catch (migrationErr) {
            console.warn('[Storage Migration] Non-fatal migration notice:', migrationErr);
          }
        }

        syncStateMap.set(uid, { isSyncing: false, error: syncError });
        emitStorageSynced();
        return { ok: !syncError, error: syncError || undefined };
      } catch (err: any) {
        const msg = err?.message || 'Error during Supabase cloud synchronization.';
        console.warn('Error during Supabase cloud synchronization:', err);
        syncStateMap.set(uid, { isSyncing: false, error: msg });
        emitStorageSynced();
        return { ok: false, error: msg };
      } finally {
        syncInFlightMap.delete(uid);
      }
    })();

    syncInFlightMap.set(uid, runSync);
    return runSync;
  },

  /**
   * Retrieves user-configurable privacy preferences with DPDP default baseline.
   */
  getPrivacyPreferences(userId?: string | null): PrivacyPreferences {
    const uid = userId || this.getActiveUserId();
    const defaultPrefs: PrivacyPreferences = {
      voiceSynthesisEnabled: true,
      ephemeralPracticeMode: false,
      analyticsOptIn: false,
      marketingEmailsOptIn: false,
      anonymizedImprovementOptIn: false,
      // Legacy compatibility mirrors
      saveTranscriptsLocally: true,
      allowVoiceSimulation: true,
      optInAnonymousDiagnostics: false,
      consentVersion: '1.2'
    };
    try {
      const raw = localStorage.getItem(`interviewbro_privacy_prefs_${uid}`);
      if (!raw) return defaultPrefs;
      const parsed = JSON.parse(raw);
      
      // Ensure sync between legacy and new explicit settings
      const voiceEnabled = typeof parsed.voiceSynthesisEnabled === 'boolean'
        ? parsed.voiceSynthesisEnabled
        : (typeof parsed.allowVoiceSimulation === 'boolean' ? parsed.allowVoiceSimulation : true);

      const ephemeral = typeof parsed.ephemeralPracticeMode === 'boolean'
        ? parsed.ephemeralPracticeMode
        : (parsed.saveTranscriptsLocally === false ? true : false);

      const analytics = typeof parsed.analyticsOptIn === 'boolean'
        ? parsed.analyticsOptIn
        : (typeof parsed.optInAnonymousDiagnostics === 'boolean' ? parsed.optInAnonymousDiagnostics : false);

      return {
        ...defaultPrefs,
        ...parsed,
        voiceSynthesisEnabled: voiceEnabled,
        ephemeralPracticeMode: ephemeral,
        analyticsOptIn: analytics,
        allowVoiceSimulation: voiceEnabled,
        saveTranscriptsLocally: !ephemeral,
        optInAnonymousDiagnostics: analytics
      };
    } catch {
      return defaultPrefs;
    }
  },

  /**
   * Updates user privacy preferences in local storage and dispatches sync event.
   */
  savePrivacyPreferences(prefs: Partial<PrivacyPreferences>, userId?: string | null): void {
    const uid = userId || this.getActiveUserId();
    const current = this.getPrivacyPreferences(uid);
    const updated: PrivacyPreferences = {
      ...current,
      ...prefs
    };

    // Keep legacy mirrors in sync
    if (typeof prefs.voiceSynthesisEnabled === 'boolean') {
      updated.allowVoiceSimulation = prefs.voiceSynthesisEnabled;
    } else if (typeof prefs.allowVoiceSimulation === 'boolean') {
      updated.voiceSynthesisEnabled = prefs.allowVoiceSimulation;
    }

    if (typeof prefs.ephemeralPracticeMode === 'boolean') {
      updated.saveTranscriptsLocally = !prefs.ephemeralPracticeMode;
    } else if (typeof prefs.saveTranscriptsLocally === 'boolean') {
      updated.ephemeralPracticeMode = !prefs.saveTranscriptsLocally;
    }

    if (typeof prefs.analyticsOptIn === 'boolean') {
      updated.optInAnonymousDiagnostics = prefs.analyticsOptIn;
    } else if (typeof prefs.optInAnonymousDiagnostics === 'boolean') {
      updated.analyticsOptIn = prefs.optInAnonymousDiagnostics;
    }

    try {
      localStorage.setItem(`interviewbro_privacy_prefs_${uid}`, JSON.stringify(updated));
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('interviewbro_privacy_updated', { detail: updated }));
      }
    } catch (e) {
      console.error('Failed to save privacy preferences', e);
    }
  },

  /**
   * Generates and downloads a complete, structured JSON archive of all candidate data
   * (Complies with DPDP Act 2023 Right to Access & Data Portability).
   */
  exportAllUserData(userId?: string | null): void {
    const uid = userId || this.getActiveUserId();
    const profile = this.getUser();
    const sessions = this.getSessions(uid);
    const reports = this.getReports(uid);
    const resumes = this.getResumes(uid);
    const prefs = this.getPrivacyPreferences(uid);

    const exportPayload = {
      exportMetadata: {
        platform: 'InterviewBro',
        version: '1.2',
        exportDate: new Date().toISOString(),
        userId: uid || 'anonymous',
        complianceFramework: 'Digital Personal Data Protection Act, 2023 (India)',
        totalSessionsExported: sessions.length,
        totalReportsExported: reports.length,
        totalResumesExported: resumes.length,
        mediaStorageDisclaimer: 'InterviewBro does NOT store video recordings on any server. Video preview was rendered strictly in your local browser canvas.'
      },
      candidateProfile: profile,
      privacyPreferences: prefs,
      interviewSessions: sessions,
      evaluationReports: reports,
      resumeAnalyses: resumes
    };

    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      const blob = new Blob([JSON.stringify(exportPayload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `interviewbro_data_export_${(profile?.full_name || 'candidate').replace(/[^a-zA-Z0-9]/g, '_')}_${Date.now()}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);
    }
  },

  /**
   * Complete account erasure (DPDP Act 2023 Statutory Compliance):
   * 1. Calls single serverless /api/auth/delete-account with bearer token.
   * 2. Server verifies caller JWT, purges database rows and GoTrue auth.users via SUPABASE_SERVICE_ROLE_KEY.
   * 3. If server fails or service key is missing, fails loudly and aborts. Never reports success on partial deletion.
   * 4. Only after confirmed success, clears localStorage and signs out of Supabase.
   */
  async deleteAccountAndData(userId: string): Promise<{ success: boolean; message: string }> {
    const uid = userId || this.getActiveUserId();
    if (!uid) {
      return { success: false, message: 'No active user found to delete.' };
    }

    // Retrieve active auth token from Supabase or storage
    let token = this.getToken();
    if (!token && isSupabaseConfigured && supabase) {
      try {
        const sessionRes = await supabase.auth.getSession();
        token = sessionRes.data.session?.access_token || null;
      } catch (err) {
        console.warn('[Storage] Failed to retrieve Supabase session token:', err);
      }
    }

    // If Supabase is configured, enforce serverless deletion
    if (isSupabaseConfigured) {
      if (!token) {
        return {
          success: false,
          message: 'Active authentication session is required to delete your account. Please log in again.'
        };
      }

      let res: Response;
      let data: any = null;
      try {
        res = await fetch('/api/auth/delete-account', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify({ userId: uid })
        });
        data = await res.json().catch(() => ({}));
      } catch (networkErr: any) {
        console.error('[Storage] Network error calling /api/auth/delete-account:', networkErr);
        return {
          success: false,
          message: `Network error connecting to deletion service: ${networkErr?.message || 'Server unreachable'}. Account data was not deleted.`
        };
      }

      if (!res.ok || !data?.success) {
        const errorMsg = data?.message || data?.error || `Account deletion failed (HTTP ${res.status}).`;
        console.error('[Storage] Account deletion failed on server:', errorMsg);
        return {
          success: false,
          message: errorMsg
        };
      }
    }

    // CONFIRMED SUCCESS (or pure offline local mode):
    // Only now clear localStorage and sign out
    try {
      localStorage.removeItem(`interviewbro_sessions_${uid}`);
      localStorage.removeItem(`interviewbro_reports_${uid}`);
      localStorage.removeItem(`interviewbro_resumes_${uid}`);
      localStorage.removeItem(`interviewbro_resume_draft_${uid}`);
      localStorage.removeItem(`interviewbro_privacy_prefs_${uid}`);
      localStorage.removeItem(`interviewbro_academy_progress_${uid}`);
      localStorage.removeItem(`interviewbro_profile_completed_${uid}`);
      localStorage.removeItem(CURRENT_USER_KEY);
      localStorage.removeItem(SESSION_TOKEN_KEY);
      localStorage.removeItem('interviewbro_user');
      localStorage.removeItem('interviewbro_auth_session');
      localStorage.removeItem('interviewbro_onboarding_active');
      localStorage.removeItem('interviewbro_active_session');
      localStorage.removeItem('interviewbro_active_report');
      localStorage.setItem(LOGGED_OUT_KEY, 'true');
      try {
        if (typeof window !== 'undefined' && window.sessionStorage) {
          window.sessionStorage.removeItem('interviewbro_active_resume_text');
        }
      } catch {
        // sessionStorage guard
      }
    } catch (e) {
      console.error('Error clearing local storage on delete:', e);
    }

    // Supabase Auth signout
    if (isSupabaseConfigured && supabase) {
      try {
        await supabase.auth.signOut();
      } catch (e) {
        console.warn('Signout during deletion error:', e);
      }
    }

    // Notify app
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('interviewbro_account_deleted'));
      window.dispatchEvent(new CustomEvent('interviewbro_storage_synced'));
    }

    return {
      success: true,
      message: 'Your account credentials and all associated interview sessions, resumes, and reports have been permanently deleted.'
    };
  },

  // ==========================================
  // Interview Academy Progress (User-Isolated)
  // ==========================================
  getAcademyProgress(userId?: string | null): UserAcademyProgress {
    const uid = userId || this.getActiveUserId() || 'guest';
    const defaultProgress: UserAcademyProgress = {
      userId: uid,
      completedLessonIds: [],
      lessonProgress: {},
      quizAttempts: {},
      practiceAttempts: {},
      overallPercent: 0,
      lastActiveLessonId: 'lesson-1',
      updatedAt: new Date().toISOString()
    };

    try {
      const data = localStorage.getItem(`interviewbro_academy_progress_${uid}`);
      if (!data) return defaultProgress;

      const parsed = JSON.parse(data);
      return {
        userId: uid,
        completedLessonIds: Array.isArray(parsed.completedLessonIds) ? parsed.completedLessonIds : [],
        lessonProgress: parsed.lessonProgress && typeof parsed.lessonProgress === 'object' ? parsed.lessonProgress : {},
        quizAttempts: parsed.quizAttempts && typeof parsed.quizAttempts === 'object' ? parsed.quizAttempts : {},
        practiceAttempts: parsed.practiceAttempts && typeof parsed.practiceAttempts === 'object' ? parsed.practiceAttempts : {},
        overallPercent: typeof parsed.overallPercent === 'number' ? parsed.overallPercent : 0,
        lastActiveLessonId: typeof parsed.lastActiveLessonId === 'string' ? parsed.lastActiveLessonId : 'lesson-1',
        updatedAt: parsed.updatedAt || new Date().toISOString()
      };
    } catch {
      return defaultProgress;
    }
  },

  saveAcademyProgress(progress: UserAcademyProgress, userId?: string | null): void {
    const uid = userId || progress.userId || this.getActiveUserId() || 'guest';
    progress.userId = uid;
    progress.updatedAt = new Date().toISOString();

    const completedCount = (progress.completedLessonIds || []).length;
    progress.overallPercent = Math.min(100, Math.round((completedCount / (TOTAL_ACADEMY_LESSONS || 8)) * 100));

    try {
      localStorage.setItem(`interviewbro_academy_progress_${uid}`, JSON.stringify(progress));
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('interviewbro_academy_synced', { detail: { userId: uid, progress } }));
      }
    } catch (e) {
      console.error('Failed to save academy progress', e);
    }
  },

  recordLessonQuizAttempt(lessonId: string, attempt: QuizAttempt, userId?: string | null): UserAcademyProgress {
    const progress = this.getAcademyProgress(userId);
    const lessonAttempts = progress.quizAttempts[lessonId] || [];
    lessonAttempts.push(attempt);
    progress.quizAttempts[lessonId] = lessonAttempts;

    const currentLessonProgress: LessonProgress = progress.lessonProgress[lessonId] || {
      lessonId,
      isCompleted: false,
      quizPassed: false,
      bestQuizScore: 0,
      exerciseCompleted: false
    };

    currentLessonProgress.bestQuizScore = Math.max(currentLessonProgress.bestQuizScore, attempt.score);
    if (attempt.passed) {
      currentLessonProgress.quizPassed = true;
    }
    currentLessonProgress.lastAttemptAt = attempt.attemptedAt;

    if (currentLessonProgress.quizPassed && !currentLessonProgress.isCompleted) {
      currentLessonProgress.isCompleted = true;
      currentLessonProgress.completedAt = new Date().toISOString();
      if (!progress.completedLessonIds.includes(lessonId)) {
        progress.completedLessonIds.push(lessonId);
      }
    }

    progress.lessonProgress[lessonId] = currentLessonProgress;
    progress.lastActiveLessonId = lessonId;
    this.saveAcademyProgress(progress, userId);
    return progress;
  },

  recordPracticeAttempt(attempt: PracticeAttempt, userId?: string | null): UserAcademyProgress {
    const progress = this.getAcademyProgress(userId);
    const lessonId = attempt.lessonId;
    const attempts = progress.practiceAttempts[lessonId] || [];
    attempts.push(attempt);
    progress.practiceAttempts[lessonId] = attempts;

    const currentLessonProgress: LessonProgress = progress.lessonProgress[lessonId] || {
      lessonId,
      isCompleted: false,
      quizPassed: false,
      bestQuizScore: 0,
      exerciseCompleted: false
    };

    currentLessonProgress.exerciseCompleted = true;
    currentLessonProgress.lastAttemptAt = attempt.createdAt;
    progress.lessonProgress[lessonId] = currentLessonProgress;
    progress.lastActiveLessonId = lessonId;

    this.saveAcademyProgress(progress, userId);
    return progress;
  },

  markLessonComplete(lessonId: string, userId?: string | null): UserAcademyProgress {
    const progress = this.getAcademyProgress(userId);
    const currentLessonProgress: LessonProgress = progress.lessonProgress[lessonId] || {
      lessonId,
      isCompleted: false,
      quizPassed: false,
      bestQuizScore: 0,
      exerciseCompleted: false
    };

    currentLessonProgress.isCompleted = true;
    currentLessonProgress.completedAt = new Date().toISOString();
    if (!progress.completedLessonIds.includes(lessonId)) {
      progress.completedLessonIds.push(lessonId);
    }

    progress.lessonProgress[lessonId] = currentLessonProgress;
    progress.lastActiveLessonId = lessonId;
    this.saveAcademyProgress(progress, userId);
    return progress;
  },

  // User / Friend Feedback
  getUserFeedbackList(): UserFeedback[] {
    try {
      const data = localStorage.getItem('interviewbro_user_feedback_list');
      if (!data) return [];
      const parsed = JSON.parse(data);
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      console.warn('Failed to parse feedback list from localStorage', e);
      return [];
    }
  },

  saveUserFeedback(feedback: UserFeedback): void {
    try {
      const existing = this.getUserFeedbackList();
      const updated = [feedback, ...existing.filter(f => f.id !== feedback.id)].slice(0, 50);
      localStorage.setItem('interviewbro_user_feedback_list', JSON.stringify(updated));
    } catch (e) {
      console.error('Failed to save feedback to localStorage', e);
    }
  },

  deleteUserFeedback(id: string): void {
    try {
      const existing = this.getUserFeedbackList();
      const updated = existing.filter(f => f.id !== id);
      localStorage.setItem('interviewbro_user_feedback_list', JSON.stringify(updated));
    } catch (e) {
      console.error('Failed to delete feedback from localStorage', e);
    }
  },

  /**
   * Evaluates cloud database readiness: 'synced', 'tables_missing', or 'offline'.
   */
  async checkCloudSyncStatus(): Promise<CloudHealthCheckResult> {
    return checkSupabaseTablesStatus();
  }
};

