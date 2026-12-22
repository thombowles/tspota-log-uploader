// The public list of scheduled activations. Email addresses are never shown.

import { csv, escapeHtml } from './html.js';
import { currentRegistrations } from './registrations.js';
import { registrationYear } from './year.js';

export const COLUMNS = [
  { name: 'Call', value: (r) => r.callsign },
  { name: 'Name', value: (r) => r.name },
  { name: 'Operating Class', value: (r) => r.operating_class },
  { name: 'Power Class', value: (r) => r.power_class },
  { name: 'Modes', value: (r) => r.modes },
  { name: 'Friday Parks', value: (r) => r.friday },
  { name: 'Saturday Parks', value: (r) => r.saturday },
  { name: 'Sunday Parks', value: (r) => r.sunday },
  { name: 'Comments', value: (r) => r.comments },
];

export async function activationsPage(env) {
  const year = await registrationYear(env);
  const rows = await currentRegistrations(env, year);
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>TSPOTA Scheduled Activations ${year}</title>
<base target="_top">
<link rel="stylesheet" href="/style.css">
</head>
<body class="wide">
<div class="tools">
  <label for="search">Search activations</label>
  <input type="search" id="search" autocomplete="off">
  <a class="button" href="/activations.csv" download target="_self">Download as CSV</a>
</div>
<p id="count" role="status">${rows.length} ${rows.length === 1 ? 'station' : 'stations'} registered for ${year}</p>
<div class="table" tabindex="0" role="region" aria-label="Scheduled activations">
<table id="activations">
<thead><tr>${COLUMNS.map((c) => `<th scope="col"><button type="button">${c.name}</button></th>`).join('')}</tr></thead>
<tbody>
${rows.map((r) => `<tr>${COLUMNS.map((c) => `<td>${escapeHtml(c.value(r))}</td>`).join('')}</tr>`).join('\n')}
</tbody>
</table>
</div>
<script src="/activations.js"></script>
</body>
</html>`;
  return new Response(html, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; style-src 'self'; script-src 'self'",
    },
  });
}

export async function activationsCsv(env) {
  const year = await registrationYear(env);
  return csv(`tspota-activations-${year}.csv`, COLUMNS, await currentRegistrations(env, year));
}
