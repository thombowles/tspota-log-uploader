// The On the Air Now page. The registration Worker says whether the contest is
// under way and, if so, which stations have been spotted at POTA.

import { texasMap } from './texas-map.js';

const $ = (id) => document.getElementById(id);
const root = $('on-the-air');
const status = $('air-status');
const list = $('air-list');
// The free plan counts every request, so not more often than this, and only
// while someone is looking.
const REFRESH_MS = 2 * 60_000;

// Lowest and highest kHz of the bands heard at parks.
const BANDS = [
  ['160m', 1800, 2000], ['80m', 3500, 4000], ['60m', 5250, 5450], ['40m', 7000, 7300], ['30m', 10100, 10150],
  ['20m', 14000, 14350], ['17m', 18068, 18168], ['15m', 21000, 21450], ['12m', 24890, 24990], ['10m', 28000, 29700],
  ['6m', 50000, 54000], ['2m', 144000, 148000], ['70cm', 420000, 450000],
];
const bandOf = (kHz) => BANDS.find(([, low, high]) => kHz >= low && kHz <= high)?.[0] || '';
const VOICE = ['SSB', 'USB', 'LSB', 'AM', 'FM'];
const kindOf = (mode) => (mode === 'CW' ? 'CW' : VOICE.includes(mode) ? 'SSB' : mode ? 'Digital' : '');

function element(tag, text, className) {
  const made = document.createElement(tag);
  made.textContent = text; // Never as HTML: anyone can post a spot.
  if (className) made.className = className;
  return made;
}

const minutes = (at) => {
  const ago = Math.max(0, Math.round((Date.now() - Date.parse(at)) / 60_000));
  return ago === 0 ? 'just now' : `${ago} min ago`;
};
// "14.285 MHz · 20m · SSB"
const where = (spot) => [
  spot.kHz && `${(spot.kHz / 1000).toFixed(4).replace(/0$/, '')} MHz`, bandOf(spot.kHz), spot.mode,
].filter(Boolean).join(' · ');

let spots = [];
let read = 0; // When the list was last read.
let updated = '';
let map;

function spotLine(spot, tag) {
  const line = element(tag, '');
  line.append(element('strong', spot.call, 'call'), element('span', where(spot), 'where'), element('span', `Spotted ${minutes(spot.at)}`, 'park-links'));
  return line;
}

function choose(park) {
  const box = element('div', '', 'bubble');
  box.append(element('strong', park.name, 'bubble-title'), element('span', park.ref));
  const here = shown().filter((spot) => spot.reference === park.ref);
  const stations = element('ul', '', 'stations');
  stations.append(...here.map((spot) => spotLine(spot, 'li')));
  box.append(here.length > 0 ? stations : element('p', 'Nobody spotted here right now.'));
  map.open(park.ref, box);
}

const shown = () => spots.filter((spot) => (
  (!$('air-mode').value || kindOf(spot.mode) === $('air-mode').value) && (!$('air-band').value || bandOf(spot.kHz) === $('air-band').value)));

function draw() {
  const now = shown();
  list.replaceChildren(...now.map((spot) => {
    const line = spotLine(spot, 'li');
    const park = element('button', spot.park, 'link');
    park.type = 'button';
    park.addEventListener('click', () => {
      const known = parks.find(({ ref }) => ref === spot.reference);
      if (!map || !known) return;
      map.goTo(known.ref);
      choose(known);
      $('map').scrollIntoView({ block: 'nearest' });
    });
    const place = element('span', '', 'place');
    place.append(park, ` ${spot.reference}`);
    line.querySelector('.where').after(place);
    return line;
  }));
  const on = new Set(now.map((spot) => spot.reference));
  map?.show(new Map(parks.map(({ ref }) => [ref, on.has(ref) ? 'claimed' : 'quiet'])));
  const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const filtered = now.length !== spots.length ? ' with this mode and band' : '';
  status.textContent = (now.length > 0
    ? `${count(now.length, 'station', 'stations')} on the air from ${count(on.size, 'park', 'parks')}${filtered}.`
    : `Nobody is spotted at a contest park right now${filtered}.`) + updated;
}

function bandChoices() {
  const select = $('air-band');
  const chosen = select.value;
  const heard = new Set([...spots.map((spot) => bandOf(spot.kHz)), chosen]);
  select.replaceChildren(select.options[0], ...BANDS.filter(([name]) => heard.has(name)).map(([name]) => new Option(name)));
  select.value = chosen;
}

const parks = JSON.parse($('map').dataset.parks);

async function refresh() {
  read = Date.now();
  let answer;
  try {
    const response = await fetch(`${root.dataset.api}/spots.json`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    answer = await response.json();
  } catch (error) {
    console.error('Spots could not be loaded', error);
    answer = { phase: root.dataset.phase || 'unknown', failed: true };
  }
  const started = root.dataset.phase !== answer.phase;
  root.dataset.phase = answer.phase;
  for (const part of root.querySelectorAll('[data-air]')) part.hidden = part.dataset.air !== answer.phase;
  if (answer.phase === 'during' && started) {
    try {
      map ||= await texasMap($('map'), parks, choose);
    } catch (error) {
      console.error('The map could not be drawn', error);
    }
  }
  if (answer.failed) {
    // Whatever was read before stays, with the time it was read.
    status.textContent = `The spots can't be read right now.${spots.length > 0 ? updated : ''} Trying again in two minutes.`;
  } else if (answer.phase === 'during') {
    spots = answer.spots;
    updated = ` Updated ${new Date(answer.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`;
    bandChoices();
    draw();
  } else {
    status.textContent = answer.phase === 'before' ? 'The contest has not started yet.' : 'The contest is over.';
  }
}

for (const id of ['air-mode', 'air-band']) $(id).addEventListener('input', () => { map?.close(); draw(); });
const due = () => {
  if (document.visibilityState === 'visible' && root.dataset.phase !== 'after' && Date.now() - read >= REFRESH_MS) refresh();
};
document.addEventListener('visibilitychange', due);
setInterval(due, 10_000);
refresh();
