// Drives the Worker's request handler against a real (in-memory) D1 database,
// provided by wrangler. No network and no Cloudflare account needed.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { getPlatformProxy } from 'wrangler';

import worker from '../src/index.js';

const ORIGIN = 'https://logs.example';
const PASSWORD = 'correct horse';
const AUTH = { authorization: `Basic ${Buffer.from(`admin:${PASSWORD}`).toString('base64')}` };
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 1)]).toString('base64');

const HEADER = '<ADIF_VER:5>3.1.4 <EOH>\n';
const record = (call, extra = '') => `<CALL:${call.length}>${call} <BAND:3>20M <MODE:3>SSB <QSO_DATE:8>20300413 <TIME_ON:4>1500 ${extra}<EOR>\n`;

let platform;
let env;

before(async () => {
  platform = await getPlatformProxy({
    configPath: fileURLToPath(new URL('../wrangler.jsonc', import.meta.url)),
    persist: false,
  });
  env = { ...platform.env, ADMIN_PASSWORD: PASSWORD };
  const schema = fs.readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8');
  const statements = schema.replace(/^\s*--.*$/gm, '').split(';').map((sql) => sql.trim()).filter(Boolean);
  await env.DB.batch(statements.map((sql) => env.DB.prepare(sql)));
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

  const html = await (await call('/admin', { headers: AUTH })).text();
  assert.match(html, /Valid parks \(4\)/);
  assert.match(html, /value="2030-04-13 00:00:00"/);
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
    activationReport: '=HYPERLINK("https://elsewhere.example")', logIds: [first.id, second.id], photoIds: [photo.id],
  });
  assert.equal(result.status, 200);
  const score = result.overallScore;
  // 4 phone QSOs x (QRP 3 + 1 park worked + 2 parks activated) + K5LRK 5 + photo and report 50.
  assert.equal(score.totalScore, 4 * (3 + 1 + 2) + 5 + 50);
  assert.deepEqual(score.parksActivatedList, ['US-3001', 'US-3002']);
  assert.equal(score.photoReportBonus, true);

  // The same uploads cannot be submitted twice.
  assert.equal((await submit({ callsign: 'K5AAA', logIds: [first.id] })).status, 409);

  const overview = await (await call('/admin', { headers: AUTH })).text();
  const link = overview.match(/\/admin\/submission\/[0-9a-f-]{36}/)[0];
  const detail = await (await call(link, { headers: AUTH })).text();
  assert.match(detail, /K5AAA: 79 points/);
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

  const current = await (await call('/admin', { headers: AUTH })).text();
  assert.equal(current.match(/>K5AAA</g).length, 1);
  const all = await (await call('/admin?all=1', { headers: AUTH })).text();
  assert.equal(all.match(/>K5AAA</g).length, 2);
  assert.match(all, /\(replaced\)/);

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

  const overview = await (await call('/admin', { headers: AUTH })).text();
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
