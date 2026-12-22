// TSPOTA log upload form.
//
// On submit, each log and photo is uploaded in its own request, then the form
// fields are sent with the ids of those uploads and the score comes back.

(() => {
  const MAX_LOG_BYTES = 1500000;
  const MAX_PHOTOS = 12;
  const MAX_PHOTO_BASE64_LENGTH = 1400000;
  const EMAIL = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
  const CLUB_CALLSIGN = /^[A-Z]{1,2}[0-9][A-Z]{1,3}$/;
  const ACTIVATOR_CLASSES = ['SOTXP', 'MSTXP', 'MMTXP'];

  const $ = (id) => document.getElementById(id);
  const form = $('logForm');
  const output = $('output');
  const submitButton = $('submitButton');
  const logList = document.querySelector('#selected-files ul');
  const photoList = document.querySelector('#selected-photos ul');

  // Selected files. Each entry is { file, id } where id is set once uploaded,
  // so a retry after an error does not upload the same file twice.
  let logs = [];
  let photos = [];

  // ---- Fields -------------------------------------------------------------

  function upperNoSpaces(event) {
    const field = event.target;
    const cleaned = field.value.toUpperCase().replace(/\s/g, '');
    if (cleaned !== field.value) field.value = cleaned;
  }
  $('callsign').addEventListener('input', upperNoSpaces);
  $('clubCallsign').addEventListener('input', upperNoSpaces);

  function isActivator() {
    return ACTIVATOR_CLASSES.includes($('operatorClass').value);
  }

  function showActivatorFields() {
    $('bonusSection').hidden = !isActivator();
    $('clubCallsignDiv').hidden = !isActivator();
  }
  $('operatorClass').addEventListener('change', showActivatorFields);

  function updateCharCount() {
    const remaining = 2000 - $('activationReport').value.length;
    $('charCount').textContent = `${remaining} characters remaining`;
  }
  $('activationReport').addEventListener('input', updateCharCount);

  // ---- File pickers and drop zones ----------------------------------------

  // Dropping a file outside a drop zone would otherwise navigate away from the form.
  for (const type of ['dragover', 'drop']) {
    window.addEventListener(type, (event) => event.preventDefault());
  }

  function setUpDropZone(zone, input, button, onFiles) {
    for (const type of ['dragenter', 'dragover']) {
      zone.addEventListener(type, (event) => {
        event.preventDefault();
        zone.classList.add('dragover');
      });
    }
    for (const type of ['dragleave', 'drop']) {
      zone.addEventListener(type, () => zone.classList.remove('dragover'));
    }
    zone.addEventListener('drop', (event) => {
      event.preventDefault();
      onFiles([...event.dataTransfer.files]);
    });
    button.addEventListener('click', () => input.click());
    input.addEventListener('change', () => {
      onFiles([...input.files]);
      input.value = ''; // so the same file can be picked again after removing it
    });
  }

  function sameFile(a, b) {
    return a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;
  }

  function addLogs(files) {
    const problems = [];
    for (const file of files) {
      if (!/\.(adi|adif)$/i.test(file.name)) {
        problems.push(`${file.name} is not an ADIF file (.adi or .adif).`);
      } else if (file.size > MAX_LOG_BYTES) {
        problems.push(`${file.name} is larger than 1.5 MB. Please split it and add the parts.`);
      } else if (file.size === 0) {
        problems.push(`${file.name} is empty.`);
      } else if (!logs.some((entry) => sameFile(entry.file, file))) {
        logs.push({ file, id: null });
      }
    }
    renderLogs();
    showProblems(problems);
  }

  function addPhotos(files) {
    const problems = [];
    for (const file of files) {
      if (!file.type.startsWith('image/')) {
        problems.push(`${file.name} is not a photo.`);
      } else if (photos.length >= MAX_PHOTOS) {
        problems.push(`You can add up to ${MAX_PHOTOS} photos.`);
        break;
      } else if (!photos.some((entry) => sameFile(entry.file, file))) {
        photos.push({ file, id: null, preview: URL.createObjectURL(file) });
      }
    }
    renderPhotos();
    showProblems(problems);
  }

  function removeButton(label, onClick) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Remove';
    button.setAttribute('aria-label', `Remove ${label}`);
    button.addEventListener('click', onClick);
    return button;
  }

  function renderLogs() {
    logList.replaceChildren(...logs.map((entry) => {
      const item = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = entry.file.name;
      item.append(name, removeButton(entry.file.name, () => {
        logs = logs.filter((other) => other !== entry);
        renderLogs();
      }));
      return item;
    }));
  }

  function photoConsent() {
    return form.querySelector('input[name="photoConsent"]:checked')?.value || '';
  }

  function renderPhotos() {
    $('photoConsentGroup').hidden = photos.length === 0;
    photoList.replaceChildren(...photos.map((entry) => {
      const item = document.createElement('li');
      const image = document.createElement('img');
      image.className = 'photo-thumbnail';
      image.src = entry.preview;
      image.alt = '';
      const name = document.createElement('span');
      name.textContent = entry.file.name;
      item.append(image, name, removeButton(entry.file.name, () => {
        URL.revokeObjectURL(entry.preview);
        photos = photos.filter((other) => other !== entry);
        renderPhotos();
      }));
      return item;
    }));
  }

  setUpDropZone($('drop-zone'), $('adifFiles'), $('select-files-btn'), addLogs);
  setUpDropZone($('photo-drop-zone'), $('photo'), $('select-photos-btn'), addPhotos);

  // ---- Messages -----------------------------------------------------------

  function message(className, text) {
    const box = document.createElement('div');
    box.className = className;
    box.textContent = text;
    return box;
  }

  function showProblems(problems) {
    output.replaceChildren(...problems.map((text) => message('error-message', text)));
  }

  function showProgress(text) {
    output.replaceChildren(document.createTextNode(text));
  }

  // ---- Uploading ----------------------------------------------------------

  // Tells the organisers about a failure the server could not record itself.
  function reportProblem(fileName, text) {
    fetch('/api/problem', {
      method: 'POST',
      body: JSON.stringify({ callsign: $('callsign').value, fileName, message: text }),
    }).catch(() => {});
  }

  async function post(url, body, contentType) {
    let response;
    try {
      response = await fetch(url, { method: 'POST', body, headers: { 'content-type': contentType } });
    } catch {
      throw new Error('Could not reach the server. Please check your connection and try again.');
    }
    let result = null;
    try {
      result = await response.json();
    } catch {
      // Not JSON: handled below.
    }
    if (!result) {
      reportProblem(new URL(url, location.href).searchParams.get('name') || '', `No answer from the server (error ${response.status}) for ${url.split('?')[0]}`);
    }
    if (!response.ok || !result || !result.success) {
      throw new Error((result && result.message) || `The server could not process this (error ${response.status}). Please try again.`);
    }
    return result;
  }

  function upload(kind, name, body) {
    return post(`/api/files?kind=${kind}&name=${encodeURIComponent(name)}&callsign=${encodeURIComponent($('callsign').value)}`, body, 'text/plain; charset=utf-8');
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

  function validate() {
    const email = $('email').value.trim();
    const clubCallsign = $('clubCallsign').value;
    if (!$('callsign').value) return ['callsign', 'Please enter your station callsign.'];
    if (!EMAIL.test(email)) return ['email', 'Please enter a valid email address (e.g., user@domain.com).'];
    if (!$('operatorClass').value) return ['operatorClass', 'Please select an operator class.'];
    if (!$('powerClass').value) return ['powerClass', 'Please select a power class.'];
    if (isActivator() && clubCallsign && !CLUB_CALLSIGN.test(clubCallsign)) {
      return ['clubCallsign', 'Please enter a valid club callsign (e.g., W1AW), or leave it empty.'];
    }
    if (isActivator() && photos.length > 0 && !photoConsent()) {
      return ['photoConsentYes', 'Please tell us whether we can use your photos to help promote TSPOTA.'];
    }
    if (logs.length === 0) return ['select-files-btn', 'Please add at least one ADIF file.'];
    return null;
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const problem = validate();
    if (problem) {
      showProblems([problem[1]]);
      $(problem[0]).focus();
      return;
    }

    submitButton.disabled = true;
    try {
      const sendPhotos = isActivator() ? photos : [];
      const total = logs.length + sendPhotos.length;
      let done = 0;
      for (const entry of logs) {
        showProgress(`Uploading file ${++done} of ${total}: ${entry.file.name}`);
        if (!entry.id) entry.id = (await upload('log', entry.file.name, await entry.file.text())).id;
      }
      for (const entry of sendPhotos) {
        showProgress(`Uploading file ${++done} of ${total}: ${entry.file.name}`);
        if (!entry.id) entry.id = (await upload('photo', entry.file.name, await photoAsBase64(entry.file))).id;
      }

      showProgress('Processing. Please wait...');
      const result = await post('/api/submit', JSON.stringify({
        callsign: $('callsign').value,
        email: $('email').value.trim(),
        operatorClass: $('operatorClass').value,
        powerClass: $('powerClass').value,
        clubCallsign: $('clubCallsign').value,
        activationReport: $('activationReport').value,
        photoConsent: photoConsent(),
        logIds: logs.map((entry) => entry.id),
        photoIds: sendPhotos.map((entry) => entry.id),
      }), 'application/json');

      resetForm();
      showResults(result.overallScore);
    } catch (error) {
      // Uploads the server no longer has must be sent again on the next try.
      if (/no longer available/.test(error.message)) {
        for (const entry of [...logs, ...photos]) entry.id = null;
      }
      showProblems([`Error: ${error.message}`]);
    } finally {
      submitButton.disabled = false;
    }
  });

  function resetForm() {
    form.reset();
    for (const entry of photos) URL.revokeObjectURL(entry.preview);
    logs = [];
    photos = [];
    renderLogs();
    renderPhotos();
    showActivatorFields();
    updateCharCount();
  }

  // ---- Results ------------------------------------------------------------

  function summaryText(score) {
    const isHunter = score.operatorClass === 'SO';
    const lines = [
      'TSPOTA Log Submission Results',
      '=============================',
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
      `Activate-3-Parks Bonus: ${score.activatorMultiParkBonus ? '+50' : '0'}`,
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

  function showResults(score) {
    const container = document.createElement('div');
    container.className = 'output-container';

    const textarea = document.createElement('textarea');
    textarea.className = 'score-output';
    textarea.readOnly = true;
    textarea.value = summaryText(score);
    textarea.setAttribute('aria-label', 'Submission results');

    const copyButton = document.createElement('button');
    copyButton.type = 'button';
    copyButton.className = 'copy-button';
    copyButton.textContent = 'Copy Results to Clipboard';
    copyButton.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(textarea.value);
      } catch {
        // Clipboard access can be refused, for example inside an iframe.
        textarea.select();
        document.execCommand('copy');
      }
      copyButton.textContent = 'Copied!';
      setTimeout(() => { copyButton.textContent = 'Copy Results to Clipboard'; }, 2000);
    });

    container.append(copyButton, textarea);
    output.replaceChildren(message('success-message', 'Log submission successful!'), container);
    textarea.style.height = 'auto';
    textarea.style.height = `${textarea.scrollHeight}px`;
    output.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  showActivatorFields();
  updateCharCount();
})();
