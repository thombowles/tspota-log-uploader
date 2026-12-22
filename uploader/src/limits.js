// Limits on how often one visitor may do something, kept by Cloudflare per
// location and roughly counted. The numbers are in wrangler.jsonc.

// An IPv6 visitor can use every address in their /64, so that is what counts.
function visitor(request) {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  return ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip;
}

// Whether the visitor is still within `limiter`. A fault in the limiter, or a
// local copy without one, must not stop anybody.
export async function withinLimit(limiter, request, what, delta = 1) {
  if (!limiter) return true;
  try {
    return (await limiter.limit({ key: `${what}:${visitor(request)}`, delta })).success;
  } catch (error) {
    console.error('Rate limit could not be checked', error);
    return true;
  }
}

// A wrong password uses up as much as this many admin requests, so guessing
// stops after about ten tries a minute while normal use never gets near it.
export const WRONG_PASSWORD_COST = 60;

export function tooMany(message = 'Too many requests. Please wait a minute and try again.') {
  return new Response(message, { status: 429, headers: { 'retry-after': '60', 'cache-control': 'no-store' } });
}

// For every admin answer, pages and downloads alike. The referrer policy must
// keep the Origin header, which the admin forms are checked by.
export function secured(response) {
  const copy = new Response(response.body, response);
  copy.headers.set('x-content-type-options', 'nosniff');
  copy.headers.set('referrer-policy', 'same-origin');
  copy.headers.set('strict-transport-security', 'max-age=31536000');
  return copy;
}
