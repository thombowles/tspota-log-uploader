// Admin pages, behind HTTP Basic auth (any user name; password = ADMIN_PASSWORD secret).
//
//   GET  /admin              registrations for a year (?year=)
//   GET  /admin/export.csv   the same, with the columns of the original spreadsheet
//   POST /admin/remove       take a station off the list
//   POST /admin/import       add registrations from a CSV of the spreadsheet
//   GET  /admin/parks        the park list and its weekly updates
//   POST /admin/parks        update it now

import { csv, escapeHtml } from './html.js';
import { readRegistrationsCsv } from './import.js';
import { listParks, updateParks } from './parks.js';
import { currentRegistrations, insertStatement } from './registrations.js';
import { registrationYear } from './year.js';
import { tooMany, withinLimit, WRONG_PASSWORD_COST } from './limits.js';

const time = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/Chicago', dateStyle: 'medium', timeStyle: 'short' });

const SHEET_COLUMNS = [
  { name: 'Time Stamp', value: (r) => time(r.registered_at) },
  { name: 'Call', value: (r) => r.callsign },
  { name: 'Name', value: (r) => r.name },
  { name: 'Email', value: (r) => r.email },
  { name: 'Operating Class', value: (r) => r.operating_class },
  { name: 'Power Class', value: (r) => r.power_class },
  { name: 'Modes', value: (r) => r.modes },
  { name: 'Friday Activation Locations', value: (r) => r.friday },
  { name: 'Saturday Activation Locations', value: (r) => r.saturday },
  { name: 'Sunday Activation Locations', value: (r) => r.sunday },
  { name: 'Comments', value: (r) => r.comments },
];

export async function handleAdmin(request, env, url) {
  if (!env.ADMIN_PASSWORD) return new Response('Set the ADMIN_PASSWORD secret to use the admin page.', { status: 503 });
  // Counted before the answer is given, so once guesses have used up the limit
  // even the right password is refused for a minute.
  const authorized = await isAuthorized(request, env.ADMIN_PASSWORD);
  if (request.headers.has('authorization')
    && !(await withinLimit(env.ADMIN_LIMIT, request, 'admin', authorized ? 1 : WRONG_PASSWORD_COST))) return tooMany();
  if (!authorized) {
    return new Response('Password required.', {
      status: 401,
      headers: { 'www-authenticate': 'Basic realm="TSPOTA registration admin", charset="UTF-8"' },
    });
  }

  const path = url.pathname.replace(/\/+$/, '');
  if (request.method === 'GET') {
    if (path === '/admin') return registrationsPage(env, url);
    if (path === '/admin/export.csv') return exportCsv(env, url);
    if (path === '/admin/parks') return parksPage(env, url);
  }
  if (request.method === 'POST') {
    // Basic auth is sent by the browser automatically, so make sure the form
    // was posted from this site and not from a page somewhere else.
    if (request.headers.get('origin') !== url.origin) return new Response('Forbidden', { status: 403 });
    if (path === '/admin/parks') {
      const { message } = await updateParks(env);
      return redirect('/admin/parks', message);
    }
    const form = await request.formData();
    if (path === '/admin/remove') return remove(env, form);
    if (path === '/admin/import') return importCsv(env, form);
  }
  return new Response('Not found', { status: 404 });
}

async function isAuthorized(request, password) {
  const header = request.headers.get('authorization') || '';
  if (!header.startsWith('Basic ')) return false;
  let given;
  try {
    given = atob(header.slice(6));
  } catch {
    return false;
  }
  given = given.slice(given.indexOf(':') + 1);
  // Compare digests so the comparison takes the same time whatever was sent.
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([given, password].map((text) => crypto.subtle.digest('SHA-256', encoder.encode(text))));
  const left = new Uint8Array(a);
  const right = new Uint8Array(b);
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i];
  return difference === 0;
}

function redirect(path, message) {
  const join = path.includes('?') ? '&' : '?';
  return new Response(null, { status: 303, headers: { location: `${path}${join}saved=${encodeURIComponent(message)}` } });
}

// `body` is HTML; everything put into it must already be escaped.
function page(title, path, url, body) {
  const saved = url.searchParams.get('saved');
  const tab = (href, label) => `<a href="${href}"${href === path ? ' aria-current="page"' : ''}>${label}</a>`;
  return new Response(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)} – TSPOTA registration admin</title>
