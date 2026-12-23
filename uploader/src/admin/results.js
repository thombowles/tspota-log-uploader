// Publishing a year's final results: the Scores page and the certificates open
// together, from one copy of the results, and close together.

import { eventStatement } from '../events.js';
import { rankedGroups } from '../results.js';
import { contestWindow } from '../settings.js';
import { CURRENT } from '../submissions.js';
import {
  count, escapeHtml, number, page, pickYear, redirect, table, when,
} from './html.js';

const PUBLISHED = [
  'callsign', 'club_callsign', 'operator_class', 'power_class', 'total_score',
  'parks_activated', 'parks_worked', 'k5lrk_bonus', 'multi_park_bonus',
];
const back = (year, message) => redirect(`/admin/results?year=${year}`, message);
const parks = (text) => (text ? text.split('\n').length : 0);

async function load(env, year) {
  const [entries, published, info, settled] = await env.DB.batch([
    env.DB.prepare(`SELECT s.id, ${PUBLISHED.map((name) => `s.${name}`).join(', ')} FROM submissions s WHERE s.contest_year = ? AND ${CURRENT} ORDER BY s.callsign`).bind(year),
    env.DB.prepare(`SELECT ${PUBLISHED.join(', ')} FROM published_results WHERE contest_year = ? ORDER BY callsign`).bind(year),
    env.DB.prepare('SELECT published_at, published_by FROM published_years WHERE contest_year = ?').bind(year),
    // Years whose results came from the spreadsheet are built into the website.
    env.DB.prepare(
      `SELECT EXISTS (SELECT 1 FROM submissions WHERE contest_year = ?1 AND imported = 1)
         OR EXISTS (SELECT 1 FROM past_results WHERE contest_year = ?1) AS yes`,
    ).bind(year),
  ]);
  // An entry without a single point has no place, as in 2026.
  const scored = entries.results.filter((row) => row.total_score > 0);
  const text = JSON.stringify(scored.map((row) => PUBLISHED.map((name) => row[name])));
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return {
    entries: scored,
    empty: entries.results.filter((row) => row.total_score <= 0),
    text,
    // Says which results a page showed, so that nothing unseen gets published.
    version: [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join(''),
    published: published.results,
    info: info.results[0] || null,
    past: Boolean(settled.results[0].yes),
  };
}

// What publishing again would change on the website.
function differences(entries, published) {
  const before = new Map(published.map((row) => [row.callsign, row]));
  const changes = [];
  for (const row of entries) {
    const old = before.get(row.callsign);
    before.delete(row.callsign);
    if (!old) changes.push({ callsign: row.callsign, what: `New: ${count(row.total_score, 'point')}` });
    else if (old.total_score !== row.total_score) changes.push({ callsign: row.callsign, what: `${number(old.total_score)} points, now ${number(row.total_score)}` });
    else if (PUBLISHED.some((name) => old[name] !== row[name])) changes.push({ callsign: row.callsign, what: 'Same score; class, club, parks or certificates changed' });
  }
  for (const callsign of before.keys()) changes.push({ callsign, what: 'No longer in the results' });
  return changes;
}

export async function resultsPage(env, url) {
  const { year, picker } = await pickYear(env, url);
  const [data, others] = await Promise.all([load(env, year), env.DB.batch([
    env.DB.prepare('SELECT key, value FROM settings'),
    env.DB.prepare(
      `SELECT s.id, s.callsign, s.email, s.operator_class, s.total_score, s.submitted_at, s.picked, ${CURRENT} AS is_current
       FROM submissions s WHERE s.contest_year = ?1 AND s.callsign IN
         (SELECT callsign FROM submissions WHERE contest_year = ?1 GROUP BY callsign HAVING COUNT(*) > 1)
       ORDER BY s.callsign, s.submitted_at DESC, s.rowid DESC`,
    ).bind(year),
  ])]);
  const title = `Publish results, ${year}`;
  if (data.past) {
    return page(env, title, 'results', url, `${picker}
<p>The ${year} results are final and already on the <a href="${escapeHtml(env.SITE_URL)}/scores/">Scores page</a>. There is nothing to publish.</p>`);
  }

  const [settings, repeats] = others.map(({ results }) => results);
  const { entries, info } = data;
  const changes = info ? differences(entries, data.published) : [];
  const button = (label) => `<form method="post" action="/admin/results/publish"><input type="hidden" name="year" value="${year}">
  <input type="hidden" name="version" value="${data.version}"><button type="submit">${label}</button></form>`;
  const takeBack = `<form method="post" action="/admin/results/withdraw"><input type="hidden" name="year" value="${year}">
  <button type="submit" class="secondary">Take ${year} off the website</button></form>`;

  let status;
  if (!info) {
    status = `<p>The ${year} results are not public. Publishing puts the scores below on the website’s Scores page and opens the ${year} certificates.
  You can take both back at any time.</p>
${entries.length > 0 ? `<div class="actions">${button(`Publish ${count(entries.length, 'result')} for ${year}`)}</div>` : ''}`;
  } else {
    status = `<p><strong>Published</strong> ${escapeHtml(when(info.published_at))}${info.published_by ? ` by ${escapeHtml(info.published_by)}` : ''}:
  ${count(data.published.length, 'result')} on the <a href="${escapeHtml(env.SITE_URL)}/scores/#season-${year}">Scores page</a>, and the ${year} certificates are open.</p>
${changes.length > 0 ? `<h2>Changed since then</h2>
<p class="note">The website and the certificates still show what you published. Publish again to update both.</p>
${table([{ name: 'Callsign', value: (c) => c.callsign }, { name: 'Change', value: (c) => c.what }], changes, '', 'Changed since publishing')}` : ''}
<div class="actions">${changes.length > 0 && entries.length > 0 ? button('Publish again with these changes') : ''}${takeBack}</div>`;
  }

  return page(env, title, 'results', url, `
${picker}
${contestIsOver(env, settings, year) ? '' : `<p class="notice">The ${year} contest is not over yet, so these are not final scores.</p>`}
${status}
<p class="note">Publish after the log deadline. Entries sent later are kept, but nothing public changes until you publish again.
  Callsigns, classes, scores, places, parks and certificates become public. Email addresses never do.</p>
${repeatsSection(repeats)}
${data.empty.length > 0 ? `<h2>Left out</h2><p>${count(data.empty.length, 'entry', 'entries')} with no points: ${data.empty
    .map((s) => `<a href="/admin/submission/${escapeHtml(s.id)}">${escapeHtml(s.callsign)}</a>`).join(', ')}</p>` : ''}
${entries.length === 0 ? `<p>There are no entries with points for ${year} yet.</p>` : preview(entries, info ? 'The results as they stand' : 'What will be public')}`);
}

function contestIsOver(env, settings, year) {
  try {
    const contest = contestWindow(env, settings);
    return contest.year > year || (contest.year === year && contest.contestEnd < Date.now());
  } catch {
    return false;
  }
}

function repeatsSection(rows) {
  if (rows.length === 0) return '';
  const emails = Map.groupBy(rows, (row) => row.callsign);
  const differ = (callsign) => new Set(emails.get(callsign).map((row) => row.email.toLowerCase())).size > 1;
  return `<h2>Stations with several entries</h2>
<p class="note">The newest entry counts, as the rules say. Choose another one if the newest was a mistake or came from someone else.</p>
${table([
    { name: 'Callsign', html: (s) => `<a href="/admin/submission/${escapeHtml(s.id)}">${escapeHtml(s.callsign)}</a>` },
    { name: 'Sent', cls: 'nowrap', value: (s) => when(s.submitted_at) },
    { name: 'Class', value: (s) => s.operator_class },
    { name: 'Score', cls: 'number', value: (s) => number(s.total_score) },
    { name: 'Email', html: (s) => `${escapeHtml(s.email)}${differ(s.callsign) ? '<br><span class="different">Different addresses</span>' : ''}` },
    { name: 'Counts', html: (s) => (s.is_current ? `<strong>Yes</strong>${s.picked ? ', chosen by an admin' : ''}` : pickForm(s)) },
  ], rows, '', 'Stations with several entries')}`;
}

const preview = (entries, heading) => `<h2>${heading}</h2>
${rankedGroups(entries).map(({ category, rows }) => `<h3>${escapeHtml(category)} (${rows.length})</h3>
${table([
    { name: 'Place', cls: 'number', value: (s) => s.place },
    { name: 'Callsign', html: (s) => `<a href="/admin/submission/${escapeHtml(s.id)}">${escapeHtml(s.callsign)}</a>` },
    { name: 'Score', cls: 'number', value: (s) => number(s.total_score) },
    { name: 'Parks activated', cls: 'number', value: (s) => parks(s.parks_activated) },
    { name: 'Parks worked', cls: 'number', value: (s) => parks(s.parks_worked) },
  ], rows, '', category)}`).join('\n')}`;

export async function publishResults(env, form) {
  const year = Number(form.get('year'));
  if (!Number.isInteger(year) || year <= 0) return redirect('/admin/results', 'Not published: that is not a year.');
  const data = await load(env, year);
  if (data.past) return back(year, `Not published: the ${year} results are already final.`);
  if (data.entries.length === 0) return back(year, 'Not published: there are no entries with points.');
  if (form.get('version') !== data.version) {
    return back(year, 'Not published: an entry arrived or changed after you opened this page. Look at the results below, then publish.');
  }
  await env.DB.batch([
    env.DB.prepare('DELETE FROM published_results WHERE contest_year = ?').bind(year),
    env.DB.prepare(
      `INSERT INTO published_results (contest_year, ${PUBLISHED.join(', ')})
       SELECT ?1, ${PUBLISHED.map((_, i) => `json_extract(value, '$[${i}]')`).join(', ')} FROM json_each(?2)`,
    ).bind(year, data.text),
    env.DB.prepare('INSERT OR REPLACE INTO published_years (contest_year, published_at, published_by) VALUES (?, ?, ?)')
      .bind(year, new Date().toISOString(), env.admin.email || ''),
    env.DB.prepare('INSERT OR IGNORE INTO certificate_years (contest_year) VALUES (?)').bind(year),
    eventStatement(env, { kind: 'results-published', message: `${year}: ${count(data.entries.length, 'result')}, by ${who(env)}` }),
  ]);
  return back(year, `The ${year} results are on the website, and the certificates are open. Pages that are already open can take a minute to change.`);
}

export async function withdrawResults(env, form) {
  const year = Number(form.get('year'));
  if (!Number.isInteger(year) || year <= 0) return redirect('/admin/results', 'Nothing changed: that is not a year.');
  const { info } = await load(env, year);
  if (!info) return back(year, `Nothing changed: the ${year} results are not on the website.`);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM published_results WHERE contest_year = ?').bind(year),
    env.DB.prepare('DELETE FROM published_years WHERE contest_year = ?').bind(year),
    env.DB.prepare('DELETE FROM certificate_years WHERE contest_year = ?').bind(year),
    eventStatement(env, { kind: 'results-withdrawn', message: `${year}, by ${who(env)}` }),
  ]);
  return back(year, `The ${year} results and certificates are off the website. Pages that are already open can take a minute to change.`);
}

