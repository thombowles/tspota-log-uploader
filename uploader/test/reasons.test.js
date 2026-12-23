import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { explain, summarize } from '../src/reasons.js';

test('reasons are summed up in sentences, with duplicates last', () => {
  const missing = 'Missing park info in sig_info, APP_N1MM_EXCHANGE1, or comment';
  const groups = summarize([
    ['Duplicate'], ['Duplicate'], ['Duplicate'], [missing, 'Duplicate'], [missing],
    ['Callsign mismatch: Form:K5AAA, Log:K5BBB'], ['Something new'],
  ]);
  assert.deepEqual(groups.map(({ says, about, harmless }) => [says, about, harmless]), [
    ['2 QSOs have no park number', [], false],
    ['1 QSO was logged under another callsign', [['K5BBB', 1]], false],
    ['Something new (1)', [], false],
    ['4 QSOs are duplicates', [], true],
  ]);
});

test('parks that are not on the list are named, most QSOs first', () => {
  const bad = (park) => [`Activated park not valid: ${park}`];
  const [group] = summarize([bad('US-9998'), bad('US-9999'), bad('US-9999')]);
  assert.equal(group.says, '3 QSOs were made from a park that is not on the park list');
  assert.deepEqual(group.about, [['US-9999', 2], ['US-9998', 1]]);
});

test('every reason the scorer gives has an explanation', () => {
  const scoring = fs.readFileSync(new URL('../src/scoring.js', import.meta.url), 'utf8');
  const reasons = [
    ...[...scoring.matchAll(/reasons\.push\([`']([^`'$]+)/g)].map(([, text]) => text),
    'Missing frequency/band information', 'Invalid frequency or band',
  ].filter((text) => text !== 'frequencyProblem');
  assert.ok(reasons.length >= 12);
  assert.deepEqual(reasons.filter((reason) => !explain(reason).fix), []);
});
