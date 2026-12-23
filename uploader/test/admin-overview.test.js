// The Overview, the search and the reply on an entry's page.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import worker from '../src/index.js';
import { explain, replyText, scoreParts } from '../src/admin/explain.js';
import { startPlatform } from './helpers/database.js';

const ORIGIN = 'https://logs.example';
const AUTH = { authorization: `Basic ${Buffer.from('admin:secret').toString('base64')}` };
const DAY = 86_400_000;
const ago = (ms) => new Date(Date.now() - ms).toISOString();
// The contest that new registrations are for once last year's is long over.
const thisYear = new Date().getUTCFullYear();

let platform;
let env;

before(async () => {
  platform = await startPlatform();
  env = {
    DB: platform.env.DB, BACKUPS: platform.env.BACKUPS, ADMIN_PASSWORD: 'secret',
    CONTEST_START_UTC: `${thisYear - 2}-04-18 00:00:00`, CONTEST_END_UTC: `${thisYear - 2}-04-19 23:59:59`,
  };
});
after(() => platform.dispose());

async function admin(path) {
  const response = await worker.fetch(new Request(ORIGIN + path, { headers: AUTH }), env);
  assert.equal(response.status, 200, path);
  return response.text();
}

const ENTRY = {
  id: 'one', submitted_at: ago(3 * DAY), callsign: 'K5ONE', email: 'one@example.com', operator_class: 'SOTXP', power_class: 'LOW',
  total_score: 79, cw_qsos: 0, phone_qsos: 4, digital_qsos: 0, total_valid_qsos: 4, qso_points: 4, power_multiplier: 2,
  parks_worked_multiplier: 2, parks_activated_multiplier: 2, k5lrk_bonus: 1, multi_park_bonus: 0, photo_report_bonus: 1,
  total_bonus_points: 55, invalid_qso_count: 2,
  invalid_qsos: 'time\nCall:A\nDuplicate\n\ntime\nCall:B\nPark not in valid parks list: US-9999',
  contest_year: thisYear - 2, photo_consent: 1,
};
const insert = (table, row) => env.DB.prepare(
  `INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`,
).bind(...Object.values(row)).run();

test('an empty site says what to set up', async () => {
  const html = await admin('/admin');
  assert.match(html, /The park list is empty/);
  assert.match(html, new RegExp(`The contest dates are still for ${thisYear - 2}`));
  assert.match(html, /No backup in the last two days/);
  assert.match(html, /No entries for/);
});

test('the Overview lists photos to review and stations whose upload failed, until they are dealt with', async () => {
  await insert('parks', { reference: 'US-3001' });
  await insert('submissions', { ...ENTRY, total_score: 79 });
  await insert('files', { id: 'p1', submission_id: 'one', kind: 'photo', name: 'a.jpg', size: 3, uploaded_at: ago(3 * DAY) });
  const event = (callsign, at) => insert('events', { at, kind: 'upload-failed', callsign, file_name: 'x.txt', message: 'x.txt is not a log <b>' });
  await event('K5ONE', ago(4 * DAY)); // sent an entry afterwards
  await event('K5TWO', ago(DAY));
  await event('K5OLD', ago(20 * DAY));

  let html = await admin('/admin');
  assert.match(html, /1 photo from \d{4} to review/);
  assert.match(html, /K5TWO had a problem sending a log/);
  assert.match(html, /x\.txt is not a log &lt;b&gt;/);
  assert.doesNotMatch(html, /K5ONE had a problem|K5OLD had a problem|park list is empty/);
  // The menu counts them on every page.
  assert.match(await admin('/admin/backups'), /Photos <span class="badge">1<.*Activity <span class="badge">1</s);

  await env.DB.prepare("UPDATE files SET photo_status = 'skipped'").run();
  await insert('submissions', { ...ENTRY, id: 'two', callsign: 'K5TWO', email: 'two@example.com', submitted_at: ago(0) });
  html = await admin('/admin');
  assert.doesNotMatch(html, /to review|had a problem/);
});

