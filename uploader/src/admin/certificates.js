// Which years' certificates the website offers, and importing older results.

import { openYears } from '../../../certificates/src/results.js';
import { page, redirect, table } from './html.js';
import { readArchiveCsv } from './results-csv.js';

const back = (message) => redirect('/admin/certificates', message);

export async function certificatesPage(env, url) {
  const [open, stored] = await Promise.all([
    openYears(env),
    env.DB.prepare(
      `SELECT contest_year AS year, 'imported' AS source, COUNT(*) AS stations FROM past_results GROUP BY contest_year
       UNION ALL
       SELECT contest_year, 'log uploader', COUNT(DISTINCT callsign) FROM submissions
       WHERE contest_year NOT IN (SELECT contest_year FROM past_results)
         AND contest_year NOT IN (SELECT contest_year FROM submissions WHERE imported = 1) GROUP BY contest_year
       ORDER BY year DESC`,
    ).all(),
  ]);
  return page(env, 'Certificates', 'certificates', url, `
<p class="note">Certificates open together with a year’s results, under <a href="/admin/results">Publish results</a>.
  Only the years imported from the spreadsheet are opened and closed here.</p>
${table([
    { name: 'Year', value: (y) => y.year },
    { name: 'Stations', cls: 'number', value: (y) => y.stations },
    { name: 'Results from', value: (y) => y.source },
    { name: 'Certificates open', value: (y) => (open.includes(y.year) ? 'Yes' : 'No') },
    {
      name: 'Change',
      html: ({ year, source }) => (source !== 'imported' ? `<a href="/admin/results?year=${year}">Publish results</a>` : `<form method="post" action="/admin/certificates/year"><input type="hidden" name="year" value="${year}">
<button type="submit" class="secondary" name="open" value="${open.includes(year) ? 0 : 1}">${open.includes(year) ? 'Close' : 'Open'} ${year}</button></form>`),
    },
  ], stored.results, 'No results yet.')}
<h2>Import past results</h2>
<form method="post" action="/admin/certificates/import" enctype="multipart/form-data">
  <p class="note">A CSV of the Archive tab of the “TSPOTA Log Submissions” spreadsheet. Each year in it, from 2025 on,
    replaces what was imported for that year before, and is opened. Email addresses in it are not kept.</p>
  <p><input type="file" name="file" accept=".csv,text/csv" required aria-label="CSV file"> <button type="submit">Import</button></p>
</form>`);
}

export async function setCertificateYear(env, form) {
  const year = Number(form.get('year'));
  if (!Number.isInteger(year)) return back('Not saved: that is not a year.');
  const open = form.get('open') === '1';
  if (!(await env.DB.prepare('SELECT 1 FROM past_results WHERE contest_year = ?').bind(year).first())) {
    return back(`Nothing changed: certificates for ${year} open and close under Publish results.`);
  }
  await env.DB.prepare(open ? 'INSERT OR IGNORE INTO certificate_years (contest_year) VALUES (?)' : 'DELETE FROM certificate_years WHERE contest_year = ?')
    .bind(year).run();
  return back(`Certificates for ${year} are now ${open ? 'open' : 'closed'}.`);
}

export async function importResults(env, form) {
  const file = form.get('file');
  if (!file || typeof file === 'string') return back('Nothing imported: choose a CSV file.');
  let rows;
  try {
    rows = readArchiveCsv(await file.text());
  } catch (error) {
    return back(`Nothing imported. ${error.message}`);
  }
  if (rows.length === 0) return back('Nothing imported: no results from 2025 or later in that file.');
  const years = [...new Set(rows.map((row) => row.contest_year))];
  const columns = Object.keys(rows[0]);
  await env.DB.batch([
    ...years.map((year) => env.DB.prepare('DELETE FROM past_results WHERE contest_year = ?').bind(year)),
    ...rows.map((row) => env.DB.prepare(
      `INSERT INTO past_results (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
    ).bind(...Object.values(row))),
    ...years.map((year) => env.DB.prepare('INSERT OR IGNORE INTO certificate_years (contest_year) VALUES (?)').bind(year)),
  ]);
  return back(`Imported ${years.sort().map((year) => `${year}: ${rows.filter((row) => row.contest_year === year).length} stations`).join(', ')}.`);
}
