import { clearFieldError, fieldError } from './form-errors.js';

const $ = (id) => document.getElementById(id);
const form = $('registration');
const api = form.dataset.api; // The registration Worker.
const message = $('message');
const parks = new Map(); // What the park box shows -> reference.

const parksLoaded = fetch(`${api}/api/parks`)
  .then((response) => {
    if (!response.ok) throw new Error('No park list');
    return response.json();
  })
  .then((list) => {
    for (const park of list) {
      const label = `${park.reference} - ${park.name}`;
      parks.set(label, park.reference);
    }
  });
parksLoaded.catch(() => showError('The park list could not be loaded. Please reload the page.'));

// "us-3051", "ray roberts lake state park" or the full label.
function findPark(text) {
  const wanted = text.trim().toLowerCase();
  if (!wanted) return null;
  for (const [label, reference] of parks) {
    const [first, ...rest] = label.toLowerCase().split(' - ');
    if ([label.toLowerCase(), first, rest.join(' - ')].includes(wanted)) return { label, reference };
  }
  return null;
}

// The list of matching parks under a park box. A <datalist> would do this, but
// browsers draw it themselves, and Safari can make it white on white.
let lists = 0;
function addLookup(input, list) {
  const id = `parks-${++lists}`;
  list.id = id;
  input.setAttribute('aria-controls', id);
  let active = -1;

  const highlight = (index) => {
    active = index;
    [...list.children].forEach((option, i) => option.setAttribute('aria-selected', String(i === index)));
    if (index < 0) return input.removeAttribute('aria-activedescendant');
    input.setAttribute('aria-activedescendant', list.children[index].id);
    list.children[index].scrollIntoView({ block: 'nearest' });
  };
  const close = () => {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    highlight(-1);
  };
  const open = () => {
    // All parks when nothing is typed, or when a park is already chosen.
    const words = parks.has(input.value) ? [] : input.value.toLowerCase().split(/\s+/).filter(Boolean);
    const matches = [...parks.keys()].filter((label) => words.every((word) => label.toLowerCase().includes(word)));
    list.replaceChildren(...matches.map((label, i) => {
      const option = document.createElement('li');
      option.id = `${id}-${i}`;
      option.setAttribute('role', 'option');
      option.textContent = label;
      return option;
    }));
    if (matches.length === 0) return close();
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    highlight(words.length > 0 ? 0 : -1);
  };
  const choose = (option) => {
    input.value = option.textContent;
    close();
  };

  input.addEventListener('input', open);
  input.addEventListener('click', open);
  input.addEventListener('blur', close);
  input.addEventListener('keydown', (event) => {
    const count = list.children.length;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (list.hidden) return open();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      highlight(active < 0 && step < 0 ? count - 1 : (active + step + count) % count);
    } else if (event.key === 'Enter' && active >= 0) {
      event.preventDefault();
      choose(list.children[active]);
    } else if (event.key === 'Escape' && !list.hidden) {
      event.preventDefault();
      close();
    }
  });
  // Keep the cursor in the box, so that pressing on the list doesn't close it.
  list.addEventListener('mousedown', (event) => event.preventDefault());
  list.addEventListener('click', (event) => {
    const option = event.target.closest('li');
    if (option) choose(option);
  });
  // For someone who starts typing before the parks have arrived.
  parksLoaded.then(() => { if (document.activeElement === input && input.value) open(); }, () => {});
}

function addLocation() {
  const location = $('location').content.cloneNode(true).firstElementChild;
  const park = location.querySelector('.park');
  park.addEventListener('change', () => {
    const found = findPark(park.value);
    if (found) park.value = found.label;
  });
  addLookup(park, location.querySelector('[role=listbox]'));
  location.querySelector('.remove').addEventListener('click', () => {
    location.remove();
    numberLocations();
    $('add').focus();
  });
  $('locations').append(location);
  numberLocations();
  return location;
}

function numberLocations() {
  const all = document.querySelectorAll('.location');
  all.forEach((location, i) => {
    location.querySelector('legend').textContent = all.length === 1 ? 'Park' : `Park ${i + 1}`;
    location.querySelector('.remove').hidden = all.length === 1;
  });
}

function showError(text) {
  message.textContent = text;
  message.hidden = false;
}

// The form's contents, or null after pointing at the first problem.
function readForm() {
  message.hidden = true;
  clearFieldError(form);
  const fail = (text, field) => {
    fieldError(field, text);
    return null;
  };
  const checked = (parent) => [...parent.querySelectorAll('input[type=checkbox]:checked')].map((box) => box.value);

  const callsign = $('callsign').value.toUpperCase().replace(/\s/g, '');
  if (!/^[A-Z0-9/]{3,15}$/.test(callsign)) return fail('Please enter a valid callsign, for example W5ABC.', $('callsign'));
  if (!$('name').value.trim()) return fail('Please enter your name.', $('name'));
  if (!$('email').value || !$('email').validity.valid) return fail('Please enter a valid email address.', $('email'));
  if (!$('operatingClass').value) return fail('Please select an operating class.', $('operatingClass'));
  if (!$('powerClass').value) return fail('Please select a power class.', $('powerClass'));
  const modes = checked(form.querySelector('fieldset'));
  if (modes.length === 0) return fail('Please select at least one mode.', form.querySelector('[name=modes]'));

  const locations = [];
  for (const [i, location] of [...document.querySelectorAll('.location')].entries()) {
    const park = location.querySelector('.park');
    const days = checked(location);
    if (i > 0 && !park.value.trim() && days.length === 0) continue; // Added, never filled in.
    const found = findPark(park.value);
    if (!found) return fail('Please choose a park from the list.', park);
    if (days.length === 0) {
      return fail(`Please select at least one day for ${found.label}.`, location.querySelector('input[type=checkbox]'));
    }
    locations.push({ reference: found.reference, days });
  }
  return {
    callsign, name: $('name').value, email: $('email').value, operatingClass: $('operatingClass').value,
    powerClass: $('powerClass').value, modes, locations, comments: $('comments').value,
  };
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const data = readForm();
  if (!data) return;
  const button = $('submit');
  button.disabled = true;
  button.textContent = 'Submitting…';
  try {
    const response = await fetch(`${api}/api/register`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data),
    });
    const result = await response.json();
    if (!result.success) throw new Error(result.message);
    $('done-text').textContent = `${data.callsign} is registered for TSPOTA ${result.year}. To change anything, submit the form again with the same callsign.`;
    form.hidden = true;
    $('done').hidden = false;
    $('done').focus();
  } catch (error) {
    // A TypeError or SyntaxError means no usable answer came back.
    showError(error.constructor === Error ? error.message : 'The registration could not be sent. Please check your connection and try again.');
    message.focus();
  }
  button.disabled = false;
  button.textContent = 'Submit registration';
});

$('add').addEventListener('click', () => addLocation().querySelector('.park').focus());

$('again').addEventListener('click', () => {
  form.reset();
  $('locations').replaceChildren();
  addLocation();
  $('done').hidden = true;
  form.hidden = false;
  $('callsign').focus();
});

const first = addLocation();
// The park map links here with a park already chosen.
const chosen = new URLSearchParams(location.search).get('park');
if (chosen) {
  parksLoaded.then(() => {
    const park = first.querySelector('.park');
    const found = findPark(chosen);
    if (found && !park.value) park.value = found.label;
  }, () => {});
}
