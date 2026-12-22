// Reports. Each is a table that can also be downloaded as CSV, and counts only
// the latest submission from each station.

import { CURRENT, countReasons, storedReasons } from '../submissions.js';
import {
  csv, escapeHtml, number, page, pickYear, table,
} from './html.js';

const lines = (text) => (text ? text.split('\n') : []);

// The same as in certificates/src/certificate.js.
const PARKS_FOR_CERTIFICATE = 5;

const CLASSES = [
  ['SO', 'Single Operator (Hunters)'], ['SOTXP', 'SOTXP'], ['MMTXP', 'MMTXP'], ['MSTXP', 'MSTXP'], ['', 'Class not recorded'],
];

const CALLSIGN = {
  name: 'Callsign', value: (s) => s.callsign, html: (s) => `<a href="/admin/submission/${escapeHtml(s.id)}">${escapeHtml(s.callsign)}</a>`,
};

function clubTotals(entries) {
  const clubs = new Map();
  for (const s of entries) {
    const name = s.club_callsign.toUpperCase();
    if (!name) continue;
    const club = clubs.get(name) || { club: name, score: 0, members: [] };
    club.score += s.total_score;
    club.members.push(s.callsign);
    clubs.set(name, club);
  }
  return [...clubs.values()].sort((a, b) => b.score - a.score);
}

// A report whose rows have a `group` is shown as one table for each group.
function reportTables(report, rows) {
  if (rows.length === 0 || rows[0].group === undefined) return table(report.columns, rows);
  return [...Map.groupBy(rows, (row) => row.group)]
    .map(([group, groupRows]) => `<h2>${escapeHtml(group)} (${groupRows.length})</h2>\n${table(report.columns, groupRows, '', group)}`).join('\n');
}

