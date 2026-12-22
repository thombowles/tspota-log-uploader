// TSPOTA certificates: Cloudflare Worker, used by the website's Certificate Download page.
//
//   GET /api/years                          JSON: years with certificates, newest first
//   GET /api/certificate?callsign=&year=    JSON: what goes on the certificate
//   /admin...                               see admin.js
//
// The PDF itself is made in the visitor's browser (site/src/assets/certificate-pdf.js).
// Making one here would take more than the 10 ms of CPU a request gets on the
// Workers free plan.

import { handleAdmin } from './admin.js';
import { certificateFor } from './certificate.js';
import { secured, withinLimit } from './limits.js';
import { openYears, yearResults } from './results.js';

// The website is at another address, so its pages need permission to read this.
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) return secured(await handleAdmin(request, env, url));
      if (request.method === 'GET' && url.pathname === '/api/years') return json(await openYears(env));
      if (request.method === 'GET' && url.pathname === '/api/certificate') {
        if (!(await withinLimit(env.CERTIFICATE_LIMIT, request, 'certificate'))) {
          return json({ message: 'That was a lot of requests in a short time. Please wait a minute and try again.' }, 429);
        }
        return await certificate(env, url);
      }
      return json({ message: 'Not found' }, 404);
    } catch (error) {
      console.error(error);
      return json({ message: 'Something went wrong on the server. Please try again.' }, 500);
    }
  },
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...CORS },
  });
}

async function certificate(env, url) {
  const callsign = (url.searchParams.get('callsign') || '').toUpperCase().replace(/\s/g, '').slice(0, 15);
  const year = Number(url.searchParams.get('year'));
  if (!callsign) return json({ message: 'Please enter a callsign.' }, 400);
  if (!(await openYears(env)).includes(year)) return json({ message: 'There are no certificates for that year.' }, 404);
  const found = certificateFor(await yearResults(env, year), callsign);
  if (!found) return json({ message: `No submission found for callsign ${callsign} in ${year}.` }, 404);
  const date = new Date().toLocaleDateString('en-US', { timeZone: 'America/Chicago', dateStyle: 'long' });
  return json({ ...found, year, date });
}
