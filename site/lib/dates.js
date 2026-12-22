// Every date shown on the site is worked out from the two UTC times in
// src/_data/contest.json, so the Texas and UTC versions cannot disagree.

const format = (iso, timeZone, options) =>
  new Intl.DateTimeFormat("en-US", { timeZone, ...options }).format(new Date(iso));

const TEXAS = "America/Chicago";

// "Friday, April 16"
export const central = (iso) => format(iso, TEXAS, { weekday: "long", month: "long", day: "numeric" });

// "7:00 PM CDT"
const centralTime = (iso) =>
  format(iso, TEXAS, { hour: "numeric", minute: "2-digit", timeZoneName: "short" }).replace(/\u202f/g, " ");

// "00:00"
const utcTime = (iso) => format(iso, "UTC", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

const longDate = (iso, timeZone) => format(iso, timeZone, { dateStyle: "full" });

function moment(iso) {
  const weekday = format(iso, "UTC", { weekday: "long" });
  const monthDay = format(iso, "UTC", { month: "numeric", day: "numeric" });
  return {
    date: central(iso),
    time: centralTime(iso),
    utc: `${weekday} ${monthDay} ${utcTime(iso)} UTC`,
    // "Friday, April 16, 2027 at 7:00 PM CDT (Saturday, April 17, 2027 at 00:00 UTC)"
    full: `${longDate(iso, TEXAS)} at ${centralTime(iso)} (${longDate(iso, "UTC")} at ${utcTime(iso)} UTC)`,
  };
}

export const contestDates = (contest) => ({
  start: moment(contest.startUtc),
  end: moment(contest.endUtc),
  // "April 30, 2027"
  deadline: `${contest.logDeadline}, ${contest.year}`,
  // "December 22, 2026"
  rulesLastModified: format(contest.rulesLastModified, "UTC", { dateStyle: "long" }),
  // "April 16–18, 2027"
  range: new Intl.DateTimeFormat("en-US", { timeZone: TEXAS, dateStyle: "long" })
    .formatRange(new Date(contest.startUtc), new Date(contest.endUtc)).replace(/\s–\s/, "–"),
});

// The end of the log deadline day in Texas, as UTC. The deadline is written as
// people read it ("April 30"), and Texas is on daylight time then.
export const logDeadlineUtc = (contest) =>
  new Date(`${contest.logDeadline}, ${contest.year} 23:59:59 GMT-0500`).toISOString();
