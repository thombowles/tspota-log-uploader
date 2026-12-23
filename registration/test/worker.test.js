// Drives the Worker's request handler against an in-memory D1 database,
// provided by wrangler. No network and no Cloudflare account needed.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { getPlatformProxy } from 'wrangler';

import worker from '../src/index.js';
import { onTheAir } from '../src/spots.js';

const ORIGIN = 'https://register.example';
const YEAR = new Date().getUTCFullYear() + 1;

let platform;
let env;

before(async () => {
  platform = await getPlatformProxy({ configPath: fileURLToPath(new URL('../wrangler.jsonc', import.meta.url)), persist: false });
  // The tests ask for more than a visitor would, so the limits are off except where tested.
  env = { ...platform.env, REGISTER_LIMIT: undefined };
  for (const path of ['../../uploader/migrations/', '../migrations/']) {
    const folder = new URL(path, import.meta.url);
    for (const name of fs.readdirSync(folder).sort()) {
      const sql = fs.readFileSync(new URL(name, folder), 'utf8').replace(/--.*$/gm, '');
      await env.DB.batch(sql.split(';').map((s) => s.trim()).filter(Boolean).map((s) => env.DB.prepare(s)));
    }
  }
  await env.DB.batch([['US-3001', 'Alpha State Park'], ['US-3002', 'Beta State Park']].map((park) => (
    env.DB.prepare('INSERT INTO park_details (reference, name) VALUES (?, ?)').bind(...park))));
  await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('contest_end', ?)").bind(`${YEAR}-04-18 23:59:59`).run();
});

after(() => platform.dispose());

const call = (path, init) => worker.fetch(new Request(ORIGIN + path, init), env);

const FORM = {
  callsign: 'w5aaa', name: 'Pat', email: 'pat@example.com', operatingClass: 'SOTXP', powerClass: 'LOW', modes: ['CW', 'SSB'],
  locations: [{ reference: 'US-3001', days: ['Friday', 'Saturday'] }, { reference: 'US-3002', days: ['Saturday'] }],
  comments: 'Camping, "maybe"\nFT8',
};
async function register(changes = {}) {
  const response = await call('/api/register', { method: 'POST', body: JSON.stringify({ ...FORM, ...changes }) });
  return { status: response.status, ...(await response.json()) };
}
const publicList = async () => (await call('/activations.json')).json();

test('registrations are checked', async () => {
  const bad = [
    { callsign: '' }, { callsign: 'W5<b>' }, { name: ' ' }, { email: 'nope' }, { operatingClass: 'SO' }, { powerClass: '' }, { modes: [] }, { modes: 'SSB' },
    { locations: [] }, { locations: 'x' }, { locations: [null] }, { locations: [{ reference: 'US-1', days: ['Friday'] }] },
    { locations: [{ reference: 'US-3001', days: ['Monday'] }] }, { comments: 'x'.repeat(2001) },
  ];
  for (const change of bad) assert.equal((await register(change)).status, 400, JSON.stringify(change).slice(0, 80));
  assert.equal((await call('/api/register', { method: 'POST', body: 'null' })).status, 400);
  assert.equal((await call('/api/register', { method: 'POST', body: 'x'.repeat(40_000) })).status, 400);
});

test('registering again replaces the entry and keeps its place in the list', async () => {
  assert.deepEqual(await register(), { status: 200, success: true, year: YEAR });
  await register({ callsign: 'W5BBB', name: '=HYPERLINK("x")', comments: '<script>alert(1)</script>' });
  await register({ name: 'Patricia', locations: [{ reference: 'US-3002', days: ['Sunday'] }] });
  const { rows } = await publicList();
  assert.deepEqual(rows.map((row) => row.slice(0, 2)), [['W5AAA', 'Patricia'], ['W5BBB', '=HYPERLINK("x")']]);
  assert.deepEqual(rows[0].slice(5, 8), ['', '', 'US-3002 (Beta State Park)']);
  // In the CSV, a quote keeps a spreadsheet from running it.
  assert.match(await (await call('/activations.csv')).text(), /W5BBB,"'=HYPERLINK\(""x""\)"/);
});

