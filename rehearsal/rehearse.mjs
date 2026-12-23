// The contest rehearsal: made-up stations send made-up logs to a test copy.
//
//   npm run rehearse      deploys the copy and sends everything to it (README.md)
//
// rehearse() does the sending. The tests use it too, on a local database.

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readLog, scoreSubmission } from '../uploader/src/scoring.js';
import { START, logOfSize, makeLog, makePhoto } from './logs.mjs';

const here = (file) => fileURLToPath(new URL(file, import.meta.url));
const YEAR = 2027;
const END = Date.UTC(2027, 3, 18, 23, 59, 59);
const PARKS = JSON.parse(fs.readFileSync(here('../site/src/_data/parks.json'), 'utf8'));
const REFERENCES = PARKS.map((park) => park.ref);
const MAX_LOG = 1_500_000; // the uploader's limit

export const FULL = {
  stations: 60, atOnce: 8, repeats: 5, registrations: 40, backupRuns: 12, askPota: true,
  // Cloudflare takes one write a second for the same key. The live backup runs every five minutes.
  pause: 1500,
};

/**
 * @param {(request: Request) => Promise<Response>} send
 * @param {object} options
 * @param {string} options.key       the copy's ADMIN_PASSWORD
 * @param {object} [options.plan]    how much to send, like FULL
 * @returns {{ cases: object[], problems: string[] }}
 */
