// Standings, single submissions, and the tools for answering "why is my score wrong?".

import { eventStatement } from '../events.js';
import { imageResponse } from '../photos.js';
import { CURRENT, countReasons, rescore, storedReasons } from '../submissions.js';
import {
  className, explain, replyText, scoreParts,
} from './explain.js';
import {
  count, csv, escapeHtml, number, page, pickYear, redirect, table, utc, when,
} from './html.js';
import { pickForm } from './results.js';

export async function entriesPage(env, url) {
  const { year, picker } = await pickYear(env, url);
  const showAll = url.searchParams.get('all') === '1';
  const everyColumn = url.searchParams.get('columns') === 'all';
  const [submissions, counts, parks] = await env.DB.batch([
    env.DB.prepare(
      `SELECT ${everyColumn ? 's.*,' : `s.id, s.submitted_at, s.callsign, s.club_callsign, s.operator_class, s.power_class,
              s.total_score, s.total_valid_qsos, s.invalid_qso_count, s.file_errors != '' AS has_file_errors,`}
              ${CURRENT} AS is_current
       FROM submissions s WHERE s.contest_year = ? ${showAll ? '' : `AND ${CURRENT}`}
       ORDER BY s.total_score DESC, s.submitted_at`,
    ).bind(year),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM submissions s WHERE s.contest_year = ? AND NOT ${CURRENT}`).bind(year),
    env.DB.prepare('SELECT COUNT(*) AS n FROM parks'),
  ]);
  const others = counts.results[0].n;
  const link = (label, all, columns) => {
    const query = new URLSearchParams({ year, ...(all && { all: 1 }), ...(columns && { columns: 'all' }) });
    return `<a href="/admin/entries?${escapeHtml(query)}">${label}</a>`;
  };
  const callsign = {
    name: 'Callsign',
    html: (s) => `<a href="/admin/submission/${escapeHtml(s.id)}">${escapeHtml(s.callsign)}</a>${s.is_current ? '' : ' <span class="note">(not counted)</span>'}`,
  };

  return page(env, `Entries, ${year}`, 'entries', url, `
${picker}
${parks.results[0].n === 0 ? '<p class="notice">The park list is empty. Logs cannot be scored until it is filled in under <a href="/admin/settings#parks">Dates and parks</a>.</p>' : ''}
<p class="actions">
  <strong>${count(submissions.results.length, 'entry', 'entries')}</strong>
  <a class="button secondary" href="/admin/export.csv?year=${year}">Download CSV with every column</a>
  ${link(everyColumn ? 'Show fewer columns' : 'Show every column', showAll, !everyColumn)}
</p>
${others > 0 ? `<p>${others} more ${others === 1 ? 'upload is' : 'uploads are'} not counted, because the station sent another one or the year's results were already
  imported from the spreadsheet. ${link(showAll ? 'Hide them' : 'Show them', !showAll, everyColumn)}</p>` : ''}
${table(everyColumn ? [callsign, ...CSV_COLUMNS.filter(({ name }) => name !== 'Callsign').map(fullColumn)] : [
    callsign,
    { name: 'Class', value: (s) => s.operator_class },
    { name: 'Power', value: (s) => s.power_class },
    { name: 'Score', cls: 'number', value: (s) => number(s.total_score) },
    { name: 'Valid QSOs', cls: 'number', value: (s) => number(s.total_valid_qsos) },
    { name: 'Rejected QSOs', cls: 'number', value: (s) => `${number(s.invalid_qso_count)}${s.has_file_errors ? ' + file errors' : ''}` },
    { name: 'Club', value: (s) => s.club_callsign },
    { name: 'Sent', cls: 'nowrap', value: (s) => when(s.submitted_at) },
  ], submissions.results, 'No submissions yet.')}`);
}

// Long cells are folded, and cut short so that a whole year stays one page.
const MAX_CELL = 2000;
const FOLDED = {
  'Invalid QSOs': (s) => `${s.invalid_qso_count} QSOs`,
  'File Errors': () => 'Show',
  'Activation Report': () => 'Show',
};
function fullColumn(column) {
  if (column.name === 'File URLs') {
    return { name: 'Files', html: (s) => (s.drive_files ? `<details><summary>${s.drive_files.split('\n').length} in Google Drive</summary><pre>${escapeHtml(s.drive_files)}</pre></details>` : `<a href="/admin/submission/${escapeHtml(s.id)}#files">Open</a>`) };
  }
  if (column.name === 'Log Submission Time') return { name: column.name, value: (s) => utc(s.submitted_at) };
  if (column.name === 'Parks Activated' || column.name === 'Parks Worked') {
    return { name: column.name, html: (s) => `<span class="parks">${escapeHtml(column.value(s).split('\n').join(', '))}</span>` };
  }
  if (!FOLDED[column.name]) return column;
  return {
    name: column.name,
    html(s) {
      const text = column.value(s);
      if (!text) return '';
      const more = text.length > MAX_CELL ? `<p><a href="/admin/submission/${escapeHtml(s.id)}">Open the entry for the rest</a></p>` : '';
      return `<details><summary>${FOLDED[column.name](s)}</summary><pre>${escapeHtml(text.slice(0, MAX_CELL))}</pre>${more}</details>`;
    },
  };
}

function notFound() {
  return new Response('Not found', { status: 404 });
}

// `reasons` comes from countReasons.
export const rejectedTable = (reasons) => (reasons.length === 0 ? '' : table([
  { name: 'Why', value: ([reason]) => explain(reason).why },
  { name: 'QSOs', cls: 'number', value: ([, n]) => number(n) },
  { name: 'What they can do', value: ([reason]) => explain(reason).fix },
], reasons, '', 'QSOs that did not count'));

export const eventTable = (events) => table([
  { name: 'When', cls: 'nowrap', value: (e) => when(e.at) },
  { name: 'What', value: (e) => [e.file_name, e.message].filter(Boolean).join(': ') },
], events, 'Nothing in the last 90 days.', 'What happened');

export async function submissionPage(env, url, id) {
  const checked = await rescore(env, id);
  if (!checked) return notFound();
  const { submission: s, files, score } = checked;
  const logs = files.filter((file) => file.kind === 'log');
  const photos = files.filter((file) => file.kind === 'photo');
  const list = (text) => escapeHtml(text.split('\n').join(', ')) || '–';
  const yesNo = (value) => (value ? 'Yes' : 'No');
  const permission = { 1: 'Yes', 0: 'No' }[s.photo_consent] || 'Not asked';
  const base = `/admin/submission/${escapeHtml(s.id)}`;

  const [events, newer, finalYear] = await env.DB.batch([
    env.DB.prepare('SELECT at, message, file_name FROM events WHERE callsign = ? ORDER BY id DESC LIMIT 6').bind(s.callsign),
    env.DB.prepare(
      `SELECT n.id FROM submissions s JOIN submissions n ON n.contest_year = s.contest_year AND n.callsign = s.callsign
       WHERE s.id = ? AND NOT ${CURRENT} AND n.id = (SELECT id FROM submissions WHERE contest_year = s.contest_year AND callsign = s.callsign
         ORDER BY imported DESC, picked DESC, submitted_at DESC, rowid DESC LIMIT 1)`,
    ).bind(s.id),
    env.DB.prepare('SELECT 1 FROM submissions WHERE contest_year = ? AND imported = 1 LIMIT 1').bind(s.contest_year),
  ]);

  let check = '';
  if (checked.changed) {
    check = `<div class="notice"><p>Under the current park list, dates and rules this entry scores <strong>${number(score.totalScore)}</strong>, with
      ${number(score.totalValidQsos)} valid QSOs. Recorded: ${number(s.total_score)}, with ${number(s.total_valid_qsos)}.
      The reply below gives the recorded score, so save the new one first.</p>
<form method="post" action="${base}/rescore"><button type="submit">Save the new score</button></form></div>`;
  }
  const checkNote = score ? 'The recorded score matches the current park list, dates and rules.' : checked.problem;
  const parts = scoreParts(s);
  const reasons = countReasons(storedReasons(s.invalid_qsos));
  const canResend = Boolean(score) && newer.results.length === 0;

  return page(env, `${s.callsign}, ${count(s.total_score, 'point')}`, 'entries', url, `
<p class="back"><a href="/admin/entries?year=${s.contest_year}">← Entries, ${s.contest_year}</a></p>
${newer.results.length > 0 ? `<p class="notice">This entry does not count. <a href="/admin/submission/${escapeHtml(newer.results[0].id)}">See the one that does</a>.</p>${finalYear.results.length > 0 ? '' : `<div class="actions">${pickForm(s)}</div>`}` : ''}
${check}
<div class="cards">
<section class="card">
  <h2>How the score adds up</h2>
  ${parts ? `<p class="sum">${parts.sum}</p>
  <p>${count(s.total_valid_qsos, 'QSO')} counted: CW ${number(s.cw_qsos)}, phone ${number(s.phone_qsos)}, digital ${number(s.digital_qsos)}.<br>
  Multiplier: ${parts.multiplier}.${parts.bonuses ? `<br>Bonus: ${parts.bonuses}.` : ''}</p>` : '<p>Only the total was recorded for this entry.</p>'}
  ${checked.changed ? '' : `<p class="note">${escapeHtml(checkNote)}</p>`}
</section>
<section class="card">
  <h2>Station</h2>
  <p>${escapeHtml(className(s.operator_class))}<br>
  ${s.email ? `<a href="mailto:${escapeHtml(s.email)}">${escapeHtml(s.email)}</a><br>` : ''}
  ${s.club_callsign ? `Club: ${escapeHtml(s.club_callsign)}<br>` : ''}
  Sent: ${escapeHtml(when(s.submitted_at))}</p>
</section>
</div>

${s.invalid_qso_count > 0 ? `<h2>${count(s.invalid_qso_count, 'QSO')} did not count</h2>` : ''}
${s.invalid_qso_count === 0 && s.total_valid_qsos > 0 ? '<h2>Every QSO counted</h2>' : ''}
${rejectedTable(reasons)}
${reasons.reduce((sum, [, n]) => sum + n, 0) > s.invalid_qso_count ? '<p class="note">Some QSOs have more than one reason.</p>' : ''}
${s.file_errors ? `<h2>Files that could not be read</h2><pre>${escapeHtml(s.file_errors)}</pre>` : ''}

<p class="actions">
  <button type="button" id="copy" hidden>Copy a reply to ${escapeHtml(s.callsign)}</button>
  ${s.imported ? '' : `<a class="button secondary" href="${base}/qsos">See every QSO</a>`}
  ${logs.length === 1 ? `<a class="button secondary" href="/admin/file/${escapeHtml(logs[0].id)}">Download log</a>` : ''}
  <span id="copied" role="status"></span>
</p>
<details><summary>Read the reply</summary>
<p class="note">It explains the score and the fixes, ready to paste into an email.</p>
<textarea id="reply" rows="16" readonly aria-label="Reply to ${escapeHtml(s.callsign)}">${escapeHtml(replyText(s, reasons, canResend))}</textarea></details>

<h2>What happened</h2>
${eventTable(events.results)}
${events.results.length > 0 ? `<p><a href="/admin/activity?callsign=${encodeURIComponent(s.callsign)}">All activity from this station</a></p>` : ''}

<h2>Everything recorded</h2>
<div class="scroll"><table class="details">
  <tr><th>Sent</th><td>${escapeHtml(when(s.submitted_at))} Texas time (${escapeHtml(utc(s.submitted_at))})</td></tr>
  <tr><th>Email</th><td>${escapeHtml(s.email)}</td></tr>
  <tr><th>Club callsign</th><td>${escapeHtml(s.club_callsign) || '–'}</td></tr>
  <tr><th>Operator class</th><td>${escapeHtml(s.operator_class) || '–'}</td></tr>
  <tr><th>Power class</th><td>${s.power_class ? `${escapeHtml(s.power_class)} (×${s.power_multiplier})` : '–'}</td></tr>
  <tr><th>Valid QSOs</th><td>${s.total_valid_qsos} (CW ${s.cw_qsos}, phone ${s.phone_qsos}, digital ${s.digital_qsos})</td></tr>
  <tr><th>QSO points</th><td>${s.qso_points}</td></tr>
  <tr><th>Parks worked (${s.parks_worked_multiplier})</th><td>${list(s.parks_worked)}</td></tr>
  <tr><th>Parks activated (${s.parks_activated_multiplier})</th><td>${list(s.parks_activated)}</td></tr>
  <tr><th>K5LRK bonus</th><td>${yesNo(s.k5lrk_bonus)}</td></tr>
  <tr><th>Multiple parks bonus</th><td>${yesNo(s.multi_park_bonus)}</td></tr>
  <tr><th>Photo/report bonus</th><td>${yesNo(s.photo_report_bonus)}</td></tr>
  <tr><th>Total bonus points</th><td>${s.total_bonus_points}</td></tr>
  <tr><th>May we use the photos?</th><td>${permission}</td></tr>
</table></div>

<h2 id="files">Log files</h2>
${s.drive_files ? `<p class="note">In the Google Drive folder the old script used.</p><ul>${s.drive_files.split('\n').map((name) => `<li>${escapeHtml(name)}</li>`).join('')}</ul>` : ''}
<ul>
${logs.map((file) => `<li><a href="/admin/file/${escapeHtml(file.id)}">${escapeHtml(file.name)}</a> (${Math.ceil(file.size / 1024)} KB)</li>`).join('\n')}
</ul>

${s.activation_report ? `<h2>Activation report</h2><pre>${escapeHtml(s.activation_report)}</pre>` : ''}
${photos.length > 0 ? `<h2>Photos</h2><p>${photos.map((file) => `<a href="/admin/file/${escapeHtml(file.id)}"><img class="photo" loading="lazy" src="/admin/file/${escapeHtml(file.id)}" alt="${escapeHtml(file.name)}"></a>`).join('')}</p>` : ''}

${s.invalid_qsos ? `<details><summary>Every rejected QSO as recorded (${number(s.invalid_qso_count)})</summary><pre>${escapeHtml(s.invalid_qsos)}</pre></details>` : ''}`);
}

export async function qsosPage(env, url, id) {
  const filter = (url.searchParams.get('call') || '').trim().toUpperCase();
  const onlyInvalid = url.searchParams.get('invalid') === '1';
  const rows = [];
  let total = 0;
  const checked = await rescore(env, id, (log, qso, reasons) => {
    total++;
    if (onlyInvalid && reasons.length === 0) return;
    if (filter && !String(qso.call || '').toUpperCase().includes(filter)) return;
    rows.push({ file: log.name, qso: { ...qso }, reasons });
  });
  if (!checked) return notFound();
  const s = checked.submission;

  return page(env, `${s.callsign}: every QSO`, 'entries', url, `
<p class="back"><a href="/admin/submission/${escapeHtml(s.id)}">← ${escapeHtml(s.callsign)}</a></p>
${checked.problem ? `<p class="notice">${escapeHtml(checked.problem)}</p>` : `
<p class="note">Judged with the current park list, dates and rules. Parks are shown as the scorer read them, which can come from the
  comment or the file name. Dates and times are UTC, as in the log.</p>
<form method="get" class="filter">
  <label>Station worked <input type="text" name="call" value="${escapeHtml(filter)}" size="12"></label>
  <label><input type="checkbox" name="invalid" value="1"${onlyInvalid ? ' checked' : ''}> Only rejected</label>
  <button type="submit">Show</button>
</form>
<p>${rows.length} of ${total} QSOs</p>
${table([
    { name: 'Result', html: ({ reasons }) => (reasons.length === 0 ? 'Counted' : `<strong>Rejected:</strong> ${escapeHtml(reasons.join('; '))}`) },
    { name: 'Date', value: ({ qso }) => qso.qso_date },
    { name: 'Time', value: ({ qso }) => qso.time_on },
    { name: 'Station', value: ({ qso }) => qso.call },
    { name: 'Band', value: ({ qso }) => qso.band || qso.freq },
    { name: 'Mode', value: ({ qso }) => qso.mode },
    { name: 'My park', cls: 'nowrap', value: ({ qso }) => qso.my_sig_info },
    { name: 'Their park', cls: 'nowrap', value: ({ qso }) => qso.sig_info },
    { name: 'File', value: ({ file }) => file },
  ], rows, 'No QSOs match.')}`}`);
}

export async function checkJson(env, id) {
  const checked = await rescore(env, id);
  if (!checked) return notFound();
  const { submission, score, changed, problem } = checked;
  return Response.json({
    recorded: submission.total_score, current: score ? score.totalScore : null, changed, problem,
  }, { headers: { 'cache-control': 'no-store' } });
}

export async function saveRescore(env, id) {
  const checked = await rescore(env, id);
  if (!checked) return notFound();
  const { submission, columns, changed, problem } = checked;
  const back = `/admin/submission/${submission.id}`;
  if (!columns) return redirect(back, `Not saved: ${problem}`);
  if (!changed) return redirect(back, 'The score was already up to date.');
  await env.DB.batch([
    env.DB.prepare(`UPDATE submissions SET ${Object.keys(columns).map((name) => `${name} = ?`).join(', ')} WHERE id = ?`)
      .bind(...Object.values(columns), submission.id),
    eventStatement(env, {
      kind: 'rescored', callsign: submission.callsign, message: `Score changed from ${submission.total_score} to ${columns.total_score}`,
    }),
  ]);
  return redirect(back, `Score changed from ${submission.total_score} to ${columns.total_score}.`);
}

export async function fileDownload(env, id) {
  const file = await env.DB
    .prepare('SELECT f.kind, f.name, d.data FROM files f JOIN file_data d ON d.file_id = f.id WHERE f.id = ?')
    .bind(id)
    .first();
  if (!file) return notFound();
  if (file.kind === 'photo') return imageResponse(file.data, { 'cache-control': 'private, max-age=3600' });
  // Only ever served as plain text, never as HTML.
  return new Response(file.data, {
    headers: {
      'cache-control': 'private, max-age=3600',
      'x-content-type-options': 'nosniff',
      'content-type': 'text/plain; charset=utf-8',
      'content-disposition': `attachment; filename="${file.name.replace(/[^\w.@ ()-]/g, '_')}"`,
    },
  });
}

// Column names and order match the "Logs" sheet of the Apps Script version,
// so the export can be pasted into that spreadsheet.
const CSV_COLUMNS = [
  { name: 'Log Submission Time', value: (s) => s.submitted_at },
  { name: 'Callsign', value: (s) => s.callsign },
  { name: 'Email', value: (s) => s.email },
  { name: 'Club Callsign', value: (s) => s.club_callsign },
  { name: 'Total Score', value: (s) => s.total_score },
  { name: 'Operator Class', value: (s) => s.operator_class },
  { name: 'CW QSOs', value: (s) => s.cw_qsos },
  { name: 'Phone QSOs', value: (s) => s.phone_qsos },
  { name: 'Digital QSOs', value: (s) => s.digital_qsos },
  { name: 'Total Valid QSOs', value: (s) => s.total_valid_qsos },
  { name: 'QSO Points', value: (s) => s.qso_points },
  { name: 'Parks Activated', value: (s) => s.parks_activated },
  { name: 'Parks Worked', value: (s) => s.parks_worked },
  { name: 'Power Class', value: (s) => s.power_class },
  { name: 'Power Multiplier', value: (s) => s.power_multiplier },
  { name: 'Parks Worked Multiplier', value: (s) => s.parks_worked_multiplier },
  { name: 'Parks Activated Multiplier', value: (s) => s.parks_activated_multiplier },
  { name: 'K5LRK Bonus', value: (s) => (s.k5lrk_bonus ? 'TRUE' : 'FALSE') },
  { name: 'Multiple Parks Bonus', value: (s) => (s.multi_park_bonus ? 'TRUE' : 'FALSE') },
  { name: 'Photo/Report Bonus', value: (s) => (s.photo_report_bonus ? 'TRUE' : 'FALSE') },
  { name: 'Total Bonus Points', value: (s) => s.total_bonus_points },
  { name: 'Invalid QSOs', value: (s) => s.invalid_qsos },
  { name: 'File Errors', value: (s) => s.file_errors },
  { name: 'File URLs', value: (s) => s.file_urls },
  { name: 'Activation Report', value: (s) => s.activation_report },
];

export async function exportCsv(env, url) {
  const { year } = await pickYear(env, url);
  const [submissions, files] = await env.DB.batch([
    env.DB.prepare(`SELECT s.* FROM submissions s WHERE s.contest_year = ? AND ${CURRENT} ORDER BY s.submitted_at`).bind(year),
    env.DB.prepare(
      `SELECT f.id, f.submission_id FROM files f JOIN submissions s ON s.id = f.submission_id
       WHERE s.contest_year = ? AND ${CURRENT} ORDER BY f.kind, f.rowid`,
    ).bind(year),
  ]);
  const urls = new Map();
  for (const file of files.results) {
    if (!urls.has(file.submission_id)) urls.set(file.submission_id, []);
    urls.get(file.submission_id).push(`${url.origin}/admin/file/${file.id}`);
  }
  const rows = submissions.results.map((s) => ({ ...s, file_urls: s.drive_files || (urls.get(s.id) || []).join('\n') }));
  return csv(`tspota-${year}-submissions.csv`, CSV_COLUMNS, rows);
}
