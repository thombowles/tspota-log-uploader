// Shared pieces of the admin pages.

import { contestWindow } from '../settings.js';

const TABS = [
  ['entries', '/admin', 'Entries'],
  ['registrations', '/admin/registrations', 'Registrations'],
  ['reports', '/admin/reports', 'Reports'],
  ['photos', '/admin/photos', 'Photos'],
  ['certificates', '/admin/certificates', 'Certificates'],
  ['activity', '/admin/activity', 'Activity'],
  ['settings', '/admin/settings', 'Settings'],
  ['backups', '/admin/backups', 'Backups'],
];

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export const texasTime = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/Chicago', dateStyle: 'medium', timeStyle: 'short' });

export const utc = (iso) => (iso ? `${String(iso).replace('T', ' ').slice(0, 19)}Z` : 'Not recorded');

// `body` is HTML; everything put into it must already be escaped.
export function page(title, tab, url, body, status = 200) {
  const saved = url.searchParams.get('saved');
  const tabs = TABS.map(([id, href, label]) => `<a href="${href}"${id === tab ? ' aria-current="page"' : ''}>${label}</a>`).join('');
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)} – TSPOTA admin</title>
<link rel="stylesheet" href="/admin-style.css">
</head>
<body>
<nav aria-label="Admin">${tabs}</nav>
<main>
<h1>${escapeHtml(title)}</h1>
${saved ? `<p class="notice" role="status">${escapeHtml(saved)}</p>` : ''}
${body}
</main>
</body>
</html>`;
  return new Response(html, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'",
    },
  });
}

export function redirect(path, message) {
  const join = path.includes('?') ? '&' : '?';
  return new Response(null, { status: 303, headers: { location: `${path}${join}saved=${encodeURIComponent(message)}` } });
}

// columns: { name, value: (row) => text, number?: boolean, html?: (row) => HTML }
export function table(columns, rows, empty = 'Nothing here yet.') {
  const cls = (column) => (column.number ? ' class="number"' : '');
  return `<div class="scroll" tabindex="0"><table>
<thead><tr>${columns.map((c) => `<th${cls(c)}>${escapeHtml(c.name)}</th>`).join('')}</tr></thead>
<tbody>
${rows.map((row) => `<tr>${columns.map((c) => `<td${cls(c)}>${c.html ? c.html(row) : escapeHtml(c.value(row))}</td>`).join('')}</tr>`).join('\n')
    || `<tr><td colspan="${columns.length}">${escapeHtml(empty)}</td></tr>`}
</tbody>
</table></div>`;
}

function csvCell(value) {
  let text = String(value ?? '');
  // Everything here was typed or uploaded by the public. A leading quote stops
  // a spreadsheet from running a cell that starts like a formula.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function csv(fileName, columns, rows) {
  const lines = [columns.map((c) => csvCell(c.name)).join(',')];
  for (const row of rows) lines.push(columns.map((c) => csvCell(c.value(row))).join(','));
  // The BOM makes Excel read the file as UTF-8.
  return new Response(`\ufeff${lines.join('\r\n')}\r\n`, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${fileName}"`,
      'cache-control': 'no-store',
    },
  });
}

// The contest year a page shows (?year=, else the one the dates are set for),
// and links to the others.
export async function pickYear(env, url) {
  const [settings, stored] = await env.DB.batch([
    env.DB.prepare('SELECT key, value FROM settings'),
    env.DB.prepare('SELECT DISTINCT contest_year AS year FROM submissions'),
  ]);
  const years = new Set(stored.results.map((row) => row.year));
  let current;
  try {
    current = contestWindow(env, settings.results).year;
  } catch {
    current = Math.max(...years, new Date().getUTCFullYear());
  }
  years.add(current);
  const asked = Number(url.searchParams.get('year'));
  const year = Number.isInteger(asked) && asked > 0 ? asked : current;

  const links = [...years].sort((a, b) => b - a).map((other) => {
    if (other === year) return `<strong>${other}</strong>`;
    const params = new URLSearchParams(url.searchParams);
    params.delete('saved');
    params.set('year', other);
    return `<a href="?${escapeHtml(params)}">${other}</a>`;
  });
  return { year, picker: links.length > 1 ? `<p class="years">Contest: ${links.join(' ')}</p>` : '' };
}
