// Log upload form. Each log and photo goes to the uploader Worker in its own
// request, then the form fields are sent with the ids of those uploads and the
// score comes back. All reading of logs and scoring happens in the Worker.

import { clearFieldError, fieldError } from './form-errors.js';

const MAX_LOG_BYTES = 1_500_000;
const MAX_LOGS = 25;
const MAX_PHOTOS = 12;
const MAX_PHOTO_BASE64_LENGTH = 1_400_000;
const EMAIL = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const CLUB_CALLSIGN = /^[A-Z]{1,2}[0-9][A-Z]{1,3}$/;

const $ = (id) => document.getElementById(id);
const form = $('log-upload');
const api = form.dataset.api; // The uploader Worker.

// Chosen files: { file, id, preview }. `id` is set once uploaded, so trying
// again after an error does not upload the same file twice.
let logs = [];
let photos = [];

const isActivator = () => !['', 'SO'].includes($('operatorClass').value);
const callsign = (id) => $(id).value.toUpperCase().replace(/\s/g, '');
const photoConsent = () => form.querySelector('[name=photoConsent]:checked')?.value || '';

function showActivatorFields() {
  $('activator').hidden = !isActivator();
}
$('operatorClass').addEventListener('change', showActivatorFields);

// ---- Messages -------------------------------------------------------------

function clearMessages() {
  $('message').hidden = true;
  $('progress').textContent = '';
  clearFieldError(form);
}

function showError(text) {
  $('message').textContent = text;
  $('message').hidden = false;
}

// ---- Choosing files -------------------------------------------------------

// Dropping a file beside a drop zone would otherwise leave the page.
for (const type of ['dragover', 'drop']) window.addEventListener(type, (event) => event.preventDefault());

function setUpPicker(zone, input, button, add) {
  const take = (files) => {
    clearMessages();
    const problems = add([...files]);
    if (problems.length > 0) fieldError(button, problems.join('\n'));
  };
  for (const type of ['dragenter', 'dragover']) zone.addEventListener(type, () => zone.classList.add('over'));
  for (const type of ['dragleave', 'drop']) zone.addEventListener(type, () => zone.classList.remove('over'));
  zone.addEventListener('drop', (event) => take(event.dataTransfer.files));
  button.addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    take(input.files);
    input.value = ''; // So a file can be picked again after removing it.
  });
}

const has = (list, file) => list.some(({ file: other }) => (
  other.name === file.name && other.size === file.size && other.lastModified === file.lastModified
));

function addLogs(files) {
  const problems = [];
  for (const file of files) {
    if (!/\.(adi|adif)$/i.test(file.name)) problems.push(`${file.name} is not an ADIF file (.adi or .adif).`);
    else if (file.size > MAX_LOG_BYTES) problems.push(`${file.name} is larger than 1.5 MB. Please split it and add the parts.`);
    else if (file.size === 0) problems.push(`${file.name} is empty.`);
    else if (has(logs, file)) continue;
    else if (logs.length >= MAX_LOGS) {
      problems.push(`You can add up to ${MAX_LOGS} log files.`);
      break;
    } else logs.push({ file, id: null });
  }
  renderLogs();
  return problems;
}

function addPhotos(files) {
  const problems = [];
  for (const file of files) {
    if (!file.type.startsWith('image/')) problems.push(`${file.name} is not a photo.`);
    else if (has(photos, file)) continue;
    else if (photos.length >= MAX_PHOTOS) {
      problems.push(`You can add up to ${MAX_PHOTOS} photos.`);
      break;
    } else photos.push({ file, id: null, preview: URL.createObjectURL(file) });
  }
  renderPhotos();
  return problems;
}

function fileItem(entry, onRemove) {
  const item = document.createElement('li');
  if (entry.preview) {
    const image = document.createElement('img');
    image.src = entry.preview;
    image.alt = '';
    item.append(image);
  }
  const name = document.createElement('span');
  name.textContent = entry.file.name;
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'button secondary remove';
  remove.textContent = 'Remove';
  remove.setAttribute('aria-label', `Remove ${entry.file.name}`);
  remove.addEventListener('click', onRemove);
  item.append(name, remove);
  return item;
}

function renderLogs() {
  $('log-list').replaceChildren(...logs.map((entry) => fileItem(entry, () => {
    logs = logs.filter((other) => other !== entry);
    renderLogs();
    $('choose-logs').focus();
  })));
}

