# tspota.org website

The Texas State Parks On The Air website: plain pages built with
[Eleventy](https://www.11ty.dev/) and served by Cloudflare. Every
change merged to `main` goes live by itself.

## Each year

Change these, then run `npm test`. Page wording rarely needs to change.

| What | Where |
| --- | --- |
| Contest year, start and end (UTC), log deadline, date the rules last changed | `src/_data/contest.json` |
| Rules wording | `src/rules.md` |
| Parks that count, and where they are | `src/_data/parks.json`. References, names and positions are POTA's: <https://api.pota.app/location/parks/US-TX> |

Every page that shows the contest year or dates, the rules included, takes them
from `contest.json`. The home page also changes its
buttons by itself: register before the contest, who's activating during it, log
upload until the deadline, then scores. The tests fail if the dates don't match
the rule on the About page (third weekend of April, or the second when Easter
falls on the third).

These live outside this site and need their own yearly update:

- The log uploader has its own contest dates and park list.
- Registration needs nothing once `registrationUrl` is set (below). Before that,
  last year's rows have to be moved to the archive tab of the "TSPOTA Activator
  Registrations" spreadsheet.
- Scores and certificates: when scores are final, publish them on the admin site,
  under [Publish results](../uploader/README.md#publishing-results). The Scores page
  shows them above 2023 to 2026, which are in `src/_data/scores.json`.

## Everything else

| What | Where |
| --- | --- |
| Contact details, links, addresses of the embedded forms | `src/_data/site.json` |
| Menu. An entry with `pages` shows them as tabs under the page title, and indented in the phone menu. Its own `url` has to be one of them | `src/_data/nav.json` |
| This site's own address, for link previews on Facebook and elsewhere. Change it when the domain moves | `url` in `src/_data/site.json` |
| Photos on the home page and the Photos page | `src/_data/carousel.json` and `src/assets/img/carousel/` |
| Large photo at the top of the home page | the `photo` line in `src/index.njk` |
| Logo | `src/assets/img/logo-small.png`, the one from tspota.org |
| Look | `src/assets/style.css`, `src/_includes/layout.njk` |
| Dark mode colors. Write colors in `style.css` by name, such as `var(--paper)`, and both modes work | `src/assets/dark.css` |
| Calendar events for the contest and the log deadline | `lib/calendar.js` (the dates come from `contest.json`) |
| Redirects from old addresses | `src/_redirects` |
| Caching, and what pages may load from other addresses | `lib/headers.js` |

The build makes the smaller copies of these photos that visitors get.

Pages may only load from this site and the addresses in `site.json`. Something
new from elsewhere, such as an embedded video, is blocked until it is allowed in
`lib/headers.js`.

### Park map

The map (`src/park-map.njk`, `src/assets/park-map.js`, `src/assets/texas-map.js`)
shows the parks in `parks.json` and the registrations. It is drawn with
[Leaflet](https://leafletjs.com) from the Census Bureau's boundaries, both copied
into the site by the build (`lib/texas.js`), so it needs no map service, account
or key.

### On the air now

`src/on-the-air.njk` lists the stations spotted at POTA from the contest's parks.
It reads the registration Worker's `/spots.json`, which follows the contest dates set
on the uploader's admin site, so changing those there for a rehearsal turns the page
on.

### Log uploader and entrants' photos

The form (`src/_includes/log-upload-form.njk`, `src/assets/log-upload.js`) only
sends files and shows the score. Logs are read and scored by the
[uploader](../uploader/README.md), so contest rules never change here.

The upload form checks a log as soon as it is chosen, in the visitor's browser
(`src/assets/log-check.js`), and shows the score and what to fix. With something to
fix, the button says Submit anyway. The Check my log page (`src/check-log.md`) does the
same without sending anything, for practice. Both use the uploader's own code, which
the build copies from `../uploader/src`.

Set `uploaderUrl` in `src/_data/site.json` to the log uploader Worker's address,
with no slash at the end. That does two things: the Log Upload page shows its own
form in place of the Apps Script one, and the Photos page shows the pictures
approved in the uploader's admin page, above the ones from past events. The list
is read each time someone opens the page, so approving a photo needs no change here.

### Station pages

`/stations/KE5CW` shows a station's scores, places, certificates and parks over the
years. These pages are made when someone opens them, by `worker/`, so that a shared
link shows the station's own title and results. They use only what is public:
`src/_data/scores.json`, and the years open for certificates, from the certificates
Worker.
A callsign is one station: earlier callsigns are not linked.

To try them on your own computer, run `npm run dev` in `../certificates/` and
`npm run build && npx wrangler dev` here; `npm run dev` here has no station pages.

### Registration, scheduled activations and certificates

Set `registrationUrl` and `certificatesUrl` in `src/_data/site.json` to the
addresses of those Workers ([registration](../registration/README.md),
[certificates](../certificates/README.md)), with no slash at the end. The pages
are part of this site and only fetch from and send to the Workers. While an
address is empty, its pages show the Google Apps Script version in a frame.

## Working on it

Needs Node.js 20 or newer.

```bash
cd site
npm install
npm run dev
```

`npm test` builds the site and checks the dates, park list, internal links and headers.
Cloudflare runs it before every deploy, so a failing test stops the change from going live.

## Connecting Cloudflare to GitHub (once)

Done for Tom's account: every change under `site/` merged to `main` goes to
<https://tspota-site.bowles-thomas.workers.dev>. To set it up on another account:

1. In the [Cloudflare dashboard](https://dash.cloudflare.com/?to=/:account/workers-and-pages/create),
   create a Worker by importing this repository from GitHub.
2. Use these settings:

   | Setting | Value |
   | --- | --- |
   | Project name | `tspota-site` |
   | Production branch | `main` |
   | Root directory | `site` |
   | Build command | `npm test` |
   | Deploy command | `npx wrangler deploy` |
   | Build watch paths | `site/*` and `uploader/src/*` |

3. Deploy. The site appears at `https://tspota-site.<your-subdomain>.workers.dev`.

To use tspota.org later, add it under the Worker's Settings, Domains & Routes.
The domain has to be on the same Cloudflare account first.
