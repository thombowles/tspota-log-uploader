// One station over the years, for its page on the website. Only open years, so
// nothing here is public before its certificates are.

import { certificateFor, ordinal } from './certificate.js';
import { openYears, yearResults } from './results.js';

// One entry in the 2026 spreadsheet has the same park twice.
const lines = (text) => (text ? [...new Set(text.split('\n'))] : []);
// The Scores page lists the first three.
const QRP_PLACES = 3;

export async function stationYears(env, callsign) {
  const years = await openYears(env);
  const [published, imported, ...results] = await Promise.all([
    env.DB.prepare(
      `SELECT p.contest_year, p.parks_activated, p.parks_worked,
         CASE WHEN p.power_class = 'QRP' THEN 1 + (SELECT COUNT(DISTINCT total_score) FROM published_results
           WHERE contest_year = p.contest_year AND power_class = 'QRP' AND total_score > p.total_score) END AS qrp_place
       FROM published_results p WHERE p.callsign = ?`,
    ).bind(callsign).all(),
    // The spreadsheet's entries; past_results has only the number of parks.
    env.DB.prepare('SELECT contest_year, parks_activated, parks_worked FROM submissions WHERE imported = 1 AND callsign = ?').bind(callsign).all(),
    ...years.map((year) => yearResults(env, year)),
  ]);
  const details = new Map([...imported.results, ...published.results].map((row) => [row.contest_year, row]));
  return years.flatMap((year, i) => {
    const found = certificateFor(results[i], callsign);
    if (!found) return [];
    const { position, operatorClass, score, awards } = found;
    const more = details.get(year);
    return [{
      year, position, operatorClass, score, awards,
      qrpPosition: more?.qrp_place && more.qrp_place <= QRP_PLACES ? `${ordinal(more.qrp_place)} Place` : '',
      parksActivated: lines(more?.parks_activated),
      parksWorked: lines(more?.parks_worked),
    }];
  });
}
