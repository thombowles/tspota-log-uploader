# TSPOTA certificate download

A Cloudflare Worker behind the website's Certificate Download page, which is in
`../site/`. Together they replace the certificate generator in
`../apps-script/certificates/`. A station enters its callsign and a year, and
gets a PDF with its place, score and awards.

It runs on Cloudflare's free plan and needs no domain of its own. The PDF is made
in the visitor's browser (`../site/src/assets/certificate-pdf.js`), because making one takes more
than the 10 ms of CPU the free plan allows a request.

## Deploying

**Already set up on Tom's Cloudflare account** as the Worker `tspota-certificates`
(database `tspota-logs`, shared with the log uploader). A change that adds a file to
`migrations/` needs `npm run db:remote` run first. The steps below are for
setting it up on another account.

**Deploy the [log uploader](../uploader/README.md) first.** This Worker reads its
database.

1. Copy the `database_id` from `../uploader/wrangler.jsonc` into `wrangler.jsonc`, in
   place of the id there, and set `ADMIN_URL` to the uploader's `/admin` address.
2. Install, create this Worker's tables and deploy:

   ```bash
   cd certificates
   npm install
   npm run db:remote
   npm run deploy
   ```

3. In the "TSPOTA Log Submissions" spreadsheet, open the Archive tab and choose
   File > Download > Comma Separated Values. Import that file under
   Certificates on the [log uploader's admin site](../uploader/README.md#the-admin-page). This brings in 2025 and 2026, without the email addresses.
4. In `site/src/_data/site.json`, set `certificatesUrl` to this Worker's
   address, with no slash at the end. Until then the site shows the Google version.

## Each year

Certificates open together with the scores, under
[Publish results](../uploader/README.md#publishing-results) on the admin site. They show the
results as published; nothing has to be copied.

## Changing the certificate

The wording of awards is in `src/certificate.js`, the layout in
`../site/src/assets/certificate-pdf.js`, and the logo is
`../site/src/assets/img/certificate-logo.png`. The layout follows
the original Google Docs template, which is no longer used.

`npm test` runs the automated tests, which also run the original script and
check that both say the same thing.

To try it on your own computer, follow the steps in
[registration](../registration/README.md), in this folder instead.
