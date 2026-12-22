// ADIF (.adi) reading.
//
// Each field is `<NAME:LENGTH[:TYPE]>value`. The value is read by its declared
// length when that length lands on the next tag. Loggers disagree on whether
// LENGTH counts bytes or characters, and some get it wrong, so otherwise the
// value is everything up to the next tag, which is what the Apps Script
// version always did.
//
// Real logs carry 50-70 fields per QSO and the contest uses a dozen, so the
// caller names the fields it wants. Finding the next wanted tag is left to the
// regex engine, which skips everything else much faster than a JavaScript loop
// can. That is what keeps a large log inside the Workers free plan's CPU limit.

// Same checks, and the same messages, as validateAdifFile in the Apps Script version.
export function adifFileErrors(text) {
  if (!text || text.trim() === '') return ['Empty ADIF file'];
  const errors = [];
  if (!/<eoh>/i.test(text)) errors.push('Invalid ADIF file: Missing <EOH> tag.');
  if (!/<eor>/i.test(text)) errors.push('Invalid ADIF file: No QSO records found (missing <EOR> tag).');
  return errors;
}

const LT = 60; // <
const GT = 62; // >
const COLON = 58;

// Any field with a value: used to tell an empty record from one that only has
// fields the caller did not ask for.
const ANY_FIELD = /<[^:>]+:\d+(?::[^>]*)?>[^<]/g;

/**
 * @param {string} text     the whole file
 * @param {string[]} fields lower-case names of the fields to keep
 * @returns {object[]} one object per QSO record, keyed by lower-case field name
 */
export function parseADIF(text, fields) {
  const eoh = text.search(/<eoh>/i);
  if (eoh === -1) return [];

  // Tags are matched on a lower-cased copy, which lets the regex be
  // case-sensitive (faster). Lower-casing can change the length of unusual
  // text; then positions would no longer line up, so match on the original.
  const lower = text.toLowerCase();
  const aligned = lower.length === text.length;
  const hay = aligned ? lower : text;
  const names = fields.map((name) => name.replace(/[^a-z0-9_]/g, '\\$&')).join('|');
  // Stops just past "<eor>" or just past the colon of "<name:".
  const tag = new RegExp(`<(?:eor>|(?:${names}):)`, aligned ? 'g' : 'gi');

  const size = text.length;
  const qsos = [];
  let qso = {};
  let hasFields = false;
  let recordStart = eoh + 5;
  tag.lastIndex = recordStart;

  while (tag.test(hay)) {
    const at = tag.lastIndex;

    if (hay.charCodeAt(at - 1) === GT) {
      // <EOR>. A record with none of the wanted fields still counts as a QSO
      // if it has any field at all.
      if (hasFields || hasAnyField(text, recordStart, at)) qsos.push(qso);
      qso = {};
      hasFields = false;
      recordStart = at;
      continue;
    }

    // <name:LENGTH[:TYPE]>
    let p = at;
    let length = 0;
    for (let code; (code = hay.charCodeAt(p)) >= 48 && code <= 57; p++) length = length * 10 + (code - 48);
    if (p === at) continue; // no length: not a field
    let close = p;
    if (hay.charCodeAt(p) === COLON) close = hay.indexOf('>', p);
    else if (hay.charCodeAt(p) !== GT) continue;
    if (close === -1) break;

    const start = close + 1;
    let next = text.indexOf('<', start);
    if (next === -1) next = size;
    let end = next;
    if (length > 0 && start + length <= size && start + length !== next) {
      // Trust the declared length only if nothing but whitespace sits between
      // the end of the value and a following tag.
      let j = start + length;
      while (j < size && text.charCodeAt(j) <= 32) j++;
      if (j === size || text.charCodeAt(j) === LT) end = start + length;
    }

    if (end > start) {
      const name = hay.slice(hay.lastIndexOf('<', at - 1) + 1, at - 1);
      qso[aligned ? name : name.toLowerCase()] = text.slice(start, end).trim();
      hasFields = true;
    }
    tag.lastIndex = end;
  }

  if (hasFields || hasAnyField(text, recordStart, size)) qsos.push(qso);
  return qsos;
}

function hasAnyField(text, from, to) {
  ANY_FIELD.lastIndex = from;
  const match = ANY_FIELD.exec(text);
  return match !== null && match.index < to;
}
