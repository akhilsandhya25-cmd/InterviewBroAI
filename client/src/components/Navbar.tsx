import React, { useState, useRef, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { Video, Menu, X, LogOut, Settings as SettingsIcon, History, UserCheck, ChevronDown, GraduationCap, MessageSquare } from 'lucide-react';
import { BrandLogo } from './brand/BrandLogo';
import { ThemeToggle } from './ThemeToggle';
import { checkInterviewEligibility } from '../services/interviewEligibility';

interface NavbarProps {
  onToggleSidebar?: () => void;
  isSidebarOpen?: boolean;
  onNavigate: (route: string) => void;
  onOpenAuth?: (mode?: 'login' | 'signup') => void;
  currentRoute: string;
}

export const Navbar: React.FC<NavbarProps> = ({
  onToggleSidebar,
  isSidebarOpen,
  onNavigate,
  onOpenAuth,
  currentRoute
}) => {
  const { user, logout } = useAuth();
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);

  // Close dropdown on outside click or ESC key
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setIsUserMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsUserMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  return (
    <header className="sticky top-0 z-40 w-full border-b border-slate-200 dark:border-white/[0.08] bg-white/90 dark:bg-[#05050A]/80 backdrop-blur-xl shadow-sm transition-colors duration-150">
      <div className="flex h-14 sm:h-16 items-center justify-between px-2.5 xs:px-4 sm:px-6 max-w-7xl mx-auto w-full">
        {/* Left: Mobile Navigation Drawer Toggle & Brand Logo */}
        <div className="flex items-center gap-1.5 xs:gap-2 sm:gap-3 shrink-0">
          {onToggleSidebar && (
            <button
              onClick={onToggleSidebar}
              className="p-2 min-w-[44px] min-h-[44px] flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white rounded-xl hover:bg-slate-100 dark:hover:bg-white/[0.06] lg:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 shrink-0 transition-colors"
              aria-label={isSidebarOpen ? "Close navigation menu" : "Open navigation menu"}
              aria-expanded={isSidebarOpen}
            >
              {isSidebarOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          )}

          <BrandLogo
            onClick={() => onNavigate(user ? 'dashboard' : 'landing')}
            size="md"
            showTagline={false}
          />
        </div>

        {/* Center: Landing Page In-Page Navigation Links */}
        {currentRoute === 'landing' && (
          <nav
            className="hidden lg:flex items-center gap-6 text-xs font-semibold text-slate-600 dark:text-slate-400"
            aria-label="Main page navigation"
          >
            <button
              onClick={() => onNavigate('academy')}
              className="text-indigo-600 dark:text-indigo-300 hover:text-indigo-700 bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100/70 dark:hover:bg-indigo-500/25 px-2.5 py-1 rounded-lg border border-indigo-200/60 dark:border-indigo-500/30 font-semibold flex items-center gap-1.5 transition-colors"
            >
              <GraduationCap className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
              <span>Academy</span>
            </button>
            <a href="#how-it-works" className="hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors">How It Works</a>
            <a href="#features" className="hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors">Features</a>
            <a href="#company-tracks" className="hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors">Company Tracks</a>
            <button
              type="button"
              onClick={() => onNavigate('pricing')}
              className="hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors cursor-pointer"
            >
              Pricing
            </button>
            <a href="#faq" className="hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors">FAQ</a>
            <button
              onClick={() => window.dispatchEvent(new CustomEvent('open_feedback_modal'))}
              className="hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors font-medium text-slate-500 dark:text-slate-400"
            >
              Feedback
            </button>
          </nav>
        )}

        {/* Right Actions */}
        <div className="flex items-center gap-1.5 xs:gap-2 sm:gap-3 shrink-0">
          {/* Theme Toggle Icon Button */}
          <ThemeToggle variant="icon" />
          {user ? (
            <>
              {/* Primary Action Button */}
              <button
                onClick={() => onNavigate('setup')}
                className="p-2.5 sm:px-4 sm:py-2 rounded-xl text-xs font-bold bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white shadow-md shadow-violet-600/25 flex items-center justify-center gap-1.5 transition-all active:scale-[0.98] min-w-[44px] min-h-[44px] sm:min-h-[40px] touch-manipulation cursor-pointer shrink-0"
                title="Start Mock Interview"
              >
                <Video className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">Start Mock</span>
              </button>

              {/* Authenticated User Menu */}
              <div className="relative" ref={userMenuRef}>
                <button
                  onClick={() => setIsUserMenuOpen(!isUserMenuOpen)}
                  aria-expanded={isUserMenuOpen}
                  aria-haspopup="true"
                  className="flex items-center gap-1 p-1 xs:p-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800/80 text-slate-900 dark:text-slate-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 shrink-0"
                >
                  <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-indigo-50 dark:bg-indigo-500/20 border border-indigo-200 dark:border-indigo-500/35 flex items-center justify-center text-xs font-bold text-indigo-700 dark:text-indigo-300 shrink-0">
                    {user.full_name ? user.full_name.charAt(0).toUpperCase() : (user.email ? user.email.charAt(0).toUpperCase() : 'U')}
                  </div>
                  <span className="hidden md:block text-xs font-semibold text-slate-800 dark:text-slate-200 max-w-[130px] truncate">
                    {user.full_name || user.email.split('@')[0]}
                  </span>
                  <ChevronDown className={`w-3.5 h-3.5 text-slate-600 dark:text-slate-400 hidden xs:block transition-transform duration-150 ${isUserMenuOpen ? 'rotate-180' : ''}`} />
                </button>

                {/* Dropdown Menu */}
                {isUserMenuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 top-full mt-2 w-56 py-1.5 rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 shadow-xl z-50 animate-fade-in"
                  >
                    <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800">
                      <p className="text-xs font-semibold text-slate-950 dark:text-slate-100 truncate">{user.full_name || 'Candidate'}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">{user.email}</p>
                    </div>

                    <div className="py-1">
                      <button
                        role="menuitem"
                        onClick={() => {
                          setIsUserMenuOpen(false);
                          onNavigate('profile');
                        }}
                        className="w-full flex items-center gap-2.5 px-4 py-2 text-xs text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-300 hover:bg-indigo-50/50 dark:hover:bg-indigo-500/10 transition-colors text-left"
                      >
                        <UserCheck className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                        <span>Candidate Profile</span>
                      </button>

                      <button
                        role="menuitem"
                        onClick={() => {
                          setIsUserMenuOpen(false);
                          onNavigate('history');
                        }}
                        className="w-full flex items-center gap-2.5 px-4 py-2 text-xs text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-300 hover:bg-indigo-50/50 dark:hover:bg-indigo-500/10 transition-colors text-left"
                      >
                        <History className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                        <span>Session History</span>
                      </button>

                      <button
                        role="menuitem"
                        onClick={() => {
                          setIsUserMenuOpen(false);
                          onNavigate('settings');
                        }}
                        className="w-full flex items-center gap-2.5 px-4 py-2 text-xs text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-300 hover:bg-indigo-50/50 dark:hover:bg-indigo-500/10 transition-colors text-left"
                      >
                        <SettingsIcon className="w-4 h-4 text-slate-600 dark:text-slate-400" />
                        <span>Settings & Privacy</span>
                      </button>

                      <button
                        role="menuitem"
                        onClick={() => {
                          setIsUserMenuOpen(false);
                          window.dispatchEvent(new CustomEvent('open_feedback_modal'));
                        }}
                        className="w-full flex items-center gap-2.5 px-4 py-2 text-xs text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-300 hover:bg-indigo-50/50 dark:hover:bg-indigo-500/10 transition-colors text-left"
                      >
                        <MessageSquare className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                        <span>Give Feedback</span>
                      </button>
                    </div>

                    <div className="border-t border-slate-100 dark:border-slate-800 my-1" />

                    <button
                      role="menuitem"
                      onClick={async () => {
                        setIsUserMenuOpen(false);
                        await logout();
                        onNavigate('landing');
                      }}
                      className="w-full flex items-center gap-2.5 px-4 py-2 text-xs text-red-600 dark:text-red-400 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors text-left font-medium"
                    >
                      <LogOut className="w-4 h-4 text-red-600 dark:text-red-400" />
                      <span>Sign Out</span>
                    </button>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="flex items-center gap-1.5 sm:gap-2">
              <button
                onClick={() => onOpenAuth ? onOpenAuth('login') : onNavigate('landing')}
                className="btn-ghost !px-2 sm:!px-3.5 !py-1.5 sm:!py-2 text-[11px] sm:text-xs text-slate-700 dark:text-slate-200 hover:text-indigo-600 dark:hover:text-indigo-300 hover:bg-indigo-50/40 dark:hover:bg-indigo-500/10 whitespace-nowrap"
              >
                <span>Sign In</span>
              </button>

              <button
                onClick={() => onOpenAuth ? onOpenAuth('signup') : onNavigate('setup')}
                className="btn-primary !px-2.5 sm:!px-3.5 !py-1.5 sm:!py-2 text-[11px] sm:text-xs whitespace-nowrap"
              >
                <span className="sm:hidden">Start</span>
                <span className="hidden sm:inline">Start Free Interview</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
