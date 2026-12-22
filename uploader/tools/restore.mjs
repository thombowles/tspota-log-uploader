// Turns downloads from /admin/backups into SQL that fills an empty database.
// See "Restoring a backup" in the README.
//
//   node tools/restore.mjs tspota-2027-04-20.jsonl tspota-files-2027-1.jsonl > restore.sql

import fs from 'node:fs';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';

// D1 takes statements of up to 100,000 bytes, so longer text goes in by pieces.
const MAX_STATEMENT = 90_000;
const PIECE = 20_000; // characters; at most 4 bytes each, quotes included

function literal(value) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number') return String(value);
  // SQLite would stop reading the statement at a zero character.
  return `'${String(value).replace(/'/g, "''").replace(/\0/g, "'||char(0)||'")}'`;
}

function* insert(table, columns, values, key) {
  const whole = `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${values.map(literal).join(', ')});`;
  if (Buffer.byteLength(whole) <= MAX_STATEMENT) {
    yield whole;
    return;
  }
  const isLong = (value) => typeof value === 'string' && value.length > 1000;
  yield `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${values.map((v) => literal(isLong(v) ? '' : v)).join(', ')});`;
  const id = values[columns.indexOf(key)];
  for (const [i, value] of values.entries()) {
    if (isLong(value)) yield* append(table, key, id, columns[i], value);
  }
}

function* append(table, key, id, column, text) {
  for (let from = 0; from < text.length;) {
    let to = Math.min(from + PIECE, text.length);
    // Not between the two halves of an emoji.
    if (to < text.length && /[\ud800-\udbff]/.test(text[to - 1])) to -= 1;
    yield `UPDATE ${table} SET ${column} = COALESCE(${column}, '') || ${literal(text.slice(from, to))} WHERE ${key} = ${literal(id)};`;
    from = to;
  }
}

// `sources`: one (async) iterable of lines per download. Yields SQL
// statements. `report` gets what a person should know at the end.
export async function* restoreSql(sources, report = () => {}) {
  const expected = new Set();
  let rows = 0;
  let files = 0;
  for (const lines of sources) {
    let ended = false;
    for await (const line of lines) {
      if (!line) continue;
      const entry = JSON.parse(line);
      if ('end' in entry) {
        ended = true;
      } else if (entry.table) {
        const id = entry.columns.indexOf('id');
        for (const row of entry.rows) {
          if (entry.table === 'files') expected.add(row[id]);
          yield* insert(entry.table, entry.columns, row, 'id');
          rows += 1;
        }
      } else if (entry.file) {
        // From an entry later than the tables being restored.
        if (!expected.delete(entry.file.id)) continue;
        const { id, errors, qsos, data } = entry.file;
        if (errors !== null) yield* append('files', 'id', id, 'errors', errors);
        if (qsos !== null) yield* append('files', 'id', id, 'qsos', qsos);
        yield* insert('file_data', ['file_id', 'data'], [id, data], 'file_id');
        files += 1;
      }
    }
    if (!ended) throw new Error('A download is incomplete. Download it again.');
  }
  report({ rows, files, missing: [...expected] });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const names = process.argv.slice(2);
  if (names.length === 0) {
    console.error('Usage: node tools/restore.mjs tspota-<day>.jsonl [tspota-files-<year>-1.jsonl ...] > restore.sql');
    process.exit(1);
  }
  // The tables come first: they say which files belong to the entries.
  names.sort((a, b) => a.includes('files-') - b.includes('files-'));
  const sources = names.map((name) => readline.createInterface({ input: fs.createReadStream(name), crlfDelay: Infinity }));
  try {
    for await (const sql of restoreSql(sources, ({ rows, files, missing }) => {
      console.error(`${rows} rows and ${files} files.`);
      if (missing.length > 0) console.error(`${missing.length} files are not in these downloads: ${missing.slice(0, 5).join(', ')}`);
    })) {
      if (!process.stdout.write(`${sql}\n`)) await new Promise((resolve) => process.stdout.once('drain', resolve));
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
