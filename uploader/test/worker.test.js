// Drives the Worker's request handler against a real (in-memory) D1 database,
// provided by wrangler. No network and no Cloudflare account needed.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import worker from '../src/index.js';
import { startPlatform } from './helpers/database.js';

const ORIGIN = 'https://logs.example';
const PASSWORD = 'correct horse';
const AUTH = { authorization: `Basic ${Buffer.from(`admin:${PASSWORD}`).toString('base64')}` };
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 1)]).toString('base64');

const HEADER = '<ADIF_VER:5>3.1.4 <EOH>\n';
const record = (call, extra = '') => `<CALL:${call.length}>${call} <BAND:3>20M <MODE:3>SSB <QSO_DATE:8>20300413 <TIME_ON:4>1500 ${extra}<EOR>\n`;

let platform;
let env;

before(async () => {
  platform = await startPlatform();
  // The tests ask for more than a visitor would, so the limits are off except where tested.
  env = { ...platform.env, ADMIN_PASSWORD: PASSWORD, UPLOAD_LIMIT: undefined, SUBMIT_LIMIT: undefined, ADMIN_LIMIT: undefined };
});

after(() => platform.dispose());

function call(path, init = {}) {
  return worker.fetch(new Request(ORIGIN + path, init), env);
}

async function upload(kind, name, body) {
  const response = await call(`/api/files?kind=${kind}&name=${encodeURIComponent(name)}`, { method: 'POST', body });
  return { status: response.status, ...(await response.json()) };
}

async function submit(form) {
  const response = await call('/api/submit', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'operator@example.com', operatorClass: 'SO', powerClass: 'LOW', ...form }),
  });
  return { status: response.status, ...(await response.json()) };
}

function adminPost(path, fields, headers = { ...AUTH, origin: ORIGIN }) {
  return call(path, { method: 'POST', headers, body: new URLSearchParams(fields) });
}

test('the admin pages need the password', async () => {
  assert.equal((await call('/admin')).status, 401);
  const wrong = { authorization: `Basic ${Buffer.from('admin:wrong').toString('base64')}` };
  assert.equal((await call('/admin', { headers: wrong })).status, 401);
  assert.equal((await call('/admin/export.csv')).status, 401);
  assert.equal((await call('/admin', { headers: AUTH })).status, 200);
});

test('admin forms posted from another site are refused', async () => {
  const response = await adminPost('/admin/parks', { parks: 'US-3001' }, { ...AUTH, origin: 'https://elsewhere.example' });
  assert.equal(response.status, 403);
});

test('a log cannot be scored before the park list is filled in', async () => {
  const log = await upload('log', 'early.adi', HEADER + record('W5AAA'));
  const result = await submit({ callsign: 'K5AAA', logIds: [log.id] });
  assert.equal(result.status, 500);
  assert.equal(result.success, false);
});

test('the park list and contest dates are set on the admin page', async () => {
  let response = await adminPost('/admin/parks', { parks: 'us-3001\nUS-3002, US-3003\nUS-13588\nUS-3001' });
  assert.equal(response.status, 303);
  assert.match(decodeURIComponent(response.headers.get('location')), /Park list saved: 4 parks/);

  response = await adminPost('/admin/parks', { parks: 'US-3001\nnot a park' });
  assert.match(decodeURIComponent(response.headers.get('location')), /Not saved/);

  response = await adminPost('/admin/settings', { contest_start: '2030-04-13 00:00:00', contest_end: '2030-04-12 00:00:00' });
  assert.match(decodeURIComponent(response.headers.get('location')), /Not saved: the end must be after the start/);

  response = await adminPost('/admin/settings', { contest_start: '2030-04-13 00:00:00', contest_end: '2030-04-14 23:59:59' });
  assert.match(decodeURIComponent(response.headers.get('location')), /Contest dates saved/);

  const html = await (await call('/admin/settings', { headers: AUTH })).text();
  assert.match(html, /Valid parks \(4\)/);
  assert.match(html, /value="2030-04-13 00:00:00"/);
});

test('the website can fetch what it needs to check a log in the browser', async () => {
  const response = await call('/api/rules');
  assert.equal(response.headers.get('access-control-allow-origin'), '*');
  assert.deepEqual(await response.json(), {
    success: true,
    year: 2030,
    contestStart: Date.UTC(2030, 3, 13),
    contestEnd: Date.UTC(2030, 3, 14, 23, 59, 59),
    hostCallsign: 'K5LRK',
    parks: ['US-13588', 'US-3001', 'US-3002', 'US-3003'],
  });
});

