// The list of registered activations, read from the registration Worker each
// time the page opens.

const root = document.getElementById('activations');
const status = document.getElementById('activation-status');
const table = root.querySelector('table');
const body = table.tBodies[0];

// Text from registrants is only ever set as text, never as HTML.
function cell(tag, text) {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}

try {
  const response = await fetch(`${root.dataset.api}/activations.json`);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const { year, columns, rows } = await response.json();
  if (rows.length === 0) {
    root.querySelector('.directory-tools').hidden = true;
    status.textContent = `No activations are registered for ${year} yet.`;
  } else {
    show(columns, rows, `${rows.length} ${rows.length === 1 ? 'station' : 'stations'} registered for ${year}`);
  }
} catch (error) {
  console.error('Activations could not be loaded', error);
  status.textContent = "The list can't be loaded right now. Please try again later.";
}

function show(columns, rows, total) {
  for (const name of columns) {
    const header = document.createElement('th');
    header.scope = 'col';
    const button = cell('button', name);
    button.type = 'button';
    header.append(button);
    table.tHead.rows[0].append(header);
  }
  for (const row of rows) {
    const line = document.createElement('tr');
    line.append(...row.map((text, i) => {
      const td = cell('td', text);
      td.dataset.label = columns[i]; // Shown on phones, where each row is a card.
      return td;
    }));
    body.append(line);
  }
  status.textContent = total;
  for (const hidden of root.querySelectorAll('[hidden]')) hidden.hidden = false;

  document.getElementById('activation-search').addEventListener('input', (event) => {
    const term = event.target.value.trim().toLowerCase();
    let shown = 0;
    for (const row of body.rows) {
      row.hidden = ![...row.cells].some((c) => c.textContent.toLowerCase().includes(term));
      if (!row.hidden) shown++;
    }
    status.textContent = term ? `${shown} of ${rows.length} stations match` : total;
  });
}

table.tHead.addEventListener('click', (event) => {
  const header = event.target.closest('th');
  if (!header) return;
  const ascending = header.getAttribute('aria-sort') !== 'ascending';
  for (const other of table.tHead.rows[0].cells) other.removeAttribute('aria-sort');
  header.setAttribute('aria-sort', ascending ? 'ascending' : 'descending');
  const text = (row) => row.cells[header.cellIndex].textContent.trim();
  const sorted = [...body.rows].sort((a, b) => text(a).localeCompare(text(b), undefined, { sensitivity: 'base' }));
  body.append(...(ascending ? sorted : sorted.reverse()));
});
