// Signing in to the admin pages with Google. Google itself is played by the test.

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import worker from '../src/index.js';
import { startPlatform } from './helpers/database.js';

const ORIGIN = 'https://logs.example';
const CLIENT = 'client.apps.googleusercontent.com';
const realFetch = globalThis.fetch;

let platform;
let env;
let google; // what Google answers: (form, nonce) => Response
let nonce;

const tokenResponse = (claims) => Response.json({ id_token: `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.x` });
const claims = (changes = {}) => ({
  iss: 'https://accounts.google.com', aud: CLIENT, exp: Date.now() / 1000 + 3600, nonce, email: 'Ann@Example.com', email_verified: true, ...changes,
});

before(async () => {
  platform = await startPlatform();
  globalThis.fetch = async (address, init) => {
    if (address !== 'https://oauth2.googleapis.com/token') return realFetch(address, init);
    return google(init.body);
  };
});
after(async () => {
  globalThis.fetch = realFetch;
  await platform.dispose();
});
beforeEach(async () => {
  env = { DB: platform.env.DB, ADMIN_PASSWORD: 'secret', GOOGLE_CLIENT_ID: ` ${CLIENT}\n`, GOOGLE_CLIENT_SECRET: 'shh' };
  await env.DB.batch([
    env.DB.prepare('DELETE FROM events'),
    env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('admin_emails', 'ann@example.com\nbob@example.com')"),
  ]);
  google = () => tokenResponse(claims());
});

const visit = (path, headers = {}, init = {}) => worker.fetch(new Request(ORIGIN + path, { redirect: 'manual', ...init, headers }), env);
const basic = (password) => ({ authorization: `Basic ${Buffer.from(`admin:${password}`).toString('base64')}` });
const cookieFrom = (response, name) => response.headers.getSetCookie().find((c) => c.startsWith(`${name}=`) && !c.startsWith(`${name}=;`))?.split(';')[0];
const post = (path, cookie, fields = {}, origin = ORIGIN) => visit(path, { cookie, origin }, { method: 'POST', body: new URLSearchParams(fields) });
function sendPassword(fields, origin = ORIGIN) {
  const body = new URLSearchParams(fields).toString();
  const headers = { origin, 'content-type': 'application/x-www-form-urlencoded', 'content-length': String(body.length) };
  return visit('/admin/signin/password', headers, { method: 'POST', body });
}
const events = async () => (await env.DB.prepare('SELECT kind, message FROM events ORDER BY id').all()).results;

// Goes to Google and comes back. Resolves to the answer to the return address.
async function throughGoogle({ to = '', state, cookie } = {}) {
  const start = await visit(`/admin/signin/google${to && `?to=${encodeURIComponent(to)}`}`);
  assert.equal(start.status, 302);
  const address = new URL(start.headers.get('location'));
  nonce = address.searchParams.get('nonce');
  const back = `/admin/signin/done?code=abc&state=${state ?? address.searchParams.get('state')}`;
  return visit(back, { cookie: cookie ?? cookieFrom(start, '__Host-tspota-signin') });
}
const signedIn = async () => cookieFrom(await throughGoogle(), '__Host-tspota-admin');

test('without the Google secrets the password works as before', async () => {
  delete env.GOOGLE_CLIENT_SECRET;
  const asked = await visit('/admin');
  assert.equal(asked.status, 401);
  assert.match(asked.headers.get('www-authenticate'), /^Basic/);
  const page = await (await visit('/admin/admins', basic('secret'))).text();
  assert.match(page, /Google sign-in is not set up yet/);
  assert.match(page, /https:\/\/logs\.example\/admin\/signin\/done/);
  assert.doesNotMatch(page, /Sign out/);
});

test('without any secret the admin pages are closed', async () => {
  env = { DB: env.DB };
  assert.equal((await visit('/admin')).status, 503);
});

test('every admin address asks a stranger to sign in, without showing anything', async () => {
  for (const path of ['/admin', '/admin/export.csv', '/admin/admins', '/admin/file/x', '/admin/backups/x']) {
    const response = await visit(path);
    assert.equal(response.status, 401, path);
    assert.equal(response.headers.get('www-authenticate'), null);
    assert.match(await response.text(), /Sign in with Google/);
  }
  assert.equal((await post('/admin/admins', '', { emails: 'eve@example.com' })).status, 401);
  assert.equal((await visit('/admin', { 'cf-access-authenticated-user-email': 'ann@example.com' })).status, 401);
});

