// The station pages: worker/, with stand-ins for the site's files and the
// certificates Worker.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../worker/index.js";
import scores from "../src/_data/scores.json" with { type: "json" };

const file = (path) => new Response(readFileSync(new URL(`../_site${path}`, import.meta.url)), { headers: { "content-type": "text/html", etag: "x" } });
const YEAR = {
  year: 2031, position: "2nd Place", operatorClass: "SOTXP", score: 1234, awards: ["Club Aggregate Award (<b>) - Score: 9"],
  qrpPosition: "1st Place", parksActivated: ["US-13588", "US-9"], parksWorked: [],
};
function open(path, answer = () => Response.json({ years: [] })) {
  const env = {
    ASSETS: { fetch: async (request) => file(new URL(request.url).pathname.replace(/\/$/, "/index.html")) },
    CERTIFICATES: { fetch: async (url) => answer(new URL(url)) },
  };
  return worker.fetch(new Request(`https://site.example${path}`), env);
}
const text = async (response) => (await response.text()).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

test("a callsign leads to its one address", async () => {
  for (const [path, to] of [
    ["/stations/?call=+ke5cw", "/stations/KE5CW"], ["/stations/ke5cw/", "/stations/KE5CW"], ["/stations/w5a%2Fp", "/stations/W5A/P"],
    ["/stations/?call=%2F%2Fevil.example", "/stations/"], ["/stations/?call=", "/stations/"],
  ]) assert.equal((await open(path)).headers.get("location"), to);
  for (const path of ["/stations/_station/", "/stations/%3Cscript%3E", "/stations/%zz", "/stations/x"]) assert.equal((await open(path)).status, 404);
  assert.equal((await open("/stations/")).status, 200);
});

test("published years come first, with their own title, and safely", async () => {
  const response = await open("/stations/N5DN", (url) => Response.json({ years: url.searchParams.get("callsign") === "N5DN" ? [YEAR] : [] }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("etag"), null);
  const html = await response.text();
  assert.match(html, /<title>N5DN \| /);
  assert.match(html, /property="og:title" content="N5DN"/);
  assert.match(html, /name="description" content="N5DN in 2031: 2nd Place, Single Operator Texas Activator, with 1,234 points\./);
  assert.match(html, /property="og:url" content="[^"]*\/stations\/N5DN"/);
  assert.match(html, /Post Oak Ridge State Park <span class="ref">US-13588/);
  assert.match(html, /\(&lt;b&gt;\)/);
  assert.match(html, /certificate-download\/\?callsign=N5DN&amp;year=2031/);
  assert.doesNotMatch(html, /STATION-|_station/);
  assert.deepEqual([...html.matchAll(/id="season-(\d+)"/g)].map(([, year]) => year), ["2031", "2025", "2024", "2023"]);
});

test("every station on the Scores page has a page, with the same scores", async () => {
  for (const season of scores) {
    const rows = [...(season.top ?? []), ...(season.all ?? []), { results: season.ranked ?? [] }].flatMap((group) => group.results);
    for (const { call, score } of rows) {
      const page = await text(await open(`/stations/${call}`));
      assert.ok(page.includes(`${score.toLocaleString("en-US")} point`), `${call} ${season.year}`);
    }
  }
  assert.match(await text(await open("/stations/KG5VSR")), /2024 .*check log only.*K5LRK Special Event Certificate/);
  assert.match(await text(await open("/stations/KR8X")), /2nd Place , Single Operator \(Hunter\)/);
  assert.match(await text(await open("/stations/W5ESE")), /1st Place among QRP/);
});

test("without the certificates Worker the built-in years are still shown", async (t) => {
  t.mock.method(console, "error", () => {});
  const down = () => new Response("no", { status: 500 });
  const known = await open("/stations/N5DN", down);
  assert.equal(known.status, 200);
  assert.equal(known.headers.get("cache-control"), "no-store");
  assert.match(await text(known), /can't be loaded right now.*1,847 points/);
  assert.equal((await open("/stations/W5ZZZ", down)).status, 503);
  const unknown = await open("/stations/W5ZZZ");
  assert.equal(unknown.status, 404);
  assert.match(await text(unknown), /no published results for W5ZZZ/);
});
