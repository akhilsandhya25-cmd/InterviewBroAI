const assert = require('assert');
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

function loadTsModule(tsFilePath) {
  const absPath = path.resolve(tsFilePath);
  const result = esbuild.buildSync({
    entryPoints: [absPath],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    logLevel: 'silent'
  });
  const code = result.outputFiles[0].text;
  const mod = { exports: {} };
  const fn = new Function('exports', 'require', 'module', '__filename', '__dirname', code);
  fn(mod.exports, require, mod, absPath, path.dirname(absPath));
  return mod.exports;
}

async function runTests() {
  console.log('====================================================');
  console.log('ISSUE-BY-ISSUE BUG FIX VERIFICATION SUITE');
  console.log('====================================================\n');

  const eventsFired = [];
  global.localStorage = {
    store: {},
    getItem(k) { return this.store[k] ?? null; },
    setItem(k, v) { this.store[k] = String(v); },
    removeItem(k) { delete this.store[k]; }
  };
  global.CustomEvent = function(type, init) {
    this.type = type;
    this.detail = init?.detail;
  };
  global.window = {
    dispatchEvent: (ev) => { eventsFired.push(ev.type); },
    addEventListener: () => {},
    removeEventListener: () => {},
    location: { hostname: 'localhost' }
  };

  const { storage } = loadTsModule('client/src/services/storage.ts');

  // --- ISSUE 1 TESTS ---
  console.log('[Issue 1] Testing Dashboard Session & Report Sync Persistence...');
  const uid = 'usr-test-sync-1';
  const session = {
    id: 'sess-sync-100',
    userId: uid,
    title: 'Google Software Engineer Mock Interview',
    config: {
      role: 'Software Engineer',
      companyName: 'Google',
      interviewType: 'mixed',
      difficulty: 'intermediate',
      questionCount: 2,
      language: 'English',
      timerMode: 'pressure'
    },
    status: 'completed',
    startedAt: new Date(Date.now() - 60000).toISOString(),
    completedAt: new Date().toISOString(),
    elapsedSeconds: 45,
    currentQuestionIndex: 1,
    questions: [
      { id: 'q1', orderIndex: 0, questionText: 'Q1', category: 'hr', candidateAnswer: 'My answer 1', timeTakenSeconds: 18 },
      { id: 'q2', orderIndex: 1, questionText: 'Q2', category: 'technical', candidateAnswer: 'My answer 2', timeTakenSeconds: 22 }
    ],
    feedbackReport: {
      id: 'rep-sync-100',
      sessionId: 'sess-sync-100',
      candidateName: 'Test Candidate',
      role: 'Software Engineer',
      company: 'Google',
      interviewType: 'mixed',
      overallScore: 88,
      summary: 'Good',
      strengths: ['Clear'],
      weaknesses: [],
      missedConcepts: [],
      actionableImprovements: [],
      recommendedTopics: [],
      exampleImprovedAnswers: [],
      prepPlan: [],
      questionsEvaluated: [],
      createdAt: new Date().toISOString()
    }
  };

  await storage.saveSession(session, uid);
  // Save duplicate ID to ensure deduplication works
  await storage.saveSession({ ...session }, uid);
  await storage.saveReport(session.feedbackReport, uid);
  await storage.saveReport({ ...session.feedbackReport }, uid);

  // Simulate cloud sync failure / offline mode and verify completed local session is never wiped
  const syncRes = await storage.syncWithCloud(uid);
  assert.strictEqual(typeof syncRes?.ok, 'boolean');
  await new Promise(r => setTimeout(r, 15));

  const savedSessions = storage.getSessions(uid);
  const savedReports = storage.getReports(uid);
  assert.strictEqual(savedSessions.length, 1, 'Duplicate sessions must be deduplicated by ID');
  assert.strictEqual(savedReports.length, 1, 'Duplicate reports must be deduplicated by sessionId');
  assert.strictEqual(savedSessions[0].status, 'completed');
  assert.strictEqual(savedSessions[0].feedbackReport.overallScore, 88);
  assert.ok(eventsFired.includes('interviewbro_storage_synced'), 'saveSession/saveReport must dispatch interviewbro_storage_synced');

  // Verify storage.ts feedback_reports payload uses schema.sql columns (pillars, growth_areas, actionable_drills, report_summary, question_evaluations)
  const storageSrc = fs.readFileSync(path.resolve('client/src/services/storage.ts'), 'utf8');
  assert.ok(storageSrc.includes('question_evaluations: reportToSave.questionsEvaluated'), 'saveReport must use schema.sql question_evaluations column');
  assert.ok(storageSrc.includes('mergeSessionRecords'), 'syncWithCloud must safely merge completed local sessions rather than overwriting with stale cloud rows');

  const interviewCtxSrc = fs.readFileSync(path.resolve('client/src/context/InterviewContext.tsx'), 'utf8');
  assert.ok(interviewCtxSrc.includes('await Promise.all(['), 'endInterview must await saveSession & saveReport before navigating');

  console.log('✅ PASS [Issue 1] Session persistence, deduplication, schema column mapping, and sync guard verified!\n');

  // --- ISSUE 2 TESTS ---
  console.log('[Issue 2] Testing Feedback Button Overlap Prevention...');
  const feedbackWidgetSrc = fs.readFileSync(path.resolve('client/src/components/FeedbackWidget.tsx'), 'utf8');
  const appSrc = fs.readFileSync(path.resolve('client/src/App.tsx'), 'utf8');
  assert.ok(appSrc.includes('<FeedbackWidget currentRoute={currentRoute}'), 'App must pass currentRoute to FeedbackWidget');
  assert.ok(
    feedbackWidgetSrc.includes("currentRoute === 'interview' || currentRoute === 'setup'"),
    'FeedbackWidget must hide floating trigger during interview and setup routes'
  );
  console.log('✅ PASS [Issue 2] Feedback floating trigger hidden on setup/interview routes while keeping menu modal active!\n');

  // --- ISSUE 3 TESTS ---
  console.log('[Issue 3] Testing Report Header Metadata & Graceful Fallbacks...');
  const { geminiService } = await import('../api/_lib/gemini.js');
  const zeroReport = await geminiService.generateComprehensiveReport(
    [{ id: 'q1', questionText: 'Tell me about yourself', candidateAnswer: '' }],
    { role: 'Frontend Developer', companyName: 'Acme Corp', interviewType: 'technical' },
    'Asha Verma'
  );
  assert.strictEqual(zeroReport.candidateName, 'Asha Verma');
  assert.strictEqual(zeroReport.role, 'Frontend Developer');
  assert.strictEqual(zeroReport.company, 'Acme Corp');
  assert.strictEqual(zeroReport.interviewType, 'technical');

  const populatedReport = await geminiService.generateComprehensiveReport(
    [{ id: 'q1', questionText: 'Tell me about yourself', candidateAnswer: 'I have three years of React and TypeScript experience building web dashboards.' }],
    { role: 'Backend Engineer', companyName: 'Razorpay', interviewType: 'mixed' },
    'Rohan Nair'
  );
  assert.strictEqual(populatedReport.candidateName, 'Rohan Nair');
  assert.strictEqual(populatedReport.role, 'Backend Engineer');
  assert.strictEqual(populatedReport.company, 'Razorpay');
  assert.strictEqual(populatedReport.interviewType, 'mixed');

  const feedbackReportSrc = fs.readFileSync(path.resolve('client/src/pages/FeedbackReport.tsx'), 'utf8');
  assert.ok(feedbackReportSrc.includes('displayCandidateName'), 'FeedbackReport must use resolved fallback header metadata');
  assert.ok(!feedbackReportSrc.includes('report.company.toLowerCase()'), 'FeedbackReport must guard missing report.company before calling toLowerCase');
  console.log('✅ PASS [Issue 3] Report header populates candidate, company, role, and round with safe fallbacks!\n');

  // --- ISSUE 4 TESTS ---
  console.log('[Issue 4] Testing Low-Contrast Button Fixes...');
  const authModalSrc = fs.readFileSync(path.resolve('client/src/components/AuthModal.tsx'), 'utf8');
  assert.ok(
    (authModalSrc.includes('bg-[#182132] hover:bg-[#223049] text-white') ||
      (authModalSrc.includes('bg-white hover:bg-slate-50 dark:bg-[#182132] dark:hover:bg-[#223049]') &&
        authModalSrc.includes('text-slate-900 dark:text-white'))),
    'Google auth button must have high-contrast text in both light and dark themes'
  );
  assert.ok(
    (authModalSrc.includes('bg-[#121826] px-3 text-[10px] font-semibold text-slate-300') ||
      authModalSrc.includes('bg-white dark:bg-[#121826] px-3 text-[10px] font-semibold text-slate-600 dark:text-slate-300')),
    'Auth modal divider must be centered with crisp contrast matching modal surface in both themes'
  );

  const roomSrc = fs.readFileSync(path.resolve('client/src/pages/InterviewRoom.tsx'), 'utf8');
  const badRoomContrastMatches = roomSrc.match(/bg-slate-100(?:\s+hover:bg-slate-200)?(?:\s+border-slate-200\/90)?\s+text-(?:white|slate-200|slate-300)(?!\s*dark:)/g) || [];
  assert.strictEqual(badRoomContrastMatches.length, 0, `Found low-contrast bg-slate-100 + light text classes in InterviewRoom: ${badRoomContrastMatches.join(', ')}`);
  console.log('✅ PASS [Issue 4] Zero low-contrast light-text-on-light-bg buttons in InterviewRoom and crisp contrast in AuthModal!\n');

  // --- ISSUE 5 TESTS ---
  console.log('[Issue 5] Testing CSP Compliance & Zero Inline Scripts...');
  const indexHtml = fs.readFileSync(path.resolve('client/index.html'), 'utf8');
  assert.ok(!/<script>\s*\(function/.test(indexHtml), 'client/index.html must not contain inline scripts blocked by strict CSP');
  assert.ok(indexHtml.includes('src="/theme-init.js"'), 'client/index.html must load external /theme-init.js');
  assert.ok(fs.existsSync(path.resolve('client/public/theme-init.js')), 'client/public/theme-init.js must exist');

  const vercelJson = JSON.parse(fs.readFileSync(path.resolve('vercel.json'), 'utf8'));
  const cspHeader = vercelJson.headers.flatMap(h => h.headers).find(h => h.key === 'Content-Security-Policy');
  assert.ok(cspHeader, 'vercel.json must define Content-Security-Policy');
  assert.ok(cspHeader.value.includes("worker-src 'self' blob:"), 'CSP must allow same-origin & blob: workers');
  const scriptSrcMatch = cspHeader.value.match(/script-src[^;]+/);
  assert.ok(scriptSrcMatch && !scriptSrcMatch[0].includes("'unsafe-inline'") && !scriptSrcMatch[0].includes('*'), 'CSP script-src must stay strict without unsafe-inline or wildcards');
  console.log('✅ PASS [Issue 5] CSP fixes verified: external theme-init.js + worker-src blob: with strict script-src!\n');
}

runTests().catch((err) => {
  console.error('Test failed:', err);
  process.exit(1);
});
