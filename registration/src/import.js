// Reads a CSV downloaded from the "TSPOTA Activator Registrations" spreadsheet,
// either its Registrations tab or its Registration Archive tab.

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

// Returns { rows, skipped }: rows ready for insertStatement, and the callsigns
// (or line numbers) left out because their time could not be read.
export function readRegistrationsCsv(text, currentYear) {
  const [header = [], ...lines] = parseCsv(text);
  const column = new Map(header.map((name, i) => [name.trim().toLowerCase(), i]));
  if (!column.has('call') || !column.has('time stamp')) {
    throw new Error('This is not a CSV of the registrations sheet: it has no Call and Time Stamp columns.');
  }
  const rows = [];
  const skipped = [];
  lines.forEach((line, i) => {
    const get = (name) => (line[column.get(name)] ?? '').trim();
    const callsign = get('call').toUpperCase();
    if (!callsign) return;
    const registeredAt = centralToIso(get('time stamp'));
    const year = column.has('contest year') ? Number(get('contest year')) : currentYear;
    if (!registeredAt || !Number.isInteger(year) || year < 2000) {
      skipped.push(`${callsign} (line ${i + 2})`);
      return;
    }
    rows.push({
      contest_year: year,
      registered_at: registeredAt,
      callsign,
      name: get('name'),
      email: get('email'),
      operating_class: get('operating class'),
      power_class: get('power class'),
      modes: get('modes'),
      friday: get('friday activation locations'),
      saturday: get('saturday activation locations'),
      sunday: get('sunday activation locations'),
      comments: get('comments'),
    });
  });
  return { rows, skipped };
}

const CENTRAL = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Chicago', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
});

// "10/21/2026 11:42:28", Texas time, to UTC. Returns '' when it is not a time.
export function centralToIso(value) {
  const match = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2}):(\d{2})$/);
  if (!match) return '';
  const [, mo, d, y, h, mi, s] = match.map(Number);
  const asUtc = Date.UTC(y, mo - 1, d, h, mi, s);
  // How far Texas time is behind UTC then: format the time there, compare.
  const p = Object.fromEntries(CENTRAL.formatToParts(asUtc).map((part) => [part.type, Number(part.value)]));
  const behind = asUtc - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return new Date(asUtc + behind).toISOString();
}
