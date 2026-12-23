// Nightly backups of the database into Workers KV, shown at /admin/backups.
//
// Cloudflare can already rewind the database, but only by seven days and only
// while the database exists. These copies are kept apart from it, for longer.
//
// A run may use 10 ms of CPU on the free plan, so each one does a small piece
// and the cron in wrangler.jsonc starts many of them a night. `progress` says
// where the next one continues. Doing a piece twice is harmless. Nothing here
// writes to the database.
//
//   progress                 where the next run continues
//   tables/2027-04-20/001    rows of the tables below, as JSON lines
//   days/2027-04-20          written once that day's tables are all there
//   files/2027/<file id>     an uploaded log or photo. These never change, so
//                            each is copied once and then kept.
//
// tools/restore.mjs turns a download back into a database.

// Every table of the three Workers, except the ones in NOT_BACKED_UP.
export const TABLES = [
  { name: 'settings' },
  { name: 'parks' },
  { name: 'park_details' },
  { name: 'park_updates' },
  { name: 'certificate_years' },
  { name: 'past_results' },
  { name: 'published_years' },
  { name: 'published_results' },
  { name: 'registrations' },
  { name: 'submissions' },
  // `errors` and `qsos` are what was read from a log. They can be large and
  // never change, so they are copied with the file itself.
  { name: 'files', where: 'submission_id IS NOT NULL', without: ['errors', 'qsos'] },
];
// file_data is copied file by file. The activity log only helps for 90 days.
export const NOT_BACKED_UP = ['file_data', 'events'];

const DAY = 86_400;
const KEEP_DAILY = 35 * DAY;
const KEEP_MONTHLY = 400 * DAY; // the copy made on the first of each month
// Characters a run copies; a single larger file still goes in one. Timed with
// Node.js, the largest file allowed (1.5 MB) takes about 5 ms of CPU.
const MAX_RUN_LENGTH = 1_000_000;
// The free plan allows 1,000 KV writes a day, and a night has 60 runs.
const MAX_RUN_FILES = 12;
const MAX_TABLE_LENGTH = 750_000;
// Leave entries alone until their submission has certainly finished.
const SETTLED_MS = 5 * 60_000;

export async function runBackup(env, now = new Date()) {
  if (!env.BACKUPS) throw new Error('The BACKUPS storage is not connected.');
  const today = now.toISOString().slice(0, 10);
  const progress = (await env.BACKUPS.get('progress', 'json')) || { copied: ['', ''] };
  if (progress.day !== today) {
    Object.assign(progress, { day: today, part: 0, table: 0, after: 0, rows: {}, complete: false });
  }
  const worked = progress.complete ? await copyFiles(env, progress, now) : await copyTables(env, progress, now);
  if (worked) await env.BACKUPS.put('progress', JSON.stringify(progress));
  return worked;
}

async function copyTables(env, progress, now) {
  const expirationTtl = progress.day.endsWith('-01') ? KEEP_MONTHLY : KEEP_DAILY;
  let text = '';
  while (progress.table < TABLES.length && text.length < MAX_TABLE_LENGTH) {
    const table = TABLES[progress.table];
    const { columns, rows, last } = await readRows(env, table, progress.after, MAX_TABLE_LENGTH - text.length);
    if (rows.length === 0) {
      progress.table += 1;
      progress.after = 0;
      continue;
    }
    text += `${JSON.stringify({ table: table.name, columns, rows })}\n`;
    progress.after = last;
    progress.rows[table.name] = (progress.rows[table.name] || 0) + rows.length;
  }
  if (text) {
    progress.part += 1;
    await env.BACKUPS.put(partKey(progress.day, progress.part), text, { expirationTtl });
  }
  if (progress.table === TABLES.length) {
    progress.complete = true;
    await env.BACKUPS.put(`days/${progress.day}`, '', {
      expirationTtl,
      metadata: { parts: progress.part, rows: progress.rows, finished: now.toISOString() },
    });
  }
  return true;
}

const partKey = (day, part) => `tables/${day}/${String(part).padStart(3, '0')}`;

// The next rows after `after`, up to about `room` characters but at least one.
async function readRows(env, { name, where = 'TRUE', without = [] }, after, room) {
  const [names] = await env.DB.prepare(`SELECT * FROM ${name} LIMIT 1`).raw({ columnNames: true });
  const columns = names.filter((column) => !without.includes(column));
  const length = columns.map((column) => `COALESCE(LENGTH(${column}), 0) + 3`).join(' + ');
  const found = await env.DB.prepare(
    `SELECT ${columns.join(', ')}, _row FROM (
       SELECT *, SUM(_length) OVER (ORDER BY _row) AS _total, ROW_NUMBER() OVER (ORDER BY _row) AS _n FROM (
         SELECT rowid AS _row, ${columns.join(', ')}, ${length} AS _length FROM ${name}
         WHERE rowid > ? AND ${where} ORDER BY rowid LIMIT 2000))
     WHERE _total <= ? OR _n = 1 ORDER BY _row`,
  ).bind(after, room).raw();
  let last = after;
  const rows = found.map((row) => {
    last = row.pop();
    return row;
  });
  return { columns, rows, last };
}

