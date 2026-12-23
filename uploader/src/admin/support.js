// Answering a support email: paste it, see the station's records and what went
// wrong, and copy a draft reply. The email is not stored, and nothing is sent.

import { registrationYear } from '../../../registration/src/year.js';
import { contestWindow } from '../settings.js';
import { CURRENT, countReasons, rescore, storedReasons } from '../submissions.js';
import { eventTable, rejectedTable } from './entries.js';
import { entryParagraphs, letter } from './explain.js';
import {
  count, escapeHtml, number, page, texasTime, when,
} from './html.js';
import { readEmail } from './read-email.js';

const TOPICS = {
  score: 'Their score', upload: 'Sending a log', certificate: 'Certificates', registration: 'Registration', dates: 'Contest dates',
};
const FAILURES = new Set(['upload-failed', 'submit-failed', 'server-error', 'browser-error']);
const MAX_CHOICES = 12;

const pasteForm = (email, open) => `<form method="post" action="/admin/support">
  <p><label for="email">The email, with its From line and signature if you can</label></p>
  <textarea id="email" name="email" rows="${open ? 14 : 8}" required>\n${escapeHtml(email)}</textarea>
  <p class="actions"><button type="submit">Find the station</button></p>
</form>`;

export function supportPage(env, url) {
  return page(env, 'Answer an email', 'support', url, `
<p class="note">Paste an email from an entrant to see that station's records, what went wrong, and a draft reply.
  The email is not saved, and nothing is sent.</p>
${pasteForm('', true)}`);
}

export async function supportAnswer(env, url, form) {
  const text = String(form.get('email') || '');
  if (!text.trim()) return supportPage(env, url);
  const email = readEmail(text);
  const stations = await findStations(env, email);
  const asked = String(form.get('station') || '').toUpperCase().replace(/\s/g, '').slice(0, 15);
  const callsign = asked || stations[0]?.callsign || '';
  const again = `<details><summary>Paste another email</summary>${pasteForm('', false)}</details>`;

  if (!callsign) {
    return page(env, 'No station found', 'support', url, `
<p class="notice">There is no callsign in this email, and no records with its address. Type the callsign if you know it, or ask for it.</p>
${choices({ text, stations, callsign, years: [], topics: [] })}
${draft(letter('', ['Thank you for writing. Which station callsign did you use? With that I can look up your log and see what happened.']))}
${again}`);
  }

  const records = await stationRecords(env, callsign);
  const chosenYear = Number(form.get('year'));
  const years = [...new Set([...records.entries.map((entry) => entry.contest_year), records.contestYear])].filter(Boolean).sort((a, b) => b - a);
  const year = years.includes(chosenYear) ? chosenYear : pickContest(email, records, years);
  const topics = form.get('chosen') ? form.getAll('topic').filter((topic) => TOPICS[topic]) : email.topics;

  const entry = records.entries.find((row) => row.contest_year === year && row.is_current);
  const checked = entry ? await rescore(env, entry.id) : null;
  const paragraphs = answer({ callsign, year, topics, records, checked });

  return page(env, callsign, 'support', url, `
${warnings({ email, callsign, entry, checked, records, stations, asked }).map((html) => `<p class="notice">${html}</p>`).join('\n')}
${choices({ text, stations, callsign, years, year, topics })}
<h2>Draft reply</h2>
${draft(letter(callsign, paragraphs))}

<h2>${year} entry</h2>
${checked ? entryCard(checked) : `<p>No entry from ${escapeHtml(callsign)} for ${year}.</p>`}
${records.registration ? `<p>Registered for ${records.registration.contest_year} on ${escapeHtml(texasTime(records.registration.registered_at))}.</p>` : ''}
${records.waiting.length > 0 ? `<h2>Uploaded but never submitted</h2>
<ul>${records.waiting.map((file) => `<li><a href="/admin/file/${escapeHtml(file.id)}">${escapeHtml(file.name)}</a>, ${escapeHtml(when(file.uploaded_at))}, ${count(file.qsos, 'QSO')} read. ${escapeHtml(JSON.parse(file.errors).join(' '))}</li>`).join('')}</ul>` : ''}
<h2>What happened</h2>
${eventTable(records.events)}
<p><a href="/admin/find?q=${encodeURIComponent(callsign)}">Everything about ${escapeHtml(callsign)}</a></p>
${again}`);
}

