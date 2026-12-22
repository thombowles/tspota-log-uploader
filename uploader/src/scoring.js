// Contest rules: QSO validation, duplicate detection and scoring.
//
// This is a port of validateQso / isDuplicateQso / calculateOverallScore from
// the Apps Script version (apps-script/log-uploader/Code.gs) and gives the same
// result for the same files, apart from the rule changes listed in the README.
// test/golden.test.js compares the two and names each difference.

import { adifFileErrors, parseADIF } from './adif.js';

export const OPERATOR_CLASSES = ['SOTXP', 'MSTXP', 'MMTXP', 'SO'];
export const POWER_MULTIPLIERS = { QRP: 3, LOW: 2, HIGH: 1 };

// MHz. HF contest bands plus the VHF/UHF bands the Apps Script version accepts.
const BANDS = {
  '160M': { low: 1.8, high: 2.0, center: 1.9 },
  '80M': { low: 3.5, high: 4.0, center: 3.75 },
  '40M': { low: 7.0, high: 7.3, center: 7.15 },
  '20M': { low: 14.0, high: 14.35, center: 14.175 },
  '15M': { low: 21.0, high: 21.45, center: 21.225 },
  '10M': { low: 28.0, high: 29.7, center: 28.85 },
  '6M': { low: 50.0, high: 54.0, center: 52.0 },
  '2M': { low: 144.0, high: 148.0, center: 146.0 },
  '1.25M': { low: 222.0, high: 225.0, center: 223.5 },
  '70CM': { low: 420.0, high: 450.0, center: 435.0 },
};
const BAND_LIST = Object.values(BANDS);

const PHONE_MODES = new Set(['SSB', 'FM', 'AM']);

// Every ADIF field the rules below read. Anything else in a log is skipped.
const FIELDS = [
  'call', 'band', 'freq', 'mode', 'qso_date', 'time_on', 'station_callsign', 'operator',
  'sig_info', 'my_sig_info', 'app_n1mm_exchange1', 'comment',
];

// A park reference as it appears in free text: US-3051, US3051 or US-13588.
// In a longer run of digits, such as US305120260418, the first four are the park.
const PARK_IN_TEXT = /US-?(?:\d{5}(?!\d)|\d{4})/i;
const PARK_WITH_HYPHEN = /US-(?:\d{5}(?!\d)|\d{4})/i;
const PARK_FORMAT = /US-\d{4}/;
// POTA-style file names: K5ABC@US-3051-20260418.adi
const FILE_NAME = /([a-zA-Z0-9\-\/]+)@(US-?(?:\d{5}(?!\d)|\d{4})).*(?:\.adi|\.adif)/i;

function withHyphen(park) {
  return park.includes('-') ? park : `${park.slice(0, 2)}-${park.slice(2)}`;
}

function parseFileName(fileName) {
  const match = String(fileName).match(FILE_NAME);
  if (!match) return { callsign: null, park: null };
  return {
    callsign: match[1].replace(/[-\/\s]/g, ''),
    park: withHyphen(match[2]).replace(/\s/g, '').toUpperCase(),
  };
}

// The worked park: SIG_INFO, then the N1MM exchange, then the comment.
function findWorkedPark(qso) {
  for (const field of ['sig_info', 'app_n1mm_exchange1', 'comment']) {
    const match = (qso[field] || '').match(PARK_IN_TEXT);
    if (match) return withHyphen(match[0].toUpperCase());
  }
  return null;
}

// QSO_DATE (YYYYMMDD) + TIME_ON (HHMM or HHMMSS), UTC. Returns epoch ms, NaN
// when unreadable, or null when either field is missing.
export function qsoTime(qso) {
  const date = qso.qso_date;
  const time = qso.time_on;
  if (!date || !time) return null;
  return Date.UTC(
    parseInt(date.substring(0, 4)), parseInt(date.substring(4, 6)) - 1, parseInt(date.substring(6, 8)),
    parseInt(time.substring(0, 2)), parseInt(time.substring(2, 4)),
    time.length >= 6 ? parseInt(time.substring(4, 6)) : 0,
  );
}

function frequencyError(qso) {
  let freq = parseFloat(qso.freq);
  if (qso.band && !freq) {
    const band = BANDS[String(qso.band).toUpperCase().replace(/\s+/g, '')];
    freq = band ? band.center : null;
  }
  if (freq !== null && BAND_LIST.some((band) => freq >= band.low && freq <= band.high)) return null;
  return Number.isNaN(freq) ? 'Missing frequency/band information' : 'Invalid frequency or band';
}

