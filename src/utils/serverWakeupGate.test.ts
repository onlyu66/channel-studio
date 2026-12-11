import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isServerWakeupGatedUrl,
  resetServerWakeupStateForTest,
  waitForApiServerReady
} from './serverWakeupGate';
import { CHANNEL_STUDIO_API_HEADER } from './safeHttpJson';

function makeStartingServerHtmlResponse(): Response {
  return new Response('<!DOCTYPE html><html><head><title>Starting Server...</title></head><body>Starting...</body></html>', {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' }
  });
}

function makeHealthyApiResponse(): Response {
  return new Response(
    JSON.stringify({ status: 'ok', service: 'channel-studio', timestamp: new Date().toISOString() }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        [CHANNEL_STUDIO_API_HEADER]: '1'
      }
    }
  );
}

test('W1 — isServerWakeupGatedUrl chặn đúng /api/agent/run và các lệnh thực thi Media/Ping', () => {
  assert.equal(isServerWakeupGatedUrl('/api/agent/run'), true);
  assert.equal(isServerWakeupGatedUrl('/api/agent/run?foo=1'), true);
  assert.equal(isServerWakeupGatedUrl('/api/media/image'), true);
  assert.equal(isServerWakeupGatedUrl('/api/media/tts'), true);
  assert.equal(isServerWakeupGatedUrl('/api/media/continuity-audit'), true);
  assert.equal(isServerWakeupGatedUrl('/api/gemini/ping?tier=flash'), true);

  assert.equal(isServerWakeupGatedUrl('/healthz'), false);
  assert.equal(isServerWakeupGatedUrl('/api/ready'), false);
  assert.equal(isServerWakeupGatedUrl('/api/status'), false);
  assert.equal(isServerWakeupGatedUrl('/api/agent/runs'), false);
});

test('W2 — Máy chủ đang thức trả /api/ready 200 JSON ngay trong 1 lần kiểm tra (không gọi /healthz bị GFE chặn)', async () => {
  resetServerWakeupStateForTest();
  let calls = 0;
  let lastUrl = '';
  const res = await waitForApiServerReady({
    fetcher: async (url) => {
      calls += 1;
      lastUrl = url;
      return makeHealthyApiResponse();
    },
    pollDelaysMs: [10, 10, 10]
  });

  assert.equal(res.ready, true);
  assert.equal(res.reason, 'awake');
  assert.equal(res.attempts, 1);
  assert.equal(calls, 1);
  assert.match(lastUrl, /^\/api\/ready\?_wake=/);
  assert.doesNotMatch(lastUrl, /\/healthz/);
});

test('W3 — Máy chủ đang ngủ trả HTML "Starting Server..." 3 lần liên tiếp -> chờ thức dậy hẳn ở lần 4 mới cho phép chạy Agent', async () => {
  resetServerWakeupStateForTest();
  let calls = 0;
  const res = await waitForApiServerReady({
    fetcher: async () => {
      calls += 1;
      if (calls <= 3) {
        return makeStartingServerHtmlResponse();
      }
      return makeHealthyApiResponse();
    },
    pollDelaysMs: [10, 10, 10, 10],
    maxWaitMs: 5000
  });

  assert.equal(res.ready, true);
  assert.equal(res.reason, 'awake');
  assert.equal(res.attempts, 4);
  assert.equal(calls, 4);
});

test('W4 — Máy chủ vẫn không thức dậy sau giới hạn chờ -> trả ready=false để chặn tuyệt đối việc gửi POST /api/agent/run', async () => {
  resetServerWakeupStateForTest();
  let calls = 0;
  const res = await waitForApiServerReady({
    fetcher: async () => {
      calls += 1;
      return makeStartingServerHtmlResponse();
    },
    pollDelaysMs: [10, 10],
    maxWaitMs: 200
  });

  assert.equal(res.ready, false);
  assert.equal(res.reason, 'timeout');
  assert.equal(calls, 3);
  assert.match(res.errorMessage || '', /chưa gửi lệnh chạy Agent/i);
});

test('W5 — Hủy bằng AbortSignal khi đang chờ máy chủ thức dậy sẽ dừng ngay lập tức', async () => {
  resetServerWakeupStateForTest();
  const ac = new AbortController();
  let calls = 0;

  const promise = waitForApiServerReady({
    signal: ac.signal,
    fetcher: async () => {
      calls += 1;
      if (calls === 1) {
        setTimeout(() => ac.abort(), 15);
      }
      return makeStartingServerHtmlResponse();
    },
    pollDelaysMs: [500, 500, 500],
    maxWaitMs: 5000
  });

  const res = await promise;
  assert.equal(res.ready, false);
  assert.equal(res.reason, 'aborted');
  assert.equal(calls, 1);
});

test('W6 — Proxy chuyển hướng đăng nhập (accounts.google.com) dừng ngay lập tức thay vì chờ timeout', async () => {
  resetServerWakeupStateForTest();
  let calls = 0;
  const res = await waitForApiServerReady({
    fetcher: async () => {
      calls += 1;
      return new Response(
        '<!DOCTYPE html><html><head><title>Sign in - Google Accounts</title></head><body>Login</body></html>',
        { status: 200, headers: { 'Content-Type': 'text/html' } }
      );
    },
    pollDelaysMs: [10, 10, 10]
  });

  assert.equal(res.ready, false);
  assert.equal(res.reason, 'auth_redirect');
  assert.equal(calls, 1);
  assert.match(res.errorMessage || '', /F5/i);
});
