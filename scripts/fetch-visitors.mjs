// Fetches visits per country from GoatCounter and writes src/data/visitors.json
// for the visitor globe. Runs in CI before the build (see .github/workflows/deploy.yml).
//
//   GOATCOUNTER_TOKEN  API token with "Read statistics" (a repository secret)
//   GOATCOUNTER_SITE   defaults to https://zlb.goatcounter.com
//   LAST_GOOD_URL      defaults to visitors.json on the live site
//
// If GoatCounter can't be read after a few tries, the numbers from the last good
// deploy are reused (src/pages/visitors.json.ts publishes them), so the globe stays
// up and is at most out of date. A failure here never blocks a deploy.
import { appendFileSync, writeFileSync } from 'node:fs';

const token = process.env.GOATCOUNTER_TOKEN;
const site = process.env.GOATCOUNTER_SITE ?? 'https://zlb.goatcounter.com';
const lastGoodUrl = process.env.LAST_GOOD_URL ?? 'https://liangbingzhao.github.io/visitors.json';
const file = new URL('../src/data/visitors.json', import.meta.url);
const START = '2026-12-19T00:00:00Z'; // GoatCounter counting started with the redesigned site
const RETRY_DELAYS = [2, 5, 15]; // seconds between attempts

const sleep = (s) => new Promise((resolve) => setTimeout(resolve, s * 1000));

// In GitHub Actions, also report on the run's summary page.
function report(text, warn = false) {
  const line = text.replace(/\s+/g, ' ');
  console.log(warn && process.env.GITHUB_ACTIONS ? `::warning::${line}` : line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n\n`);
}

async function get(path, params) {
  const url = new URL(path, site);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const err = new Error(`${path}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    err.permanent = res.status === 401 || res.status === 403; // a bad token won't fix itself
    throw err;
  }
  return res.json();
}

async function fetchStats() {
  const end = new Date();
  end.setUTCHours(end.getUTCHours() + 1, 0, 0, 0); // the API wants whole hours
  const range = { start: START, end: end.toISOString().replace(/\.\d{3}Z$/, 'Z') };

  const countries = [];
  for (let offset = 0; offset < 1000; ) {
    const page = await get('/api/v0/stats/locations', { ...range, limit: 100, offset });
    for (const s of page.stats ?? []) {
      if (/^[A-Z]{2}$/.test(s.id ?? '') && s.count > 0) countries.push({ code: s.id, count: s.count });
    }
    if (!page.more || !page.stats?.length) break;
    offset += page.stats.length;
  }
  const { total } = await get('/api/v0/stats/total', range);
  return {
    mock: false,
    since: START.slice(0, 10),
    updated: new Date().toISOString().slice(0, 10),
    total,
    countries,
  };
}

async function fetchWithRetries() {
  if (!token) throw new Error('GOATCOUNTER_TOKEN is not set');
  for (let attempt = 0; ; attempt++) {
    try {
      return await fetchStats();
    } catch (err) {
      if (err.permanent || attempt >= RETRY_DELAYS.length) throw err;
      console.log(`Attempt ${attempt + 1} failed (${err.message}); retrying in ${RETRY_DELAYS[attempt]} s`);
      await sleep(RETRY_DELAYS[attempt]);
    }
  }
}

async function fetchLastGood() {
  const res = await fetch(`${lastGoodUrl}?t=${Date.now()}`, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`${lastGoodUrl}: HTTP ${res.status}`);
  const data = await res.json();
  if (data.mock !== false || !(data.total > 0) || !Array.isArray(data.countries)) {
    throw new Error(`${lastGoodUrl} holds no real data`);
  }
  return data;
}

const save = (data) => writeFileSync(file, JSON.stringify(data, null, 2) + '\n');

async function main() {
  if (!token && !process.env.GITHUB_ACTIONS) {
    console.log('GOATCOUNTER_TOKEN is not set; keeping', file.pathname);
    return;
  }
  try {
    const data = await fetchWithRetries();
    save(data);
    report(`Visitor stats: ${data.total} visits from ${data.countries.length} countries and regions.`);
  } catch (err) {
    try {
      const data = await fetchLastGood();
      save(data);
      report(`Visitor stats: could not read GoatCounter (${err.message}); reused the numbers from ${data.updated}.`, true);
    } catch (fallbackErr) {
      report(
        `Visitor stats: could not read GoatCounter (${err.message}) or the last good numbers ` +
          `(${fallbackErr.message}); the globe is hidden in this deploy.`,
        true,
      );
    }
  }
}

await main();
