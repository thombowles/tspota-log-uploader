// Who may see the admin pages.
//
// With the GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET secrets set, admins sign in
// with Google, and only the addresses listed on /admin/admins get in. The
// ADMIN_PASSWORD secret, when set, is a second way in. Without the Google secrets
// the password is the only way, asked for by the browser on every admin page.
//
//   GET  /admin/signin           the sign-in page
//   GET  /admin/signin/google    off to Google
//   GET  /admin/signin/done      back from Google
//   GET, POST /admin/signin/password  the password instead
//   POST /admin/signout
//
// A session is a signed cookie. Google sessions are signed with the client
// secret and password sessions with the password, so replacing either ends the
// sessions that came from it. The list is read on every request, so someone
// taken off it is out at once.

import { recordEvent } from '../events.js';
import { tooMany, withinLimit, WRONG_PASSWORD_COST } from '../limits.js';
import { listAdmins } from './admins.js';
import { barePage, escapeHtml } from './html.js';

const GOOGLE_SIGN_IN = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

// "__Host-" makes browsers refuse the cookie from any other host or without HTTPS.
const SESSION = '__Host-tspota-admin';
const ATTEMPT = '__Host-tspota-signin';
const SESSION_SECONDS = { google: 7 * 86_400, password: 12 * 3600 };
const ATTEMPT_SECONDS = 600;
const MAX_PASSWORD_FORM_BYTES = 8000;

const googleId = (env) => (env.GOOGLE_CLIENT_ID || '').trim();
const googleSecret = (env) => (env.GOOGLE_CLIENT_SECRET || '').trim();
export const googleReady = (env) => Boolean(googleId(env) && googleSecret(env));
export const returnAddress = (url) => `${url.origin}/admin/signin/done`;

// Resolves to { admin: { by, email } } to go on, or { response } to answer with.
export async function signIn(request, env, url) {
  if (!env.ADMIN_PASSWORD && !googleReady(env)) {
    return { response: new Response('Set the ADMIN_PASSWORD secret to use the admin page.', { status: 503 }) };
  }
  if (!googleReady(env)) {
    const refused = await checkPassword(request, env);
    return refused ? { response: refused } : { admin: { by: 'password', email: '' } };
  }

  const path = url.pathname.replace(/\/+$/, '');
  if (request.method === 'GET') {
    const to = safeTarget(url.searchParams.get('to'), url);
    if (path === '/admin/signin') return { response: signInPage(env, to) };
    if (path === '/admin/signin/google') return { response: await toGoogle(env, url, to) };
    if (path === '/admin/signin/done') return { response: await backFromGoogle(request, env, url) };
    if (path === '/admin/signin/password' && env.ADMIN_PASSWORD) return { response: passwordPage(to) };
  }
  if (request.method === 'POST' && (path === '/admin/signout' || path === '/admin/signin/password')) {
    if (request.headers.get('origin') !== url.origin) return { response: new Response('Forbidden', { status: 403 }) };
    if (path === '/admin/signin/password' && env.ADMIN_PASSWORD) return { response: await usePassword(request, env, url) };
    return { response: withCookie(signInPage(env, '/admin', { message: 'You are signed out.' }), SESSION, '', 0) };
  }

  const admin = await currentAdmin(request, env);
  if (admin) return { admin };
  const to = request.method === 'GET' ? safeTarget(url.pathname + url.search, url) : '/admin';
  return { response: signInPage(env, to, { status: 401 }) };
}

async function currentAdmin(request, env) {
  const session = await readSigned(env, request, SESSION);
  if (session?.by === 'password') return { by: 'password', email: '' };
  if (session?.by === 'google' && (await listAdmins(env)).includes(session.email)) {
    return { by: 'google', email: session.email };
  }
  return null;
}

async function startSession(env, by, email, to) {
  const response = new Response(null, { status: 303, headers: { location: to, 'cache-control': 'no-store' } });
  return withCookie(response, SESSION, await signed(env, SESSION, { by, email }, SESSION_SECONDS[by]), SESSION_SECONDS[by]);
}

// Google ------------------------------------------------------------------

async function toGoogle(env, url, to) {
  // Both come back from Google and must match the cookie: `state` shows that this
  // browser started the sign-in, `nonce` that the answer belongs to it.
  const state = crypto.randomUUID();
  const nonce = crypto.randomUUID();
  const address = new URL(GOOGLE_SIGN_IN);
  address.search = new URLSearchParams({
    client_id: googleId(env),
    redirect_uri: returnAddress(url),
    response_type: 'code',
    scope: 'openid email',
    prompt: 'select_account',
    state,
    nonce,
  });
  const response = new Response(null, { status: 302, headers: { location: address.href, 'cache-control': 'no-store' } });
  return withCookie(response, ATTEMPT, await signed(env, ATTEMPT, { by: 'google', state, nonce, to }, ATTEMPT_SECONDS), ATTEMPT_SECONDS);
}

