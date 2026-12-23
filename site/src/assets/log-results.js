// How a score and its problems are shown, after a check and after an entry.

// Copied from ../uploader/src by the build (eleventy.config.js).
import { FILE_FIX, summarize } from './scoring/reasons.js';

const MAX_LISTED = 100;
const MAX_NAMED = 6;

export function make(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

export const number = (n) => n.toLocaleString('en-US');
export const count = (n, one, many = `${one}s`) => `${number(n)} ${n === 1 ? one : many}`;

// The score as a person would explain it.
export function scoreDetails(score) {
  const isHunter = score.operatorClass === 'SO';
  const list = make('dl', undefined, 'score');
  const row = (label, value, note) => {
    const dd = make('dd', value);
    if (note) dd.append(make('span', note, 'help'));
    list.append(make('dt', label), dd);
  };
  row('QSOs counted', number(score.totalValidQsos), `CW ${score.cwQsos}, phone ${score.phoneQsos}, digital ${score.digitalQsos}`);
  row('QSO points', number(score.qsoPoints), 'CW counts 2, everything else 1');
  const parts = [`power ${score.powerMultiplier}`, `parks worked ${score.parksWorkedMultiplier}`];
  if (!isHunter) parts.push(`parks activated ${score.parksActivatedMultiplier}`);
  row('Multiplier', `× ${number(score.powerMultiplier + score.parksWorkedMultiplier + score.parksActivatedMultiplier)}`, parts.join(' + '));
  const bonuses = [
    [score.k5lrkBonus, 'worked K5LRK'],
    [score.activatorMultiParkBonus, 'several parks activated'],
    [score.hunterMultiParkBonus, `worked ${score.hunterBonusActivator?.call} in 3 parks`],
    [score.photoReportBonus, 'photo and report'],
  ].filter(([earned]) => earned).map(([, name]) => name);
  row('Bonus', `+ ${number(score.totalBonusPoints)}`, bonuses.join(', '));
  row('Total', number(score.totalScore));
  return list;
}

// "2027-04-17 15:02 UTC · W5AAA · 20M · SSB"
function describe(qso, withFile) {
  return [
    qso.timestamp ? `${qso.timestamp.replace('T', ' ').slice(0, 16)} UTC` : 'No time',
    qso.call || 'no callsign', qso.band || (qso.freq && `${qso.freq} MHz`), qso.mode, withFile && qso.fileName,
  ].filter(Boolean).join(' · ');
}

function qsoList(qsos) {
  const several = new Set(qsos.map((qso) => qso.fileName)).size > 1;
  const box = make('details');
  const list = make('ul', undefined, 'qsos');
  list.append(...qsos.slice(0, MAX_LISTED).map((qso) => make('li', describe(qso, several))));
  if (qsos.length > MAX_LISTED) list.append(make('li', `and ${number(qsos.length - MAX_LISTED)} more`));
  box.append(make('summary', qsos.length === 1 ? 'Show it' : 'Show them'), list);
  return box;
}

// Files that could not be read, then rejected QSOs grouped by reason.
export function problemDetails(score) {
  const box = make('div');
  for (const { fileName, errors } of score.fileErrors) {
    const note = make('p', `${fileName} could not be read. ${errors.join(' ')}`, 'form-error');
    note.append(make('br'), FILE_FIX);
    box.append(note);
  }
  if (score.invalidQsos.length === 0) return box;
  box.append(make('h3', `${count(score.invalidQsos.length, 'QSO')} did not count`));
  const list = make('ul', undefined, 'reasons');
  const groups = summarize(score.invalidQsos.map((qso) => qso.errors));
  for (const { start, says, fix, about } of groups) {
    const item = make('li');
    const names = about.slice(0, MAX_NAMED).map(([name, n]) => (about.length > 1 ? `${name} (${number(n)})` : name)).join(', ')
      + (about.length > MAX_NAMED ? ` and ${number(about.length - MAX_NAMED)} more` : '');
    item.append(make('strong', names ? `${says}: ${names}` : says));
    if (fix) item.append(make('span', fix, 'help'));
    item.append(qsoList(score.invalidQsos.filter((qso) => qso.errors.some((reason) => reason.startsWith(start)))));
    list.append(item);
  }
  box.append(list);
  if (groups.reduce((sum, group) => sum + group.count, 0) > score.invalidQsos.length) {
    box.append(make('p', 'Some QSOs have more than one problem.', 'help'));
  }
  return box;
}