function renderPhotos() {
  $('consent').hidden = photos.length === 0;
  $('photo-list').replaceChildren(...photos.map((entry) => fileItem(entry, () => {
    URL.revokeObjectURL(entry.preview);
    photos = photos.filter((other) => other !== entry);
    renderPhotos();
    $('choose-photos').focus();
  })));
}

setUpPicker($('log-drop'), $('logs'), $('choose-logs'), addLogs);
setUpPicker($('photo-drop'), $('photos'), $('choose-photos'), addPhotos);

// ---- Sending --------------------------------------------------------------

// Tells the organisers about a failure the Worker could not record itself.
function reportProblem(fileName, message) {
  fetch(`${api}/api/problem`, {
    method: 'POST', body: JSON.stringify({ callsign: callsign('callsign'), fileName, message }),
  }).catch(() => {});
}

async function post(path, body, contentType, fileName = '') {
  let result;
  try {
    const response = await fetch(api + path, { method: 'POST', body, headers: { 'content-type': contentType } });
    result = await response.json();
  } catch {
    // Either the connection failed, or Cloudflare stopped the Worker and
    // answered with an error page, which this page is not allowed to read.
    reportProblem(fileName, `No usable answer from the server for ${path.split('?')[0]}`);
    throw new Error(`The server did not answer${fileName ? ` for ${fileName}` : ''}. Please check your connection and try again.`
      + (/\.adif?$/i.test(fileName) ? ' If it keeps happening with a large log, split it into smaller files.' : ''));
  }
  if (!result.success) throw new Error(result.message);
  return result;
}

// text/plain, so the browser need not ask permission before every upload.
function upload(kind, name, body) {
  const query = new URLSearchParams({ kind, name, callsign: callsign('callsign') });
  return post(`/api/files?${query}`, body, 'text/plain; charset=utf-8', name);
}

// Photos are scaled down in the browser and sent as base64 JPEG, so a phone
// photo of several megabytes becomes a few hundred kilobytes.
async function photoAsBase64(file) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error(`${file.name} could not be read as a photo. Please use a JPEG or PNG.`);
  }
  const canvas = document.createElement('canvas');
  for (const [longSide, quality] of [[1600, 0.82], [1280, 0.75], [1024, 0.7]]) {
    const scale = Math.min(1, longSide / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const base64 = canvas.toDataURL('image/jpeg', quality).split(',')[1] || '';
    if (base64 && base64.length <= MAX_PHOTO_BASE64_LENGTH) return base64;
  }
  throw new Error(`${file.name} is too large to upload. Please use a smaller photo.`);
}

// The first thing to fix, as [message, field], or null.
function findProblem() {
  if (!callsign('callsign')) return ['Please enter your station callsign.', $('callsign')];
  if (!EMAIL.test($('email').value.trim())) return ['Please enter a valid email address (e.g., user@domain.com).', $('email')];
  if (!$('operatorClass').value) return ['Please select an operator class.', $('operatorClass')];
  if (!$('powerClass').value) return ['Please select a power class.', $('powerClass')];
  if (isActivator()) {
    if (callsign('clubCallsign') && !CLUB_CALLSIGN.test(callsign('clubCallsign'))) {
      return ['Please enter a valid club callsign (e.g., W1AW), or leave it empty.', $('clubCallsign')];
    }
    if (photos.length > 0 && !photoConsent()) {
      return ['Please tell us whether we can use your photos to help promote TSPOTA.', form.querySelector('[name=photoConsent]')];
    }
  }
  if (logs.length === 0) return ['Please add at least one ADIF file.', $('choose-logs')];
  return null;
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearMessages();
  const problem = findProblem();
  if (problem) {
    fieldError(problem[1], problem[0]);
    return;
  }

  // Nothing may change under an upload that is under way.
  const sendPhotos = isActivator() ? photos : [];
  const fields = {
    callsign: callsign('callsign'),
    email: $('email').value.trim(),
    operatorClass: $('operatorClass').value,
    powerClass: $('powerClass').value,
    clubCallsign: callsign('clubCallsign'),
    activationReport: $('activationReport').value,
    photoConsent: photoConsent(),
  };
  form.inert = true;
  $('submit').disabled = true;
  try {
    const total = logs.length + sendPhotos.length;
    let done = 0;
    for (const entry of logs) {
      $('progress').textContent = `Uploading file ${++done} of ${total}: ${entry.file.name}`;
      entry.id ??= (await upload('log', entry.file.name, await entry.file.text())).id;
    }
    for (const entry of sendPhotos) {
      $('progress').textContent = `Uploading file ${++done} of ${total}: ${entry.file.name}`;
      entry.id ??= (await upload('photo', entry.file.name, await photoAsBase64(entry.file))).id;
    }
    $('progress').textContent = 'Scoring your log…';
    const { overallScore } = await post('/api/submit', JSON.stringify({
      ...fields, logIds: logs.map((entry) => entry.id), photoIds: sendPhotos.map((entry) => entry.id),
    }), 'application/json');
    showResults(fields.callsign, overallScore);
  } catch (error) {
    // Uploads the server no longer has must be sent again on the next try.
    if (/no longer available/.test(error.message)) {
      for (const entry of [...logs, ...photos]) entry.id = null;
    }
    $('progress').textContent = '';
    showError(error.message);
  } finally {
    form.inert = false;
    $('submit').disabled = false;
    if (!$('message').hidden) $('message').focus();
  }
});

