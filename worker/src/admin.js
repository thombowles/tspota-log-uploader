// Admin pages, behind HTTP Basic auth (any user name; password = ADMIN_PASSWORD secret).
//
//   GET  /admin                  standings, contest dates, park list
//   GET  /admin/export.csv       one row per station, same columns as the Apps Script sheet
//   GET  /admin/submission/:id   one submission in full
//   GET  /admin/file/:id         a stored log or photo
//   POST /admin/settings         contest dates
//   POST /admin/parks            replace the park list

import { contestWindow, parseUtc } from './settings.js';

const PARK_REFERENCE = /^[A-Z0-9]{1,4}-\d{4,5}$/;

// The newest submission for each callsign is the one that counts.
const CURRENT = `s.submitted_at = (SELECT MAX(submitted_at) FROM submissions WHERE callsign = s.callsign)`;

export async function handleAdmin(request, env, url) {
  if (!env.ADMIN_PASSWORD) {
    return new Response('Set the ADMIN_PASSWORD secret to use the admin page.', { status: 503 });
  }
  if (!(await isAuthorized(request, env.ADMIN_PASSWORD))) {
    return new Response('Password required.', {
      status: 401,
      headers: { 'www-authenticate': 'Basic realm="TSPOTA admin", charset="UTF-8"' },
    });
  }

  const path = url.pathname.replace(/\/+$/, '');
  if (request.method === 'GET') {
    if (path === '/admin') return overviewPage(env, url);
    if (path === '/admin/export.csv') return exportCsv(env, url);
    if (path.startsWith('/admin/submission/')) return submissionPage(env, path.slice('/admin/submission/'.length));
    if (path.startsWith('/admin/file/')) return fileDownload(env, path.slice('/admin/file/'.length));
  }
  if (request.method === 'POST') {
    // Basic auth is sent by the browser automatically, so make sure the form
    // was posted from this site and not from a page somewhere else.
    if (request.headers.get('origin') !== url.origin) return new Response('Forbidden', { status: 403 });
    const form = await request.formData();
    if (path === '/admin/settings') return saveSettings(env, form);
    if (path === '/admin/parks') return saveParks(env, form);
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
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(given)),
    crypto.subtle.digest('SHA-256', encoder.encode(password)),
  ]);
  const left = new Uint8Array(a);
  const right = new Uint8Array(b);
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i];
  return difference === 0;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function page(title, body) {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; margin: 0 auto; max-width: 1100px; padding: 16px; color: #222; }
  h1 { font-size: 1.4rem; } h2 { font-size: 1.1rem; margin-top: 2rem; }
  table { border-collapse: collapse; width: 100%; font-size: 0.9rem; }
  th, td { border-bottom: 1px solid #ddd; padding: 6px 8px; text-align: left; vertical-align: top; }
  td.number, th.number { text-align: right; font-variant-numeric: tabular-nums; }
  .scroll { overflow-x: auto; }
  textarea { width: 100%; box-sizing: border-box; font-family: ui-monospace, Menlo, Consolas, monospace; }
  input[type=text] { font: inherit; padding: 4px 6px; }
  button { font: inherit; padding: 6px 12px; }
  pre { white-space: pre-wrap; background: #f6f6f6; padding: 10px; border-radius: 4px; overflow-x: auto; }
  .note { color: #555; font-size: 0.9rem; }
  .warning { background: #fff4d6; border: 1px solid #e6c766; padding: 8px 12px; border-radius: 4px; }
  img.photo { max-width: 320px; max-height: 320px; margin: 0 8px 8px 0; }
</style>
</head>
<body>
${body}
</body>
</html>`;
  return new Response(html, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; frame-ancestors 'none'",
    },
  });
}

async function overviewPage(env, url) {
  const showAll = url.searchParams.get('all') === '1';
  const [submissions, parks, settings] = await env.DB.batch([
    env.DB.prepare(
      `SELECT s.id, s.submitted_at, s.callsign, s.club_callsign, s.operator_class, s.power_class, s.total_score,
              s.total_valid_qsos, s.invalid_qso_count, s.file_errors != '' AS has_file_errors,
              ${CURRENT} AS is_current
       FROM submissions s ${showAll ? '' : `WHERE ${CURRENT}`}
       ORDER BY s.total_score DESC, s.submitted_at`,
    ),
    env.DB.prepare('SELECT reference FROM parks ORDER BY reference'),
    env.DB.prepare('SELECT key, value FROM settings'),
  ]);

  let window;
  let windowProblem = '';
  try {
    window = contestWindow(env, settings.results);
  } catch {
    windowProblem = '<p class="warning">The contest dates are not set correctly. Logs cannot be scored until they are.</p>';
    window = { start: '', end: '' };
  }
  const parkList = parks.results.map((row) => row.reference);
  const saved = url.searchParams.get('saved');
  const notice = saved ? `<p class="warning">${escapeHtml(saved)}</p>` : '';

  const rows = submissions.results.map((s) => `<tr>
    <td><a href="/admin/submission/${escapeHtml(s.id)}">${escapeHtml(s.callsign)}</a>${s.is_current ? '' : ' <span class="note">(replaced)</span>'}</td>
    <td>${escapeHtml(s.operator_class)}</td>
    <td>${escapeHtml(s.power_class)}</td>
    <td class="number">${s.total_score}</td>
    <td class="number">${s.total_valid_qsos}</td>
    <td class="number">${s.invalid_qso_count}${s.has_file_errors ? ' + file errors' : ''}</td>
    <td>${escapeHtml(s.club_callsign)}</td>
    <td>${escapeHtml(s.submitted_at.replace('T', ' ').slice(0, 19))}Z</td>
  </tr>`).join('\n');

  return page('TSPOTA admin', `
<h1>TSPOTA log submissions</h1>
${notice}${windowProblem}
${parkList.length === 0 ? '<p class="warning">The park list is empty. Logs cannot be scored until it is filled in below.</p>' : ''}
<p>
  <a href="/admin/export.csv">Download CSV</a> ·
  ${showAll ? '<a href="/admin">Show only the latest submission per station</a>' : '<a href="/admin?all=1">Also show replaced submissions</a>'}
</p>
<div class="scroll">
<table>
  <thead><tr><th>Callsign</th><th>Class</th><th>Power</th><th class="number">Score</th><th class="number">Valid QSOs</th><th class="number">Invalid QSOs</th><th>Club</th><th>Submitted</th></tr></thead>
  <tbody>
${rows || '<tr><td colspan="8">No submissions yet.</td></tr>'}
  </tbody>
</table>
</div>

<h2>Contest dates</h2>
<form method="post" action="/admin/settings">
  <p class="note">UTC, as YYYY-MM-DD HH:MM:SS. QSOs outside these times are not counted. Changing the dates does not rescore logs already submitted.</p>
  <p>
    <label>Start <input type="text" name="contest_start" value="${escapeHtml(window.start)}" size="22" required></label>
    <label>End <input type="text" name="contest_end" value="${escapeHtml(window.end)}" size="22" required></label>
    <button type="submit">Save dates</button>
  </p>
</form>

<h2>Valid parks (${parkList.length})</h2>
<form method="post" action="/admin/parks">
  <p class="note">One reference per line, for example US-3051. Saving replaces the whole list. Changing the list does not rescore logs already submitted.</p>
  <textarea name="parks" rows="10" spellcheck="false">${escapeHtml(parkList.join('\n'))}</textarea>
  <p><button type="submit">Save park list</button></p>
</form>`);
}

async function submissionPage(env, id) {
  const [submission, files] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM submissions WHERE id = ?').bind(id),
    env.DB.prepare('SELECT id, kind, name, size FROM files WHERE submission_id = ? ORDER BY kind, rowid').bind(id),
  ]);
  const s = submission.results[0];
  if (!s) return new Response('Not found', { status: 404 });

  const logs = files.results.filter((file) => file.kind === 'log');
  const photos = files.results.filter((file) => file.kind === 'photo');
  const list = (text) => escapeHtml(text.split('\n').join(', ')) || '–';
  const yesNo = (value) => (value ? 'Yes' : 'No');

  return page(`${s.callsign} – TSPOTA admin`, `
<p><a href="/admin">← All submissions</a></p>
<h1>${escapeHtml(s.callsign)}: ${s.total_score} points</h1>
<table>
  <tr><th>Submitted</th><td>${escapeHtml(s.submitted_at.replace('T', ' ').slice(0, 19))}Z</td></tr>
  <tr><th>Email</th><td>${escapeHtml(s.email)}</td></tr>
  <tr><th>Club callsign</th><td>${escapeHtml(s.club_callsign) || '–'}</td></tr>
  <tr><th>Operator class</th><td>${escapeHtml(s.operator_class)}</td></tr>
  <tr><th>Power class</th><td>${escapeHtml(s.power_class)} (×${s.power_multiplier})</td></tr>
  <tr><th>Valid QSOs</th><td>${s.total_valid_qsos} (CW ${s.cw_qsos}, phone ${s.phone_qsos}, digital ${s.digital_qsos})</td></tr>
  <tr><th>QSO points</th><td>${s.qso_points}</td></tr>
  <tr><th>Parks worked (${s.parks_worked_multiplier})</th><td>${list(s.parks_worked)}</td></tr>
  <tr><th>Parks activated (${s.parks_activated_multiplier})</th><td>${list(s.parks_activated)}</td></tr>
  <tr><th>K5LRK bonus</th><td>${yesNo(s.k5lrk_bonus)}</td></tr>
  <tr><th>Multiple parks bonus</th><td>${yesNo(s.multi_park_bonus)}</td></tr>
  <tr><th>Photo/report bonus</th><td>${yesNo(s.photo_report_bonus)}</td></tr>
  <tr><th>Total bonus points</th><td>${s.total_bonus_points}</td></tr>
</table>

<h2>Log files</h2>
<ul>
${logs.map((file) => `<li><a href="/admin/file/${escapeHtml(file.id)}">${escapeHtml(file.name)}</a> (${Math.ceil(file.size / 1024)} KB)</li>`).join('\n')}
</ul>
${s.file_errors ? `<h2>File errors</h2><pre>${escapeHtml(s.file_errors)}</pre>` : ''}

${s.activation_report ? `<h2>Activation report</h2><pre>${escapeHtml(s.activation_report)}</pre>` : ''}
${photos.length > 0 ? `<h2>Photos</h2><p>${photos.map((file) => `<a href="/admin/file/${escapeHtml(file.id)}"><img class="photo" src="/admin/file/${escapeHtml(file.id)}" alt="${escapeHtml(file.name)}"></a>`).join('')}</p>` : ''}

<h2>Invalid QSOs (${s.invalid_qso_count})</h2>
${s.invalid_qsos ? `<pre>${escapeHtml(s.invalid_qsos)}</pre>` : '<p>None.</p>'}`);
}

async function fileDownload(env, id) {
  const file = await env.DB
    .prepare('SELECT f.kind, f.name, d.data FROM files f JOIN file_data d ON d.file_id = f.id WHERE f.id = ?')
    .bind(id)
    .first();
  if (!file) return new Response('Not found', { status: 404 });

  // Only ever served as plain text or as an image, never as HTML.
  const headers = { 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff' };
  if (file.kind === 'log') {
    const safeName = file.name.replace(/[^\w.@ ()-]/g, '_');
    return new Response(file.data, {
      headers: {
        ...headers,
        'content-type': 'text/plain; charset=utf-8',
        'content-disposition': `attachment; filename="${safeName}"`,
      },
    });
  }
  let bytes;
  try {
    // The built-in decoder is far cheaper on CPU; older runtimes lack it.
    bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(file.data) : Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0));
  } catch {
    return new Response('This photo could not be read.', { status: 422 });
  }
  return new Response(bytes, {
    headers: { ...headers, 'content-type': file.data.startsWith('/9j/') ? 'image/jpeg' : 'image/png' },
  });
}

// Column names and order match the "Logs" sheet of the Apps Script version,
// so the export can be pasted into that spreadsheet.
const CSV_COLUMNS = [
  ['Log Submission Time', (s) => s.submitted_at],
  ['Callsign', (s) => s.callsign],
  ['Email', (s) => s.email],
  ['Club Callsign', (s) => s.club_callsign],
  ['Total Score', (s) => s.total_score],
  ['Operator Class', (s) => s.operator_class],
  ['CW QSOs', (s) => s.cw_qsos],
  ['Phone QSOs', (s) => s.phone_qsos],
  ['Digital QSOs', (s) => s.digital_qsos],
  ['Total Valid QSOs', (s) => s.total_valid_qsos],
  ['QSO Points', (s) => s.qso_points],
  ['Parks Activated', (s) => s.parks_activated],
  ['Parks Worked', (s) => s.parks_worked],
  ['Power Class', (s) => s.power_class],
  ['Power Multiplier', (s) => s.power_multiplier],
  ['Parks Worked Multiplier', (s) => s.parks_worked_multiplier],
  ['Parks Activated Multiplier', (s) => s.parks_activated_multiplier],
  ['K5LRK Bonus', (s) => (s.k5lrk_bonus ? 'TRUE' : 'FALSE')],
  ['Multiple Parks Bonus', (s) => (s.multi_park_bonus ? 'TRUE' : 'FALSE')],
  ['Photo/Report Bonus', (s) => (s.photo_report_bonus ? 'TRUE' : 'FALSE')],
  ['Total Bonus Points', (s) => s.total_bonus_points],
  ['Invalid QSOs', (s) => s.invalid_qsos],
  ['File Errors', (s) => s.file_errors],
  ['File URLs', (s) => s.file_urls],
  ['Activation Report', (s) => s.activation_report],
];

function csvCell(value) {
  let text = String(value ?? '');
  // Everything here was typed or uploaded by the public. A leading quote stops
  // a spreadsheet from running a cell that starts like a formula.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

async function exportCsv(env, url) {
  const [submissions, files] = await env.DB.batch([
    env.DB.prepare(`SELECT s.* FROM submissions s WHERE ${CURRENT} ORDER BY s.submitted_at`),
    env.DB.prepare(
      `SELECT f.id, f.submission_id FROM files f JOIN submissions s ON s.id = f.submission_id WHERE ${CURRENT} ORDER BY f.kind, f.rowid`,
    ),
  ]);
  const urls = new Map();
  for (const file of files.results) {
    if (!urls.has(file.submission_id)) urls.set(file.submission_id, []);
    urls.get(file.submission_id).push(`${url.origin}/admin/file/${file.id}`);
  }

  const lines = [CSV_COLUMNS.map(([name]) => csvCell(name)).join(',')];
  for (const s of submissions.results) {
    s.file_urls = (urls.get(s.id) || []).join('\n');
    lines.push(CSV_COLUMNS.map(([, value]) => csvCell(value(s))).join(','));
  }
  // The BOM makes Excel read the file as UTF-8.
  return new Response(`\ufeff${lines.join('\r\n')}\r\n`, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': 'attachment; filename="tspota-submissions.csv"',
      'cache-control': 'no-store',
    },
  });
}

function backToAdmin(message) {
  return new Response(null, { status: 303, headers: { location: `/admin?saved=${encodeURIComponent(message)}` } });
}

async function saveSettings(env, form) {
  const start = String(form.get('contest_start') || '').trim();
  const end = String(form.get('contest_end') || '').trim();
  const startTime = parseUtc(start);
  const endTime = parseUtc(end);
  if (Number.isNaN(startTime) || Number.isNaN(endTime)) {
    return backToAdmin('Not saved: write the dates as YYYY-MM-DD HH:MM:SS, in UTC.');
  }
  if (endTime <= startTime) return backToAdmin('Not saved: the end must be after the start.');
  const upsert = 'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value';
  await env.DB.batch([
    env.DB.prepare(upsert).bind('contest_start', start),
    env.DB.prepare(upsert).bind('contest_end', end),
  ]);
  return backToAdmin('Contest dates saved.');
}

async function saveParks(env, form) {
  const entries = String(form.get('parks') || '').toUpperCase().split(/[\s,;]+/).filter(Boolean);
  const invalid = entries.filter((entry) => !PARK_REFERENCE.test(entry));
  if (invalid.length > 0) {
    return backToAdmin(`Not saved: these are not park references: ${invalid.slice(0, 5).join(', ')}`);
  }
  const references = [...new Set(entries)];
  if (references.length === 0) return backToAdmin('Not saved: the list was empty.');
  if (references.length > 2000) return backToAdmin('Not saved: that is more than 2000 parks.');

  const statements = [env.DB.prepare('DELETE FROM parks')];
  for (let i = 0; i < references.length; i += 50) {
    const chunk = references.slice(i, i + 50);
    statements.push(
      env.DB.prepare(`INSERT INTO parks (reference) VALUES ${chunk.map(() => '(?)').join(',')}`).bind(...chunk),
    );
  }
  await env.DB.batch(statements);
  return backToAdmin(`Park list saved: ${references.length} parks.`);
}
