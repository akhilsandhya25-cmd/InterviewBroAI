const assert = require('assert');

function invokeHandler(handler, { url, method = 'GET', headers = {}, body = null }) {
  return new Promise((resolve) => {
    const resHeaders = {};
    let statusCode = 200;
    let resBody = '';

    const req = {
      url,
      method,
      headers: { ...headers },
      socket: { remoteAddress: '127.0.0.1' },
      body,
      query: {},
      on(event, cb) {
        if (event === 'data' && body) {
          cb(typeof body === 'string' ? body : JSON.stringify(body));
        }
        if (event === 'end') {
          cb();
        }
      }
    };

    const res = {
      setHeader(name, val) {
        resHeaders[name.toLowerCase()] = val;
      },
      getHeader(name) {
        return resHeaders[name.toLowerCase()];
      },
      writeHead(code, head) {
        statusCode = code;
        if (head) {
          Object.entries(head).forEach(([k, v]) => {
            resHeaders[k.toLowerCase()] = v;
          });
        }
        return res;
      },
      status(code) {
        statusCode = code;
        return res;
      },
      json(data) {
        resHeaders['content-type'] = 'application/json';
        resBody = JSON.stringify(data);
        resolve({ statusCode, headers: resHeaders, body: data });
      },
      end(data) {
        if (data) resBody = data;
        let parsed = null;
        try {
          parsed = JSON.parse(resBody);
        } catch {
          parsed = resBody;
        }
        resolve({ statusCode, headers: resHeaders, body: parsed });
      }
    };

    handler(req, res).catch((err) => {
      resolve({ statusCode: 500, headers: resHeaders, body: { error: err.message } });
    });
  });
}

