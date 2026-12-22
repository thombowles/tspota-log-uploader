# TSPOTA certificate download

A Cloudflare Worker that replaces the certificate generator in
`../apps-script/certificates/`. A station enters its callsign and a year, and
gets a PDF with its place, score and awards.

It runs on Cloudflare's free plan and needs no domain of its own. The PDF is made
in the visitor's browser (`public/certificate.js`), because making one takes more
than the 10 ms of CPU the free plan allows a request.

## Deploying

**Deploy the [log uploader](../uploader/README.md) first.** This Worker reads its
database.

1. Copy the `database_id` from `../uploader/wrangler.jsonc` into `wrangler.jsonc`.
2. Install, create this Worker's tables, deploy, and choose an admin password:

   ```bash
   cd certificates
   npm install
   npm run db:remote
   npm run deploy
   npx wrangler secret put ADMIN_PASSWORD
   ```

3. In the "TSPOTA Log Submissions" spreadsheet, open the Archive tab and choose
   File > Download > Comma Separated Values. Import that file at `/admin` (any
   user name). This brings in 2025 and 2026, without the email addresses.
4. In `site/src/_data/site.json`, set `certificates` to this Worker's address.

## Each year

When the scores are final, open `/admin` and press **Open** for that year. The
results come straight from the log uploader; nothing has to be copied.

## Changing the certificate

The wording of awards is in `src/certificate.js`, the layout in
`public/certificate.js`, and the logo is `public/logo.png`. The layout follows
the original Google Docs template, which is no longer used.

`npm test` runs the automated tests, which also run the original script and
check that both say the same thing.

To try it on your own computer, follow the steps in
[registration](../registration/README.md), in this folder instead.
