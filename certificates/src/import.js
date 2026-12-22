// Reads a CSV of the Archive tab of the "TSPOTA Log Submissions" spreadsheet.

// Certificates began in 2025; the older rows have no class or bonuses.
const FIRST_YEAR = 2025;

export function readArchiveCsv(text) {
  const [header = [], ...lines] = parseCsv(text);
  const column = new Map(header.map((name, i) => [name.trim().toLowerCase(), i]));
  for (const name of ['contest year', 'callsign', 'total score', 'operator class', 'parks activated', 'parks worked', 'k5lrk bonus', 'multiple parks bonus', 'club callsign']) {
    if (!column.has(name)) throw new Error(`This is not a CSV of the Archive tab: it has no "${name}" column.`);
  }
  const rows = [];
  lines.forEach((line, i) => {
    const get = (name) => (line[column.get(name)] ?? '').trim();
    const year = Number(get('contest year'));
    if (!get('callsign') || !(year >= FIRST_YEAR)) return;
    const score = Number(get('total score').replace(/,/g, ''));
    if (!Number.isInteger(score)) throw new Error(`Line ${i + 2} (${get('callsign')}) has no readable score.`);
    rows.push({
      contest_year: year,
      callsign: get('callsign'),
      club_callsign: get('club callsign'),
      operator_class: get('operator class'),
      total_score: score,
      parks_activated: parkCount(get('parks activated')),
      parks_worked: parkCount(get('parks worked')),
      k5lrk_bonus: isYes(get('k5lrk bonus')),
      multi_park_bonus: isYes(get('multiple parks bonus')),
    });
  });
  return rows;
}

const parkCount = (cell) => (cell ? cell.split('\n').length : 0);
// The sheet has TRUE/FALSE in some rows and a number of points in others.
const isYes = (cell) => (['', '0', 'FALSE', 'NO'].includes(cell.toUpperCase()) ? 0 : 1);

// Rows as arrays of cells. Quoted cells may hold commas, quotes and newlines.
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const input = text.replace(/^\ufeff/, '');
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (input[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"') {
      quoted = true;
    } else if (c === ',' || c === '\n') {
      row.push(cell);
      cell = '';
      if (c === '\n') { rows.push(row); row = []; }
    } else if (c !== '\r') {
      cell += c;
    }
  }
  if (cell !== '' || row.length > 0) rows.push([...row, cell]);
  return rows;
}
