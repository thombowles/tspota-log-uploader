// Which stations are on the air from the contest's parks right now, from the
// spots at POTA (https://pota.app). Asked for only during the contest.
//
// However many people have the page open, POTA is asked about once a minute:
// Cloudflare keeps this answer for that long (`cache` in wrangler.jsonc, and
// the header from index.js), and POTA's own answer too.

import { contestWindow } from '../../uploader/src/settings.js';

const POTA_URL = 'https://api.pota.app/spot/activator';
export const KEEP_SECONDS = 60;
const TIMEOUT_MS = 8000;

// { phase: 'before' | 'during' | 'after' } and, during, either
// { at, spots: [{ call, reference, park, kHz, mode, at }] } or { failed: true }.
export async function onTheAir(env, now = Date.now(), fetcher = fetch) {
  const [settings, parks] = await env.DB.batch([
    env.DB.prepare("SELECT key, value FROM settings WHERE key IN ('contest_start', 'contest_end')"),
    env.DB.prepare('SELECT reference FROM parks'),
  ]);
  const { contestStart, contestEnd } = contestWindow(env, settings.results);
  if (now < contestStart) return { phase: 'before' };
  if (now > contestEnd) return { phase: 'after' };
  try {
    const response = await fetcher(POTA_URL, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cf: { cacheEverything: true, cacheTtl: KEEP_SECONDS },
    });
    if (!response.ok) throw new Error(`POTA answered with an error (HTTP ${response.status}).`);
    const spots = pickSpots(await response.json(), new Set(parks.results.map((row) => row.reference)));
    return { phase: 'during', at: new Date(now).toISOString(), spots };
  } catch (error) {
    console.error('Spots could not be read', error);
    return { phase: 'during', failed: true };
  }
}

// The newest spot of each station at each contest park, newest first. Comments
// are left out: anyone can write them.
function pickSpots(all, parks) {
  const newest = new Map();
  for (const spot of all) {
    if (!parks.has(spot.reference) || spot.invalid) continue;
    const key = `${spot.activator} ${spot.reference}`;
    if (!newest.has(key) || newest.get(key).spotTime < spot.spotTime) newest.set(key, spot);
  }
  return [...newest.values()]
    .filter((spot) => !/\bQRT\b/i.test(spot.comments || '')) // Closed down.
    .sort((a, b) => b.spotTime.localeCompare(a.spotTime))
    .map((spot) => ({
      call: spot.activator,
      reference: spot.reference,
      park: spot.name,
      kHz: Number(spot.frequency) || null,
      mode: spot.mode || '',
      at: `${spot.spotTime.replace(/Z$/, '')}Z`, // POTA's times are UTC, without saying so.
    }));
}
