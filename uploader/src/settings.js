// Contest dates: set on the admin page (settings table), else the defaults in wrangler.jsonc.

export function contestWindow(env, settingRows) {
  const settings = Object.fromEntries(settingRows.map((row) => [row.key, row.value]));
  const start = settings.contest_start || env.CONTEST_START_UTC;
  const end = settings.contest_end || env.CONTEST_END_UTC;
  const contestStart = parseUtc(start);
  const contestEnd = parseUtc(end);
  if (Number.isNaN(contestStart) || Number.isNaN(contestEnd)) throw new Error('The contest dates are not set correctly.');
  return { contestStart, contestEnd, start, end, year: new Date(contestStart).getUTCFullYear() };
}

// "2026-04-18 00:00:00" or "2026-04-18T00:00:00Z", always read as UTC.
export function parseUtc(value) {
  const match = String(value || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?Z?$/);
  if (!match) return NaN;
  const [, y, mo, d, h, mi, s] = match;
  return Date.UTC(+y, +mo - 1, +d, +h, +mi, +(s || 0));
}