const who = (env) => env.admin.email || 'an admin with the password';

export const pickForm = (s) => `<form method="post" action="/admin/submission/${escapeHtml(s.id)}/count"><button type="submit" class="secondary">Count this one</button></form>`;

// Choosing the newest entry goes back to the rule that the newest counts.
export async function countEntry(env, id) {
  const entry = await env.DB.prepare(
    `SELECT s.callsign, s.contest_year AS year, s.total_score,
       EXISTS (SELECT 1 FROM submissions WHERE contest_year = s.contest_year AND imported = 1) AS final,
       s.id = (SELECT id FROM submissions WHERE contest_year = s.contest_year AND callsign = s.callsign
         ORDER BY submitted_at DESC, rowid DESC LIMIT 1) AS newest
     FROM submissions s WHERE s.id = ?`,
  ).bind(id).first();
  if (!entry) return new Response('Not found', { status: 404 });
  if (entry.final) return redirect(`/admin/submission/${id}`, `Nothing changed: the ${entry.year} results are final.`);
  await env.DB.batch([
    env.DB.prepare('UPDATE submissions SET picked = (id = ?1 AND ?2 = 0) WHERE contest_year = ?3 AND callsign = ?4')
      .bind(id, entry.newest, entry.year, entry.callsign),
    eventStatement(env, {
      kind: 'entry-chosen', callsign: entry.callsign,
      message: `The ${entry.newest ? 'newest' : 'chosen'} entry counts for ${entry.year}: ${number(entry.total_score)} points, by ${who(env)}`,
    }),
  ]);
  return redirect(`/admin/submission/${id}`, `This entry now counts for ${entry.callsign} in ${entry.year}.`);
}