// ---- Whose email is it? -----------------------------------------------------

// Stations the email may be from, likeliest first: { callsign, reason, known }.
async function findStations(env, { addresses, callsigns, results }) {
  const names = JSON.stringify(callsigns.map((found) => found.callsign));
  const [byAddress, known, byScore] = await env.DB.batch([
    env.DB.prepare(
      `SELECT callsign, MAX(at) AS at FROM (
         SELECT callsign, email, submitted_at AS at FROM submissions UNION ALL SELECT callsign, email, registered_at FROM registrations)
       WHERE lower(email) IN (SELECT value FROM json_each(?)) GROUP BY callsign ORDER BY MAX(at) DESC LIMIT 20`,
    ).bind(JSON.stringify(addresses)),
    env.DB.prepare(
      `SELECT value AS callsign FROM json_each(?) WHERE value IN (SELECT callsign FROM submissions)
         OR value IN (SELECT callsign FROM registrations) OR value IN (SELECT callsign FROM events) OR value IN (SELECT callsign FROM files)`,
    ).bind(names),
    // The results people paste do not always say whose they are.
    env.DB.prepare(
      `SELECT s.callsign FROM submissions s WHERE s.total_score = ? AND s.total_valid_qsos = ? AND s.total_score > 0
       ORDER BY s.submitted_at DESC LIMIT 3`,
    ).bind(results?.score ?? -1, results?.valid ?? -1),
  ]);
  const knownNames = new Set(known.results.map((row) => row.callsign));
  const stations = new Map();
  const add = (callsign, points, reason) => {
    const station = stations.get(callsign) || { callsign, points: 0, reason, known: true };
    station.points += points;
    stations.set(callsign, station);
  };
  for (const { callsign } of byAddress.results) add(callsign, 8, 'same email address');
  for (const { callsign } of byScore.results) add(callsign, 6, 'same score');
  for (const { callsign, signed } of callsigns) {
    const isKnown = knownNames.has(callsign);
    add(callsign, (signed ? 4 : 0) + (isKnown ? 2 : 0), isKnown ? 'named in the email' : 'named in the email, no records');
    stations.get(callsign).known = isKnown || stations.get(callsign).points >= 6;
  }
  return [...stations.values()].sort((a, b) => b.points - a.points).slice(0, MAX_CHOICES);
}

async function stationRecords(env, callsign) {
  const [entries, registrations, events, waiting, certificates, settings] = await env.DB.batch([
    env.DB.prepare(
      `SELECT s.id, s.contest_year, s.email, s.submitted_at, s.imported, ${CURRENT} AS is_current
       FROM submissions s WHERE s.callsign = ? ORDER BY s.contest_year DESC, s.submitted_at DESC LIMIT 50`,
    ).bind(callsign),
    env.DB.prepare('SELECT contest_year, email, registered_at FROM registrations WHERE callsign = ? ORDER BY registered_at DESC, rowid DESC LIMIT 1').bind(callsign),
    env.DB.prepare('SELECT at, kind, file_name, message FROM events WHERE callsign = ? ORDER BY id DESC LIMIT 12').bind(callsign),
    env.DB.prepare(
      `SELECT id, name, uploaded_at, errors, json_array_length(qsos) AS qsos FROM files
       WHERE submission_id IS NULL AND kind = 'log' AND callsign = ? AND uploaded_at < ? ORDER BY uploaded_at DESC LIMIT 25`,
    ).bind(callsign, new Date(Date.now() - 5 * 60_000).toISOString()), // someone may still be filling in the form
    env.DB.prepare('SELECT contest_year AS year FROM certificate_years'),
    env.DB.prepare('SELECT key, value FROM settings'),
  ]);
  const records = {
    entries: entries.results,
    events: events.results,
    waiting: waiting.results,
    certificateYears: certificates.results.map((row) => row.year),
    contest: null,
    contestYear: null,
    registerYear: null,
  };
  try {
    records.contest = contestWindow(env, settings.results);
    records.contestYear = records.contest.year;
    records.registerYear = await registrationYear(env);
  } catch {
    // The dates cannot be read: the Overview says so.
  }
  const [registration] = registrations.results;
  records.registration = registration?.contest_year === records.registerYear ? registration : null;
  // Failures since the station's last entry: the ones that are still a problem.
  const last = records.entries.map((entry) => entry.submitted_at).sort().pop() || '';
  records.failures = records.events.filter((event) => FAILURES.has(event.kind) && event.at > last);
  return records;
}