test('a listed admin signs in and lands on the page they asked for', async () => {
  let sent;
  google = (form) => {
    sent = Object.fromEntries(form);
    return tokenResponse(claims());
  };
  const response = await throughGoogle({ to: '/admin/entries?year=2026' });
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/admin/entries?year=2026');
  assert.deepEqual(sent, {
    grant_type: 'authorization_code', code: 'abc', client_id: CLIENT, client_secret: 'shh', redirect_uri: `${ORIGIN}/admin/signin/done`,
  });
  const header = response.headers.getSetCookie()[0];
  for (const part of ['Path=/', 'Secure', 'HttpOnly', 'SameSite=Lax', 'Max-Age=604800']) assert.ok(header.includes(part), part);
  const page = await visit('/admin/activity', { cookie: cookieFrom(response, '__Host-tspota-admin') });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Signed in as ann@example\.com/);
  assert.deepEqual(await events(), [{ kind: 'signed-in', message: 'ann@example.com' }]);
});

test('someone who is not listed is refused, and it is recorded', async () => {
  google = () => tokenResponse(claims({ email: 'eve@example.com' }));
  const response = await throughGoogle();
  assert.equal(response.status, 403);
  assert.equal(cookieFrom(response, '__Host-tspota-admin'), undefined);
  assert.match(await response.text(), /eve@example\.com is not on the list/);
  assert.equal((await events())[0].kind, 'signin-refused');
});

test('an answer from Google that does not fit is refused', async () => {
  const cases = {
    'other client': { aud: 'someone-else' },
    'other issuer': { iss: 'https://evil.example' },
    expired: { exp: Date.now() / 1000 - 10 },
    'no expiry': { exp: undefined },
    'other nonce': { nonce: 'replayed' },
    unverified: { email_verified: false },
    'verified missing': { email_verified: undefined },
    'no email': { email: undefined },
  };
  for (const [name, change] of Object.entries(cases)) {
    google = () => tokenResponse(claims(change));
    const response = await throughGoogle();
    assert.equal(response.status, 403, name);
    assert.equal(cookieFrom(response, '__Host-tspota-admin'), undefined, name);
  }
});

test('Google failing or refusing the secret gives a page, not a sign-in', async () => {
  google = () => Response.json({ error: 'invalid_client' }, { status: 401 });
  assert.match(await (await throughGoogle()).text(), /did not accept this site’s client ID and secret/);
  for (const answer of [() => Response.json({ error: 'invalid_grant' }, { status: 400 }), () => new Response('<html>', { status: 502 }), () => Response.json({}), () => { throw new Error('down'); }]) {
    google = answer;
    const response = await throughGoogle();
    assert.equal(response.status, 403);
    assert.match(await response.text(), /did not work just now/);
  }
});

test('a sign-in that this browser did not start is refused before Google is asked', async () => {
  google = () => assert.fail('Google was asked');
  assert.equal((await throughGoogle({ state: 'other' })).status, 403);
  assert.equal((await throughGoogle({ cookie: 'none=1' })).status, 403);
  assert.equal((await visit('/admin/signin/done')).status, 403);
});

test('a cookie that was changed, forged, stale or of the other kind is not a session', async (t) => {
  const cookie = await signedIn();
  assert.equal((await visit('/admin/activity', { cookie })).status, 200);
  const [name, value] = [cookie.slice(0, cookie.indexOf('=')), cookie.slice(cookie.indexOf('=') + 1)];
  const [text, signature] = value.split('.');
  const change = (changes) => Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(text, 'base64url')), ...changes })).toString('base64url');
  const start = await visit('/admin/signin/google');
  const forged = [
    `${change({ email: 'bob@example.com' })}.${signature}`, `${change({ by: 'password' })}.${signature}`, `${change({ by: 'constructor' })}.${signature}`,
    text, `${text}.`, '.', '', cookieFrom(start, '__Host-tspota-signin').split('=')[1],
  ];
  for (const bad of forged) assert.equal((await visit('/admin/activity', { cookie: `${name}=${bad}` })).status, 401, bad);

  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 8 * 86_400_000 });
  assert.equal((await visit('/admin/activity', { cookie })).status, 401);
});

test('someone taken off the list is out at once, and a new client secret ends every Google session', async () => {
  const cookie = await signedIn();
  env.GOOGLE_CLIENT_SECRET = 'replaced';
  assert.equal((await visit('/admin/activity', { cookie })).status, 401);
  env.GOOGLE_CLIENT_SECRET = 'shh';
  assert.equal((await visit('/admin/activity', { cookie })).status, 200);
  await env.DB.prepare("UPDATE settings SET value = 'bob@example.com' WHERE key = 'admin_emails'").run();
  assert.equal((await visit('/admin/activity', { cookie })).status, 401);
});

