// Copies what the certificate page needs from node_modules into public/vendor.
import fs from 'node:fs';

const root = new URL('../', import.meta.url);
const files = {
  'pdf-lib.min.js': 'pdf-lib/dist/pdf-lib.min.js',
  'fontkit.umd.min.js': '@pdf-lib/fontkit/dist/fontkit.umd.min.js',
  'roboto-400.woff': '@fontsource/roboto/files/roboto-latin-400-normal.woff',
  'roboto-700.woff': '@fontsource/roboto/files/roboto-latin-700-normal.woff',
};
fs.mkdirSync(new URL('public/vendor/', root), { recursive: true });
for (const [name, source] of Object.entries(files)) {
  fs.copyFileSync(new URL(`node_modules/${source}`, root), new URL(`public/vendor/${name}`, root));
}
