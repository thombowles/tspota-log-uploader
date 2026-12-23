// The one part of the website that is not a file: a page for each station, so
// that a shared link shows that station's name and results.
//
//   GET /stations/?call=ke5cw   leads to the station's page
//   GET /stations/KE5CW         the station over the years
//
// Every other address is a file, and Cloudflare serves those without this code.

import scores from "../src/_data/scores.json" with { type: "json" };
import { cleanCallsign, mergeYears, render } from "./station.js";

const TEMPLATE = "/stations/_station/";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const asset = (path) => env.ASSETS.fetch(new Request(new URL(path, url)));
    if (!url.pathname.startsWith("/stations/") || !["GET", "HEAD"].includes(request.method)) return env.ASSETS.fetch(request);
    const redirect = (path, status) => new Response(null, { status, headers: { location: path } });

    if (url.pathname === "/stations/") {
      const asked = url.searchParams.get("call");
      if (asked === null) return env.ASSETS.fetch(request);
      // Anything that can't be a callsign gets the empty form again.
      return redirect(`/stations/${cleanCallsign(asked)}`, 302);
    }

    let typed = url.pathname.slice("/stations/".length);
    try {
      typed = decodeURIComponent(typed);
    } catch {
      // Not a callsign either way.
    }
    const callsign = cleanCallsign(typed.replace(/\/$/, ""));
    if (!callsign) return notFound(await asset("/404.html"));
    if (url.pathname !== `/stations/${callsign}`) return redirect(`/stations/${callsign}`, 301);

    const [template, published] = await Promise.all([asset(TEMPLATE), publishedYears(env, request, callsign)]);
    const years = mergeYears(scores, published ?? [], callsign);
    const complete = published !== null;
    const headers = new Headers(template.headers);
    for (const name of ["etag", "content-length"]) headers.delete(name);
    // Short, so that taking results back works soon.
    headers.set("cache-control", complete ? "public, max-age=60" : "no-store");
    const status = years.length > 0 ? 200 : complete ? 404 : 503;
    return new Response(render(await template.text(), { callsign, years, complete }), { status, headers });
  },
};

const notFound = (page) => new Response(page.body, { status: 404, headers: page.headers });

// Null when the certificates Worker gives no usable answer; the years built
// into the site are still shown then.
async function publishedYears(env, request, callsign) {
  try {
    const response = await env.CERTIFICATES.fetch(`https://certificates/api/station?callsign=${encodeURIComponent(callsign)}`, {
      // Its limit on requests is for each visitor.
      headers: { "cf-connecting-ip": request.headers.get("cf-connecting-ip") ?? "" },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return (await response.json()).years;
  } catch (error) {
    console.error("Station results could not be loaded", error);
    return null;
  }
}