// The year they name; else the contest that has begun, or that they are already
// sending logs for; else their latest entry.
function pickContest(email, records, years) {
  if (years.includes(email.year)) return email.year;
  const { contest, contestYear } = records;
  if (contest && (Date.now() >= contest.contestStart || records.waiting.length > 0 || records.failures.length > 0)) return contestYear;
  return records.entries[0]?.contest_year || contestYear || years[0];
}

// ---- The reply --------------------------------------------------------------

function answer({ callsign, year, topics, records, checked }) {
  const paragraphs = [];
  // With nothing recognised, the entry is what most emails are about.
  if (topics.length === 0 || topics.includes('score') || topics.includes('upload')) {
    paragraphs.push(...entryAnswer({ callsign, year, records, checked }));
  }
  if (topics.includes('certificate')) paragraphs.push(certificateAnswer({ callsign, year, records, checked }));
  if (topics.includes('registration')) paragraphs.push(registrationAnswer({ callsign, records }));
  if (topics.includes('dates') && records.contest) paragraphs.push(datesAnswer(records.contest));
  return paragraphs;
}

function entryAnswer({ callsign, year, records, checked }) {
  const { waiting, failures } = records;
  const isThisContest = year === records.contestYear;
  const paragraphs = [];
  if (checked) {
    const { submission: s, score } = checked;
    paragraphs.push(...entryParagraphs(s, countReasons(storedReasons(s.invalid_qsos)), Boolean(score)));
  } else {
    paragraphs.push(`I can't find a ${year} entry from ${callsign}.`);
  }
  if (isThisContest && waiting.length > 0) {
    const problems = waiting.flatMap((file) => JSON.parse(file.errors).map((error) => `- ${file.name}: ${error}`));
    paragraphs.push(`We did receive ${waiting.length === 1 ? `your file ${waiting[0].name}` : `${waiting.length} files from you`}, but the form was not finished, so it was not scored. `
      + 'Please go to the Log Upload page, add your log again, and press Submit log. You will see your score right away.');
    if (problems.length > 0) paragraphs.push(`There was also a problem reading it:\n${problems.join('\n')}\nPlease export the log from your logging program again as ADIF.`);
  }
  if (isThisContest && failures.length > 0) {
    const seen = failures.filter((event) => event.kind === 'upload-failed' || event.kind === 'submit-failed');
    if (seen.length > 0) {
      const lines = seen.map(({ file_name: file, message }) => `- ${file && !message.includes(file) ? `${file}: ` : ''}${message}`);
      paragraphs.push(`${checked ? 'Since then, this went wrong' : 'This is what went wrong'} when you sent your log:\n${[...new Set(lines)].join('\n')}`);
      if (/not an ADIF file/.test(lines.join())) {
        paragraphs.push('Please export your log from your logging program as ADIF (.adi or .adif). The FAQ page has steps for N1MM+, WSJT-X, ACLog, HAMRS and PoLo.');
      }
    }
    if (seen.length < failures.length) {
      paragraphs.push('Our site had trouble with your log. Please try again. If it still fails, reply with the log attached and I will look into it.');
    }
  }
  if (!checked && !(isThisContest && waiting.length + failures.length > 0)) {
    paragraphs.push('Could you check the callsign you typed on the form? If you saw an error, please reply with its exact words and attach your log.');
  }
  return paragraphs;
}

function certificateAnswer({ callsign, year, records, checked }) {
  if (!records.certificateYears.includes(year)) return `The ${year} certificates are not available yet. They will be on the Scores page once the scores are final.`;
  if (!checked) return `Certificates are for stations that sent a log, and I can't find a ${year} entry from ${callsign}. Did you enter with another callsign?`;
  return `You can download your ${year} certificate from the Scores page: choose Download your certificate, type ${callsign} and pick ${year}.`;
}