test('uploads are checked', async () => {
  assert.equal((await upload('log', 'notes.txt', HEADER)).status, 400);
  assert.equal((await upload('photo', 'page.jpg', Buffer.from('<html>').toString('base64'))).status, 400);
  assert.equal((await upload('photo', 'photo.jpg', 'not base64!')).status, 400);
  assert.equal((await upload('photo', 'big.jpg', '/9j/' + 'A'.repeat(1_500_000))).status, 413);
  assert.equal((await upload('other', 'x.adi', HEADER)).status, 400);
  assert.equal((await upload('log', 'huge.adi', HEADER + 'x'.repeat(1_500_001))).status, 413);

  const broken = await upload('log', 'broken.adi', record('W5AAA'));
  assert.equal(broken.status, 200);
  assert.deepEqual(broken.errors, ['Invalid ADIF file: Missing <EOH> tag.']);
});

test('the form fields are checked', async () => {
  const log = await upload('log', 'fields.adi', HEADER + record('W5AAA'));
  const good = { callsign: 'K5AAA', logIds: [log.id] };
  assert.match((await submit({ ...good, callsign: '' })).message, /callsign/);
  assert.match((await submit({ ...good, email: 'nobody' })).message, /email/);
  assert.match((await submit({ ...good, operatorClass: 'XX' })).message, /operator class/);
  assert.match((await submit({ ...good, powerClass: '' })).message, /power class/);
  assert.match((await submit({ ...good, logIds: [] })).message, /at least one ADIF file/);
  assert.match((await submit({ ...good, operatorClass: 'SOTXP', clubCallsign: 'NOPE' })).message, /club callsign/);
  assert.equal((await submit({ ...good, logIds: ['00000000-0000-4000-8000-000000000000'] })).status, 409);
  assert.equal((await submit({ ...good, logIds: ["x' OR 1=1 --"] })).status, 400);
});

test('an activator submits logs, a photo and a report, and the admin sees all of it', async () => {
  const first = await upload('log', 'K5AAA@US-3001-20300413.adi', HEADER + record('W5AAA') + record('W5AAB', '<SIG_INFO:7>US-3002 '));
  const second = await upload('log', 'K5AAA@US-3002-20300413.adi', HEADER + record('W5AAA') + record('K5LRK'));
  const photo = await upload('photo', 'tent.jpg', JPEG);
  assert.deepEqual([first.status, second.status, photo.status], [200, 200, 200]);

  const result = await submit({
    callsign: 'k5aaa', operatorClass: 'SOTXP', powerClass: 'QRP', clubCallsign: 'W5CLB',
    activationReport: '=HYPERLINK("https://elsewhere.example")', logIds: [first.id, second.id], photoIds: [photo.id], photoConsent: 'yes',
  });
  assert.equal(result.status, 200);
  const score = result.overallScore;
  // 4 phone QSOs x (QRP 3 + 1 park worked + 2 parks activated) + K5LRK 5 + photo and report 50.
  assert.equal(score.totalScore, 4 * (3 + 1 + 2) + 5 + 50);
  assert.deepEqual(score.parksActivatedList, ['US-3001', 'US-3002']);
  assert.equal(score.photoReportBonus, true);

  // The same uploads cannot be submitted twice.
  assert.equal((await submit({ callsign: 'K5AAA', logIds: [first.id] })).status, 409);

  const overview = await (await call('/admin/entries', { headers: AUTH })).text();
  const link = overview.match(/\/admin\/submission\/[0-9a-f-]{36}/)[0];
  const detail = await (await call(link, { headers: AUTH })).text();
  assert.match(detail, /K5AAA, 79 points/);
  assert.match(detail, /K5AAA@US-3001-20300413\.adi/);
  assert.match(detail, /operator@example\.com/);

  const fileLinks = [...detail.matchAll(/href="(\/admin\/file\/[0-9a-f-]{36})"/g)].map((match) => match[1]);
  assert.equal(fileLinks.length, 3);
  const logFile = await call(fileLinks[0], { headers: AUTH });
  assert.match(logFile.headers.get('content-type'), /^text\/plain/);
  assert.match(logFile.headers.get('content-disposition'), /attachment/);
  assert.match(await logFile.text(), /<CALL:5>W5AAA/);
  const photoFile = await call(fileLinks[2], { headers: AUTH });
  assert.equal(photoFile.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await photoFile.arrayBuffer()), Buffer.from(JPEG, 'base64'));
  assert.equal((await call(fileLinks[0])).status, 401);
});

