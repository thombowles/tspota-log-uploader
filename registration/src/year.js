// Which contest a registration is for. The contest dates are the ones set on
// the log uploader's admin page, which shares this database.

// After a contest its list stays up this long, then the next year's begins.
const KEEP_DAYS = 60;

export async function registrationYear(env, now = Date.now()) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'contest_end'").first();
  return yearFor(row?.value || env.CONTEST_END_UTC, now);
}

// The dates may still be last year's when registration opens, so this moves on
// by itself: the year of the first contest, counting from the dates given,
// that is not yet more than KEEP_DAYS past.
export function yearFor(contestEnd, now) {
  const match = String(contestEnd).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) throw new Error('The contest dates are not set correctly.');
  let year = Number(match[1]);
  while (Date.UTC(year, match[2] - 1, Number(match[3]) + KEEP_DAYS) < now) year++;
  return year;
}
