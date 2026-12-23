// TSPOTA log uploader: Cloudflare Worker.
//
// The form is the website's Log Upload page (site/src/log-upload.md). It
// uploads each log and photo in its own request, then submits the form fields
// with the ids it got back. Splitting the work this way keeps every request small: a log is parsed when it is uploaded, and the
// submit request only scores QSOs that are already parsed. That is what lets
// large logs fit in the 10 ms of CPU a request gets on the Workers free plan.
//
//   POST /api/files?kind=log&name=...    body: the ADIF file
//   POST /api/files?kind=photo&name=...  body: the image, base64
//   POST /api/submit                     body: JSON form fields + file ids
//   POST /api/problem                    body: JSON, a failure seen only by the browser
//   GET  /api/rules                      what the website's log check needs
//   GET  /photos.json, /photos/:id       see photos.js
//   GET  /results.json                   see results.js
//   /admin...                            see admin/index.js
//
// Every night it also copies the database to a second place (backup.js), and
// once a week it updates the park list from POTA (park-updates.js).

import { handleAdmin } from './admin/index.js';
import { runBackup } from './backup.js';
import { cleanCallsign, pruneEventsStatement, recordEvent } from './events.js';
import { secured, withinLimit } from './limits.js';
import { updateParks } from './park-updates.js';
import { photoFeed, publicPhoto } from './photos.js';
import { resultsFeed } from './results.js';
import { contestWindow } from './settings.js';
import { OPERATOR_CLASSES, POWER_MULTIPLIERS, readLog, scoreSubmission } from './scoring.js';
import { parseLogRow, scoreColumns } from './submissions.js';

// D1 rows hold at most 2 MB. These leave room for that and for the CPU limit.
const MAX_LOG_BYTES = 1_500_000;
const MAX_PHOTO_BASE64_LENGTH = 1_500_000; // about 1.1 MB of image
const MAX_LOGS = 25;
const MAX_PHOTOS = 12;
const MAX_REPORT_LENGTH = 2000;
// Stop accepting uploads while this much is waiting to be submitted, so the
// open upload endpoint cannot be used to fill the database.
const MAX_PENDING_BYTES = 40_000_000;
const PENDING_HOURS = 24;
// The free plan's database holds 500 MB. Photos stop first, so that they can
// never leave a log without room.
const MAX_STORED_BYTES = { photo: 300_000_000, log: 430_000_000 };

const EMAIL = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const CALLSIGN = /^[A-Z0-9/]{3,15}$/;
const CLUB_CALLSIGN = /^[A-Z]{1,2}[0-9][A-Z]{1,3}$/;
const FILE_ID = /^[0-9a-f-]{36}$/;
// How a JPEG and a PNG start once base64-encoded. Photos are stored as sent
// and only ever served back as image bytes (photos.js), so this is enough.
const JPEG_BASE64 = '/9j/';
const PNG_BASE64 = 'iVBORw0KGgo';
const MAX_FORM_BYTES = 64_000;
// site/src/assets/log-upload.js looks for "no longer available" to know it must upload again.
const FILES_GONE = 'Your uploaded files are no longer available. Please submit again.';

