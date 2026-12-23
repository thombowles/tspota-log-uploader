import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// The styles and scripts right in the assets folder, not those below it.
// `path` is relative to that folder.
export const isFingerprinted = (path) => /^[^\\/]+\.(css|js)$/.test(path);

// A short name that changes whenever any of those files, or `others`, does.
export function fingerprint(folder, others = []) {
  const hash = createHash("sha256");
  for (const name of readdirSync(folder).sort()) {
    if (/\.(css|js)$/.test(name)) hash.update(name).update(readFileSync(join(folder, name)));
  }
  for (const path of others) hash.update(path).update(readFileSync(path));
  return `v-${hash.digest("hex").slice(0, 10)}`;
}
