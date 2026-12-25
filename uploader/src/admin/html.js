// Shared pieces of the admin pages.

import { contestWindow } from '../settings.js';
import { getAlerts } from './alerts.js';
import { googleReady } from './signin.js';

// [heading, [id, address, label, keeps the year]]
const MENU = [
  ['Contest', [
    ['overview', '/admin', 'Overview', true],
    ['entries', '/admin/entries', 'Entries', true],
    ['registrations', '/admin/registrations', 'Registrations', true],
    ['photos', '/admin/photos', 'Photos', true],
  ]],
  ['Results', [
    ['reports', '/admin/reports', 'Reports', true],
    ['results', '/admin/results', 'Publish results', true],
    ['certificates', '/admin/certificates', 'Certificates'],
  ]],
  ['Support', [
    ['support', '/admin/support', 'Answer an email'],
    ['activity', '/admin/activity', 'Activity'],
  ]],
  ['Setup', [
    ['settings', '/admin/settings', 'Dates and parks'],
    ['admins', '/admin/admins', 'Admins'],
    ['backups', '/admin/backups', 'Backups'],
  ]],
];

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Made once: making one takes far longer than using it, and a page can show
// hundreds of times. Asking a Date for its local time makes a new one each time.
const texas = (options) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', ...options });
const DAY_AND_TIME = texas({ dateStyle: 'medium', timeStyle: 'short' });
const DAY = texas();
const TIME = texas({ timeStyle: 'short' });
const NUMBER = new Intl.NumberFormat('en-US');

export const texasTime = (iso) => DAY_AND_TIME.format(new Date(iso));

// "Today, 4:13 PM" or "Dec 21, 2026, 4:13 PM", in Texas.
export function when(iso) {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return 'Not recorded';
  return DAY.format(time) === DAY.format(Date.now()) ? `Today, ${TIME.format(time)}` : texasTime(iso);
}

export const utc = (iso) => (iso ? `${String(iso).replace('T', ' ').slice(0, 19)}Z` : 'Not recorded');

export const number = (n) => NUMBER.format(Number(n));

export const count = (n, one, many = `${one}s`) => `${number(n)} ${n === 1 ? one : many}`;

function menu(tab, url, counts) {
  const year = Number(url.searchParams.get('year'));
  const link = ([id, href, label, keepsYear]) => {
    const address = keepsYear && Number.isInteger(year) && year > 0 ? `${href}?year=${year}` : href;
    const badge = counts[id] ? ` <span class="badge">${counts[id]}<span class="hidden"> to look at</span></span>` : '';
    return `<li><a href="${address}"${id === tab ? ' aria-current="page"' : ''}>${label}${badge}</a></li>`;
  };
  return MENU.map(([heading, links]) => `<h2>${heading}</h2><ul>${links.map(link).join('')}</ul>`).join('\n');
}

// `body` is HTML; everything put into it must already be escaped. `tab` is an
// id from MENU. `alerts` saves asking for them again when the caller has them.
export async function page(env, title, tab, url, body, { alerts } = {}) {
  const { counts } = alerts || await getAlerts(env);
  const saved = url.searchParams.get('saved');
  return htmlDocument(title, `<body>
<a class="skip" href="#main">Skip to main content</a>
<header>
${BRAND}
<form class="find" role="search" action="/admin/find"><input type="search" name="q" placeholder="Find a callsign, name or email" aria-label="Find a callsign, name or email"
  value="${tab === '' ? escapeHtml(url.searchParams.get('q')) : ''}" required autocapitalize="off" spellcheck="false"><button type="submit">Find</button></form>
${THEME_BUTTON}
</header>
<nav id="menu" aria-label="Admin">
${menu(tab, url, counts)}
</nav>
<main id="main">
<h1>${escapeHtml(title)}</h1>
${saved ? `<p class="notice" role="status">${escapeHtml(saved)}</p>` : ''}
${body}
${googleReady(env) ? `<form method="post" action="/admin/signout" class="signed-in"><span>Signed in ${env.admin.email ? `as ${escapeHtml(env.admin.email)}` : 'with the password'}</span>
  <button type="submit" class="secondary">Sign out</button></form>` : ''}
</main>
<script src="/admin.js" defer></script>
</body>`);
}

// A page for someone who is not signed in: no menu, no search.
export function barePage(title, body, status) {
  return htmlDocument(title, `<body class="bare">
<header>
${BRAND}
${THEME_BUTTON}
</header>
<main id="main">
<h1>${escapeHtml(title)}</h1>
${body}
</main>
</body>`, status);
}

const BRAND = '<a class="brand" href="/admin"><img src="/admin-logo.png" alt="" width="395" height="442"> TSPOTA admin</a>';
const THEME_BUTTON = '<button class="theme-button" type="button" title="Dark mode" aria-label="Dark mode" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 2a10 10 0 0 1 0 20z" fill="currentColor"/></svg></button>';

function htmlDocument(title, body, status = 200) {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)} – TSPOTA admin</title>
<link rel="icon" href="/admin-logo.png">
<link rel="stylesheet" href="/admin-style.css">
<link rel="stylesheet" href="/admin-dark.css" id="dark" media="screen and (prefers-color-scheme: dark)">
<script src="/admin-theme.js"></script>
</head>
${body}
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

// columns: { name, value: (row) => text, html?: (row) => HTML, cls?: 'number' | 'nowrap' | 'wide' }
// `label` tells tables on one page apart for a screen reader.
export function table(columns, rows, empty = 'Nothing here yet.', label = 'Table') {
  const cls = (column) => (column.cls ? ` class="${column.cls}"` : '');
  return `<div class="scroll" tabindex="0" role="group" aria-label="${escapeHtml(label)}"><table>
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

  return { year, picker: yearPicker(url, [...years], year) };
}

export function yearPicker(url, years, year) {
  if (years.length < 2) return '';
  const links = [...years].sort((a, b) => b - a).map((other) => {
    const params = new URLSearchParams(url.searchParams);
    params.delete('saved');
    params.set('year', other);
    return `<a href="?${escapeHtml(params)}"${other === year ? ' aria-current="true"' : ''}>${other}</a>`;
  });
  return `<nav class="years" aria-label="Contest year">${links.join('')}</nav>`;
}
