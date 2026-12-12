#!/usr/bin/env node
/* global fetch, URL, process, console -- Node 18+ script, outside the workspaces' lint config */
// web-81: follows the redirects of key public routes and fails on a loop (or too many hops).
// Usage: node infra/scripts/check-redirects.mjs [baseUrl]   (default https://www.gensmart.co)
//        BASE_URL=http://localhost:3000 node infra/scripts/check-redirects.mjs
// Exit code 0 = no loops, 1 = at least one route loops or does not settle.

const MAX_HOPS = 10;
export const PATHS = ['/widget', '/widget/', '/partner/X/', '/invitacion/X', '/login/'];

/** Follows redirects by hand. Returns { chain, status, loop, tooMany }. */
export async function follow(startUrl, fetchImpl = fetch) {
  const seen = new Set();
  const chain = [];
  let url = startUrl;
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    if (seen.has(url)) return { chain, status: null, loop: true, tooMany: false };
    seen.add(url);
    const res = await fetchImpl(url, { method: 'GET', redirect: 'manual' });
    chain.push(`${res.status} ${url}`);
    const location = res.headers.get('location');
    if (res.status < 300 || res.status >= 400 || !location) {
      return { chain, status: res.status, loop: false, tooMany: false };
    }
    url = new URL(location, url).href;
  }
  return { chain, status: null, loop: false, tooMany: true };
}

async function main() {
  const base = (process.argv[2] ?? process.env.BASE_URL ?? 'https://www.gensmart.co').replace(/\/+$/, '');
  let failed = false;
  for (const path of PATHS) {
    try {
      const r = await follow(base + path);
      const bad = r.loop || r.tooMany;
      failed ||= bad;
      const verdict = r.loop ? 'LOOP' : r.tooMany ? `MORE THAN ${MAX_HOPS} HOPS` : `ends in ${r.status}`;
      console.log(`${bad ? 'FAIL' : 'ok  '} ${path} → ${verdict}`);
      for (const step of r.chain) console.log(`       ${step}`);
    } catch (err) {
      failed = true;
      console.log(`FAIL ${path} → ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  process.exit(failed ? 1 : 0);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
