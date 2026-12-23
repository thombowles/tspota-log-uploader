// A score in plain words, for the entry page and for the reply to the station.

import { count, number } from './html.js';
import { explain } from '../reasons.js';

export { explain };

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
