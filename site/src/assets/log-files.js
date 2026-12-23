// Choosing files in a form, by dropping them or with a button.

import { fieldError } from './form-errors.js';

// As in the uploader Worker.
const MAX_LOG_BYTES = 1_500_000;
const MAX_LOGS = 25;

// Dropping a file beside a drop zone would otherwise leave the page.
for (const type of ['dragover', 'drop']) window.addEventListener(type, (event) => event.preventDefault());

// `add` takes the files and returns what is wrong with them; `onChange` runs before it.
export function setUpPicker(zone, input, button, add, onChange) {
  const take = (files) => {
    onChange();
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

export const has = (list, file) => list.some(({ file: other }) => (
  other.name === file.name && other.size === file.size && other.lastModified === file.lastModified
));

export function fileItem(entry, onRemove) {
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

// A list of ADIF files. `entries` holds { file, id }; `id` is for the form's own use.
export function logPicker({ zone, input, button, list, onChange }) {
  const picker = {
    entries: [],
    clear() {
      picker.entries = [];
      render();
    },
  };

  function render() {
    list.replaceChildren(...picker.entries.map((entry) => fileItem(entry, () => {
      picker.entries = picker.entries.filter((other) => other !== entry);
      onChange();
      render();
      button.focus();
    })));
  }

  function add(files) {
    const problems = [];
    for (const file of files) {
      if (!/\.(adi|adif)$/i.test(file.name)) problems.push(`${file.name} is not an ADIF file (.adi or .adif).`);
      else if (file.size > MAX_LOG_BYTES) problems.push(`${file.name} is larger than 1.5 MB. Please split it and add the parts.`);
      else if (file.size === 0) problems.push(`${file.name} is empty.`);
      else if (has(picker.entries, file)) continue;
      else if (picker.entries.length >= MAX_LOGS) {
        problems.push(`You can add up to ${MAX_LOGS} log files.`);
        break;
      } else picker.entries.push({ file, id: null });
    }
    render();
    return problems;
  }

  setUpPicker(zone, input, button, add, onChange);
  return picker;
}
