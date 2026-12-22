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