test('a hunter cannot claim the activator extras', async () => {
  const log = await upload('log', 'hunter.adi', HEADER + record('W5AAA', '<STATION_CALLSIGN:5>K5HHH <SIG_INFO:7>US-3001 '));
  const photo = await upload('photo', 'shack.jpg', JPEG);
  const result = await submit({ callsign: 'K5HHH', clubCallsign: 'W5CLB', activationReport: 'x', logIds: [log.id], photoIds: [photo.id] });
  assert.equal(result.overallScore.photoReportBonus, false);
  const row = await env.DB.prepare("SELECT club_callsign, activation_report FROM submissions WHERE callsign = 'K5HHH'").first();
  assert.deepEqual(row, { club_callsign: '', activation_report: '' });
});

test('submitting again replaces the earlier entry in the standings and the export', async () => {
  const log = await upload('log', 'K5AAA@US-3001-20300414.adi', HEADER + record('W5AAC'));
  await new Promise((resolve) => setTimeout(resolve, 5)); // a later timestamp than the first submission
  const result = await submit({ callsign: 'K5AAA', operatorClass: 'SOTXP', logIds: [log.id] });
  assert.equal(result.overallScore.totalScore, 1 * (2 + 0 + 1));

  const current = await (await call('/admin/entries', { headers: AUTH })).text();
  assert.equal(current.match(/>K5AAA</g).length, 1);
  const all = await (await call('/admin/entries?all=1', { headers: AUTH })).text();
  assert.equal(all.match(/>K5AAA</g).length, 2);
  assert.match(all, /\(not counted\)/);

  const csv = await (await call('/admin/export.csv', { headers: AUTH })).text();
  const lines = csv.replace(/^\ufeff/, '').trim().split('\r\n');
  assert.equal(lines[0], 'Log Submission Time,Callsign,Email,Club Callsign,Total Score,Operator Class,CW QSOs,Phone QSOs,Digital QSOs,'
    + 'Total Valid QSOs,QSO Points,Parks Activated,Parks Worked,Power Class,Power Multiplier,Parks Worked Multiplier,'
    + 'Parks Activated Multiplier,K5LRK Bonus,Multiple Parks Bonus,Photo/Report Bonus,Total Bonus Points,Invalid QSOs,'
    + 'File Errors,File URLs,Activation Report');
  const k5aaa = lines.filter((line) => line.includes(',K5AAA,'));
  assert.equal(k5aaa.length, 1);
  assert.match(k5aaa[0], /,K5AAA,operator@example\.com,,3,SOTXP,0,1,0,1,1,US-3001,,LOW,2,0,1,FALSE,FALSE,FALSE,0,,,https:\/\/logs\.example\/admin\/file\//);
});

test('text from the public is escaped on the admin pages and in the export', async () => {
  const log = await upload('log', '<img src=x onerror=alert(1)>.adi', HEADER + record('W5AAA', '<STATION_CALLSIGN:5>K5XSS <MY_SIG_INFO:7>US-3001 '));
  const result = await submit({
    callsign: 'K5XSS', operatorClass: 'SOTXP', activationReport: '=1+1 <script>alert(1)</script>', logIds: [log.id],
  });
  assert.equal(result.status, 200);

  const overview = await (await call('/admin/entries', { headers: AUTH })).text();
  const link = overview.match(/href="(\/admin\/submission\/[0-9a-f-]{36})">K5XSS</)[1];
  const detail = await (await call(link, { headers: AUTH })).text();
  assert.equal(detail.includes('<script>'), false);
  assert.equal(detail.includes('<img src=x'), false);
  assert.match(detail, /&lt;script&gt;/);

  const csv = await (await call('/admin/export.csv', { headers: AUTH })).text();
  assert.match(csv, /,'=1\+1 <script>alert\(1\)<\/script>\r\n/);
});

test('uploads that are never submitted are cleared out by a later submission', async () => {
  const stale = await upload('log', 'stale.adi', HEADER + record('W5AAA'));
  await env.DB.prepare("UPDATE files SET uploaded_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").bind(stale.id).run();
  const fresh = await upload('log', 'fresh.adi', HEADER + record('W5AAA', '<STATION_CALLSIGN:5>K5NEW <SIG_INFO:7>US-3001 '));
  assert.equal((await submit({ callsign: 'K5NEW', logIds: [fresh.id] })).status, 200);

  const left = await env.DB.batch([
    env.DB.prepare('SELECT COUNT(*) AS n FROM files WHERE id = ?').bind(stale.id),
    env.DB.prepare('SELECT COUNT(*) AS n FROM file_data WHERE file_id = ?').bind(stale.id),
    env.DB.prepare('SELECT COUNT(*) AS n FROM file_data WHERE file_id = ?').bind(fresh.id),
  ]);
  assert.deepEqual(left.map((result) => result.results[0].n), [0, 0, 1]);
});

test('a stored photo that is not valid base64 is refused, not served', async () => {
  const photo = await upload('photo', 'odd.jpg', '/9j/ not really base64 !!');
  assert.equal(photo.status, 200);
  assert.equal((await call(`/admin/file/${photo.id}`, { headers: AUTH })).status, 422);
});

test('two submissions racing for the same upload: only one is recorded', async () => {
  const log = await upload('log', 'race.adi', HEADER + record('W5AAA', '<STATION_CALLSIGN:5>K5RAC <SIG_INFO:7>US-3001 '));
  const results = await Promise.all([
    submit({ callsign: 'K5RAC', logIds: [log.id] }),
    submit({ callsign: 'K5RAC', logIds: [log.id] }),
  ]);
  assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);
  const rows = await env.DB.prepare("SELECT COUNT(*) AS n FROM submissions WHERE callsign = 'K5RAC'").first();
  assert.equal(rows.n, 1);
});

test('an oversized or malformed form is refused', async () => {
  const send = (body) => call('/api/submit', { method: 'POST', body });
  assert.equal((await send('{"callsign":"' + 'A'.repeat(70_000) + '"}')).status, 400);
  assert.equal((await send('not json')).status, 400);
  assert.equal((await send('null')).status, 400);
});

test('unknown paths under /api are a JSON 404', async () => {
  const response = await call('/api/nope');
  assert.equal(response.status, 404);
  assert.equal((await response.json()).success, false);
});

// ---- Photos ---------------------------------------------------------------

const admin = async (path) => (await call(path, { headers: AUTH })).text();
const feed = async () => (await (await call('/photos.json')).json()).photos;

async function submitWithPhoto(callsign, photoConsent, extra = {}) {
  const log = await upload('log', `${callsign}@US-3001-20300413.adi`, HEADER + record('W5AAA'));
  const photo = await upload('photo', `${callsign}.jpg`, JPEG);
  await new Promise((resolve) => setTimeout(resolve, 5));
  const result = await submit({ callsign, operatorClass: 'SOTXP', logIds: [log.id], photoIds: [photo.id], photoConsent, ...extra });
  return { ...result, photoId: photo.id };
}

test('the photo question must be answered when there are photos', async () => {
  for (const answer of [undefined, '', 'maybe', 'toString']) {
    const result = await submitWithPhoto('K5ASK', answer);
    assert.equal(result.status, 400);
    assert.match(result.message, /whether we can use your photos/);
  }
});

test('an approved photo with permission is public, and only while it is approved', async () => {
  const { photoId, status } = await submitWithPhoto('K5YES', 'yes', { email: 'private@example.com' });
  assert.equal(status, 200);
  assert.equal((await call(`/photos/${photoId}`)).status, 404);
  assert.equal((await feed()).some((photo) => photo.id === photoId), false);
  assert.match(await admin('/admin/photos'), new RegExp(`/admin/photos/${photoId}`));

  // Not without the password, and not from another site.
  assert.equal((await adminPost(`/admin/photos/${photoId}`, { action: 'publish' }, { origin: ORIGIN })).status, 401);
  assert.equal((await adminPost(`/admin/photos/${photoId}`, { action: 'publish' }, { ...AUTH, origin: 'https://elsewhere.example' })).status, 403);

  await adminPost(`/admin/photos/${photoId}`, { action: 'publish', caption: 'Sunset <b>', back: 'https://elsewhere.example/' })
    .then((response) => assert.match(response.headers.get('location'), /^\/admin\/photos\?/));
  const response = await call('/photos.json?year=2030');
  assert.equal(response.headers.get('access-control-allow-origin'), '*');
  const text = await response.text();
  assert.equal(text.includes('private@example.com'), false);
  const listed = JSON.parse(text).photos.find((photo) => photo.id === photoId);
  assert.deepEqual({ ...listed, publishedAt: '' }, {
    id: photoId, url: `${ORIGIN}/photos/${photoId}`, callsign: 'K5YES', parks: ['US-3001'], year: 2030, caption: 'Sunset <b>', publishedAt: '',
  });
  const image = await call(`/photos/${photoId}`);
  assert.equal(image.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), Buffer.from(JPEG, 'base64'));
  assert.equal((await (await call('/photos.json?year=2029')).json()).photos.length, 0);

  await adminPost(`/admin/photos/${photoId}`, { action: 'skip' });
  assert.equal((await call(`/photos/${photoId}`)).status, 404);
  assert.equal((await feed()).some((photo) => photo.id === photoId), false);
});

