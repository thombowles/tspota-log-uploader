// Reports. Each is a table that can also be downloaded as CSV, and counts only
// the latest submission from each station.

import { CURRENT } from '../submissions.js';
import { csv, escapeHtml, page, pickYear, table } from './html.js';

const lines = (text) => (text ? text.split('\n') : []);

const REPORTS = {
  standings: {
    title: 'Standings by class',
    about: 'Rank within each operator class. Equal scores share a rank.',
    select: 'callsign, operator_class, power_class, total_score, total_valid_qsos, parks_activated_multiplier, parks_worked_multiplier, club_callsign',
    build(entries) {
      const sorted = [...entries].sort((a, b) => a.operator_class.localeCompare(b.operator_class) || b.total_score - a.total_score);
      let place = 0;
      return sorted.map((s, i) => {
        const previous = sorted[i - 1];
        place = previous?.operator_class === s.operator_class ? place + 1 : 1;
        const tied = place > 1 && previous.total_score === s.total_score;
        s.rank = tied ? previous.rank : place;
        return s;
      });
    },
    columns: [
      { name: 'Class', value: (s) => s.operator_class },
      { name: 'Rank', number: true, value: (s) => s.rank },
      { name: 'Callsign', value: (s) => s.callsign },
      { name: 'Score', number: true, value: (s) => s.total_score },
      { name: 'Power', value: (s) => s.power_class },
      { name: 'Valid QSOs', number: true, value: (s) => s.total_valid_qsos },
      { name: 'Parks activated', number: true, value: (s) => s.parks_activated_multiplier },
      { name: 'Parks worked', number: true, value: (s) => s.parks_worked_multiplier },
      { name: 'Club', value: (s) => s.club_callsign },
    ],
  },
  clubs: {
    title: 'Club totals',
    about: 'The scores of every entry that named a club, added together.',
    select: 'callsign, club_callsign, total_score',
    build(entries) {
      const clubs = new Map();
      for (const s of entries) {
        if (!s.club_callsign) continue;
        const club = clubs.get(s.club_callsign) || { club: s.club_callsign, score: 0, members: [] };
        club.score += s.total_score;
        club.members.push(s.callsign);
        clubs.set(s.club_callsign, club);
      }
      return [...clubs.values()].sort((a, b) => b.score - a.score);
    },
    columns: [
      { name: 'Club', value: (c) => c.club },
      { name: 'Total score', number: true, value: (c) => c.score },
      { name: 'Entries', number: true, value: (c) => c.members.length },
      { name: 'Stations', value: (c) => c.members.join(', ') },
    ],
  },
  parks: {
    title: 'Parks',
    about: 'Every park on the list: who activated it, and how many entries worked it.',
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
      { name: 'Activations', number: true, value: (p) => p.activators.length },
      { name: 'Entries that worked it', number: true, value: (p) => p.hunters },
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
        if (!s.invalid_qsos) continue;
        // Each QSO is three lines (see invalidQsosText); the last is its reasons.
        for (const block of s.invalid_qsos.split('\n\n')) {
          const parts = block.split('\n');
          if (parts.length < 3) continue; // "(n more not listed)"
          for (const reason of parts[parts.length - 1].split('; ')) {
            const entry = reasons.get(reason) || { reason, qsos: 0, stations: new Set() };
            entry.qsos++;
            entry.stations.add(s.callsign);
            reasons.set(reason, entry);
          }
        }
      }
      return [...reasons.values()].sort((a, b) => b.qsos - a.qsos);
    },
    columns: [
      { name: 'Reason', value: (r) => r.reason },
      { name: 'QSOs', number: true, value: (r) => r.qsos },
      { name: 'Entries', number: true, value: (r) => r.stations.size },
      { name: 'Stations', value: (r) => [...r.stations].join(', ') },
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
  const [entries, parks] = await env.DB.batch([
    env.DB.prepare(`SELECT ${report.select} FROM submissions s WHERE s.contest_year = ? AND ${CURRENT} ORDER BY s.callsign`).bind(year),
    env.DB.prepare('SELECT reference FROM parks ORDER BY reference'),
  ]);
  const rows = report.build(entries.results, parks.results.map((row) => row.reference));
  if (asCsv) return csv(`tspota-${year}-${name}.csv`, report.columns, rows);
  return page(`${report.title}, ${year}`, 'reports', url, `
<p><a href="/admin/reports?year=${year}">← All reports</a> · <a href="/admin/reports/${name}.csv?year=${year}">Download CSV</a></p>
${picker}
<p class="note">${escapeHtml(report.about)}</p>
${table(report.columns, rows)}`);
}

async function summaryPage(env, url) {
  const { year, picker } = await pickYear(env, url);
  const { results: [t] } = await env.DB.prepare(
    `SELECT COUNT(*) AS entries, COALESCE(SUM(operator_class != 'SO'), 0) AS activators,
            COALESCE(SUM(total_valid_qsos), 0) AS valid, COALESCE(SUM(invalid_qso_count), 0) AS invalid,
            COALESCE(SUM(cw_qsos), 0) AS cw, COALESCE(SUM(phone_qsos), 0) AS phone, COALESCE(SUM(digital_qsos), 0) AS digital
     FROM submissions s WHERE s.contest_year = ? AND ${CURRENT}`,
  ).bind(year).all();
  const link = (name, title, about) => `<li><a href="/admin/reports/${name}?year=${year}">${escapeHtml(title)}</a><br><span class="note">${escapeHtml(about)}</span></li>`;
  return page(`Reports, ${year}`, 'reports', url, `
${picker}
<table class="details">
  <tr><th>Entries</th><td>${t.entries} (${t.activators} activators, ${t.entries - t.activators} hunters)</td></tr>
  <tr><th>Valid QSOs</th><td>${t.valid} (CW ${t.cw}, phone ${t.phone}, digital ${t.digital})</td></tr>
  <tr><th>Rejected QSOs</th><td>${t.invalid}</td></tr>
</table>
<ul class="reports">
${Object.entries(REPORTS).map(([name, report]) => link(name, report.title, report.about)).join('\n')}
${link('score-check', 'Score check', SCORE_CHECK_ABOUT)}
</ul>`);
}

// Scoring every entry in one request would run past the free plan's CPU limit,
// so public/admin-score-check.js asks for them one at a time.
async function scoreCheckPage(env, url) {
  const { year, picker } = await pickYear(env, url);
  const { results } = await env.DB.prepare(
    `SELECT s.id, s.callsign, s.total_score FROM submissions s WHERE s.contest_year = ? AND ${CURRENT} ORDER BY s.callsign`,
  ).bind(year).all();
  return page(`Score check, ${year}`, 'reports', url, `
<p><a href="/admin/reports?year=${year}">← All reports</a></p>
${picker}
<p class="note">${SCORE_CHECK_ABOUT} Nothing is changed until you open an entry and save its new score.</p>
<p><button type="button" id="check">Check ${results.length} entries</button> <span id="progress" role="status"></span></p>
${table([
    { name: 'Callsign', html: (s) => `<a href="/admin/submission/${escapeHtml(s.id)}">${escapeHtml(s.callsign)}</a>` },
    { name: 'Recorded score', number: true, value: (s) => s.total_score },
    { name: 'Current rules', html: (s) => `<span data-check="${escapeHtml(s.id)}">Not checked</span>` },
  ], results)}
<script src="/admin-score-check.js"></script>`);
}
