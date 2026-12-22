// Photos approved on the admin page, for the TSPOTA website to show.
//
//   GET /photos.json[?year=2026]   the approved photos, newest first
//   GET /photos/:id                one approved photo
//
// Both can be read from any site. A photo is public only while it is published
// AND the station's latest answer to the permission question is yes.

const MAX_LISTED = 500;

// SQL: the latest entry from this station and year that had photos, which is
// the one whose answer to the permission question stands.
const LATEST_PHOTO_ENTRY = `(SELECT id FROM submissions
  WHERE contest_year = s.contest_year AND callsign = s.callsign AND photo_consent IS NOT NULL
  ORDER BY submitted_at DESC, rowid DESC LIMIT 1)`;
export const IS_LATEST_PHOTO_ENTRY = `s.id = ${LATEST_PHOTO_ENTRY}`;
export const HAS_PERMISSION = `(s.photo_consent = 1
  AND (SELECT photo_consent FROM submissions WHERE id = ${LATEST_PHOTO_ENTRY}) = 1)`;

export async function photoFeed(env, url) {
  const year = Number(url.searchParams.get('year')) || null;
  const { results } = await env.DB.prepare(
    `SELECT f.id, f.caption, f.published_at, s.callsign, s.parks_activated, s.contest_year
     FROM files f JOIN submissions s ON s.id = f.submission_id
     WHERE f.photo_status = 'published' AND ${HAS_PERMISSION} AND (?1 IS NULL OR s.contest_year = ?1)
     ORDER BY f.published_at DESC LIMIT ${MAX_LISTED}`,
  ).bind(year).all();
  const photos = results.map((row) => ({
    id: row.id,
    url: `${url.origin}/photos/${row.id}`,
    callsign: row.callsign,
    parks: row.parks_activated ? row.parks_activated.split('\n') : [],
    year: row.contest_year,
    caption: row.caption,
    publishedAt: row.published_at,
  }));
  return new Response(JSON.stringify({ photos }), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'public, max-age=300',
      'access-control-allow-origin': '*',
    },
  });
}

export async function publicPhoto(env, id) {
  const row = await env.DB.prepare(
    `SELECT d.data FROM files f JOIN submissions s ON s.id = f.submission_id JOIN file_data d ON d.file_id = f.id
     WHERE f.id = ? AND f.photo_status = 'published' AND ${HAS_PERMISSION}`,
  ).bind(id).first();
  if (!row) return new Response('Not found', { status: 404 });
  return imageResponse(row.data, { 'cache-control': 'public, max-age=3600', 'access-control-allow-origin': '*' });
}

// Only ever served as an image, never as HTML.
export function imageResponse(base64, headers) {
  let bytes;
  try {
    // The built-in decoder is far cheaper on CPU; older runtimes lack it.
    bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(base64) : Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  } catch {
    return new Response('This photo could not be read.', { status: 422 });
  }
  return new Response(bytes, {
    headers: {
      ...headers,
      'content-type': base64.startsWith('/9j/') ? 'image/jpeg' : 'image/png',
      'x-content-type-options': 'nosniff',
    },
  });
}
