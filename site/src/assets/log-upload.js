// Log upload form. Each log and photo goes to the uploader Worker in its own
// request, then the form fields are sent with the ids of those uploads and the
// score comes back. The score that counts is always the Worker's; "Check my log"
// works out the same one here, without sending anything (log-check.js).

import { clearFieldError, fieldError } from './form-errors.js';
import { checkLogs, showCheck } from './log-check.js';
import { fileItem, has, logPicker, setUpPicker } from './log-files.js';
import { count, make, problemDetails, scoreDetails } from './log-results.js';

const MAX_PHOTOS = 12;
const MAX_PHOTO_BASE64_LENGTH = 1_400_000;
const EMAIL = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const CLUB_CALLSIGN = /^[A-Z]{1,2}[0-9][A-Z]{1,3}$/;

const $ = (id) => document.getElementById(id);
const form = $('log-upload');
const api = form.dataset.api; // The uploader Worker.

// Chosen photos: { file, id, preview }. `id` is set once uploaded, so trying
// again after an error does not upload the same file twice. Logs work the same way.
let photos = [];

const isActivator = () => !['', 'SO'].includes($('operatorClass').value);
const callsign = (id) => $(id).value.toUpperCase().replace(/\s/g, '');
const photoConsent = () => form.querySelector('[name=photoConsent]:checked')?.value || '';

function showActivatorFields() {
  $('activator').hidden = !isActivator();
}
$('operatorClass').addEventListener('change', showActivatorFields);
// A check stops being true as soon as something it read is changed.
for (const id of ['callsign', 'operatorClass', 'powerClass', 'activationReport']) {
  $(id).addEventListener('input', () => { $('checked').hidden = true; });
}

// ---- Messages -------------------------------------------------------------

function clearMessages() {
  $('message').hidden = true;
  $('progress').textContent = '';
  $('checked').hidden = true; // It no longer matches what is in the form.
  clearFieldError(form);
}

function showError(text) {
  $('message').textContent = text;
  $('message').hidden = false;
}

// ---- Choosing files -------------------------------------------------------

const logs = logPicker({
  zone: $('log-drop'), input: $('logs'), button: $('choose-logs'), list: $('log-list'), onChange: clearMessages,
});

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

function renderPhotos() {
  $('consent').hidden = photos.length === 0;
  $('photo-list').replaceChildren(...photos.map((entry) => fileItem(entry, () => {
    URL.revokeObjectURL(entry.preview);
    photos = photos.filter((other) => other !== entry);
    clearMessages();
    renderPhotos();
    $('choose-photos').focus();
  })));
}

setUpPicker($('photo-drop'), $('photos'), $('choose-photos'), addPhotos, clearMessages);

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

// The first thing to fix, as [message, field], or null. A check needs less than an entry.
function findProblem(checkOnly) {
  if (!callsign('callsign')) return ['Please enter your station callsign.', $('callsign')];
  if (!checkOnly && !EMAIL.test($('email').value.trim())) return ['Please enter a valid email address (e.g., user@domain.com).', $('email')];
  if (!$('operatorClass').value) return ['Please select an operator class.', $('operatorClass')];
  if (!$('powerClass').value) return ['Please select a power class.', $('powerClass')];
  if (!checkOnly && isActivator()) {
    if (callsign('clubCallsign') && !CLUB_CALLSIGN.test(callsign('clubCallsign'))) {
      return ['Please enter a valid club callsign (e.g., W1AW), or leave it empty.', $('clubCallsign')];
    }
    if (photos.length > 0 && !photoConsent()) {
      return ['Please tell us whether we can use your photos to help promote TSPOTA.', form.querySelector('[name=photoConsent]')];
    }
  }
  if (logs.entries.length === 0) return ['Please add at least one ADIF file.', $('choose-logs')];
  return null;
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearMessages();
  const problem = findProblem(false);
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
    const total = logs.entries.length + sendPhotos.length;
    let done = 0;
    for (const entry of logs.entries) {
      $('progress').textContent = `Uploading file ${++done} of ${total}: ${entry.file.name}`;
      entry.id ??= (await upload('log', entry.file.name, await entry.file.text())).id;
    }
    for (const entry of sendPhotos) {
      $('progress').textContent = `Uploading file ${++done} of ${total}: ${entry.file.name}`;
      entry.id ??= (await upload('photo', entry.file.name, await photoAsBase64(entry.file))).id;
    }
    $('progress').textContent = 'Scoring your log…';
    const { overallScore } = await post('/api/submit', JSON.stringify({
      ...fields, logIds: logs.entries.map((entry) => entry.id), photoIds: sendPhotos.map((entry) => entry.id),
    }), 'application/json');
    showResults(fields.callsign, overallScore);
  } catch (error) {
    // Uploads the server no longer has must be sent again on the next try.
    if (/no longer available/.test(error.message)) {
      for (const entry of [...logs.entries, ...photos]) entry.id = null;
    }
    $('progress').textContent = '';
    showError(error.message);
  } finally {
    form.inert = false;
    $('submit').disabled = false;
    if (!$('message').hidden) $('message').focus();
  }
});

$('check').addEventListener('click', async () => {
  clearMessages();
  const problem = findProblem(true);
  if (problem) {
    fieldError(problem[1], problem[0]);
    return;
  }
  form.inert = true;
  $('progress').textContent = 'Checking your log…';
  try {
    const result = await checkLogs(api, {
      callsign: callsign('callsign'),
      operatorClass: $('operatorClass').value,
      powerClass: $('powerClass').value,
      files: logs.entries.map((entry) => entry.file),
      hasPhoto: isActivator() && photos.length > 0,
      activationReport: $('activationReport').value.trim(),
    });
    $('progress').textContent = '';
    showCheck($('checked'), result);
  } catch (error) {
    $('progress').textContent = '';
    showError(error.message);
  } finally {
    form.inert = false;
    (($('checked').hidden) ? $('message') : $('checked')).focus();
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

function afterwards(score) {
  const problems = problemDetails(score);
  if (score.invalidQsos.length === 0) return [problems];
  return [problems, make('p', 'After fixing your log, submit it again. Your new entry replaces this one.')];
}

function showResults(station, score) {
  $('done-text').textContent = `${station} scored ${count(score.totalScore, 'point')}`;
  $('score').replaceChildren(make('p', 'Your log was received.'), scoreDetails(score), ...afterwards(score));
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
  logs.clear();
  photos = [];
  renderPhotos();
  showActivatorFields();
  clearMessages();
  $('done').hidden = true;
  form.hidden = false;
  $('callsign').focus();
});

showActivatorFields(); // The browser may have kept the last choice.
