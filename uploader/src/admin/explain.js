// A score in plain words, for the entry page and for the reply to the station.

import { count, number } from './html.js';

// The scorer's reasons (src/scoring.js) by how they start: what to call it, and
// what the station can do. The website's form says much the same.
const REASONS = [
  ['QSO outside contest period', 'Outside the contest', 'Check the date and time in the log. Both must be in UTC.'],
  ['Missing date/time', 'No date or time', 'Add the date and time of the QSO, in UTC.'],
  ['Missing park info', 'No park number', 'Add the park worked, written like US-3051, to the sig_info or comment field.'],
  ['Missing my_sig_info', 'Own park is missing', 'Add your own park to my_sig_info, or name the file like W5ABC@US-3051.adi.'],
  ['Invalid my_sig_info', 'Own park is not written like US-3051', 'Correct your own park in my_sig_info.'],
  ['Park not in valid parks list', 'Not on the park list', 'Check the number in the park directory. Only Texas state parks count.'],
  ['Activated park not valid', 'Own park is not on the park list', 'Check the number in the park directory. Only Texas state parks count.'],
  ['Callsign mismatch', 'Another callsign in the log', 'Enter the station callsign that is in the log.'],
  ['No callsign found', 'No callsign in the log', 'Add station_callsign, or name the file like W5ABC@US-3051.adi.'],
  ['Missing frequency/band', 'No band or frequency', 'Add the band or frequency of the QSO.'],
  ['Invalid frequency or band', 'Band or frequency is not an amateur band', 'Correct the band or frequency.'],
  ['Duplicate', 'Duplicate', 'Nothing to fix. A station counts once per band, mode and park.'],
];

export function explain(reason) {
  const known = REASONS.find(([start]) => reason.startsWith(start));
  if (!known) return { why: reason, fix: '' };
  const detail = reason.includes(': ') ? `: ${reason.slice(reason.indexOf(': ') + 2)}` : '';
  return { why: known[1] + detail, fix: known[2] };
}

const CLASSES = {
  SO: 'Hunter, one operator',
  SOTXP: 'Activator, one operator',
  MSTXP: 'Activator, several operators, one transmitter',
  MMTXP: 'Activator, several operators and transmitters',
};
export const className = (id) => (CLASSES[id] ? `${CLASSES[id]} (${id})` : id || 'Class not recorded');

// The parts of a stored score, or null when they were not recorded, as in the
// first years that came from the spreadsheet.
export function scoreParts(s) {
  const multiplier = s.power_multiplier + s.parks_worked_multiplier + s.parks_activated_multiplier;
  if (s.qso_points * multiplier + s.total_bonus_points !== s.total_score) return null;
  const bonuses = [
    s.k5lrk_bonus && 'worked K5LRK', s.multi_park_bonus && 'multiple parks', s.photo_report_bonus && 'photo and report',
  ].filter(Boolean);
  const parts = [`power ${s.power_multiplier}`, `parks worked ${s.parks_worked_multiplier}`];
  if (s.operator_class !== 'SO') parts.push(`parks activated ${s.parks_activated_multiplier}`);
  return {
    sum: `${count(s.qso_points, 'point')} × ${number(multiplier)} + ${number(s.total_bonus_points)} bonus = ${number(s.total_score)}`,
    multiplier: parts.join(' + '),
    bonuses: bonuses.join(', '),
  };
}

// `reasons` comes from countReasons. `canResend`: a new entry would still count.
export const replyText = (s, reasons, canResend) => letter(s.callsign, entryParagraphs(s, reasons, canResend));

export const letter = (callsign, paragraphs) => [callsign ? `Hello ${callsign},` : 'Hello,', ...paragraphs, '73,\nTSPOTA'].join('\n\n');

export function entryParagraphs(s, reasons, canResend) {
  const parts = scoreParts(s);
  const text = [
    `Your TSPOTA ${s.contest_year} entry scored ${count(s.total_score, 'point')}.`,
  ];
  if (parts) {
    text.push([
      'How it adds up:',
      `- QSOs counted: ${number(s.total_valid_qsos)} (CW ${number(s.cw_qsos)}, phone ${number(s.phone_qsos)}, digital ${number(s.digital_qsos)})`,
      `- QSO points: ${number(s.qso_points)} (2 for each CW QSO, 1 for every other)`,
      `- Multiplier: ${parts.multiplier}`,
      `- Bonus: ${number(s.total_bonus_points)}${parts.bonuses ? ` (${parts.bonuses})` : ''}`,
      `- ${parts.sum}`,
    ].join('\n'));
  }
  if (s.invalid_qso_count > 0 && reasons.length > 0) {
    text.push([
      `${count(s.invalid_qso_count, 'QSO')} did not count:`,
      ...reasons.map(([reason, n]) => {
        const { why, fix } = explain(reason);
        return `- ${why} (${n}). ${fix}`.trimEnd();
      }),
    ].join('\n'));
  }
  if (s.file_errors) text.push(`These files could not be read:\n${s.file_errors}`);
  if (canResend && (s.invalid_qso_count > 0 || s.file_errors)) {
    text.push('If you correct the log before the deadline, please send your whole entry again on the Log Upload page. The new entry replaces this one.');
  }
  return text;
}