test('a photo without permission can never be published', async () => {
  const { photoId } = await submitWithPhoto('K5NOO', 'no');
  const response = await adminPost(`/admin/photos/${photoId}`, { action: 'publish' });
  assert.match(decodeURIComponent(response.headers.get('location')), /cannot be used/);
  assert.equal((await call(`/photos/${photoId}`)).status, 404);
  assert.equal((await admin('/admin/photos')).includes(photoId), false);
  assert.equal((await admin('/admin/photos?view=private')).includes(photoId), true);
});

test('answering no in a later entry takes earlier photos off the website', async () => {
  const first = await submitWithPhoto('K5CHG', 'yes');
  await adminPost(`/admin/photos/${first.photoId}`, { action: 'publish' });
  assert.equal((await call(`/photos/${first.photoId}`)).status, 200);

  // A corrected log without photos does not touch the answer.
  const log = await upload('log', 'K5CHG@US-3001-20300413.adi', HEADER + record('W5AAB'));
  assert.equal((await submit({ callsign: 'K5CHG', operatorClass: 'SOTXP', logIds: [log.id] })).status, 200);
  assert.equal((await call(`/photos/${first.photoId}`)).status, 200);

  await submitWithPhoto('K5CHG', 'no');
  assert.equal((await call(`/photos/${first.photoId}`)).status, 404);
  assert.equal((await feed()).some((photo) => photo.id === first.photoId), false);
});

