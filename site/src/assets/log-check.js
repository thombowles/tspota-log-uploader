// Checks logs before they are sent in: scores logs right here in the browser and says what to fix.
// Only the contest dates and the park list are fetched; the log goes nowhere.

import { count, make, number, problemDetails, scoreDetails } from './log-results.js';
// The uploader's own code, copied from ../uploader/src by the build (eleventy.config.js).
import { qsoTime, readLog, scoreSubmission } from './scoring/scoring.js';
import { summarize } from './scoring/reasons.js';

let rules = null; // Fetched once for each visit.

async function fetchRules(api) {
  if (rules) return rules;
  try {
    const answer = await (await fetch(`${api}/api/rules`)).json();
    if (answer.success) {
      rules = answer;
      return rules;
    }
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
  const [contest, texts] = await Promise.all([fetchRules(api), Promise.all(files.map((file) => file.text()))]);
  return checkTexts(contest, entry, files.map((file, i) => ({ name: file.name, text: texts[i] })));
}

export function checkTexts(contest, entry, files) {
  const parks = new Set(contest.parks);
  // Scoring changes the QSOs it is given, so each run reads the logs again.
  const run = (contestStart, contestEnd) => {
    const seen = { qsos: 0, inContest: 0, noMode: 0, times: [], ownParks: new Map() };
    const score = scoreSubmission({
      hasPhoto: false,
      activationReport: '',
      ...entry,
      logs: files.map(({ name, text }) => readLog(name, text)),
      parks,
      hostCallsign: contest.hostCallsign,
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

  let { score, seen } = run(contest.contestStart, contest.contestEnd);
  let otherDates = null;
  if (seen.inContest === 0 && seen.times.length > 0) {
    otherDates = seen.times.reduce(([from, to], time) => [Math.min(from, time), Math.max(to, time)], [Infinity, -Infinity]);
    ({ score, seen } = run(-Infinity, Infinity));
  }
  return { score, rules: contest, otherDates, qsos: seen.qsos, noMode: seen.noMode, ownParks: seen.ownParks };
}

const day = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', dateStyle: 'long' });
const minute = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' });

const problemGroups = (score) => summarize(score.invalidQsos.map((qso) => qso.errors)).filter((group) => !group.harmless);

// What costs points without any QSO being rejected for it.
function warnings({ score, qsos, noMode, ownParks }) {
  const list = [];
  const inOwnParks = [...ownParks.values()].reduce((sum, n) => sum + n, 0);
  if (score.operatorClass === 'SO' && inOwnParks > qsos / 2) {
    const [[park]] = [...ownParks].sort((a, b) => b[1] - a[1]);
    list.push(`This log says you were in a Texas state park (${park}). If you were, choose an activator class instead of SO, or most of your QSOs will not count.`);
  }
  if (noMode > 0) {
    list.push(`${count(noMode, 'QSO has', 'QSOs have')} no mode, so ${noMode === 1 ? 'it earns' : 'they earn'} no points. Add the mode, such as SSB, CW or FT8.`);
  }
  return list;
}

function tips({ score, qsos }) {
  const list = [];
  if (score.operatorClass !== 'SO' && problemGroups(score).some(({ start, count: n }) => start === 'Missing my_sig_info' && n > qsos / 2)) {
    list.push('If you were not in a Texas state park, choose SO, the hunter class.');
  }
  if (score.operatorClass !== 'SO' && score.totalValidQsos > 0 && score.parksWorkedList.length === 0) {
    list.push('No park-to-park QSOs were found. If you worked someone in another Texas state park, add their park to sig_info. Each park raises your multiplier.');
  }
  return list;
}

const thingsToFix = (result) => problemGroups(result.score).length + result.score.fileErrors.length + warnings(result).length;

// Whether an entrant should look before sending this in. Duplicates alone are fine.
export const needsAttention = (result) => Boolean(result.otherDates) || result.score.totalValidQsos === 0 || thingsToFix(result) > 0;

// The answer in a line.
export function headline(result) {
  const { score, otherDates, qsos, rules: { year } } = result;
  if (otherDates) return `None of these QSOs are from the ${year} contest`;
  if (qsos === 0) return score.fileErrors.length > 0 ? 'Your log could not be read' : 'There are no QSOs in this log';
  if (thingsToFix(result) > 0) return `${count(thingsToFix(result), 'thing')} to fix`;
  return score.totalValidQsos > 0 ? 'Your log looks good' : 'None of these QSOs count';
}

// `closing`: the last line, about what has happened to the log so far.
export function showCheck(box, result, closing) {
  const { score, rules: { contestStart, contestEnd }, otherDates, qsos } = result;
  const parts = [make('h2', headline(result))];
  if (otherDates) {
    const [from, to] = otherDates;
    parts.push(
      make('p', `This log is from ${day.formatRange(from, to)}. The contest runs from ${minute.format(contestStart)} to ${minute.format(contestEnd)} UTC, so for now nothing here would count.`),
      make('p', 'Trying it out with an older log? That works: everything below leaves the dates out. If this is your contest log, check its dates and times. Both must be in UTC.'),
    );
  }
  if (qsos > 0) {
    parts.push(make('p', `${number(score.totalValidQsos)} of ${count(qsos, 'QSO')} ${otherDates ? 'would count with the right dates' : 'count'}, for ${count(score.totalScore, 'point')}.`));
  }
  const notes = [...warnings(result), ...tips(result)];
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
  parts.push(make('p', closing, 'help'));
  box.replaceChildren(...parts);
  box.hidden = false;
}
