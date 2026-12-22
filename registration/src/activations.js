// The public list of scheduled activations. Email addresses are never shown.

import { csv } from './html.js';
import { currentRegistrations } from './registrations.js';
import { registrationYear } from './year.js';

export const COLUMNS = [
  { name: 'Call', value: (r) => r.callsign },
  { name: 'Name', value: (r) => r.name },
  { name: 'Operating Class', value: (r) => r.operating_class },
  { name: 'Power Class', value: (r) => r.power_class },
  { name: 'Modes', value: (r) => r.modes },
  { name: 'Friday Parks', value: (r) => r.friday },
  { name: 'Saturday Parks', value: (r) => r.saturday },
  { name: 'Sunday Parks', value: (r) => r.sunday },
  { name: 'Comments', value: (r) => r.comments },
];

// Text exactly as people typed it: the page must show it as text, never as HTML.
export async function activationsJson(env) {
  const year = await registrationYear(env);
  const rows = await currentRegistrations(env, year);
  return { year, columns: COLUMNS.map((c) => c.name), rows: rows.map((r) => COLUMNS.map((c) => c.value(r))) };
}

export async function activationsCsv(env) {
  const year = await registrationYear(env);
  return csv(`tspota-activations-${year}.csv`, COLUMNS, await currentRegistrations(env, year));
}