test('a log cannot be fetched as a public photo, even if marked published', async () => {
  const { id } = await env.DB.prepare("SELECT id FROM files WHERE kind = 'log' AND submission_id IS NOT NULL LIMIT 1").first();
  await adminPost(`/admin/photos/${id}`, { action: 'publish' });
  assert.equal((await call(`/photos/${id}`)).status, 404);
});

// ---- Troubleshooting and reports --------------------------------------------

test('a park added late: the score check finds the entry and saves the new score', async () => {
  const log = await upload('log', 'late.adi', HEADER + record('W5AAA', '<STATION_CALLSIGN:5>K5LAT <SIG_INFO:7>US-3009 '));
  assert.equal((await submit({ callsign: 'K5LAT', logIds: [log.id] })).overallScore.totalScore, 0);
  const { id } = await env.DB.prepare("SELECT id FROM submissions WHERE callsign = 'K5LAT'").first();
  const check = async () => JSON.parse(await admin(`/admin/submission/${id}/check`));
  assert.deepEqual(await check(), { recorded: 0, current: 0, changed: false, problem: '' });
  assert.match(await admin('/admin/reports/rejections'), /Park not in valid parks list: US-3009<\/td><td class="number">1</);
  assert.match(await admin(`/admin/submission/${id}/qsos`), /Rejected:<\/strong> Park not in valid parks list: US-3009/);

  await adminPost('/admin/parks', { parks: 'US-3001 US-3002 US-3003 US-3009' });
  assert.deepEqual(await check(), { recorded: 0, current: 3, changed: true, problem: '' });
  assert.match(await admin(`/admin/submission/${id}/qsos`), /Counted/);
  await adminPost(`/admin/submission/${id}/rescore`, {});
  assert.deepEqual(await check(), { recorded: 3, current: 3, changed: false, problem: '' });
  assert.match(await admin('/admin/activity?callsign=k5lat'), /Score changed from 0 to 3/);
});

test('every entry stored so far scores the same when checked again', async () => {
  const { results } = await env.DB.prepare('SELECT id, callsign FROM submissions').all();
  assert.ok(results.length > 5);
  for (const { id, callsign } of results) {
    assert.equal(JSON.parse(await admin(`/admin/submission/${id}/check`)).changed, false, callsign);
  }
});

