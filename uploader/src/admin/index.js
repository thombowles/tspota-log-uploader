// Admin pages, for people who are signed in (signin.js).
//
//   GET  /admin/signin..., POST /admin/signout                         signin.js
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
//   GET  /admin/results                publish a year's results       results.js
//   POST /admin/results/publish, /admin/results/withdraw, /admin/submission/:id/count
//   GET  /admin/support, POST /admin/support  a pasted email: records and a draft reply  support.js
//   GET  /admin/activity               uploads, errors, score changes   activity.js
//   GET  /admin/settings               contest dates and park list      settings.js
//   POST /admin/settings, /admin/parks, /admin/parks/update
//   GET  /admin/admins, POST /admin/admins  who can sign in            admins.js
//   GET  /admin/backups[/:name]         nightly copies                   backups.js
//
// Lists take ?year=; without it they show the contest the dates are set for.

import { activityPage } from './activity.js';
import { adminsPage, saveAdmins } from './admins.js';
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
  countEntry, publishResults, resultsPage, withdrawResults,
} from './results.js';
import {
  saveParks, saveSettings, settingsPage, updateParksNow,
} from './settings.js';
import { supportAnswer, supportPage } from './support.js';
import { signIn } from './signin.js';

export async function handleAdmin(request, workerEnv, url) {
  const { admin, response } = await signIn(request, workerEnv, url);
  if (!admin) return response;
  // The pages show who is signed in.
  const env = { ...workerEnv, admin };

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
    if (section === 'results') return resultsPage(env, url);
    if (section === 'photos') return photosPage(env, url);
    if (section === 'support') return supportPage(env, url);
    if (section === 'activity') return activityPage(env, url);
    if (section === 'backups') return id ? backupDownload(env, id) : backupsPage(env, url);
    if (section === 'admins') return adminsPage(env, url);
    if (section === 'settings') return settingsPage(env, url);
  }
  if (request.method === 'POST') {
    // The browser sends the sign-in along by itself, so make sure the form
    // was posted from this site and not from a page somewhere else.
    if (request.headers.get('origin') !== url.origin) return new Response('Forbidden', { status: 403 });
    const form = await request.formData();
    if (section === 'support') return supportAnswer(env, url, form);
    if (section === 'admins') return saveAdmins(env, form);
    if (section === 'settings') return saveSettings(env, form);
    if (section === 'parks') return id === 'update' ? updateParksNow(env) : saveParks(env, form);
    if (section === 'registrations' && id === 'remove') return removeRegistration(env, form);
    if (section === 'registrations' && id === 'import') return importRegistrations(env, form);
    if (section === 'certificates' && id === 'year') return setCertificateYear(env, form);
    if (section === 'certificates' && id === 'import') return importResults(env, form);
    if (section === 'results' && id === 'publish') return publishResults(env, form);
    if (section === 'results' && id === 'withdraw') return withdrawResults(env, form);
    if (section === 'submission' && action === 'count') return countEntry(env, id);
    if (section === 'photos' && id) return reviewPhoto(env, form, id);
    if (section === 'submission' && action === 'rescore') return saveRescore(env, id);
  }
  return new Response('Not found', { status: 404 });
}
