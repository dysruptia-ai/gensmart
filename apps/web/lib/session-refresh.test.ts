import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createRefresher,
  ApiError,
  ROTATED_RETRY_DELAY_MS,
  isTransientRefreshError,
  refreshRetryDelay,
} from './api';

const ok = (token: string) =>
  new Response(JSON.stringify({ accessToken: token, user: { id: 'u1' } }), { status: 200 });
const fail = (code: string, status = 401) =>
  new Response(JSON.stringify({ error: { message: code, code } }), { status });

function setup(responses: Array<() => Response>) {
  // a response factory may throw to simulate a network error
  let calls = 0;
  const sleeps: number[] = [];
  const tokens: Array<string | null> = [];
  const refresh = createRefresher(
    async () => {
      const next = responses[calls] ?? responses[responses.length - 1]!;
      calls += 1;
      await Promise.resolve();
      return next();
    },
    'http://api',
    (t) => tokens.push(t),
    async (ms) => {
      sleeps.push(ms);
    }
  );
  return { refresh, calls: () => calls, sleeps, tokens };
}

test('concurrent callers share one in-flight refresh (one HTTP call)', async () => {
  const s = setup([() => ok('A')]);
  const p1 = s.refresh();
  const p2 = s.refresh();
  assert.equal(p1, p2);
  const [a, b] = await Promise.all([p1, p2]);
  assert.equal(a.accessToken, 'A');
  assert.equal(b.accessToken, 'A');
  assert.equal(s.calls(), 1);
  assert.deepEqual(s.tokens, ['A']);
});

test('a new refresh starts once the previous one settled', async () => {
  const s = setup([() => ok('A'), () => ok('B')]);
  await s.refresh();
  const second = await s.refresh();
  assert.equal(second.accessToken, 'B');
  assert.equal(s.calls(), 2);
});

test('TOKEN_ROTATED waits and retries exactly once', async () => {
  const s = setup([() => fail('TOKEN_ROTATED'), () => ok('B')]);
  const data = await s.refresh();
  assert.equal(data.accessToken, 'B');
  assert.equal(s.calls(), 2);
  assert.deepEqual(s.sleeps, [ROTATED_RETRY_DELAY_MS]);
});

test('TOKEN_ROTATED twice closes the session (no second retry)', async () => {
  const s = setup([() => fail('TOKEN_ROTATED'), () => fail('TOKEN_ROTATED')]);
  await assert.rejects(s.refresh(), (e: unknown) => e instanceof ApiError && e.code === 'TOKEN_ROTATED');
  assert.equal(s.calls(), 2);
  assert.deepEqual(s.tokens, [null]);
});

for (const code of ['TOKEN_REUSE', 'TOKEN_EXPIRED', 'INVALID_REFRESH_TOKEN']) {
  test(`${code} rejects without retry and clears the token`, async () => {
    const s = setup([() => fail(code), () => ok('never')]);
    await assert.rejects(s.refresh(), (e: unknown) => e instanceof ApiError && e.code === code);
    assert.equal(s.calls(), 1);
    assert.deepEqual(s.sleeps, []);
    assert.deepEqual(s.tokens, [null]);
  });
}

for (const [label, make] of [
  ['429 rate limit', () => fail('RATE_LIMITED', 429)],
  ['500', () => fail('INTERNAL', 500)],
  ['503', () => new Response('down', { status: 503 })],
] as Array<[string, () => Response]>) {
  test(`${label} is transient: rejects without retry and keeps the token`, async () => {
    const s = setup([make, () => ok('never')]);
    await assert.rejects(s.refresh(), (e: unknown) => isTransientRefreshError(e));
    assert.equal(s.calls(), 1);
    assert.deepEqual(s.tokens, []);
  });
}

test('a network error is transient and keeps the token', async () => {
  const s = setup([
    () => {
      throw new TypeError('Failed to fetch');
    },
  ]);
  await assert.rejects(s.refresh(), (e: unknown) => e instanceof TypeError && isTransientRefreshError(e));
  assert.deepEqual(s.tokens, []);
});

test('TOKEN_ROTATED then 429: transient, token kept', async () => {
  const s = setup([() => fail('TOKEN_ROTATED'), () => fail('RATE_LIMITED', 429)]);
  await assert.rejects(s.refresh(), (e: unknown) => isTransientRefreshError(e));
  assert.deepEqual(s.tokens, []);
});

test('the 401 codes that close the session are not transient', () => {
  for (const code of ['TOKEN_REUSE', 'TOKEN_EXPIRED', 'INVALID_REFRESH_TOKEN', 'TOKEN_ROTATED', 'NO_REFRESH_TOKEN']) {
    assert.equal(isTransientRefreshError(new ApiError(401, code, code)), false, code);
  }
  assert.equal(isTransientRefreshError(new ApiError(403, 'x', 'NOT_A_MEMBER')), false);
});

test('retry waits grow 5 s, 15 s, 60 s and stay at 60 s', () => {
  assert.deepEqual([0, 1, 2, 3, 9].map(refreshRetryDelay), [5_000, 15_000, 60_000, 60_000, 60_000]);
});
