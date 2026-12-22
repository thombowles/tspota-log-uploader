import { IdAttributePlugin } from "@11ty/eleventy";
import { central, contestDates, logDeadlineUtc } from "./lib/dates.js";

export default function (config) {
  config.addPlugin(IdAttributePlugin);

  config.addPassthroughCopy({ "src/assets": "assets" });
  config.addPassthroughCopy({ "src/_redirects": "_redirects", "src/_headers": "_headers" });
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

  config.addFilter("contestDates", contestDates);
  config.addFilter("logDeadlineUtc", logDeadlineUtc);
  config.addFilter("centralDate", central);
  config.addFilter("number", (n) => n.toLocaleString("en-US"));

  return {
    dir: { input: "src", output: "_site" },
    markdownTemplateEngine: "njk",
    htmlTemplateEngine: "njk",
  };
}