// Thrown for problems the person submitting can fix; the message is shown to them.
class UserError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // Filled in along the way, so a failure is recorded with what is known about it.
    const about = { kind: 'server-error', callsign: url.searchParams.get('callsign') || '', fileName: '' };
    try {
      if (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) {
        return secured(await handleAdmin(request, env, url));
      }
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
      if (request.method === 'GET' && url.pathname === '/api/rules') return await rules(env);
      if (request.method === 'GET' && url.pathname === '/photos.json') return await photoFeed(env, url);
      if (request.method === 'GET' && url.pathname === '/results.json') return await resultsFeed(env);
      if (request.method === 'GET' && url.pathname.startsWith('/photos/')) {
        return await publicPhoto(env, url.pathname.slice('/photos/'.length));
      }
      if (url.pathname === '/api/files' && request.method === 'POST') {
        about.kind = 'upload-failed';
        await checkLimit(env.UPLOAD_LIMIT, request, 'upload');
        about.fileName = cleanFileName(url.searchParams.get('name'));
        return json(await uploadFile(request, env, url));
      }
      if (url.pathname === '/api/submit' && request.method === 'POST') {
        about.kind = 'submit-failed';
        await checkLimit(env.SUBMIT_LIMIT, request, 'submit');
        return json(await submit(request, env, about));
      }
      if (url.pathname === '/api/problem' && request.method === 'POST') {
        about.kind = '';
        await checkLimit(env.SUBMIT_LIMIT, request, 'problem');
        return json(await browserProblem(request, env));
      }
      return json({ success: false, message: 'Not found' }, 404);
    } catch (error) {
      if (error instanceof UserError) {
        // Not when over the limit: a flood should cost no database writes.
        if (about.kind && error.status !== 429) await recordEvent(env, { ...about, message: error.message });
        return json({ success: false, message: error.message }, error.status);
      }
      console.error(error);
      await recordEvent(env, { ...about, kind: 'server-error', message: `${url.pathname}: ${error.message}` });
      return json({ success: false, message: 'Something went wrong on the server. Please try again.' }, 500);
    }
  },

  async scheduled(event, env) {
    if (event.cron?.endsWith('SUN')) {
      await updateParks(env);
      return;
    }
    try {
      await runBackup(env, new Date(event.scheduledTime));
    } catch (error) {
      console.error('Backup failed', error);
      // It is tried again every few minutes; once an hour is enough to say so.
      if (new Date(event.scheduledTime).getUTCMinutes() === 0) {
        await recordEvent(env, { kind: 'backup-failed', message: error.message });
      }
    }
  },
};

async function checkLimit(limiter, request, what) {
  if (await withinLimit(limiter, request, what)) return;
  throw new UserError('That was a lot of requests in a short time. Please wait a minute and try again.', 429);
}

// The form is on another address, so its page needs permission to use /api/.
// The admin pages never get this.
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'content-type',
  'access-control-max-age': '86400',
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...CORS },
  });
}

// "report.adi", without any folder part or control characters.
function cleanFileName(name) {
  const base = String(name || '').split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return base.slice(0, 200) || 'unnamed';
}

