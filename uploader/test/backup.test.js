// Fills a database, backs it up as the nightly runs would, downloads the
// backup, restores it into the emptied database and compares.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { getPlatformProxy } from 'wrangler';

import { NOT_BACKED_UP, TABLES } from '../src/backup.js';
import worker from '../src/index.js';
import { restoreSql } from '../tools/restore.mjs';

const ORIGIN = 'https://logs.example';
const AUTH = { authorization: `Basic ${Buffer.from('admin:secret').toString('base64')}` };
const NIGHT = Date.parse('2030-04-20T07:00:00Z');

let platform;
let env;

before(async () => {
  platform = await getPlatformProxy({
    configPath: fileURLToPath(new URL('../wrangler.jsonc', import.meta.url)),
    persist: false,
  });
  env = { ...platform.env, ADMIN_PASSWORD: 'secret', ADMIN_LIMIT: undefined };
  // All three Workers' tables: they share the database.
  for (const folder of ['../migrations/', '../../registration/migrations/', '../../certificates/migrations/']) {
    const url = new URL(folder, import.meta.url);
    const schema = fs.readdirSync(url).sort().map((name) => fs.readFileSync(new URL(name, url), 'utf8')).join('\n');
    const statements = schema.replace(/^\s*--.*$/gm, '').split(';').map((sql) => sql.trim()).filter(Boolean);
    await env.DB.batch(statements.map((sql) => env.DB.prepare(sql)));
  }
});

after(() => platform.dispose());

const insert = (table, row) => env.DB.prepare(
  `INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`,
).bind(...Object.values(row));

const submission = (id, more) => insert('submissions', {
  id, submitted_at: '2030-04-14T12:00:00.000Z', contest_year: 2030, callsign: 'K5AAA', email: 'a@example.com',
  operator_class: 'SO', power_class: 'LOW', total_score: 10, cw_qsos: 0, phone_qsos: 5, digital_qsos: 0,
  total_valid_qsos: 5, qso_points: 10, power_multiplier: 1, parks_worked_multiplier: 1, parks_activated_multiplier: 1,
  k5lrk_bonus: 0, multi_park_bonus: 0, photo_report_bonus: 0, total_bonus_points: 0, invalid_qso_count: 0, ...more,
});

const file = (id, submissionId, kind, text, more) => [
  insert('files', { id, submission_id: submissionId, kind, name: `${id}.x`, size: text.length, uploaded_at: '2030-04-14T11:00:00.000Z', ...more }),
  insert('file_data', { file_id: id, data: text }),
];

const get = (path) => worker.fetch(new Request(ORIGIN + path, { headers: AUTH }), env);

// Runs every five minutes, as the cron does, until a run changes nothing.
async function night(start, runs = 60) {
  let before = await env.BACKUPS.get('progress');
  for (let i = 0; i < runs; i++) {
    await worker.scheduled({ scheduledTime: start + i * 300_000 }, env);
    const now = await env.BACKUPS.get('progress');
    if (now === before) return i;
    before = now;
  }
  throw new Error('The backup did not finish in one night.');
}

const dump = async () => Object.fromEntries(await Promise.all([...TABLES.map((t) => t.name), 'file_data'].map(async (name) => {
  const rows = (await env.DB.prepare(`SELECT * FROM ${name}`).all()).results.filter((row) => !String(row.id ?? row.file_id).startsWith('pending'));
  return [name, rows.map((row) => JSON.stringify(row)).sort()];
})));

test('every table is either backed up or left out on purpose', async () => {
  const { results } = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'").all();
  assert.deepEqual(results.map((row) => row.name).sort(), [...TABLES.map((t) => t.name), ...NOT_BACKED_UP].sort());
});

