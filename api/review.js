// GET /review?src=<a-z0-9-> — every review link of the site goes through here (row 12d; D-78; lexicon §5.43 / §6): the
// mail at the last step (src=mail), the status page (status), the shop's WhatsApp (wa), the home block (site-reviews),
// the footer (site-footer) and the printed counter card (no src). A 302 to the Google review box of the listing,
// entity.json `reviewUrl` (FACTS „Google review link (GBP)”, never typed here), then one row in `review_clicks` of the
// DGA metrics project (src/lib/metrics.js) — site · Brussels day · src · locale — handed to afterResponse once the
// redirect is decided: the 302 never waits on the insert, and a failed insert only logs a line. Nothing about the
// visitor is kept (no IP, no cookie). Reached through the rewrite /review → /api/review in vercel.json; locally inside
// `npm run dev` (astro.config.mjs, plugin „api-dev”). robots.txt disallows /review.
// A src that is not 1–60 of a-z 0-9 - (missing, upper case, anything else) counts as `none`: the link still works.
import { readFileSync } from 'node:fs';
import { insertRow, siteId, brusselsDay, afterResponse } from '../src/lib/metrics.js';

const entity = JSON.parse(readFileSync(new URL('../src/data/entity.json', import.meta.url), 'utf8'));

/** the src as the row keeps it: exactly 1–60 of a-z 0-9 -, else `none` */
export const srcOf = (raw) => (/^[a-z0-9-]{1,60}$/.test(raw ?? '') ? raw : 'none');

// The locale of the page the click came from — api/wa.js's rule: `lang` when the link carries it (the status page of a
// Romanian order), else the path of a same-host Referer (/ro… → ro). A link opened from a mail or WhatsApp has none.
function pageLocale(request, url) {
  const lang = url.searchParams.get('lang');
  if (lang === 'nl' || lang === 'ro') return lang;
  try {
    const from = new URL(request.headers.get('referer') ?? '');
    if (from.host !== url.host && from.host !== request.headers.get('x-forwarded-host')) return null;
    return /^\/ro(\/|$)/.test(from.pathname) ? 'ro' : 'nl';
  } catch {
    return null;
  }
}

export default {
  fetch(request) {
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405, headers: { allow: 'GET', 'cache-control': 'no-store' } });
    const url = new URL(request.url);
    const src = srcOf(url.searchParams.get('src'));
    console.log(JSON.stringify({ event: 'review', src, at: new Date().toISOString() }));
    const response = new Response(null, { status: 302, headers: { location: entity.reviewUrl, 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
    // a HEAD (a link checker) gets the same answer and is not counted
    if (request.method === 'GET') afterResponse(insertRow('review_clicks', { site_id: siteId(request), day: brusselsDay(), src, locale: pageLocale(request, url) }));
    return response;
  },
};
