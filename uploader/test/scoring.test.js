// Rules that the golden cases cannot show, and the text formats.
// Scores themselves are covered by golden.test.js.

import assert from 'node:assert/strict';
import test from 'node:test';

import { fileErrorsText, invalidQsosText, qsoTime, readLog, scoreSubmission } from '../src/scoring.js';

const base = {
  callsign: 'K5AAA',
  operatorClass: 'SO',
  powerClass: 'LOW',
  parks: new Set(['US-3001', 'US-3002']),
  contestStart: Date.UTC(2030, 3, 13),
  contestEnd: Date.UTC(2030, 3, 14, 23, 59, 59),
  hasPhoto: false,
  activationReport: '',
};
const contact = (extra) => ({
  call: 'W5AAA', station_callsign: 'K5AAA', band: '20M', mode: 'SSB', qso_date: '20300413', time_on: '1500', sig_info: 'US-3001', ...extra,
});
const score = (qsos, extra = {}) => scoreSubmission({ ...base, logs: [{ name: 'log.adi', errors: [], qsos }], ...extra });

test('readLog keeps the contest fields and nothing else', () => {
  const log = readLog('log.adi', '<EOH><CALL:5>W5AAA <RST_SENT:2>59 <GRIDSQUARE:4>EM10 <SIG_INFO:7>US-3001 <EOR>');
  assert.deepEqual(log, { name: 'log.adi', errors: [], qsos: [{ call: 'W5AAA', sig_info: 'US-3001' }] });
});

test('readLog reports a broken file instead of reading it', () => {
  const log = readLog('log.adi', '<CALL:5>W5AAA <EOR>');
  assert.deepEqual(log, { name: 'log.adi', errors: ['Invalid ADIF file: Missing <EOH> tag.'], qsos: [] });
});

test('the first and last second of the contest count; one second either side does not', () => {
  const result = score([
    contact({ call: 'W5AAA', qso_date: '20300412', time_on: '235959' }),
    contact({ call: 'W5AAB', qso_date: '20300413', time_on: '000000' }),
    contact({ call: 'W5AAC', qso_date: '20300414', time_on: '235959' }),
    contact({ call: 'W5AAD', qso_date: '20300415', time_on: '000000' }),
  ]);
  assert.equal(result.totalValidQsos, 2);
  assert.deepEqual(result.invalidQsos.map((qso) => [qso.call, qso.errors]), [
    ['W5AAA', ['QSO outside contest period']],
    ['W5AAD', ['QSO outside contest period']],
  ]);
});

test('an unreadable date is rejected rather than crashing the submission', () => {
  const result = score([contact({ qso_date: 'yesterday' })]);
  assert.equal(result.totalValidQsos, 0);
  assert.deepEqual(result.invalidQsos[0].errors, ['QSO outside contest period']);
  assert.equal(result.invalidQsos[0].timestamp, null);
});

test('band edges are inside the band', () => {
  const result = score([
    contact({ call: 'W5AAA', band: undefined, freq: '14.000' }),
    contact({ call: 'W5AAB', band: undefined, freq: '14.350' }),
    contact({ call: 'W5AAC', band: undefined, freq: '14.351' }),
    contact({ call: 'W5AAD', band: undefined, freq: '13.999' }),
  ]);
  assert.deepEqual(result.invalidQsos.map((qso) => qso.call), ['W5AAC', 'W5AAD']);
});

test('the bonus station is configurable', () => {
  assert.equal(score([contact({ call: 'W5AAA' })]).k5lrkBonus, false);
  assert.equal(score([contact({ call: 'W5AAA' })], { hostCallsign: 'w5aaa' }).k5lrkBonus, true);
  assert.equal(score([contact({ call: 'k5lrk' })]).k5lrkBonus, true);
});

test('photo and report bonus needs both, and an activator', () => {
  const activator = { operatorClass: 'SOTXP' };
  const qsos = () => [contact({ my_sig_info: 'US-3002' })];
  assert.equal(score(qsos(), { ...activator, hasPhoto: true, activationReport: 'Fun.' }).photoReportBonus, true);
  assert.equal(score(qsos(), { ...activator, hasPhoto: true, activationReport: '' }).photoReportBonus, false);
  assert.equal(score(qsos(), { ...activator, hasPhoto: false, activationReport: 'Fun.' }).photoReportBonus, false);
  assert.equal(score(qsos(), { hasPhoto: true, activationReport: 'Fun.' }).photoReportBonus, false);
});