async function backFromGoogle(request, env, url) {
  const attempt = await readSigned(env, request, ATTEMPT);
  const result = await checkGoogleAnswer(env, url, attempt);
  const limited = !(await withinLimit(env.ADMIN_LIMIT, request, 'admin', result.email ? 1 : WRONG_PASSWORD_COST));
  if (limited) return tooMany();
  if (result.refused) {
    await recordEvent(env, { kind: 'signin-refused', message: `${result.refused} is not on the list of admins` });
  }
  if (result.email) {
    await recordEvent(env, { kind: 'signed-in', message: result.email });
    return withCookie(await startSession(env, 'google', result.email, safeTarget(attempt.to, url)), ATTEMPT, '', 0);
  }
  const page = signInPage(env, safeTarget(attempt?.to, url), { message: result.problem, status: 403 });
  return withCookie(page, ATTEMPT, '', 0);
}

// { email } of a listed admin, or { problem } to show, with { refused }, the
// address, when it is someone who is not listed.
async function checkGoogleAnswer(env, url, attempt) {
  if (!attempt || url.searchParams.get('state') !== attempt.state) {
    return { problem: 'That sign-in was too old or was started somewhere else. Please try again.' };
  }
  const code = url.searchParams.get('code');
  if (!code) return { problem: 'Google sign-in was cancelled.' };

  let token;
  try {
    const answer = await fetch(GOOGLE_TOKEN, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id: googleId(env),
        client_secret: googleSecret(env),
        redirect_uri: returnAddress(url),
      }),
    });
    const body = await answer.json();
    if (body.error === 'invalid_client') {
      console.error('Google refused the client ID or secret');
      return { problem: 'Google did not accept this site’s client ID and secret. Check the GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET secrets in Cloudflare.' };
    }
    if (!answer.ok) throw new Error(`${answer.status} ${body.error}`);
    token = readToken(body.id_token);
  } catch (error) {
    console.error('Google sign-in failed', error);
    return { problem: 'Google sign-in did not work just now. Please try again.' };
  }

  // The token came straight from Google over HTTPS, in exchange for our secret.
  // Google and the OpenID Connect standard (3.1.3.7) accept that in place of
  // checking its signature. Everything else about it is checked here.
  const valid = GOOGLE_ISSUERS.includes(token.iss)
    && token.aud === googleId(env)
    && token.exp > Date.now() / 1000
    && token.nonce === attempt.nonce;
  if (!valid) return { problem: 'Google sign-in did not work just now. Please try again.' };

  const email = String(token.email || '').toLowerCase();
  if (!email || String(token.email_verified) !== 'true') {
    return { problem: 'Google has not confirmed the email address of that account.' };
  }
  if (!(await listAdmins(env)).includes(email)) {
    return { refused: email, problem: `${email} is not on the list of admins. Use another account, or ask an admin to add it.` };
  }
  return { email };
}

const readToken = (token) => JSON.parse(new TextDecoder().decode(fromBase64Url(token.split('.')[1])));

// The password ------------------------------------------------------------

// Beside Google it is a form of ours. The browser's own password prompt would be
// remembered, and let the next person in after signing out.
async function usePassword(request, env, url) {
  // Anyone can post here: read nothing that is larger than the form can be.
  const length = Number(request.headers.get('content-length') || NaN);
  if (!(length <= MAX_PASSWORD_FORM_BYTES)) return new Response('Too large', { status: 413 });
  const form = await request.formData();
  const to = safeTarget(form.get('to'), url);
  const right = await isPassword(String(form.get('password') || ''), env.ADMIN_PASSWORD);
  if (!(await withinLimit(env.ADMIN_LIMIT, request, 'admin', right ? 1 : WRONG_PASSWORD_COST))) return tooMany();
  if (!right) return passwordPage(to, { message: 'That is not the password.', status: 403 });
  await recordEvent(env, { kind: 'signed-in', message: 'With the password' });
  return startSession(env, 'password', '', to);
}