const REPORTS = {
  'top-scores': {
    title: 'Top scores',
    about: 'By operator class, then the QRP operators of every class. Equal scores share a place, as on the certificates.',
    select: 'id, callsign, email, operator_class, power_class, total_score, total_valid_qsos, club_callsign',
    build(entries) {
      const byScore = [...entries].sort((a, b) => b.total_score - a.total_score);
      const ranked = (group, rows) => {
        let place = 0;
        let last = null;
        return rows.map((s) => {
          if (s.total_score !== last) place++;
          last = s.total_score;
          return { ...s, group, place };
        });
      };
      return [
        ...CLASSES.flatMap(([id, name]) => ranked(name, byScore.filter((s) => s.operator_class === id))),
        ...ranked('Top QRP operators', byScore.filter((s) => s.power_class === 'QRP')),
      ];
    },
    columns: [
      { name: 'Place', cls: 'number', value: (s) => s.place },
      CALLSIGN,
      { name: 'Email', value: (s) => s.email },
      { name: 'Total score', cls: 'number', value: (s) => s.total_score },
      { name: 'Class', value: (s) => s.operator_class },
      { name: 'Power', value: (s) => s.power_class },
      { name: 'Valid QSOs', cls: 'number', value: (s) => s.total_valid_qsos },
      { name: 'Club', value: (s) => s.club_callsign },
    ],
  },
  certificates: {
    title: 'Certificates',
    about: 'Who has earned each certificate so far. These are the same rules as the website\'s certificate download; places are under Top scores.',
    select: 'id, callsign, email, club_callsign, total_score, k5lrk_bonus, multi_park_bonus, parks_activated, parks_worked',
    build(entries) {
      const clubs = clubTotals(entries);
      const best = Math.max(0, ...clubs.map((club) => club.score));
      const winners = new Set(clubs.filter((club) => best > 0 && club.score === best).map((club) => club.club));
      const award = (group, earned, detail) => entries.filter(earned).map((s) => ({ ...s, group, detail: detail(s) }));
      const parks = (column) => [(s) => lines(s[column]).length >= PARKS_FOR_CERTIFICATE, (s) => `${lines(s[column]).length} parks`];
      return [
        ...award('Club Aggregate Award', (s) => winners.has(s.club_callsign.toUpperCase()), (s) => `${s.club_callsign.toUpperCase()}: ${best} points together`),
        ...award('K5LRK Special Event Certificate', (s) => s.k5lrk_bonus, () => 'Worked K5LRK'),
        ...award('Activate 5 Parks Certificate', ...parks('parks_activated')),
        ...award('Work 5 Parks Certificate', ...parks('parks_worked')),
        ...award('Multiple Parks Bonus', (s) => s.multi_park_bonus, () => 'Activated more than three parks, or worked one station in three'),
      ];
    },
    columns: [CALLSIGN, { name: 'Email', value: (s) => s.email }, { name: 'Earned by', value: (s) => s.detail }],
  },
  clubs: {
    title: 'Club totals',
    about: 'The scores of every entry that named a club, added together.',
    select: 'callsign, club_callsign, total_score',
    build: clubTotals,
    columns: [
      { name: 'Club', value: (c) => c.club },
      { name: 'Total score', cls: 'number', value: (c) => c.score },
      { name: 'Entries', cls: 'number', value: (c) => c.members.length },
      { name: 'Stations', value: (c) => c.members.join(', ') },
    ],
  },
  parks: {
    title: 'Parks activated',
    about: 'Every park on the list: who activated it, and how many entries worked it.',
    summary: (parks) => `${parks.filter((p) => p.activators.length > 0).length} unique parks activated`,
    select: 'callsign, parks_activated, parks_worked',
    build(entries, parkList) {
      const parks = new Map(parkList.map((park) => [park, { park, activators: [], hunters: 0 }]));
      const get = (park) => {
        if (!parks.has(park)) parks.set(park, { park, activators: [], hunters: 0 });
        return parks.get(park);
      };
      for (const s of entries) {
        for (const park of lines(s.parks_activated)) get(park).activators.push(s.callsign);
        for (const park of lines(s.parks_worked)) get(park).hunters++;
      }
      return [...parks.values()].sort((a, b) => b.activators.length - a.activators.length || b.hunters - a.hunters || a.park.localeCompare(b.park));
    },
    columns: [
      { name: 'Park', value: (p) => p.park },
      { name: 'Activations', cls: 'number', value: (p) => p.activators.length },
      { name: 'Entries that worked it', cls: 'number', value: (p) => p.hunters },
      { name: 'Activated by', value: (p) => p.activators.join(', ') },
    ],
  },
  rejections: {
    title: 'Rejected QSOs',
    about: 'Why QSOs were rejected, across all entries. The same park rejected for several stations can mean it is missing from the park list.',
    select: 'callsign, invalid_qsos',
    build(entries) {
      const reasons = new Map();
      for (const s of entries) {
        for (const reason of storedReasons(s.invalid_qsos).flat()) {
          const entry = reasons.get(reason) || { reason, qsos: 0, stations: new Set() };
          entry.qsos++;
          entry.stations.add(s.callsign);
          reasons.set(reason, entry);
        }
      }
      return [...reasons.values()].sort((a, b) => b.qsos - a.qsos);
    },
    columns: [
      { name: 'Reason', value: (r) => r.reason },
      { name: 'QSOs', cls: 'number', value: (r) => r.qsos },
      { name: 'Entries', cls: 'number', value: (r) => r.stations.size },
      { name: 'Stations', value: (r) => [...r.stations].join(', ') },
    ],
  },
  problems: {
    title: 'Entries with problems',
    about: 'Entries with rejected QSOs or files that could not be read, the most affected first. Open one for every detail.',
    select: 'id, callsign, email, total_valid_qsos, invalid_qso_count, invalid_qsos, file_errors',
    build: (entries) => entries.filter((s) => s.invalid_qso_count > 0 || s.file_errors || s.total_valid_qsos === 0)
      .sort((a, b) => (a.total_valid_qsos > 0) - (b.total_valid_qsos > 0) || b.invalid_qso_count - a.invalid_qso_count),
    columns: [
      CALLSIGN,
      { name: 'Email', value: (s) => s.email },
      { name: 'Valid QSOs', cls: 'number', value: (s) => s.total_valid_qsos },
      { name: 'Rejected QSOs', cls: 'number', value: (s) => s.invalid_qso_count },
      { name: 'Main reasons', value: (s) => countReasons(storedReasons(s.invalid_qsos)).slice(0, 3).map(([reason, n]) => `${reason} (${n})`).join('; ') },
      { name: 'File errors', value: (s) => s.file_errors },
    ],
  },
  years: {
    title: 'Year by year',
    about: 'Entries, unique parks activated and QSOs in each contest. Classes and QSOs were not recorded before 2025.',
    allYears: true,
    select: 'contest_year, operator_class, total_valid_qsos, parks_activated',
    build(entries) {
      const years = new Map();
      for (const s of entries) {
        const year = years.get(s.contest_year) || { year: s.contest_year, entries: 0, activators: 0, hunters: 0, qsos: 0, parks: new Set() };
        year.entries++;
        if (s.operator_class === 'SO') year.hunters++;
        else if (s.operator_class) year.activators++;
        year.qsos += s.total_valid_qsos;
        for (const park of lines(s.parks_activated)) year.parks.add(park);
        years.set(s.contest_year, year);
      }
      return [...years.values()].sort((a, b) => b.year - a.year);
    },
    columns: [
      { name: 'Year', value: (y) => y.year },
      { name: 'Entries', cls: 'number', value: (y) => y.entries },
      { name: 'Activators', cls: 'number', value: (y) => (y.activators + y.hunters ? y.activators : '') },
      { name: 'Hunters', cls: 'number', value: (y) => (y.activators + y.hunters ? y.hunters : '') },
      { name: 'Unique parks activated', cls: 'number', value: (y) => y.parks.size },
      { name: 'Valid QSOs', cls: 'number', value: (y) => y.qsos || '' },
      { name: 'Parks', value: (y) => [...y.parks].sort().join(', ') },
    ],
  },
};

const SCORE_CHECK_ABOUT = 'Finds entries that would score differently under the current park list, dates and rules.';

