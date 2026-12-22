// The admin pages for registrations, parks and certificates, checked together
// with the two Workers whose data they manage.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, test } from 'node:test';
import vm from 'node:vm';

import certificatesWorker from '../../certificates/src/index.js';
import registrationWorker from '../../registration/src/index.js';
import { parseCsv } from '../src/admin/read-csv.js';
import { centralToIso } from '../src/admin/registrations-csv.js';
import worker from '../src/index.js';
import { updateParks } from '../src/park-updates.js';
import { startPlatform } from './helpers/database.js';

const ORIGIN = 'https://logs.example';
const AUTH = { authorization: `Basic ${Buffer.from('admin:correct horse').toString('base64')}`, origin: ORIGIN };
const YEAR = new Date().getUTCFullYear() + 1;

let platform;
let env;

before(async () => {
  platform = await startPlatform();
  env = { ...platform.env, ADMIN_PASSWORD: 'correct horse', ADMIN_LIMIT: undefined };
  await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('contest_end', ?)").bind(`${YEAR}-04-18 23:59:59`).run();
});

after(() => platform.dispose());

const call = (path, init) => worker.fetch(new Request(ORIGIN + path, init), env);
const registration = (path, init) => registrationWorker.fetch(new Request(`https://registration.example${path}`, init), env);
const certificates = (path) => certificatesWorker.fetch(new Request(`https://certificates.example${path}`), env);
const saved = (response) => new URL(response.headers.get('location'), ORIGIN).searchParams.get('saved');
const adminHtml = async (path) => (await call(path, { headers: AUTH })).text();

function post(path, fields, headers = AUTH) {
  const body = new FormData();
  for (const [name, value] of Object.entries(fields)) body.set(name, value);
  return call(path, { method: 'POST', headers, body });
}


const FORM = {
  callsign: 'w5aaa', name: 'Pat', email: 'pat@example.com', operatingClass: 'SOTXP', powerClass: 'LOW', modes: ['CW', 'SSB'],
  locations: [{ reference: 'US-3001', days: ['Friday', 'Saturday'] }, { reference: 'US-3002', days: ['Saturday'] }],
  comments: 'Camping, "maybe"\nFT8',
};
async function register(changes = {}) {
  const response = await registration('/api/register', { method: 'POST', body: JSON.stringify({ ...FORM, ...changes }) });
  return { status: response.status, ...(await response.json()) };
}
const publicRows = async () => parseCsv(await (await registration('/activations.csv')).text()).slice(1);

const pota = (...parks) => async () => Response.json(parks.map(([reference, name]) => ({ reference, name, latitude: 30.5, longitude: -97.5 })));
const uploaderParks = async () => (await env.DB.prepare('SELECT reference FROM parks ORDER BY reference').all()).results.map((row) => row.reference);

test('the weekly update fills the park list, and applies only differences to the uploader', async () => {
  let outcome = await updateParks(env, pota(['US-3002', 'Beta State Park'], ['US-3001', 'Alpha State Park'], ['US-4000', 'Gamma State Historic Site'], ['US-3003', 'State Park Road']));
  assert.deepEqual(outcome, { kind: 'updated', message: 'First update: 2 parks.' });
  assert.deepEqual(await uploaderParks(), ['US-3001', 'US-3002']);

  // One added by hand in the uploader.
  await env.DB.prepare("INSERT INTO parks (reference) VALUES ('US-9999')").run();
  outcome = await updateParks(env, pota(['US-3001', 'Alpha State Park'], ['US-3005', 'Delta State Park']));
  assert.equal(outcome.message, 'Added 1: US-3005 Delta State Park. Removed 1: US-3002 Beta State Park.');
  assert.deepEqual(await uploaderParks(), ['US-3001', 'US-3005', 'US-9999']);

  await updateParks(env, pota(['US-3001', 'Alpha State Park'], ['US-3002', 'Beta State Park']));
  outcome = await updateParks(env, pota(['US-3001', 'Alpha State Park'], ['US-3002', 'Beta State Park']));
  assert.equal(outcome.kind, 'unchanged');
  assert.deepEqual(await (await registration('/api/parks')).json(), [{ reference: 'US-3001', name: 'Alpha State Park' }, { reference: 'US-3002', name: 'Beta State Park' }]);
});

