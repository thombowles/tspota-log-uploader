// Admin pages, behind HTTP Basic auth (any user name; password = ADMIN_PASSWORD secret).
//
//   GET  /admin                        overview                         overview.js
//   GET  /admin/find?q=                everything about a station       find.js
//   GET  /admin/entries                standings                        entries.js
//   GET  /admin/export.csv             one row per station, same columns as the Apps Script sheet
//   GET  /admin/submission/:id         one submission in full
//   GET  /admin/submission/:id/qsos    every QSO in it and why it did or did not count
//   GET  /admin/submission/:id/check   JSON: its score under the current rules
//   POST /admin/submission/:id/rescore save that score
//   GET  /admin/file/:id               a stored log or photo
//   GET  /admin/registrations[/export.csv]                             registrations.js
//   POST /admin/registrations/remove, /admin/registrations/import
//   GET  /admin/reports[/:name[.csv]]  reports                          reports.js
//   GET  /admin/photos                 photo review                     photos.js
//   POST /admin/photos/:id             publish, skip or take down a photo
//   GET  /admin/certificates           years with certificates          certificates.js
//   POST /admin/certificates/year, /admin/certificates/import
//   GET  /admin/activity               uploads, errors, score changes   activity.js
//   GET  /admin/settings               contest dates and park list      settings.js
//   POST /admin/settings, /admin/parks, /admin/parks/update
//   GET  /admin/backups[/:name]         nightly copies                   backups.js
//
// Lists take ?year=; without it they show the contest the dates are set for.

import { activityPage } from './activity.js';
import { backupDownload, backupsPage } from './backups.js';
import { certificatesPage, importResults, setCertificateYear } from './certificates.js';
import {
  checkJson, entriesPage, exportCsv, fileDownload, qsosPage, saveRescore, submissionPage,
} from './entries.js';
import { findPage } from './find.js';
import { overviewPage } from './overview.js';
import { photosPage, reviewPhoto } from './photos.js';
import {
  exportRegistrations, importRegistrations, registrationsPage, removeRegistration,
} from './registrations.js';
import { reportsPage } from './reports.js';
import {
  saveParks, saveSettings, settingsPage, updateParksNow,
} from './settings.js';
import { tooMany, withinLimit, WRONG_PASSWORD_COST } from '../limits.js';

export async function handleAdmin(request, env, url) {
  if (!env.ADMIN_PASSWORD) {
    return new Response('Set the ADMIN_PASSWORD secret to use the admin page.', { status: 503 });
  }
  // Counted before the answer is given, so once guesses have used up the limit
  // even the right password is refused for a minute.
  const authorized = await isAuthorized(request, env.ADMIN_PASSWORD);
  if (request.headers.has('authorization')
    && !(await withinLimit(env.ADMIN_LIMIT, request, 'admin', authorized ? 1 : WRONG_PASSWORD_COST))) return tooMany();
  if (!authorized) {
    return new Response('Password required.', {
      status: 401,
      headers: { 'www-authenticate': 'Basic realm="TSPOTA admin", charset="UTF-8"' },
    });
  }

  const [, , section = '', id = '', action = ''] = url.pathname.replace(/\/+$/, '').split('/');
  if (request.method === 'GET') {
    if (section === '') return overviewPage(env, url);
    if (section === 'find') return findPage(env, url);
    if (section === 'entries') return entriesPage(env, url);
    if (section === 'registrations' && id === '') return registrationsPage(env, url);
    if (section === 'registrations' && id === 'export.csv') return exportRegistrations(env, url);
    if (section === 'certificates') return certificatesPage(env, url);
    if (section === 'export.csv') return exportCsv(env, url);
    if (section === 'submission' && action === '') return submissionPage(env, url, id);
    if (section === 'submission' && action === 'qsos') return qsosPage(env, url, id);
    if (section === 'submission' && action === 'check') return checkJson(env, id);
    if (section === 'file') return fileDownload(env, id);
    if (section === 'reports') return reportsPage(env, url, id);
    if (section === 'photos') return photosPage(env, url);
    if (section === 'activity') return activityPage(env, url);
    if (section === 'backups') return id ? backupDownload(env, id) : backupsPage(env, url);
    if (section === 'settings') return settingsPage(env, url);
  }
  if (request.method === 'POST') {
    // Basic auth is sent by the browser automatically, so make sure the form
    // was posted from this site and not from a page somewhere else.
    if (request.headers.get('origin') !== url.origin) return new Response('Forbidden', { status: 403 });
    const form = await request.formData();
    if (section === 'settings') return saveSettings(env, form);
    if (section === 'parks') return id === 'update' ? updateParksNow(env) : saveParks(env, form);
    if (section === 'registrations' && id === 'remove') return removeRegistration(env, form);
    if (section === 'registrations' && id === 'import') return importRegistrations(env, form);
    if (section === 'certificates' && id === 'year') return setCertificateYear(env, form);
    if (section === 'certificates' && id === 'import') return importResults(env, form);
    if (section === 'photos' && id) return reviewPhoto(env, form, id);
    if (section === 'submission' && action === 'rescore') return saveRescore(env, id);
  }
  return new Response('Not found', { status: 404 });
}

async function isAuthorized(request, password) {
  const header = request.headers.get('authorization') || '';
  if (!header.startsWith('Basic ')) return false;
  let given;
  try {
    given = atob(header.slice(6));
  } catch {
    return false;
  }
  given = given.slice(given.indexOf(':') + 1);
  // Compare digests so the comparison takes the same time whatever was sent.
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(given)),
    crypto.subtle.digest('SHA-256', encoder.encode(password)),
  ]);
  const left = new Uint8Array(a);
  const right = new Uint8Array(b);
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i];
  return difference === 0;
}
