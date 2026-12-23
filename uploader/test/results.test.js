// Publishing a year's results: the public list and the certificates.

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import certificatesWorker from '../../certificates/src/index.js';
import worker from '../src/index.js';
import { ranked } from '../src/results.js';
import { startPlatform } from './helpers/database.js';

const ORIGIN = 'https://logs.example';
const AUTH = { authorization: `Basic ${Buffer.from('admin:correct horse').toString('base64')}`, origin: ORIGIN };

let platform;
let env;
before(async () => {
  platform = await startPlatform();
  env = { ...platform.env, ADMIN_PASSWORD: 'correct horse', ADMIN_LIMIT: undefined, CONTEST_START_UTC: '2031-04-19 00:00:00', CONTEST_END_UTC: '2031-04-20 23:59:59' };
});
after(() => platform.dispose());
beforeEach(() => env.DB.batch(['submissions', 'published_results', 'published_years', 'certificate_years', 'past_results', 'events']
  .map((name) => env.DB.prepare(`DELETE FROM ${name}`))));

const call = (path, init) => worker.fetch(new Request(ORIGIN + path, init), env);
const html = async (path) => (await call(path, { headers: AUTH })).text();
const certificates = async (path) => (await certificatesWorker.fetch(new Request(`https://certificates.example${path}`), env)).json();
const feed = async () => (await (await call('/results.json')).json()).seasons;
async function post(path, fields = {}, headers = AUTH) {
  const body = new FormData();
  body.set('_', '');
  for (const [name, value] of Object.entries(fields)) body.set(name, value);
  const response = await call(path, { method: 'POST', headers, body });
  const location = response.headers.get('location');
  return { status: response.status, saved: location && new URL(location, ORIGIN).searchParams.get('saved') };
}
async function publish(year = '2031') {
  const version = (await html(`/admin/results?year=${year}`)).match(/name="version" value="([0-9a-f]{64})"/)?.[1] || '';
  return (await post('/admin/results/publish', { year, version })).saved;
}

