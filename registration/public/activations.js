const table = document.getElementById('activations');
const body = table.tBodies[0];
const count = document.getElementById('count');
const total = count.textContent;

document.getElementById('search').addEventListener('input', (event) => {
  const term = event.target.value.trim().toLowerCase();
  let shown = 0;
  for (const row of body.rows) {
    const found = [...row.cells].some((cell) => cell.textContent.toLowerCase().includes(term));
    row.hidden = !found;
    if (found) shown++;
  }
  count.textContent = term ? `${shown} of ${body.rows.length} stations match` : total;
});

table.tHead.addEventListener('click', (event) => {
  const header = event.target.closest('th');
  if (!header) return;
  const ascending = header.getAttribute('aria-sort') !== 'ascending';
  for (const other of table.tHead.rows[0].cells) other.removeAttribute('aria-sort');
  header.setAttribute('aria-sort', ascending ? 'ascending' : 'descending');
  const text = (row) => row.cells[header.cellIndex].textContent.trim();
  const rows = [...body.rows].sort((a, b) => text(a).localeCompare(text(b), undefined, { sensitivity: 'base' }));
  body.append(...(ascending ? rows : rows.reverse()));
});