test('a backup restores to exactly what was there', async () => {
  const awkward = "It's 73 – 📻\r\n\0'; DROP TABLE files; --";
  const bigLog = `${awkward}${'é📻\'x'.repeat(200_000)}`;
  await env.DB.batch([
    insert('settings', { key: 'contest_start', value: '2030-04-13 00:00:00' }),
    insert('parks', { reference: 'US-3001' }),
    insert('park_details', { reference: 'US-3001', name: "Big Bend's", latitude: 29.123456789012345, longitude: -103.1 }),
    insert('park_updates', { at: '2030-04-07T08:00:00Z', kind: 'updated', message: 'x' }),
    insert('certificate_years', { contest_year: 2029 }),
    insert('past_results', {
      contest_year: 2024, callsign: 'K5OLD', club_callsign: '', operator_class: 'SO', total_score: 1,
      parks_activated: 0, parks_worked: 1, k5lrk_bonus: 0, multi_park_bonus: 0,
    }),
    insert('registrations', {
      id: 'r1', contest_year: 2030, registered_at: '2030-01-01T00:00:00Z', callsign: 'K5AAA', name: 'Ann',
      email: 'a@example.com', operating_class: 'SO', power_class: 'LOW', modes: 'CW', comments: awkward,
    }),
    submission('s1', { activation_report: awkward }),
    // Together more than one run may copy.
    ...Array.from({ length: 12 }, (_, i) => submission(`many${i}`, { invalid_qsos: `${i} `.padEnd(120_000, "bad ' ") })),
    submission('s2', { submitted_at: '2030-04-15T12:00:00.000Z', photo_consent: 1 }),
    ...file('log1', 's1', 'log', bigLog, { errors: '[]', qsos: JSON.stringify(Array(5000).fill({ call: "W5'A" })) }),
    ...file('log2', 's1', 'log', '', { errors: '["Empty"]', qsos: '[]' }),
    ...file('photo1', 's2', 'photo', '/9j/'.padEnd(1_499_000, 'A'), { photo_status: 'published', caption: 'Sunset' }),
    ...file('photo2', 's2', 'photo', '/9j/'.padEnd(1_499_000, 'B')),
    ...file('pending1', null, 'log', 'never submitted', { errors: '[]', qsos: '[]' }),
  ]);
  const original = await dump();
  assert.ok(await night(NIGHT) >= 5, 'the work is spread over several runs');

  const html = await (await get('/admin/backups')).text();
  assert.match(html, /<a href="\/admin\/backups\/2030-04-20">/);
  assert.match(html, /All files are copied/);

  const downloads = [];
  for (const name of ['2030-04-20', 'files-2030-1']) {
    const response = await get(`/admin/backups/${name}`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    downloads.push((await response.text()).split('\n'));
  }
  assert.doesNotMatch(downloads.flat().join('\n'), /pending1/);

  let report;
  const sql = [];
  for await (const statement of restoreSql(downloads, (r) => { report = r; })) sql.push(statement);
  assert.deepEqual(report.missing, []);
  assert.equal(report.files, 4);
  assert.ok(sql.every((statement) => Buffer.byteLength(statement) <= 100_000));

  await env.DB.batch(Object.keys(original).map((name) => env.DB.prepare(`DELETE FROM ${name}`)));
  for (let i = 0; i < sql.length; i += 50) await env.DB.batch(sql.slice(i, i + 50).map((s) => env.DB.prepare(s)));
  assert.deepEqual(await dump(), original);

  await assert.rejects(async () => {
    for await (const _ of restoreSql([downloads[0].slice(0, -2)]));
  }, /incomplete/);
});

test('the next night copies the tables again but only new files', async () => {
  await env.DB.batch([submission('s3', { submitted_at: '2030-04-20T12:00:00.000Z' }), ...file('log3', 's3', 'log', 'new', { errors: '[]', qsos: '[]' })]);
  await env.BACKUPS.delete('files/2030/log1');
  await night(NIGHT + 86_400_000);
  const names = (await env.BACKUPS.list({ prefix: 'files/' })).keys.map((key) => key.name);
  assert.deepEqual(names.sort(), ['log2', 'log3', 'photo1', 'photo2'].map((id) => `files/2030/${id}`));
  const days = (await env.BACKUPS.list({ prefix: 'days/' })).keys;
  assert.deepEqual(days.map((key) => key.name), ['days/2030-04-20', 'days/2030-04-21']);
  assert.equal(days[1].metadata.rows.submissions, 15);
});

test('backups need the password, and an unknown one is not found', async () => {
  const open = await worker.fetch(new Request(`${ORIGIN}/admin/backups/2030-04-20`), env);
  assert.equal(open.status, 401);
  assert.equal((await get('/admin/backups/2030-01-01')).status, 404);
  assert.equal((await get('/admin/backups/files-2030-2')).status, 404);
  assert.equal((await get('/admin/backups/progress')).status, 404);
});

test('a failing backup is reported under Activity once an hour', async () => {
  const broken = { ...env, BACKUPS: undefined };
  await worker.scheduled({ scheduledTime: NIGHT }, broken);
  await worker.scheduled({ scheduledTime: NIGHT + 300_000 }, broken);
  const { results } = await env.DB.prepare("SELECT message FROM events WHERE kind = 'backup-failed'").all();
  assert.equal(results.length, 1);
});
