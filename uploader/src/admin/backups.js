// The nightly copies of the database, and downloading them.

import { FILES_PER_DOWNLOAD, backupStatus, dayKeys, fileKeys, streamValues } from '../backup.js';
import { escapeHtml, page, table, utc } from './html.js';

// A night can be missed without anybody having to act.
const LATE_MS = 50 * 3600_000;

const megabytes = (bytes) => `${(bytes / 1_000_000).toFixed(1)} MB`;

export async function backupsPage(env, url) {
  if (!env.BACKUPS) return page('Backups', 'backups', url, '<p class="notice">The backup storage is not connected.</p>');
  const { days, waiting, years } = await backupStatus(env);
  const late = days.length === 0 || Date.now() - Date.parse(days[0].finished) > LATE_MS;
  const pieces = ({ files }) => Array.from({ length: Math.ceil(files / FILES_PER_DOWNLOAD) }, (_, i) => i + 1);

  return page('Backups', 'backups', url, `
${late ? '<p class="notice">There is no backup from the last two days. If this was just set up, look again tomorrow; otherwise see Activity.</p>' : ''}
<p class="note">A copy is made every night. Each is kept for 35 days, and the first of each month for 13 months.
  Downloads contain email addresses, so keep them private.</p>

<h2>Entries, registrations and settings</h2>
${table([
    { name: 'Night', html: (d) => `<a href="/admin/backups/${escapeHtml(d.day)}">${escapeHtml(d.day)}</a>` },
    { name: 'Finished', value: (d) => utc(d.finished) },
    { name: 'Entries', number: true, value: (d) => d.rows.submissions || 0 },
    { name: 'Registrations', number: true, value: (d) => d.rows.registrations || 0 },
  ], days, 'No backup yet.')}

<h2>Uploaded logs and photos</h2>
<p class="note">Each file is copied once, in the night after it arrives, and kept.
  ${waiting === 0 ? 'All files are copied.' : `${waiting} still to be copied.`}</p>
${table([
    {
      name: 'Contest',
      html: (y) => pieces(y).map((piece) => `<a href="/admin/backups/files-${y.year}-${piece}">${y.year}${piece > 1 ? ` (${piece})` : ''}</a>`).join(' '),
    },
    { name: 'Files', number: true, value: (y) => y.files },
    { name: 'Size', number: true, value: (y) => megabytes(y.bytes) },
  ], years, 'No files yet.')}`);
}

export async function backupDownload(env, name) {
  const files = /^files-(\d{4})-(\d{1,2})$/.exec(name);
  let keys = null;
  if (env.BACKUPS && files) keys = await fileKeys(env, files[1], Number(files[2]));
  if (env.BACKUPS && /^\d{4}-\d\d-\d\d$/.test(name)) keys = await dayKeys(env, name);
  if (!keys) return new Response('There is no such backup.', { status: 404 });
  return new Response(streamValues(env, keys), {
    headers: {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'content-disposition': `attachment; filename="tspota-${name}.jsonl"`,
      'cache-control': 'no-store',
    },
  });
}