function registrationAnswer({ callsign, records }) {
  const { registration, registerYear } = records;
  if (registration) return `${callsign} is registered for the ${registration.contest_year} contest. To change your plans, fill in the Register page again. The newest registration replaces the one before.`;
  return `I can't find a registration from ${callsign}${registerYear ? ` for ${registerYear}` : ''}. If you plan to activate a park, please fill in the form on the Register page. Hunters don't need to register.`;
}

function datesAnswer({ year, contestStart, contestEnd }) {
  const time = (ms) => new Date(ms).toLocaleString('en-US', {
    timeZone: 'America/Chicago', weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
  // An end of 23:59:59 means midnight.
  return `The ${year} contest runs from ${time(contestStart)} to ${time(Math.ceil(contestEnd / 60_000) * 60_000)}, Texas time. The Rules page has the deadline for logs.`;
}

// ---- The page ---------------------------------------------------------------

// Each returns HTML.
function warnings({
  email, callsign, entry, checked, records, stations, asked,
}) {
  const list = [];
  const own = [...records.entries, records.registration].filter(Boolean).map((row) => row.email.toLowerCase()).filter(Boolean);
  if (own.length > 0 && email.addresses.length > 0 && !email.addresses.some((address) => own.includes(address))) {
    list.push(`No address in this email matches the ones ${escapeHtml(callsign)} used. Make sure it is from that station before you change anything for them.`);
  }
  if (!asked && stations[1] && stations[1].points === stations[0].points) {
    list.push(`More than one station fits this email. Check that ${escapeHtml(callsign)} is the right one.`);
  }
  if (checked?.changed) {
    list.push(`This entry would now score ${number(checked.score.totalScore)}, not ${number(checked.submission.total_score)}. The draft gives the recorded score. <a href="/admin/submission/${escapeHtml(entry.id)}">Open the entry</a> to save the new one first.`);
  }
  return list;
}

function choices({
  text, stations, callsign, years, year, topics,
}) {
  const option = (value, label, selected) => `<option value="${escapeHtml(value)}"${selected ? ' selected' : ''}>${escapeHtml(label)}</option>`;
  const others = stations.map((station) => `${station.callsign} (${station.reason})`);
  return `<form method="post" action="/admin/support" class="filter">
  <input type="hidden" name="email" value="${escapeHtml(text)}">
  <label>Station <input type="text" name="station" value="${escapeHtml(callsign)}" size="12" list="stations" required autocapitalize="characters" spellcheck="false"></label>
  <datalist id="stations">${stations.map((station) => option(station.callsign, station.reason)).join('')}</datalist>
  ${years.length > 0 ? `<label>Contest <select name="year">${years.map((y) => option(y, y, y === year)).join('')}</select></label>
  <input type="hidden" name="chosen" value="1">
  ${Object.entries(TOPICS).map(([id, label]) => `<label><input type="checkbox" name="topic" value="${id}"${topics.includes(id) ? ' checked' : ''}> ${label}</label>`).join('\n  ')}` : ''}
  <button type="submit" class="secondary">Update</button>
</form>
${others.length > 1 ? `<p class="note">Stations in this email: ${escapeHtml(others.join(', '))}.</p>` : ''}`;
}

const draft = (text) => `<p class="note">Read it before you send it. You can change it here first.</p>
<textarea id="reply" rows="18" aria-label="Draft reply">\n${escapeHtml(text)}</textarea>
<p class="actions"><button type="button" id="copy" hidden>Copy the reply</button> <span id="copied" role="status"></span></p>`;

function entryCard({ submission: s }) {
  const reasons = countReasons(storedReasons(s.invalid_qsos));
  return `<p><strong>${count(s.total_score, 'point')}</strong>, ${count(s.total_valid_qsos, 'QSO')} counted, ${number(s.invalid_qso_count)} rejected. Sent ${escapeHtml(when(s.submitted_at))}.
  <a href="/admin/submission/${escapeHtml(s.id)}">Open the entry</a></p>
${rejectedTable(reasons)}`;
}
