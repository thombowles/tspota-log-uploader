// An in-memory D1 database with the tables of all three Workers, as they share one.

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getPlatformProxy } from 'wrangler';

export async function startPlatform() {
  const platform = await getPlatformProxy({
    configPath: fileURLToPath(new URL('../../wrangler.jsonc', import.meta.url)),
    persist: false,
  });
  for (const path of ['../../migrations/', '../../../registration/migrations/', '../../../certificates/migrations/']) {
    const folder = new URL(path, import.meta.url);
    const schema = fs.readdirSync(folder).sort().map((name) => fs.readFileSync(new URL(name, folder), 'utf8')).join('\n');
    const statements = schema.replace(/--.*$/gm, '').split(';').map((sql) => sql.trim()).filter(Boolean);
    await platform.env.DB.batch(statements.map((sql) => platform.env.DB.prepare(sql)));
  }
  return platform;
}