// ---- Results --------------------------------------------------------------

function summaryText(station, score) {
  const isHunter = score.operatorClass === 'SO';
  const lines = [
    'TSPOTA Log Submission Results',
    '=============================',
    `Callsign: ${station}`,
    `TOTAL SCORE: ${score.totalScore}`,
    '',
    `Operator Class: ${score.operatorClass}`,
    '',
    '---------------',
    'QSO Statistics:',
    '---------------',
    `CW QSOs: ${score.cwQsos}`,
    `Phone QSOs: ${score.phoneQsos}`,
    `Digital QSOs: ${score.digitalQsos}`,
    `Total Valid QSOs: ${score.totalValidQsos}`,
    `QSO Points: ${score.qsoPoints}`,
  ];
  if (score.parksWorkedList.length > 0) lines.push(`Worked Parks: ${score.parksWorkedList.join(', ')}`);
  if (!isHunter && score.parksActivatedList.length > 0) {
    lines.push(`Activated Parks: ${score.parksActivatedList.join(', ')}`);
  }
  lines.push(
    '',
    '------------',
    'Multipliers:',
    '------------',
    `Power Class: ${score.powerClass} (${score.powerMultiplier}x multiplier)`,
    `Worked Parks Multiplier: ${score.parksWorkedMultiplier}`,
  );
  if (!isHunter) lines.push(`Activated Parks Multiplier: ${score.parksActivatedMultiplier}`);
  lines.push(
    '',
    '-------------',
    'Bonus Points:',
    '-------------',
    `K5LRK Bonus: ${score.k5lrkBonus ? '+5' : '0'}`,
    `Activate-4-Parks Bonus: ${score.activatorMultiParkBonus ? '+50' : '0'}`,
    `Work-Activator-In-3-Parks Bonus: ${score.hunterMultiParkBonus ? '+50' : '0'}`,
  );
  if (score.hunterMultiParkBonus) {
    const bonus = score.hunterBonusActivator;
    lines.push(`   Worked ${bonus.call} in ${bonus.parks.slice(0, 3).join(',')}`);
  }
  lines.push(
    `Photo/Report Bonus: ${score.photoReportBonus ? '+50' : '0'}`,
    `Total Bonus Points: ${score.totalBonusPoints}`,
    '',
  );

  if (score.fileErrors.length > 0) {
    lines.push('------------', 'File Errors:', '------------');
    for (const fileError of score.fileErrors) {
      lines.push(`File: ${fileError.fileName}`, ...fileError.errors.map((error) => `- ${error}`), '');
    }
  }

  if (score.invalidQsos.length > 0) {
    lines.push('-------------', 'Invalid QSOs:', '-------------');
    for (const qso of score.invalidQsos) {
      const when = qso.timestamp ? `${qso.timestamp.replace('T', ' ').slice(0, 19)}Z` : 'Unknown time';
      let line = `${when} | Call:${qso.call || '?'} | Mode:${qso.mode || '?'} | Band:${qso.band || '?'}`;
      if (qso.freq) line += ` | ${qso.freq}MHz`;
      if (qso.myPark) line += ` | My Park:${qso.myPark}`;
      if (qso.theirPark) line += ` | Their Park:${qso.theirPark}`;
      lines.push(line, ` ${qso.errors.join(', ')}`, '');
    }
  }
  return lines.join('\n');
}

