// Drives the Worker's request handler against an in-memory D1 database,
// provided by wrangler. No network and no Cloudflare account needed.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { getPlatformProxy } from 'wrangler';

import worker from '../src/index.js';

const ORIGIN = 'https://certificates.example';
const AUTH = { authorization: `Basic ${Buffer.from('admin:correct horse').toString('base64')}`, origin: ORIGIN };

let platform;
let env;

before(async () => {
  platform = await getPlatformProxy({ configPath: fileURLToPath(new URL('../wrangler.jsonc', import.meta.url)), persist: false });
  // The tests ask for more than a visitor would, so the limits are off except where tested.
  env = { ...platform.env, ADMIN_PASSWORD: 'correct horse', CERTIFICATE_LIMIT: undefined, ADMIN_LIMIT: undefined };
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
const saved = (response) => new URL(response.headers.get('location'), ORIGIN).searchParams.get('saved');

function post(path, fields, headers = AUTH) {
  const body = new FormData();
  for (const [name, value] of Object.entries(fields)) body.set(name, value);
  return call(path, { method: 'POST', headers, body });
}

let submitted = 0;
function submission(callsign, score, extra = {}) {
  const values = {
    id: `s${++submitted}`, submitted_at: `2031-04-20T00:00:0${submitted}Z`, contest_year: 2031, callsign, email: 'a@example.com',
    club_callsign: '', operator_class: 'SOTXP', power_class: 'LOW', total_score: score, cw_qsos: 0, phone_qsos: 0, digital_qsos: 0,
    total_valid_qsos: 0, qso_points: 0, parks_activated: '', parks_worked: '', power_multiplier: 1, parks_worked_multiplier: 1,
    parks_activated_multiplier: 1, k5lrk_bonus: 0, multi_park_bonus: 0, photo_report_bonus: 0, total_bonus_points: 0, invalid_qso_count: 0, ...extra,
  };
  const names = Object.keys(values);
  return env.DB.prepare(`INSERT INTO submissions (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).bind(...Object.values(values)).run();
}

test('the admin page needs the password, and forms must come from this site', async () => {
  assert.equal((await call('/admin')).status, 401);
  assert.equal((await call('/admin', { headers: AUTH })).status, 200);
  assert.equal((await post('/admin/year', { year: '2031', open: '1' }, { ...AUTH, origin: 'https://elsewhere.example' })).status, 403);
});

test("the uploader's results are used once their year is opened", async () => {
  await submission('W5AAA', 50);
  await submission('W5AAA', 200, { parks_activated: 'US-3001\nUS-3002\nUS-3003\nUS-3004\nUS-3005', parks_worked: 'US-3001', k5lrk_bonus: 1 });
  await submission('W5BBB', 100);

  assert.equal((await call('/api/certificate?callsign=W5AAA&year=2031')).status, 404);
  assert.deepEqual(await (await call('/api/years')).json(), []);
  await post('/admin/year', { year: '2031', open: '1' });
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

  await post('/admin/year', { year: '2031', open: '0' });
  assert.equal((await call('/api/certificate?callsign=W5AAA&year=2031')).status, 404);
});

test('past results are imported, and importing again replaces them', async () => {
  const header = 'Contest year,Callsign,Email,Club Callsign,Total Score,Operator Class,Parks Activated,Parks Worked,K5LRK Bonus,Multiple Parks Bonus';
  const file = (text) => ({ file: new File([text], 'archive.csv', { type: 'text/csv' }) });
  assert.match(saved(await post('/admin/import', file('a,b\n1,2'))), /^Nothing imported/);
  assert.match(saved(await post('/admin/import', file(`${header}\n2030,W5AAA,a@example.com,,10,SO,,,FALSE,FALSE\n2030,W5BBB,,,20,SO,,,,`))), /2030: 2 stations/);
  assert.equal((await (await call('/api/certificate?callsign=W5AAA&year=2030')).json()).position, '2nd Place');
  assert.match(saved(await post('/admin/import', file(`${header}\n2030,W5AAA,,,10,SO,,,TRUE,`))), /2030: 1 stations/);
  assert.deepEqual((await (await call('/api/certificate?callsign=W5AAA&year=2030')).json()).awards, ['K5LRK Special Event Certificate']);
  assert.match(await (await call('/admin', { headers: AUTH })).text(), /Close 2030/);
});
