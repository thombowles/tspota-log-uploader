// TSPOTA log uploader: Cloudflare Worker.
//
// The form (public/) uploads each log and photo in its own request, then
// submits the form fields with the ids it got back. Splitting the work this
// way keeps every request small: a log is parsed when it is uploaded, and the
// submit request only scores QSOs that are already parsed. That is what lets
// large logs fit in the 10 ms of CPU a request gets on the Workers free plan.
//
//   POST /api/files?kind=log&name=...    body: the ADIF file
//   POST /api/files?kind=photo&name=...  body: the image, base64
//   POST /api/submit                     body: JSON form fields + file ids
//   /admin...                            see admin.js

import { handleAdmin } from './admin.js';
import { contestWindow } from './settings.js';
import {
  OPERATOR_CLASSES, POWER_MULTIPLIERS, fileErrorsText, invalidQsosText, readLog, scoreSubmission,
} from './scoring.js';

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
// The invalid-QSO list saved with a submission stops here; the count is always exact.
const MAX_STORED_INVALID_QSOS = 3000;

const EMAIL = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const CALLSIGN = /^[A-Z0-9/]{3,15}$/;
const CLUB_CALLSIGN = /^[A-Z]{1,2}[0-9][A-Z]{1,3}$/;
const FILE_ID = /^[0-9a-f-]{36}$/;
// How a JPEG and a PNG start once base64-encoded. Photos are stored as sent
// and only ever served back as image bytes (admin.js), so this is enough.
const JPEG_BASE64 = '/9j/';
const PNG_BASE64 = 'iVBORw0KGgo';
const MAX_FORM_BYTES = 64_000;
// public/script.js looks for "no longer available" to know it must upload again.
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
    try {
      if (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) {
        return await handleAdmin(request, env, url);
      }
      if (url.pathname === '/api/files' && request.method === 'POST') {
        return json(await uploadFile(request, env, url));
      }
      if (url.pathname === '/api/submit' && request.method === 'POST') {
        return json(await submit(request, env));
      }
      return json({ success: false, message: 'Not found' }, 404);
    } catch (error) {
      if (error instanceof UserError) return json({ success: false, message: error.message }, error.status);
      console.error(error);
      return json({ success: false, message: 'Something went wrong on the server. Please try again.' }, 500);
    }
  },
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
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

  const pending = await env.DB
    .prepare('SELECT COALESCE(SUM(size), 0) AS bytes FROM files WHERE submission_id IS NULL AND uploaded_at > ?')
    .bind(hoursAgo(PENDING_HOURS))
    .first();
  if (pending.bytes > MAX_PENDING_BYTES) {
    throw new UserError('The uploader is busy right now. Please try again in a little while.', 503);
  }

  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO files (id, kind, name, size, uploaded_at, errors, qsos) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(id, kind, name, text.length, new Date().toISOString(), errors, qsos),
    env.DB.prepare('INSERT INTO file_data (file_id, data) VALUES (?, ?)').bind(id, text),
  ]);
  return { success: true, id, name, errors: errors ? JSON.parse(errors) : [] };
}

