// What goes on a station's certificate.

// `results` is the whole year (results.js). Returns null when the station is not in it.
export function certificateFor(results, callsign) {
  const station = results.find((row) => row.callsign.toUpperCase() === callsign);
  if (!station) return null;

  // Equal scores share a place, and the next score takes the next place.
  const betterScores = new Set(
    results.filter((row) => row.operator_class === station.operator_class && row.total_score > station.total_score).map((row) => row.total_score),
  );

  const awards = [];
  if (station.k5lrk_bonus) awards.push('K5LRK Special Event Certificate');
  if (station.parks_activated >= 5) awards.push('Activate 5 Parks Certificate');
  if (station.parks_worked >= 5) awards.push('Work 5 Parks Certificate');
  if (station.multi_park_bonus) awards.push('Multiple Parks Bonus');

  const clubs = new Map();
  for (const row of results) {
    const club = row.club_callsign.toUpperCase();
    if (club) clubs.set(club, (clubs.get(club) || 0) + row.total_score);
  }
  const club = station.club_callsign.toUpperCase();
  const best = Math.max(0, ...clubs.values());
  if (club && clubs.get(club) === best) awards.push(`Club Aggregate Award (${club}) - Score: ${best}`);

  return {
    callsign,
    position: `${ordinal(betterScores.size + 1)} Place`,
    operatorClass: station.operator_class,
    score: station.total_score,
    awards,
  };
}

// 1st, 2nd, 3rd, 4th, 11th, 21st...
export function ordinal(n) {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th';
  return `${n}${suffix}`;
}
