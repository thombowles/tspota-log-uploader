// Regenerates test/fixtures/golden.json.
//
//   npm run golden          (uses apps-script/log-uploader/Code.gs)
//   node tools/make-golden.mjs path/to/Code.gs
//
// Runs the deployed Apps Script version (its Code.gs) on the
// made-up logs below, with Google's services replaced by stand-ins, and records
// what it computes. golden.test.js then checks the Worker gives the same
// answers. Every callsign and log here is invented.

import fs from 'node:fs';
import vm from 'node:vm';

const PARKS = ['US-3001', 'US-3002', 'US-3003', 'US-3004', 'US-3005', 'US-13588'];
const START = '2030-04-13 00:00:00';
const END = '2030-04-14 23:59:59';

const HEADER = 'Made-up log\n<ADIF_VER:5>3.1.4 <PROGRAMID:4>TEST <EOH>\n';

// qso({ call: 'K5AAA', band: '20M' }) -> "<CALL:5>K5AAA <BAND:3>20M <EOR>\n"
function qso(fields) {
  const body = Object.entries(fields).map(([name, value]) => `<${name.toUpperCase()}:${String(value).length}>${value}`).join(' ');
  return `${body} <EOR>\n`;
}
const adif = (...records) => HEADER + records.map(qso).join('');
const day1 = { qso_date: '20300413', time_on: '150000', band: '20M', freq: '14.250', mode: 'SSB' };

