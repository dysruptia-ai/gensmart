import { test } from 'node:test';
import assert from 'node:assert/strict';
import nextConfig from '../next.config';

async function cspFor(source: string): Promise<Map<string, string[]>> {
  const rules = await nextConfig.headers!();
  const rule = rules.find((r) => r.source === source);
  const csp = rule?.headers.find((h) => h.key === 'Content-Security-Policy')?.value ?? '';
  const map = new Map<string, string[]>();
  for (const part of csp.split(';')) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name) map.set(name, values);
  }
  return map;
}

const BASE = '/:path((?!widget).*)';

test('BASE_CSP: script-src con GTM y Google Ads', async () => {
  const src = (await cspFor(BASE)).get('script-src') ?? [];
  for (const d of [
    'https://*.googletagmanager.com', 'https://www.googleadservices.com',
    'https://www.google.com', 'https://googleads.g.doubleclick.net',
    'https://challenges.cloudflare.com', 'https://connect.facebook.net', 'https://www.googletagmanager.com',
  ]) assert.ok(src.includes(d), `script-src sin ${d}`);
  assert.ok(!src.includes("'unsafe-eval'"));
  assert.ok(!src.includes('https:'));
});

test('BASE_CSP: connect-src con GA4, Google Ads, Meta y dominios de país', async () => {
  const src = (await cspFor(BASE)).get('connect-src') ?? [];
  for (const d of [
    'https://analytics.google.com', 'https://*.google.com', 'https://*.googletagmanager.com',
    'https://www.googleadservices.com', 'https://googleads.g.doubleclick.net', 'https://*.g.doubleclick.net',
    'https://ad.doubleclick.net', 'https://pagead2.googlesyndication.com', 'https://www.facebook.com',
    'https://www.google.com.co', 'https://*.google.com.co',
    'https://*.google-analytics.com', 'https://*.analytics.google.com', 'https://api.gensmart.co',
    'wss://api.gensmart.co', 'https://challenges.cloudflare.com', 'https://connect.facebook.net',
  ]) assert.ok(src.includes(d), `connect-src sin ${d}`);
  assert.ok(!src.includes('https:'));
});

test('BASE_CSP: frame-src con td.doubleclick y GTM; img-src intacto', async () => {
  const csp = await cspFor(BASE);
  const frame = csp.get('frame-src') ?? [];
  for (const d of ["'self'", 'https://td.doubleclick.net', 'https://www.googletagmanager.com',
    'https://challenges.cloudflare.com', 'https://www.facebook.com', 'https://www.youtube-nocookie.com',
  ]) assert.ok(frame.includes(d), `frame-src sin ${d}`);
  assert.ok((csp.get('img-src') ?? []).includes('https:'));
});

test('WIDGET_CSP no cambia (sin GTM ni Ads)', async () => {
  const csp = await cspFor('/widget/:path*');
  assert.deepEqual(csp.get('script-src'), ["'self'", "'unsafe-inline'", 'https://challenges.cloudflare.com']);
  assert.deepEqual(csp.get('frame-src'), ['https://challenges.cloudflare.com']);
  const connect = (csp.get('connect-src') ?? []).filter((d) => !d.includes('localhost'));
  assert.deepEqual(connect, ["'self'", 'https://api.gensmart.co', 'wss://api.gensmart.co', 'https://challenges.cloudflare.com']);
});

const TIKTOK = ['https://analytics.tiktok.com', 'https://analytics-ipv6.tiktokw.us', 'https://*.tiktokw.us'];

test('web-84: BASE_CSP permite el píxel de TikTok', async () => {
  const csp = await cspFor(BASE);
  assert.ok((csp.get('script-src') ?? []).includes('https://analytics.tiktok.com'));
  const connect = csp.get('connect-src') ?? [];
  for (const d of TIKTOK) assert.ok(connect.includes(d), `connect-src sin ${d}`);
});

test('web-84: WIDGET_CSP sin dominios de TikTok', async () => {
  const csp = await cspFor('/widget/:path*');
  const all = [...csp.values()].flat();
  for (const d of TIKTOK) assert.ok(!all.includes(d), `widget con ${d}`);
});
