// Drives the Worker's request handler against an in-memory D1 database,
// provided by wrangler. No network and no Cloudflare account needed.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { getPlatformProxy } from 'wrangler';

import { parseCsv } from '../src/import.js';
import worker from '../src/index.js';
import { updateParks } from '../src/parks.js';

const ORIGIN = 'https://register.example';
const AUTH = { authorization: `Basic ${Buffer.from('admin:correct horse').toString('base64')}`, origin: ORIGIN };
const YEAR = new Date().getUTCFullYear() + 1;

let platform;
let env;

before(async () => {
  platform = await getPlatformProxy({ configPath: fileURLToPath(new URL('../wrangler.jsonc', import.meta.url)), persist: false });
  // The tests ask for more than a visitor would, so the limits are off except where tested.
  env = { ...platform.env, ADMIN_PASSWORD: 'correct horse', REGISTER_LIMIT: undefined, ADMIN_LIMIT: undefined };
  for (const path of ['../../uploader/migrations/', '../migrations/']) {
    const folder = new URL(path, import.meta.url);
    for (const name of fs.readdirSync(folder).sort()) {
      const sql = fs.readFileSync(new URL(name, folder), 'utf8').replace(/--.*$/gm, '');
      await env.DB.batch(sql.split(';').map((s) => s.trim()).filter(Boolean).map((s) => env.DB.prepare(s)));
    }
  }
  await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('contest_end', ?)").bind(`${YEAR}-04-18 23:59:59`).run();
});

after(() => platform.dispose());

const call = (path, init) => worker.fetch(new Request(ORIGIN + path, init), env);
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
  const response = await call('/api/register', { method: 'POST', body: JSON.stringify({ ...FORM, ...changes }) });
  return { status: response.status, ...(await response.json()) };
}
const publicRows = async () => parseCsv(await (await call('/activations.csv')).text()).slice(1);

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
  assert.deepEqual(await (await call('/api/parks')).json(), [{ reference: 'US-3001', name: 'Alpha State Park' }, { reference: 'US-3002', name: 'Beta State Park' }]);
});

test('a bad answer from POTA leaves the list alone', async (t) => {
  t.mock.method(console, 'error', () => {});
  const failures = [pota(), async () => new Response('no', { status: 502 }), async () => new Response('<html>'), async () => { throw new Error('Network down.'); }];
  for (const failure of failures) assert.equal((await updateParks(env, failure)).kind, 'failed');
  assert.deepEqual(await uploaderParks(), ['US-3001', 'US-3002', 'US-9999']);
  assert.match(await adminHtml('/admin/parks'), /HTTP 502/);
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
  assert.equal((await (await call('/api/parks')).json()).length, 3);
  await dates(day(-100), day(-98));
  await updateParks(env, pota(['US-3001', 'Alpha State Park'], ['US-3002', 'Beta State Park']));
  assert.deepEqual(await uploaderParks(), ['US-3001', 'US-3002', 'US-9999']);
  await env.DB.prepare('DELETE FROM settings').run();
  if (before.length > 0) await env.DB.batch(before.map(({ key, value }) => env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').bind(key, value)));
});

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
  const exported = parseCsv(await (await call('/admin/export.csv', { headers: AUTH })).text());
  assert.deepEqual(exported[1].slice(1), [...appended[0].slice(1)]);
  assert.deepEqual(exported[0].slice(0, 4), ['Time Stamp', 'Call', 'Name', 'Email']);
});

test('registering again replaces the entry and keeps its place in the list', async () => {
  await register({ callsign: 'W5BBB', name: '=HYPERLINK("x")', comments: '<script>alert(1)</script>' });
  await register({ name: 'Patricia', locations: [{ reference: 'US-3002', days: ['Sunday'] }] });
  const rows = await publicRows();
  assert.deepEqual(rows.map((row) => row.slice(0, 2)), [['W5AAA', 'Patricia'], ['W5BBB', '\'=HYPERLINK("x")']]);
  assert.deepEqual(rows[0].slice(5, 8), ['', '', 'US-3002 (Beta State Park)']);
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
  assert.equal((await call('/admin', { headers: AUTH })).headers.get('access-control-allow-origin'), null);
  assert.doesNotMatch(await (await call('/activations.csv')).text(), /pat@example\.com/);
});

test('the admin page needs the password, and forms must come from this site', async () => {
  assert.equal((await call('/admin')).status, 401);
  assert.equal((await call('/admin/export.csv')).status, 401);
  const elsewhere = { ...AUTH, origin: 'https://elsewhere.example' };
  assert.equal((await post('/admin/remove', { year: String(YEAR), callsign: 'W5BBB' }, elsewhere)).status, 403);
  await post('/admin/remove', { year: String(YEAR), callsign: 'W5AAA' });
  assert.deepEqual((await publicRows()).map((row) => row[0]), ['W5BBB']);
});

test('both spreadsheet tabs can be imported, twice without harm', async () => {
  const file = (text) => ({ file: new File([text], 'sheet.csv', { type: 'text/csv' }) });
  const current = 'Time Stamp,Call,Name,Email,Operating Class,Power Class,Modes,Friday Activation Locations,Saturday Activation Locations,Sunday Activation Locations,Comments\r\n'
    + '10/21/2020 11:42:28,W5CCC,Sam,sam@example.com,MMTXP,LOW,"SSB, Digital",US-3001 (Alpha State Park),,,"Two\nlines"\r\nsoon,W5DDD,,,,,,,,,';
  assert.equal(saved(await post('/admin/import', file(current))), 'Imported 1 registrations. Skipped, time not understood: W5DDD (line 3).');
  assert.match(saved(await post('/admin/import', file(current))), /Imported 0 registrations\. 1 were already here/);
  assert.deepEqual((await publicRows())[0], ['W5CCC', 'Sam', 'MMTXP', 'LOW', 'SSB, Digital', 'US-3001 (Alpha State Park)', '', '', 'Two\nlines']);

  const archive = 'Contest Year,Time Stamp,Call,Name,Email,Operating Class,Power Class,Modes,Saturday Activation Locations,Sunday Activation Locations,Comments\n'
    + '2020,1/26/2020 17:13:14,W5EEE,Lee,,SOTXP,QRP,CW,US-3001 (Alpha State Park),,';
  assert.match(saved(await post('/admin/import', file(archive))), /Imported 1/);
  assert.match(await adminHtml('/admin?year=2020'), /W5EEE/);
  assert.equal((await publicRows()).length, 2);
  assert.match(saved(await post('/admin/import', file('a,b\n1,2'))), /^Nothing imported/);
});

test('a flood of registrations from one visitor is stopped', async () => {
  assert.ok(platform.env.REGISTER_LIMIT && platform.env.ADMIN_LIMIT, 'set up in wrangler.jsonc');
  // Cloudflare's starts again every minute, which would make this depend on the clock.
  let count = 0;
  const limited = { ...env, REGISTER_LIMIT: { limit: async () => ({ success: ++count <= 10 }) } };
  const send = () => worker.fetch(new Request('https://registration.example/api/register', { method: 'POST', body: 'null' }), limited);
  for (let i = 0; i < 10; i++) assert.equal((await send()).status, 400);
  assert.equal((await send()).status, 429);
});
