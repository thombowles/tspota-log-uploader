# Contest rehearsal

A practice run of contest weekend. Made-up stations register, send logs of
ordinary and very large sizes all at once, and an organiser goes through every
admin page. It runs on a separate test copy on Cloudflare, with its own
database and backup storage, so nothing here touches the live site.

It answers two questions: does everything still work with a full contest's
entries in it, and does each request stay within the 10 ms of processing (CPU)
time that Cloudflare's free plan allows.

## Running it

The test copy is the Worker `tspota-rehearsal`. Its build in Cloudflare does the
whole run, and is only ever started by hand:

1. In Cloudflare, open **tspota-rehearsal > Settings > Builds**, or use the API:
   `POST /accounts/{account}/builds/triggers/c17896c2-ef16-4e73-8eb5-353b01b26c7b/builds`
   with the body `{"branch":"main"}`.
2. The end of the build log has a table with every case, how long it took and
   how it was answered, then the problems found. The build fails if there are any.
3. The processing times are in the Worker's logs for a few days (**Observability**).
   Each request's address ends in `case=`, the name used in the table. The API
   for it is `POST /accounts/{account}/workers/observability/telemetry/query`;
   the fields are `$workers.cpuTimeMs` and `$workers.outcome`.

A build holds up other builds while it runs, about two minutes, so don't start
one while a change is waiting to be published.

What a run uses of the free plan's day, which the live site shares: about 600 of
100,000 requests, 80,000 of 5 million database rows read, and about 150 of 1,000
KV writes. Because of the KV writes, stop at three runs a day.

## How it works

| Path | What it is |
| --- | --- |
| `rehearse.mjs` | Deploys the copy, plays all the stations, checks each score against `uploader/src/scoring.js`, and reports |
| `logs.mjs` | Makes up the logs. Callsigns start with Q, which nobody has |
| `src/index.js` | The live Workers' code in one Worker, plus a few steps for setting up |
| `wrangler.jsonc` | The copy's own database and storage |

Each run makes up a key and deploys the copy with it. Without the key the copy
answers nothing, so between runs it is closed. The database is emptied before
and after; the stored backups expire after a day.

`npm test` does a small run on a local database. When a live Worker gets a new
binding, or there is a new Worker or page, add it here too. What runs only in the
visitor's browser, such as the park map and the log check, is not part of this.