test('the public list shows no email addresses, and other sites can read it', async () => {
  const response = await call('/activations.json');
  assert.equal(response.headers.get('access-control-allow-origin'), '*');
  const text = await response.text();
  assert.doesNotMatch(text, /pat@example\.com/);
  const { year, columns, rows } = JSON.parse(text);
  assert.equal(year, YEAR);
  assert.deepEqual(rows.map((row) => row[columns.indexOf('Call')]), ['W5AAA', 'W5BBB']);
  const preflight = await call('/api/register', { method: 'OPTIONS' });
  assert.equal(preflight.headers.get('access-control-allow-headers'), 'content-type');
  assert.doesNotMatch(await (await call('/activations.csv')).text(), /pat@example\.com/);
});

test('a flood of registrations from one visitor is stopped', async () => {
  assert.ok(platform.env.REGISTER_LIMIT, 'set up in wrangler.jsonc');
  // Cloudflare's starts again every minute, which would make this depend on the clock.
  let count = 0;
  const limited = { ...env, REGISTER_LIMIT: { limit: async () => ({ success: ++count <= 10 }) } };
  const send = () => worker.fetch(new Request('https://registration.example/api/register', { method: 'POST', body: 'null' }), limited);
  for (let i = 0; i < 10; i++) assert.equal((await send()).status, 400);
  assert.equal((await send()).status, 429);
});

test('stations on the air come from POTA only during the contest', async () => {
  await env.DB.batch([
    env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('contest_start', ?)").bind(`${YEAR}-04-17 00:00:00`),
    env.DB.prepare("INSERT INTO parks (reference) VALUES ('US-3001'), ('US-3002')"),
  ]);
  const spot = (activator, reference, time, more = {}) => ({
    activator, reference, spotTime: `${YEAR}-04-17T${time}`, name: 'Alpha State Park', frequency: '14285', mode: 'SSB', comments: 'hi', invalid: null, ...more,
  });
  let asked = 0;
  const pota = async () => {
    asked++;
    return Response.json([
      spot('W5AAA', 'US-3001', '12:00:00', { frequency: '7200' }), spot('W5AAA', 'US-3001', '12:05:00'),
      spot('W5BBB', 'US-3002', '12:10:00', { frequency: '14074.5', mode: 'FT8' }),
      spot('W5CCC', 'US-3001', '12:00:00'), spot('W5CCC', 'US-3001', '12:20:00', { comments: 'QRT, thanks' }),
      spot('W5DDD', 'US-3001', '12:00:00', { invalid: true }), spot('W1AW', 'US-0001', '12:00:00'),
    ]);
  };
  const at = (time) => Date.parse(`${YEAR}-04-${time}Z`);

  assert.deepEqual(await onTheAir(env, at('16T23:59:59'), pota), { phase: 'before' });
  assert.deepEqual(await onTheAir(env, at('19T00:00:00'), pota), { phase: 'after' });
  assert.equal(asked, 0);
  assert.deepEqual(await onTheAir(env, at('17T12:30:00'), pota), {
    phase: 'during', at: `${YEAR}-04-17T12:30:00.000Z`, spots: [
      { call: 'W5BBB', reference: 'US-3002', park: 'Alpha State Park', kHz: 14074.5, mode: 'FT8', at: `${YEAR}-04-17T12:10:00Z` },
      { call: 'W5AAA', reference: 'US-3001', park: 'Alpha State Park', kHz: 14285, mode: 'SSB', at: `${YEAR}-04-17T12:05:00Z` },
    ],
  });
  for (const broken of [async () => new Response('', { status: 500 }), async () => { throw new TypeError('no network'); }]) {
    assert.deepEqual(await onTheAir(env, at('17T12:30:00'), broken), { phase: 'during', failed: true });
  }
  // The only answer that may be kept, and only for a minute.
  assert.equal((await call('/spots.json')).headers.get('cache-control'), 'public, max-age=60');
  assert.equal((await call('/activations.json')).headers.get('cache-control'), 'no-store');
});

test('the old admin addresses lead to the new ones', async () => {
  const target = async (path) => new URL((await call(path, { redirect: 'manual' })).headers.get('location')).pathname;
  assert.equal(await target('/admin'), '/admin/registrations');
  assert.equal(await target('/admin/export.csv'), '/admin/registrations');
  assert.equal(await target('/admin/parks'), '/admin/settings');
  assert.equal((await call('/administrator')).status, 404);
  assert.equal((await call('/admin/remove', { method: 'POST' })).status, 404);
});
