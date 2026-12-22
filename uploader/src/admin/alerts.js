// What needs a person's attention: listed on the Overview, counted in the menu.

import { backupStatus } from '../backup.js';
import { HAS_PERMISSION, IS_LATEST_PHOTO_ENTRY } from '../photos.js';
import { contestWindow } from '../settings.js';
import { registrationYear } from '../../../registration/src/year.js';

// Someone who gave up two weeks ago is not coming back for an answer.
const FAILURE_DAYS = 14;
// A night can be missed without anybody having to act.
const BACKUP_LATE_MS = 50 * 3600_000;

export async function getAlerts(env, now = Date.now()) {
  const [settings, parks, photos, failures, update] = await env.DB.batch([
    env.DB.prepare('SELECT key, value FROM settings'),
    env.DB.prepare('SELECT COUNT(*) AS n FROM parks'),
    env.DB.prepare(
      `SELECT s.contest_year AS year, COUNT(*) AS n, COUNT(DISTINCT s.callsign) AS stations
       FROM files f JOIN submissions s ON s.id = f.submission_id
       WHERE f.kind = 'photo' AND f.photo_status IS NULL AND ${HAS_PERMISSION} AND ${IS_LATEST_PHOTO_ENTRY}
       GROUP BY s.contest_year ORDER BY s.contest_year DESC`,
    ),
    // The latest failure of each station that has not sent an entry since.
    env.DB.prepare(
      `SELECT e.callsign, e.file_name, e.message, MAX(e.at) AS at FROM events e
       WHERE e.at > ? AND e.callsign != '' AND e.kind IN ('upload-failed', 'submit-failed', 'server-error', 'browser-error')
         AND NOT EXISTS (SELECT 1 FROM submissions s WHERE s.callsign = e.callsign AND s.submitted_at > e.at)
       GROUP BY e.callsign ORDER BY MAX(e.at) DESC LIMIT 100`,
    ).bind(new Date(now - FAILURE_DAYS * 86_400_000).toISOString()),
    env.DB.prepare('SELECT at, kind, message FROM park_updates ORDER BY id DESC LIMIT 1'),
  ]);

  let contestYear = null;
  let nextYear = null;
  try {
    contestYear = contestWindow(env, settings.results).year;
    nextYear = await registrationYear(env, now);
  } catch {
    // The dates cannot be read: contestYear stays null.
  }
  const parkUpdate = update.results[0] || null;
  const alerts = {
    contestYear,
    nextYear,
    datesWrong: contestYear === null || contestYear !== nextYear,
    parks: parks.results[0].n,
    parkUpdate,
    parkUpdateFailed: parkUpdate?.kind === 'failed',
    photos: photos.results,
    failures: failures.results,
  };
  return {
    ...alerts,
    counts: {
      photos: photos.results.reduce((sum, { n }) => sum + n, 0),
      activity: failures.results.length,
      settings: [alerts.datesWrong, alerts.parks === 0, alerts.parkUpdateFailed].filter(Boolean).length,
    },
  };
}

// `days` comes from backupStatus.
export const backupIsLate = (days, now = Date.now()) => days.length === 0 || now - Date.parse(days[0].finished) > BACKUP_LATE_MS;

// Asked only on the Overview, as it reads the backup storage.
export async function lastBackup(env) {
  if (!env.BACKUPS) return { late: true, finished: null };
  const { days } = await backupStatus(env);
  return { late: backupIsLate(days), finished: days[0]?.finished || null };
}