async function submit(request, env) {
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
  const email = String(form.email || '').trim();
  const operatorClass = String(form.operatorClass || '');
  const powerClass = String(form.powerClass || '');
  const isActivator = operatorClass !== 'SO';
  // The club callsign, photos and report are for activators only.
  const clubCallsign = isActivator ? String(form.clubCallsign || '').toUpperCase().replace(/\s/g, '') : '';
  const activationReport = isActivator ? String(form.activationReport || '').trim() : '';
  const logIds = Array.isArray(form.logIds) ? form.logIds.map(String) : [];
  const photoIds = isActivator && Array.isArray(form.photoIds) ? form.photoIds.map(String) : [];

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
  const fileIds = [...logIds, ...photoIds];
  if (new Set(fileIds).size !== fileIds.length || !fileIds.every((id) => FILE_ID.test(id))) {
    throw new UserError('The uploaded files could not be matched. Please reload the page and try again.');
  }

  const marks = fileIds.map(() => '?').join(',');
  const [parkRows, settingRows, fileRows] = await env.DB.batch([
    env.DB.prepare('SELECT reference FROM parks'),
    env.DB.prepare('SELECT key, value FROM settings'),
    env.DB
      .prepare(`SELECT id, kind, name, errors, qsos FROM files WHERE submission_id IS NULL AND id IN (${marks})`)
      .bind(...fileIds),
  ]);

  const filesById = new Map(fileRows.results.map((row) => [row.id, row]));
  const logRows = logIds.map((id) => filesById.get(id));
  const photoRows = photoIds.map((id) => filesById.get(id));
  if (logRows.some((row) => !row || row.kind !== 'log') || photoRows.some((row) => !row || row.kind !== 'photo')) {
    throw new UserError(FILES_GONE, 409);
  }

  const parks = new Set(parkRows.results.map((row) => row.reference));
  if (parks.size === 0) throw new Error('The park list is empty; add it on the admin page.');
  const { contestStart, contestEnd } = contestWindow(env, settingRows.results);

  const score = scoreSubmission({
    logs: logRows.map((row) => ({ name: row.name, errors: JSON.parse(row.errors), qsos: JSON.parse(row.qsos) })),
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
  const storedInvalid = score.invalidQsos.slice(0, MAX_STORED_INVALID_QSOS);
  let invalidText = invalidQsosText(storedInvalid);
  if (storedInvalid.length < score.invalidQsos.length) {
    invalidText += `\n\n(${score.invalidQsos.length - storedInvalid.length} more not listed)`;
  }

  // The submission is recorded only if every file is still unclaimed, checked in
  // the same statement, so two submissions can never share an upload.
  const unclaimed = `SELECT COUNT(*) FROM files WHERE submission_id IS NULL AND id IN (${marks})`;
  const [inserted] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO submissions (
        id, submitted_at, callsign, email, club_callsign, operator_class, power_class, total_score,
        cw_qsos, phone_qsos, digital_qsos, total_valid_qsos, qso_points, parks_activated, parks_worked,
        power_multiplier, parks_worked_multiplier, parks_activated_multiplier,
        k5lrk_bonus, multi_park_bonus, photo_report_bonus, total_bonus_points,
        invalid_qso_count, invalid_qsos, file_errors, activation_report
      ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE (${unclaimed}) = ?`,
    ).bind(
      id, new Date().toISOString(), callsign, email, clubCallsign, operatorClass, powerClass, score.totalScore,
      score.cwQsos, score.phoneQsos, score.digitalQsos, score.totalValidQsos, score.qsoPoints,
      score.parksActivatedList.join('\n'), score.parksWorkedList.join('\n'),
      score.powerMultiplier, score.parksWorkedMultiplier, score.parksActivatedMultiplier,
      score.k5lrkBonus ? 1 : 0, score.activatorMultiParkBonus || score.hunterMultiParkBonus ? 1 : 0,
      score.photoReportBonus ? 1 : 0, score.totalBonusPoints,
      score.invalidQsos.length, invalidText, fileErrorsText(score.fileErrors), activationReport,
      ...fileIds, fileIds.length,
    ),
    env.DB.prepare(
      `UPDATE files SET submission_id = ?
       WHERE submission_id IS NULL AND id IN (${marks}) AND EXISTS (SELECT 1 FROM submissions WHERE id = ?)`,
    ).bind(id, ...fileIds, id),
    // Housekeeping: uploads that were never submitted.
    env.DB.prepare(
      'DELETE FROM file_data WHERE file_id IN (SELECT id FROM files WHERE submission_id IS NULL AND uploaded_at < ?)',
    ).bind(hoursAgo(PENDING_HOURS)),
    env.DB.prepare('DELETE FROM files WHERE submission_id IS NULL AND uploaded_at < ?').bind(hoursAgo(PENDING_HOURS)),
  ]);
  if (inserted.meta.changes !== 1) throw new UserError(FILES_GONE, 409);

  return { success: true, message: 'Log files processed successfully', overallScore: score };
}
