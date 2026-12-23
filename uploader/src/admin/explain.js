// A score in plain words, for the entry page and for the reply to the station.

import { count, number } from './html.js';
import { explain, summarize } from '../reasons.js';
import { storedReasons } from '../submissions.js';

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

// `canResend`: a new entry would still count.
export const replyText = (s, canResend) => letter(s.callsign, entryParagraphs(s, canResend));

export const letter = (callsign, paragraphs) => [callsign ? `Hello ${callsign},` : 'Hello,', ...paragraphs, '73,\nTSPOTA'].join('\n\n');

// How many parks or callsigns a line names before it stops.
const MAX_NAMED = 5;

export function entryParagraphs(s, canResend) {
  const problems = summarize(storedReasons(s.invalid_qsos));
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
  if (s.invalid_qso_count > 0 && problems.length > 0) {
    text.push([
      `${count(s.invalid_qso_count, 'QSO')} did not count:`,
      ...problems.map(({ says, about, fix }) => {
        const named = about.slice(0, MAX_NAMED).map(([name]) => name).join(', ');
        return `- ${says}${named ? ` (${named}${about.length > MAX_NAMED ? ' and others' : ''})` : ''}. ${fix}`.trimEnd();
      }),
    ].join('\n'));
  }
  if (looksLikeActivator(s)) {
    text.push('Your log says which park you were in, but the entry was sent as a hunter. If you operated from a park, choose an activator class on the form.');
  }
  if (s.file_errors) text.push(`These files could not be read:\n${s.file_errors}`);
  if (canResend && (problems.some(({ harmless }) => !harmless) || s.file_errors)) {
    text.push('If you correct the log before the deadline, please send your whole entry again on the Log Upload page. The new entry replaces this one. You can try the corrected log on the Check my log page first, as often as you like.');
  }
  return text;
}

// Sent as a hunter, yet most of the QSOs without a park worked were made from a park.
function looksLikeActivator(s) {
  if (s.operator_class !== 'SO') return false;
  const noPark = (s.invalid_qsos || '').split('\n\n').filter((qso) => qso.includes('Missing park info'));
  return noPark.length > 0 && noPark.filter((qso) => qso.includes('My Park:US-')).length > noPark.length / 2;
}
