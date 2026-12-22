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
      $('parks').append(new Option('', label));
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

function addLocation() {
  const location = $('location').content.cloneNode(true).firstElementChild;
  const park = location.querySelector('.park');
  park.addEventListener('change', () => {
    const found = findPark(park.value);
    if (found) park.value = found.label;
  });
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

function showError(text, field) {
  message.textContent = text;
  message.hidden = false;
  field?.setAttribute('aria-invalid', 'true');
  field?.focus();
}

// The form's contents, or null after pointing at the first problem.
function readForm() {
  message.hidden = true;
  for (const field of form.querySelectorAll('[aria-invalid]')) field.removeAttribute('aria-invalid');
  const fail = (text, field) => {
    showError(text, field);
    return null;
  };
  const checked = (parent) => [...parent.querySelectorAll('input[type=checkbox]:checked')].map((box) => box.value);

  const callsign = $('callsign').value.toUpperCase().replace(/\s/g, '');
  if (!/^[A-Z0-9/]{3,15}$/.test(callsign)) return fail('Please enter a valid call sign.', $('callsign'));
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
    $('done-text').textContent = `${data.callsign} is registered for TSPOTA ${result.year}. To change anything, submit the form again with the same call sign.`;
    form.hidden = true;
    $('done').hidden = false;
    $('done').focus();
  } catch (error) {
    // A TypeError or SyntaxError means no usable answer came back.
    showError(error.constructor === Error ? error.message : 'The registration could not be sent. Please check your connection and try again.');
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

addLocation();