test('the list of admins is changed on its page', async () => {
  const cookie = await signedIn();
  const save = async (emails, before = 'ann@example.com bob@example.com') => (
    decodeURIComponent((await post('/admin/admins', cookie, { emails, before })).headers.get('location')));
  assert.match(await save('ann@example.com nonsense'), /Not saved: these are not email addresses: nonsense/);
  assert.match(await save('bob@example.com'), /you cannot take yourself off/);
  assert.match(await save(''), /you cannot take yourself off/);
  assert.match(await save('Ann@example.com\nbob@example.com'), /Nothing changed/);
  assert.match(await save('ann@example.com, Cat@Example.com'), /Admins saved/);
  assert.match(await save('ann@example.com, bob@example.com'), /the list changed after you opened the page/);
  assert.equal((await events()).at(-1).message, 'ann@example.com added cat@example.com; removed bob@example.com');
  assert.match(await (await visit('/admin/admins', { cookie })).text(), /ann@example\.com\ncat@example\.com/);
});

test('forms from another site are refused, signing out too', async () => {
  const cookie = await signedIn();
  assert.equal((await post('/admin/admins', cookie, { emails: 'eve@example.com' }, 'https://evil.example')).status, 403);
  assert.equal((await post('/admin/signout', cookie, {}, 'https://evil.example')).status, 403);
  const out = await post('/admin/signout', cookie);
  assert.match(out.headers.getSetCookie()[0], /^__Host-tspota-admin=; .*Max-Age=0/);
});

test('the password still works beside Google, on its own page, until it is removed', async () => {
  // Never through the browser's own prompt, which would outlive signing out.
  for (const path of ['/admin', '/admin/signin/password']) {
    const response = await visit(path, basic('secret'));
    assert.equal(response.headers.get('www-authenticate'), null);
    assert.equal(cookieFrom(response, '__Host-tspota-admin'), undefined);
  }
  assert.equal((await visit('/admin', basic('secret'))).status, 401);

  const send = (password, origin) => sendPassword({ password, to: '/admin/photos' }, origin);
  assert.equal((await send('wrong')).status, 403);
  assert.equal((await send('')).status, 403);
  assert.equal((await send('secret', 'https://evil.example')).status, 403);
  assert.equal((await send('x'.repeat(9000))).status, 413);
  assert.equal((await sendPassword({ password: 'secret', to: 'https://evil.example/admin' })).headers.get('location'), '/admin');
  const response = await send('secret');
  assert.equal(response.headers.get('location'), '/admin/photos');
  const cookie = cookieFrom(response, '__Host-tspota-admin');
  assert.match(await (await visit('/admin/activity', { cookie })).text(), /Signed in with the password/);

  const costs = [];
  env.ADMIN_LIMIT = { limit: async ({ delta }) => { costs.push(delta); return { success: false }; } };
  assert.equal((await send('wrong')).status, 429);
  assert.equal((await send('secret')).status, 429);
  assert.deepEqual(costs, [60, 1]);
  delete env.ADMIN_LIMIT;

  delete env.ADMIN_PASSWORD;
  assert.equal((await visit('/admin/activity', { cookie })).status, 401);
  assert.equal(cookieFrom(await send('secret'), '__Host-tspota-admin'), undefined);
  assert.equal(cookieFrom(await send(''), '__Host-tspota-admin'), undefined);
  assert.doesNotMatch(await (await visit('/admin/signin')).text(), /password/);
  assert.equal((await visit('/admin/activity', { cookie: await signedIn() })).status, 200);
});

test('signing in never leads to another site', async () => {
  for (const to of ['https://evil.example/admin', '//evil.example/admin', '/\\evil.example', '/log', '/admin/signin/google', '/admin/signout', '/adminevil', '/admin/../x', 'http://']) {
    assert.equal((await throughGoogle({ to })).headers.get('location'), '/admin', to);
  }
});

test('failed Google sign-ins count like wrong passwords', async () => {
  const costs = [];
  env.ADMIN_LIMIT = { limit: async ({ delta }) => { costs.push(delta); return { success: false }; } };
  google = () => tokenResponse(claims({ email: 'eve@example.com' }));
  assert.equal((await throughGoogle()).status, 429);
  assert.equal((await visit('/admin/signin/done')).status, 429);
  assert.deepEqual(costs, [60, 60]);
  assert.deepEqual(await events(), []); // over the limit, nothing is written
});

test('a change to the list is recorded even when other events have used up the hour', async () => {
  await env.DB.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 500)
    INSERT INTO events (at, kind, message) SELECT ?, 'upload-failed', 'x' FROM n`).bind(new Date().toISOString()).run();
  const cookie = await signedIn();
  await post('/admin/admins', cookie, { emails: 'ann@example.com', before: 'ann@example.com bob@example.com' });
  assert.equal((await events()).at(-1).message, 'ann@example.com removed bob@example.com');
});