<link rel="stylesheet" href="/admin-style.css">
</head>
<body>
<nav aria-label="Admin">${tab('/admin', 'Registrations')}${tab('/admin/parks', 'Parks')}</nav>
<main>
<h1>${escapeHtml(title)}</h1>
${saved ? `<p class="notice" role="status">${escapeHtml(saved)}</p>` : ''}
${body}
</main>
</body>
</html>`, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'",
    },
  });
}

async function pickYear(env, url) {
  const current = await registrationYear(env);
  const asked = Number(url.searchParams.get('year'));
  return { current, year: Number.isInteger(asked) && asked > 0 ? asked : current };
}

async function registrationsPage(env, url) {
  const { current, year } = await pickYear(env, url);
  const [rows, stored] = await Promise.all([
    currentRegistrations(env, year),
    env.DB.prepare('SELECT DISTINCT contest_year AS year FROM registrations').all(),
  ]);
  const years = [...new Set([current, year, ...stored.results.map((row) => row.year)])].sort((a, b) => b - a);
  const picker = years.map((y) => (y === year ? `<strong>${y}</strong>` : `<a href="/admin?year=${y}">${y}</a>`)).join(' ');

  return page(`Registrations, ${year}`, '/admin', url, `
<p>Contest: ${picker}</p>
<p class="note">New registrations go to ${current}, which is what the Scheduled Activations page of the website shows. Times are Texas time.</p>
<p>${rows.length} stations. <a href="/admin/export.csv?year=${year}">Download CSV</a></p>
<div class="scroll" tabindex="0" role="region" aria-label="Registrations"><table>
<thead><tr>${SHEET_COLUMNS.map((c) => `<th>${c.name}</th>`).join('')}<th>Remove</th></tr></thead>
<tbody>
${rows.map((r) => `<tr>${SHEET_COLUMNS.map((c) => `<td>${escapeHtml(c.value(r))}</td>`).join('')}<td><form method="post" action="/admin/remove">
<input type="hidden" name="year" value="${year}"><input type="hidden" name="callsign" value="${escapeHtml(r.callsign)}">
<details><summary aria-label="Remove ${escapeHtml(r.callsign)}">Remove</summary><p>This can't be undone.</p>
<button type="submit">Yes, remove ${escapeHtml(r.callsign)}</button></details></form></td></tr>`).join('\n')}
</tbody>
</table></div>
<h2>Import from the spreadsheet</h2>
<form method="post" action="/admin/import" enctype="multipart/form-data">
  <p class="note">A CSV of the Registrations tab (its rows go to ${current}) or of the Registration Archive tab
    (its rows go to their own Contest Year). Rows already imported are skipped.</p>
  <p><input type="file" name="file" accept=".csv,text/csv" required aria-label="CSV file"> <button type="submit">Import</button></p>
</form>`);
}

async function exportCsv(env, url) {
  const { year } = await pickYear(env, url);
  return csv(`tspota-registrations-${year}.csv`, SHEET_COLUMNS, await currentRegistrations(env, year));
}

async function remove(env, form) {
  const year = Number(form.get('year'));
  const callsign = String(form.get('callsign') || '');
  // Every version of it, or the one before would come back.
  await env.DB.prepare('DELETE FROM registrations WHERE contest_year = ? AND callsign = ?').bind(year, callsign).run();
  return redirect(`/admin?year=${year}`, `${callsign} removed.`);
}

async function importCsv(env, form) {
  const file = form.get('file');
  if (!file || typeof file === 'string') return redirect('/admin', 'Nothing imported: choose a CSV file.');
  let parsed;
  try {
    parsed = readRegistrationsCsv(await file.text(), await registrationYear(env));
  } catch (error) {
    return redirect('/admin', `Nothing imported. ${error.message}`);
  }
  if (parsed.rows.length === 0) return redirect('/admin', 'Nothing imported: no registrations in that file.');
  const results = await env.DB.batch(parsed.rows.map((row) => insertStatement(env, row)));
  const added = results.filter((result) => result.meta.changes > 0).length;
  const parts = [`Imported ${added} registrations.`];
  if (added < parsed.rows.length) parts.push(`${parsed.rows.length - added} were already here.`);
  if (parsed.skipped.length > 0) parts.push(`Skipped, time not understood: ${parsed.skipped.join(', ')}.`);
  return redirect('/admin', parts.join(' '));
}

async function parksPage(env, url) {
  const [parks, updates] = await Promise.all([
    listParks(env),
    env.DB.prepare('SELECT at, message FROM park_updates ORDER BY id DESC LIMIT 20').all(),
  ]);
  return page(`Parks (${parks.length})`, '/admin/parks', url, `
<p class="note">Updated from POTA every Sunday morning. Parks added or removed there are also added to or removed from the
  log uploader's list. Parks added by hand in the uploader stay.</p>
<form method="post" action="/admin/parks"><p><button type="submit">Update now</button></p></form>
<h2>Recent updates</h2>
<ul>
${updates.results.map((u) => `<li>${escapeHtml(time(u.at))}: ${escapeHtml(u.message)}</li>`).join('\n') || '<li>None yet.</li>'}
</ul>
<h2>Parks</h2>
<ul>
${parks.map((p) => `<li>${escapeHtml(p.reference)} ${escapeHtml(p.name)}</li>`).join('\n') || '<li>None yet. Use “Update now”.</li>'}
</ul>`);
}