// What to do about a rejected QSO, by how the Worker's reason starts.
const FIXES = [
  ['QSO outside contest period', 'Check the date and time in your log. Both must be in UTC.'],
  ['Missing park info', 'Add the park you worked, for example US-3051, to the sig_info or comment field.'],
  ['Missing my_sig_info', 'Add your own park to my_sig_info, or name the file like W5ABC@US-3051.adi.'],
  ['Park not in valid parks list', 'Check the number in the park directory. Only Texas state parks count.'],
  ['Activated park not valid', 'Check the number in the park directory. Only Texas state parks count.'],
  ['Callsign mismatch', 'Enter the station callsign that is in your log.'],
  ['Duplicate', 'Nothing to fix. A station counts once per band, mode and park.'],
];

function make(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

const number = (n) => n.toLocaleString('en-US');
const count = (n, one, many = `${one}s`) => `${number(n)} ${n === 1 ? one : many}`;

// The score as a person would explain it. The total always comes from the Worker.
function scoreDetails(score) {
  const isHunter = score.operatorClass === 'SO';
  const list = make('dl', undefined, 'score');
  const row = (label, value, note) => {
    const dd = make('dd', value);
    if (note) dd.append(make('span', note, 'help'));
    list.append(make('dt', label), dd);
  };
  row('QSOs counted', number(score.totalValidQsos), `CW ${score.cwQsos}, phone ${score.phoneQsos}, digital ${score.digitalQsos}`);
  row('QSO points', number(score.qsoPoints), 'CW counts 2, everything else 1');
  const parts = [`power ${score.powerMultiplier}`, `parks worked ${score.parksWorkedMultiplier}`];
  if (!isHunter) parts.push(`parks activated ${score.parksActivatedMultiplier}`);
  row('Multiplier', `× ${number(score.powerMultiplier + score.parksWorkedMultiplier + score.parksActivatedMultiplier)}`, parts.join(' + '));
  const bonuses = [
    [score.k5lrkBonus, 'worked K5LRK'],
    [score.activatorMultiParkBonus, 'several parks activated'],
    [score.hunterMultiParkBonus, `worked ${score.hunterBonusActivator?.call} in 3 parks`],
    [score.photoReportBonus, 'photo and report'],
  ].filter(([earned]) => earned).map(([, name]) => name);
  row('Bonus', `+ ${number(score.totalBonusPoints)}`, bonuses.join(', '));
  row('Total', number(score.totalScore));
  return list;
}

// Files that could not be read, then rejected QSOs grouped by reason.
function problemDetails(score) {
  const box = make('div');
  for (const { fileName, errors } of score.fileErrors) {
    box.append(make('p', `${fileName}: ${errors.join(' ')}`, 'form-error'));
  }
  if (score.invalidQsos.length === 0) return box;
  const reasons = new Map();
  for (const qso of score.invalidQsos) {
    for (const reason of qso.errors) reasons.set(reason, (reasons.get(reason) || 0) + 1);
  }
  box.append(make('h3', `${count(score.invalidQsos.length, 'QSO')} did not count`));
  const list = make('ul', undefined, 'reasons');
  for (const [reason, n] of [...reasons].sort((a, b) => b[1] - a[1])) {
    const item = make('li');
    item.append(make('strong', `${reason} (${number(n)})`));
    const fix = FIXES.find(([start]) => reason.startsWith(start));
    if (fix) item.append(make('span', fix[1], 'help'));
    list.append(item);
  }
  box.append(list, make('p', 'After fixing your log, submit it again. Your new entry replaces this one. Each QSO is listed in the full results below.'));
  return box;
}

function showResults(station, score) {
  $('done-text').textContent = `${station} scored ${count(score.totalScore, 'point')}`;
  $('score').replaceChildren(make('p', 'Your log was received.'), scoreDetails(score), problemDetails(score));
  $('results').textContent = summaryText(station, score);
  clearMessages();
  form.hidden = true;
  $('done').hidden = false;
  $('done').focus();
}

$('copy').addEventListener('click', async () => {
  const button = $('copy');
  try {
    await navigator.clipboard.writeText($('results').textContent);
    button.textContent = 'Copied!';
  } catch {
    // Not allowed to copy: select the text so the person can.
    getSelection().selectAllChildren($('results'));
    button.textContent = 'Press Ctrl+C or ⌘C to copy';
  }
  setTimeout(() => { button.textContent = 'Copy Results to Clipboard'; }, 3000);
});

$('again').addEventListener('click', () => {
  form.reset();
  for (const entry of photos) URL.revokeObjectURL(entry.preview);
  logs = [];
  photos = [];
  renderLogs();
  renderPhotos();
  showActivatorFields();
  clearMessages();
  $('done').hidden = true;
  form.hidden = false;
  $('callsign').focus();
});

showActivatorFields(); // The browser may have kept the last choice.
