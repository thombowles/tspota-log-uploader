// Drives the Worker's request handler against an in-memory D1 database,
// provided by wrangler. No network and no Cloudflare account needed.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { getPlatformProxy } from 'wrangler';

import worker from '../src/index.js';

const ORIGIN = 'https://certificates.example';

let platform;
let env;

before(async () => {
  platform = await getPlatformProxy({ configPath: fileURLToPath(new URL('../wrangler.jsonc', import.meta.url)), persist: false });
  // The tests ask for more than a visitor would, so the limits are off except where tested.
  env = { ...platform.env, CERTIFICATE_LIMIT: undefined };
  for (const path of ['../../uploader/migrations/', '../migrations/']) {
    const folder = new URL(path, import.meta.url);
    for (const name of fs.readdirSync(folder).sort()) {
      const sql = fs.readFileSync(new URL(name, folder), 'utf8').replace(/--.*$/gm, '');
      await env.DB.batch(sql.split(';').map((s) => s.trim()).filter(Boolean).map((s) => env.DB.prepare(s)));
    }
  }
});

after(() => platform.dispose());

const call = (path, init) => worker.fetch(new Request(ORIGIN + path, init), env);
const open = (year) => env.DB.prepare('INSERT INTO certificate_years (contest_year) VALUES (?)').bind(year).run();

function publish(callsign, score, extra = {}) {
  const values = {
    contest_year: 2031, callsign, club_callsign: '', operator_class: 'SOTXP', power_class: 'LOW', total_score: score,
    parks_activated: '', parks_worked: '', k5lrk_bonus: 0, multi_park_bonus: 0, ...extra,
  };
  const names = Object.keys(values);
  return env.DB.prepare(`INSERT INTO published_results (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).bind(...Object.values(values)).run();
}

test('published results are used once their year is opened', async () => {
  await publish('W5AAA', 200, { parks_activated: 'US-3001\nUS-3002\nUS-3003\nUS-3004\nUS-3005', parks_worked: 'US-3001', k5lrk_bonus: 1 });
  await publish('W5BBB', 100);

  assert.equal((await call('/api/certificate?callsign=W5AAA&year=2031')).status, 404);
  assert.deepEqual(await (await call('/api/years')).json(), []);
  await open(2031);
  assert.deepEqual(await (await call('/api/years')).json(), [2031]);

  const { date, ...first } = await (await call('/api/certificate?callsign=w5aaa&year=2031')).json();
  assert.match(date, /^[A-Z][a-z]+ \d{1,2}, \d{4}$/);
  assert.deepEqual(first, {
    callsign: 'W5AAA', year: 2031, position: '1st Place', operatorClass: 'SOTXP', score: 200,
    awards: ['K5LRK Special Event Certificate', 'Activate 5 Parks Certificate'],
  });
  const second = await (await call('/api/certificate?callsign=W5BBB&year=2031')).json();
  assert.equal(second.position, '2nd Place');
  assert.deepEqual(second.awards, []);
  const missing = await call('/api/certificate?callsign=W5ZZZ&year=2031');
  assert.equal(missing.status, 404);
  assert.match((await missing.json()).message, /No submission found for callsign W5ZZZ in 2031/);

  await env.DB.prepare('DELETE FROM certificate_years').run();
  assert.equal((await call('/api/certificate?callsign=W5AAA&year=2031')).status, 404);
});

test("imported results are used instead of published ones", async () => {
  await env.DB.prepare(`INSERT INTO past_results (contest_year, callsign, club_callsign, operator_class, total_score, parks_activated, parks_worked, k5lrk_bonus, multi_park_bonus)
    VALUES (2031, 'W5BBB', '', 'SOTXP', 300, 0, 0, 1, 0)`).run();
  await open(2031);
  const found = await (await call('/api/certificate?callsign=W5BBB&year=2031')).json();
  assert.deepEqual([found.position, found.score, found.awards], ['1st Place', 300, ['K5LRK Special Event Certificate']]);
});

test('a station over the years shows only open years', async () => {
  await publish('W5CCC', 40, { contest_year: 2032, power_class: 'QRP', parks_activated: 'US-3001\nUS-3002' });
  await publish('W5BBB', 90, { contest_year: 2032, power_class: 'QRP' });
  await publish('W5CCC', 70, { contest_year: 2033 });
  await open(2032);
  const station = async (callsign) => (await call(`/api/station?callsign=${callsign}`)).json();
  assert.deepEqual(await station('w5ccc'), {
    callsign: 'W5CCC',
    years: [{
      year: 2032, position: '2nd Place', operatorClass: 'SOTXP', score: 40, awards: [],
      qrpPosition: '2nd Place', parksActivated: ['US-3001', 'US-3002'], parksWorked: [],
    }],
  });
  assert.deepEqual((await station('W5BBB')).years.map(({ year }) => year), [2032, 2031]);
  assert.deepEqual((await station('W5ZZZ')).years, []);
});

test("an imported year's parks come from its entry, once each, and only when the year is open", async () => {
  const entry = (year, imported, parks) => env.DB.prepare(
    `INSERT INTO submissions (id, submitted_at, contest_year, imported, callsign, email, operator_class, power_class, total_score, cw_qsos, phone_qsos,
       digital_qsos, total_valid_qsos, qso_points, parks_activated, parks_worked, power_multiplier, parks_worked_multiplier, parks_activated_multiplier,
       k5lrk_bonus, multi_park_bonus, photo_report_bonus, total_bonus_points, invalid_qso_count)
     VALUES (?, '', ?, ?, 'W5DDD', 'private@example.com', 'SOTXP', 'LOW', 9, 0, 0, 0, 0, 0, ?, 'US-3009', 1, 1, 1, 0, 0, 0, 0, 0)`,
  ).bind(crypto.randomUUID(), year, imported, parks).run();
  const past = (year) => env.DB.prepare(`INSERT INTO past_results (contest_year, callsign, club_callsign, operator_class, total_score, parks_activated, parks_worked, k5lrk_bonus, multi_park_bonus)
    VALUES (?, 'W5DDD', '', 'SOTXP', 9, 2, 1, 0, 0)`).bind(year).run();
  await entry(2021, 1, 'US-3001\nUS-3001');
  await entry(2021, 0, 'US-3555');
  await entry(2020, 1, 'US-3002');
  await Promise.all([past(2021), past(2020), open(2021)]);
  const text = await (await call('/api/station?callsign=W5DDD')).text();
  assert.doesNotMatch(text, /private/);
  assert.deepEqual(JSON.parse(text).years.map(({ year, parksActivated, parksWorked }) => ({ year, parksActivated, parksWorked })), [
    { year: 2021, parksActivated: ['US-3001'], parksWorked: ['US-3009'] },
  ]);
});

test('the old admin address leads to the new one', async () => {
  const response = await call('/admin', { redirect: 'manual' });
  assert.equal(response.status, 302);
  assert.equal(new URL(response.headers.get('location')).pathname, '/admin/certificates');
});