const CASES = [
  {
    name: 'hunter: parks from SIG_INFO, comment and N1MM exchange; CW, phone and digital points',
    form: { callsign: 'K5AAA', operatorClass: 'SO', powerClass: 'LOW' },
    files: [['hunter.adi', adif(
      { ...day1, call: 'W5AAA', station_callsign: 'K5AAA', sig_info: 'US-3001' },
      { ...day1, call: 'W5AAB', station_callsign: 'K5AAA', mode: 'CW', freq: '14.040', comment: 'POTA US-3002 tnx' },
      { ...day1, call: 'W5AAC', operator: 'K5AAA', mode: 'FT8', freq: '14.074', app_n1mm_exchange1: 'us3003' },
      { ...day1, call: 'W5AAD', station_callsign: 'K5AAA', mode: 'FM', band: '2M', freq: '146.520', sig_info: 'US-3004' },
    )]],
  },
  {
    name: 'hunter: every kind of rejected QSO',
    form: { callsign: 'K5AAA', operatorClass: 'SO', powerClass: 'QRP' },
    files: [['rejects.adi', adif(
      { ...day1, call: 'W5AAA', station_callsign: 'K5AAA', sig_info: 'US-3001' },
      { ...day1, call: 'W5AAA', station_callsign: 'K5AAA', sig_info: 'US-3001' }, // duplicate
      { ...day1, call: 'W5AAB', station_callsign: 'K5ZZZ', sig_info: 'US-3001' }, // someone else's log
      { ...day1, call: 'W5AAC', sig_info: 'US-3001' }, // no callsign anywhere
      { ...day1, call: 'W5AAD', station_callsign: 'K5AAA' }, // no park
      { ...day1, call: 'W5AAE', station_callsign: 'K5AAA', sig_info: 'US-9999' }, // not a contest park
      { ...day1, call: 'W5AAF', station_callsign: 'K5AAA', sig_info: 'US-3002', qso_date: '20300412', time_on: '2359' }, // too early
      { ...day1, call: 'W5AAG', station_callsign: 'K5AAA', sig_info: 'US-3002', qso_date: '20300415', time_on: '000000' }, // too late
      { call: 'W5AAH', station_callsign: 'K5AAA', sig_info: 'US-3002', band: '20M', mode: 'SSB' }, // no date
      { ...day1, call: 'W5AAI', station_callsign: 'K5AAA', sig_info: 'US-3002', band: '30M', freq: '10.120' }, // WARC band
      { qso_date: '20300413', time_on: '1500', call: 'W5AAJ', station_callsign: 'K5AAA', sig_info: 'US-3002', mode: 'SSB' }, // no band or frequency
      { qso_date: '20300413', time_on: '1500', call: 'W5AAK', station_callsign: 'K5AAA', sig_info: 'US-3002', mode: 'SSB', band: '40m' }, // band only: fine
      { ...day1, call: 'W5AAL', station_callsign: 'K5AAA', sig_info: 'US-3003', mode: '' }, // no mode: valid, no points
    )]],
  },
  {
    name: 'hunter: K5LRK bonus and the same station worked in three parks',
    form: { callsign: 'K5AAA', operatorClass: 'SO', powerClass: 'HIGH' },
    files: [['bonus.adi', adif(
      { ...day1, call: 'K5LRK', station_callsign: 'K5AAA', sig_info: 'US-3001' },
      { ...day1, call: 'W5AAA', station_callsign: 'K5AAA', sig_info: 'US-3001' },
      { ...day1, call: 'W5AAA', station_callsign: 'K5AAA', sig_info: 'US-3002', time_on: '160000' },
      { ...day1, call: 'w5aaa', station_callsign: 'K5AAA', sig_info: 'US-3003', time_on: '170000' },
    )]],
  },
  {
    name: 'activator: park and callsign taken from POTA-style file names, three parks, photo and report',
    form: { callsign: 'K5AAA', operatorClass: 'SOTXP', powerClass: 'QRP', activationReport: 'A fine day out.' },
    photos: 1,
    files: [
      ['K5AAA@US-3001-20300413.adi', adif(
        { ...day1, call: 'W5AAA' },
        { ...day1, call: 'W5AAB', mode: 'CW', freq: '7.030', band: '40M' },
        { ...day1, call: 'W5AAC', sig_info: 'US-3004' }, // park to park
      )],
      ['K5AAA@US3002-20300413.adi', adif(
        { ...day1, call: 'W5AAA' },
        { ...day1, call: 'W5AAD', sig_info: 'US-9999' }, // unknown worked park is dropped, QSO stays
      )],
      ['K5AAA@US-3003-20300414.adi', adif(
        { ...day1, call: 'W5AAA', qso_date: '20300414' },
      )],
    ],
  },
  {
    name: 'activator: problems with MY_SIG_INFO, and a report without a photo',
    form: { callsign: 'K5AAA', operatorClass: 'MSTXP', powerClass: 'LOW', clubCallsign: 'W5CLB', activationReport: 'No photo this time.' },
    files: [['club-log.adi', adif(
      { ...day1, call: 'W5AAA', station_callsign: 'K5AAA', my_sig_info: 'US-3001' },
      { ...day1, call: 'W5AAB', station_callsign: 'K5AAA' }, // no park for the activator
      { ...day1, call: 'W5AAC', station_callsign: 'K5AAA', my_sig_info: 'K-3001' }, // old-style reference
      { ...day1, call: 'W5AAD', station_callsign: 'K5AAA', my_sig_info: 'US-9999' }, // not a contest park
      { ...day1, call: 'W5AAE', station_callsign: 'K5AAA', my_sig_info: 'US-3001', sig_info: 'CA-0001' }, // park in another country
    )]],
  },
  {
    name: 'duplicates are found across files, and a broken file is reported without stopping the rest',
    form: { callsign: 'K5AAA', operatorClass: 'SO', powerClass: 'LOW' },
    files: [
      ['first.adi', adif({ ...day1, call: 'W5AAA', station_callsign: 'K5AAA', sig_info: 'US-3001' })],
      ['second.adif', adif(
        { ...day1, call: 'W5AAA', station_callsign: 'K5AAA', sig_info: 'US-3001', time_on: '180000' },
        { ...day1, call: 'W5AAA', station_callsign: 'K5AAA', sig_info: 'US-3001', mode: 'CW', time_on: '181000' }, // other mode: not a duplicate
      )],
      ['no-header.adi', qso({ ...day1, call: 'W5AAB', station_callsign: 'K5AAA', sig_info: 'US-3002' })],
      ['no-records.adi', HEADER],
      ['empty.adi', '   \n'],
    ],
  },
  {
    name: 'awkward formatting: lower-case tags, data types, wrong lengths, text between records',
    form: { callsign: 'K5AAA', operatorClass: 'SO', powerClass: 'LOW' },
    files: [['awkward.adi',
      'Exported by a made-up logger <adif_ver:5>3.1.4\n<eoh>\n'
      + '<call:5>W5AAA <qso_date:8:D>20300413 <time_on:4>1500 <band:3>20m <mode:3>SSB <station_callsign:5>K5AAA <sig_info:7>US-3001 <eor>\n'
      + '\n# a comment line some loggers add\n'
      + '<CALL:9>W5AAB <QSO_DATE:8>20300413 <TIME_ON:6>150100 <FREQ:6>14.250 <MODE:3>SSB <OPERATOR:5>K5AAA <COMMENT:3>Park US-3002, thanks <EOR>\n'
      + '<CALL:5>W5AAC<QSO_DATE:8>20300413<TIME_ON:6>150200<FREQ:6>7.1500<MODE:2>CW<STATION_CALLSIGN:5>K5AAA<SIG_INFO:7>US-3003<NAME:9>Zoë Müller<EOR>'
      + '<CALL:5>W5AAD <QSO_DATE:8>20300413 <TIME_ON:6>150300 <FREQ:6>7.1500 <MODE:2>CW <STATION_CALLSIGN:5>K5AAA <SIG_INFO:7>US-3004',
    ]],
  },
  {
    name: 'park references match in any letter case',
    form: { callsign: 'K5AAA', operatorClass: 'SOTXP', powerClass: 'LOW' },
    files: [['mixed-case.adi', adif(
      { ...day1, call: 'W5AAA', station_callsign: 'K5AAA', my_sig_info: 'US-3001', sig_info: 'us-3002' },
      { ...day1, call: 'W5AAB', station_callsign: 'K5AAA', my_sig_info: 'Us-3001', sig_info: 'Us-3002' }, // one park activated, one worked
      { ...day1, call: 'W5AAA', station_callsign: 'K5AAA', my_sig_info: 'us-3001' }, // so this is a duplicate
      { ...day1, call: 'W5AAC', station_callsign: 'K5AAA', my_sig_info: 'us-3003' },
    )]],
  },
  {
    name: 'known quirks of the Apps Script version, kept as they are',
    form: { callsign: 'K5AAA', operatorClass: 'SOTXP', powerClass: 'LOW' },
    files: [['quirks.adi', adif(
      // A five-digit worked park is read as its first four digits, so it is dropped as unknown.
      { ...day1, call: 'W5AAA', station_callsign: 'K5AAA', my_sig_info: 'US-3001', sig_info: 'US-13588' },
      // A rejected QSO still takes the duplicate slot, so the good copy after it is a duplicate.
      { ...day1, call: 'W5AAC', station_callsign: 'K5AAA', my_sig_info: 'US-3002', qso_date: '20300401' },
      { ...day1, call: 'W5AAC', station_callsign: 'K5AAA', my_sig_info: 'US-3002' },
      // Parks outside the contest still count toward "same station in three parks".
      { ...day1, call: 'W5AAD', station_callsign: 'K5AAA', my_sig_info: 'US-3001', sig_info: 'CA-0001' },
      { ...day1, call: 'W5AAD', station_callsign: 'K5AAA', my_sig_info: 'US-3002', sig_info: 'CA-0002' },
      { ...day1, call: 'W5AAD', station_callsign: 'K5AAA', my_sig_info: 'US-3003', sig_info: 'CA-0003' },
    )]],
  },
];

