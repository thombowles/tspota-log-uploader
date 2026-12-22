// The first page: how the contest stands, and what is waiting for someone.

import { CURRENT } from '../submissions.js';
import { getAlerts, lastBackup } from './alerts.js';
import {
  count, escapeHtml, number, page, pickYear, table, when,
} from './html.js';

const MAX_FAILURES = 5;

export async function overviewPage(env, url) {
  const [{ year, picker }, alerts, backup] = await Promise.all([pickYear(env, url), getAlerts(env), lastBackup(env)]);
  const registeredFor = alerts.nextYear || year;
  const [totals, registered, latest] = await env.DB.batch([
    env.DB.prepare(
      `SELECT COUNT(*) AS entries, COALESCE(SUM(total_valid_qsos), 0) AS valid, COALESCE(SUM(invalid_qso_count), 0) AS rejected
       FROM submissions s WHERE s.contest_year = ? AND ${CURRENT}`,
    ).bind(year),
    env.DB.prepare('SELECT COUNT(DISTINCT callsign) AS n FROM registrations WHERE contest_year = ?').bind(registeredFor),
    env.DB.prepare(
      `SELECT s.id, s.callsign, s.operator_class, s.total_score, s.invalid_qso_count, s.submitted_at
       FROM submissions s WHERE s.contest_year = ? AND ${CURRENT} ORDER BY s.submitted_at DESC, s.rowid DESC LIMIT 8`,
    ).bind(year),
  ]);
  const [t] = totals.results;
  const tile = (href, value, label) => `<a class="tile" href="${href}"><strong>${number(value)}</strong> ${label}</a>`;

  return page(env, 'Overview', 'overview', url, `
${picker}
<div class="tiles">
${tile(`/admin/entries?year=${year}`, t.entries, `${t.entries === 1 ? 'entry' : 'entries'} in ${year}`)}
${tile(`/admin/registrations?year=${registeredFor}`, registered.results[0].n, `registered for ${registeredFor}`)}
${tile(`/admin/reports?year=${year}`, t.valid, 'valid QSOs')}
${tile(`/admin/reports/rejections?year=${year}`, t.rejected, 'rejected QSOs')}
</div>

<h2>Needs you</h2>
<ul class="todo">
${todo(alerts, backup).join('\n')}
</ul>

<h2>Latest entries</h2>
${table([
    { name: 'Callsign', html: (s) => `<a href="/admin/submission/${escapeHtml(s.id)}">${escapeHtml(s.callsign)}</a>` },
    { name: 'Class', value: (s) => s.operator_class },
    { name: 'Score', cls: 'number', value: (s) => number(s.total_score) },
    { name: 'Rejected QSOs', cls: 'number', value: (s) => number(s.invalid_qso_count) },
    { name: 'Sent', cls: 'nowrap', value: (s) => when(s.submitted_at) },
  ], latest.results, `No entries for ${year} yet.`)}`, { alerts });
}

function todo(alerts, backup) {
  const waiting = [];
  const fine = [];
  // `title` and `detail` are text.
  const item = (title, detail, href, action, main = false) => `<li><div><strong>${escapeHtml(title)}</strong><br><span class="note">${escapeHtml(detail)}</span></div>
  ${href ? `<a class="button${main ? '' : ' secondary'}" href="${escapeHtml(href)}">${escapeHtml(action)}</a>` : ''}</li>`;
  const good = (title, detail) => item(title, detail).replace('<li>', '<li class="ok">');

  if (alerts.contestYear === null) {
    waiting.push(item('The contest dates can’t be read', 'Logs can’t be scored until they are set.', '/admin/settings', 'Set the dates', true));
  } else if (alerts.datesWrong) {
    waiting.push(item(
      `The contest dates are still for ${alerts.contestYear}`,
      `Every QSO in a ${alerts.nextYear} log would be rejected.`,
      '/admin/settings', `Set the ${alerts.nextYear} dates`, true,
    ));
  }
  if (alerts.parks === 0) {
    waiting.push(item('The park list is empty', 'Logs can’t be scored until it is filled in.', '/admin/settings#parks', 'Fill in the park list', true));
  }
  for (const { year, n, stations } of alerts.photos) {
    waiting.push(item(
      `${count(n, 'photo')} from ${year} to review`, `From ${count(stations, 'station')}, all with permission.`,
      `/admin/photos?year=${year}`, 'Review photos',
    ));
  }
  for (const { callsign, file_name: file, message, at } of alerts.failures.slice(0, MAX_FAILURES)) {
    waiting.push(item(
      `${callsign} had a problem sending a log`, `${when(at)}. ${file && !message.includes(file) ? `${file}: ` : ''}${message} No entry since then.`,
      `/admin/activity?callsign=${encodeURIComponent(callsign)}`, 'See what happened',
    ));
  }
  if (alerts.failures.length > MAX_FAILURES) {
    waiting.push(item(`${count(alerts.failures.length - MAX_FAILURES, 'more station')} had a problem`, 'In the last two weeks.', '/admin/activity?problems=1', 'See all problems'));
  }
  if (backup.late) {
    waiting.push(item('No backup in the last two days', backup.finished ? `The last one finished ${when(backup.finished)}.` : 'There is none yet. If this was just set up, look again tomorrow.', '/admin/backups', 'See backups'));
  } else {
    fine.push(good('Backups are up to date', `The last one finished ${when(backup.finished)}.`));
  }
  if (alerts.parkUpdateFailed) {
    waiting.push(item('The weekly park update failed', `${when(alerts.parkUpdate.at)}. ${alerts.parkUpdate.message}`, '/admin/settings#update', 'Try again'));
  } else if (alerts.parks > 0) {
    fine.push(good(`${count(alerts.parks, 'park')} on the list`, alerts.parkUpdate ? `Compared with POTA ${when(alerts.parkUpdate.at)}.` : 'The first weekly comparison with POTA is on Sunday.'));
  }
  if (waiting.length === 0) fine.unshift(good('Nothing is waiting for you', 'New photos and problems show up here.'));
  return [...waiting, ...fine];
}
