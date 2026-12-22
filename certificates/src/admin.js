// Admin page, behind HTTP Basic auth (any user name; password = ADMIN_PASSWORD secret).
//
//   GET  /admin          which years have certificates
//   POST /admin/year     open or close a year
//   POST /admin/import   past results, from a CSV of the spreadsheet's Archive tab

import { readArchiveCsv } from './import.js';
import { openYears } from './results.js';
import { tooMany, withinLimit, WRONG_PASSWORD_COST } from './limits.js';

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
      headers: { 'www-authenticate': 'Basic realm="TSPOTA certificates admin", charset="UTF-8"' },
    });
  }
  const path = url.pathname.replace(/\/+$/, '');
  if (request.method === 'GET' && path === '/admin') return adminPage(env, url);
  if (request.method === 'POST') {
    // Basic auth is sent by the browser automatically, so make sure the form
    // was posted from this site and not from a page somewhere else.
    if (request.headers.get('origin') !== url.origin) return new Response('Forbidden', { status: 403 });
    const form = await request.formData();
    if (path === '/admin/year') return setYear(env, form);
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

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function back(message) {
  return new Response(null, { status: 303, headers: { location: `/admin?saved=${encodeURIComponent(message)}` } });
}

async function adminPage(env, url) {
  const [open, stored] = await Promise.all([
    openYears(env),
    env.DB.prepare(
      `SELECT contest_year AS year, 'imported' AS source, COUNT(*) AS stations FROM past_results GROUP BY contest_year
       UNION ALL
       SELECT contest_year, 'log uploader', COUNT(DISTINCT callsign) FROM submissions
       WHERE contest_year NOT IN (SELECT contest_year FROM past_results) GROUP BY contest_year
       ORDER BY year DESC`,
    ).all(),
  ]);
  const saved = url.searchParams.get('saved');
  const rows = stored.results.map(({ year, source, stations }) => {
    const isOpen = open.includes(year);
    return `<tr><td>${year}</td><td>${stations}</td><td>${source}</td><td>${isOpen ? 'Yes' : 'No'}</td>
<td><form method="post" action="/admin/year"><input type="hidden" name="year" value="${year}">
<button type="submit" name="open" value="${isOpen ? 0 : 1}">${isOpen ? 'Close' : 'Open'} ${year}</button></form></td></tr>`;
  });
  return new Response(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>TSPOTA certificates admin</title>
<link rel="stylesheet" href="/admin-style.css">
</head>
<body>
<main>
<h1>Certificates</h1>
${saved ? `<p class="notice" role="status">${escapeHtml(saved)}</p>` : ''}
<p class="note">Open a year once its scores are final. Places are worked out from the scores at the time of each download,
  so a score changed in the uploader also changes certificates downloaded after that.</p>
<div class="scroll" tabindex="0" role="region" aria-label="Years"><table>
<thead><tr><th>Year</th><th>Stations</th><th>Results from</th><th>Certificates open</th><th>Change</th></tr></thead>
<tbody>${rows.join('\n') || '<tr><td colspan="5">No results yet.</td></tr>'}</tbody>
</table></div>
<h2>Import past results</h2>
<form method="post" action="/admin/import" enctype="multipart/form-data">
  <p class="note">A CSV of the Archive tab of the “TSPOTA Log Submissions” spreadsheet. Each year in it, from 2025 on,
    replaces what was imported for that year before, and is opened. Email addresses in it are not kept.</p>
  <p><input type="file" name="file" accept=".csv,text/csv" required aria-label="CSV file"> <button type="submit">Import</button></p>
</form>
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

async function setYear(env, form) {
  const year = Number(form.get('year'));
  if (!Number.isInteger(year)) return back('Not saved: that is not a year.');
  const open = form.get('open') === '1';
  await env.DB.prepare(open ? 'INSERT OR IGNORE INTO certificate_years (contest_year) VALUES (?)' : 'DELETE FROM certificate_years WHERE contest_year = ?')
    .bind(year).run();
  return back(`Certificates for ${year} are now ${open ? 'open' : 'closed'}.`);
}

async function importCsv(env, form) {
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