test('a bad answer from POTA leaves the list alone', async (t) => {
  t.mock.method(console, 'error', () => {});
  const failures = [pota(), async () => new Response('no', { status: 502 }), async () => new Response('<html>'), async () => { throw new Error('Network down.'); }];
  for (const failure of failures) assert.equal((await updateParks(env, failure)).kind, 'failed');
  assert.deepEqual(await uploaderParks(), ['US-3001', 'US-3002', 'US-9999']);
  assert.match(await adminHtml('/admin/settings'), /HTTP 502/);
});

test('POTA losing many parks at once is treated as a fault there', async (t) => {
  t.mock.method(console, 'error', () => {});
  const many = Array.from({ length: 10 }, (_, i) => [`US-31${10 + i}`, `Test ${i} State Park`]);
  const two = [['US-3001', 'Alpha State Park'], ['US-3002', 'Beta State Park']];
  await updateParks(env, pota(...two, ...many));
  const outcome = await updateParks(env, pota(...two, ...many.slice(4)));
  assert.equal(outcome.kind, 'failed');
  assert.match(outcome.message, /missing 4 of our 12 parks/);
  assert.equal((await uploaderParks()).length, 13);
  // A few at a time is fine; this also puts the list back.
  for (let left = 7; left >= 0; left -= 3) assert.equal((await updateParks(env, pota(...two, ...many.slice(0, left)))).kind, 'updated');
  await updateParks(env, pota(...two));
  assert.deepEqual(await uploaderParks(), ['US-3001', 'US-3002', 'US-9999']);
});

test('no park is dropped during a contest', async () => {
  const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 19).replace('T', ' ');
  const dates = (start, end) => env.DB.batch([['contest_start', start], ['contest_end', end]].map(([key, value]) => (
    env.DB.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(key, value))));
  const before = (await env.DB.prepare('SELECT * FROM settings').all()).results;
  await dates(day(-5), day(-3));
  const outcome = await updateParks(env, pota(['US-3001', 'Alpha State Park'], ['US-3009', 'New State Park']));
  assert.match(outcome.message, /^Added 1: US-3009 New State Park\..*kept until this contest's logs are in: US-3002 Beta State Park\.$/);
  assert.deepEqual(await uploaderParks(), ['US-3001', 'US-3002', 'US-3009', 'US-9999']);
  assert.equal((await (await registration('/api/parks')).json()).length, 3);
  await dates(day(-100), day(-98));
  await updateParks(env, pota(['US-3001', 'Alpha State Park'], ['US-3002', 'Beta State Park']));
  assert.deepEqual(await uploaderParks(), ['US-3001', 'US-3002', 'US-9999']);
  await env.DB.prepare('DELETE FROM settings').run();
  if (before.length > 0) await env.DB.batch(before.map(({ key, value }) => env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').bind(key, value)));
});

test('a registration is stored as the original stores it', async () => {
  // Run the original on the same form.
  const appended = [];
  const context = vm.createContext({
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => 'x' }) },
    SpreadsheetApp: { openById: () => ({ getSheetByName: () => ({ getDataRange: () => ({ getValues: () => [[]] }), appendRow: (row) => appended.push(row) }) }) },
  });
  vm.runInContext(fs.readFileSync(new URL('../../apps-script/registration/Code.gs', import.meta.url), 'utf8'), context);
  const names = { 'US-3001': 'Alpha State Park', 'US-3002': 'Beta State Park' };
  context.saveRegistration({
    ...FORM, callSign: 'W5AAA', modes: ['SSB', 'CW'], locations: JSON.stringify(FORM.locations.map((l) => ({ ...l, name: names[l.reference] }))),
  });

  assert.deepEqual(await register(), { status: 200, success: true, year: YEAR });
  const exported = parseCsv(await (await call('/admin/registrations/export.csv', { headers: AUTH })).text());
  assert.deepEqual(exported[1].slice(1), [...appended[0].slice(1)]);
  assert.deepEqual(exported[0].slice(0, 4), ['Time Stamp', 'Call', 'Name', 'Email']);
});

test('the registrations page needs the password, and forms must come from this site', async () => {
  assert.equal((await call('/admin/registrations')).status, 401);
  assert.equal((await call('/admin/registrations/export.csv')).status, 401);
  const elsewhere = { ...AUTH, origin: 'https://elsewhere.example' };
  assert.equal((await post('/admin/registrations/remove', { year: String(YEAR), callsign: 'W5BBB' }, elsewhere)).status, 403);
  await register({ callsign: 'W5BBB' });
  await register({ name: 'Newer' });
  await post('/admin/registrations/remove', { year: String(YEAR), callsign: 'W5AAA' });
  assert.deepEqual((await publicRows()).map((row) => row[0]), ['W5BBB']);
});