test('refused files, refused entries and browser reports show in the activity log', async () => {
  await call('/api/files?kind=log&name=notes.txt&callsign=k5act', { method: 'POST', body: 'x' });
  await submit({ callsign: 'K5ACT', logIds: [] });
  await call('/api/problem', { method: 'POST', body: JSON.stringify({ callsign: 'K5ACT', fileName: 'big.adi', message: '<b>error 503</b>' }) });
  const html = await admin('/admin/activity?callsign=K5ACT&problems=1');
  assert.match(html, /notes\.txt is not an ADIF file/);
  assert.match(html, /at least one ADIF file/);
  assert.match(html, /&lt;b&gt;error 503/);
  assert.equal(html.includes('K5LAT'), false);
});

test('reports add up and download as CSV', async () => {
  await env.DB.batch([
    ['r1', 'K5R1', 'SO', 900, 'W5CLB'], ['r2', 'K5R2', 'SO', 900, 'W5CLB'], ['r3', 'K5R3', 'SO', 100, ''], ['r4', 'K5R4', 'SOTXP', 50, ''],
  ].map(([id, callsign, cls, score, club]) => env.DB.prepare(
    `INSERT INTO submissions (id, submitted_at, contest_year, callsign, email, club_callsign, operator_class, power_class, total_score,
       cw_qsos, phone_qsos, digital_qsos, total_valid_qsos, qso_points, parks_activated, parks_worked, power_multiplier,
       parks_worked_multiplier, parks_activated_multiplier, k5lrk_bonus, multi_park_bonus, photo_report_bonus, total_bonus_points, invalid_qso_count)
     VALUES (?, '2029-04-15T00:00:00Z', 2029, ?, 'x@example.com', ?, ?, 'LOW', ?, 0, 1, 0, 1, 1, ?, 'US-3002', 2, 1, 0, 0, 0, 0, 0, 0)`,
  ).bind(id, callsign, club, cls, score, cls === 'SO' ? '' : 'US-3001')));
  const rows = async (name) => (await admin(`/admin/reports/${name}.csv?year=2029`)).replace(/^\ufeff/, '').trim().split('\r\n').slice(1);
  assert.deepEqual((await rows('top-scores')).map((row) => row.split(',').slice(0, 5).join()), [
    'Single Operator (Hunters),1,K5R1,x@example.com,900', 'Single Operator (Hunters),1,K5R2,x@example.com,900',
    'Single Operator (Hunters),2,K5R3,x@example.com,100', 'SOTXP,1,K5R4,x@example.com,50',
  ]);
  assert.deepEqual(await rows('clubs'), ['W5CLB,1800,2,"K5R1, K5R2"']);
  assert.deepEqual((await rows('parks')).slice(0, 2), ['US-3001,1,0,K5R4', 'US-3002,0,4,']);
  for (const name of ['top-scores', 'certificates', 'clubs', 'parks', 'rejections', 'problems', 'years', 'score-check']) {
    assert.equal((await call(`/admin/reports/${name}`, { headers: AUTH })).status, 200, name);
  }
  assert.match(await admin('/admin/reports?year=2029'), /<strong>4<\/strong> entries<br>1 activators, 3 hunters/);
  assert.equal((await call('/admin/reports/toString', { headers: AUTH })).status, 404);
  // Last year's entry is kept apart from this year's, and is not rescored with this year's dates.
  assert.equal((await admin('/admin/entries')).includes('K5R1'), false);
  assert.match((await admin('/admin/submission/r1/check')), /"current":null.*is from 2029/);
});

