// Compares the certificate wording with what the original Apps Script
// (../apps-script/certificates/Code.gs) puts in its template for the same results.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

import { readArchiveCsv } from '../../uploader/src/admin/results-csv.js';
import { certificateFor, ordinal } from '../src/certificate.js';

const YEAR = 2030;
const HEADER = ['Contest year', 'Callsign', 'Email', 'Club Callsign', 'Total Score', 'Operator Class', 'CW QSOs', 'Phone QSOs', 'Digital QSOs', 'Total Valid QSOs', 'QSO Points', 'Parks Activated', 'Parks Worked', 'Power Class', 'Power Multiplier', 'Parks Worked Multiplier', 'Parks Activated Multiplier', 'K5LRK Bonus', 'Multiple Parks Bonus'];
const parks = (n) => Array.from({ length: n }, (_, i) => `US-${3000 + i}`).join('\n');

function row(callsign, operatorClass, score, { club = '', activated = 0, worked = 0, k5lrk = '', multi = '', year = YEAR } = {}) {
  const cells = Array(HEADER.length).fill('');
  Object.assign(cells, { 0: year, 1: callsign, 2: 'someone@example.com', 3: club, 4: score, 5: operatorClass, 11: parks(activated), 12: parks(worked), 17: k5lrk, 18: multi });
  return cells;
}

const ROWS = [
  row('W5AAA', 'SOTXP', 900, { club: 'k5xyz', activated: 5, worked: 4, k5lrk: true }),
  row('w5bbb', 'SOTXP', 700, { club: 'K5XYZ', activated: 4, worked: 5, multi: true }),
  row('W5CCC', 'SOTXP', 700, { club: 'W5OTH', activated: 1 }),
  row('W5DDD', 'SOTXP', 100, { k5lrk: false, multi: false }),
  row('W5EEE', 'MMTXP', 1600, { club: 'W5TIE', activated: 6, worked: 11, k5lrk: 5, multi: 50 }),
  row('W5FFF', 'SO', 0, { k5lrk: 0 }),
  row('W5GGG', 'SO', 300, { club: 'W5SUM' }),
  row('W5HHH', 'SO', 500, { club: 'W5SUM', worked: 9 }),
  row('W5AAA', 'SO', 9999, { year: YEAR - 1 }),
];

// Runs the original and returns the values it puts in its template.
function original(rows, callsign) {
  const values = {};
  const copy = { getId: () => 'copy', getAs: () => ({ getBytes: () => [] }), setTrashed() {} };
  const context = vm.createContext({
    PropertiesService: { getScriptProperties: () => ({ getProperty: (name) => name }) },
    SpreadsheetApp: { openById: () => ({ getSheetByName: () => ({ getDataRange: () => ({ getValues: () => [HEADER, ...rows] }) }) }) },
    DriveApp: { getFileById: () => ({ makeCopy: () => copy, setTrashed() {} }) },
    DocumentApp: { openById: () => ({ getBody: () => ({ replaceText: (name, value) => { values[name.slice(2, -2)] = String(value); } }), saveAndClose() {} }) },
    Session: { getScriptTimeZone: () => 'America/Chicago' },
    Utilities: { formatDate: () => '', base64Encode: () => '' },
    MimeType: {},
  });
  vm.runInContext(fs.readFileSync(new URL('../../apps-script/certificates/Code.gs', import.meta.url), 'utf8'), context);
  context.generateCertificate(callsign, String(YEAR));
  return values;
}

// The CSV Google Sheets makes of those rows.
function toCsv(rows) {
  const cell = (value) => {
    const text = typeof value === 'boolean' ? String(value).toUpperCase() : String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [HEADER, ...rows].map((cells) => cells.map(cell).join(',')).join('\r\n');
}

test('certificates say what the original says', () => {
  const results = readArchiveCsv(toCsv(ROWS)).filter((result) => result.contest_year === YEAR);
  for (const callsign of new Set(results.map((result) => result.callsign.toUpperCase()))) {
    const expected = original(ROWS, callsign);
    const actual = certificateFor(results, callsign);
    assert.deepEqual({
      CALLSIGN: actual.callsign,
      POSITION: actual.position,
      CLASS: actual.operatorClass,
      SCORE: String(actual.score),
      CERTIFICATES: actual.awards.join('\n') || 'None',
    }, {
      CALLSIGN: expected.CALLSIGN,
      POSITION: expected.POSITION,
      CLASS: expected.CLASS,
      SCORE: expected.SCORE,
      CERTIFICATES: expected.CERTIFICATES,
    }, callsign);
  }
  assert.equal(certificateFor(results, 'W5NOT'), null);
});

test('ordinals', () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 101, 111].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '101st', '111th']);
});

test('only the archive tab can be imported, and only from 2025 on', () => {
  assert.throws(() => readArchiveCsv('Name,Phone\r\na,b'), /not a CSV of the Archive tab/);
  assert.deepEqual(readArchiveCsv(toCsv([row('W5OLD', 'SO', 10, { year: 2024 })])), []);
});