export async function reportsPage(env, url, path) {
  if (path === '') return summaryPage(env, url);
  if (path === 'score-check') return scoreCheckPage(env, url);
  const asCsv = path.endsWith('.csv');
  const name = asCsv ? path.slice(0, -4) : path;
  if (!Object.hasOwn(REPORTS, name)) return new Response('Not found', { status: 404 });
  const report = REPORTS[name];

  const { year, picker } = await pickYear(env, url);
  const select = `SELECT ${report.select} FROM submissions s WHERE ${CURRENT}`;
  const [entries, parks] = await env.DB.batch([
    report.allYears ? env.DB.prepare(select) : env.DB.prepare(`${select} AND s.contest_year = ? ORDER BY s.callsign`).bind(year),
    env.DB.prepare('SELECT reference FROM parks ORDER BY reference'),
  ]);
  const rows = report.build(entries.results, parks.results.map((row) => row.reference));
  if (asCsv) {
    const group = rows[0]?.group === undefined ? [] : [{ name: 'List', value: (row) => row.group }];
    return csv(`tspota-${report.allYears ? '' : `${year}-`}${name}.csv`, [...group, ...report.columns], rows);
  }
  return page(env, report.allYears ? report.title : `${report.title}, ${year}`, 'reports', url, `
<p class="actions"><a href="/admin/reports?year=${year}">← All reports</a> <a class="button secondary" href="/admin/reports/${name}.csv?year=${year}">Download CSV</a></p>
${report.allYears ? '' : picker}
<p class="note">${escapeHtml(report.about)}</p>
${report.summary ? `<p><strong>${escapeHtml(report.summary(rows))}</strong></p>` : ''}
${reportTables(report, rows)}`);
}

async function summaryPage(env, url) {
  const { year, picker } = await pickYear(env, url);
  const { results: [t] } = await env.DB.prepare(
    `SELECT COUNT(*) AS entries, COALESCE(SUM(operator_class NOT IN ('', 'SO')), 0) AS activators,
            COALESCE(SUM(operator_class = 'SO'), 0) AS hunters,
            COALESCE(SUM(total_valid_qsos), 0) AS valid, COALESCE(SUM(invalid_qso_count), 0) AS invalid,
            COALESCE(SUM(cw_qsos), 0) AS cw, COALESCE(SUM(phone_qsos), 0) AS phone, COALESCE(SUM(digital_qsos), 0) AS digital
     FROM submissions s WHERE s.contest_year = ? AND ${CURRENT}`,
  ).bind(year).all();
  const link = (name, title, about) => `<a class="tile" href="/admin/reports/${name}?year=${year}"><b>${escapeHtml(title)}</b> ${escapeHtml(about)}</a>`;
  const split = (parts) => (parts.some(([n]) => n > 0) ? `<br>${parts.map(([n, name]) => `${number(n)} ${name}`).join(', ')}` : '');
  return page(env, `Reports, ${year}`, 'reports', url, `
${picker}
<div class="tiles">
<div class="tile"><strong>${number(t.entries)}</strong> ${t.entries === 1 ? 'entry' : 'entries'}${split([[t.activators, 'activators'], [t.hunters, 'hunters']])}</div>
<div class="tile"><strong>${number(t.valid)}</strong> valid QSOs${split([[t.cw, 'CW'], [t.phone, 'phone'], [t.digital, 'digital']])}</div>
<div class="tile"><strong>${number(t.invalid)}</strong> rejected QSOs</div>
</div>
<h2>Reports</h2>
<div class="tiles reports">
${Object.entries(REPORTS).map(([name, report]) => link(name, report.title, report.about)).join('\n')}
${link('score-check', 'Score check', SCORE_CHECK_ABOUT)}
</div>`);
}

// Scoring every entry in one request would run past the free plan's CPU limit,
// so public/admin-score-check.js asks for them one at a time.
async function scoreCheckPage(env, url) {
  const { year, picker } = await pickYear(env, url);
  const { results } = await env.DB.prepare(
    `SELECT s.id, s.callsign, s.total_score FROM submissions s WHERE s.contest_year = ? AND s.imported = 0 AND ${CURRENT} ORDER BY s.callsign`,
  ).bind(year).all();
  return page(env, `Score check, ${year}`, 'reports', url, `
<p><a href="/admin/reports?year=${year}">← All reports</a></p>
${picker}
<p class="note">${SCORE_CHECK_ABOUT} Nothing is changed until you open an entry and save its new score.
  Entries imported from the spreadsheet are not listed, because their logs are not stored here.</p>
<p><button type="button" id="check">Check ${results.length} entries</button> <span id="progress" role="status"></span></p>
${table([
    { name: 'Callsign', html: (s) => `<a href="/admin/submission/${escapeHtml(s.id)}">${escapeHtml(s.callsign)}</a>` },
    { name: 'Recorded score', cls: 'number', value: (s) => s.total_score },
    { name: 'Current rules', html: (s) => `<span data-check="${escapeHtml(s.id)}">Not checked</span>` },
  ], results)}
<script src="/admin-score-check.js"></script>`);
}
