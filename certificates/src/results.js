// A year's results, one row per station, from whichever table holds them:
//   { callsign, club_callsign, operator_class, total_score, parks_activated,
//     parks_worked, k5lrk_bonus, multi_park_bonus }
// parks_activated and parks_worked are counts.

const COLUMNS = 'callsign, club_callsign, operator_class, total_score, k5lrk_bonus, multi_park_bonus';
// How many parks are in a list with one per line.
const count = (column) => `CASE WHEN ${column} = '' THEN 0 ELSE length(${column}) - length(replace(${column}, char(10), '')) + 1 END`;

export async function yearResults(env, year) {
  const [past, uploaded] = await env.DB.batch([
    env.DB.prepare(`SELECT ${COLUMNS}, parks_activated, parks_worked FROM past_results WHERE contest_year = ? ORDER BY id`).bind(year),
    // The newest submission from each station is the one that counts.
    env.DB.prepare(
      `SELECT ${COLUMNS}, ${count('parks_activated')} AS parks_activated, ${count('parks_worked')} AS parks_worked
       FROM submissions s WHERE contest_year = ? AND id = (SELECT id FROM submissions
         WHERE contest_year = s.contest_year AND callsign = s.callsign ORDER BY submitted_at DESC, rowid DESC LIMIT 1)`,
    ).bind(year),
  ]);
  return past.results.length > 0 ? past.results : uploaded.results;
}

export async function openYears(env) {
  const { results } = await env.DB.prepare('SELECT contest_year AS year FROM certificate_years ORDER BY contest_year DESC').all();
  return results.map((row) => row.year);
}
