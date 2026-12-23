// "Check my log": scores logs right here in the browser and says what to fix.
// Only the contest dates and the park list are fetched; the log goes nowhere.

import { count, make, number, problemDetails, scoreDetails } from './log-results.js';
// The uploader's own code, copied from ../uploader/src by the build (eleventy.config.js).
import { qsoTime, readLog, scoreSubmission } from './scoring/scoring.js';
import { summarize } from './scoring/reasons.js';

async function fetchRules(api) {
  try {
    const rules = await (await fetch(`${api}/api/rules`)).json();
    if (rules.success) return rules;
  } catch {
    // Offline, or not the answer expected: said below.
  }
  throw new Error('The contest dates and park list could not be loaded. Please check your connection and try again.');
}

/**
 * @param {string} api  the uploader Worker's address
 * @param {{callsign: string, operatorClass: string, powerClass: string, files: File[],
 *   hasPhoto?: boolean, activationReport?: string}} entry
 * @returns {Promise<object>} `score` as the uploader would give it. When no QSO at all is from
 *   the contest, `otherDates` has the first and last date, and `score` leaves dates out of it.
 */
export async function checkLogs(api, { files, ...entry }) {
  const [rules, texts] = await Promise.all([fetchRules(api), Promise.all(files.map((file) => file.text()))]);
  return checkTexts(rules, entry, files.map((file, i) => ({ name: file.name, text: texts[i] })));
}

export function checkTexts(rules, entry, files) {
  const parks = new Set(rules.parks);
  // Scoring changes the QSOs it is given, so each run reads the logs again.
  const run = (contestStart, contestEnd) => {
    const seen = { qsos: 0, inContest: 0, noMode: 0, times: [], ownParks: new Map() };
    const score = scoreSubmission({
      hasPhoto: false,
      activationReport: '',
      ...entry,
      logs: files.map(({ name, text }) => readLog(name, text)),
      parks,
      hostCallsign: rules.hostCallsign,
      contestStart,
      contestEnd,
      onQso(log, qso, reasons) {
        const time = qsoTime(qso);
        seen.qsos++;
        if (Number.isFinite(time) && time !== null) seen.times.push(time);
        if (time >= contestStart && time <= contestEnd && time !== null) seen.inContest++;
        if (parks.has(qso.my_sig_info)) seen.ownParks.set(qso.my_sig_info, (seen.ownParks.get(qso.my_sig_info) || 0) + 1);
        if (reasons.length === 0 && !qso.mode) seen.noMode++;
      },
    });
    return { score, seen };
  };

  let { score, seen } = run(rules.contestStart, rules.contestEnd);
  let otherDates = null;
  if (seen.inContest === 0 && seen.times.length > 0) {
    otherDates = seen.times.reduce(([from, to], time) => [Math.min(from, time), Math.max(to, time)], [Infinity, -Infinity]);
    ({ score, seen } = run(-Infinity, Infinity));
  }
  return { score, rules, otherDates, qsos: seen.qsos, noMode: seen.noMode, ownParks: seen.ownParks };
}

const day = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', dateStyle: 'long' });
const minute = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' });

// The answer in a line, and what follows from it.
function headline({ score, otherDates, qsos, rules }) {
  const toFix = summarize(score.invalidQsos.map((qso) => qso.errors)).filter((group) => !group.harmless).length
    + score.fileErrors.length;
  if (otherDates) return `None of these QSOs are from the ${rules.year} contest`;
  if (qsos === 0) return score.fileErrors.length > 0 ? 'Your log could not be read' : 'There are no QSOs in this log';
  if (toFix > 0) return `${count(toFix, 'thing')} to fix`;
  return score.totalValidQsos > 0 ? 'Your log looks good' : 'None of these QSOs count';
}

function tips({ score, qsos, noMode, ownParks }) {
  const list = [];
  const inOwnParks = [...ownParks.values()].reduce((sum, n) => sum + n, 0);
  if (score.operatorClass === 'SO' && inOwnParks > qsos / 2) {
    const [[park]] = [...ownParks].sort((a, b) => b[1] - a[1]);
    list.push(`This log says you were in a Texas state park (${park}). If you were, choose an activator class instead of SO, or most of your QSOs will not count.`);
  }
  if (score.operatorClass !== 'SO' && summarize(score.invalidQsos.map((qso) => qso.errors))
    .some(({ start, count: n }) => start === 'Missing my_sig_info' && n > qsos / 2)) {
    list.push('If you were not in a Texas state park, choose SO, the hunter class.');
  }
  if (noMode > 0) {
    list.push(`${count(noMode, 'QSO has', 'QSOs have')} no mode, so ${noMode === 1 ? 'it earns' : 'they earn'} no points. Add the mode, such as SSB, CW or FT8.`);
  }
  if (score.operatorClass !== 'SO' && score.totalValidQsos > 0 && score.parksWorkedList.length === 0) {
    list.push('No park-to-park QSOs were found. If you worked someone in another Texas state park, add their park to sig_info. Each park raises your multiplier.');
  }
  return list;
}

export function showCheck(box, result) {
  const { score, rules, otherDates, qsos } = result;
  const parts = [make('h2', headline(result))];
  if (otherDates) {
    const [from, to] = otherDates;
    parts.push(
      make('p', `This log is from ${day.formatRange(from, to)}. The contest runs from ${minute.format(rules.contestStart)} to ${minute.format(rules.contestEnd)} UTC, so for now nothing here would count.`),
      make('p', 'Trying it out with an older log? That works: everything below leaves the dates out. If this is your contest log, check its dates and times. Both must be in UTC.'),
    );
  }
  if (qsos > 0) {
    parts.push(make('p', `${number(score.totalValidQsos)} of ${count(qsos, 'QSO')} ${otherDates ? 'would count with the right dates' : 'count'}, for ${count(score.totalScore, 'point')}.`));
  }
  const notes = tips(result);
  if (notes.length > 0) {
    const list = make('ul');
    list.append(...notes.map((note) => make('li', note)));
    parts.push(make('h3', 'Worth a look'), list);
  }
  parts.push(problemDetails(score));
  if (score.totalValidQsos > 0) {
    const sums = make('details');
    sums.append(make('summary', 'How the score adds up'), scoreDetails(score));
    parts.push(sums);
  }
  parts.push(make('p', 'This was only a check. Nothing was sent or saved.', 'help'));
  box.replaceChildren(...parts);
  box.hidden = false;
}
