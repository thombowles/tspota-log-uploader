// "Answer an email": who an email is from, and the draft reply. All made up.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import worker from '../src/index.js';
import { readEmail } from '../src/admin/read-email.js';
import { startPlatform } from './helpers/database.js';

const ORIGIN = 'https://logs.example';
const AUTH = { authorization: `Basic ${Buffer.from('admin:secret').toString('base64')}` };
const ago = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
const YEAR = new Date().getUTCFullYear() + 1;

let platform;
let env;
before(async () => {
  platform = await startPlatform();
  env = {
    DB: platform.env.DB, ADMIN_PASSWORD: 'secret', CONTEST_START_UTC: `${YEAR}-04-17 00:00:00`, CONTEST_END_UTC: `${YEAR}-04-18 23:59:59`,
  };
  await insert('parks', { reference: 'US-3051' });
  await insert('submissions', ENTRY);
});
after(() => platform.dispose());

const insert = (table, row) => env.DB.prepare(
  `INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`,
).bind(...Object.values(row)).run();

async function answer(email, more = []) {
  const response = await worker.fetch(new Request(`${ORIGIN}/admin/support`, {
    method: 'POST', headers: { ...AUTH, origin: ORIGIN }, body: new URLSearchParams([['email', email], ...more]),
  }), env);
  assert.equal(response.status, 200);
  const html = await response.text();
  return { html, title: html.match(/<h1>(.*?)<\/h1>/)[1], draft: html.match(/<textarea id="reply"[^>]*>\n([^]*?)<\/textarea>/)?.[1] };
}

const ENTRY = {
  id: 'one', submitted_at: ago(200), callsign: 'K5ONE', email: 'One@Example.com', operator_class: 'SO', power_class: 'LOW',
  total_score: 16, cw_qsos: 0, phone_qsos: 4, digital_qsos: 0, total_valid_qsos: 4, qso_points: 4, power_multiplier: 2,
  parks_worked_multiplier: 2, parks_activated_multiplier: 0, k5lrk_bonus: 0, multi_park_bonus: 0, photo_report_bonus: 0,
  total_bonus_points: 0, invalid_qso_count: 1, invalid_qsos: 'time\nCall:A\nMissing park info in sig_info, APP_N1MM_EXCHANGE1, or comment',
  contest_year: YEAR - 1,
};

test('reads who wrote an email, what they ask and for which year', () => {
  const email = readEmail(`From: Pat <pat@example.com>
Date: Tue, Dec 22, 2026 at 3:12 PM
To: k5lrk.tx@gmail.com
Subject: My score

I worked K5XYZ/P and w5abc on 20 meters with N1MM, but it says I have no contacts for the 2025 contest. Why?

73, Pat
ke5cw`);
  assert.deepEqual(email.addresses, ['pat@example.com']);
  assert.equal(email.year, 2025);
  assert.deepEqual(email.topics, ['score']);
  assert.deepEqual(email.callsigns.filter((c) => c.signed).map((c) => c.callsign), ['KE5CW']);
  assert.deepEqual(email.callsigns.map((c) => c.callsign), ['K5XYZ', 'W5ABC', 'KE5CW', 'N1MM']);
});

test('dates, park numbers and modes are not years or callsigns', () => {
  const email = readEmail('On Dec 22, 2026 at 3 PM W5ABC wrote:\nUS-3051 and US3051 on FT8, 12/20/2026, 2026-04-18');
  assert.equal(email.year, null);
  assert.deepEqual(email.callsigns.map((c) => c.callsign), ['W5ABC']);
});

test('pasted results give the score, not the stations worked', () => {
  const email = readEmail(`Please help
TSPOTA Log Submission Results
TOTAL SCORE: 16
Total Valid QSOs: 4
2026-04-18 00:00:00Z | Call:W5ABC | Mode:SSB | Band:20M
 Missing park info`);
  assert.deepEqual(email.results, { score: 16, valid: 4 });
  assert.deepEqual(email.callsigns, []);
  assert.deepEqual(email.topics, ['score']);
});

test('a hostile paste takes no time', () => {
  const start = performance.now();
  for (const text of ['a'.repeat(200_000), 'a@'.repeat(100_000), 'W5'.repeat(100_000), '> '.repeat(100_000), 'aaa 1 '.repeat(40_000), '\n'.repeat(100_000), 'a@a.'.repeat(50_000)]) readEmail(text);
  assert.ok(performance.now() - start < 1000);
});

