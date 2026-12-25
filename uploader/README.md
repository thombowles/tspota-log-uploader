# TSPOTA log uploader on Cloudflare Workers (experimental)

A port of the TSPOTA log uploader from Google Apps Script to a Cloudflare
Worker. It runs on Cloudflare's free plan and needs no domain of its own: a
deployed copy is reachable at `https://tspota-log-uploader.<your-subdomain>.workers.dev`.

It does the same job as the Apps Script version in `../apps-script/log-uploader/`:
entrants fill in the form, add their ADIF logs and optional photos, and get
their score back; the organisers get one row per station.

| Apps Script version | This version |
| --- | --- |
| HTML Service page | The website's Log Upload page, in `../site/` |
| `Code.gs` | `src/` (Worker) |
| "Logs" sheet | `submissions` table in a D1 database, viewed at `/admin`, downloadable as CSV |
| Drive folder for logs and photos | `files` / `file_data` tables in the same database |
| "Valid TSPOTA Parks" sheet | Park list on the admin page |
| Script Properties for contest dates | Contest dates on the admin page |

## Deploying

**Already set up on Tom's Cloudflare account.** Every change under `uploader/`
merged to `main` is deployed by Cloudflare (Worker `tspota-log-uploader`,
database `tspota-logs`). A change that adds a file to `migrations/` still needs
`npm run db:remote` run first. The steps below are for setting it up on another
account.

You need a free Cloudflare account and Node.js 20 or newer.

```bash
cd uploader
```

```bash
npm install
```

```bash
npx wrangler login
```

Create the database. The command prints a `database_id`; paste it into
`wrangler.jsonc` in place of the id there.

```bash
npx wrangler d1 create tspota-logs
```

Create the storage for the nightly backups, and paste its `id` the same way,
under `kv_namespaces`.

```bash
npx wrangler kv namespace create tspota-backups
```

The admin site also needs the tables of [registration](../registration/README.md)
and [certificates](../certificates/README.md), which share the database: run
`npm run db:remote` in those folders too, and set them up after this.

Create the tables, then deploy. The deploy prints the site's address.

```bash
npm run db:remote
```

```bash
npm run deploy
```

Set the password for the admin page. Until this is done `/admin` is closed.
Anyone with the password can read entrants' email addresses, so make it long.

```bash
npx wrangler secret put ADMIN_PASSWORD
```

Then open `/admin/settings` on the deployed site (any user name, the password
you just set) and:

1. Paste the park list: one reference per line, for example column A of the
   "Valid TSPOTA Parks" sheet.
2. Set the contest start and end, in UTC.

Until both are done, submissions are refused or score nothing.