// The browser's own prompt, for when Google is not set up. Null when the
// password is right, else the answer to give.
async function checkPassword(request, env) {
  // Counted before the answer is given, so once guesses have used up the limit
  // even the right password is refused for a minute.
  const authorized = await isAuthorized(request, env.ADMIN_PASSWORD);
  if (request.headers.has('authorization')
    && !(await withinLimit(env.ADMIN_LIMIT, request, 'admin', authorized ? 1 : WRONG_PASSWORD_COST))) return tooMany();
  if (authorized) return null;
  return new Response('Password required.', {
    status: 401,
    headers: { 'www-authenticate': 'Basic realm="TSPOTA admin", charset="UTF-8"' },
  });
}

async function isAuthorized(request, password) {
  const header = request.headers.get('authorization') || '';
  if (!header.startsWith('Basic ')) return false;
  let given;
  try {
    given = atob(header.slice(6));
  } catch {
    return false;
  }
  return isPassword(given.slice(given.indexOf(':') + 1), password);
}

async function isPassword(given, password) {
  // Compare digests so the comparison takes the same time whatever was sent.
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(given)),
    crypto.subtle.digest('SHA-256', encoder.encode(password)),
  ]);
  const left = new Uint8Array(a);
  const right = new Uint8Array(b);
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i];
  return difference === 0;
}

// Signed cookies ----------------------------------------------------------

const toBase64Url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromBase64Url = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

const signingKey = (secret) => crypto.subtle.importKey(
  'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'],
);
// `by` can come from a cookie nobody has checked yet, so only these two count.
function secretFor(env, by) {
  if (by === 'google') return googleSecret(env);
  if (by === 'password') return env.ADMIN_PASSWORD;
  return null;
}

// The cookie's name is signed along, so one cookie cannot stand in for the other.
async function signed(env, name, data, seconds) {
  const text = toBase64Url(new TextEncoder().encode(JSON.stringify({ ...data, until: Date.now() + seconds * 1000 })));
  const signature = await crypto.subtle.sign('HMAC', await signingKey(secretFor(env, data.by)), new TextEncoder().encode(`${name}=${text}`));
  return `${text}.${toBase64Url(new Uint8Array(signature))}`;
}

async function readSigned(env, request, name) {
  const cookie = (request.headers.get('cookie') || '').split(/;\s*/).find((part) => part.startsWith(`${name}=`));
  if (!cookie) return null;
  try {
    const [text, signature] = cookie.slice(name.length + 1).split('.');
    const data = JSON.parse(new TextDecoder().decode(fromBase64Url(text)));
    const secret = secretFor(env, data.by);
    if (!secret) return null;
    const genuine = await crypto.subtle.verify(
      'HMAC', await signingKey(secret), fromBase64Url(signature), new TextEncoder().encode(`${name}=${text}`),
    );
    return genuine && data.until > Date.now() ? data : null;
  } catch {
    return null;
  }
}

// Lax, not Strict: the browser must send it when it comes back from Google.
function withCookie(response, name, value, seconds) {
  response.headers.append('set-cookie', `${name}=${value}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Lax`);
  return response;
}

// Pages -------------------------------------------------------------------

// Only ever an admin page of this site, whatever the address asks for.
function safeTarget(value, url) {
  try {
    const target = new URL(value || '/admin', url.origin);
    const isAdminPage = target.pathname === '/admin' || target.pathname.startsWith('/admin/');
    if (target.origin === url.origin && isAdminPage && !target.pathname.startsWith('/admin/sign')) {
      return target.pathname + target.search;
    }
  } catch {
    // Not an address: the Overview.
  }
  return '/admin';
}

function passwordPage(to, { message = '', status = 200 } = {}) {
  return barePage('Sign in with the password', `
${message ? `<p class="notice" role="status">${escapeHtml(message)}</p>` : ''}
<form method="post" action="/admin/signin/password" class="filter">
  <input type="hidden" name="to" value="${escapeHtml(to)}">
  <label>Password <input type="password" name="password" autocomplete="current-password" required autofocus></label>
  <button type="submit">Sign in</button>
</form>
<p class="note"><a href="/admin/signin">Sign in with Google instead</a></p>`, status);
}

function signInPage(env, to, { message = '', status = 200 } = {}) {
  const query = to === '/admin' ? '' : `?to=${encodeURIComponent(to)}`;
  return barePage('Sign in', `
${message ? `<p class="notice" role="status">${escapeHtml(message)}</p>` : ''}
<p><a class="button" href="/admin/signin/google${escapeHtml(query)}">Sign in with Google</a></p>
<p class="note">Only for TSPOTA admins.</p>
${env.ADMIN_PASSWORD ? `<p class="note"><a href="/admin/signin/password${escapeHtml(query)}">Use the admin password instead</a></p>` : ''}`, status);
}
