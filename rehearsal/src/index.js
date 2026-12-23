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
  async fetch(request, workerEnv, ctx) {
    if (!workerEnv.ADMIN_PASSWORD || request.headers.get('x-rehearsal-key') !== workerEnv.ADMIN_PASSWORD) {
      return new Response('There is no rehearsal going on.', { status: 404 });
    }
    const env = { ...workerEnv, BACKUPS: storageFor(workerEnv.BACKUPS, `${workerEnv.RUN}/`) };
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

// The backup storage as this run sees it: empty at first, and gone after a day.
// Removing things instead would use up the free plan's 1,000 deletes a day.
function storageFor(kv, run) {
  return {
    get: (key, type) => kv.get(run + key, type),
    getWithMetadata: (key) => kv.getWithMetadata(run + key),
    put: (key, value, options) => kv.put(run + key, value, { ...options, expirationTtl: 86_400 }),
    async list({ prefix = '', ...options } = {}) {
      const list = await kv.list({ ...options, prefix: run + prefix });
      return { ...list, keys: list.keys.map((key) => ({ ...key, name: key.name.slice(run.length) })) };
    },
  };
}

async function setUp(step, request, env) {
  // Body: a list of SQL statements.
  if (step === 'sql') {
    const results = await env.DB.batch((await request.json()).map((sql) => env.DB.prepare(sql)));
    return results.at(-1).results;
  }
  // One run of the nightly backup, as if a little later: it leaves entries
  // from the last few minutes alone. Answers whether there was anything to do.
  if (step === 'backup') return runBackup(env, new Date(Date.now() + 10 * 60_000));
  throw new Error(`Unknown step ${step}`);
}