test('both spreadsheet tabs can be imported, twice without harm', async () => {
  const file = (text) => ({ file: new File([text], 'sheet.csv', { type: 'text/csv' }) });
  const current = 'Time Stamp,Call,Name,Email,Operating Class,Power Class,Modes,Friday Activation Locations,Saturday Activation Locations,Sunday Activation Locations,Comments\r\n'
    + '10/21/2020 11:42:28,W5CCC,Sam,sam@example.com,MMTXP,LOW,"SSB, Digital",US-3001 (Alpha State Park),,,"Two\nlines"\r\nsoon,W5DDD,,,,,,,,,';
  assert.equal(saved(await post('/admin/registrations/import', file(current))), 'Imported 1 registrations. Skipped, time not understood: W5DDD (line 3).');
  assert.match(saved(await post('/admin/registrations/import', file(current))), /Imported 0 registrations\. 1 were already here/);
  assert.deepEqual((await publicRows())[0], ['W5CCC', 'Sam', 'MMTXP', 'LOW', 'SSB, Digital', 'US-3001 (Alpha State Park)', '', '', 'Two\nlines']);

  const archive = 'Contest Year,Time Stamp,Call,Name,Email,Operating Class,Power Class,Modes,Saturday Activation Locations,Sunday Activation Locations,Comments\n'
    + '2020,1/26/2020 17:13:14,W5EEE,Lee,,SOTXP,QRP,CW,US-3001 (Alpha State Park),,';
  assert.match(saved(await post('/admin/registrations/import', file(archive))), /Imported 1/);
  assert.match(await adminHtml('/admin/registrations?year=2020'), /W5EEE/);
  assert.equal((await publicRows()).length, 2);
  assert.match(saved(await post('/admin/registrations/import', file('a,b\n1,2'))), /^Nothing imported/);
});

test('the weekly schedule updates the parks, not the backup, and the button does the same', async (t) => {
  const asked = t.mock.method(globalThis, 'fetch', pota(['US-3001', 'Alpha State Park'], ['US-3002', 'Beta State Park'], ['US-3003', 'Gamma State Park']));
  await worker.scheduled({ cron: '0 8 * * SUN', scheduledTime: Date.parse('2030-04-21T08:00:00Z') }, env);
  assert.equal(asked.mock.callCount(), 1);
  assert.equal(await env.BACKUPS.get('progress'), null);
  assert.match(await adminHtml('/admin/settings'), /Added 1: US-3003 Gamma State Park/);
  assert.match(saved(await post('/admin/parks/update', {})), /No parks added or removed; 3 on the list/);
});

test('past results are imported, and importing again replaces them', async () => {
  const header = 'Contest year,Callsign,Email,Club Callsign,Total Score,Operator Class,Parks Activated,Parks Worked,K5LRK Bonus,Multiple Parks Bonus';
  const file = (text) => ({ file: new File([text], 'archive.csv', { type: 'text/csv' }) });
  assert.match(saved(await post('/admin/certificates/import', file('a,b\n1,2'))), /^Nothing imported/);
  assert.match(saved(await post('/admin/certificates/import', file(`${header}\n2030,W5AAA,a@example.com,,10,SO,,,FALSE,FALSE\n2030,W5BBB,,,20,SO,,,,`))), /2030: 2 stations/);
  assert.equal((await (await certificates('/api/certificate?callsign=W5AAA&year=2030')).json()).position, '2nd Place');
  assert.match(saved(await post('/admin/certificates/import', file(`${header}\n2030,W5AAA,,,10,SO,,,TRUE,`))), /2030: 1 stations/);
  assert.deepEqual((await (await certificates('/api/certificate?callsign=W5AAA&year=2030')).json()).awards, ['K5LRK Special Event Certificate']);
  assert.match(await (await call('/admin/certificates', { headers: AUTH })).text(), /Close 2030/);
  await post('/admin/certificates/year', { year: '2030', open: '0' });
  assert.deepEqual(await (await certificates('/api/years')).json(), []);
  assert.match(await adminHtml('/admin/certificates'), /Open 2030/);
});

test('spreadsheet times are Texas time', () => {
  assert.equal(centralToIso('1/26/2025 17:13:14'), '2025-01-26T23:13:14.000Z');
  assert.equal(centralToIso('7/4/2025 0:05:00'), '2025-07-04T05:05:00.000Z');
  assert.equal(centralToIso('yesterday'), '');
});
