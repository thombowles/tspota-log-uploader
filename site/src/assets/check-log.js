// The Check my log page: the parts of the upload form that a check needs.

import { clearFieldError, fieldError } from './form-errors.js';
import { checkLogs, showCheck } from './log-check.js';
import { logPicker } from './log-files.js';

const $ = (id) => document.getElementById(id);
const form = $('check-log');
const callsign = () => $('callsign').value.toUpperCase().replace(/\s/g, '');

function clear() {
  $('message').hidden = true;
  $('checked').hidden = true;
  $('next').hidden = true;
  clearFieldError(form);
}

const logs = logPicker({
  zone: $('log-drop'), input: $('logs'), button: $('choose-logs'), list: $('log-list'), onChange: clear,
});
form.addEventListener('input', clear);

function findProblem() {
  if (!callsign()) return ['Please enter your station callsign.', $('callsign')];
  if (!$('operatorClass').value) return ['Please select an operator class.', $('operatorClass')];
  if (!$('powerClass').value) return ['Please select a power class.', $('powerClass')];
  if (logs.entries.length === 0) return ['Please add at least one ADIF file.', $('choose-logs')];
  return null;
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  clear();
  const problem = findProblem();
  if (problem) {
    fieldError(problem[1], problem[0]);
    return;
  }
  form.inert = true;
  $('progress').textContent = 'Checking your log…';
  try {
    const result = await checkLogs(form.dataset.api, {
      callsign: callsign(),
      operatorClass: $('operatorClass').value,
      powerClass: $('powerClass').value,
      files: logs.entries.map((entry) => entry.file),
    });
    showCheck($('checked'), result, 'This was only a check. Nothing was sent or saved.');
    $('next').hidden = false;
  } catch (error) {
    $('message').textContent = error.message;
    $('message').hidden = false;
  } finally {
    $('progress').textContent = '';
    form.inert = false;
    ($('checked').hidden ? $('message') : $('checked')).focus();
  }
});