// Reads one uploaded log: the file-level errors, or its QSOs reduced to FIELDS.
// The result is plain JSON, so a log can be read when it is uploaded and scored later.
export function readLog(name, text) {
  const errors = adifFileErrors(text);
  return { name, errors, qsos: errors.length > 0 ? [] : parseADIF(text, FIELDS) };
}

/**
 * Scores one submission.
 *
 * @param {object} input
 * @param {{name: string, errors: string[], qsos: object[]}[]} input.logs  from readLog, in upload order
 * @param {string} input.callsign
 * @param {string} input.operatorClass   SOTXP | MSTXP | MMTXP | SO
 * @param {string} input.powerClass      QRP | LOW | HIGH
 * @param {Set<string>} input.parks      valid park references, upper case
 * @param {number} input.contestStart    epoch ms
 * @param {number} input.contestEnd      epoch ms
 * @param {string} [input.hostCallsign]  working this station earns 5 points
 * @param {boolean} input.hasPhoto
 * @param {string} input.activationReport
 * @param {(log: object, qso: object, reasons: string[]) => void} [input.onQso]  called for every QSO once judged
 */
export function scoreSubmission(input) {
  const { logs, operatorClass, powerClass, parks, contestStart, contestEnd } = input;
  const isActivator = operatorClass !== 'SO';
  const formCallsign = String(input.callsign).toUpperCase();
  const hostCallsign = String(input.hostCallsign || 'K5LRK').toUpperCase();
  const isValidPark = (park) => parks.has(String(park).toUpperCase());

  const fileErrors = [];
  const invalidQsos = [];
  const seen = new Set();
  const parksWorked = new Set();
  const parksActivated = new Set();
  const parksByStation = new Map();
  let totalValidQsos = 0;
  let cwQsos = 0;
  let phoneQsos = 0;
  let digitalQsos = 0;
  let qsoPoints = 0;
  let k5lrkBonus = false;

  for (const log of logs) {
    if (log.errors.length > 0) {
      fileErrors.push({ fileName: log.name, errors: log.errors });
      continue;
    }
    const fromName = parseFileName(log.name);

    for (const qso of log.qsos) {
      const reasons = [];

      // Logs from WSJT-X and others carry the worked park only in the comment.
      if (!qso.sig_info || !PARK_WITH_HYPHEN.test(qso.sig_info)) {
        const match = (qso.comment || '').match(PARK_WITH_HYPHEN);
        if (match) qso.sig_info = match[0].toUpperCase();
      }
      // An activator's park can come from the file name when the log lacks it.
      if (!qso.my_sig_info && fromName.park) qso.my_sig_info = fromName.park;
      // Park references are the same park in any letter case (Us-3000 is US-3000).
      if (qso.my_sig_info) qso.my_sig_info = qso.my_sig_info.toUpperCase();
      if (qso.sig_info) qso.sig_info = qso.sig_info.toUpperCase();

      const logCallsign = qso.station_callsign || qso.operator || fromName.callsign;
      if (!logCallsign) {
        reasons.push('No callsign found in QSO or filename');
      } else if (logCallsign.toUpperCase() !== formCallsign) {
        reasons.push(`Callsign mismatch: Form:${input.callsign}, Log:${logCallsign}`);
      }

      const workedPark = findWorkedPark(qso);
      if (workedPark) qso.sig_info = workedPark;

      if (isActivator) {
        const myPark = qso.my_sig_info;
        if (!myPark) {
          reasons.push('Missing my_sig_info for activator');
        } else if (!PARK_FORMAT.test(myPark)) {
          reasons.push(`Invalid my_sig_info format for activator: ${myPark}`);
        } else if (!isValidPark(myPark)) {
          reasons.push(`Activated park not valid: ${myPark}`);
        }
        // A worked park is optional for activators: an unknown one is dropped, not an error.
        if (workedPark && !isValidPark(workedPark)) qso.sig_info = null;
      } else if (!workedPark) {
        reasons.push('Missing park info in sig_info, APP_N1MM_EXCHANGE1, or comment');
      } else if (!isValidPark(workedPark)) {
        reasons.push(`Park not in valid parks list: ${workedPark}`);
      }

      const time = qsoTime(qso);
      if (time === null) {
        reasons.push('Missing date/time');
      } else if (!(time >= contestStart && time <= contestEnd)) {
        reasons.push('QSO outside contest period');
      }

      const frequencyProblem = frequencyError(qso);
      if (frequencyProblem) reasons.push(frequencyProblem);

      // One contact per band, mode, station and park. Every QSO takes its slot
      // here, including ones already rejected above, as in the Apps Script version.
      const key = `${qso.band || qso.freq}-${qso.mode}-${qso.call}-${isActivator ? qso.my_sig_info : qso.sig_info}`;
      if (seen.has(key)) reasons.push('Duplicate');
      else seen.add(key);

      input.onQso?.(log, qso, reasons);

      if (reasons.length > 0) {
        invalidQsos.push({
          fileName: log.name,
          timestamp: Number.isFinite(time) ? new Date(time).toISOString() : null,
          call: qso.call,
          mode: qso.mode,
          band: qso.band,
          freq: qso.freq,
          myPark: qso.my_sig_info,
          theirPark: qso.sig_info,
          errors: reasons,
        });
        continue;
      }

      totalValidQsos++;
      const mode = qso.mode ? qso.mode.toUpperCase() : '';
      if (mode === 'CW') {
        cwQsos++;
        qsoPoints += 2;
      } else if (PHONE_MODES.has(mode)) {
        phoneQsos++;
        qsoPoints += 1;
      } else if (mode) {
        digitalQsos++;
        qsoPoints += 1;
      }

      const theirPark = qso.sig_info;
      if (theirPark && isValidPark(theirPark)) parksWorked.add(theirPark);
      if (isActivator && qso.my_sig_info) parksActivated.add(qso.my_sig_info);

      if (qso.call) {
        const station = qso.call.toUpperCase();
        if (station === hostCallsign) k5lrkBonus = true;
        if (!parksByStation.has(station)) parksByStation.set(station, new Set());
        if (theirPark) parksByStation.get(station).add(theirPark);
      }
    }
  }

  let totalBonusPoints = k5lrkBonus ? 5 : 0;

  // Worked the same station in three or more parks (first such station only).
  let hunterMultiParkBonus = false;
  let hunterBonusActivator = null;
  for (const [station, stationParks] of parksByStation) {
    if (stationParks.size >= 3) {
      hunterMultiParkBonus = true;
      hunterBonusActivator = { call: station, parkCount: stationParks.size, parks: [...stationParks] };
      totalBonusPoints += 50;
      break;
    }
  }

  // The rules say "more than three (3) parks".
  const activatorMultiParkBonus = isActivator && parksActivated.size > 3;
  if (activatorMultiParkBonus) totalBonusPoints += 50;

  const photoReportBonus = Boolean(isActivator && input.hasPhoto && input.activationReport);
  if (photoReportBonus) totalBonusPoints += 50;

  const powerMultiplier = POWER_MULTIPLIERS[powerClass] || 0;
  const parksWorkedMultiplier = parksWorked.size;
  const parksActivatedMultiplier = isActivator ? parksActivated.size : 0;
  const qsoScore = qsoPoints * (powerMultiplier + parksWorkedMultiplier + parksActivatedMultiplier);

  return {
    totalScore: qsoScore + totalBonusPoints,
    operatorClass,
    powerClass,
    cwQsos,
    phoneQsos,
    digitalQsos,
    totalValidQsos,
    qsoPoints,
    powerMultiplier,
    parksWorkedMultiplier,
    parksActivatedMultiplier,
    parksWorkedList: [...parksWorked],
    parksActivatedList: [...parksActivated],
    k5lrkBonus,
    activatorMultiParkBonus,
    hunterMultiParkBonus,
    hunterBonusActivator,
    photoReportBonus,
    totalBonusPoints,
    invalidQsos,
    fileErrors,
  };
}

// The "Invalid QSOs" and "File Errors" cells, worded as in the Apps Script sheet.
export function invalidQsosText(invalidQsos) {
  return invalidQsos.map((qso) => {
    const details = [];
    if (qso.call) details.push(`Call:${qso.call}`);
    if (qso.mode) details.push(`Mode:${qso.mode}`);
    if (qso.band) details.push(`Band:${qso.band}`);
    if (qso.freq) details.push(`${qso.freq}MHz`);
    if (qso.myPark) details.push(`My Park:${qso.myPark}`);
    if (qso.theirPark) details.push(`Their Park:${qso.theirPark}`);
    return [qso.timestamp || 'Unknown time', details.join(' | '), qso.errors.join('; ')].join('\n');
  }).join('\n\n');
}

export function fileErrorsText(fileErrors) {
  return fileErrors.map((error) => `File:${error.fileName}\n  ${error.errors.join('\n  ')}`).join('\n\n');
}