export async function rehearse(send, { origin, key, plan = FULL }) {
  const cases = new Map();
  const problems = [];

  // `name` says which case it is, in the summary and in Cloudflare's log.
  async function call(name, method, address, { body, headers = {}, expect = [200] } = {}) {
    const url = new URL(address, origin);
    url.searchParams.set('case', name);
    const started = performance.now();
    let status = 0;
    let text = '';
    try {
      const response = await send(new Request(url, {
        method, body, redirect: 'manual', headers: { 'x-rehearsal-key': key, ...headers },
      }));
      status = response.status;
      text = await response.text();
    } catch (error) {
      text = String(error.cause || error);
    }
    const record = cases.get(name) || { name, times: [], statuses: {} };
    cases.set(name, record);
    record.times.push(performance.now() - started);
    record.statuses[status] = (record.statuses[status] || 0) + 1;
    if (!expect.includes(status)) problems.push(`${name}: ${status} ${text.replace(/<[^>]*>|\s+/g, ' ').slice(0, 160)}`);
    try {
      return { status, text, data: JSON.parse(text) };
    } catch {
      return { status, text, data: null };
    }
  }
  const post = (name, address, data) => call(name, 'POST', address, { body: JSON.stringify(data), headers: { 'content-type': 'application/json' } });
  const admin = { authorization: `Basic ${Buffer.from(`rehearsal:${key}`).toString('base64')}` };
  const adminGet = (name, address) => call(name, 'GET', address, { headers: admin });
  const adminPost = (name, address, fields) => call(name, 'POST', address, { body: new URLSearchParams(fields), headers: { ...admin, origin }, expect: [303] });
  const sql = (statements) => post('set-up', '/rehearsal/sql', statements);

  const pause = () => new Promise((resolve) => setTimeout(resolve, plan.pause || 0));

  async function empty() {
    const tables = (await sql(["SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'"])).data || [];
    if (tables.length > 0) await sql(tables.map(({ name }) => `DROP TABLE "${name}"`));
    await pause();
    let cursor = '';
    do cursor = (await post('set-up', `/rehearsal/empty-backups?cursor=${encodeURIComponent(cursor)}`)).data;
    while (cursor);
  }

  // Sends one entry the way the form does, and checks the score that comes back.
  async function enter(name, { callsign, operatorClass = 'SO', powerClass = 'LOW', logs, photos = [], report = '' }) {
    const upload = (kind, file, text) => call(`${name}: upload ${kind}`, 'POST', `/api/files?${new URLSearchParams({ kind, name: file, callsign })}`, { body: text });
    const ids = { log: [], photo: [] };
    for (const [file, text] of logs) ids.log.push((await upload('log', file, text)).data?.id);
    for (const [file, text] of photos) ids.photo.push((await upload('photo', file, text)).data?.id);
    if ([...ids.log, ...ids.photo].includes(undefined)) return;
    const { data } = await post(`${name}: submit`, '/api/submit', {
      callsign, email: `${callsign.toLowerCase()}@example.com`, operatorClass, powerClass, activationReport: report,
      logIds: ids.log, photoIds: ids.photo, photoConsent: 'yes',
    });
    if (!data?.success) return;
    const expected = scoreSubmission({
      logs: logs.map(([file, text]) => readLog(file, text)),
      callsign, operatorClass, powerClass, parks: new Set(REFERENCES), contestStart: START, contestEnd: END, hostCallsign: 'K5LRK',
      hasPhoto: photos.length > 0, activationReport: report,
    });
    if (data.overallScore.totalScore !== expected.totalScore || data.overallScore.invalidQsos.length !== expected.invalidQsos.length) {
      problems.push(`${name}: ${callsign} scored ${data.overallScore.totalScore}, expected ${expected.totalScore}`);
    }
  }

  // 1. Start empty, with the tables of the three Workers.
  await empty();
  for (const folder of ['uploader', 'registration', 'certificates']) {
    const migrations = here(`../${folder}/migrations/`);
    for (const file of fs.readdirSync(migrations).sort()) {
      const text = fs.readFileSync(path.join(migrations, file), 'utf8').replace(/--.*$/gm, '');
      await sql(text.split(';').map((statement) => statement.trim()).filter(Boolean));
    }
  }
  const quoted = (text) => `'${text.replaceAll("'", "''")}'`;
  await sql([`INSERT INTO park_details (reference, name) VALUES ${PARKS.map((park) => `(${quoted(park.ref)}, ${quoted(park.name)})`).join(', ')}`]);
  await adminPost('admin: save parks', '/admin/parks', { parks: REFERENCES.join('\n') });
  await adminPost('admin: save dates', '/admin/settings', { contest_start: '2027-04-17 00:00:00', contest_end: '2027-04-18 23:59:59' });
  if (problems.length > 0) return { cases: [...cases.values()], problems };

  // 2. Registrations before the contest.
  for (let i = 0; i < plan.registrations; i++) {
    await post('register', '/registration/api/register', {
      callsign: `QR5${String(i).padStart(3, '0')}`, name: 'Made Up', email: 'made-up@example.com', operatingClass: 'SOTXP', powerClass: 'LOW', modes: ['SSB', 'CW'],
      locations: [0, 1, 2].map((n) => ({ reference: REFERENCES[(i * 3 + n) % REFERENCES.length], days: ['Friday', 'Saturday', 'Sunday'] })),
    });
  }

  // 3. The evening after the contest: many stations at once, sizes as in 2026.
  const waiting = Array.from({ length: plan.stations }, (_, i) => i);
  await Promise.all(Array.from({ length: plan.atOnce }, async () => {
    while (waiting.length > 0) {
      const i = waiting.shift();
      const callsign = `QT5${String(i).padStart(3, '0')}`;
      const activator = i % 3 !== 0;
      const parks = activator ? [0, 1, 2, 3].slice(0, 1 + (i % 4)).map((n) => REFERENCES[(i + n * 7) % REFERENCES.length]) : [undefined];
      const qsos = [25, 60, 120, 40, 200][i % 5];
      await enter('typical', {
        callsign,
        operatorClass: activator ? 'SOTXP' : 'SO',
        powerClass: ['QRP', 'LOW', 'HIGH'][i % 3],
        logs: parks.map((myPark, n) => [`${callsign}@${myPark || 'home'}-20270417.adi`, makeLog({ callsign, qsos, parks: REFERENCES, myPark, rich: i % 2 === 0, seed: i * 10 + n })]),
        photos: activator && i % 2 === 1 ? [[`${callsign}.jpg`, makePhoto(500_000, i)]] : [],
        report: activator ? 'A made-up report of a made-up activation. '.repeat(10) : '',
      });
    }
  }));

  // 4. Unusually large logs, one after another. The largest of 2026 had 850 contacts in 600 KB.
  const big = { parks: REFERENCES, seed: 7 };
  const large = (n) => `QL5${String(n).padStart(3, '0')}`;
  let station = 0;
  for (let round = 0; round < plan.repeats; round++) {
    const hunter = (name, log) => {
      const callsign = large(station++);
      return enter(name, { callsign, logs: [['log.adi', log(callsign)]] });
    };
    await hunter('2026 largest', (callsign) => logOfSize(600_000, { ...big, callsign, rich: true }));
    await hunter('2,000 contacts', (callsign) => makeLog({ ...big, callsign, qsos: 2000 }));
    await hunter('4,000 contacts', (callsign) => makeLog({ ...big, callsign, qsos: 4000 }));
    await hunter('1.5 MB, many fields', (callsign) => logOfSize(MAX_LOG, { ...big, callsign, rich: true }));
    await hunter('1.5 MB, few fields', (callsign) => logOfSize(MAX_LOG, { ...big, callsign }));
    // Every contact is refused, so every one is listed with its reasons.
    await hunter('2,000 refused', () => makeLog({ ...big, callsign: 'QX5XXX', qsos: 2000 }));
    const callsign = large(station++);
    await enter('25 logs', {
      callsign, operatorClass: 'MMTXP',
      logs: Array.from({ length: 25 }, (_, n) => [`${callsign}@${REFERENCES[n]}-20270417.adi`, makeLog({ ...big, callsign, qsos: 60, myPark: REFERENCES[n], rich: true, seed: n })]),
    });
  }
  await call('photo of the largest size', 'POST', '/api/files?kind=photo&name=large.jpg&callsign=QL5999', { body: makePhoto(1_500_000) });
  await call('log over the limit', 'POST', '/api/files?kind=log&name=huge.adi&callsign=QL5999', { body: makeLog({ ...big, callsign: 'QL5999', qsos: 9000 }), expect: [413] });

  // 5. The organisers, going through all of it.
  const ids = (await sql(["SELECT id, callsign, total_valid_qsos + invalid_qso_count AS qsos FROM submissions s ORDER BY qsos DESC"])).data || [];
  const pages = ['', '/entries', '/export.csv', '/registrations', '/registrations/export.csv', '/photos', '/activity', '/settings', '/backups', '/certificates', '/results', '/support', '/admins',
    '/reports', '/find?q=QT5001', ...reports().map((name) => `/reports/${name}`)];
  for (let round = 0; round < Math.min(3, plan.repeats); round++) {
    for (const page of pages) await adminGet(`admin: ${page.split('?')[0] || 'overview'}`, `/admin${page}`);
  }
  const typical = ids.find(({ callsign }) => callsign.startsWith('QT5'));
  for (const [size, entry] of [['largest', ids[0]], ['typical', typical]]) {
    if (!entry) continue;
    for (let round = 0; round < Math.min(3, plan.repeats); round++) {
      await adminGet(`admin: ${size} entry`, `/admin/submission/${entry.id}`);
      await adminGet(`admin: ${size} entry, contacts`, `/admin/submission/${entry.id}/qsos`);
      const check = await adminGet(`admin: ${size} entry, check`, `/admin/submission/${entry.id}/check`);
      if (check.data?.changed) problems.push(`${entry.callsign} would score differently when checked again`);
      await adminPost(`admin: ${size} entry, score again`, `/admin/submission/${entry.id}/rescore`, {});
    }
  }
  for (let round = 0; round < Math.min(3, plan.repeats); round++) {
    const email = 'From: made-up <qt5001@example.com>\n\nWhy is my score so low? My call is QT5001 and I worked more than 100 stations.';
    await call('admin: support email', 'POST', '/admin/support', { body: new URLSearchParams({ email }), headers: { ...admin, origin } });
  }
  const results = await adminGet('admin: /results', `/admin/results?year=${YEAR}`);
  const version = results.text.match(/name="version" value="([^"]*)"/)?.[1];
  await adminPost('admin: publish results', '/admin/results/publish', { year: YEAR, version });

  // 6. Visitors.
  for (let round = 0; round < plan.repeats; round++) {
    await call('certificate', 'GET', `/certificates/api/certificate?year=${YEAR}&callsign=QT5001`);
    await call('activations', 'GET', '/registration/activations.json');
    await call('parks', 'GET', '/registration/api/parks');
    await call('photo list', 'GET', '/photos.json');
    await call('rules for the log check', 'GET', '/api/rules');
    await call('station page', 'GET', '/certificates/api/station?callsign=QT5001');
    const { data } = await call('published results', 'GET', '/results.json');
    const published = data?.seasons?.find(({ year }) => year === YEAR);
    if (!published?.top?.length) problems.push('the published results are not in /results.json');
  }

  // 7. The night: backups.
  for (let run = 0; run < plan.backupRuns; run++) {
    if ((await post('backup', '/rehearsal/backup')).data === false) break;
    await pause();
  }

  // 8. What comes from POTA: the weekly park update and, as if the contest were
  // on now, who is on the air.
  if (plan.askPota) {
    await adminPost('park update from POTA', '/admin/parks/update', {});
    const [update] = (await sql(['SELECT kind, message FROM park_updates ORDER BY id DESC LIMIT 1'])).data || [];
    if (!update || update.kind === 'failed') problems.push(`park update: ${update?.message || 'nothing recorded'}`);
    else console.log(`Park update: ${update.message}`);
    const utc = (days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 19).replace('T', ' ');
    await adminPost('admin: save dates', '/admin/settings', { contest_start: utc(-1), contest_end: utc(1) });
    for (let round = 0; round < Math.min(3, plan.repeats); round++) {
      const { data } = await call('on the air now', 'GET', '/registration/spots.json');
      if (data?.phase !== 'during' || data.failed) problems.push(`on the air now: ${JSON.stringify(data)}`);
      else if (round === 0) console.log(`On the air from Texas state parks: ${data.spots.length}`);
    }
  }

  const failures = (await sql(["SELECT kind, message, COUNT(*) AS n FROM events WHERE kind = 'server-error' GROUP BY message"])).data || [];
  for (const { message, n } of failures) problems.push(`server error, ${n} times: ${message}`);
  await empty();
  return { cases: [...cases.values()], problems };
}