const NEXT_FILES = `FROM files f JOIN submissions s ON s.id = f.submission_id
  WHERE (s.submitted_at, f.id) > (?, ?) AND s.submitted_at < ?`;
const settled = (now) => new Date(now.getTime() - SETTLED_MS).toISOString();

async function copyFiles(env, progress, now) {
  const next = await env.DB.prepare(
    `SELECT f.id, s.submitted_at, s.contest_year, f.size + COALESCE(LENGTH(f.qsos), 0) AS length
     ${NEXT_FILES} ORDER BY s.submitted_at, f.id LIMIT ${MAX_RUN_FILES}`,
  ).bind(...progress.copied, settled(now)).all();
  const chosen = [];
  let total = 0;
  for (const file of next.results) {
    total += file.length;
    if (chosen.length > 0 && total > MAX_RUN_LENGTH) break;
    chosen.push(file);
  }
  if (chosen.length === 0) return false;

  const { results } = await env.DB.prepare(
    `SELECT f.id, f.errors, f.qsos, d.data FROM files f JOIN file_data d ON d.file_id = f.id
     WHERE f.id IN (${chosen.map(() => '?').join(',')})`,
  ).bind(...chosen.map((file) => file.id)).all();
  const years = new Map(chosen.map((file) => [file.id, file.contest_year]));
  await Promise.all(results.map((file) => env.BACKUPS.put(
    `files/${years.get(file.id)}/${file.id}`, `${JSON.stringify({ file })}\n`,
  )));
  const last = chosen[chosen.length - 1];
  progress.copied = [last.submitted_at, last.id];
  return true;
}

// For the admin page: the finished days, newest first, and how many files
// still have to be copied.
export async function backupStatus(env, now = new Date()) {
  const [days, progress] = await Promise.all([
    env.BACKUPS.list({ prefix: 'days/' }),
    env.BACKUPS.get('progress', 'json'),
  ]);
  const [waiting, years] = await env.DB.batch([
    env.DB.prepare(`SELECT COUNT(*) AS files ${NEXT_FILES}`).bind(...(progress?.copied || ['', '']), now.toISOString()),
    env.DB.prepare(
      `SELECT s.contest_year AS year, COUNT(*) AS files, SUM(f.size) AS bytes
       FROM files f JOIN submissions s ON s.id = f.submission_id GROUP BY s.contest_year ORDER BY s.contest_year DESC`,
    ),
  ]);
  return {
    days: days.keys.map((key) => ({ day: key.name.slice('days/'.length), ...key.metadata })).reverse(),
    waiting: waiting.results[0].files,
    years: years.results,
  };
}

// KV allows 1,000 operations a request, so a year with more files than this
// is downloaded in pieces.
export const FILES_PER_DOWNLOAD = 900;

export async function dayKeys(env, day) {
  const { metadata } = await env.BACKUPS.getWithMetadata(`days/${day}`);
  return metadata ? Array.from({ length: metadata.parts }, (_, i) => partKey(day, i + 1)) : null;
}

export async function fileKeys(env, year, piece) {
  let cursor;
  for (let i = 1; ; i++) {
    const list = await env.BACKUPS.list({ prefix: `files/${year}/`, limit: FILES_PER_DOWNLOAD, cursor });
    if (i === piece) return list.keys.length > 0 ? list.keys.map((key) => key.name) : null;
    if (list.list_complete) return null;
    cursor = list.cursor;
  }
}

// The values of `keys` one after another, passed on without reading them. The
// last line lets the restore tell a whole download from one that was cut off.
export function streamValues(env, keys) {
  const { readable, writable } = new TransformStream();
  (async () => {
    try {
      for (const key of keys) {
        const value = await env.BACKUPS.get(key, 'stream');
        if (!value) throw new Error(`${key} is missing from the backup.`);
        await value.pipeTo(writable, { preventClose: true });
      }
      const writer = writable.getWriter();
      await writer.write(new TextEncoder().encode(`${JSON.stringify({ end: keys.length })}\n`));
      await writer.close();
    } catch (error) {
      console.error('Backup download stopped', error);
      await writable.abort(error).catch(() => {});
    }
  })();
  return readable;
}