// Reads the request body as text, giving up as soon as it passes `limit` bytes,
// so an oversized upload is never held in memory. Returns null when too large.
async function readBody(request, limit) {
  if (Number(request.headers.get('content-length')) > limit) return null;
  if (!request.body) return '';
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  for await (const chunk of request.body) {
    bytes += chunk.byteLength;
    if (bytes > limit) return null;
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

function hoursAgo(hours) {
  return new Date(Date.now() - hours * 3600_000).toISOString();
}

// The website checks logs in the visitor's browser with this same scoring code
// (site/src/assets/log-check.js). These are the parts that live in the database.
async function rules(env) {
  const [parkRows, settingRows] = await env.DB.batch([
    env.DB.prepare('SELECT reference FROM parks ORDER BY reference'),
    env.DB.prepare('SELECT key, value FROM settings'),
  ]);
  if (parkRows.results.length === 0) throw new Error('The park list is empty; add it on the admin page.');
  const { contestStart, contestEnd, year } = contestWindow(env, settingRows.results);
  return json({
    success: true, year, contestStart, contestEnd, hostCallsign: env.HOST_CALLSIGN, parks: parkRows.results.map((row) => row.reference),
  });
}

async function uploadFile(request, env, url) {
  const kind = url.searchParams.get('kind');
  if (kind !== 'log' && kind !== 'photo') throw new UserError('Unknown file kind.');
  const name = cleanFileName(url.searchParams.get('name'));
  const limit = kind === 'log' ? MAX_LOG_BYTES : MAX_PHOTO_BASE64_LENGTH;
  const tooLarge = kind === 'log'
    ? `${name} is too large. A log file can be up to 1.5 MB; please split it and upload the parts together.`
    : `${name} is too large. Please use a smaller photo.`;

  const text = await readBody(request, limit);
  if (text === null) throw new UserError(tooLarge, 413);
  await checkRoom(env, kind);

  let errors = null;
  let qsos = null;
  if (kind === 'log') {
    if (!/\.(adi|adif)$/i.test(name)) throw new UserError(`${name} is not an ADIF file (.adi or .adif).`);
    const log = readLog(name, text);
    errors = JSON.stringify(log.errors);
    qsos = JSON.stringify(log.qsos);
  } else if (!text.startsWith(JPEG_BASE64) && !text.startsWith(PNG_BASE64)) {
    throw new UserError(`${name} is not a JPEG or PNG photo.`);
  }

  // One round trip: the file is stored only if there is room for it.
  const id = crypto.randomUUID();
  const [stored] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO files (id, kind, name, size, uploaded_at, errors, qsos, callsign) SELECT ?, ?, ?, ?, ?, ?, ?, ?
       WHERE (SELECT COALESCE(SUM(size), 0) FROM files WHERE submission_id IS NULL AND uploaded_at > ?) <= ${MAX_PENDING_BYTES}`,
    ).bind(id, kind, name, text.length, new Date().toISOString(), errors, qsos, cleanCallsign(url.searchParams.get('callsign')), hoursAgo(PENDING_HOURS)),
    env.DB.prepare('INSERT INTO file_data (file_id, data) SELECT ?1, ?2 WHERE EXISTS (SELECT 1 FROM files WHERE id = ?1)')
      .bind(id, text),
  ]);
  if (stored.meta.changes !== 1) {
    throw new UserError('The uploader is busy right now. Please try again in a little while.', 503);
  }
  return { success: true, id, name, errors: errors ? JSON.parse(errors) : [] };
}

async function checkRoom(env, kind) {
  const stored = await env.DB.prepare('SELECT COALESCE(SUM(size), 0) AS bytes FROM files').first();
  if (stored.bytes <= MAX_STORED_BYTES[kind]) return;
  throw new UserError(kind === 'photo'
    ? 'There is no room for more photos right now. Please email us, so we can make room, and try again later.'
    : 'There is no room for more logs right now. Please email us, so we can make room, and try again later.', 503);
}

async function submit(request, env, about) {
  let form = null;
  try {
    form = JSON.parse(await readBody(request, MAX_FORM_BYTES));
  } catch {
    // Too large or not JSON: handled below.
  }
  if (form === null || typeof form !== 'object') {
    throw new UserError('The form could not be read. Please reload the page and try again.');
  }

  const callsign = String(form.callsign || '').toUpperCase().replace(/\s/g, '');
  about.callsign = callsign;
  const email = String(form.email || '').trim();
  const operatorClass = String(form.operatorClass || '');
  const powerClass = String(form.powerClass || '');
  const isActivator = operatorClass !== 'SO';
  // The club callsign, photos and report are for activators only.
  const clubCallsign = isActivator ? String(form.clubCallsign || '').toUpperCase().replace(/\s/g, '') : '';
  const activationReport = isActivator ? String(form.activationReport || '').trim() : '';
  const logIds = Array.isArray(form.logIds) ? form.logIds.map(String) : [];
  const photoIds = isActivator && Array.isArray(form.photoIds) ? form.photoIds.map(String) : [];
  // Only asked, and only stored, when there are photos.
  const photoConsent = photoIds.length === 0 ? null : new Map([['yes', 1], ['no', 0]]).get(form.photoConsent);

  if (!CALLSIGN.test(callsign)) throw new UserError('Please enter your station callsign.');
  if (!EMAIL.test(email) || email.length > 254) throw new UserError('Please enter a valid email address.');
  if (!OPERATOR_CLASSES.includes(operatorClass)) throw new UserError('Please select an operator class.');
  if (!(powerClass in POWER_MULTIPLIERS)) throw new UserError('Please select a power class.');
  if (clubCallsign && !CLUB_CALLSIGN.test(clubCallsign)) {
    throw new UserError('Please enter a valid club callsign (e.g., W1AW), or leave it empty.');
  }
  if (activationReport.length > MAX_REPORT_LENGTH) {
    throw new UserError(`The activation report can be up to ${MAX_REPORT_LENGTH} characters.`);
  }
  if (logIds.length === 0) throw new UserError('Please add at least one ADIF file.');
  if (logIds.length > MAX_LOGS) throw new UserError(`Please submit at most ${MAX_LOGS} ADIF files at a time.`);
  if (photoIds.length > MAX_PHOTOS) throw new UserError(`Please submit at most ${MAX_PHOTOS} photos.`);
  if (photoConsent === undefined) throw new UserError('Please tell us whether we can use your photos to help promote TSPOTA.');
  const fileIds = [...logIds, ...photoIds];
  if (new Set(fileIds).size !== fileIds.length || !fileIds.every((id) => FILE_ID.test(id))) {
    throw new UserError('The uploaded files could not be matched. Please reload the page and try again.');
  }

  const marks = fileIds.map(() => '?').join(',');
  const [parkRows, settingRows, fileRows, earlierRows] = await env.DB.batch([
    env.DB.prepare('SELECT reference FROM parks'),
    env.DB.prepare('SELECT key, value FROM settings'),
    env.DB
      .prepare(`SELECT id, kind, name, errors, qsos FROM files WHERE submission_id IS NULL AND id IN (${marks})`)
      .bind(...fileIds),
    env.DB.prepare('SELECT email, contest_year FROM submissions WHERE callsign = ? ORDER BY submitted_at DESC, rowid DESC LIMIT 1')
      .bind(callsign),
  ]);

  const filesById = new Map(fileRows.results.map((row) => [row.id, row]));
  const logRows = logIds.map((id) => filesById.get(id));
  const photoRows = photoIds.map((id) => filesById.get(id));
  if (logRows.some((row) => !row || row.kind !== 'log') || photoRows.some((row) => !row || row.kind !== 'photo')) {
    throw new UserError(FILES_GONE, 409);
  }

  const parks = new Set(parkRows.results.map((row) => row.reference));
  if (parks.size === 0) throw new Error('The park list is empty; add it on the admin page.');
  const { contestStart, contestEnd, year } = contestWindow(env, settingRows.results);

  const score = scoreSubmission({
    logs: logRows.map(parseLogRow),
    callsign,
    operatorClass,
    powerClass,
    parks,
    contestStart,
    contestEnd,
    hostCallsign: env.HOST_CALLSIGN,
    hasPhoto: photoRows.length > 0,
    activationReport,
  });

  const id = crypto.randomUUID();
  const row = {
    id,
    submitted_at: new Date().toISOString(),
    contest_year: year,
    callsign,
    email,
    club_callsign: clubCallsign,
    operator_class: operatorClass,
    power_class: powerClass,
    activation_report: activationReport,
    photo_consent: photoConsent,
    ...scoreColumns(score),
  };
  const columns = Object.keys(row);

  // The submission is recorded only if every file is still unclaimed, checked in
  // the same statement, so two submissions can never share an upload.
  const [inserted] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO submissions (${columns.join(', ')}) SELECT ${columns.map(() => '?').join(', ')}
       WHERE (SELECT COUNT(*) FROM files WHERE submission_id IS NULL AND id IN (${marks})) = ?`,
    ).bind(...Object.values(row), ...fileIds, fileIds.length),
    env.DB.prepare(
      `UPDATE files SET submission_id = ?
       WHERE submission_id IS NULL AND id IN (${marks}) AND EXISTS (SELECT 1 FROM submissions WHERE id = ?)`,
    ).bind(id, ...fileIds, id),
    // Housekeeping: uploads that were never submitted, and old activity.
    env.DB.prepare(
      'DELETE FROM file_data WHERE file_id IN (SELECT id FROM files WHERE submission_id IS NULL AND uploaded_at < ?)',
    ).bind(hoursAgo(PENDING_HOURS)),
    env.DB.prepare('DELETE FROM files WHERE submission_id IS NULL AND uploaded_at < ?').bind(hoursAgo(PENDING_HOURS)),
    pruneEventsStatement(env),
  ]);
  if (inserted.meta.changes !== 1) throw new UserError(FILES_GONE, 409);
  // Anyone can type any callsign, so say so when a different person seems to
  // have replaced a station's entry. The earlier one is still there.
  const earlier = earlierRows.results[0];
  const otherEmail = earlier?.contest_year === year && earlier.email.toLowerCase() !== email.toLowerCase();
  await recordEvent(env, {
    kind: 'submitted',
    callsign,
    message: `Score ${score.totalScore}: ${score.totalValidQsos} valid and ${score.invalidQsos.length} invalid QSOs, `
      + `${logRows.length} log(s), ${photoRows.length} photo(s)${otherEmail ? '. Email differs from the entry it replaces' : ''}`,
  });

  return { success: true, message: 'Log files processed successfully', overallScore: score };
}

// The form reports failures the Worker never saw the end of, such as a log
// that ran past the CPU limit, so they show up in the activity log too.
async function browserProblem(request, env) {
  let report = null;
  try {
    report = JSON.parse(await readBody(request, 4000));
  } catch {
    // Not JSON: handled below.
  }
  if (!report?.message) throw new UserError('Nothing to report.');
  await recordEvent(env, {
    kind: 'browser-error', callsign: report.callsign, fileName: report.fileName ? cleanFileName(report.fileName) : '', message: report.message,
  });
  return { success: true };
}
