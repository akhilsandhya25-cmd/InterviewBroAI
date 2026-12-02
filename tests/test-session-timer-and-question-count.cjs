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

async function runTests() {
  console.log('================================================================');
  console.log('TESTING QUESTION COUNTS (1-30), TIMERS, MODES & PACING SUMMARY');
  console.log('================================================================\n');

  // Polyfill browser globals minimally for client service imports
  global.localStorage = {
    store: {},
    getItem(k) { return this.store[k] ?? null; },
    setItem(k, v) { this.store[k] = String(v); },
    removeItem(k) { delete this.store[k]; }
  };
  global.window = global.window || {
    dispatchEvent: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    location: { hostname: 'localhost' }
  };

  const timing = loadTsModule('client/src/utils/interviewTiming.ts');
  const clientApiMod = loadTsModule('client/src/services/api.ts');
  const { api } = clientApiMod;
  const { geminiService } = await import('../api/_lib/gemini.js');
  const { generateInterviewBlueprint } = await import('../api/_lib/adaptiveInterviewEngine.js');

  let passed = 0;
  let total = 0;

  async function test(name, fn) {
    total++;
    try {
      await fn();
      console.log(`✅ PASS [${total}] ${name}`);
      passed++;
    } catch (err) {
      console.error(`❌ FAIL [${total}] ${name}`);
      console.error(err);
      process.exitCode = 1;
    }
  }

  // 1. Defaults & Constants
  await test('Default question count is 5, presets are [5, 10, 15], custom range 1..30', () => {
    assert.strictEqual(timing.DEFAULT_QUESTION_COUNT, 5);
    assert.deepStrictEqual(Array.from(timing.QUESTION_COUNT_PRESETS), [5, 10, 15]);
    assert.strictEqual(timing.MIN_CUSTOM_QUESTIONS, 1);
    assert.strictEqual(timing.MAX_CUSTOM_QUESTIONS, 30);
    assert.strictEqual(timing.TARGET_ANSWER_SECONDS, 90);
    assert.strictEqual(timing.PRESSURE_WARNING_SECONDS, 120);
  });

  // 2. Custom Question Count Validation
  await test('Custom question count validates 1-30 with friendly messages outside range', () => {
    for (const validVal of ['1', '5', '15', '30']) {
      const res = timing.validateCustomQuestionCount(validVal);
      assert.strictEqual(res.valid, true, `Expected ${validVal} to be valid`);
      assert.strictEqual(res.count, Number(validVal));
    }

    for (const invalidVal of ['', '  ', '0', '-2', '31', '99', '4.5', 'abc']) {
      const res = timing.validateCustomQuestionCount(invalidVal);
      assert.strictEqual(res.valid, false, `Expected "${invalidVal}" to be invalid`);
      assert.strictEqual(res.count, null);
      assert.ok(res.message && res.message.length > 10, 'Expected friendly validation message');
    }
  });

  // 3. Time Formatting
  await test('formatTimeMMSS formats 0:00, 0:01, 1:30, 2:00, 2:40 accurately', () => {
    assert.strictEqual(timing.formatTimeMMSS(0), '0:00');
    assert.strictEqual(timing.formatTimeMMSS(1), '0:01');
    assert.strictEqual(timing.formatTimeMMSS(90), '1:30');
    assert.strictEqual(timing.formatTimeMMSS(120), '2:00');
    assert.strictEqual(timing.formatTimeMMSS(160), '2:40');
    assert.strictEqual(timing.formatTimeMMSS(725), '12:05');
  });

  // 4. Friendly Target Classification
  await test('classifyAnswerTiming marks too short, good pace, and a bit long accurately', () => {
    const tooShort = timing.classifyAnswerTiming(15, true);
    assert.strictEqual(tooShort.verdict, 'too_short');
    assert.strictEqual(tooShort.label, 'Too short');
    assert.ok(tooShort.friendlyMessage.includes('You took 0:15, aim for about 1:30'));

    const goodAtTarget = timing.classifyAnswerTiming(90, true);
    assert.strictEqual(goodAtTarget.verdict, 'good');
    assert.strictEqual(goodAtTarget.label, 'Good pace');
    assert.ok(goodAtTarget.friendlyMessage.includes('You took 1:30, aim for about 1:30'));

    const goodAtBoundary = timing.classifyAnswerTiming(120, true);
    assert.strictEqual(goodAtBoundary.verdict, 'good');

    const tooLong = timing.classifyAnswerTiming(160, true);
    assert.strictEqual(tooLong.verdict, 'a_bit_long');
    assert.strictEqual(tooLong.label, 'A bit long');
    assert.ok(tooLong.friendlyMessage.includes('You took 2:40, aim for about 1:30'));

    const unanswered = timing.classifyAnswerTiming(undefined, false);
    assert.strictEqual(unanswered.verdict, 'unanswered');
    assert.strictEqual(unanswered.formattedTime, '—');
  });

  // 5. Session Average Calculation
  await test('buildSessionTimingSummary computes average answer time and preserves mode', () => {
    const sampleQuestions = [
      { id: 'q1', candidateAnswer: 'Answer 1', timeTakenSeconds: 60 },
      { id: 'q2', candidateAnswer: 'Answer 2', timeTakenSeconds: 160 },
      { id: 'q3', candidateAnswer: 'Answer 3', timeTakenSeconds: 80 },
      { id: 'q4', candidateAnswer: '', timeTakenSeconds: undefined }
    ];
    const summary = timing.buildSessionTimingSummary(sampleQuestions, 'pressure');
    assert.strictEqual(summary.answeredTimedCount, 3);
    assert.strictEqual(summary.totalSeconds, 300);
    assert.strictEqual(summary.averageSeconds, 100);
    assert.strictEqual(summary.targetSeconds, 90);
    assert.strictEqual(summary.timerMode, 'pressure');
    assert.strictEqual(timing.formatTimeMMSS(summary.averageSeconds), '1:40');
  });

  // 6. Instant Question Generation 1 to 30 Questions
  await test('Client getInstantInitialQuestions generates 1, 5, 10, 15, and 30 distinct questions', () => {
    for (const count of [1, 5, 10, 15, 30]) {
      const qs = api.getInstantInitialQuestions({
        role: 'Software Engineer',
        experienceLevel: 'fresher',
        interviewType: 'mixed',
        companyName: 'Google',
        companyCategory: 'FAANG / MNC',
        difficulty: 'intermediate',
        durationMinutes: count * 2,
        questionCount: count,
        language: 'English',
        timerMode: 'relaxed'
      });
      assert.strictEqual(qs.length, count, `Expected ${count} questions, got ${qs.length}`);
      const uniqueTexts = new Set(qs.map(q => q.questionText));
      assert.strictEqual(uniqueTexts.size, count, `Expected ${count} unique questions`);
    }
  });

  // 7. Academic Question Generation up to 30 Questions
  await test('Client getInstantInitialQuestions supports 30 questions in academic mode without crashing', () => {
    const qs = api.getInstantInitialQuestions({
      role: 'B.Com Accounting',
      experienceLevel: 'student',
      interviewType: 'technical',
      companyName: 'University Board',
      companyCategory: 'Academic Preparation',
      difficulty: 'beginner',
      durationMinutes: 60,
      questionCount: 30,
      language: 'English',
      isAcademic: true,
      educationLevel: 'undergraduate',
      academicStream: 'commerce'
    });
    assert.strictEqual(qs.length, 30);
  });

  // 8. Blueprint Support for 1..30 Questions (Client & Backend)
  await test('Client and Backend interview blueprints allow 1 to 30 questions (no clamp at 10)', () => {
    const clientBp = api.getInterviewBlueprint({
      role: 'Software Engineer',
      questionCount: 25,
      difficulty: 'intermediate'
    });
    assert.strictEqual(clientBp.totalTargetQuestions, 25);
    assert.strictEqual(clientBp.difficultyProgression.length, 25);

    const backendBp = generateInterviewBlueprint({
      role: 'Software Engineer',
      questionCount: 30,
      difficulty: 'intermediate'
    });
    assert.strictEqual(backendBp.totalTargetQuestions, 30);
    assert.strictEqual(backendBp.difficultyProgression.length, 30);
  });

  // 9. Comprehensive Report preserves per-question timeTakenSeconds & timingSummary
  await test('Backend generateComprehensiveReport preserves timeTakenSeconds and timingSummary', async () => {
    const qs = [
      {
        id: 'q-1',
        orderIndex: 0,
        questionText: 'Tell me about yourself and a project you built.',
        category: 'hr',
        candidateAnswer: 'I built a full-stack React and Node.js analytics app for campus placements.',
        answerSource: 'spoken',
        timeTakenSeconds: 85
      },
      {
        id: 'q-2',
        orderIndex: 1,
        questionText: 'How does indexing improve database read performance?',
        category: 'technical',
        candidateAnswer: 'B-tree indexes let the database locate rows in logarithmic time instead of scanning every page.',
        answerSource: 'spoken',
        timeTakenSeconds: 155
      }
    ];

    const report = await geminiService.generateComprehensiveReport(
      qs,
      { role: 'Software Engineer', companyName: 'Google', interviewType: 'mixed', timerMode: 'pressure' },
      'Test Candidate'
    );

    assert.ok(Array.isArray(report.questionsEvaluated) && report.questionsEvaluated.length === 2);
    assert.strictEqual(report.questionsEvaluated[0].timeTakenSeconds, 85);
    assert.strictEqual(report.questionsEvaluated[1].timeTakenSeconds, 155);
    assert.ok(report.timingSummary, 'Expected timingSummary on generated report');
    assert.strictEqual(report.timingSummary.averageSeconds, 120);
    assert.strictEqual(report.timingSummary.timerMode, 'pressure');
    assert.strictEqual(report.timingSummary.targetSeconds, 90);
  });

  // 10. Verify api/index.js cap updates & InterviewSetup / InterviewRoom / FeedbackReport UI markers
  await test('Source sanity checks: api/index.js caps, Relaxed hidden timer, Pressure 2:00 orange threshold', () => {
    const apiIndexSrc = fs.readFileSync(path.resolve('api/index.js'), 'utf8');
    assert.ok(apiIndexSrc.includes('Math.min(30, Math.max(1'), 'api/index.js must allow up to 30 questions');
    assert.ok(apiIndexSrc.includes('.slice(0, 40)'), 'api/index.js /final-report must not truncate 30-question sessions at 15');

    const setupSrc = fs.readFileSync(path.resolve('client/src/pages/InterviewSetup.tsx'), 'utf8');
    assert.ok(setupSrc.includes('Relaxed Mode') && setupSrc.includes('Pressure Mode'), 'InterviewSetup must offer Relaxed and Pressure modes');
    assert.ok(setupSrc.includes('Custom'), 'InterviewSetup must include Custom question count option');

    const roomSrc = fs.readFileSync(path.resolve('client/src/pages/InterviewRoom.tsx'), 'utf8');
    const timerSrc = fs.readFileSync(path.resolve('client/src/components/CircularTimer.tsx'), 'utf8');
    assert.ok(roomSrc.includes('isPressureMode ?'), 'InterviewRoom must conditionally hide timer in Relaxed mode');
    assert.ok(roomSrc.includes('<CircularTimer'), 'InterviewRoom must render CircularTimer in Pressure mode');
    assert.ok(timerSrc.includes('PRESSURE_WARNING_SECONDS'), 'CircularTimer must apply Pressure mode 2:00 orange warning');
    assert.ok(timerSrc.includes('bg-orange-500') && timerSrc.includes('stroke-orange-500'), 'CircularTimer must change ring & pill color to orange when entering final 2 minutes');
  });

  console.log('\n================================================================');
  console.log(`SESSION TIMER & QUESTION COUNT SUITE SUMMARY: ${passed} / ${total} PASSED`);
  console.log('================================================================');
  if (passed !== total) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Test runner crashed:', err);
  process.exit(1);
});
