// The three live Workers in one, for the contest rehearsal (../README.md).
//
//   /registration/...   the registration Worker
//   /certificates/...   the certificates Worker
//   /rehearsal/...      setting up, below
//   anything else       the log uploader, with the admin site
//
// Every request needs the key of this rehearsal in a header. It is made up for
// each run, so between runs the copy answers nobody.

import certificates from '../../certificates/src/index.js';
import registration from '../../registration/src/index.js';
import { runBackup } from '../../uploader/src/backup.js';
import uploader from '../../uploader/src/index.js';

const OTHERS = { registration, certificates };

export default {
  async fetch(request, env, ctx) {
    if (!env.ADMIN_PASSWORD || request.headers.get('x-rehearsal-key') !== env.ADMIN_PASSWORD) {
      return new Response('There is no rehearsal going on.', { status: 404 });
    }
    const url = new URL(request.url);
    const [, first, second] = url.pathname.split('/');
    if (first === 'rehearsal') return Response.json(await setUp(second, request, env));
    if (Object.hasOwn(OTHERS, first)) {
      url.pathname = url.pathname.slice(first.length + 1);
      return OTHERS[first].fetch(new Request(url, request), env, ctx);
    }
    return uploader.fetch(request, env, ctx);
  },
};

async function setUp(step, request, env) {
  // Body: a list of SQL statements.
  if (step === 'sql') {
    const results = await env.DB.batch((await request.json()).map((sql) => env.DB.prepare(sql)));
    return results.at(-1).results;
  }
  // Removes up to 100 stored backups; answers where to go on, or null. The list
  // can still show what was just removed, so going on is safer than starting over.
  if (step === 'empty-backups') {
    const list = await env.BACKUPS.list({ limit: 100, cursor: new URL(request.url).searchParams.get('cursor') || undefined });
    await Promise.all(list.keys.map((key) => env.BACKUPS.delete(key.name)));
    return list.list_complete ? null : list.cursor;
  }
  // One run of the nightly backup, as if a little later: it leaves entries
  // from the last few minutes alone. Answers whether there was anything to do.
  if (step === 'backup') return runBackup(env, new Date(Date.now() + 10 * 60_000));
  throw new Error(`Unknown step ${step}`);
}