To let admins sign in with Google, see [Signing in](#signing-in).

The form is the Log Upload page of the website in [`../site/`](../site/README.md),
which finds this Worker through `uploaderUrl` in `site/src/_data/site.json`.
Opening this Worker's own address leads there; if the website's address changes,
change `public/_redirects` and `SITE_URL` in `wrangler.jsonc`. A custom domain can be attached later in the
Cloudflare dashboard.

When updating a site that is already deployed, run `npm run db:remote` before
`npm run deploy`, so the database has what the new code expects.

## The admin page

`/admin` manages everything: log entries, registrations and certificates. The box
at the top finds a station by callsign, name or email address. Entries are kept per contest year, taken from the contest dates, and only the latest
submission from each station counts.

The pages follow the device's light or dark setting, and the half circle at the top
switches. In `public/admin-style.css`, write colors by name, such as `var(--paper)`,
and both work; the dark ones are in `public/admin-dark.css`.

- **Overview**: where the contest stands, and what is waiting for someone: contest
  dates still set for last year, photos to review, stations whose upload failed in
  the last two weeks and who sent nothing since, late backups. The menu shows how
  many.
- **Entries**: the standings. "Show every column" and "Download CSV" have the
  same columns as the "Logs" sheet. Open an entry for how its score adds up, the
  QSOs that did not count and why, its log files and photos, and "See every QSO".
- **Registrations**: stations registered for a contest, with a CSV, and import
  from the old spreadsheet. "Remove" takes a station off the public list.
- **Reports**: everything the spreadsheet's other tabs worked out, always up to
  date with the latest entries: top scores (with QRP), certificates earned, club
  totals, parks activated, and year by year. Also rejected QSOs, entries with
  problems, and the score check. All but the score check download as CSV.
- **Photos**: photos to review. "Add to website" publishes one; "Take off
  website" withdraws it.
- **Publish results**: puts a year's final scores and certificates on the website, or
  takes them back. See [below](#publishing-results).
- **Certificates**: which years are open on the website once their scores are
  final, and imports older results.
- **Answer an email**: paste a support email to see the station's records, what went
  wrong and a draft reply. The email is not saved and nothing is sent.
- **Activity**: entries, refused files, errors and score changes from the last
  90 days, and logs uploaded but never submitted, searchable by callsign.
- **Dates and parks**: contest dates, the park list, and its weekly update from POTA.
- **Admins**: who can sign in with Google.
- **Backups**: the nightly copies, to download.

### Signing in

Admins sign in with Google, once it is set up; people are added and removed on the
Admins page, not here. It is free and needs no other service. Setting it up:

1. In the [Google Cloud console](https://console.cloud.google.com/auth/overview),
   choose or create a project and select **Get started**. The audience is **External**.
   Its publishing status can stay **Testing**: Google's list of test users does not
   apply to an app that asks only for the email address.
2. Under **Clients**, create a client of type **Web application**. Its authorized
   redirect URI is this Worker's address followed by `/admin/signin/done`; the
   Admins page shows it in full. Google shows the client secret only this once.
3. In Cloudflare, add the client ID and client secret to this Worker as secrets
   named `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. From then on the admin
   pages ask for Google.
4. Before or after, list the admins' addresses on the Admins page.

`ADMIN_PASSWORD` keeps working beside it, through a link on the sign-in page.
Delete the secret to switch the password off; add it again to get back in if
Google sign-in ever breaks.

- A Google sign-in lasts 7 days, one with the password 12 hours. Someone taken off
  the list is out at once. A new client secret signs everybody out.
- Restoring a backup also restores the list of admins of that day: check it afterwards.
- If this Worker gets another address, add that address's redirect URI to the client.
- Google deletes clients nobody has used for six months, after an email 30 days
  before. Signing in counts as use. A deleted one can be restored for 30 days.
- The Google client secret and the password are Worker secrets: never put them in
  the repository or the settings table.

### Answering "why is my score wrong?" or "it would not upload"

Paste the email under **Answer an email**, or ask Claude (the instructions it follows are
in [`.claude/skills/tspota-support/SKILL.md`](../.claude/skills/tspota-support/SKILL.md)).
By hand:

1. Find the callsign with the box at the top. Under Activity, refused files and
   errors are listed with the message the entrant saw.
2. Open the entry. "Copy a reply" copies a text that explains the score, the QSOs
   that did not count and how to fix them, to paste into an email.
3. If a park was missing from the list, add it under Dates and parks, then run
   Reports > Score check. It lists the entries that would now score differently;
   open each one to save its new score. Scores never change on their own.

An entry can only be checked again while the contest dates are set for its year.

### Publishing results

After the log deadline, open Publish results, look through the places, and press
the button. The scores appear on the website's Scores page and the certificates
for that year open, both from the same copy of the results. "Take off the website"
undoes both.

- Nothing about a year is public before that, and nothing public changes
  afterwards by itself. If an entry arrives or a score is corrected later, the page
  lists the difference, and publishing again updates the website.
- A station's newest entry counts, as the rules say. The page lists every station
  that sent several, and marks those with different email addresses. "Count this
  one" there, or on an entry's own page, makes another entry count, also when the
  station sends more; choosing the newest goes back to the rule.
- Entries with no points are left out, as in 2026.
- `GET /results.json` is what the website reads: callsigns, scores and places,
  never email addresses. Browsers may keep it for a minute.
- The results for 2023 to 2026 are built into the website and cannot be changed here.

### Past years

Each contest year is kept: changing the contest dates starts a new one, and the
year links at the top of a page open the others.

Entries from before the uploader moved here (2023 to 2026) come from the
"TSPOTA Log Submissions" spreadsheet. Download it as .xlsx, run
`python3 tools/sheet-to-sql.py sheet.xlsx > past-years.sql`, and load the result with
`npx wrangler d1 execute tspota-logs --remote --file past-years.sql`. Both files
hold email addresses, so keep them out of the repository. Imported entries are
final for their year: a log uploaded for that year later is kept but not counted.
Their log files are still in Google Drive, so they cannot be scored again here.

The certificate download has its own copy of the 2025 and 2026 results (see
[`../certificates/`](../certificates/README.md)) and follows the same award rules,
in `certificates/src/certificate.js`. Change them in both places.

### Photos for the website

Entrants who add photos must answer "Can we use your photos to help promote
TSPOTA?". Only photos with a yes can be approved. If a station later submits
photos again and answers no, its earlier photos come off the website as well.

Approved photos are public, and any site can read them:

- `GET /photos.json` (optionally `?year=2027`) returns
  `{"photos": [{"id", "url", "callsign", "parks", "year", "caption", "publishedAt"}]}`,
  newest first. Browsers may keep it for 5 minutes.
- `GET /photos/<id>` is the image. Browsers may keep it for an hour.

## Trying it on your own computer

No Cloudflare account is needed for this; everything runs locally. You need
Node.js 20 or newer.

```bash
cd uploader
```

```bash
npm install
```

Create a local database (answer yes if it asks), and choose a password for
the local admin page:

```bash
npm run db:local
```

```bash
echo "ADMIN_PASSWORD=test" > .dev.vars
```

```bash
npm run dev
```

Then, in a browser:

1. Open <http://localhost:8787/admin/settings> (any user name, password `test`), paste
   the park list, and set the contest dates to cover the logs you will try.
2. In `../site/`, set `uploaderUrl` in `src/_data/site.json` to
   `http://localhost:8787` (don't commit that), run `npm install` and
   `npm run dev`, then submit a log at <http://localhost:8080/log-upload/>.
3. Go to `/admin/entries` to see the entry, its stored files, and the CSV export.

Local data, shared by the three Workers, lives in `.wrangler-local/` at the top of
the repository; delete that folder to start again.

`npm test` runs the automated tests.

| Path | What it is |
| --- | --- |
| `public/` | The admin pages' style, scripts and logo, and the redirect to the website's form |
| `src/index.js` | Upload and submit endpoints |
| `src/adif.js` | ADIF reading |
| `src/scoring.js` | Contest rules: which QSOs count, and the score |
| `src/reasons.js` | Why a QSO did not count and how to fix it, in plain words |
| `src/submissions.js` | Stored submissions, and scoring one again |
| `src/photos.js` | Approved photos, public |
| `src/results.js` | Ranking, and the published results, public |
| `src/events.js` | Activity log |
| `src/admin/` | Admin pages; `signin.js` decides who gets in |
| `src/settings.js` | Contest dates |
| `migrations/` | Database tables |
| `src/backup.js` | Nightly backups |
| `src/park-updates.js` | The weekly park list update from POTA |
| `test/` | `npm test` |
| `tools/sheet-to-sql.py` | Turns the old spreadsheet into SQL for past years |
| `tools/restore.mjs` | Turns downloaded backups into SQL |
| `tools/make-golden.mjs` | `npm run golden`: regenerates `test/fixtures/golden.json` from `../apps-script/log-uploader/Code.gs` |

### Check my log

The website can check a log before it is sent in. Its build copies `src/adif.js`,
`src/scoring.js` and `src/reasons.js` and runs them in the visitor's browser, so a
check and an entry always agree. The contest dates and park list come from
`GET /api/rules`. Nothing about the log is sent.

These three files may only import each other. The website has to be built again
when they change, so its Cloudflare build also watches `uploader/src/*`.

### How a submission travels

The form uploads each log and each photo in its own request
(`POST /api/files`), then sends the form fields with the ids it got back
(`POST /api/submit`). A log is read when it is uploaded, keeping only the dozen
ADIF fields the rules use; the submit request scores those. Photos are scaled
down in the browser (longest side 1600 px) before upload.

This shape exists for the free plan's limits, mainly its CPU allowance of
10 ms per request: no single request has to do all the work.

### Tests

- `test/golden.test.js` scores made-up logs and compares the result with what
  the Apps Script version (`../apps-script/log-uploader/Code.gs`) computes for
  the same logs. The expected values are produced by running that script, not
  written by hand. After changing a rule in `Code.gs`, run `npm run golden` to
  refresh them, then make `src/scoring.js` agree.
- `test/worker.test.js` drives the real request handler against an in-memory
  database.
- `test/signin.test.js` signs in with Google, the test playing Google's part.
- `test/backup.test.js` backs up a database, empties it, restores it and compares.
- `test/adif.test.js` and `test/scoring.test.js` cover the parser and the rules
  the golden cases cannot express.

## Free plan limits

Checked against Cloudflare's documentation in December 2026; they change, so
check again before relying on them.

| Limit | Free plan | What this app uses |
| --- | --- | --- |
| Requests | 100,000 a day | A submission is one request per file plus one |
| CPU per request | 10 ms | See below |
| D1 database size | 500 MB | The 2026 contest's 77 log files total 4 MB; a scaled photo is a few hundred KB (estimate) |
| D1 row size | 2 MB | A log file can be up to 1.5 MB, a photo about 1.1 MB after scaling |
| D1 rows written | 100,000 a day | A handful per submission |

CPU is the one to watch. Measured on Cloudflare on December 23, 2026, in three
runs of the [contest rehearsal](../rehearsal/README.md). The same work took up
to twice as long in one run as in another, so each figure is the middle value of
the fastest and the slowest run, then the highest seen:

| Request | CPU |
| --- | --- |
| Uploading a typical log | 1–4 ms, at most 15 ms |
| Submitting a typical entry | 2–6 ms, at most 23 ms |
| Uploading a photo | 5–12 ms, at most 17 ms |
| Uploading a log as large as the largest of 2026 (600 KB) | 7–20 ms, at most 23 ms |
| Uploading a log of the largest size allowed (1.5 MB, 8,500 QSOs) | 40–85 ms, at most 95 ms |

So some requests go over 10 ms. Cloudflare says it allows that now and then, and
stops a Worker that does it all the time. In the rehearsals, with hundreds of
requests over the limit, it never stopped one, and every score was right.
If it ever does stop one, the
upload fails with a Cloudflare error; the remedies are to split the log into
smaller files, or to move to the paid plan, which raises the limit.

Photos are refused once 300 MB of files are stored and logs at 430 MB
(`MAX_STORED_BYTES` in `src/index.js`), so the database never fills up entirely
and photos can never leave a log without room.

## Protection against abuse

Anyone can use the form, so each visitor may upload 120 files, submit 15 entries
and report 15 problems a minute, and about ten wrong admin passwords close the
admin pages to that visitor for a minute. The numbers are under `ratelimits` in
`wrangler.jsonc`. Cloudflare counts roughly, and separately in each of its
locations: on the live site, 40 guesses over one connection were stopped after
11, but 13 over separate connections all got through. So this slows guessing
down rather than stopping it, and the admin password still has to be long.
Refused Google sign-ins count the same as wrong passwords.

Anyone can also type any callsign. When an entry replaces one sent from a
different email address, Activity says so, and the earlier entry is still there.

## Undoing a mistake in the data

Cloudflare can put the database back to any minute of the last 7 days (30 on the
paid plan). It puts back everything, for all three Workers, so entries and
registrations that arrived since are lost. Download the CSVs first. For the time
just before the mistake, in UTC:

```bash
npx wrangler d1 time-travel restore tspota-logs --timestamp=2027-04-20T15:30:00Z
```

## Backups

Every night the Worker copies the whole database, all three Workers' tables, to
separate storage (`src/backup.js`), for when the 7 days are not enough or the
database itself is gone. The activity log and unsubmitted uploads are left out.

- A night's copy is kept for 35 days, and that of the first of a month for 13
  months. Each log and photo is copied once and kept until deleted by hand.
- Only the admin pages hand them out. They hold email addresses, so keep
  downloads private and out of the repository.
- If someone asks to be deleted, delete their files under `files/<year>/` in the
  `tspota-backups` storage too, in the Cloudflare dashboard. Their entry stays in
  the older copies until those expire.
- They are in the same Cloudflare account. Download one after each contest to
  have a copy elsewhere.
- A backup that fails is listed under Activity.
- A new table must be added to `TABLES` in `src/backup.js`; a test checks.

On the free plan this uses at most 800 of the 1,000 writes a day, some of
the 1 GB, and one of the account's five cron triggers (the weekly park update is
another). Each run does a small
piece, to stay within 10 ms of CPU, so after a busy contest weekend the photos
can take more than one night. Backups shows how many are still waiting.

### Restoring a backup

Restore into a new database, so that nothing is overwritten and you can look
before switching. Download the night and each contest's files from Backups, into
`uploader/`.

1. `npx wrangler d1 create tspota-logs-restored`, and put its name and id in the
   `wrangler.jsonc` of `uploader/`, `registration/` and `certificates/`.
2. Create the tables: in each of the three folders,
   `npx wrangler d1 migrations apply tspota-logs-restored --remote`.
3. Turn the downloads into SQL and load it:

   ```bash
   node tools/restore.mjs tspota-*.jsonl > restore.sql
   npx wrangler d1 execute tspota-logs-restored --remote --file restore.sql
   ```

4. Look at the entries, then merge the changed `wrangler.jsonc` files. That
   switches all three Workers over.

## Differences from the Apps Script version

Scoring is identical, quirks included (see below), except for two corrections
Tom asked for in December 2026. The results for 2023 to 2026 were not changed.

- Park numbers can have five digits, such as `US-13588`. The Apps Script version
  read only the first four.
- The 50 points for activating parks start at four parks, because the rules say
  "more than three (3) parks". The Apps Script version gave them at three. The
  50 points for working the same activator still start at three parks.

Other differences:

- A QSO with no date or time is listed under invalid QSOs as "Unknown time".
  The Apps Script version prints the time of submission there.
- A QSO whose date cannot be read is rejected as outside the contest period.
- Earlier submissions from the same station are kept rather than overwritten.
- Entrants who add photos are asked whether TSPOTA may use them.
- At most 25 logs and 12 photos per submission; logs up to 1.5 MB each.
- Logs are stored as text decoded as UTF-8, so a log in another encoding is
  stored with its accented characters replaced. Scoring is not affected.
- Photos are stored scaled down, as JPEG, not as the original file.
- Files uploaded but never submitted are deleted after 24 hours.

## Quirks carried over on purpose

These are behaviours of the Apps Script version that look unintended. They are
reproduced here so both versions give the same scores, and each is pinned by a
case in `test/fixtures/golden.json`. To change one, change it in
`src/scoring.js` and name the difference under `CHANGED` in
`test/golden.test.js`.

- Every QSO takes its duplicate slot (band, mode, station, park), including a
  QSO rejected for another reason. A later, otherwise good contact with the
  same station is then rejected as a duplicate.
- For activators, a worked park outside the contest list is left out of the
  parks-worked multiplier but still counts toward "worked the same station in
  three parks" when it is not in `US-nnnn` form (for example `CA-0001`).
- That bonus is given to every class, not only hunters.
- Contacts on 6 m, 2 m, 1.25 m and 70 cm are accepted.
- A QSO with no mode is valid but earns no points.
