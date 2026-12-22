// Saving and reading registrations. The log uploader's admin site uses this too.

import { UserError } from './errors.js';
import { registrationYear } from './year.js';

const CALLSIGN = /^[A-Z0-9/]{3,15}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const OPERATING_CLASSES = ['SOTXP', 'MSTXP', 'MMTXP'];
const POWER_CLASSES = ['QRP', 'LOW', 'HIGH'];
const MODES = ['SSB', 'CW', 'Digital'];
export const DAYS = ['Friday', 'Saturday', 'Sunday'];
const MAX_NAME_LENGTH = 100;
const MAX_COMMENTS_LENGTH = 2000;

export async function listParks(env) {
  const { results } = await env.DB.prepare('SELECT reference, name FROM park_details ORDER BY reference').all();
  return results;
}

export async function register(env, form) {
  const callsign = String(form.callsign || '').toUpperCase().replace(/\s/g, '');
  const name = String(form.name || '').trim();
  const email = String(form.email || '').trim();
  const comments = String(form.comments || '').trim();
  const modes = MODES.filter((mode) => Array.isArray(form.modes) && form.modes.includes(mode));

  if (!CALLSIGN.test(callsign)) throw new UserError('Please enter a valid call sign.');
  if (!name || name.length > MAX_NAME_LENGTH) throw new UserError(`Please enter a name of up to ${MAX_NAME_LENGTH} characters.`);
  if (!EMAIL.test(email) || email.length > 254) throw new UserError('Please enter a valid email address.');
  if (!OPERATING_CLASSES.includes(form.operatingClass)) throw new UserError('Please select an operating class.');
  if (!POWER_CLASSES.includes(form.powerClass)) throw new UserError('Please select a power class.');
  if (modes.length === 0) throw new UserError('Please select at least one mode.');
  if (comments.length > MAX_COMMENTS_LENGTH) throw new UserError(`Comments can be up to ${MAX_COMMENTS_LENGTH} characters.`);

  const [parks, year] = await Promise.all([listParks(env), registrationYear(env)]);
  const byDay = readLocations(form.locations, new Map(parks.map((park) => [park.reference, park.name])));

  await insertStatement(env, {
    contest_year: year,
    registered_at: new Date().toISOString(),
    callsign,
    name,
    email,
    operating_class: form.operatingClass,
    power_class: form.powerClass,
    modes: modes.join(', '),
    friday: byDay.Friday.join('; '),
    saturday: byDay.Saturday.join('; '),
    sunday: byDay.Sunday.join('; '),
    comments,
  }).run();
  return { success: true, year };
}

// [{ reference, days: ['Friday', ...] }] to { Friday: ['US-3051 (Name)'], ... }.
function readLocations(locations, parkNames) {
  if (!Array.isArray(locations) || locations.length === 0) throw new UserError('Please select at least one park.');
  const byDay = { Friday: [], Saturday: [], Sunday: [] };
  for (const location of locations) {
    const reference = String(location?.reference || '');
    if (!parkNames.has(reference)) throw new UserError('Please choose each park from the list.');
    const label = `${reference} (${parkNames.get(reference)})`;
    const days = DAYS.filter((day) => Array.isArray(location.days) && location.days.includes(day));
    if (days.length === 0) throw new UserError(`Please select at least one day for ${label}.`);
    for (const day of days) if (!byDay[day].includes(label)) byDay[day].push(label);
  }
  return byDay;
}

// Does nothing when the same registration is already there, so a spreadsheet
// can be imported twice.
export function insertStatement(env, registration) {
  const row = { id: crypto.randomUUID(), ...registration };
  const columns = Object.keys(row);
  return env.DB.prepare(
    `INSERT INTO registrations (${columns.join(', ')}) SELECT ${columns.map(() => '?').join(', ')}
     WHERE NOT EXISTS (SELECT 1 FROM registrations WHERE contest_year = ? AND callsign = ? AND registered_at = ?)`,
  ).bind(...Object.values(row), row.contest_year, row.callsign, row.registered_at);
}

// The newest registration of each station, in the order stations first registered.
export async function currentRegistrations(env, year) {
  const { results } = await env.DB.prepare(
    `SELECT r.*, (SELECT MIN(registered_at) FROM registrations WHERE contest_year = r.contest_year AND callsign = r.callsign) AS first_at
     FROM registrations r
     WHERE r.contest_year = ? AND r.id = (SELECT id FROM registrations WHERE contest_year = r.contest_year AND callsign = r.callsign
       ORDER BY registered_at DESC, rowid DESC LIMIT 1)
     ORDER BY first_at, r.rowid`,
  ).bind(year).all();
  return results;
}