test('with this contest\'s dates set, only what is left is listed', async () => {
  const future = { ...env, CONTEST_START_UTC: `${thisYear + 1}-04-17 00:00:00`, CONTEST_END_UTC: `${thisYear + 1}-04-19 00:00:00` };
  await env.BACKUPS.put('days/2030-01-01', '', { metadata: { parts: 1, rows: {}, finished: ago(DAY) } });
  await insert('park_updates', { at: ago(DAY), kind: 'unchanged', message: 'Nothing changed' });
  const html = await (await worker.fetch(new Request(`${ORIGIN}/admin`, { headers: AUTH }), future)).text();
  assert.match(html, /Nothing is waiting for you/);
  assert.match(html, /Backups are up to date/);

  await insert('park_updates', { at: ago(0), kind: 'failed', message: 'HTTP 502' });
  assert.match(await admin('/admin'), /The weekly park update failed.*HTTP 502/s);
});

test('the search finds a station by callsign, name or email, and takes % and _ as they are', async () => {
  await insert('registrations', {
    id: 'r1', contest_year: thisYear, registered_at: ago(DAY), callsign: 'K5REG', name: 'Pat <i>Doe', email: 'pat@example.com', operating_class: 'SOTXP', power_class: 'LOW', modes: 'CW',
  });
  assert.match(await admin('/admin/find?q=k5on'), /\/admin\/submission\/one">K5ONE/);
  assert.match(await admin('/admin/find?q=two@example'), /\/admin\/submission\/two">K5TWO/);
  assert.match(await admin('/admin/find?q=doe'), /K5REG.*Pat &lt;i&gt;Doe/s);
  assert.match(await admin('/admin/find?q=K5OLD'), /activity\?callsign=K5OLD/);
  assert.match(await admin('/admin/find?q=%25'), /Nothing found for “%”/);
  assert.match(await admin('/admin/find?q=K5_NE'), /Nothing found/);
  assert.match(await admin('/admin/find?q=%3Cscript%3E'), /Nothing found for “&lt;script&gt;”/);
  assert.match(await admin('/admin/find'), /Type a callsign/);
});

test('an entry that was replaced links to the one that counts', async () => {
  await insert('submissions', { ...ENTRY, id: 'newer', submitted_at: ago(0) });
  assert.match(await admin('/admin/submission/one'), /does not count\. <a href="\/admin\/submission\/newer">/);
  assert.doesNotMatch(await admin('/admin/submission/newer'), /does not count/);
});

test('the reply explains the score and the fixes', () => {
  const text = replyText(ENTRY, true);
  assert.match(text, /^Hello K5ONE,/);
  assert.match(text, /4 points × 6 \+ 55 bonus = 79/);
  assert.match(text, /Bonus: 55 \(worked K5LRK, photo and report\)/);
  assert.match(text, /2 QSOs did not count:\n- 1 QSO is with a park that is not on the park list \(US-9999\)\. Check the number.*\n- 1 QSO is a duplicate\. Nothing to fix/);
  assert.match(text, /send your whole entry again/);
  assert.doesNotMatch(replyText(ENTRY, false), /send your whole entry again/);
});

test('the reply asks for a new entry only when there is something to fix', () => {
  const text = replyText({ ...ENTRY, invalid_qso_count: 1, invalid_qsos: 'time\nCall:A\nDuplicate' }, true);
  assert.match(text, /1 QSO is a duplicate/);
  assert.doesNotMatch(text, /send your whole entry again/);
});

test('an activator who entered as a hunter is told so', () => {
  const invalid = 'time\nCall:A | My Park:US-3051\nMissing park info in sig_info, APP_N1MM_EXCHANGE1, or comment';
  const hunter = { ...ENTRY, operator_class: 'SO', invalid_qso_count: 1, invalid_qsos: invalid };
  assert.match(replyText(hunter, true), /choose an activator class/);
  assert.doesNotMatch(replyText({ ...hunter, invalid_qsos: invalid.replace(' | My Park:US-3051', '') }, true), /choose an activator class/);
});

test('a score whose parts were not recorded is not explained with a sum', () => {
  assert.equal(scoreParts({ ...ENTRY, qso_points: 0 }), null);
  assert.doesNotMatch(replyText({ ...ENTRY, qso_points: 0 }, false), /adds up/);
});

test('an unknown reason is shown as it is', () => {
  assert.deepEqual(explain('Something new'), { why: 'Something new', fix: '' });
});
