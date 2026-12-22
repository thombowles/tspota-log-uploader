// The park list, updated weekly from POTA.

const POTA_URL = 'https://api.pota.app/location/parks/US-TX';
const STATE_PARK = /\bState Park$/;
const KEEP_UPDATES = 60;
// Parks are never dropped from the start of a contest until its logs are in,
// or an activation there would stop counting.
const KEEP_PARKS_DAYS = 60;
// Losing more than this share of the list at once is a fault at POTA.
const MAX_REMOVED_SHARE = 0.1;

export async function listParks(env) {
  const { results } = await env.DB.prepare('SELECT reference, name FROM park_details ORDER BY reference').all();
  return results;
}

// Reads the parks from POTA and saves them. Never throws: what happened is
// saved for the admin page and returned as { kind, message }.
export async function updateParks(env, fetcher = fetch) {
  let outcome;
  try {
    outcome = await applyParks(env, await fetchStateParks(fetcher));
  } catch (error) {
    console.error(error);
    outcome = { kind: 'failed', message: `${error.message} The park list was not changed.` };
  }
  await env.DB.batch([
    env.DB.prepare('INSERT INTO park_updates (at, kind, message) VALUES (?, ?, ?)')
      .bind(new Date().toISOString(), outcome.kind, outcome.message),
    env.DB.prepare('DELETE FROM park_updates WHERE id <= (SELECT MAX(id) FROM park_updates) - ?').bind(KEEP_UPDATES),
  ]);
  return outcome;
}

async function fetchStateParks(fetcher) {
  const response = await fetcher(POTA_URL);
  if (!response.ok) throw new Error(`POTA answered with an error (HTTP ${response.status}).`);
  const parks = (await response.json())
    .filter((park) => STATE_PARK.test(park.name))
    .map(({ reference, name, latitude, longitude }) => ({ reference, name, latitude, longitude }))
    .sort((a, b) => a.reference.localeCompare(b.reference));
  // An empty answer is a fault at POTA, not the end of every park.
  if (parks.length === 0) throw new Error('POTA returned no Texas state parks.');
  return parks;
}

async function applyParks(env, parks) {
  const before = new Map((await listParks(env)).map((park) => [park.reference, park.name]));
  const now = new Set(parks.map((park) => park.reference));
  const added = parks.filter((park) => !before.has(park.reference));
  const missing = [...before].filter(([reference]) => !now.has(reference)).map(([reference, name]) => ({ reference, name }));
  if (missing.length > Math.max(3, before.size * MAX_REMOVED_SHARE)) {
    throw new Error(`POTA's list is missing ${missing.length} of our ${before.size} parks, which looks like a fault there.`);
  }
  const held = await contestUnderWay(env) ? missing : [];
  const removed = held.length > 0 ? [] : missing;

  // `parks` is the list the log uploader scores against. Only the differences
  // are applied to it, so a park added there by hand stays.
  const list = JSON.stringify(parks);
  const gone = JSON.stringify(removed.map((park) => park.reference));
  await env.DB.batch([
    env.DB.prepare('DELETE FROM parks WHERE reference IN (SELECT value FROM json_each(?))').bind(gone),
    env.DB.prepare('INSERT OR IGNORE INTO parks (reference) SELECT value FROM json_each(?)')
      .bind(JSON.stringify(added.map((park) => park.reference))),
    env.DB.prepare('DELETE FROM park_details WHERE reference IN (SELECT value FROM json_each(?))').bind(gone),
    env.DB.prepare(
      `INSERT OR REPLACE INTO park_details (reference, name, latitude, longitude)
       SELECT value ->> 'reference', value ->> 'name', value ->> 'latitude', value ->> 'longitude' FROM json_each(?)`,
    ).bind(list),
  ]);

  const names = (list) => list.map((park) => `${park.reference} ${park.name}`).join(', ');
  const waiting = held.length > 0 ? ` No longer at POTA, but kept until this contest's logs are in: ${names(held)}.` : '';
  if (added.length === 0 && removed.length === 0) {
    return { kind: 'unchanged', message: `No parks added or removed; ${parks.length + held.length} on the list.${waiting}` };
  }
  if (before.size === 0) return { kind: 'updated', message: `First update: ${parks.length} parks.` };
  return {
    kind: 'updated',
    message: [
      added.length > 0 ? `Added ${added.length}: ${names(added)}.` : '',
      removed.length > 0 ? `Removed ${removed.length}: ${names(removed)}.` : '',
    ].filter(Boolean).join(' ') + waiting,
  };
}

async function contestUnderWay(env, now = Date.now()) {
  const { results } = await env.DB.prepare("SELECT key, value FROM settings WHERE key IN ('contest_start', 'contest_end')").all();
  const day = (key) => {
    const [, y, m, d] = String(results.find((row) => row.key === key)?.value).match(/^(\d{4})-(\d{2})-(\d{2})/) || [];
    return Date.UTC(y, m - 1, d); // NaN, so never under way, when not set
  };
  return now >= day('contest_start') && now <= day('contest_end') + KEEP_PARKS_DAYS * 86_400_000;
}
