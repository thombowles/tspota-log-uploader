// Contest dates, the park list and its weekly update from POTA.

import { contestWindow, parseUtc } from '../settings.js';
import { listParks, updateParks } from '../park-updates.js';
import { escapeHtml, page, redirect, texasTime } from './html.js';

const PARK_REFERENCE = /^[A-Z0-9]{1,4}-\d{4,5}$/;

export async function settingsPage(env, url) {
  const [parks, settings] = await env.DB.batch([
    env.DB.prepare('SELECT reference FROM parks ORDER BY reference'),
    env.DB.prepare('SELECT key, value FROM settings'),
  ]);
  const [named, updates] = await Promise.all([
    listParks(env),
    env.DB.prepare('SELECT at, message FROM park_updates ORDER BY id DESC LIMIT 20').all(),
  ]);
  const parkList = parks.results.map((row) => row.reference);
  let contest = { start: '', end: '' };
  let problem = '';
  try {
    contest = contestWindow(env, settings.results);
  } catch {
    problem = '<p class="notice">The contest dates are not set correctly. Logs cannot be scored until they are.</p>';
  }

  return page(env, 'Dates and parks', 'settings', url, `
${problem}
${parkList.length === 0 ? '<p class="notice">The park list is empty. Logs cannot be scored until it is filled in below.</p>' : ''}
<p class="note">Changing the dates or parks does not change scores already recorded. Afterwards, run
  <a href="/admin/reports/score-check">Score check</a> to find entries that would now score differently.</p>

<h2>Contest dates</h2>
${problem ? '' : `<p>${escapeHtml(fullTexasTime(contest.contestStart))} to ${escapeHtml(fullTexasTime(contest.contestEnd))}, Texas time.</p>`}
<form method="post" action="/admin/settings">
  <p class="note">UTC, as YYYY-MM-DD HH:MM:SS. QSOs outside these times are not counted.</p>
  <p class="filter">
    <label>Start <input type="text" name="contest_start" value="${escapeHtml(contest.start)}" size="22" required></label>
    <label>End <input type="text" name="contest_end" value="${escapeHtml(contest.end)}" size="22" required></label>
    <button type="submit">Save dates</button>
  </p>
</form>

<h2 id="parks">Valid parks (${parkList.length})</h2>
<form method="post" action="/admin/parks">
  <p class="note">One reference per line, for example US-3051. Saving replaces the whole list.</p>
  <textarea name="parks" rows="14" spellcheck="false" aria-label="Valid parks">${escapeHtml(parkList.join('\n'))}</textarea>
  <p><button type="submit">Save park list</button></p>
</form>

<h2 id="update">Weekly update from POTA</h2>
<p class="note">Every Sunday morning, parks added or removed at POTA are also added to or removed from the list above.
  Parks added by hand stay.</p>
<form method="post" action="/admin/parks/update"><p><button type="submit" class="secondary">Update now</button></p></form>
<ul>
${updates.results.map((u) => `<li>${escapeHtml(texasTime(u.at))}: ${escapeHtml(u.message)}</li>`).join('\n') || '<li>No updates yet.</li>'}
</ul>
<details><summary>State parks at POTA (${named.length})</summary>
<ul>
${named.map((p) => `<li>${escapeHtml(p.reference)} ${escapeHtml(p.name)}</li>`).join('\n')}
</ul></details>`);
}

const fullTexasTime = (ms) => new Date(ms).toLocaleString('en-US', { timeZone: 'America/Chicago', dateStyle: 'full', timeStyle: 'short' });

export async function updateParksNow(env) {
  return backToSettings((await updateParks(env)).message);
}

function backToSettings(message) {
  return redirect('/admin/settings', message);
}

export async function saveSettings(env, form) {
  const start = String(form.get('contest_start') || '').trim();
  const end = String(form.get('contest_end') || '').trim();
  const startTime = parseUtc(start);
  const endTime = parseUtc(end);
  if (Number.isNaN(startTime) || Number.isNaN(endTime)) {
    return backToSettings('Not saved: write the dates as YYYY-MM-DD HH:MM:SS, in UTC.');
  }
  if (endTime <= startTime) return backToSettings('Not saved: the end must be after the start.');
  const upsert = 'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value';
  await env.DB.batch([
    env.DB.prepare(upsert).bind('contest_start', start),
    env.DB.prepare(upsert).bind('contest_end', end),
  ]);
  return backToSettings('Contest dates saved.');
}

export async function saveParks(env, form) {
  const entries = String(form.get('parks') || '').toUpperCase().split(/[\s,;]+/).filter(Boolean);
  const invalid = entries.filter((entry) => !PARK_REFERENCE.test(entry));
  if (invalid.length > 0) {
    return backToSettings(`Not saved: these are not park references: ${invalid.slice(0, 5).join(', ')}`);
  }
  const references = [...new Set(entries)];
  if (references.length === 0) return backToSettings('Not saved: the list was empty.');
  if (references.length > 2000) return backToSettings('Not saved: that is more than 2000 parks.');

  const statements = [env.DB.prepare('DELETE FROM parks')];
  for (let i = 0; i < references.length; i += 50) {
    const chunk = references.slice(i, i + 50);
    statements.push(
      env.DB.prepare(`INSERT INTO parks (reference) VALUES ${chunk.map(() => '(?)').join(',')}`).bind(...chunk),
    );
  }
  await env.DB.batch(statements);
  return backToSettings(`Park list saved: ${references.length} parks.`);
}
