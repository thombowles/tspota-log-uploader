// The activity log shown at /admin/activity.

const KEEP_DAYS = 90;
// The endpoints are open to anyone, so stop recording problems past this many
// an hour rather than let a script fill the database.
const MAX_PER_HOUR = 500;
// Browsers' own reports are counted apart, so a flood of them cannot crowd out
// what the Worker itself saw.
const MAX_BROWSER_REPORTS_PER_HOUR = 100;

const ago = (ms) => new Date(Date.now() - ms).toISOString();

// kind: submitted | upload-failed | submit-failed | server-error | browser-error | rescored | backup-failed
//   | signed-in | signin-refused | admins-changed | results-published | results-withdrawn | entry-chosen
export function eventStatement(env, { kind, callsign = '', fileName = '', message }) {
  const fromBrowser = kind === 'browser-error';
  // Only admins can cause these, so a flood of others must not hide them.
  const always = ['admins-changed', 'results-published', 'results-withdrawn', 'entry-chosen'].includes(kind);
  return env.DB.prepare(
    `INSERT INTO events (at, kind, callsign, file_name, message)
     SELECT ?, ?, ?, ?, ? WHERE ${always ? '1 OR ' : ''}(SELECT COUNT(*) FROM events WHERE at > ? AND kind ${fromBrowser ? '=' : '!='} 'browser-error')
       < ${fromBrowser ? MAX_BROWSER_REPORTS_PER_HOUR : MAX_PER_HOUR}`,
  ).bind(
    new Date().toISOString(), kind, cleanCallsign(callsign), String(fileName).slice(0, 200),
    String(message).slice(0, 500), ago(3600_000),
  );
}

export function pruneEventsStatement(env) {
  return env.DB.prepare('DELETE FROM events WHERE at < ?').bind(ago(KEEP_DAYS * 86_400_000));
}

// Recording a problem must never turn into a second problem.
export async function recordEvent(env, event) {
  try {
    await eventStatement(env, event).run();
  } catch (error) {
    console.error('Could not record event', error);
  }
}

export function cleanCallsign(value) {
  return String(value || '').toUpperCase().replace(/\s/g, '').slice(0, 15);
}
