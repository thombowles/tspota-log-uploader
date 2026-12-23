# TSPOTA activator registration

A Cloudflare Worker behind the website's Register and Scheduled Activations
pages. The pages themselves are in `../site/`. Together they replace three Google
Apps Script projects:

| Original | Here |
| --- | --- |
| Registration form (`../apps-script/registration/`) | The site's Register page, which sends to `/api/register` |
| Scheduled activations list (`../apps-script/scheduled-activations/`) | The site's Scheduled Activations page, which reads `/activations.json`; also `/activations.csv` |
| Weekly park list update (`../apps-script/parks-updater/`) | Runs on Sundays in the log uploader (`../uploader/src/park-updates.js`); see Settings on its admin site. It keeps the list as it is if POTA suddenly lacks more than a tenth of the parks, and drops none from the start of a contest until 60 days after it |

It runs on Cloudflare's free plan and needs no domain of its own. Registrations are
managed on the [log uploader's admin site](../uploader/README.md#the-admin-page),
which uses `src/registrations.js` and `src/year.js` from here.

## Deploying

**Already set up on Tom's Cloudflare account** as the Worker `tspota-registration`
(database `tspota-logs`, shared with the log uploader). A change that adds a file to
`migrations/` needs `npm run db:remote` run first. The steps below are for
setting it up on another account.

**Deploy the [log uploader](../uploader/README.md) first.** This Worker uses the
same database, with the contest dates and parks the uploader keeps.

1. Copy the `database_id` from `../uploader/wrangler.jsonc` into `wrangler.jsonc`, in
   place of the id there, and set `ADMIN_URL` to the uploader's `/admin` address.
2. Install, create this Worker's tables and deploy.

   ```bash
   cd registration
   npm install
   npm run db:remote
   npm run deploy
   ```

3. On the uploader's admin site, open Dates and parks and press **Update now** under
   "Weekly update from POTA". The form has no parks to choose from until this is done.
4. In the "TSPOTA Activator Registrations" spreadsheet, open the Registrations
   tab and choose File > Download > Comma Separated Values. Import that file
   under Registrations on the admin site. Do the same with the Registration Archive tab to keep past years.
5. In `site/src/_data/site.json`, set `registrationUrl` to this Worker's
   address, with no slash at the end. Until then the site shows the Google versions.

People can still use the old form until step 5 is live, so import the
Registrations tab once more after it. Rows already imported are skipped.

## Who is on the air

`/spots.json` lists the stations on the air from the contest's parks, for the site's
On the Air Now page. It comes from the public spots at [POTA](https://pota.app), is
asked for only between the contest dates set in the log uploader, and is kept for a
minute, so many visitors cost POTA one request.

## Each year

Nothing to do. Registrations are for the coming contest, worked out from the
contest dates set in the log uploader. The list of a finished contest stays up
for 60 days, then the next year's begins. Older years stay on the
admin site.

## Differences from the originals

- The weekly update sends no email, because Cloudflare only sends email from a
  domain you own. What changed is listed under Dates and parks on the admin site.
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
npm run dev
```

To see it with the site's pages, set `registrationUrl` to `http://localhost:8787`
and run `npm run dev` in `../site` as well.

`npm test` runs the automated tests, which also run the original script and
check that it stores the same thing.
