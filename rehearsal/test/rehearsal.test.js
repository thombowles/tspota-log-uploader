// A small rehearsal on a local database, so that it still works when it is needed.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { getPlatformProxy } from 'wrangler';
import worker from '../src/index.js';
import { rehearse, summary } from '../rehearse.mjs';

const file = (name) => fileURLToPath(new URL(`../${name}`, import.meta.url));

test('the test copy shares nothing with the live Workers', () => {
  const ids = (name) => fs.readFileSync(file(name), 'utf8').match(/"(database_id|id|name|namespace_id)": "[^"]+"/g);
  const own = ids('wrangler.jsonc');
  for (const live of ['uploader', 'registration', 'certificates']) {
    for (const id of ids(`../${live}/wrangler.jsonc`).filter((entry) => !/_LIMIT"/.test(entry))) assert.ok(!own.includes(id), `${live}: ${id}`);
  }
});

test('a small rehearsal runs through without problems', async () => {
  const platform = await getPlatformProxy({ configPath: file('wrangler.jsonc'), persist: false });
  try {
    const env = { ...platform.env, ADMIN_PASSWORD: 'key', RUN: 'test' };
    const send = (request) => worker.fetch(request, env, platform.ctx);
    const origin = 'https://rehearsal.example';
    assert.equal((await send(new Request(`${origin}/admin`))).status, 404);
    assert.equal((await send(new Request(`${origin}/photos.json`, { headers: { 'x-rehearsal-key': 'other' } }))).status, 404);

    const result = await rehearse(send, {
      origin, key: 'key', plan: { stations: 6, atOnce: 3, repeats: 1, registrations: 3, backupRuns: 10, askPota: false },
    });
    assert.deepEqual(result.problems, [], summary(result));
    assert.ok(result.cases.length > 40, summary(result));
  } finally {
    await platform.dispose();
  }
});