// Whatever reports the admin site has by now.
function reports() {
  const source = fs.readFileSync(here('../uploader/src/admin/reports.js'), 'utf8');
  const list = source.slice(source.indexOf('const REPORTS = {'));
  return [...list.matchAll(/^ {2}'?([a-z][a-z-]*)'?: \{$/gm)].map((match) => match[1]);
}

export function summary({ cases, problems }) {
  const rows = cases.map(({ name, times, statuses }) => {
    const sorted = [...times].sort((a, b) => a - b);
    const answers = Object.entries(statuses).map(([status, n]) => `${status}: ${n}`).join(', ');
    return `${name.padEnd(40)} ${String(times.length).padStart(5)}  ${String(Math.round(sorted[sorted.length >> 1])).padStart(6)} ${String(Math.round(sorted.at(-1))).padStart(6)}  ${answers}`;
  });
  return [
    `${'Case'.padEnd(40)} Times  Median    Max  Answers (times in ms, as the sender sees them)`, ...rows, '',
    problems.length === 0 ? 'No problems.' : `${problems.length} problems:\n${problems.map((p) => `- ${p}`).join('\n')}`,
  ].join('\n');
}

async function deploy(key) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'rehearsal-'));
  const secrets = path.join(folder, 'secrets.json');
  try {
    fs.writeFileSync(secrets, JSON.stringify({ ADMIN_PASSWORD: key }), { mode: 0o600 });
    const output = execFileSync('npx', ['wrangler', 'deploy', '--secrets-file', secrets], { cwd: here('.'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
    console.log(output);
    return output.match(/https:\/\/\S+\.workers\.dev/)[0];
  } finally {
    fs.rmSync(folder, { recursive: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const key = crypto.randomBytes(24).toString('base64url');
  const origin = await deploy(key);
  // A new version takes a little while to be everywhere.
  const ready = () => fetch(`${origin}/photos.json`, { headers: { 'x-rehearsal-key': key } }).then((r) => r.status !== 404, () => false);
  for (let tries = 0, good = 0; good < 5; tries++) {
    if (tries > 60) throw new Error('The test copy did not come up.');
    good = (await ready()) ? good + 1 : 0;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  const started = new Date();
  const result = await rehearse(fetch, { origin, key });
  console.log(`\nRehearsal of ${started.toISOString()} to ${new Date().toISOString()}\n\n${summary(result)}`);
  process.exitCode = result.problems.length > 0 ? 1 : 0;
}
