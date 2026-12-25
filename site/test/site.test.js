// Run with `npm test`, which builds the site first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { calendarFile, googleCalendarLink } from "../lib/calendar.js";
import { pathToFileURL } from "node:url";
import { contestDates, logDeadlineUtc } from "../lib/dates.js";
import { texasShapes } from "../lib/texas.js";

const root = new URL("..", import.meta.url).pathname;
const out = join(root, "_site");
const data = (name) => JSON.parse(readFileSync(join(root, "src/_data", `${name}.json`), "utf8"));
const contest = data("contest");

test("dates are shown in Texas time and UTC", () => {
  const dates = contestDates({
    year: 2027, startUtc: "2027-04-17T00:00:00Z", endUtc: "2027-04-19T00:00:00Z", logDeadline: "April 30", rulesLastModified: "2026-12-22",
  });
  assert.deepEqual(dates.start, {
    date: "Friday, April 16", time: "7:00 PM CDT", utc: "Saturday 4/17 00:00 UTC",
    full: "Friday, April 16, 2027 at 7:00 PM CDT (Saturday, April 17, 2027 at 00:00 UTC)",
  });
  assert.deepEqual(dates.end, {
    date: "Sunday, April 18", time: "7:00 PM CDT", utc: "Monday 4/19 00:00 UTC",
    full: "Sunday, April 18, 2027 at 7:00 PM CDT (Monday, April 19, 2027 at 00:00 UTC)",
  });
  assert.equal(dates.range, "April 16–18, 2027");
  assert.equal(dates.deadline, "April 30, 2027");
  assert.equal(dates.rulesLastModified, "December 22, 2026");
});

test("the log deadline is the end of that day in Texas, after the contest", () => {
  assert.equal(logDeadlineUtc({ year: 2027, logDeadline: "April 30" }), "2027-05-01T04:59:59.000Z");
  assert.ok(logDeadlineUtc(contest) > new Date(contest.endUtc).toISOString());
});

test("calendars get the contest and the log deadline", () => {
  const site = { title: "Texas State Parks on the Air", url: "https://example.org" };
  const file = readFileSync(join(out, "tspota.ics"), "utf8");
  assert.equal(file, calendarFile(contest, data("site")));
  for (const line of file.split("\r\n")) {
    assert.doesNotMatch(line, /\n/);
    assert.ok(Buffer.byteLength(line) <= 75, line);
  }

  const year = { year: 2027, startUtc: "2027-04-17T00:00:00Z", endUtc: "2027-04-19T00:00:00Z", logDeadline: "April 30", rulesLastModified: "2026-12-22" };
  const lines = calendarFile(year, site).replace(/\r\n /g, "").split("\r\n");
  for (const line of [
    "DTSTART:20270417T000000Z", "DTEND:20270419T000000Z",
    "DTSTART;VALUE=DATE:20270430", "DTEND;VALUE=DATE:20270501",
    "DESCRIPTION:Activate a Texas state park\\, or work the parks from home. Logs are due April 30\\, 2027.\\n\\nRules and registration: https://example.org",
  ]) assert.ok(lines.includes(line), line);
  assert.equal(new URL(googleCalendarLink(year, site)).searchParams.get("dates"), "20270417T000000Z/20270419T000000Z");
});

