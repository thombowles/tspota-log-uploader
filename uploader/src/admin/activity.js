// What happened on the upload form: entries, failures, score changes.

import { cleanCallsign } from '../events.js';
import { escapeHtml, page, table, utc } from './html.js';

const LIMIT = 200;
const KINDS = {
  submitted: 'Entry submitted',
  'upload-failed': 'File refused',
  'submit-failed': 'Entry refused',
  'server-error': 'Server error',
  'browser-error': 'No answer from server',
  rescored: 'Score changed',
};

export async function activityPage(env, url) {
  const callsign = cleanCallsign(url.searchParams.get('callsign'));
  const problems = url.searchParams.get('problems') === '1';
  const { results } = await env.DB.prepare(
    `SELECT at, kind, callsign, file_name, message FROM events
     WHERE (?1 = '' OR callsign = ?1) AND (?2 = 0 OR kind NOT IN ('submitted', 'rescored'))
     ORDER BY id DESC LIMIT ${LIMIT}`,
  ).bind(callsign, problems ? 1 : 0).all();

  return page('Activity', 'activity', url, `
<p class="note">Entries, refused files and errors from the last 90 days, newest first, up to ${LIMIT}. Times are UTC.</p>
<form method="get">
  <label>Callsign <input type="text" name="callsign" value="${escapeHtml(callsign)}" size="12"></label>
  <label><input type="checkbox" name="problems" value="1"${problems ? ' checked' : ''}> Only problems</label>
  <button type="submit">Show</button>
</form>
${table([
    { name: 'Time', value: (e) => utc(e.at) },
    { name: 'What', value: (e) => KINDS[e.kind] || e.kind },
    { name: 'Callsign', value: (e) => e.callsign },
    { name: 'File', value: (e) => e.file_name },
    { name: 'Details', value: (e) => e.message },
  ], results, 'Nothing recorded.')}`);
}
