// Photo review. "Add to website" makes a photo appear in /photos.json (see
// ../photos.js), which the TSPOTA website's gallery reads.

import { HAS_PERMISSION, IS_LATEST_PHOTO_ENTRY } from '../photos.js';
import { escapeHtml, page, pickYear, redirect } from './html.js';

const PER_PAGE = 24;
const MAX_CAPTION = 200;

const VIEWS = {
  waiting: {
    label: 'To review', where: `f.photo_status IS NULL AND ${HAS_PERMISSION} AND ${IS_LATEST_PHOTO_ENTRY}`, empty: 'No photos are waiting for review.',
  },
  published: { label: 'On the website', where: `f.photo_status = 'published' AND ${HAS_PERMISSION}`, empty: 'No photos are on the website yet.' },
  skipped: { label: 'Skipped', where: `f.photo_status = 'skipped' AND ${HAS_PERMISSION}`, empty: 'No photos were skipped.' },
  private: { label: 'No permission', where: `NOT ${HAS_PERMISSION}`, empty: 'Every photo came with permission to use it.' },
};

export async function photosPage(env, url) {
  const { year, picker } = await pickYear(env, url);
  const asked = url.searchParams.get('view');
  const view = Object.hasOwn(VIEWS, asked) ? asked : 'waiting';
  const pageNumber = Math.max(1, Math.floor(Number(url.searchParams.get('page'))) || 1);
  const from = `FROM files f JOIN submissions s ON s.id = f.submission_id WHERE f.kind = 'photo' AND s.contest_year = ?`;
  const [photos, ...counts] = await env.DB.batch([
    env.DB.prepare(
      `SELECT f.id, f.name, f.caption, s.id AS submission_id, s.callsign, s.parks_activated, s.activation_report
       ${from} AND ${VIEWS[view].where} ORDER BY s.submitted_at, f.rowid LIMIT ${PER_PAGE} OFFSET ?`,
    ).bind(year, (pageNumber - 1) * PER_PAGE),
    ...Object.values(VIEWS).map(({ where }) => env.DB.prepare(`SELECT COUNT(*) AS n ${from} AND ${where}`).bind(year)),
  ]);
  const count = Object.fromEntries(Object.keys(VIEWS).map((name, i) => [name, counts[i].results[0].n]));
  const link = (name, number = 1) => `/admin/photos?year=${year}&view=${name}${number > 1 ? `&page=${number}` : ''}`;

  const tabs = Object.entries(VIEWS).map(([name, { label }]) => (
    `<a href="${escapeHtml(link(name))}"${name === view ? ' aria-current="page"' : ''}>${label} (${count[name]})</a>`
  )).join('');
  const cards = photos.results.map((photo) => card(photo, view, link(view, pageNumber))).join('\n');
  const more = [];
  if (pageNumber > 1) more.push(`<a href="${escapeHtml(link(view, pageNumber - 1))}">← Previous</a>`);
  if (pageNumber * PER_PAGE < count[view]) more.push(`<a href="${escapeHtml(link(view, pageNumber + 1))}">Next →</a>`);

  return page(env, `Photos, ${year}`, 'photos', url, `
${picker}
<nav class="subtabs" aria-label="Photos">${tabs}</nav>
${view === 'private' ? '<p class="note">These entrants said no, or have since said no, so their photos cannot be added to the website.</p>' : ''}
${view === 'published' ? '<p class="note">Changes here can take a few minutes to show. A photo you take off can stay visible to someone who has just seen it for up to an hour.</p>' : ''}
${cards ? `<div class="photos">${cards}</div>` : `<p>${VIEWS[view].empty}</p>`}
<p>${more.join(' · ')}</p>`);
}

function card(photo, view, back) {
  const file = `/admin/file/${escapeHtml(photo.id)}`;
  const button = (action, label, cls = '') => `<button type="submit" name="action" value="${action}"${cls}>${label}</button>`;
  const caption = `<label>Caption (optional) <input type="text" name="caption" maxlength="${MAX_CAPTION}" value="${escapeHtml(photo.caption)}"></label>`;
  const controls = {
    waiting: caption + button('publish', 'Add to website') + button('skip', 'Skip', ' class="secondary"'),
    published: caption + button('publish', 'Save caption') + button('skip', 'Take off website', ' class="secondary"'),
    skipped: caption + button('publish', 'Add to website'),
    private: '',
  }[view];
  return `<article class="card">
  <a href="${file}"><img loading="lazy" src="${file}" alt="${escapeHtml(photo.name)}"></a>
  <p><a href="/admin/submission/${escapeHtml(photo.submission_id)}">${escapeHtml(photo.callsign)}</a>
    <span class="note">${escapeHtml(photo.parks_activated.split('\n').join(', '))}</span></p>
  ${photo.activation_report ? `<details><summary>Activation report</summary><p>${escapeHtml(photo.activation_report)}</p></details>` : ''}
  ${controls ? `<form method="post" action="/admin/photos/${escapeHtml(photo.id)}"><input type="hidden" name="back" value="${escapeHtml(back)}">${controls}</form>` : ''}
</article>`;
}

export async function reviewPhoto(env, form, id) {
  const action = form.get('action');
  const back = String(form.get('back') || '').startsWith('/admin/photos?') ? form.get('back') : '/admin/photos';
  const isPhoto = `id = ? AND kind = 'photo'`;
  if (action === 'publish') {
    const caption = String(form.get('caption') || '').trim().slice(0, MAX_CAPTION);
    // Permission is checked here as well as when the photo is served.
    const result = await env.DB.prepare(
      `UPDATE files SET photo_status = 'published', caption = ?,
         published_at = CASE WHEN photo_status = 'published' THEN published_at ELSE ? END
       WHERE ${isPhoto} AND EXISTS (SELECT 1 FROM submissions s WHERE s.id = files.submission_id AND ${HAS_PERMISSION})`,
    ).bind(caption, new Date().toISOString(), id).run();
    return redirect(back, result.meta.changes === 1
      ? 'Saved. The photo is on the website list.' : 'Not saved: this photo cannot be used on the website.');
  }
  if (action === 'skip') {
    await env.DB.prepare(`UPDATE files SET photo_status = 'skipped', published_at = NULL WHERE ${isPhoto}`).bind(id).run();
    return redirect(back, 'Saved. The photo is not on the website.');
  }
  return new Response('Unknown action', { status: 400 });
}
