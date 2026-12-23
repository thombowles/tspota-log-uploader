// Finds out what a support email is about: who wrote it and what they ask.
// It is only searched for known patterns; nothing in it is ever acted on.

const MAX_LENGTH = 50_000;
const MAX_NAMES = 60;

const ADDRESS = /(?<![a-z0-9._%+-])[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,253}\.[a-z]{2,}/g;
// W5ABC, K5A, 2E0ABC, VE3/W5ABC, W5ABC/P. The callsign itself is the group.
const CALLSIGN = /(?<![A-Z0-9])(?:[A-Z0-9]{1,3}\/)?([A-Z]{1,2}\d[A-Z]{1,4}|\d[A-Z]\d[A-Z]{1,3})(?:\/[A-Z0-9]{1,4})?(?![A-Z0-9])/g;
// Ours, and the makers of logging programs: the subject of an email, hardly ever its sender.
const OUR_ADDRESS = 'k5lrk.tx@gmail.com';
const NOT_THE_SENDER = new Set(['K5LRK', 'N1MM', 'N3FJP']);

const TOPICS = [
  ['score', /\b(scor(e|es|ed|ing)|points?|qsos?|contacts?|rejected|invalid|duplicates?|multiplier|bonus)\b/],
  ['upload', /\b(upload(s|ed|ing)?|submit(s|ted|ting)?|submission|error|attach(ed|ment)?|adif?|won'?t (go|send|work|load)|(not|n'?t) (go|going|send|sending|work|working|load|loading))\b/],
  ['certificate', /\b(certificates?|awards?)\b/],
  ['registration', /\b(regist(er|ers|ered|ering|ration)|sign(ed|ing)? up)\b/],
  ['dates', /\b(when (is|are|does|do|will)|what (day|days|date|dates|time)|deadline|start time|end time)\b/],
];

// What entrants copy from the Log Upload page (site/src/assets/log-upload.js).
const PASTED_RESULTS = /TSPOTA Log Submission Results/i;

/**
 * @param {string} text  the email as pasted, headers and quoted text included
 * @returns {{addresses: string[], callsigns: {callsign: string, signed: boolean}[], topics: string[],
 *   year: number|null, results: {score: number, valid: number}|null}}
 */
export function readEmail(text) {
  const email = String(text || '').slice(0, MAX_LENGTH).replace(/\r\n?/g, '\n').replace(/[’‘]/g, "'");
  // The stations in a pasted list of rejected QSOs are whom they worked.
  const own = email.split('\n').filter((line) => !/\|\s*Call:/i.test(line)).join('\n');
  const written = own.split(PASTED_RESULTS)[0];

  const addresses = [...new Set(own.toLowerCase().match(ADDRESS))].filter((address) => address !== OUR_ADDRESS);

  const found = new Map();
  for (const line of own.split('\n')) {
    // A short line is a signature or a subject, which is where people put their own callsign.
    const short = line.trim().length <= 40 && !line.trim().startsWith('>');
    for (const [, callsign] of line.replaceAll(OUR_ADDRESS, '').toUpperCase().matchAll(CALLSIGN)) {
      if (!found.has(callsign) && found.size >= MAX_NAMES) continue;
      const signed = (short && !NOT_THE_SENDER.has(callsign)) || Boolean(found.get(callsign)?.signed);
      found.set(callsign, { callsign, signed });
    }
  }
  const callsigns = [...found.values()].sort((a, b) => NOT_THE_SENDER.has(a.callsign) - NOT_THE_SENDER.has(b.callsign));

  const lower = written.toLowerCase();
  const topics = TOPICS.filter(([, words]) => words.test(lower)).map(([topic]) => topic);
  const results = pastedResults(own);
  if (results && !topics.includes('score')) topics.unshift('score');

  // A year they ask about, not one from the date the email was sent.
  const undated = written
    .replace(/^[> \t]*(date|sent):.*$/gim, '')
    .replace(/\b[a-z]{3,9}\.? \d{1,2},? 20\d\d\b|\b\d{1,2} [a-z]{3,9}\.?,? 20\d\d\b|\b\d{1,2}\/\d{1,2}\/20\d\d\b|\b20\d\d-\d\d-\d\d\b/gi, '');
  const year = undated.match(/(?<!\d)20\d\d(?!\d)/);

  return { addresses, callsigns, topics, year: year ? Number(year[0]) : null, results };
}

function pastedResults(text) {
  const score = text.match(/^[> \t]*TOTAL SCORE: *(\d+)/im);
  const valid = text.match(/^[> \t]*Total Valid QSOs: *(\d+)/im);
  return score && valid ? { score: Number(score[1]), valid: Number(valid[1]) } : null;
}