test("every page in a menu entry shows the entry's pages, with its own marked", () => {
  for (const { pages } of data("nav").filter((item) => item.pages)) {
    for (const { url } of pages) {
      const tabs = readFileSync(join(out, url, "index.html"), "utf8").match(/<nav class="tabs".*?<\/nav>/s)[0];
      for (const page of pages) assert.ok(tabs.includes(`href="${page.url}"`));
      assert.deepEqual([...tabs.matchAll(/href="([^"]*)" aria-current="page"/g)].map(([, link]) => link), [url]);
    }
  }
});

// Easter Sunday as [month, day] (Gregorian calendar).
function easter(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return [Math.floor(n / 31), (n % 31) + 1];
}

// The About page's rule: third weekend of April, or the second when Easter
// falls on the third. "Third weekend" is taken as the one with the third Saturday.
test("the contest is on the weekend the About page promises", () => {
  const firstSaturday = 7 - new Date(Date.UTC(contest.year, 3, 1)).getUTCDay();
  let saturday = firstSaturday + 14;
  const [month, day] = easter(contest.year);
  if (month === 4 && day === saturday + 1) saturday -= 7;
  assert.equal(new Date(contest.startUtc).getTime(), Date.UTC(contest.year, 3, saturday));
  assert.equal(new Date(contest.endUtc).getTime(), Date.UTC(contest.year, 3, saturday + 2));
});

test("park references are well formed and unique", () => {
  const refs = data("parks").map((park) => park.ref);
  assert.equal(new Set(refs).size, refs.length);
  for (const ref of refs) assert.match(ref, /^US-\d{4,5}$/);
});

test("every park is on the map, inside Texas", () => {
  const { type, coordinates } = texasShapes().texas;
  const outlines = (type === "Polygon" ? [coordinates] : coordinates).map(([outline]) => outline);
  const inside = (outline, { lon, lat }) => outline.reduce((within, [x, y], i) => {
    const [x2, y2] = outline.at(i - 1);
    return (y > lat) !== (y2 > lat) && lon < ((x2 - x) * (lat - y)) / (y2 - y) + x ? !within : within;
  }, false);
  const outsideTexas = data("parks").filter((park) => !outlines.some((outline) => inside(outline, park)));
  assert.deepEqual(outsideTexas.map((park) => park.ref), []);
  const places = data("parks").map((park) => `${park.lat},${park.lon}`);
  assert.equal(new Set(places).size, places.length);
});

test("every internal link and image leads somewhere", () => {
  const pages = readdirSync(out, { recursive: true }).filter((file) => file.endsWith(".html"));
  assert.ok(pages.length >= 11);
  const read = (file) => readFileSync(join(out, file), "utf8");
  const broken = [];
  for (const page of pages) {
    const inSrcsets = [...read(page).matchAll(/srcset="([^"]*)"/g)].flatMap(([, set]) => set.split(", ").map((part) => ["", part.split(" ")[0]]));
    for (const [, link] of [...read(page).matchAll(/(?:href|src)="([/#][^"]*)"/g), ...inSrcsets]) {
      // Station pages are made by worker/index.js; see station.test.js.
      if (/^\/stations\/[A-Z0-9]/.test(link)) continue;
      const [path, id] = link.split("#");
      const target = path === "" ? page : path.endsWith("/") ? join(path, "index.html") : path;
      if (!existsSync(join(out, target))) broken.push(`${page}: ${link}`);
      else if (id && !read(target).includes(`id="${id}"`)) broken.push(`${page}: ${link}`);
    }
  }
  assert.deepEqual(broken, []);
});

test("styles and scripts are at addresses that change with their contents", () => {
  const home = readFileSync(join(out, "index.html"), "utf8");
  const [, folder] = home.match(/"\/assets\/(v-[0-9a-f]{10})\/style\.css"/);
  assert.doesNotMatch(home, /"\/assets\/[\w-]+\.(css|js)"/);
  const headers = readFileSync(join(out, "_headers"), "utf8");
  assert.ok(headers.includes(`/assets/${folder}/*\n  Cache-Control: public, max-age=31536000, immutable`));
  // Cloudflare refuses longer lines.
  for (const line of headers.split("\n")) assert.ok(line.length <= 2000);
});

test("pages may reach every service in site.json", () => {
  const headers = readFileSync(join(out, "_headers"), "utf8");
  const connect = headers.match(/connect-src ([^;]*)/)[1];
  const { uploaderUrl, registrationUrl, certificatesUrl } = data("site");
  for (const address of [uploaderUrl, registrationUrl, certificatesUrl]) assert.ok(connect.includes(address));
});

// Check my log runs in the visitor's browser, on the uploader's own code.
const built = (name) => {
  const folder = readdirSync(join(out, "assets")).find((entry) => /^v-[0-9a-f]{10}$/.test(entry));
  return import(pathToFileURL(join(out, "assets", folder, name)));
};
const golden = JSON.parse(readFileSync(join(root, "../uploader/test/fixtures/golden.json"), "utf8"));
const goldenRules = {
  year: 2030, contestStart: Date.UTC(2030, 3, 13), contestEnd: Date.UTC(2030, 3, 14, 23, 59, 59), hostCallsign: "K5LRK", parks: golden.parks,
};

test("a check gives exactly the uploader's score", async () => {
  const { checkTexts } = await built("log-check.js");
  const { readLog, scoreSubmission } = await import("../../uploader/src/scoring.js");
  for (const { name, form, photos, files } of golden.cases) {
    const entry = { ...form, hasPhoto: photos > 0 };
    const { score, otherDates } = checkTexts(goldenRules, entry, files);
    if (otherDates) continue; // Nothing from the contest: see the next test.
    assert.deepEqual(score, scoreSubmission({
      ...entry, ...goldenRules, parks: new Set(golden.parks), logs: files.map((file) => readLog(file.name, file.text)),
    }), name);
  }
});

test("a log from another year is checked without its dates", async () => {
  const { checkTexts } = await built("log-check.js");
  const entry = { callsign: "K5AAA", operatorClass: "SO", powerClass: "LOW" };
  const qso = (date, call, park) => `<CALL:5>${call} <STATION_CALLSIGN:5>K5AAA <BAND:3>20M <MODE:3>SSB <QSO_DATE:8>${date} <TIME_ON:4>1500 ${park}<EOR>`;
  const old = `<EOH>${qso("20290414", "W5AAA", "<SIG_INFO:7>US-3001")}${qso("20290415", "W5AAB", "")}`;
  const before = checkTexts(goldenRules, entry, [{ name: "old.adi", text: old }]);
  assert.deepEqual(before.otherDates, [Date.UTC(2029, 3, 14, 15), Date.UTC(2029, 3, 15, 15)]);
  assert.equal(before.score.totalValidQsos, 1);
  assert.deepEqual(before.score.invalidQsos.map((one) => one.errors), [["Missing park info in sig_info, APP_N1MM_EXCHANGE1, or comment"]]);
  // One QSO from the contest is enough for the dates to matter.
  const mixed = checkTexts(goldenRules, entry, [{ name: "mixed.adi", text: old + qso("20300413", "W5AAC", "<SIG_INFO:7>US-3001") }]);
  assert.equal(mixed.otherDates, null);
  assert.equal(mixed.score.totalValidQsos, 1);
});

test("a check notices the park an entrant was in", async () => {
  const { checkTexts } = await built("log-check.js");
  const text = "<EOH><CALL:5>W5AAA <BAND:3>20M <MODE:3>SSB <QSO_DATE:8>20300413 <TIME_ON:4>1500 <MY_SIG_INFO:7>us-3002 <EOR>";
  const { ownParks } = checkTexts(goldenRules, { callsign: "K5AAA", operatorClass: "SO", powerClass: "LOW" }, [{ name: "a.adi", text }]);
  assert.deepEqual([...ownParks], [["US-3002", 1]]);
});

test("only a log with something to fix asks for attention", async () => {
  const { checkTexts, needsAttention } = await built("log-check.js");
  const qso = (call, extra = "<MODE:3>SSB <SIG_INFO:7>US-3001 ") => `<CALL:5>${call} <STATION_CALLSIGN:5>K5AAA <BAND:3>20M <QSO_DATE:8>20300413 <TIME_ON:4>1500 ${extra}<EOR>`;
  const check = (...qsos) => needsAttention(checkTexts(goldenRules, { callsign: "K5AAA", operatorClass: "SO", powerClass: "LOW" }, [{ name: "a.adi", text: `<EOH>${qsos.join("")}` }]));
  assert.equal(check(qso("W5AAA")), false);
  assert.equal(check(qso("W5AAA"), qso("W5AAA")), false); // A duplicate is nothing to fix.
  assert.equal(check(qso("W5AAA"), qso("W5AAB", "<MODE:3>SSB ")), true);
  assert.equal(check(qso("W5AAA"), qso("W5AAB", "<SIG_INFO:7>US-3001 ")), true); // No mode, no points.
  assert.equal(check(qso("W5AAA").replace("20300413", "20290413")), true);
  assert.equal(check(), true);
});

test("every color has a dark version, apart from the logo's", () => {
  const names = (file) => {
    const rule = readFileSync(join(root, "src/assets", file), "utf8").match(/:root \{(.*?)\n\}/s)[1];
    return [...rule.matchAll(/^ {2}(--[\w-]+):/gm)].map(([, name]) => name).sort();
  };
  const logo = ["--green", "--green-mid", "--star"];
  assert.deepEqual(names("dark.css"), names("style.css").filter((name) => !logo.includes(name)));
});
