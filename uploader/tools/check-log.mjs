// Scores a log file the way the site does, without sending it anywhere, and
// prints the result with every rejected QSO and why.
//
//   node tools/check-log.mjs --call W5ABC --class SO --power LOW log.adi [more.adi]
//
// --class SO | SOTXP | MSTXP | MMTXP, --power QRP | LOW | HIGH.
// The parks and contest dates are the website's. To use others, add
// --start "2026-04-18 00:00:00" --end "2026-04-19 23:59:59" (UTC).

import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { countReasons } from '../src/submissions.js';
import { explain } from '../src/admin/explain.js';
import { OPERATOR_CLASSES, POWER_MULTIPLIERS, readLog, scoreSubmission } from '../src/scoring.js';
import { parseUtc } from '../src/settings.js';

const siteData = (name) => JSON.parse(fs.readFileSync(new URL(`../../site/src/_data/${name}.json`, import.meta.url), 'utf8'));
const { values: options, positionals: files } = parseArgs({
  allowPositionals: true,
  options: {
    call: { type: 'string' }, class: { type: 'string', default: 'SO' }, power: { type: 'string', default: 'LOW' }, start: { type: 'string' }, end: { type: 'string' },
  },
});
const contest = siteData('contest');
const contestStart = parseUtc(options.start || contest.startUtc);
const contestEnd = parseUtc(options.end || contest.endUtc);
if (!options.call || files.length === 0 || !OPERATOR_CLASSES.includes(options.class) || !(options.power in POWER_MULTIPLIERS)
  || Number.isNaN(contestStart) || Number.isNaN(contestEnd)) {
  console.error('Usage: node tools/check-log.mjs --call W5ABC --class SO --power LOW [--start "YYYY-MM-DD HH:MM:SS" --end "..."] log.adi');
  process.exit(1);
}

const score = scoreSubmission({
  logs: files.map((file) => readLog(path.basename(file), fs.readFileSync(file, 'utf8'))),
  callsign: options.call.toUpperCase(),
  operatorClass: options.class,
  powerClass: options.power,
  parks: new Set(siteData('parks').map((park) => park.ref)),
  contestStart,
  contestEnd,
  hasPhoto: false,
  activationReport: '',
});

const { invalidQsos, fileErrors, ...totals } = score;
console.log(JSON.stringify(totals, null, 2));
for (const { fileName, errors } of fileErrors) console.log(`${fileName}: ${errors.join(' ')}`);
console.log(`\n${invalidQsos.length} rejected`);
for (const [reason, n] of countReasons(invalidQsos.map((qso) => qso.errors))) {
  const { why, fix } = explain(reason);
  console.log(`${n} x ${why}. ${fix}`);
}
for (const qso of invalidQsos) {
  console.log([qso.timestamp || 'no time', qso.call, qso.band || qso.freq, qso.mode, qso.myPark, qso.theirPark, qso.errors.join('; ')].map((part) => part ?? '-').join(' | '));
}
