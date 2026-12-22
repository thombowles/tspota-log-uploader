import assert from 'node:assert/strict';
import { test } from 'node:test';

import { centralToIso } from '../src/import.js';
import { yearFor } from '../src/year.js';

const at = (date) => Date.parse(`${date}T12:00:00Z`);

test('registrations are for the coming contest, even when the dates set are old', () => {
  assert.equal(yearFor('2027-04-18 23:59:59', at('2026-12-22')), 2027);
  assert.equal(yearFor('2026-04-19 23:59:59', at('2026-12-22')), 2027);
  assert.equal(yearFor('2026-04-19 23:59:59', at('2026-05-30')), 2026);
  assert.equal(yearFor('2026-04-19 23:59:59', at('2026-07-01')), 2027);
  assert.equal(yearFor('2024-04-21T23:59:59Z', at('2026-12-22')), 2027);
});

test('spreadsheet times are Texas time', () => {
  assert.equal(centralToIso('1/26/2025 17:13:14'), '2025-01-26T23:13:14.000Z');
  assert.equal(centralToIso('7/4/2025 0:05:00'), '2025-07-04T05:05:00.000Z');
  assert.equal(centralToIso('yesterday'), '');
});
