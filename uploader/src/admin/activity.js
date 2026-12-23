// What happened: entries, failures, score changes, admin sign-ins.

import { cleanCallsign } from '../events.js';
import { escapeHtml, page, table, when } from './html.js';

const LIMIT = 200;
const KINDS = {
  submitted: 'Entry submitted',
  'upload-failed': 'File refused',
  'submit-failed': 'Entry refused',
  'server-error': 'Server error',
  'browser-error': 'No answer from server',
  rescored: 'Score changed',
  'backup-failed': 'Backup failed',
  'signed-in': 'Admin signed in',
  'signin-refused': 'Sign-in refused',
  'admins-changed': 'Admins changed',
  'results-published': 'Results published',
  'results-withdrawn': 'Results taken back',
  'entry-chosen': 'Entry chosen',
};

export async function activityPage(env, url) {
  const callsign = cleanCallsign(url.searchParams.get('callsign'));
  const problems = url.searchParams.get('problems') === '1';
  const [events, waiting] = await env.DB.batch([
    env.DB.prepare(
    `SELECT at, kind, callsign, file_name, message FROM events
     WHERE (?1 = '' OR callsign = ?1) AND (?2 = 0 OR kind NOT IN ('submitted', 'rescored', 'signed-in', 'admins-changed', 'results-published', 'results-withdrawn', 'entry-chosen'))
     ORDER BY id DESC LIMIT ${LIMIT}`,
    ).bind(callsign, problems ? 1 : 0),
    // Someone may still be filling in the form, so not the last few minutes.
    env.DB.prepare(
      `SELECT id, callsign, name, uploaded_at, errors, json_array_length(qsos) AS qsos FROM files
       WHERE submission_id IS NULL AND kind = 'log' AND uploaded_at < ?2 AND (?1 = '' OR callsign = ?1)
       ORDER BY uploaded_at DESC LIMIT ${LIMIT}`,
    ).bind(callsign, new Date(Date.now() - 5 * 60_000).toISOString()),
  ]);

  return page(env, 'Activity', 'activity', url, `
<p class="note">Entries, refused files, errors and admin sign-ins from the last 90 days, newest first, up to ${LIMIT}. Times are Texas time.</p>
<form method="get" class="filter">
  <label>Callsign <input type="text" name="callsign" value="${escapeHtml(callsign)}" size="12"></label>
  <label><input type="checkbox" name="problems" value="1"${problems ? ' checked' : ''}> Only problems</label>
  <button type="submit">Show</button>
</form>
${table([
    { name: 'Time', cls: 'nowrap', value: (e) => when(e.at) },
    { name: 'What', value: (e) => KINDS[e.kind] || e.kind },
    { name: 'Callsign', value: (e) => e.callsign },
    { name: 'File', value: (e) => e.file_name },
    { name: 'Details', value: (e) => e.message },
  ], events.results, 'Nothing recorded.', 'Activity')}

<h2>Logs uploaded but never submitted</h2>
<p class="note">The file arrived, but the entry was not finished. These are deleted after about a day.
  For entries that were scored but lost QSOs, see <a href="/admin/reports/problems">Entries with problems</a>.</p>
${table([
    { name: 'Uploaded', cls: 'nowrap', value: (f) => when(f.uploaded_at) },
    { name: 'Callsign', value: (f) => f.callsign },
    { name: 'File', html: (f) => `<a href="/admin/file/${escapeHtml(f.id)}">${escapeHtml(f.name)}</a>` },
    { name: 'QSOs read', cls: 'number', value: (f) => f.qsos },
    { name: 'File errors', value: (f) => JSON.parse(f.errors).join(' ') },
  ], waiting.results, 'None.', 'Logs never submitted')}`);
}
