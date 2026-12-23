const $ = (id) => document.getElementById(id);
const button = $('download');
const api = $('certificate').dataset.api; // The certificates Worker.

function say(text, isError = false) {
  $('message').textContent = text;
  $('message').classList.toggle('form-error', isError);
}

async function get(path) {
  const response = await fetch(api + path);
  const body = await response.json();
  if (!response.ok) throw new Error(body.message);
  return body;
}

// A TypeError or SyntaxError means no usable answer came back.
const explain = (error) => (error.constructor === Error ? error.message : 'Something went wrong. Please check your connection and try again.');

try {
  const years = await get('/api/years');
  $('year').append(...years.map((year) => new Option(year, year)));
  button.disabled = years.length === 0;
  // A station's page links here with both filled in.
  const asked = new URLSearchParams(location.search);
  if (asked.has('callsign')) $('callsign').value = asked.get('callsign').slice(0, 15);
  if (years.includes(Number(asked.get('year')))) $('year').value = asked.get('year');
  if (years.length === 0) say('There are no certificates to download yet.');
} catch (error) {
  say(explain(error), true);
}

$('certificate').addEventListener('submit', async (event) => {
  event.preventDefault();
  button.disabled = true;
  say('Making your certificate…');
  try {
    const query = new URLSearchParams({ callsign: $('callsign').value, year: $('year').value });
    const details = await get(`/api/certificate?${query}`);
    const { makeCertificate } = await import('./certificate-pdf.js');
    const pdf = await makeCertificate(details);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([pdf], { type: 'application/pdf' }));
    link.download = `TSPOTA_Certificate_${details.callsign.replace(/\//g, '-')}_${details.year}.pdf`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    say('Certificate downloaded.');
  } catch (error) {
    console.error(error);
    say(explain(error), true);
  }
  button.disabled = false;
});
