// The search box in the header: everything about one station.

import { CURRENT } from '../submissions.js';
import { escapeHtml, number, page, table, texasTime, when } from './html.js';

const LIMIT = 50;

export async function findPage(env, url) {
  const asked = (url.searchParams.get('q') || '').trim().slice(0, 100);
  if (!asked) return page(env, 'Find a station', '', url, '<p>Type a callsign, name or email address in the box at the top.</p>');
  const like = `%${asked.replace(/[\\%_]/g, '\\$&')}%`;
  const [entries, registrations, events] = await env.DB.batch([
    env.DB.prepare(
      `SELECT s.id, s.contest_year, s.callsign, s.email, s.operator_class, s.total_score, s.submitted_at, ${CURRENT} AS is_current
       FROM submissions s WHERE s.callsign LIKE ?1 ESCAPE '\\' OR s.email LIKE ?1 ESCAPE '\\'
       ORDER BY s.contest_year DESC, s.submitted_at DESC LIMIT ${LIMIT}`,
    ).bind(like),
    env.DB.prepare(
      `SELECT r.contest_year, r.callsign, r.name, r.email, r.registered_at FROM registrations r
       WHERE (r.callsign LIKE ?1 ESCAPE '\\' OR r.email LIKE ?1 ESCAPE '\\' OR r.name LIKE ?1 ESCAPE '\\')
         AND NOT EXISTS (SELECT 1 FROM registrations n WHERE n.contest_year = r.contest_year AND n.callsign = r.callsign
           AND (n.registered_at, n.rowid) > (r.registered_at, r.rowid))
       ORDER BY r.contest_year DESC, r.callsign LIMIT ${LIMIT}`,
    ).bind(like),
    env.DB.prepare(
      `SELECT callsign, COUNT(*) AS n, MAX(at) AS at FROM events WHERE callsign LIKE ? ESCAPE '\\'
       GROUP BY callsign ORDER BY MAX(at) DESC LIMIT ${LIMIT}`,
    ).bind(like),
  ]);
  const found = entries.results.length + registrations.results.length + events.results.length;
  if (found === 0) {
    return page(env, `Nothing found for “${asked}”`, '', url, `<p>There is no entry, registration or activity from the last 90 days with that callsign, name or email address.
  Part of a callsign is enough.</p>`);
  }
  return page(env, `Found for “${asked}”`, '', url, `
<h2>Entries</h2>
${table([
    { name: 'Callsign', html: (s) => `<a href="/admin/submission/${escapeHtml(s.id)}">${escapeHtml(s.callsign)}</a>${s.is_current ? '' : ' <span class="note">(not counted)</span>'}` },
    { name: 'Contest', value: (s) => s.contest_year },
    { name: 'Class', value: (s) => s.operator_class },
    { name: 'Score', cls: 'number', value: (s) => number(s.total_score) },
    { name: 'Email', value: (s) => s.email },
    { name: 'Sent', cls: 'nowrap', value: (s) => when(s.submitted_at) },
  ], entries.results, 'No entries.', 'Entries')}
<h2>Registrations</h2>
${table([
    { name: 'Callsign', html: (r) => `<a href="/admin/registrations?year=${r.contest_year}">${escapeHtml(r.callsign)}</a>` },
    { name: 'Contest', value: (r) => r.contest_year },
    { name: 'Name', value: (r) => r.name },
    { name: 'Email', value: (r) => r.email },
    { name: 'Registered', cls: 'nowrap', value: (r) => texasTime(r.registered_at) },
  ], registrations.results, 'No registrations.', 'Registrations')}
<h2>Activity in the last 90 days</h2>
${table([
    { name: 'Callsign', html: (e) => `<a href="/admin/activity?callsign=${encodeURIComponent(e.callsign)}">${escapeHtml(e.callsign)}</a>` },
    { name: 'Uploads and problems', cls: 'number', value: (e) => e.n },
    { name: 'Latest', cls: 'nowrap', value: (e) => when(e.at) },
  ], events.results, 'No activity.', 'Activity')}`);
}
