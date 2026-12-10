import React, { useState } from 'react';
import { 
  History, 
  Trash2, 
  Search, 
  Video
} from 'lucide-react';
import { storage } from '../services/storage';
import { useInterview } from '../context/InterviewContext';
import { InterviewSession } from '../types';
import { useAuth } from '../context/AuthContext';
import { buildSessionTimingSummary, formatTimeMMSS } from '../utils/interviewTiming';

interface HistoryPageProps {
  onNavigate: (route: string) => void;
}

export const HistoryPage: React.FC<HistoryPageProps> = ({ onNavigate }) => {
  const { user } = useAuth();
  const { loadReport } = useInterview();
  const [sessions, setSessions] = useState<InterviewSession[]>(() => storage.getSessions(user?.id));
  const [search, setSearch] = useState<string>('');

  React.useEffect(() => {
    const refresh = () => setSessions(storage.getSessions(user?.id));
    refresh();
    window.addEventListener('interviewbro_storage_synced', refresh);
    return () => window.removeEventListener('interviewbro_storage_synced', refresh);
  }, [user?.id]);

  const filteredSessions = sessions.filter(s => 
    s.title.toLowerCase().includes(search.toLowerCase()) ||
    s.config.companyName.toLowerCase().includes(search.toLowerCase()) ||
    s.config.role.toLowerCase().includes(search.toLowerCase())
  );

  const handleDelete = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (confirm('Delete this mock interview session and all its associated question transcripts?')) {
      storage.deleteSession(id, user?.id);
      setSessions(storage.getSessions(user?.id));
    }
  };

  const handleOpenReport = (sessionId: string) => {
    loadReport(sessionId);
    onNavigate('reports');
  };

  return (
    <div className="max-w-5xl mx-auto px-4 py-8 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-slate-200 dark:border-white/[0.08]">
        <div>
          <div className="flex items-center gap-2 mb-1.5">
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#C5F36B]/20 text-emerald-800 dark:text-[#C5F36B] border border-emerald-500/30 dark:border-[#C5F36B]/30">
              Session Archive
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-[#F5F7FA] tracking-tight">
            Interview History & Transcripts
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-[#9AA4B2] mt-1 font-medium">
            Review past question evaluations, answers, and score improvements over time.
          </p>
        </div>

        <button
          onClick={() => onNavigate('setup')}
          className="btn-primary text-xs py-2.5 px-4 self-start sm:self-auto"
        >
          <Video className="w-3.5 h-3.5" />
          <span>Start New Mock</span>
        </button>
      </div>

      {/* Search Input */}
      <div className="relative">
        <Search className="w-4 h-4 text-slate-500 dark:text-[#9AA4B2] absolute left-3.5 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter by company, role, or keywords..."
          className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-white/[0.08] text-xs text-slate-900 dark:text-[#F5F7FA] placeholder-slate-500 dark:placeholder-[#9AA4B2]/60 focus-visible:outline-none focus-visible:border-blue-600 dark:focus-visible:border-[#C5F36B]"
        />
      </div>

      {/* Sessions List */}
      {filteredSessions.length === 0 ? (
        <div className="p-12 text-center rounded-2xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-white/[0.08]">
          <History className="w-10 h-10 text-slate-400 dark:text-[#9AA4B2]/60 mx-auto mb-3" />
          <h3 className="text-sm font-bold text-slate-900 dark:text-[#F5F7FA] mb-1">No Sessions Match Your Search</h3>
          <p className="text-xs text-slate-600 dark:text-[#9AA4B2]">Complete an interview or clear your filter criteria.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredSessions.map((session) => (
            <div
              key={session.id}
              onClick={() => handleOpenReport(session.id)}
              className="p-5 rounded-2xl bg-white dark:bg-[#121826] border border-slate-200 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/[0.16] transition-all cursor-pointer flex flex-col md:flex-row md:items-center justify-between gap-4 group"
            >
              <div className="flex items-start gap-4">
                <div className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-[#080B11] border border-slate-200 dark:border-white/[0.08] flex items-center justify-center text-blue-700 dark:text-[#C5F36B] shrink-0 font-bold text-base">
                  {session.config.companyName.charAt(0)}
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-[#F5F7FA] group-hover:text-blue-700 dark:group-hover:text-[#C5F36B] transition-colors">
                    {session.title}
                  </h3>
                  <div className="text-xs text-slate-600 dark:text-[#9AA4B2] flex flex-wrap items-center gap-2 mt-1">
                    <span className="font-medium text-slate-800 dark:text-[#F5F7FA]">{session.config.role}</span>
                    <span>•</span>
                    <span className="capitalize">{session.config.interviewType} Round</span>
                    <span>•</span>
                    <span className="capitalize">{session.config.difficulty}</span>
                    <span>•</span>
                    <span>{new Date(session.startedAt).toLocaleDateString()}</span>
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-[#9AA4B2] mt-1 flex flex-wrap items-center gap-3">
                    <span>{session.questions.length} Questions</span>
                    <span>•</span>
                    <span>{Math.max(1, Math.round(session.elapsedSeconds / 60))} mins total</span>
                    {(() => {
                      const sTiming = session.feedbackReport?.timingSummary || buildSessionTimingSummary(session.questions, session.config.timerMode || 'relaxed');
                      if (sTiming.answeredTimedCount > 0 && sTiming.averageSeconds != null) {
                        return (
                          <>
                            <span>•</span>
                            <span>
                              Avg <strong className="text-slate-900 dark:text-[#F5F7FA] font-mono">{formatTimeMMSS(sTiming.averageSeconds)}</strong> / answer ({sTiming.timerMode === 'pressure' ? 'Pressure' : 'Relaxed'})
                            </span>
                          </>
                        );
                      }
                      return null;
                    })()}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-4 self-end md:self-auto">
                {session.feedbackReport && (
                  <div className="text-right">
                    {session.feedbackReport.overallScore == null ? (
                      <div className="text-xs font-bold text-slate-600 dark:text-slate-400">Incomplete</div>
                    ) : (
                      <>
                        <div className="text-base font-black text-blue-700 dark:text-[#C5F36B]">
                          {session.feedbackReport.overallScore}/100
                        </div>
                        <div className="text-[10px] text-slate-600 dark:text-[#9AA4B2]">Overall Score</div>
                      </>
                    )}
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleOpenReport(session.id);
                    }}
                    className="btn-secondary text-xs py-1.5 px-3"
                  >
                    View Report
                  </button>

                  <button
                    onClick={(e) => handleDelete(session.id, e)}
                    className="p-2 rounded-lg text-slate-500 dark:text-[#9AA4B2] hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition-colors"
                    title="Delete Session"
                    aria-label="Delete Session"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
