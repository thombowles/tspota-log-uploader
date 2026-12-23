// Final results: ranking them, and the published years for the website.
//
//   GET /results.json   every published year, newest first, in the shape of
//                       site/src/_data/scores.json, which has 2023 to 2026
//
// Only what an admin published is ever public (admin/results.js), and never an
// email address.

// As on the website's Scores page.
export const CATEGORIES = [
  ['SO', 'Single Operator (Hunter)'],
  ['SOTXP', 'Single Operator Texas Activator'],
  ['MMTXP', 'Multi-Op Multi-Transmitter Texas Activator'],
  ['MSTXP', 'Multi-Op Single Transmitter Texas Activator'],
];
const TOP_PLACES = 3;

// Adds `place` to each row, best score first. Equal scores share a place, and
// the next score takes the next place, as on the certificates.
export function ranked(rows) {
  let place = 0;
  let last = null;
  return [...rows].sort((a, b) => b.total_score - a.total_score || (a.callsign < b.callsign ? -1 : 1)).map((row) => {
    if (row.total_score !== last) place++;
    last = row.total_score;
    return { ...row, place };
  });
}

// [{ category, rows }] for each class with entries, then QRP across all of them.
export function rankedGroups(rows) {
  const classes = CATEGORIES.map(([id, category]) => ({ category, rows: ranked(rows.filter((row) => row.operator_class === id)) }));
  const qrp = { category: 'Top QRP Scores', rows: ranked(rows.filter((row) => row.power_class === 'QRP')), qrp: true };
  return [...classes, qrp].filter((group) => group.rows.length > 0);
}

const ordinal = (place) => `${place}${['th', 'st', 'nd', 'rd'][place]}`; // up to third

function season(year, rows) {
  const groups = rankedGroups(rows);
  return {
    year,
    certificates: true,
    top: groups.map(({ category, rows: all }) => ({
      category,
      results: all.filter((row) => row.place <= TOP_PLACES).map((row) => ({ place: ordinal(row.place), call: row.callsign, score: row.total_score })),
    })),
    all: groups.filter((group) => !group.qrp).map(({ category, rows: all }) => ({
      category, results: all.map((row) => ({ call: row.callsign, score: row.total_score })),
    })),
  };
}

export async function resultsFeed(env) {
  const { results } = await env.DB.prepare(
    'SELECT contest_year, callsign, operator_class, power_class, total_score FROM published_results ORDER BY contest_year DESC',
  ).all();
  const seasons = [...Map.groupBy(results, (row) => row.contest_year)].map(([year, rows]) => season(year, rows));
  return new Response(JSON.stringify({ seasons }), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      // Short, so that taking results back works soon.
      'cache-control': 'public, max-age=60',
      'access-control-allow-origin': '*',
    },
  });
}
