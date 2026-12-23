// Adds the years published on the log uploader's admin site to the Scores page,
// above the ones built into it (src/_data/scores.json). The list is read each
// time the page opens, so publishing a year needs no change to this site.

const years = document.querySelector('#years');

// make('p', 'Text', otherElement): text is only ever set as text, never as HTML.
function make(tag, ...children) {
  const element = document.createElement(tag);
  element.append(...children);
  return element;
}
const withId = (element, id) => Object.assign(element, { id });
const withClass = (element, className) => Object.assign(element, { className });
const station = (call) => Object.assign(make('a', call), { href: `/stations/${call}` });
const number = (n) => Number(n).toLocaleString('en-US');

function table(headings, rows) {
  const head = make('tr', ...headings.map((text) => Object.assign(make('th', text), { scope: 'col' })));
  return make('table', withClass(make('thead', head), 'visually-hidden'), make('tbody', ...rows));
}

function groups(list, id, tableFor) {
  return withClass(make('div', ...list.map((group, i) => (
    make('div', withId(make('h3', group.category), `${id}-${i + 1}`), tableFor(group.results))))), 'score-grid');
}

// The same as a year in src/scores/index.njk.
function season({ year, top, all }) {
  const topTable = (results) => withClass(table(['Place', 'Station', 'Points'], results.map((r) => (
    make('tr', make('td', r.place), make('td', make('strong', station(r.call))), withClass(make('td', `${number(r.score)} pts`), 'num'))))), 'places');
  const allTable = (results) => table(['Station', 'Points'], results.map((r) => (
    make('tr', make('td', station(r.call)), withClass(make('td', number(r.score)), 'num')))));
  const link = Object.assign(make('a', 'Certificate Download page'), { href: '/scores/certificate-download/' });
  return withId(withClass(make(
    'section',
    withId(make('h2', `${year} Top Scores`), `top-${year}`),
    groups(top, `top-${year}`, topTable),
    withId(make('h2', `${year} All Scores`), `all-${year}`),
    make('p', 'If your call is not on the Top Scores List, you can download your certificate in the ', link,
      ' to see your score and place within your operating class along with any certificates earned.'),
    make('details', make('summary', `All ${year} scores`), groups(all, `all-${year}`, allTable)),
  ), 'season'), `season-${year}`);
}

try {
  const response = await fetch(years.dataset.feed);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const { seasons } = await response.json();
  const fresh = seasons.filter(({ year }) => !document.getElementById(`season-${year}`));
  document.querySelector('.season').before(...fresh.map(season));
  years.querySelector('ul').prepend(...fresh.map(({ year }) => (
    make('li', Object.assign(make('a', String(year)), { href: `#season-${year}` })))));
  // A link to a year that was not on the page yet when it opened.
  if (fresh.some(({ year }) => location.hash === `#season-${year}`)) document.getElementById(location.hash.slice(1)).scrollIntoView();
} catch (error) {
  // The built-in years are still there.
  console.error('Published results could not be loaded', error);
}
