// Writes _headers, which tells Cloudflare what to send along with each file.
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const YEAR = "public, max-age=31536000, immutable";
const DAY = "public, max-age=86400";

export function headers(output, site, codeFolder) {
  const services = [site.uploaderUrl, site.registrationUrl, site.certificatesUrl].filter(Boolean);
  // The Google versions are only shown for a service without an address.
  const frames = services.length < 3 ? "https://script.google.com https://*.googleusercontent.com" : "'none'";
  // What a page may load, and from where. Anything else is blocked, so text
  // from an entrant could not run as a script even if a page mishandled it.
  const policy = [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    `img-src 'self' blob: data: ${site.uploaderUrl}`.trim(),
    `connect-src 'self' ${services.join(" ")}`.trim(),
    `frame-src ${frames}`,
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
  const preload = ["roboto-latin-700-normal", "open-sans-latin-400-normal"]
    .map((font) => `</assets/fonts/${font}.woff2>; rel=preload; as=font; type="font/woff2"; crossorigin`).join(", ");

  writeFileSync(join(output, "_headers"), `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Strict-Transport-Security: max-age=31536000
  Content-Security-Policy: ${policy}

/
  Link: ${preload}

/*/
  Link: ${preload}

/assets/fonts/*
  Cache-Control: ${YEAR}

/assets/${codeFolder}/*
  Cache-Control: ${YEAR}

/assets/img/*
  Cache-Control: ${DAY}

/assets/pdf/*
  Cache-Control: ${DAY}

/assets/map/*
  Cache-Control: ${DAY}
`);
}