test('qsoTime reads HHMM and HHMMSS as UTC', () => {
  assert.equal(qsoTime({ qso_date: '20300413', time_on: '1502' }), Date.UTC(2030, 3, 13, 15, 2, 0));
  assert.equal(qsoTime({ qso_date: '20300413', time_on: '150233' }), Date.UTC(2030, 3, 13, 15, 2, 33));
  assert.equal(qsoTime({ qso_date: '20300413' }), null);
});

test('invalid QSOs and file errors are written the way the Apps Script sheet has them', () => {
  const result = scoreSubmission({
    ...base,
    logs: [
      { name: 'bad.adi', errors: ['Invalid ADIF file: Missing <EOH> tag.'], qsos: [] },
      { name: 'log.adi', errors: [], qsos: [contact({ freq: '14.250', sig_info: 'US-9999' }), contact({ qso_date: undefined, sig_info: undefined })] },
    ],
  });
  assert.equal(invalidQsosText(result.invalidQsos), [
    '2030-04-13T15:00:00.000Z',
    'Call:W5AAA | Mode:SSB | Band:20M | 14.250MHz | Their Park:US-9999',
    'Park not in valid parks list: US-9999',
    '',
    'Unknown time',
    'Call:W5AAA | Mode:SSB | Band:20M',
    'Missing park info in sig_info, APP_N1MM_EXCHANGE1, or comment; Missing date/time',
  ].join('\n'));
  assert.equal(fileErrorsText(result.fileErrors), 'File:bad.adi\n  Invalid ADIF file: Missing <EOH> tag.');
});

test('five-digit park numbers are read in full, wherever a park can be named', () => {
  const parks = new Set(['US-3001', 'US-13588']);
  for (const fields of [
    { sig_info: 'US-13588' }, { sig_info: 'us13588' }, { sig_info: undefined, comment: 'POTA US-13588 tnx' },
    { sig_info: undefined, app_n1mm_exchange1: 'US13588' }, { sig_info: undefined, comment: 'park us13588' },
  ]) {
    assert.deepEqual(score([contact(fields)], { parks }).parksWorkedList, ['US-13588'], JSON.stringify(fields));
  }
  const activated = (name, fields) => scoreSubmission({
    ...base, parks, operatorClass: 'SOTXP', logs: [{ name, errors: [], qsos: [contact({ sig_info: undefined, ...fields })] }],
  }).parksActivatedList;
  assert.deepEqual(activated('log.adi', { my_sig_info: 'US-13588' }), ['US-13588']);
  for (const name of ['K5AAA@US-13588-20300413.adi', 'K5AAA@US13588.adi']) assert.deepEqual(activated(name), ['US-13588'], name);
  // Four-digit parks still work when other digits follow directly.
  for (const name of ['K5AAA@US-3001-20300413.adi', 'K5AAA@US300120300413.adi']) assert.deepEqual(activated(name), ['US-3001'], name);
  // A longer number is not cut down to a contest park.
  assert.match(score([contact({ sig_info: 'US-30019' })], { parks }).invalidQsos[0].errors[0], /not in valid parks list: US-30019/);
});

test('the activator bonus starts at four parks; the one for working a station stays at three', () => {
  const refs = ['US-3001', 'US-3002', 'US-3003', 'US-3004'];
  const parks = new Set(refs);
  const activate = (count) => score(
    refs.slice(0, count).map((ref) => contact({ my_sig_info: ref, sig_info: undefined })), { parks, operatorClass: 'SOTXP' },
  );
  assert.equal(activate(3).totalBonusPoints, 0);
  assert.equal(activate(4).totalBonusPoints, 50);
  assert.equal(score(refs.slice(0, 2).map((ref) => contact({ sig_info: ref })), { parks }).totalBonusPoints, 0);
  assert.equal(score(refs.slice(0, 3).map((ref) => contact({ sig_info: ref })), { parks }).totalBonusPoints, 50);
});
