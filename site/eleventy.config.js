import { IdAttributePlugin } from "@11ty/eleventy";
import { central, contestDates } from "./lib/dates.js";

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

  config.addFilter("contestDates", contestDates);
  config.addFilter("centralDate", central);
  config.addFilter("number", (n) => n.toLocaleString("en-US"));

  return {
    dir: { input: "src", output: "_site" },
    markdownTemplateEngine: "njk",
    htmlTemplateEngine: "njk",
  };
}