async function runFeedbackTests() {
  console.log('Testing /api/feedback in-memory integration...');
  const vercelHandler = (await import('../api/index.js')).default;
  let passed = 0;
  let failed = 0;

  // Test 1: Empty message rejected with 400
  try {
    const res = await invokeHandler(vercelHandler, {
      url: '/api/feedback',
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '10.0.0.1' },
      body: { rating: 5, category: 'General Thoughts', message: '   ' }
    });
    assert.strictEqual(res.statusCode, 400);
    assert.strictEqual(res.body.error, 'Missing Feedback Message');
    console.log('✅ PASS [Empty message rejected with HTTP 400]');
    passed++;
  } catch (err) {
    console.error('❌ FAIL [Empty message rejected]', err);
    failed++;
  }

  // Test 2: Valid feedback accepted with 200 and returns feedbackId
  try {
    const res = await invokeHandler(vercelHandler, {
      url: '/api/feedback',
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '10.0.0.2' },
      body: {
        rating: 5,
        category: 'Interview AI & Audio',
        message: 'The AI feedback was super fast and realistic!',
        name: 'Priya (College)',
        email: 'priya@example.com'
      }
    });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.success, true);
    assert(res.body.feedbackId, 'Should return feedbackId');
    console.log('✅ PASS [Valid feedback accepted, ID returned: ' + res.body.feedbackId + ']');
    passed++;
  } catch (err) {
    console.error('❌ FAIL [Valid feedback accepted]', err);
    failed++;
  }

  // Test 3: Clamped rating handled safely
  try {
    const res = await invokeHandler(vercelHandler, {
      url: '/api/feedback',
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '10.0.0.3' },
      body: {
        rating: 99,
        category: 'General Thoughts',
        message: 'Loved it so much!',
        name: 'Rahul'
      }
    });
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.success, true);
    console.log('✅ PASS [Clamped rating handled safely]');
    passed++;
  } catch (err) {
    console.error('❌ FAIL [Clamped rating]', err);
    failed++;
  }

  // Test 4: Rate limit protection
  try {
    const clientIp = '10.0.0.4';
    // Consume 5 requests allowed per minute
    for (let i = 0; i < 5; i++) {
      await invokeHandler(vercelHandler, {
        url: '/api/feedback',
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': clientIp },
        body: { rating: 5, category: 'General', message: `Test burst note ${i + 1}` }
      });
    }
    // 6th request from same IP should be blocked with 429
    const blockedRes = await invokeHandler(vercelHandler, {
      url: '/api/feedback',
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': clientIp },
      body: { rating: 5, category: 'General', message: 'Rate limit trigger' }
    });
    assert.strictEqual(blockedRes.statusCode, 429);
    console.log('✅ PASS [Rate limit enforced with HTTP 429]');
    passed++;
  } catch (err) {
    console.error('❌ FAIL [Rate limit enforcement]', err);
    failed++;
  }

  // Stub global.fetch so auth + Supabase requests are deterministic and isolated locally
  const originalFetch = global.fetch;
  global.fetch = async (url, init) => {
    const strUrl = String(url);
    if (strUrl.includes('/auth/v1/user')) {
      const authHeader = (init?.headers?.Authorization || init?.headers?.authorization || '');
      if (authHeader === 'Bearer token-user-a') {
        return new Response(JSON.stringify({ id: 'user-a-uuid', email: 'usera@example.com' }), { status: 200 });
      }
      if (authHeader === 'Bearer token-user-b') {
        return new Response(JSON.stringify({ id: 'user-b-uuid', email: 'userb@example.com' }), { status: 200 });
      }
      if (authHeader === 'Bearer token-admin') {
        return new Response(JSON.stringify({ id: 'admin-uuid', email: 'admin@example.com', app_metadata: { role: 'admin' } }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: 'invalid_token' }), { status: 401 });
    }
    if (strUrl.includes('/rest/v1/user_feedback')) {
      if ((init?.method || 'GET').toUpperCase() === 'GET') {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response('', { status: 201 });
    }
    return originalFetch(url, init);
  };

  try {
    // Test 5: Unauthenticated GET /api/feedback is rejected with 401
    try {
      const res = await invokeHandler(vercelHandler, {
        url: '/api/feedback',
        method: 'GET'
      });
      assert.strictEqual(res.statusCode, 401);
      assert.strictEqual(res.body.error, 'UNAUTHORIZED');
      console.log('✅ PASS [Unauthenticated GET /api/feedback rejected with HTTP 401]');
      passed++;
    } catch (err) {
      console.error('❌ FAIL [Unauthenticated GET /api/feedback]', err);
      failed++;
    }

    // Test 6: Unauthenticated DELETE /api/feedback is rejected with 401
    try {
      const res = await invokeHandler(vercelHandler, {
        url: '/api/feedback?id=fb-any-id',
        method: 'DELETE'
      });
      assert.strictEqual(res.statusCode, 401);
      assert.strictEqual(res.body.error, 'UNAUTHORIZED');
      console.log('✅ PASS [Unauthenticated DELETE /api/feedback rejected with HTTP 401]');
      passed++;
    } catch (err) {
      console.error('❌ FAIL [Unauthenticated DELETE /api/feedback]', err);
      failed++;
    }

    // Test 7: Authenticated POST binds user_id; owner GET returns only owner's entries (not User B's)
    let userAFeedbackId = null;
    try {
      const postA = await invokeHandler(vercelHandler, {
        url: '/api/feedback',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'authorization': 'Bearer token-user-a',
          'x-real-ip': '10.0.0.10'
        },
        body: { rating: 5, category: 'UI Design', message: 'User A feedback item' }
      });
      assert.strictEqual(postA.statusCode, 200);
      userAFeedbackId = postA.body.feedbackId;

      const postB = await invokeHandler(vercelHandler, {
        url: '/api/feedback',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'authorization': 'Bearer token-user-b',
          'x-real-ip': '10.0.0.11'
        },
        body: { rating: 4, category: 'UI Design', message: 'User B feedback item' }
      });
      assert.strictEqual(postB.statusCode, 200);
      const userBFeedbackId = postB.body.feedbackId;

      const getA = await invokeHandler(vercelHandler, {
        url: '/api/feedback',
        method: 'GET',
        headers: { 'authorization': 'Bearer token-user-a' }
      });
      assert.strictEqual(getA.statusCode, 200);
      assert(getA.body.data.some((d) => d.id === userAFeedbackId), 'User A must see own feedback');
      assert(!getA.body.data.some((d) => d.id === userBFeedbackId), 'User A must NOT see User B feedback');
      console.log('✅ PASS [Authenticated GET /api/feedback enforces owner isolation]');
      passed++;
    } catch (err) {
      console.error('❌ FAIL [Authenticated GET isolation]', err);
      failed++;
    }

    // Test 8: Cross-user DELETE returns 403 FORBIDDEN; Owner DELETE succeeds with 200
    try {
      assert(userAFeedbackId, 'Must have User A feedback item');
      const crossDeleteRes = await invokeHandler(vercelHandler, {
        url: `/api/feedback?id=${encodeURIComponent(userAFeedbackId)}`,
        method: 'DELETE',
        headers: { 'authorization': 'Bearer token-user-b' }
      });
      assert.strictEqual(crossDeleteRes.statusCode, 403);
      assert.strictEqual(crossDeleteRes.body.error, 'FORBIDDEN');

      const ownerDeleteRes = await invokeHandler(vercelHandler, {
        url: `/api/feedback?id=${encodeURIComponent(userAFeedbackId)}`,
        method: 'DELETE',
        headers: { 'authorization': 'Bearer token-user-a' }
      });
      assert.strictEqual(ownerDeleteRes.statusCode, 200);
      assert.strictEqual(ownerDeleteRes.body.success, true);
      assert.strictEqual(ownerDeleteRes.body.deletedId, userAFeedbackId);

      const verifyGet = await invokeHandler(vercelHandler, {
        url: '/api/feedback',
        method: 'GET',
        headers: { 'authorization': 'Bearer token-user-a' }
      });
      const stillPresent = verifyGet.body.data.some(item => item.id === userAFeedbackId);
      assert.strictEqual(stillPresent, false, 'Deleted feedback should not be present');
      console.log('✅ PASS [DELETE /api/feedback blocks cross-user IDOR (403) and lets owner delete (200)]');
      passed++;
    } catch (err) {
      console.error('❌ FAIL [DELETE /api/feedback auth/IDOR]', err);
      failed++;
    }

    // Test 9: Admin GET can inspect feedback entries
    try {
      const adminGet = await invokeHandler(vercelHandler, {
        url: '/api/feedback',
        method: 'GET',
        headers: { 'authorization': 'Bearer token-admin' }
      });
      assert.strictEqual(adminGet.statusCode, 200);
      assert(adminGet.body.data.length > 0, 'Admin should see stored entries');
      console.log('✅ PASS [Admin GET /api/feedback can inspect entries]');
      passed++;
    } catch (err) {
      console.error('❌ FAIL [Admin GET /api/feedback]', err);
      failed++;
    }
  } finally {
    global.fetch = originalFetch;
  }

  console.log(`\nFeedback Tests Complete: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

runFeedbackTests();
