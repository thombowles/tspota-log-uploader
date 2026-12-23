// TSPOTA activator registration: Cloudflare Worker, used by the website's Register
// and Scheduled Activations pages.
//
//   GET  /api/parks         JSON: [{ reference, name }]
//   POST /api/register      body: JSON form fields
//   GET  /activations.json  the scheduled activations: { year, columns, rows }
//   GET  /activations.csv   the same, as CSV
//   GET  /spots.json        who is on the air now, during the contest: see spots.js
//   /admin...               moved to the log uploader's admin site

import { activationsCsv, activationsJson } from './activations.js';
import { withinLimit } from './limits.js';
import { listParks, register } from './registrations.js';
import { KEEP_SECONDS, onTheAir } from './spots.js';
import { UserError } from './errors.js';

const MAX_FORM_BYTES = 32_000;

// The website is at another address, so its pages need permission to read this.
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (request.method === 'GET' && /^\/admin(\/|$)/.test(url.pathname)) {
        return Response.redirect(`${env.ADMIN_URL}/${url.pathname.startsWith('/admin/parks') ? 'settings' : 'registrations'}`, 302);
      }
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
      if (request.method === 'GET' && url.pathname === '/activations.json') return json(await activationsJson(env));
      if (request.method === 'GET' && url.pathname === '/activations.csv') return await activationsCsv(env);
      if (request.method === 'GET' && url.pathname === '/spots.json') {
        return json(await onTheAir(env), 200, `public, max-age=${KEEP_SECONDS}`);
      }
      if (request.method === 'GET' && url.pathname === '/api/parks') return json(await listParks(env));
      if (request.method === 'POST' && url.pathname === '/api/register') {
        if (!(await withinLimit(env.REGISTER_LIMIT, request, 'register'))) {
          return json({ success: false, message: 'That was a lot of registrations in a short time. Please wait a minute and try again.' }, 429);
        }
        return json(await register(env, await readForm(request)));
      }
      return json({ success: false, message: 'Not found' }, 404);
    } catch (error) {
      if (error instanceof UserError) return json({ success: false, message: error.message }, 400);
      console.error(error);
      return json({ success: false, message: 'Something went wrong on the server. Please try again.' }, 500);
    }
  },
};

function json(body, status = 200, cache = 'no-store') {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': cache, ...CORS },
  });
}

async function readForm(request) {
  const problem = 'The form could not be read. Please reload the page and try again.';
  if (Number(request.headers.get('content-length')) > MAX_FORM_BYTES) throw new UserError(problem);
  const text = await request.text();
  if (text.length > MAX_FORM_BYTES) throw new UserError(problem);
  try {
    const form = JSON.parse(text);
    if (form && typeof form === 'object') return form;
  } catch {
    // Not JSON: handled below.
  }
  throw new UserError(problem);
}
