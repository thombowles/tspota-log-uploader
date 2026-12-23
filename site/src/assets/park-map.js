// The Park Map page: each contest park, and the stations registered for it. The
// registrations are read from the registration Worker each time the page opens.

import { texasMap } from './texas-map.js';

const $ = (id) => document.getElementById(id);
const root = $('park-map');
const status = $('map-status');
const DAYS = ['Friday', 'Saturday', 'Sunday'];

const parks = [...root.querySelectorAll('.park-list > li')].map((row) => ({
  row, ref: row.dataset.ref, name: row.dataset.name, lat: Number(row.dataset.lat), lon: Number(row.dataset.lon), stations: [],
}));
const byRef = new Map(parks.map((park) => [park.ref, park]));

// Text from registrants is only ever set as text, never as HTML.
function element(tag, text, className) {
  const made = document.createElement(tag);
  made.textContent = text;
  if (className) made.className = className;
  return made;
}

const loaded = fetch(`${root.dataset.api}/activations.json`).then((response) => {
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}).then(({ year, columns, rows }) => {
  const column = (name) => columns.indexOf(name);
  for (const row of rows) {
    const days = new Map(); // Reference -> the days the station is there.
    for (const day of DAYS) {
      for (const ref of new Set(String(row[column(`${day} Parks`)] || '').match(/US-\d{4,5}/g))) {
        days.set(ref, [...(days.get(ref) || []), day]);
      }
    }
    for (const [ref, there] of days) {
      byRef.get(ref)?.stations.push({ call: row[column('Call')], modes: String(row[column('Modes')]).split(', ').filter(Boolean), days: there });
    }
  }
  return year;
});

// "Fri, Sat · SSB, CW"
const when = (station) => `${station.days.map((day) => day.slice(0, 3)).join(', ')} · ${station.modes.join(', ')}`;

function stationList(park) {
  const list = element('ul', '', 'stations');
  for (const station of park.stations) {
    const item = element('li', '');
    item.append(element('strong', station.call), ` ${when(station)}`);
    list.append(item);
  }
  return list;
}

function claimLink(park) {
  const link = element('a', park.stations.length > 0 ? 'Activate this park too' : 'Claim this park');
  link.href = `/register/?park=${park.ref}`;
  link.setAttribute('aria-label', `${link.textContent}: ${park.name}`);
  return link;
}

function bubble(park) {
  const box = element('div', '', 'bubble');
  box.append(element('strong', park.name, 'bubble-title'), element('span', park.ref));
  box.append(park.stations.length > 0 ? stationList(park) : element('p', 'No activator yet.'));
  box.append(claimLink(park));
  return box;
}

let map;
function choose(park) {
  map.open(park.ref, bubble(park));
}

let year;
try {
  year = await loaded;
  for (const park of parks) {
    park.row.append(park.stations.length > 0 ? stationList(park) : element('p', 'No activator yet.', 'open-park'), claimLink(park));
  }
} catch (error) {
  console.error('Activations could not be loaded', error);
}

try {
  map = await texasMap($('map'), parks, year ? choose : (park) => park.row.scrollIntoView({ block: 'center' }));
  root.querySelector('.map-legend').hidden = !year;
  // A park's name in the list shows it on the map.
  for (const park of parks) {
    const title = park.row.querySelector('h2');
    const button = element('button', park.name, 'link');
    button.type = 'button';
    button.addEventListener('click', () => {
      map.goTo(park.ref);
      if (year) choose(park);
      $('map').scrollIntoView({ block: 'nearest' });
    });
    title.replaceChildren(button);
  }
} catch (error) {
  console.error('The map could not be drawn', error);
}

function update() {
  const [show, day, mode] = ['map-show', 'map-day', 'map-mode'].map((id) => $(id).value);
  const words = $('map-find').value.toLowerCase().split(/\s+/).filter(Boolean);
  const looks = new Map();
  for (const park of parks) {
    // With a day or mode chosen, only stations there then and on it count.
    const matching = park.stations.filter((s) => (!day || s.days.includes(day)) && (!mode || s.modes.includes(mode)));
    const look = matching.length > 0 ? 'claimed' : 'open';
    const text = `${park.ref} ${park.name} ${park.stations.map((s) => s.call).join(' ')}`.toLowerCase();
    const shown = (!show || show === look) && words.every((word) => text.includes(word));
    park.row.hidden = !shown;
    if (shown) looks.set(park.ref, look);
  }
  map?.close();
  map?.show(looks);
  const claimed = [...looks.values()].filter((look) => look === 'claimed').length;
  const suffix = day || mode ? ` ${[day && `on ${day}`, mode && `with ${mode}`].filter(Boolean).join(' ')}` : '';
  if (looks.size === 0) status.textContent = 'No parks match.';
  else status.textContent = `${looks.size} ${looks.size === 1 ? 'park' : 'parks'}: ${claimed} with an activator${suffix}, ${looks.size - claimed} open${suffix}.`;
}

if (year) {
  const form = root.querySelector('.map-filters');
  form.hidden = false;
  form.addEventListener('input', update);
  form.addEventListener('submit', (event) => event.preventDefault());
  update();
} else {
  map?.show(new Map(parks.map((park) => [park.ref, 'open'])));
  status.textContent = "The activators can't be loaded right now. Please try again later.";
}
