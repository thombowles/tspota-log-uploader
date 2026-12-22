import assert from 'node:assert/strict';
import test from 'node:test';

import { adifFileErrors, parseADIF } from '../src/adif.js';

const FIELDS = ['call', 'band', 'mode', 'comment', 'sig_info'];

test('keeps only the requested fields, keyed in lower case', () => {
  const qsos = parseADIF('<ADIF_VER:5>3.1.4 <EOH>\n<CALL:5>W5AAA <BAND:3>20M <RST_SENT:2>59 <eor>\n<call:5>W5AAB <Mode:2>CW <EOR>', FIELDS);
  assert.deepEqual(qsos, [{ call: 'W5AAA', band: '20M' }, { call: 'W5AAB', mode: 'CW' }]);
});

test('ignores everything before <EOH>, including field-like text in the header', () => {
  assert.deepEqual(parseADIF('<CALL:5>HEADR <EOH><CALL:5>W5AAA<EOR>', FIELDS), [{ call: 'W5AAA' }]);
});

test('a value may contain "<" when the declared length covers it', () => {
  const qsos = parseADIF('<EOH><COMMENT:13>a <b> c <d> e <CALL:5>W5AAA <EOR>', FIELDS);
  assert.deepEqual(qsos, [{ comment: 'a <b> c <d> e', call: 'W5AAA' }]);
});

test('a wrong declared length falls back to "everything up to the next tag"', () => {
  // Too short, too long, and a length counted in bytes for a non-ASCII value.
  const qsos = parseADIF('<EOH><COMMENT:2>hello there <CALL:9>W5AAA <SIG_INFO:8>Zoë park<EOR>', FIELDS);
  assert.deepEqual(qsos, [{ comment: 'hello there', call: 'W5AAA', sig_info: 'Zoë park' }]);
});

test('accepts a data type after the length', () => {
  assert.deepEqual(parseADIF('<EOH><CALL:5:S>W5AAA <BAND:3:E>20M <EOR>', FIELDS), [{ call: 'W5AAA', band: '20M' }]);
});

test('a last record without <EOR> is still read', () => {
  assert.deepEqual(parseADIF('<EOH><CALL:5>W5AAA <EOR><CALL:5>W5AAB', FIELDS), [{ call: 'W5AAA' }, { call: 'W5AAB' }]);
});

test('a record with only other fields is an (empty) QSO; a record with no fields is not', () => {
  assert.deepEqual(parseADIF('<EOH><RST_SENT:2>59 <EOR>\n\n<EOR>\n<CALL:5>W5AAA <EOR>', FIELDS), [{}, { call: 'W5AAA' }]);
});

test('empty values are skipped, and field names cannot touch Object.prototype', () => {
  const qsos = parseADIF('<EOH><CALL:5>W5AAA <COMMENT:0><__proto__:3>bad <BAND:3>20M <EOR>', [...FIELDS, '__proto__']);
  assert.equal(Object.getPrototypeOf(qsos[0]), Object.prototype);
  assert.equal(qsos[0].call, 'W5AAA');
  assert.equal(qsos[0].band, '20M');
  assert.equal('comment' in qsos[0], false);
});

test('text whose lower-case form has a different length is still parsed correctly', () => {
  // "İ" becomes two characters when lower-cased, which would shift every position after it.
  const qsos = parseADIF('<EOH><COMMENT:8>İstanbul <CALL:5>W5AAA <BAND:3>20M <EOR><CALL:5>W5AAB <EOR>', FIELDS);
  assert.deepEqual(qsos, [{ comment: 'İstanbul', call: 'W5AAA', band: '20M' }, { call: 'W5AAB' }]);
});

test('no <EOH> means no QSOs', () => {
  assert.deepEqual(parseADIF('<CALL:5>W5AAA <EOR>', FIELDS), []);
});

test('file checks use the wording of the Apps Script version', () => {
  assert.deepEqual(adifFileErrors(''), ['Empty ADIF file']);
  assert.deepEqual(adifFileErrors(' \n '), ['Empty ADIF file']);
  assert.deepEqual(adifFileErrors('<CALL:5>W5AAA'), [
    'Invalid ADIF file: Missing <EOH> tag.',
    'Invalid ADIF file: No QSO records found (missing <EOR> tag).',
  ]);
  assert.deepEqual(adifFileErrors('<eoh><CALL:5>W5AAA<eor>'), []);
});