test('the website can use the form endpoints from its own address, but not the admin pages', async () => {
  const from = { origin: 'https://site.example' };
  const preflight = await call('/api/submit', { method: 'OPTIONS', headers: { ...from, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-headers'), 'content-type');
  // Refusals must be readable too, or the entrant would not see the reason.
  for (const response of [preflight, await call('/api/submit', { method: 'POST', headers: from, body: '{}' })]) {
    assert.equal(response.headers.get('access-control-allow-origin'), '*');
  }
  for (const init of [{ headers: { ...from, ...AUTH } }, { method: 'OPTIONS', headers: from }]) {
    assert.equal((await call('/admin', init)).headers.get('access-control-allow-origin'), null);
  }
});

// ---- What the spreadsheet used to work out ----------------------------------

const csvRows = async (name, year) => (await admin(`/admin/reports/${name}.csv?year=${year}`)).replace(/^\ufeff/, '').trim().split('\r\n').slice(1);
const insertEntry = (fields) => {
  const row = {
    submitted_at: '2024-04-15T00:00:00Z', email: 'x@example.com', operator_class: 'SOTXP', power_class: 'LOW', total_score: 0, cw_qsos: 0,
    phone_qsos: 0, digital_qsos: 0, total_valid_qsos: 1, qso_points: 1, power_multiplier: 2, parks_worked_multiplier: 0,
    parks_activated_multiplier: 0, k5lrk_bonus: 0, multi_park_bonus: 0, photo_report_bonus: 0, total_bonus_points: 0, invalid_qso_count: 0, ...fields,
  };
  return env.DB.prepare(`INSERT INTO submissions (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => '?')})`).bind(...Object.values(row));
};

test('a new log shows up at once in the certificates, top scores and yearly parks', async () => {
  await adminPost('/admin/parks', { parks: 'US-3001 US-3002 US-3003 US-3004 US-3005' });
  const logs = [];
  for (let park = 1; park <= 5; park++) {
    logs.push((await upload('log', `K5CER@US-300${park}-20300413.adi`, HEADER + record('K5LRK', `<SIG_INFO:7>US-300${park} `))).id);
  }
  const { overallScore } = await submit({ callsign: 'K5CER', operatorClass: 'SOTXP', powerClass: 'QRP', clubCallsign: 'W5BIG', logIds: logs });
  const mine = (await csvRows('certificates', 2030)).filter((row) => row.includes(',K5CER,'));
  assert.deepEqual(mine, [
    `Club Aggregate Award,K5CER,operator@example.com,W5BIG: ${overallScore.totalScore} points together`,
    'K5LRK Special Event Certificate,K5CER,operator@example.com,Worked K5LRK',
    'Activate 5 Parks Certificate,K5CER,operator@example.com,5 parks',
    'Work 5 Parks Certificate,K5CER,operator@example.com,5 parks',
    'Multiple Parks Bonus,K5CER,operator@example.com,"Activated more than three parks, or worked one station in three"',
  ]);
  assert.equal((await csvRows('top-scores', 2030)).filter((row) => /^(SOTXP|Top QRP operators),1,K5CER,/.test(row)).length, 2);
  const year = (await csvRows('years', 2030)).find((row) => row.startsWith('2030,'));
  assert.match(year, /,"US-3001, US-3002, US-3003, US-3004, US-3005"$/);
  assert.match(await admin('/admin/reports/parks'), /5 unique parks activated/);
});

test('entries imported from the spreadsheet are that year\'s results', async () => {
  await env.DB.batch([
    insertEntry({
      id: 'old', contest_year: 2024, callsign: 'K5OLD', total_score: 70, imported: 1, drive_files: 'K5OLD_log.adi', invalid_qso_count: 2,
      invalid_qsos: 'time\nCall:A\nDuplicate\n\ntime\nCall:B\nDuplicate; Invalid frequency or band',
    }),
    insertEntry({ id: 'late', contest_year: 2024, callsign: 'K5OLD', total_score: 999, submitted_at: '2026-01-01T00:00:00Z' }),
    insertEntry({ id: 'other', contest_year: 2024, callsign: 'K5TST', total_score: 5 }),
  ]);
  assert.deepEqual((await csvRows('top-scores', 2024)).map((row) => row.split(',')[2]), ['K5OLD']);
  assert.match(await admin('/admin/entries?year=2024'), /2 more uploads are not counted/);
  assert.match(await admin('/admin/entries?year=2024&all=1&columns=all'), /999/);
  assert.deepEqual(await csvRows('problems', 2024), ['K5OLD,x@example.com,1,2,Duplicate (2); Invalid frequency or band (1),']);
  const entry = await admin('/admin/submission/old');
  assert.match(entry, /K5OLD_log\.adi/);
  assert.match(entry, /<td>Duplicate<\/td><td class="number">2</);
  assert.match(entry, /cannot be checked again/);
  // With no logs stored here, scoring it again would give 0.
  await adminPost('/admin/submission/old/rescore', {});
  assert.equal((await env.DB.prepare("SELECT total_score FROM submissions WHERE id = 'old'").first()).total_score, 70);
});

test('a log that was uploaded but never submitted is listed with its callsign', async () => {
  await call('/api/files?kind=log&name=lost.adi&callsign=k5los', { method: 'POST', body: record('W5AAA') });
  assert.equal((await admin('/admin/activity?callsign=K5LOS')).includes('lost.adi'), false); // still filling in the form
  await env.DB.prepare('UPDATE files SET uploaded_at = ? WHERE name = ?').bind(new Date(Date.now() - 600_000).toISOString(), 'lost.adi').run();
  assert.match(await admin('/admin/activity?callsign=K5LOS'), /lost\.adi<\/a><\/td><td class="number">0<\/td><td>Invalid ADIF file: Missing &lt;EOH&gt; tag/);
});

// Counts like Cloudflare's, without starting again when a new minute begins,
// which would make the test depend on the clock.
function limiter(limit) {
  const counts = new Map();
  return {
    limit: async ({ key, delta = 1 }) => {
      const count = (counts.get(key) || 0) + delta;
      if (count > limit) return { success: false };
      counts.set(key, count);
      return { success: true };
    },
  };
}

test('too many requests from one visitor are refused, whatever the password', async (t) => {
  assert.ok(platform.env.ADMIN_LIMIT && platform.env.UPLOAD_LIMIT && platform.env.SUBMIT_LIMIT, 'set up in wrangler.jsonc');
  const limited = { ...env, ADMIN_LIMIT: limiter(600), UPLOAD_LIMIT: limiter(120) };
  const visit = (headers) => worker.fetch(new Request(`${ORIGIN}/admin`, { headers }), limited);
  const wrong = { authorization: `Basic ${Buffer.from('admin:guess').toString('base64')}` };
  for (let i = 0; i < 10; i++) assert.equal((await visit(wrong)).status, 401);
  assert.equal((await visit(wrong)).status, 429);
  assert.equal((await visit(AUTH)).status, 429);
  assert.equal((await visit({})).status, 401); // the password prompt itself is not counted

  const send = () => worker.fetch(new Request(`${ORIGIN}/api/files?kind=other`, { method: 'POST' }), limited);
  for (let i = 0; i < 120; i++) assert.equal((await send()).status, 400);
  const refused = await send();
  assert.equal(refused.status, 429);
  assert.equal(refused.headers.get('access-control-allow-origin'), '*'); // or the form could not read the reason

  // A limiter that fails must not close the site.
  t.mock.method(console, 'error', () => {});
  const broken = { ...env, ADMIN_LIMIT: { limit: async () => { throw new Error('down'); } } };
  assert.equal((await worker.fetch(new Request(`${ORIGIN}/admin`, { headers: AUTH }), broken)).status, 200);
});

test('admin answers carry the security headers', async () => {
  for (const path of ['/admin', '/admin/export.csv']) {
    const { headers } = await call(path, { headers: AUTH });
    assert.equal(headers.get('x-content-type-options'), 'nosniff');
    assert.equal(headers.get('referrer-policy'), 'same-origin');
  }
});

test('photos stop before logs when the database fills up', async () => {
  const fill = (size) => env.DB.prepare(
    "INSERT OR REPLACE INTO files (id, submission_id, kind, name, size, uploaded_at) VALUES ('filler', 'x', 'photo', 'x', ?, '2020-01-01')",
  ).bind(size).run();
  await fill(300_000_001);
  const photo = await upload('photo', 'a.jpg', JPEG);
  assert.equal(photo.status, 503);
  assert.match(photo.message, /no room for more photos/);
  assert.equal((await upload('log', 'a.adi', HEADER + record('W5AAA'))).status, 200);
  await fill(430_000_001);
  assert.equal((await upload('log', 'a.adi', HEADER + record('W5AAA'))).status, 503);
  await env.DB.prepare("DELETE FROM files WHERE id = 'filler'").run();
});

test('an entry replaced from another email address is pointed out', async () => {
  const send = async (email) => {
    const log = await upload('log', 'a.adi', HEADER + record('W5AAA'));
    assert.equal((await submit({ callsign: 'K5ZZT', email, logIds: [log.id] })).status, 200);
    return (await env.DB.prepare("SELECT message FROM events WHERE callsign = 'K5ZZT' ORDER BY id DESC LIMIT 1").first()).message;
  };
  assert.doesNotMatch(await send('operator@example.com'), /Email differs/);
  assert.doesNotMatch(await send('Operator@example.com'), /Email differs/);
  assert.match(await send('someone@example.com'), /Email differs from the entry it replaces/);
});
