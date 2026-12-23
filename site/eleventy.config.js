import { fingerprint, isFingerprinted } from "./lib/fingerprint.js";
import { makePhotos, srcset } from "./lib/photos.js";
import { headers } from "./lib/headers.js";
import { writeTexas } from "./lib/texas.js";
import site from "./src/_data/site.json" with { type: "json" };
import { IdAttributePlugin } from "@11ty/eleventy";
import { calendarFile, googleCalendarLink } from "./lib/calendar.js";
import { central, contestDates, logDeadlineUtc } from "./lib/dates.js";

export default function (config) {
  config.addPlugin(IdAttributePlugin);

  // Styles and scripts go in a folder named after their contents, so browsers
  // can keep them for good and still get every change at once.
  // The uploader's own scoring code comes along, so that checking a log on this
  // site always gives the score the uploader would.
  const scoring = ["adif.js", "scoring.js", "reasons.js"].map((name) => `../uploader/src/${name}`);
  const code = fingerprint("src/assets", scoring);
  for (const path of scoring) config.addPassthroughCopy({ [path]: `assets/${code}/scoring/${path.split("/").pop()}` });
  config.addPassthroughCopy({ "src/assets": "assets" }, { filter: (path) => !isFingerprinted(path) });
  config.addPassthroughCopy({ "src/assets/*.{css,js}": `assets/${code}` });
  config.addTransform("fingerprint", function (content) {
    if (!this.page.outputPath?.endsWith(".html")) return content;
    return content.replace(/"\/assets\/([\w-]+\.(?:css|js))"/g, `"/assets/${code}/$1"`);
  });

  config.addPassthroughCopy({ "src/_redirects": "_redirects" });
  config.on("eleventy.after", async ({ directories }) => {
    headers(directories.output, site, code);
    writeTexas(directories.output);
    await makePhotos("src/assets/img/carousel", `${directories.output}/assets/img/carousel`);
  });
  for (const [pkg, weights] of [["open-sans", [400, 600, 700]], ["roboto", [500, 700]]]) {
    for (const w of weights) {
      const file = `${pkg}-latin-${w}-normal.woff2`;
      config.addPassthroughCopy({ [`node_modules/@fontsource/${pkg}/files/${file}`]: `assets/fonts/${file}` });
    }
  }

  // For making certificate PDFs in the browser, loaded only when one is asked for.
  for (const [source, name] of [
    ["pdf-lib/dist/pdf-lib.min.js", "pdf-lib.min.js"],
    ["@pdf-lib/fontkit/dist/fontkit.umd.min.js", "fontkit.umd.min.js"],
    ["@fontsource/roboto/files/roboto-latin-400-normal.woff", "roboto-400.woff"],
    ["@fontsource/roboto/files/roboto-latin-700-normal.woff", "roboto-700.woff"],
  ]) {
    config.addPassthroughCopy({ [`node_modules/${source}`]: `assets/pdf/${name}` });
  }

  // For the park map.
  for (const name of ["leaflet.js", "leaflet.css"]) {
    config.addPassthroughCopy({ [`node_modules/leaflet/dist/${name}`]: `assets/map/${name}` });
  }

  // The menu entry a page belongs to: its own, or the one that lists it or the page above it.
  config.addFilter("navSection", (nav, url) =>
    nav.find((item) => item.url === url || item.pages?.some((page) => page.url === url || (page.url !== item.url && url.startsWith(page.url)))));
  config.addFilter("contestDates", contestDates);
  config.addFilter("logDeadlineUtc", logDeadlineUtc);
  config.addFilter("calendarFile", calendarFile);
  config.addFilter("googleCalendarLink", googleCalendarLink);
  config.addFilter("centralDate", central);
  config.addFilter("number", (n) => n.toLocaleString("en-US"));
  config.addFilter("srcset", (photo) => srcset(photo, "/assets/img/carousel"));

  return {
    dir: { input: "src", output: "_site" },
    markdownTemplateEngine: "njk",
    htmlTemplateEngine: "njk",
  };
}
