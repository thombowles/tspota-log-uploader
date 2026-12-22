// Stations registered for a contest, from the website's Register page.

import { insertStatement, currentRegistrations } from '../../../registration/src/registrations.js';
import { registrationYear } from '../../../registration/src/year.js';
import {
  count, csv, escapeHtml, page, redirect, table, texasTime, yearPicker,
} from './html.js';
import { readRegistrationsCsv } from './registrations-csv.js';

// The columns of the original spreadsheet.
const SHEET_COLUMNS = [
  { name: 'Time Stamp', cls: 'nowrap', value: (r) => texasTime(r.registered_at) },
  { name: 'Call', value: (r) => r.callsign },
  { name: 'Name', value: (r) => r.name },
  { name: 'Email', value: (r) => r.email },
  { name: 'Operating Class', value: (r) => r.operating_class },
  { name: 'Power Class', value: (r) => r.power_class },
  { name: 'Modes', value: (r) => r.modes },
  { name: 'Friday Activation Locations', cls: 'wide', value: (r) => r.friday },
  { name: 'Saturday Activation Locations', cls: 'wide', value: (r) => r.saturday },
  { name: 'Sunday Activation Locations', cls: 'wide', value: (r) => r.sunday },
  { name: 'Comments', cls: 'wide', value: (r) => r.comments },
];

async function pickRegistrationYear(env, url) {
  const current = await registrationYear(env);
  const asked = Number(url.searchParams.get('year'));
  return { current, year: Number.isInteger(asked) && asked > 0 ? asked : current };
}

export async function registrationsPage(env, url) {
  const { current, year } = await pickRegistrationYear(env, url);
  const [rows, stored] = await Promise.all([
    currentRegistrations(env, year),
    env.DB.prepare('SELECT DISTINCT contest_year AS year FROM registrations').all(),
  ]);
  const years = [...new Set([current, year, ...stored.results.map((row) => row.year)])];

  return page(env, `Registrations, ${year}`, 'registrations', url, `
${yearPicker(url, years, year)}
<p class="note">New registrations go to ${current}, which is what the Scheduled Activations page of the website shows. Times are Texas time.</p>
<p class="actions"><strong>${count(rows.length, 'station')}</strong> <a class="button secondary" href="/admin/registrations/export.csv?year=${year}">Download CSV</a></p>
${table([
    ...SHEET_COLUMNS,
    {
      name: 'Remove', cls: 'nowrap',
      html: (r) => `<form method="post" action="/admin/registrations/remove">
<input type="hidden" name="year" value="${year}"><input type="hidden" name="callsign" value="${escapeHtml(r.callsign)}">
<details><summary aria-label="Remove ${escapeHtml(r.callsign)}">Remove</summary><p>This can’t be undone.</p>
<button type="submit">Yes, remove ${escapeHtml(r.callsign)}</button></details></form>`,
    },
  ], rows, 'No registrations yet.')}
<h2>Import from the spreadsheet</h2>
<form method="post" action="/admin/registrations/import" enctype="multipart/form-data">
  <p class="note">A CSV of the Registrations tab (its rows go to ${current}) or of the Registration Archive tab
    (its rows go to their own Contest Year). Rows already imported are skipped.</p>
  <p><input type="file" name="file" accept=".csv,text/csv" required aria-label="CSV file"> <button type="submit">Import</button></p>
</form>`);
}

export async function exportRegistrations(env, url) {
  const { year } = await pickRegistrationYear(env, url);
  return csv(`tspota-registrations-${year}.csv`, SHEET_COLUMNS, await currentRegistrations(env, year));
}

export async function removeRegistration(env, form) {
  const year = Number(form.get('year'));
  const callsign = String(form.get('callsign') || '');
  // Every version of it, or the one before would come back.
  await env.DB.prepare('DELETE FROM registrations WHERE contest_year = ? AND callsign = ?').bind(year, callsign).run();
  return redirect(`/admin/registrations?year=${year}`, `${callsign} removed.`);
}

export async function importRegistrations(env, form) {
  const file = form.get('file');
  if (!file || typeof file === 'string') return redirect('/admin/registrations', 'Nothing imported: choose a CSV file.');
  let parsed;
  try {
    parsed = readRegistrationsCsv(await file.text(), await registrationYear(env));
  } catch (error) {
    return redirect('/admin/registrations', `Nothing imported. ${error.message}`);
  }
  if (parsed.rows.length === 0) return redirect('/admin/registrations', 'Nothing imported: no registrations in that file.');
  const results = await env.DB.batch(parsed.rows.map((row) => insertStatement(env, row)));
  const added = results.filter((result) => result.meta.changes > 0).length;
  const parts = [`Imported ${added} registrations.`];
  if (added < parsed.rows.length) parts.push(`${parsed.rows.length - added} were already here.`);
  if (parsed.skipped.length > 0) parts.push(`Skipped, time not understood: ${parsed.skipped.join(', ')}.`);
  return redirect('/admin/registrations', parts.join(' '));
}
