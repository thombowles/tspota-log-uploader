// Why a QSO did not count, in plain words, and what the station can do.
//
// The one list for the admin site, the website's Log Upload page and its
// Check my log page. The website's build copies this file, scoring.js and
// adif.js to run in the browser, so they must not import anything else.

// The scorer's reasons (scoring.js) by how they start.
//   why:    a short name for tables and emails
//   one/many: the same as the end of a sentence, "12 QSOs have no park number"
//   about:  picks the park or callsign out of the reason, where it names one
const afterColon = (reason) => reason.slice(reason.indexOf(': ') + 2);
const REASONS = [
  {
    start: 'QSO outside contest period', why: 'Outside the contest',
    one: 'is outside the contest period', many: 'are outside the contest period',
    fix: 'Check the date and time in the log. Both must be in UTC.',
  },
  {
    start: 'Missing date/time', why: 'No date or time',
    one: 'has no date or time', many: 'have no date or time',
    fix: 'Add the date and time of the QSO, in UTC.',
  },
  {
    start: 'Missing park info', why: 'No park number',
    one: 'has no park number', many: 'have no park number',
    fix: 'Add the park worked, written like US-3051, to the sig_info or comment field.',
  },
  {
    start: 'Missing my_sig_info', why: 'Own park is missing',
    one: 'does not say which park you were in', many: 'do not say which park you were in',
    fix: 'Add your own park to my_sig_info, or name the file like W5ABC@US-3051.adi.',
  },
  {
    start: 'Invalid my_sig_info', why: 'Own park is not written like US-3051', about: afterColon,
    one: 'gives your own park, but not written like US-3051', many: 'give your own park, but not written like US-3051',
    fix: 'Correct your own park in my_sig_info. It must have the US- and the number.',
  },
  {
    start: 'Park not in valid parks list', why: 'Not on the park list', about: afterColon,
    one: 'is with a park that is not on the park list', many: 'are with parks that are not on the park list',
    fix: 'Check the number in the park directory. Only Texas state parks count.',
  },
  {
    start: 'Activated park not valid', why: 'Own park is not on the park list', about: afterColon,
    one: 'was made from a park that is not on the park list', many: 'were made from a park that is not on the park list',
    fix: 'Check the number in the park directory. Only Texas state parks count.',
  },
  {
    start: 'Callsign mismatch', why: 'Another callsign in the log', about: (reason) => reason.slice(reason.lastIndexOf('Log:') + 4),
    one: 'was logged under another callsign', many: 'were logged under another callsign',
    fix: 'Enter the station callsign that is in the log.',
  },
  {
    start: 'No callsign found', why: 'No callsign in the log',
    one: 'does not say which station made it', many: 'do not say which station made them',
    fix: 'Add station_callsign, or name the file like W5ABC@US-3051.adi.',
  },
  {
    start: 'Missing frequency/band', why: 'No band or frequency',
    one: 'has no band or frequency', many: 'have no band or frequency',
    fix: 'Add the band or frequency of the QSO.',
  },
  {
    start: 'Invalid frequency or band', why: 'Not on a contest band',
    one: 'is not on a contest band', many: 'are not on a contest band',
    fix: 'QSOs on 60, 30, 17 and 12 meters do not count. For any other band, check the band and the frequency, which must be in MHz.',
  },
  {
    start: 'Duplicate', why: 'Duplicate', harmless: true,
    one: 'is a duplicate', many: 'are duplicates',
    fix: 'Nothing to fix. A station counts once per band, mode and park.',
  },
];

const find = (reason) => REASONS.find(({ start }) => reason.startsWith(start));

export function explain(reason) {
  const known = find(reason);
  if (!known) return { why: reason, fix: '' };
  return { why: known.why + (reason.includes(': ') ? `: ${afterColon(reason)}` : ''), fix: known.fix };
}

/**
 * Sums up every reason in an entry, most frequent first, duplicates last.
 *
 * @param {string[][]} reasonLists  the reasons of each rejected QSO
 * @returns {{start: string, count: number, says: string, fix: string, harmless: boolean, about: [string, number][]}[]}
 *   `says` is a sentence without its full stop, such as "12 QSOs have no park number".
 *   `about` holds the parks or callsigns concerned with their number of QSOs.
 */
export function summarize(reasonLists) {
  const groups = new Map();
  for (const reasons of reasonLists) {
    for (const reason of reasons) {
      const known = find(reason);
      const start = known ? known.start : reason;
      if (!groups.has(start)) groups.set(start, { start, known, count: 0, about: new Map() });
      const group = groups.get(start);
      group.count++;
      if (known?.about) {
        const about = known.about(reason);
        group.about.set(about, (group.about.get(about) || 0) + 1);
      }
    }
  }
  return [...groups.values()].map(({ start, known, count, about }) => ({
    start,
    count,
    says: known
      ? `${count.toLocaleString('en-US')} ${count === 1 ? `QSO ${known.one}` : `QSOs ${known.many}`}`
      : `${start} (${count.toLocaleString('en-US')})`,
    fix: known ? known.fix : '',
    harmless: Boolean(known?.harmless),
    about: [...about].sort((a, b) => b[1] - a[1]),
  })).sort((a, b) => a.harmless - b.harmless || b.count - a.count);
}

// What to do about a file that could not be read at all (adifFileErrors in adif.js).
export const FILE_FIX = 'Export the log again from your logging program and choose ADIF (.adi) as the format. Cabrillo and text files cannot be read, even when renamed.';
