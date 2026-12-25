// Dark mode of the admin pages.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const names = (file) => {
  const css = readFileSync(new URL(`../public/${file}`, import.meta.url), 'utf8');
  const [, rule] = css.match(/:root \{(.*?)\n\}/s);
  return [...rule.matchAll(/^ {2}(--[\w-]+):/gm)].map(([, name]) => name).sort();
};

test('every color has a dark version, apart from the logo\'s', () => {
  const logo = ['--green', '--green-mid', '--star'];
  assert.deepEqual(names('admin-dark.css'), names('admin-style.css').filter((name) => !logo.includes(name)));
});