let sent = 0;
async function entry(callsign, score, extra = {}) {
  sent += 1;
  const values = {
    id: crypto.randomUUID(), submitted_at: new Date(Date.UTC(2031, 3, 21) + sent * 1000).toISOString(), contest_year: 2031, callsign, email: `${callsign}@secret.example`.toLowerCase(),
    club_callsign: '', operator_class: 'SOTXP', power_class: 'LOW', total_score: score, cw_qsos: 0, phone_qsos: 0, digital_qsos: 0,
    total_valid_qsos: 0, qso_points: 0, parks_activated: 'US-3001', parks_worked: '', power_multiplier: 1, parks_worked_multiplier: 1,
    parks_activated_multiplier: 1, k5lrk_bonus: 0, multi_park_bonus: 0, photo_report_bonus: 0, total_bonus_points: 0, invalid_qso_count: 0, ...extra,
  };
  const names = Object.keys(values);
  await env.DB.prepare(`INSERT INTO submissions (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).bind(...Object.values(values)).run();
  return values.id;
}

test('nothing is public until it is published, and taking it back hides it again', async () => {
  await entry('W5AAA', 300, { power_class: 'QRP' });
  await entry('W5BBB', 300);
  await entry('W5CCC', 20);
  await entry('W5DDD', 10);
  await entry('W5EEE', 5);
  await entry('W5HHH', 7, { operator_class: 'SO', parks_activated: '' });
  await entry('W5ZZZ', 0);
  assert.deepEqual(await feed(), []);
  assert.deepEqual(await certificates('/api/years'), []);

  assert.match(await html('/admin/results?year=2031'), /Publish 6 results for 2031[\s\S]*Left out[\s\S]*W5ZZZ/);
  assert.match(await publish(), /The 2031 results are on the website/);
  const [season, ...rest] = await feed();
  assert.equal(rest.length, 0);
  assert.deepEqual(season, {
    year: 2031,
    certificates: true,
    top: [
      { category: 'Single Operator (Hunter)', results: [{ place: '1st', call: 'W5HHH', score: 7 }] },
      {
        category: 'Single Operator Texas Activator',
        results: [
          { place: '1st', call: 'W5AAA', score: 300 }, { place: '1st', call: 'W5BBB', score: 300 },
          { place: '2nd', call: 'W5CCC', score: 20 }, { place: '3rd', call: 'W5DDD', score: 10 },
        ],
      },
      { category: 'Top QRP Scores', results: [{ place: '1st', call: 'W5AAA', score: 300 }] },
    ],
    all: [
      { category: 'Single Operator (Hunter)', results: [{ call: 'W5HHH', score: 7 }] },
      {
        category: 'Single Operator Texas Activator',
        results: [['W5AAA', 300], ['W5BBB', 300], ['W5CCC', 20], ['W5DDD', 10], ['W5EEE', 5]].map(([callName, score]) => ({ call: callName, score })),
      },
    ],
  });
  assert.doesNotMatch(await (await call('/results.json')).text(), /secret/);
  assert.deepEqual(await certificates('/api/years'), [2031]);
  assert.equal((await certificates('/api/certificate?callsign=W5CCC&year=2031')).position, '2nd Place');
  assert.match((await certificates('/api/certificate?callsign=W5ZZZ&year=2031')).message, /No submission found/);

  assert.match((await post('/admin/results/withdraw', { year: '2031' })).saved, /off the website/);
  assert.deepEqual(await feed(), []);
  assert.deepEqual(await certificates('/api/years'), []);
  assert.match((await post('/admin/results/withdraw', { year: '2031' })).saved, /^Nothing changed/);
  assert.match(await html('/admin/activity'), /Results taken back[\s\S]*Results published/);
});

test('later uploads change nothing public until the results are published again', async () => {
  await entry('W5AAA', 100);
  await entry('W5BBB', 50);
  await publish();
  assert.doesNotMatch(await html('/admin/results?year=2031'), /Changed since then/);
  await entry('W5BBB', 500);
  await entry('W5CCC', 1);
  assert.equal((await feed())[0].top[0].results[0].call, 'W5AAA');
  assert.equal((await certificates('/api/certificate?callsign=W5BBB&year=2031')).score, 50);
  assert.match(await html('/admin/results?year=2031'), /Changed since then[\s\S]*50 points, now 500[\s\S]*New: 1 point</);
  await publish();
  assert.equal((await feed())[0].top[0].results[0].call, 'W5BBB');
  assert.equal((await certificates('/api/certificate?callsign=W5BBB&year=2031')).score, 500);
});

test('results nobody has seen are not published', async () => {
  await entry('W5AAA', 100);
  const version = (await html('/admin/results?year=2031')).match(/name="version" value="([0-9a-f]+)"/)[1];
  await entry('W5BBB', 50);
  assert.match((await post('/admin/results/publish', { year: '2031', version })).saved, /^Not published: an entry arrived/);
  assert.deepEqual(await feed(), []);
});

test('past years, empty years and other sites cannot publish', async () => {
  await entry('W5AAA', 100, { contest_year: 2030, imported: 1 });
  assert.match(await html('/admin/results?year=2030'), /already on the/);
  assert.match(await publish('2030'), /already final/);
  assert.match(await publish('2029'), /no entries/);
  assert.match((await post('/admin/results/publish', { year: 'x' })).saved, /not a year/);
  assert.equal((await post('/admin/results/publish', { year: '2031' }, { ...AUTH, origin: 'https://elsewhere.example' })).status, 403);
  assert.equal((await call('/admin/results')).status, 401);
  await post('/admin/certificates/year', { year: '2031', open: '1' });
  assert.deepEqual(await certificates('/api/years'), []);
});

test('the newest entry counts unless an admin chose another', async () => {
  const first = await entry('W5AAA', 100);
  const second = await entry('W5AAA', 40, { email: 'other@secret.example' });
  assert.match(await html('/admin/results?year=2031'), /Stations with several entries[\s\S]*Different addresses/);
  await publish();
  assert.equal((await feed())[0].all[0].results[0].score, 40);

  assert.match(await html(`/admin/submission/${first}`), /does not count[\s\S]*Count this one/);
  assert.match((await post(`/admin/submission/${first}/count`)).saved, /now counts for W5AAA/);
  assert.match(await html(`/admin/submission/${second}`), /does not count/);
  assert.match(await html('/admin/entries?year=2031'), new RegExp(`submission/${first}`));
  assert.equal((await feed())[0].all[0].results[0].score, 40);
  await publish();
  assert.equal((await feed())[0].all[0].results[0].score, 100);

  // The choice stands when the station sends another, until the newest is chosen.
  const third = await entry('W5AAA', 70);
  assert.match(await html(`/admin/submission/${third}`), /does not count/);
  await post(`/admin/submission/${third}/count`);
  const fourth = await entry('W5AAA', 80);
  assert.doesNotMatch(await html(`/admin/submission/${fourth}`), /does not count/);
  assert.equal((await post('/admin/submission/none/count')).status, 404);
});

test('equal scores share a place', () => {
  const rows = ranked([5, 9, 9, 1].map((total_score, i) => ({ callsign: `W5AA${i}`, total_score })));
  assert.deepEqual(rows.map((row) => row.place), [1, 1, 2, 3]);
});
