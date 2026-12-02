const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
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

function daysAgoIso(daysAgo) {
  const dt = new Date(2026, 11, 1 - daysAgo, 14, 0, 0);
  return dt.toISOString();
}

async function runTests() {
  console.log('==========================================================');
  console.log('UI/UX REDESIGN: THEME, STREAKS, TIMER & SHARE CARD TESTS');
  console.log('==========================================================\n');

  let passed = 0;
  let total = 0;

  function test(name, fn) {
    total++;
    try {
      fn();
      console.log(`✅ PASS [${total}] ${name}`);
      passed++;
    } catch (err) {
      console.error(`❌ FAIL [${total}] ${name}`);
      console.error(err);
      process.exitCode = 1;
    }
  }

  // 1. Dark Mode Default via theme-init.js
  test('theme-init.js defaults to dark class when no preference stored, honors light override', () => {
    const scriptCode = fs.readFileSync(path.resolve('client/public/theme-init.js'), 'utf8');

    const runInit = (storedTheme, prefersDark) => {
      const classes = new Set();
      const sandbox = {
        localStorage: { getItem: () => storedTheme },
        window: { matchMedia: () => ({ matches: prefersDark }) },
        document: {
          documentElement: {
            classList: {
              add: (c) => classes.add(c),
              remove: (c) => classes.delete(c),
            },
            style: {},
          },
        },
      };
      vm.runInNewContext(scriptCode, sandbox);
      return {
        hasDarkClass: classes.has('dark'),
        colorScheme: sandbox.document.documentElement.style.colorScheme,
      };
    };

    // Unset -> dark by default even if OS prefers light
    assert.deepStrictEqual(runInit(null, false), { hasDarkClass: true, colorScheme: 'dark' });
    // Explicit dark -> dark
    assert.deepStrictEqual(runInit('dark', false), { hasDarkClass: true, colorScheme: 'dark' });
    // Explicit light -> light
    assert.deepStrictEqual(runInit('light', true), { hasDarkClass: false, colorScheme: 'light' });
  });

  // 2. ThemeContext default checks
  test('ThemeContext.tsx defaults theme to dark and indigo dark tokens are present in CSS', () => {
    const themeCtx = fs.readFileSync(path.resolve('client/src/context/ThemeContext.tsx'), 'utf8');
    assert.ok(themeCtx.includes("return 'dark';"), 'ThemeContext should default to dark');
    assert.ok(themeCtx.includes("theme: 'dark'"), 'defaultThemeContext should default to dark');

    const indexCss = fs.readFileSync(path.resolve('client/src/index.css'), 'utf8');
    assert.ok(indexCss.includes('--paper: #070B14;'), 'Dark theme should use deep charcoal/navy --paper');
    assert.ok(indexCss.includes('--accent: #4F46E5;'), 'Brand accent should use indigo #4F46E5');
  });

  // 3. Authentic Progress & Streak Metrics (zero fabrication)
  const metrics = loadTsModule('client/src/utils/progressMetrics.ts');
  const referenceNow = new Date(2026, 11, 1, 18, 0, 0);

  test('calculatePracticeStreak computes 0 for empty or in-progress-only sessions', () => {
    const empty = metrics.calculatePracticeStreak([], referenceNow);
    assert.strictEqual(empty.currentStreak, 0);
    assert.strictEqual(empty.longestStreak, 0);

    const incomplete = metrics.calculatePracticeStreak(
      [{ id: 's1', status: 'in_progress', startedAt: daysAgoIso(0), questions: [] }],
      referenceNow
    );
    assert.strictEqual(incomplete.currentStreak, 0);
  });

  test('calculatePracticeStreak counts consecutive days accurately and breaks on gaps', () => {
    const streak3 = metrics.calculatePracticeStreak(
      [
        { id: 's1', status: 'completed', completedAt: daysAgoIso(0), questions: [] },
        { id: 's2', status: 'completed', completedAt: daysAgoIso(1), questions: [] },
        { id: 's3', status: 'completed', completedAt: daysAgoIso(2), questions: [] },
      ],
      referenceNow
    );
    assert.strictEqual(streak3.currentStreak, 3);
    assert.strictEqual(streak3.longestStreak, 3);
    assert.strictEqual(streak3.practicedToday, true);

    const broken = metrics.calculatePracticeStreak(
      [
        { id: 's1', status: 'completed', completedAt: daysAgoIso(3), questions: [] },
        { id: 's2', status: 'completed', completedAt: daysAgoIso(4), questions: [] },
      ],
      referenceNow
    );
    assert.strictEqual(broken.currentStreak, 0);
    assert.strictEqual(broken.longestStreak, 2);
  });

  test('calculateGenuineImprovement never fabricates deltas with fewer than 2 scored reports', () => {
    const zero = metrics.calculateGenuineImprovement([]);
    assert.strictEqual(zero.hasComparison, false);
    assert.strictEqual(zero.delta, null);

    const one = metrics.calculateGenuineImprovement([
      { id: 'r1', overallScore: 72, createdAt: daysAgoIso(1) },
      { id: 'r2', overallScore: null, createdAt: daysAgoIso(0) },
    ]);
    assert.strictEqual(one.hasComparison, false);
    assert.strictEqual(one.latestScore, 72);
    assert.strictEqual(one.evaluatedCount, 1);

    const two = metrics.calculateGenuineImprovement([
      { id: 'r1', overallScore: 70, createdAt: daysAgoIso(1) },
      { id: 'r2', overallScore: 81, createdAt: daysAgoIso(0) },
    ]);
    assert.strictEqual(two.hasComparison, true);
    assert.strictEqual(two.previousScore, 70);
    assert.strictEqual(two.latestScore, 81);
    assert.strictEqual(two.delta, 11);
  });

  // 4. Component structural guarantees
  test('One-Tap Setup, CircularTimer orange final-2m, and Privacy-Safe Share Card checks', () => {
    const setupSrc = fs.readFileSync(path.resolve('client/src/pages/InterviewSetup.tsx'), 'utf8');
    assert.ok(setupSrc.includes('One-Tap Start'), 'InterviewSetup should render One-Tap Start card');
    assert.ok(setupSrc.includes('handleStartInterview({ questionCount: DEFAULT_QUESTION_COUNT })'), 'One-tap button must start default 5-question interview');

    const timerSrc = fs.readFileSync(path.resolve('client/src/components/CircularTimer.tsx'), 'utf8');
    assert.ok(timerSrc.includes('PRESSURE_QUESTION_BUDGET_SECONDS = 180'), 'Pressure countdown budget should leave headroom before final 2 minutes');
    assert.ok(timerSrc.includes('remainingSeconds <= warningRemainingSeconds'), 'Turns orange at final 2 minutes remaining');
    assert.ok(timerSrc.includes('No cutoff'), 'Never auto-cuts off past budget');

    const shareSrc = fs.readFileSync(path.resolve('client/src/components/ShareResultsCard.tsx'), 'utf8');
    assert.ok(!shareSrc.includes('user.email') && !shareSrc.includes('user?.email') && !shareSrc.includes('sessionId'), 'ShareResultsCard must not reference user email or internal session IDs');
    assert.ok(!shareSrc.includes('candidateAnswer'), 'ShareResultsCard must not leak private transcript answers');
    assert.ok(shareSrc.includes("setShareStatus('failed')"), 'Must honestly handle clipboard/share rejection');

    const appSrc = fs.readFileSync(path.resolve('client/src/App.tsx'), 'utf8');
    const cssSrc = fs.readFileSync(path.resolve('client/src/index.css'), 'utf8');
    assert.ok(appSrc.includes('page-transition-enter') && appSrc.includes('page-route-indicator'), 'App.tsx must apply route transition classes on page changes');
    assert.ok(cssSrc.includes('@keyframes pageEnter') && cssSrc.includes('prefers-reduced-motion: reduce'), 'index.css must define pageEnter animation and reduced-motion guard');

    const settingsSrc = fs.readFileSync(path.resolve('client/src/pages/SettingsPage.tsx'), 'utf8');
    assert.ok(!settingsSrc.includes('AI Engine & Backend Architecture'), 'SettingsPage must not expose AI Engine & Backend Architecture');
    assert.ok(!settingsSrc.includes('Authentication & Database Provider'), 'SettingsPage must not expose Authentication & Database Provider');
    assert.ok(settingsSrc.includes('INTERVIEWER_VOICES'), 'SettingsPage must preload curated interviewer voices');

    const speechMod = loadTsModule('client/src/services/speech.ts');
    assert.strictEqual(speechMod.INTERVIEWER_VOICES.length, 5, 'Should offer 5 interviewer voice personas');
    const women = speechMod.INTERVIEWER_VOICES.filter((v) => v.gender === 'woman');
    const men = speechMod.INTERVIEWER_VOICES.filter((v) => v.gender === 'man');
    assert.ok(women.length >= 2 && men.length >= 2, 'Voice personas must include both women and men');
  });

  console.log(`\nSummary: ${passed}/${total} UI redesign assertions passed.`);
}

runTests().catch((e) => {
  console.error(e);
  process.exit(1);
});