// ---- Running the Apps Script version ---------------------------------------

const SHEET_COLUMNS = 25;

function anything() {
  const proxy = new Proxy(function () {}, { get: (target, key) => (key === 'then' ? undefined : () => proxy) });
  return proxy;
}

function runAppsScript(code, testCase) {
  const appended = [];
  const logsSheet = {
    getDataRange: () => ({ getValues: () => [new Array(SHEET_COLUMNS).fill('')] }),
    appendRow: (row) => appended.push(row.slice()),
    getLastRow: () => 1 + appended.length,
    getRange: () => anything(),
  };
  const parksSheet = {
    getLastRow: () => PARKS.length + 1,
    getRange: () => ({ getValues: () => PARKS.map((park) => [park]) }),
  };
  const properties = {
    VALID_PARKS_SHEET_ID: 'parks', LOG_SUBMISSION_SHEET_ID: 'logs', ADIF_PHOTO_FOLDER_ID: 'folder',
    CONTEST_START_UTC: START, CONTEST_END_UTC: END,
  };
  const context = {
    Logger: { log() {} },
    console: { log() {}, error() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (key) => properties[key] }) },
    SpreadsheetApp: {
      openById: (id) => ({ getSheetByName: () => (id === 'parks' ? parksSheet : logsSheet) }),
      WrapStrategy: { WRAP: 'WRAP' },
      newRichTextValue: () => anything(),
    },
    DriveApp: { getFolderById: () => ({ createFile: () => ({ getDownloadUrl: () => 'https://example.invalid/file' }) }) },
    Utilities: {
      formatDate: () => '2030-04-15@00:00:00Z',
      base64Decode: (base64) => Buffer.from(base64, 'base64'),
      newBlob: (bytes, type, name) => ({ getName: () => name, getDataAsString: () => Buffer.from(bytes).toString('utf8') }),
    },
  };
  vm.createContext(context);
  // Stop the clock at 1970, so anything stamped with "now" can be recognised below.
  vm.runInContext('Date = class extends Date { constructor(...args) { super(...(args.length ? args : [0])); } };', context);
  vm.runInContext(code, context);

  const form = {
    email: 'operator@example.com', clubCallsign: '', activationReport: '',
    ...testCase.form,
    originalFilenames: testCase.files.map(([name]) => name),
  };
  const blobs = testCase.files.map(([, text]) => `data:application/octet-stream;base64,${Buffer.from(text).toString('base64')}`);
  for (let i = 0; i < (testCase.photos || 0); i++) blobs.push(`data:image/jpeg;base64,${Buffer.from('photo').toString('base64')}`);

  const result = context.processLogSubmissions(form, blobs);
  if (typeof result !== 'string' || appended.length !== 1) {
    throw new Error(`"${testCase.name}": the script did not record a submission: ${JSON.stringify(result)}`);
  }
  const row = appended[0];
  return {
    totalScore: row[4], cwQsos: row[6], phoneQsos: row[7], digitalQsos: row[8], totalValidQsos: row[9], qsoPoints: row[10],
    parksActivated: row[11], parksWorked: row[12], powerMultiplier: row[14], parksWorkedMultiplier: row[15],
    parksActivatedMultiplier: row[16], k5lrkBonus: row[17], multiParkBonus: row[18], photoReportBonus: row[19],
    totalBonusPoints: row[20], fileErrors: row[22],
    // One deliberate difference: for a QSO with no date or time the script
    // prints the time of submission; the Worker prints "Unknown time".
    invalidQsos: row[21].replaceAll('1970-01-01T00:00:00.000Z', 'Unknown time'),
  };
}

const codePath = process.argv[2] || new URL('../../apps-script/log-uploader/Code.gs', import.meta.url);
const code = fs.readFileSync(codePath, 'utf8');
const golden = {
  parks: PARKS,
  contestStart: START,
  contestEnd: END,
  cases: CASES.map((testCase) => ({
    name: testCase.name,
    form: { clubCallsign: '', activationReport: '', ...testCase.form },
    photos: testCase.photos || 0,
    files: testCase.files.map(([name, text]) => ({ name, text })),
    expected: runAppsScript(code, testCase),
  })),
};
const out = new URL('../test/fixtures/golden.json', import.meta.url);
fs.writeFileSync(out, `${JSON.stringify(golden, null, 2)}\n`);
console.log(`Wrote ${golden.cases.length} cases to ${out.pathname}`);
