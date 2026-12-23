// The contest and its log deadline, for people's own calendars.

const stamp = (iso) => new Date(iso).toISOString().replace(/[-:]|\.\d+/g, "");

const day = (date) => date.toISOString().slice(0, 10).replaceAll("-", "");

const about = (contest, site) =>
  `Activate a Texas state park, or work the parks from home. Logs are due ${contest.logDeadline}, ${contest.year}.\n\nRules and registration: ${site.url}`;

const escape = (text) => text.replace(/[\\;,]/g, "\\$&").replace(/\n/g, "\\n");

// The format allows 75 bytes a line. A longer one goes on after a space.
function fold(line) {
  const lines = [""];
  for (const char of line) {
    if (Buffer.byteLength(lines.at(-1) + char) > 75) lines.push(" ");
    lines[lines.length - 1] += char;
  }
  return lines.join("\r\n");
}

// An iCalendar file (RFC 5545), for Apple Calendar, Outlook and most others.
export function calendarFile(contest, site) {
  const deadline = new Date(`${contest.logDeadline}, ${contest.year} UTC`);
  const dayAfter = new Date(deadline.getTime() + 86_400_000);
  // The same UIDs every time, so adding the file again updates the events.
  const event = (id, fields) => [
    "BEGIN:VEVENT",
    `UID:${id}-${contest.year}@tspota.org`,
    `DTSTAMP:${stamp(contest.rulesLastModified)}`,
    ...fields,
    "END:VEVENT",
  ];
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//TSPOTA//tspota.org//EN",
    ...event("contest", [
      `DTSTART:${stamp(contest.startUtc)}`,
      `DTEND:${stamp(contest.endUtc)}`,
      `SUMMARY:${escape(`${site.title} (TSPOTA)`)}`,
      "LOCATION:Texas state parks",
      `DESCRIPTION:${escape(about(contest, site))}`,
      `URL:${site.url}`,
    ]),
    ...event("logs-due", [
      `DTSTART;VALUE=DATE:${day(deadline)}`,
      `DTEND;VALUE=DATE:${day(dayAfter)}`,
      "SUMMARY:TSPOTA logs due",
      `DESCRIPTION:${escape(`Upload your log: ${site.url}/log-upload/`)}`,
      "TRANSP:TRANSPARENT",
    ]),
    "END:VCALENDAR",
  ].map((line) => `${fold(line)}\r\n`).join("");
}

// Opens Google Calendar with the contest filled in.
export const googleCalendarLink = (contest, site) =>
  `https://calendar.google.com/calendar/render?${new URLSearchParams({
    action: "TEMPLATE",
    text: `${site.title} (TSPOTA)`,
    dates: `${stamp(contest.startUtc)}/${stamp(contest.endUtc)}`,
    location: "Texas state parks",
    details: about(contest, site),
  })}`;
