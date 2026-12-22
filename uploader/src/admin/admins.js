// The people who may sign in with Google (signin.js).

import { eventStatement } from '../events.js';
import { escapeHtml, page, redirect } from './html.js';
import { googleReady, returnAddress } from './signin.js';

const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const MAX_ADMINS = 50;

export async function listAdmins(env) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'admin_emails'").first();
  return (row?.value || '').split('\n').filter(Boolean);
}

export async function adminsPage(env, url) {
  const admins = await listAdmins(env);
  const ready = googleReady(env);
  return page(env, 'Admins', 'admins', url, `
${ready ? '' : '<p class="notice">Google sign-in is not set up yet, so the password is the only way in. You can already fill in the list.</p>'}
<h2>Who can sign in with Google (${admins.length})</h2>
<form method="post" action="/admin/admins">
  <p class="note">One email address per line: the one each person uses for their Google account.
    Gmail addresses are safest: Google cannot tell when an address elsewhere passes to someone new.
    Everyone here can use the whole admin site, including this page. Someone you take off is signed out at once.</p>
  <input type="hidden" name="before" value="${escapeHtml(admins.join(' '))}">
  <textarea name="emails" rows="8" spellcheck="false" autocapitalize="off" aria-label="Email addresses of admins">${escapeHtml(admins.join('\n'))}</textarea>
  <p><button type="submit">Save admins</button></p>
</form>

<h2>Other ways in</h2>
<p class="note">${env.ADMIN_PASSWORD
    ? 'The admin password also works. Whoever knows it can get in without being on this list.'
    : 'The admin password is switched off. If Google sign-in ever stops working, add a secret named ADMIN_PASSWORD to this Worker in Cloudflare to get back in.'}</p>
<p class="note">Sign-ins are listed under <a href="/admin/activity">Activity</a>.</p>

<details><summary>Setting up Google sign-in</summary>
<p class="note">The Google client needs this address under “Authorized redirect URIs”:</p>
<pre>${escapeHtml(returnAddress(url))}</pre>
</details>`);
}

export async function saveAdmins(env, form) {
  const back = (message) => redirect('/admin/admins', message);
  const emails = [...new Set(String(form.get('emails') || '').toLowerCase().split(/[\s,;]+/).filter(Boolean))];
  const invalid = emails.filter((email) => !EMAIL.test(email));
  if (invalid.length > 0) return back(`Not saved: these are not email addresses: ${invalid.slice(0, 5).join(', ')}`);
  if (emails.length > MAX_ADMINS) return back(`Not saved: that is more than ${MAX_ADMINS} people.`);
  // Which also means the list is never emptied by someone who depends on it.
  if (env.admin.email && !emails.includes(env.admin.email)) {
    return back('Not saved: you cannot take yourself off the list. Ask another admin to do it.');
  }

  const before = await listAdmins(env);
  // An old copy of the page would bring back someone removed since.
  if (form.get('before') !== before.join(' ')) return back('Not saved: the list changed after you opened the page. This is the list now.');
  const added = emails.filter((email) => !before.includes(email));
  const removed = before.filter((email) => !emails.includes(email));
  if (added.length + removed.length === 0) return back('Nothing changed.');
  const changes = [added.length && `added ${added.join(', ')}`, removed.length && `removed ${removed.join(', ')}`].filter(Boolean).join('; ');
  await env.DB.batch([
    env.DB.prepare("INSERT INTO settings (key, value) VALUES ('admin_emails', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value")
      .bind(emails.join('\n')),
    eventStatement(env, { kind: 'admins-changed', message: `${env.admin.email || 'Someone with the password'} ${changes}` }),
  ]);
  return back('Admins saved.');
}
