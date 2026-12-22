# TSPOTA activator registration

A Cloudflare Worker behind the website's Register and Scheduled Activations
pages. The pages themselves are in `../site/`. Together they replace three Google
Apps Script projects:

| Original | Here |
| --- | --- |
| Registration form (`../apps-script/registration/`) | The site's Register page, which sends to `/api/register` |
| Scheduled activations list (`../apps-script/scheduled-activations/`) | The site's Scheduled Activations page, which reads `/activations.json`; also `/activations.csv` |
| Weekly park list update (`../apps-script/parks-updater/`) | Runs on Sundays; see `/admin/parks`. It keeps the list as it is if POTA suddenly lacks more than a tenth of the parks, and drops none from the start of a contest until 60 days after it |

It runs on Cloudflare's free plan and needs no domain of its own.

## Deploying

**Already set up on Tom's Cloudflare account** as the Worker `tspota-registration`
(database `tspota-logs`, shared with the log uploader). A change that adds a file to
`migrations/` needs `npm run db:remote` run first. The steps below are for
setting it up on another account.

**Deploy the [log uploader](../uploader/README.md) first.** This Worker uses the
same database: it reads the contest dates and keeps the uploader's park list up
to date.

1. Copy the `database_id` from `../uploader/wrangler.jsonc` into `wrangler.jsonc`, in
   place of the id there.
2. Install, create this Worker's tables, deploy, and choose an admin password.
   Anyone with the password can read registrants' email addresses.

   ```bash
   cd registration
   npm install
   npm run db:remote
   npm run deploy
   npx wrangler secret put ADMIN_PASSWORD
   ```

3. Open `/admin/parks` on the deployed address (any user name) and press
   **Update now**. The form has no parks to choose from until this is done.
4. In the "TSPOTA Activator Registrations" spreadsheet, open the Registrations
   tab and choose File > Download > Comma Separated Values. Import that file at
   `/admin`. Do the same with the Registration Archive tab to keep past years.
5. In `site/src/_data/site.json`, set `registrationUrl` to this Worker's
   address, with no slash at the end. Until then the site shows the Google versions.

People can still use the old form until step 5 is live, so import the
Registrations tab once more after it. Rows already imported are skipped.

## Each year

Nothing to do. Registrations are for the coming contest, worked out from the
contest dates set in the log uploader. The list of a finished contest stays up
for 60 days, then the next year's begins. Older years stay in `/admin`.

## Differences from the originals

- The weekly update sends no email, because Cloudflare only sends email from a
  domain you own. What changed is listed at `/admin/parks`.
- The update adds to and removes from the uploader's park list only what
  changed at POTA. The original replaced the whole list, so a park added by
  hand was lost.
- The park directory on the website is a file, `site/src/_data/parks.json`,
  and is not updated from here.
- A registration with a park but no day is refused. The original dropped any
  such park after the first without saying so.
- Registering again adds a new version. Only the newest is shown.

## Trying it on your own computer

```bash
cd uploader && npm install && npx wrangler d1 migrations apply tspota-logs --local --persist-to ../.wrangler-local
cd ../registration && npm install && npm run db:local
echo "ADMIN_PASSWORD=test" > .dev.vars
npm run dev
```

To see it with the site's pages, set `registrationUrl` to `http://localhost:8787`
and run `npm run dev` in `../site` as well.

`npm test` runs the automated tests, which also run the original script and
check that it stores the same thing.
