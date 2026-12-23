// What the form handler and the admin pages share about stored submissions.

import { contestWindow } from './settings.js';
import { fileErrorsText, invalidQsosText, scoreSubmission } from './scoring.js';

// The invalid-QSO list saved with a submission stops here; the count is always exact.
const MAX_STORED_INVALID_QSOS = 3000;

// SQL: `s` is the submission that counts for its callsign and year: the one an
// admin chose, else the newest. In a year imported from the spreadsheet, the imported one.
export const CURRENT = `(s.imported = 1 OR (
  NOT EXISTS (SELECT 1 FROM submissions WHERE contest_year = s.contest_year AND imported = 1)
  AND s.id = (SELECT id FROM submissions WHERE contest_year = s.contest_year AND callsign = s.callsign
    ORDER BY picked DESC, submitted_at DESC, rowid DESC LIMIT 1)))`;

// The reasons for each rejected QSO, read back from the stored text (see
// invalidQsosText): each QSO is three lines, the last being its reasons.
export function storedReasons(invalidText) {
  if (!invalidText) return [];
  return invalidText.split('\n\n').map((block) => block.split('\n'))
    .filter((parts) => parts.length >= 3) // not "(n more not listed)"
    .map((parts) => parts[parts.length - 1].split('; '));
}

// "Duplicate" -> 12, most frequent first.
export function countReasons(reasonLists) {
  const counts = new Map();
  for (const reasons of reasonLists) {
    for (const reason of reasons) counts.set(reason, (counts.get(reason) || 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]);
}

// The columns of `submissions` that come from scoring.
export function scoreColumns(score) {
  const stored = score.invalidQsos.slice(0, MAX_STORED_INVALID_QSOS);
  let invalidText = invalidQsosText(stored);
  if (stored.length < score.invalidQsos.length) {
    invalidText += `\n\n(${score.invalidQsos.length - stored.length} more not listed)`;
  }
  return {
    total_score: score.totalScore,
    cw_qsos: score.cwQsos,
    phone_qsos: score.phoneQsos,
    digital_qsos: score.digitalQsos,
    total_valid_qsos: score.totalValidQsos,
    qso_points: score.qsoPoints,
    parks_activated: score.parksActivatedList.join('\n'),
    parks_worked: score.parksWorkedList.join('\n'),
    power_multiplier: score.powerMultiplier,
    parks_worked_multiplier: score.parksWorkedMultiplier,
    parks_activated_multiplier: score.parksActivatedMultiplier,
    k5lrk_bonus: score.k5lrkBonus ? 1 : 0,
    multi_park_bonus: score.activatorMultiParkBonus || score.hunterMultiParkBonus ? 1 : 0,
    photo_report_bonus: score.photoReportBonus ? 1 : 0,
    total_bonus_points: score.totalBonusPoints,
    invalid_qso_count: score.invalidQsos.length,
    invalid_qsos: invalidText,
    file_errors: fileErrorsText(score.fileErrors),
  };
}

export function parseLogRow(row) {
  return { name: row.name, errors: JSON.parse(row.errors), qsos: JSON.parse(row.qsos) };
}

// Scores a stored submission again with today's park list and contest dates.
// Returns null when there is no such submission. `score` is null, with the
// reason in `problem`, when the current rules cannot be applied to it.
export async function rescore(env, id, onQso) {
  const [submissions, parkRows, settingRows, fileRows] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM submissions WHERE id = ?').bind(id),
    env.DB.prepare('SELECT reference FROM parks'),
    env.DB.prepare('SELECT key, value FROM settings'),
    env.DB.prepare('SELECT id, kind, name, size, errors, qsos FROM files WHERE submission_id = ? ORDER BY kind, rowid').bind(id),
  ]);
  const submission = submissions.results[0];
  if (!submission) return null;
  const files = fileRows.results;
  const result = { submission, files, score: null, columns: null, changed: false, problem: '' };

  if (submission.imported) {
    return { ...result, problem: 'This entry was imported from the spreadsheet. Its log files are in Google Drive, so it cannot be checked again here.' };
  }

  let contest;
  try {
    contest = contestWindow(env, settingRows.results);
  } catch (error) {
    return { ...result, problem: error.message };
  }
  if (parkRows.results.length === 0) return { ...result, problem: 'The park list is empty.' };
  if (contest.year !== submission.contest_year) {
    return {
      ...result,
      problem: `This entry is from ${submission.contest_year}, but the contest dates are now set for ${contest.year}, so it cannot be checked again.`,
    };
  }

  const score = scoreSubmission({
    logs: files.filter((file) => file.kind === 'log').map(parseLogRow),
    callsign: submission.callsign,
    operatorClass: submission.operator_class,
    powerClass: submission.power_class,
    parks: new Set(parkRows.results.map((row) => row.reference)),
    contestStart: contest.contestStart,
    contestEnd: contest.contestEnd,
    hostCallsign: env.HOST_CALLSIGN,
    hasPhoto: files.some((file) => file.kind === 'photo'),
    activationReport: submission.activation_report,
    onQso,
  });
  const columns = scoreColumns(score);
  const changed = Object.entries(columns).some(([name, value]) => submission[name] !== value);
  return { ...result, score, columns, changed };
}
