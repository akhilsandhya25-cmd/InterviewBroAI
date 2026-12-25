import React, { useEffect } from 'react';
import {
  LayoutDashboard,
  Video,
  FileText,
  History,
  UserCheck,
  CreditCard,
  Settings,
  Shield,
  ArrowRight,
  Sparkles,
  GraduationCap,
  MessageSquare
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ThemeToggle } from './ThemeToggle';

interface SidebarProps {
  currentRoute: string;
  onNavigate: (route: string) => void;
  isOpen: boolean;
  onClose: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({ currentRoute, onNavigate, isOpen, onClose }) => {
  const { quota } = useAuth();

  // Close sidebar on ESC key press
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const studioItems = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'academy', label: 'Interview Academy', icon: GraduationCap, badge: 'New' },
    { id: 'setup', label: 'Start Mock Interview', icon: Video, badge: 'Live' },
    { id: 'resume', label: 'Resume ATS Analyzer', icon: FileText, badge: 'New' },
    { id: 'history', label: 'Session History', icon: History },
    { id: 'profile', label: 'Candidate Profile', icon: UserCheck },
  ];

  const governanceItems = [
    { id: 'pricing', label: 'Free Tier & Plans', icon: CreditCard },
    { id: 'settings', label: 'Settings & Security', icon: Settings },
    { id: 'privacy-center', label: 'Privacy Center', icon: Shield },
    { id: 'legal', label: 'Legal & Policies', icon: FileText },
  ];

  const handleNavClick = (route: string) => {
    onNavigate(route);
    onClose();
  };

  return (
    <>
      {/* Mobile Backdrop */}
      {isOpen && (
        <div
          onClick={onClose}
          className="fixed inset-0 z-40 bg-slate-900/40 backdrop-blur-sm lg:hidden transition-opacity"
          aria-hidden="true"
        />
      )}

      {/* Sidebar Container */}
      <aside
        className={`fixed top-16 bottom-0 left-0 z-40 w-64 border-r border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#07080F]/95 dark:backdrop-blur-xl transition-all duration-200 ease-in-out lg:translate-x-0 ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        } flex flex-col justify-between`}
        aria-label="Sidebar Navigation"
      >
        {/* Navigation Groups */}
        <div className="p-4 space-y-6 overflow-y-auto flex-1">
          {/* Studio Navigation Group */}
          <div>
            <div className="px-3 pb-2 text-[10px] font-bold tracking-wider uppercase text-slate-600 dark:text-slate-400">
              Interview Studio
            </div>

            <nav className="space-y-1" aria-label="Studio Links">
              {studioItems.map((item) => {
                const Icon = item.icon;
                const isActive = currentRoute === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => handleNavClick(item.id)}
                    className={`w-full flex items-center justify-between px-3 py-2.5 min-h-[44px] rounded-xl text-xs font-semibold transition-all ${
                      isActive
                        ? 'bg-indigo-50 dark:bg-violet-500/15 text-indigo-700 dark:text-violet-200 border-l-2 border-indigo-600 dark:border-violet-400 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-white/[0.04]'
                    } focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500`}
                  >
                    <div className="flex items-center gap-2.5">
                      <Icon className={`w-4 h-4 ${isActive ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-500 dark:text-slate-400'}`} />
                      <span>{item.label}</span>
                    </div>
                    {item.badge && (
                      <span className={`px-1.5 py-0.5 text-[10px] font-bold rounded ${
                        item.badge === 'Live'
                          ? 'bg-violet-50 dark:bg-violet-500/20 text-violet-700 dark:text-violet-300 border border-violet-200 dark:border-violet-500/35'
                          : 'bg-indigo-100 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/35'
                      }`}>
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Account & Trust Navigation Group */}
          <div>
            <div className="px-3 pb-2 text-[10px] font-bold tracking-wider uppercase text-slate-600 dark:text-slate-400">
              Account & Governance
            </div>

            <nav className="space-y-1" aria-label="Governance Links">
              {governanceItems.map((item) => {
                const Icon = item.icon;
                const isActive = currentRoute === item.id || (item.id === 'legal' && currentRoute.startsWith('legal'));
                return (
                  <button
                    key={item.id}
                    onClick={() => handleNavClick(item.id === 'legal' ? 'legal:terms' : item.id)}
                    className={`w-full flex items-center justify-between px-3 py-2.5 min-h-[44px] rounded-xl text-xs font-semibold transition-all ${
                      isActive
                        ? 'bg-indigo-50 dark:bg-violet-500/15 text-indigo-700 dark:text-violet-200 border-l-2 border-indigo-600 dark:border-violet-400 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-white/[0.04]'
                    } focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500`}
                  >
                    <div className="flex items-center gap-2.5">
                      <Icon className={`w-4 h-4 ${isActive ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-500 dark:text-slate-400'}`} />
                      <span>{item.label}</span>
                    </div>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => {
                  onClose();
                  window.dispatchEvent(new CustomEvent('open_feedback_modal'));
                }}
                className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-300 hover:bg-indigo-50/50 dark:hover:bg-indigo-500/10 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <div className="flex items-center gap-2.5">
                  <MessageSquare className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  <span>Share Feedback</span>
                </div>
                <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-200/50 dark:border-indigo-500/30">
                  Friends
                </span>
              </button>
            </nav>
          </div>
        </div>

        {/* Bottom Theme Selector & Allowance / Quota Card */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800/90 space-y-3">
          {/* Quick Theme Switcher */}
          <div className="px-0.5">
            <ThemeToggle variant="pill" />
          </div>

          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.08]">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" /> Free Tier Access
              </span>
              <span className="text-xs font-bold text-indigo-700 dark:text-indigo-300">
                {quota.freeInterviewsTotal >= 100
                  ? 'Unlimited'
                  : `${quota.interviewsRemaining} of ${quota.freeInterviewsTotal} left`}
              </span>
            </div>

            {/* Progress bar */}
            <div className="w-full bg-slate-200 dark:bg-slate-800 h-1.5 rounded-full overflow-hidden mb-2">
              <div
                className="bg-gradient-to-r from-indigo-500 to-violet-500 h-full rounded-full transition-all duration-300"
                style={{
                  width: quota.freeInterviewsTotal >= 100
                    ? '100%'
                    : `${Math.min(100, Math.max(10, (quota.interviewsRemaining / quota.freeInterviewsTotal) * 100))}%`
                }}
              />
            </div>

            <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed mb-2.5">
              {quota.freeInterviewsTotal >= 100
                ? 'Unrestricted AI evaluation sessions included in open student preview. No credit card required.'
                : `Every student gets ${quota.freeInterviewsTotal} free AI evaluation sessions. No credit card required.`}
            </p>

            <button
              onClick={() => handleNavClick('pricing')}
              className="w-full py-1.5 px-2.5 text-[11px] font-semibold text-slate-700 dark:text-slate-100 hover:text-indigo-700 dark:hover:text-indigo-300 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-xl transition-colors flex items-center justify-center gap-1 border border-slate-200 dark:border-slate-700 shadow-sm"
            >
              <span>View Usage & Plans</span>
              <ArrowRight className="w-3 h-3 text-indigo-600 dark:text-indigo-400" />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
};
