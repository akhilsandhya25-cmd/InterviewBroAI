import React, { useState } from 'react';
import {
  FileText,
  CheckCircle2,
  ArrowRight,
  Sparkles,
  ChevronRight,
  Mic,
  Camera
} from 'lucide-react';
import { COMPANY_PRESETS } from '../data/presets';
import { BrandIcon } from '../components/brand/BrandIcon';
import { CompanyBadge } from '../components/CompanyBadge';

interface LandingPageProps {
  onStartPracticing: () => void;
  onNavigate: (route: string) => void;
}

export const LandingPage: React.FC<LandingPageProps> = ({ onStartPracticing, onNavigate }) => {
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  const faqs = [
    {
      q: "Is InterviewBro free for college students and freshers?",
      a: "Yes. During our open student preview, every candidate receives unrestricted AI-evaluated mock interview sessions complete with speech recognition, dynamic follow-up questions, and STAR feedback reports. No credit card is required."
    },
    {
      q: "Does InterviewBro judge my emotions, honesty, or personality from video?",
      a: "No. InterviewBro never infers emotions, honesty, intelligence, or personality from facial expressions. Voice-Only mode uses no camera at all; optional Video + Voice mode checks only observable framing, lighting, and audio-video clarity with explicit consent, then permanently deletes the temporary recording right after analysis."
    },
    {
      q: "Are the interview tracks aligned with real placement drives?",
      a: "Yes. Pre-configured tracks are modeled after actual campus recruitment patterns for Indian IT services (TCS NQT, Infosys DSE, Wipro Turbo) as well as tier-1 product companies (Flipkart, Amazon India, Swiggy)."
    },
    {
      q: "How does the Resume ATS Analyzer work?",
      a: "Upload your resume in PDF, DOCX, or TXT format. The analyzer extracts your technical skills, flags missing keywords for your target role, and generates tailored interview questions specific to your listed projects."
    },
    {
      q: "Where is my microphone and video data processed?",
      a: "In Voice-Only mode, speech transcription runs in your browser and zero video is captured or uploaded. If you opt into Video + Voice mode and grant recording consent, a temporary clip is uploaded over HTTPS to private encrypted storage solely for post-interview delivery analysis and permanently deleted right after processing."
    }
  ];

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#05050A] text-slate-900 dark:text-slate-100 flex flex-col">
      {/* 1. Hero Section */}
      <section className="relative pt-14 pb-16 md:pt-24 md:pb-28 border-b border-slate-200 dark:border-white/[0.08] bg-gradient-to-b from-indigo-50/50 via-white to-white dark:from-violet-950/25 dark:via-[#05050A] dark:to-[#05050A] overflow-hidden">
        {/* Ambient Electric Violet Glow (Dark Mode) */}
        <div
          aria-hidden="true"
          className="pointer-events-none hidden dark:block absolute -top-24 left-1/2 -translate-x-1/2 w-[720px] h-[360px] rounded-full bg-violet-600/20 blur-[120px]"
        />
        <div className="relative max-w-5xl mx-auto px-4 sm:px-6 text-center">
          {/* Readiness Mode Micro-Badge */}
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-indigo-50 dark:bg-violet-500/15 border border-indigo-200 dark:border-violet-400/30 text-xs font-semibold text-indigo-700 dark:text-violet-200 mb-6 shadow-xs backdrop-blur-md">
            <Sparkles className="w-3.5 h-3.5 text-indigo-600 dark:text-violet-300" />
            <span>Built for Campus Placements & Off-Campus Hiring</span>
          </div>

          {/* Main Headline */}
          <h1 className="text-4xl sm:text-6xl lg:text-7xl font-black tracking-tight text-slate-950 dark:text-white mb-5 leading-[1.08]">
            Practice Smarter. <br />
            <span className="bg-gradient-to-r from-indigo-600 via-violet-600 to-purple-600 dark:from-violet-300 dark:via-indigo-300 dark:to-purple-400 bg-clip-text text-transparent">Interview Better.</span>
          </h1>

          <p className="max-w-2xl mx-auto text-base sm:text-lg text-slate-600 dark:text-slate-300 font-normal leading-relaxed mb-8">
            The voice-first AI interview platform designed for college students and fresh graduates. Practice role-specific rounds with adaptive follow-ups and clear, encouraging feedback.
          </p>

          {/* Primary Action Buttons */}
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3.5 max-w-md mx-auto mb-10">
            <button
              onClick={onStartPracticing}
              className="w-full sm:w-auto btn-primary text-sm py-3.5 px-6 shadow-lg shadow-indigo-500/25"
            >
              <span>Start Free Interview</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              onClick={() => onNavigate('resume')}
              className="w-full sm:w-auto btn-secondary text-sm py-3.5 px-6 text-slate-800 dark:text-slate-100 hover:text-indigo-600 dark:hover:text-indigo-300"
            >
              <FileText className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              <span>Analyze Resume ATS</span>
            </button>
          </div>

          {/* Key Assurance Points */}
          <div className="flex flex-wrap items-center justify-center gap-5 sm:gap-8 text-xs font-medium text-slate-600 dark:text-slate-400">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-indigo-500" />
              <span>Free AI Mock Sessions</span>
            </div>
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-indigo-500" />
              <span>Voice & Optional Video Mode</span>
            </div>
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-indigo-500" />
              <span>STAR Rubric Feedback</span>
            </div>
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-indigo-500" />
              <span>No Credit Card Required</span>
            </div>
          </div>
        </div>
      </section>

      {/* 2. Interactive Product Preview */}
      <section id="features" className="py-16 bg-slate-50 dark:bg-[#07080F]/70 border-b border-slate-200 dark:border-white/[0.06]">
        <div className="max-w-5xl mx-auto px-4 sm:px-6">
          <div className="rounded-3xl bg-white dark:bg-[#0C0E18]/85 dark:backdrop-blur-xl p-6 sm:p-8 border border-slate-200 dark:border-white/[0.08] shadow-md dark:shadow-[0_12px_48px_rgba(0,0,0,0.45)]">
            {/* Preview Header */}
            <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
                <span className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-white">
                  Live Mock Interview Simulation
                </span>
                <span className="text-xs font-semibold px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                  Flipkart SDE-1 Round
                </span>
              </div>
              <div className="text-xs text-slate-500 flex items-center gap-3">
                <span>Question <strong className="text-slate-900 dark:text-white">2 of 4</strong></span>
                <span className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-mono border border-slate-200 dark:border-slate-700">12:45 remaining</span>
              </div>
            </div>

            {/* Preview Content Grid */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5 pt-6">
              {/* AI Question & Speech Transcript */}
              <div className="md:col-span-2 space-y-4">
                <div className="p-4 rounded-xl bg-blue-50/60 dark:bg-blue-950/50 border border-blue-100 dark:border-blue-800/60">
                  <div className="flex items-center gap-2 text-xs font-semibold text-blue-700 mb-2">
                    <BrandIcon size={18} glow={false} />
                    <span>AI Interviewer Question</span>
                  </div>
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100 leading-relaxed">
                    "In your resume, you highlighted a distributed e-commerce backend built with Node.js and MongoDB. How did you handle concurrent inventory deductions during flash sales to prevent overselling?"
                  </p>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                  <div className="flex items-center justify-between text-xs text-slate-500 mb-2">
                    <span className="flex items-center gap-1.5 text-blue-600 font-semibold">
                      <Mic className="w-3.5 h-3.5 text-red-600 animate-pulse" />
                      Live Candidate Speech
                    </span>
                    <span className="text-[10px] text-slate-400 font-mono">Web Speech STT</span>
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300 italic leading-relaxed">
                    "We used atomic conditional operations in MongoDB with $inc and $gte guards. At scale, we placed Redis queues in front and applied distributed locks using Redlock to serialize inventory decrements..."
                  </p>
                </div>
              </div>

              {/* Local Camera Mirror Preview */}
              <div className="relative rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex flex-col items-center justify-center p-6 text-center">
                <div className="w-14 h-14 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-blue-600 dark:text-blue-400 mb-3 shadow-xs">
                  <Camera className="w-7 h-7 text-blue-600" />
                </div>
                <p className="text-xs font-semibold text-slate-900 dark:text-white">Local Camera Mirror</p>
                <p className="text-[11px] text-slate-500 mt-0.5">Private client-side stream</p>

                <div className="mt-4 flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[10px] font-semibold">
                    Camera Active
                  </span>
                  <span className="px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-[10px] font-semibold">
                    Mic Connected
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 3. How It Works (3 Clear Steps) */}
      <section id="how-it-works" className="py-20 max-w-5xl mx-auto px-4 sm:px-6">
        <div className="text-center max-w-xl mx-auto mb-14">
          <span className="text-xs font-bold text-blue-600 uppercase tracking-wider">
            Clear 3-Step Methodology
          </span>
          <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-950 dark:text-white mt-1 mb-3">
            How InterviewBro Works
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            A structured preparation routine designed to build authentic technical fluency and eliminate placement anxiety.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="p-6 rounded-2xl bg-white dark:bg-[#0C0E18]/80 dark:backdrop-blur-md border border-slate-200 dark:border-white/[0.08] shadow-xs hover:shadow-lg hover:border-violet-400/40 dark:hover:border-violet-500/40 hover:-translate-y-0.5 transition-all flex flex-col justify-between">
            <div>
              <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 flex items-center justify-center text-blue-700 dark:text-blue-300 font-bold text-sm mb-4">
                01
              </div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white mb-2">Configure Your Target</h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Choose your target company track (TCS, Infosys, Amazon, Flipkart, Startups), select your role specialization, and paste a job description or your resume.
              </p>
            </div>
          </div>

          <div className="p-6 rounded-2xl bg-white dark:bg-[#0C0E18]/80 dark:backdrop-blur-md border border-slate-200 dark:border-white/[0.08] shadow-xs hover:shadow-lg hover:border-violet-400/40 dark:hover:border-violet-500/40 hover:-translate-y-0.5 transition-all flex flex-col justify-between">
            <div>
              <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 flex items-center justify-center text-blue-700 dark:text-blue-300 font-bold text-sm mb-4">
                02
              </div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white mb-2">Practice In Real Time</h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Answer realistic questions under timed conditions. Speak naturally via your microphone or type your responses. The AI interviewer adapts with technical follow-up questions.
              </p>
            </div>
          </div>

          <div className="p-6 rounded-2xl bg-white dark:bg-[#0C0E18]/80 dark:backdrop-blur-md border border-slate-200 dark:border-white/[0.08] shadow-xs hover:shadow-lg hover:border-violet-400/40 dark:hover:border-violet-500/40 hover:-translate-y-0.5 transition-all flex flex-col justify-between">
            <div>
              <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 flex items-center justify-center text-blue-700 dark:text-blue-300 font-bold text-sm mb-4">
                03
              </div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white mb-2">Review STAR Feedback</h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Receive an immediate evaluation report grading technical correctness, communication structure, and depth, complete with suggested model answers.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 4. Company Placement Tracks */}
      <section id="company-tracks" className="py-16 bg-slate-50 dark:bg-slate-900/60 border-y border-slate-200 dark:border-slate-800">
        <div className="max-w-5xl mx-auto px-4 sm:px-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-10">
            <div>
              <span className="text-xs font-bold text-blue-600 uppercase tracking-wider">
                Recruitment Blueprints
              </span>
              <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-950 dark:text-white mt-1">
                Engineered for Real Hiring Patterns
              </h2>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 max-w-sm">
              Questions calibrated to real candidate interview rounds across services, product companies, and fast-growing startups.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {COMPANY_PRESETS.slice(0, 8).map((preset) => (
              <div
                key={preset.id}
                onClick={onStartPracticing}
                className="p-4 rounded-xl bg-white dark:bg-[#0C0E18]/80 dark:backdrop-blur-md border border-slate-200 dark:border-white/[0.08] hover:border-violet-500 dark:hover:border-violet-500/60 hover:shadow-lg hover:-translate-y-0.5 cursor-pointer transition-all group"
              >
                <div className="flex items-center justify-between mb-3">
                  <CompanyBadge name={preset.name} code={preset.code} companyId={preset.id} size="sm" showCategory={false} />
                  <span className="text-[10px] uppercase font-bold text-slate-600 dark:text-slate-400">
                    {preset.category}
                  </span>
                </div>
                <h3 className="text-xs font-bold text-slate-900 dark:text-white group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                  {preset.name}
                </h3>
                <p className="text-[11px] text-slate-500 mt-1 line-clamp-2">
                  {preset.tagline}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 5. Frequently Asked Questions */}
      <section id="faq" className="py-20 max-w-3xl mx-auto px-4 sm:px-6">
        <div className="text-center mb-12">
          <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-950 dark:text-white mb-2">
            Frequently Asked Questions
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            Straightforward answers about our practice tools, evaluation rubrics, and privacy architecture.
          </p>
        </div>

        <div className="space-y-3">
          {faqs.map((faq, idx) => (
            <div
              key={idx}
              className="rounded-2xl bg-white dark:bg-[#0C0E18]/80 dark:backdrop-blur-md border border-slate-200 dark:border-white/[0.08] shadow-xs overflow-hidden transition-colors hover:border-violet-300/60 dark:hover:border-violet-500/30"
            >
              <button
                onClick={() => setOpenFaq(openFaq === idx ? null : idx)}
                className="w-full p-4 sm:p-5 min-h-[48px] text-left text-xs sm:text-sm font-semibold text-slate-900 dark:text-white flex items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-white/[0.03] transition-colors"
              >
                <span>{faq.q}</span>
                <ChevronRight className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-150 ${openFaq === idx ? 'rotate-90' : ''}`} />
              </button>
              {openFaq === idx && (
                <div className="px-4 pb-5 sm:px-5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed border-t border-slate-100 dark:border-slate-800 pt-3">
                  {faq.a}
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* 6. Bottom CTA Strip */}
      <section className="preserve-dark py-16 bg-[#0A2540] text-white border-t border-slate-200 dark:border-slate-800">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 text-center space-y-5">
          <h2 className="text-2xl sm:text-4xl font-extrabold text-white">
            Ready to Ace Your Next Technical Interview?
          </h2>
          <p className="text-xs sm:text-sm text-slate-300 max-w-lg mx-auto">
            Take your first full-length mock session in under two minutes. No credit card required.
          </p>
          <div>
            <button
              onClick={onStartPracticing}
              className="btn-primary text-sm py-3 px-8 bg-[#DC2626] hover:bg-[#B91C1C] text-white shadow-xl shadow-red-950/40"
            >
              <span>Start Free Interview</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </section>

      {/* 7. Footer */}
      <footer className="py-10 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs text-slate-500 dark:text-slate-400">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <span className="font-bold text-slate-900 dark:text-white">INTERVIEW <span className="text-[#DC2626]">BRO</span> AI</span>
            <span>• Practice Smarter • Get Hired</span>
          </div>

          <div className="flex items-center gap-6">
            <button
              onClick={() => window.dispatchEvent(new CustomEvent('open_feedback_modal'))}
              className="text-slate-600 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:underline font-semibold"
            >
              Share Feedback
            </button>
            <button onClick={() => onNavigate('privacy-center')} className="hover:text-blue-600 transition-colors">
              Privacy Center
            </button>
            <button onClick={() => onNavigate('legal:terms')} className="hover:text-blue-600 transition-colors">
              Terms of Service
            </button>
            <button onClick={() => onNavigate('legal:privacy')} className="hover:text-blue-600 transition-colors">
              DPDP Compliance
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};
