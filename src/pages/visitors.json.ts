// Publishes the numbers behind the visitor globe, so the next deploy can fall back
// to them when GoatCounter can't be read (see scripts/fetch-visitors.mjs).
import type { APIRoute } from 'astro';
import visitors from '../data/visitors.json';

export const GET: APIRoute = () =>
  new Response(JSON.stringify(visitors.mock ? { mock: true } : visitors), {
    headers: { 'Content-Type': 'application/json' },
  });