test('the sender\'s address finds the entry, and the draft explains it', async () => {
  const { html, title, draft } = await answer('From: one@example.com\n\nI worked K5TWO. Why is my score so low? <script>alert(1)</script>');
  assert.equal(title, 'K5ONE');
  assert.match(draft, /^Hello K5ONE,\n\nYour TSPOTA \d{4} entry scored 16 points/);
  assert.match(draft, /1 QSO has no park number\. Add the park/);
  assert.doesNotMatch(draft, /send your whole entry again/); // that contest is over
  assert.doesNotMatch(html, /<script>alert|No address in this email/);
});

test('pasted results alone find the station', async () => {
  assert.equal((await answer('Hi\nTSPOTA Log Submission Results\nTOTAL SCORE: 16\nTotal Valid QSOs: 4')).title, 'K5ONE');
});

test('an address that is not on the entry is pointed out', async () => {
  const { html } = await answer('From: someone@else.example\n\nPlease change my score\n\nK5ONE');
  assert.match(html, /No address in this email matches/);
  assert.doesNotMatch(html.match(/<textarea id="reply"[^]*?<\/textarea>/)[0], /example\.com/i);
});

test('a refused file and an unfinished form are explained', async () => {
  await insert('events', { at: ago(1), kind: 'upload-failed', callsign: 'K5TWO', file_name: 'log.csv', message: 'log.csv is not an ADIF file (.adi or .adif).' });
  await insert('events', { at: ago(1), kind: 'server-error', callsign: 'K5TWO', message: '/api/submit: D1_ERROR secret detail' });
  await insert('files', { id: 'f', kind: 'log', name: 'late.adi', size: 9, uploaded_at: ago(0.5), errors: '[]', qsos: '[{},{}]', callsign: 'K5TWO' });
  const { draft, html } = await answer('My log will not upload!\n73 K5TWO');
  assert.match(draft, new RegExp(`can&#39;t find a ${YEAR} entry from K5TWO`));
  assert.match(draft, /We did receive your file late\.adi, but the form was not finished/);
  assert.match(draft, /- log\.csv is not an ADIF file/);
  assert.match(draft, /FAQ page has steps/);
  assert.match(draft, /Our site had trouble/);
  assert.doesNotMatch(draft, /D1_ERROR/);
  assert.match(html, /D1_ERROR/); // the admin sees it
});

test('certificates, registration and dates', async () => {
  await insert('certificate_years', { contest_year: YEAR - 1 });
  let { draft } = await answer('How do I get my certificate? And when is the contest?\nK5ONE');
  assert.match(draft, new RegExp(`download your ${YEAR - 1} certificate`));
  assert.match(draft, /contest runs from .*7:00 PM to .*7:00 PM, Texas time/);
  assert.doesNotMatch(draft, /How it adds up/);

  ({ draft } = await answer('Am I registered?\nK5ONE'));
  assert.match(draft, new RegExp(`can&#39;t find a registration from K5ONE for ${YEAR}`));
  await insert('registrations', {
    id: 'r', contest_year: YEAR, registered_at: ago(1), callsign: 'K5ONE', name: 'Pat', email: 'one@example.com', operating_class: 'SOTXP', power_class: 'LOW', modes: 'CW',
  });
  ({ draft } = await answer('Am I registered?\nK5ONE'));
  assert.match(draft, new RegExp(`K5ONE is registered for the ${YEAR} contest`));
});

test('the station, contest and topics can be changed', async () => {
  const { title, draft } = await answer('My certificate\nK5TWO', [['station', 'k5one'], ['year', String(YEAR)], ['chosen', '1'], ['topic', 'score']]);
  assert.equal(title, 'K5ONE');
  assert.match(draft, new RegExp(`can&#39;t find a ${YEAR} entry`));
  assert.doesNotMatch(draft, /ertificate/);
});

test('an email with no callsign asks for one', async () => {
  const { title, draft } = await answer('It does not work');
  assert.equal(title, 'No station found');
  assert.match(draft, /^Hello,\n\n.*Which station callsign/);
});

test('looking up an email changes nothing', async () => {
  const counts = async () => JSON.stringify((await env.DB.batch(['submissions', 'events', 'files', 'settings', 'registrations']
    .map((table) => env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`)))).map((r) => r.results[0].n));
  const before_ = await counts();
  await answer('Delete my entry\nK5ONE');
  assert.equal(await counts(), before_);
});
