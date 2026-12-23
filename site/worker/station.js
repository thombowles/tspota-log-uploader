// What a station's page says. Only published results get here.

import parks from "../src/_data/parks.json" with { type: "json" };

const CLASSES = {
  SO: "Single Operator (Hunter)",
  SOTXP: "Single Operator Texas Activator",
  MMTXP: "Multi-Op Multi-Transmitter Texas Activator",
  MSTXP: "Multi-Op Single Transmitter Texas Activator",
};
const QRP = "Top QRP Scores";
const PARK_NAMES = new Map(parks.map((park) => [park.ref, park.name]));

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const number = (n) => n.toLocaleString("en-US");
const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
const points = (n) => `${number(n)} ${n === 1 ? "point" : "points"}`;

// The callsign as results have it, or "" when it can't be one.
export function cleanCallsign(text) {
  const callsign = text.toUpperCase().replace(/\s/g, "");
  return /^[A-Z0-9]+(\/[A-Z0-9]+)*$/.test(callsign) && callsign.length >= 3 && callsign.length <= 15 ? callsign : "";
}

// The station's years, newest first. `seasons` is scores.json; `published` is
// what the certificates Worker has, which goes first as it says more.
export function mergeYears(seasons, published, callsign) {
  const years = new Map(published.map((year) => [year.year, {
    year: year.year,
    place: year.position,
    category: CLASSES[year.operatorClass] ?? year.operatorClass,
    score: year.score,
    qrp: year.qrpPosition,
    awards: year.awards,
    activated: year.parksActivated,
    worked: year.parksWorked,
    certificate: true,
  }]));
  for (const season of seasons) {
    const built = years.get(season.year) ?? fromSeason(season, callsign);
    if (!built) continue;
    const qrp = season.top?.find((group) => group.category === QRP)?.results.find((r) => r.call === callsign);
    if (qrp) built.qrp = `${qrp.place} Place`;
    years.set(season.year, built);
  }
  return [...years.values()].sort((a, b) => b.year - a.year);
}

function fromSeason(season, callsign) {
  const base = { year: season.year, awards: [], activated: [], worked: [] };
  if (season.ranked) {
    const index = season.ranked.findIndex((r) => r.call === callsign);
    const checkLog = season.checkLogsOnly?.includes(callsign);
    const host = season.hostCertificates?.includes(callsign);
    if (index < 0 && !checkLog && !host) return null;
    if (host) base.awards = ["K5LRK Special Event Certificate"];
    if (index < 0) return { ...base, note: checkLog ? "Log received but not Cabrillo (check log only)" : "" };
    const { score, parks: activated } = season.ranked[index];
    return { ...base, place: `${ordinal(index + 1)} Place`, category: "all stations", score, activated };
  }
  // Places as the page lists them; without the full list, only the first three.
  for (const group of [...(season.all ?? []), ...(season.top ?? [])]) {
    if (group.category === QRP) continue;
    const found = group.results.find((r) => r.call === callsign);
    if (!found) continue;
    const better = new Set(group.results.filter((r) => r.score > found.score).map((r) => r.score));
    return { ...base, place: `${ordinal(better.size + 1)} Place`, category: group.category, score: found.score };
  }
  // On the QRP list only: the score is known, but not the place in its class.
  const qrp = season.top?.find((group) => group.category === QRP)?.results.find((r) => r.call === callsign);
  return qrp ? { ...base, score: qrp.score } : null;
}

export function render(template, { callsign, years, complete }) {
  const latest = years.find((year) => year.place);
  const text = {
    "STATION-TITLE": callsign,
    "STATION-DESCRIPTION": latest
      ? `${callsign} in ${latest.year}: ${latest.place}, ${latest.category}, with ${points(latest.score)}. ${callsign}'s Texas State Parks on the Air results over the years.`
      : `${callsign}'s Texas State Parks on the Air results over the years.`,
  };
  const page = template
    .replaceAll("/stations/_station/", `/stations/${callsign}`)
    .replace(/STATION-(?:TITLE|DESCRIPTION)/g, (name) => escapeHtml(text[name]));
  return page.replace("<!-- STATION-BODY -->", () => body(callsign, years, complete));
}

function body(callsign, years, complete) {
  const partly = complete ? "" : `<p class="form-error">Some results can't be loaded right now. Please try again in a few minutes.</p>\n`;
  if (years.length === 0) {
    return complete ? `<p>There are no published results for ${escapeHtml(callsign)}. Check the callsign, or look for it on the <a href="/scores/">Scores page</a>. A station that changed its callsign is listed under the one it used that year.</p>` : partly;
  }
  return `${partly}<p><button type="button" id="share" class="button secondary" hidden>Share this page</button> <span id="shared" role="status"></span></p>
${years.map((year) => section(callsign, year)).join("\n")}`;
}

function section(callsign, { year, place, category, score, qrp, awards, activated, worked, note, certificate }) {
  const rows = [
    score !== undefined && ["Score", points(score)],
    qrp && ["QRP", `${escapeHtml(qrp)} among QRP stations`],
    awards.length > 0 && ["Certificates", list(awards.map(escapeHtml))],
    activated.length > 0 && [`Parks activated (${activated.length})`, list(activated.map(park))],
    worked.length > 0 && [`Parks worked (${worked.length})`, list(worked.map(park))],
  ].filter(Boolean);
  return `<section class="season" id="season-${year}">
<h2>${year}</h2>
${place ? `<p class="place"><strong>${escapeHtml(place)}</strong>, ${escapeHtml(category)}</p>` : ""}${note ? `<p>${escapeHtml(note)}</p>` : ""}
<dl class="station">${rows.map(([name, value]) => `<dt>${name}</dt><dd>${value}</dd>`).join("")}</dl>
${certificate ? `<p><a class="button secondary" href="/scores/certificate-download/?${escapeHtml(new URLSearchParams({ callsign, year }))}">Get the ${year} certificate</a></p>` : ""}
</section>`;
}

const list = (items) => (items.length === 1 ? items[0] : `<ul>${items.map((item) => `<li>${item}</li>`).join("")}</ul>`);
const park = (ref) => `${PARK_NAMES.has(ref) ? `${escapeHtml(PARK_NAMES.get(ref))} ` : ""}<span class="ref">${escapeHtml(ref)}</span>`;
