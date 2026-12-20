// Fetches visitors per country from GoatCounter and writes src/data/visitors.json
// for the visitor globe. Runs in CI before the build (see .github/workflows/deploy.yml).
//
//   GOATCOUNTER_TOKEN  API token with "Read statistics" (a repository secret)
//   GOATCOUNTER_SITE   defaults to https://zlb.goatcounter.com
//
// Without a token, or if the API call fails, the existing file is left as it is,
// so a GoatCounter hiccup never blocks a deploy.
import { writeFileSync } from 'node:fs';

const token = process.env.GOATCOUNTER_TOKEN;
const site = process.env.GOATCOUNTER_SITE ?? 'https://zlb.goatcounter.com';
const file = new URL('../src/data/visitors.json', import.meta.url);
const START = '2026-12-19T00:00:00Z'; // GoatCounter counting started with the redesigned site

async function get(path, params) {
  const url = new URL(path, site);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status} ${await res.text()}`);
  return res.json();
}

async function main() {
  if (!token) {
    console.log('GOATCOUNTER_TOKEN is not set; keeping', file.pathname);
    return;
  }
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

  const data = {
    mock: false,
    since: START.slice(0, 10),
    updated: new Date().toISOString().slice(0, 10),
    total,
    countries,
  };
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
  console.log(`visitors: ${total} total, ${countries.length} countries`);
}

main().catch((err) => {
  console.warn('Could not fetch GoatCounter stats; keeping the existing file.\n', err.message);
});
