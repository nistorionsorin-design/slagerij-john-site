// Row 12d — the review invite's tests (docs/build-plan.md row 12d (h); D-78; lexicon §5.43 + §6 „Recenzii după comandă,
// 07.12”), against the order store's local double (src/lib/order-store.js memoryAdapter), a stub of Resend and a stub of
// the metrics insert (no mail leaves this machine, no Blob store and no database is touched, no key is read):
//   node scripts/review-test.mjs [--out result.json] [--v]
// The functions run as Vercel calls them (api/order.js · api/admin.js · api/bestelling.js · api/review.js). The last
// cases read the built pages (dist/) and the lexicon (../docs/lexicon.md): run after `npm run build`.
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const out = args.includes('--out') ? args[args.indexOf('--out') + 1] : null;
const VERBOSE = args.includes('--v');

// a clean environment: no real key can be used by accident
for (const k of ['BLOB_READ_WRITE_TOKEN', 'RESEND_API_KEY', 'ORDER_MAIL_FROM', 'ORDER_MAIL_TO', 'METRICS_URL', 'METRICS_KEY', 'TWILIO_ACCOUNT_SID', 'VERCEL', 'VERCEL_ENV', 'ORDER_DRY_RUN', 'ADMIN_PASS_HASH', 'ADMIN_SECRET', 'CRON_SECRET']) delete process.env[k];
const { memoryAdapter, parseRef, pathOf } = await import('../src/lib/order-store.js');
const { newSecret, signStatus, sessionValue } = await import('../src/lib/order-sign.js');
const { REVIEW_FROM, reviewDue } = await import('../src/lib/order-review.js');
const { daysFor } = await import('../src/lib/order-core.js');
const { CUSTOMER, SHOP, reviewHref } = await import('../src/lib/order-text.js');
const data = (f) => JSON.parse(readFileSync(join(root, 'src/data', f), 'utf8'));
const hours = data('hours.json');
const delivery = data('delivery.json');
const entity = data('entity.json');

const SHOP_TO = 'shop@example.invalid';
const METRICS = 'https://metrics.example.invalid';
const env = () => ({ RESEND_API_KEY: 'test-resend', ORDER_MAIL_FROM: 'bestellingen@example.invalid', ORDER_MAIL_TO: SHOP_TO });
const setEnv = (o) => {
  for (const k of ['RESEND_API_KEY', 'ORDER_MAIL_FROM', 'ORDER_MAIL_TO', 'ADMIN_SECRET', 'CRON_SECRET', 'ORDER_DRY_RUN', 'BLOB_READ_WRITE_TOKEN', 'METRICS_URL', 'METRICS_KEY']) delete process.env[k];
  Object.assign(process.env, o);
};

// ——— Resend and the metrics insert, stubbed ———
const mails = [];
const rows = [];
let failCustomer = false;
let metricsDown = false;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.startsWith('https://api.resend.com/')) {
    const b = JSON.parse(init.body);
    mails.push(b);
    if (failCustomer && b.to[0] !== SHOP_TO) return new Response('{"message":"test failure"}', { status: 500 });
    return new Response('{"id":"test"}', { status: 200 });
  }
  if (u.startsWith(`${METRICS}/rest/v1/`)) {
    if (metricsDown) throw new TypeError('fetch failed');
    rows.push({ table: u.slice(`${METRICS}/rest/v1/`.length), row: JSON.parse(init.body) });
    return new Response(null, { status: 201 });
  }
  throw new Error(`the test makes no network call (${u})`);
};

const orderApi = await import('../api/order.js');
const adminApi = await import('../api/admin.js');
const statusApi = await import('../api/bestelling.js');
const reviewApi = await import('../api/review.js');

const results = [];
const record = (id, why, got) => {
  results.push({ id, ok: !why.length, ...(why.length ? { why } : {}), ...(got !== undefined ? { got } : {}) });
  console.log(`${why.length ? '✗' : '✓'} ${id}${why.length ? `  ← ${why.join('; ')}` : ''}`);
  if (VERBOSE && got !== undefined) console.log('   ', JSON.stringify(got).slice(0, 600));
};

// ——— orders ———
let seq = 0;
const orderInput = (o = {}) => {
  const n = ++seq;
  const method = o.method ?? 'pickup';
  const day = daysFor(method, hours, delivery, new Date())[0];
  return {
    lang: o.lang ?? 'nl',
    method,
    date: day.date,
    time: day.times[0],
    items: { 'colli-john': 1 },
    requests: [],
    name: `Reviewklant ${n}`,
    phone: `0470 11 00 ${String(n).padStart(2, '0')}`,
    email: `review${n}@example.invalid`,
    remarks: '',
    ...(method === 'delivery' ? { address: { street: 'Teststraat', nr: String(n), postcode: '8750', place: 'Wingene' } } : {}),
    ref: 'SJ-2026-ABCD',
    ...(o.noReview !== undefined ? { noReview: o.noReview } : {}),
  };
};
let ipSeq = 0;
const nextIp = () => `10.13.${Math.floor(++ipSeq / 250)}.${ipSeq % 250}`;
const body = async (r) => JSON.parse(await r.text());
const postJson = (input) => orderApi.default.fetch(new Request('https://slagerij-john.be/api/order', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': nextIp() }, body: JSON.stringify(input) }));
/** the no-script form: the same fields as the page's form, url-encoded; a 303 back to the page */
const postForm = (input, extra = {}) =>
  orderApi.default.fetch(new Request('https://slagerij-john.be/api/order', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': nextIp() },
    body: new URLSearchParams({ lang: input.lang, method: input.method, date: input.date, time: input.time, ...Object.fromEntries(Object.entries(input.items).map(([k, v]) => [`q-${k}`, String(v)])), name: input.name, phone: input.phone, email: input.email, ...(input.address ? { street: input.address.street, nr: input.address.nr, postcode: input.address.postcode, place: input.address.place } : {}), ...extra }).toString(),
  }));

const SECRET = newSecret();
const day0 = Date.parse(`${REVIEW_FROM}T10:00:00+01:00`);
let clock = day0;
const store = memoryAdapter({ now: () => clock });
const storeOn = (extra = {}) => {
  setEnv({ ...env(), ADMIN_SECRET: SECRET, ...extra });
  orderApi.hooks.store = store;
  adminApi.hooks.store = store;
  statusApi.hooks.store = store;
  for (const h of [orderApi.hooks, adminApi.hooks]) h.now = () => clock;
};
storeOn();
const cookie = () => `sj_admin=${sessionValue(SECRET, clock)}`;
const adminPost = (b) => adminApi.default.fetch(new Request('https://slagerij-john.be/api/admin', { method: 'POST', headers: { 'content-type': 'application/json', 'x-admin': '1', cookie: cookie(), 'x-forwarded-for': '203.0.113.9' }, body: JSON.stringify(b) }));
const recOf = (ref) => JSON.parse(store.map.get(pathOf(parseRef(ref).year, parseRef(ref).n)).body);
const next = async (ref) => body(await adminPost({ op: 'next', ref }));
const back = async (ref) => body(await adminPost({ op: 'back', ref }));
/** noua → confirmată → în lucru → gata (the step mails go here, and are left out of what the cases count) */
const toGata = async (ref) => {
  for (let i = 0; i < 3; i++) await next(ref);
};
const isReview = (m) => /^Bedankt voor uw bestelling SJ-/.test(m.subject) || /^Mulțumim pentru comanda SJ-/.test(m.subject);
const customerMails = () => mails.filter((m) => m.to[0] !== SHOP_TO);

// 1 — the mail goes once at ridicată (NL pickup) and once at livrată (RO delivery), in the order's language; a second
// tap, a step after it, Înapoi and the step again send none
let nlMail;
let roMail;
{
  const why = [];
  const a = await body(await postJson(orderInput()));
  await toGata(a.ref);
  mails.length = 0;
  const done = await next(a.ref);
  if (done.order?.status !== 'ridicata' || done.mailed !== true) why.push(`A fost ridicată → ${done.order?.status}, mailed ${done.mailed}`);
  if (mails.length !== 1 || !isReview(mails[0]) || mails[0].to[0] !== recOf(a.ref).email) why.push(`ridicată: ${mails.length} mails ${JSON.stringify(mails.map((m) => m.subject))}`);
  nlMail = mails[0];
  if (!recOf(a.ref).sent?.review) why.push('the claim sent.review is not in the record');
  mails.length = 0;
  const again = await next(a.ref);
  if (again.changed || again.mailed || mails.length) why.push('a second tap after ridicată sent or changed something');
  await back(a.ref);
  const re = await next(a.ref);
  if (re.order?.status !== 'ridicata' || re.mailed || mails.length) why.push(`Înapoi, then A fost ridicată again → mailed ${re.mailed}, ${mails.length} mails`);

  const b = await body(await postJson(orderInput({ lang: 'ro', method: 'delivery' })));
  await toGata(b.ref);
  mails.length = 0;
  const del = await next(b.ref);
  if (del.order?.status !== 'livrata' || del.mailed !== true || mails.length !== 1 || !isReview(mails[0])) why.push(`A fost livrată → ${del.order?.status}, mailed ${del.mailed}, ${mails.length} mails`);
  roMail = mails[0];
  mails.length = 0;
  await back(b.ref);
  await next(b.ref);
  if (mails.length) why.push('Înapoi, then A fost livrată again sent a second mail');
  record('12d the review mail goes once at ridicată and once at livrată; a second tap or Înapoi + again sends none', why, { nl: nlMail?.subject, ro: roMail?.subject });
}

// 2 — the mail's contents (lexicon §5.43 / §6; the look (j) 4): subject · line · ask · the button to /review?src=mail on
// the shop's own host · the opt-out under the foot; the foot without the payment line and the art. VI.53 line
{
  const why = [];
  const link = `${entity.url}/review?src=mail`;
  for (const [L, m] of [['nl', nlMail], ['ro', roMail]]) {
    if (!m) {
      why.push(`${L}: no mail`);
      continue;
    }
    const c = CUSTOMER[L];
    const ref = m.subject.match(/SJ-\d{4}-\d{4}/)?.[0];
    if (m.subject !== c.reviewSubject(ref)) why.push(`${L} subject „${m.subject}”`);
    if (m.replyTo !== entity.email && m.reply_to !== entity.email) why.push(`${L} reply-to`);
    for (const s of [ref, c.reviewLine, c.reviewAsk, c.reviewOptOut, `${c.reviewButton}: ${link}`, `${entity.name} · ${entity.address.streetAddress}`]) if (!m.text.includes(s)) why.push(`${L} text lacks „${s}”`);
    for (const s of ['Betalen bij', 'Plata la', 'art. VI.53']) if (m.text.includes(s) || m.html.includes(s)) why.push(`${L} carries „${s}” (the foot without the payment and VI.53 lines)`);
    if (m.text.indexOf(c.reviewOptOut) < m.text.indexOf(entity.address.streetAddress)) why.push(`${L}: the opt-out line is not under the foot`);
    if (!m.html.includes(`href="${link}"`)) why.push(`${L} html: no button to ${link}`);
    if (!/★★★★★/.test(m.html) || !/color:#E8B429/.test(m.html)) why.push(`${L} html: the five gold text stars`);
    if (!/background:#F2C12E;color:#1A1511/.test(m.html) || !/padding:14px 24px;border-radius:999px/.test(m.html)) why.push(`${L} html: the pill button`);
    if (!/font-family:Georgia/.test(m.html)) why.push(`${L} html: the line in the serif`);
    if (/\[[A-ZĂÂÎȘȚ][A-ZĂÂÎȘȚ0-9 -]+\]|\{(?:TEL|NUME|DATUM|DATA|PRIJS|REF)\}/.test(m.text + m.html)) why.push(`${L}: a placeholder`);
  }
  record('12d the review mail: subject, line, ask, button → /review?src=mail, opt-out under the foot; no payment or VI.53 line', why, VERBOSE ? { nl: nlMail?.text, ro: roMail?.text } : undefined);
}

// 3 — never for noReview: the tick on the JSON path and on the no-script form; the record keeps noReview: true; the
// shop's mail and the /admin card's screen show nothing of it; the order without the tick keeps no such field
{
  const why = [];
  mails.length = 0;
  const ticked = await body(await postJson(orderInput({ noReview: true })));
  const plain = await body(await postJson(orderInput()));
  const f1 = orderInput();
  const formTicked = await postForm(f1, { noReview: '1' });
  const formPlain = await postForm(orderInput());
  const refOf = (r) => decodeURIComponent((r.headers.get('location') ?? '').match(/ref=([^&#]+)/)?.[1] ?? '');
  // the no-script answer: a 303 back to the page with ?ref=<the stored number>#bedankt
  const refs = { ticked: ticked.ref, plain: plain.ref, formTicked: refOf(formTicked), formPlain: refOf(formPlain) };
  if (formTicked.status !== 303 || formPlain.status !== 303) why.push(`the no-script form → ${formTicked.status} / ${formPlain.status} (want 303)`);
  for (const [k, ref] of Object.entries(refs)) {
    if (!ref) {
      why.push(`${k}: no stored order`);
      continue;
    }
    const rec = recOf(ref);
    const want = k === 'ticked' || k === 'formTicked';
    if (want ? rec.noReview !== true : 'noReview' in rec) why.push(`${k}: record noReview = ${rec.noReview}`);
  }
  const shop = mails.filter((m) => m.to[0] === SHOP_TO);
  if (shop.length !== 4) why.push(`${shop.length} shop mails (want 4)`);
  for (const m of shop) if (/beoordeling|recenzie|noReview/i.test(m.text + m.html)) why.push(`the shop's mail ${m.subject} names the review`);
  // the screen draws the card's fields with textContent; noReview is read only to hide the review WhatsApp
  const adminTs = readFileSync(join(root, 'src/scripts/admin.ts'), 'utf8');
  const lines = adminTs.split(/\r?\n/).filter((l) => l.includes('noReview') && !/^\s*noReview\?: true;$/.test(l));
  if (!lines.length || lines.some((l) => !/\(o\.noReview \? '' :/.test(l))) why.push(`src/scripts/admin.ts reads noReview other than to hide the review WhatsApp: ${JSON.stringify(lines)}`);
  // the ticked order through the last step: no review mail, mailed false
  for (const ref of [refs.ticked, refs.formTicked].filter(Boolean)) {
    await toGata(ref);
    mails.length = 0;
    const d = await next(ref);
    if (d.order?.status !== 'ridicata' || d.mailed || mails.length || recOf(ref).sent?.review) why.push(`${ref} (ticked) at ridicată: mailed ${d.mailed}, ${mails.length} mails`);
  }
  record('12d the form keeps noReview on both paths; never a mail for it; the shop mail shows nothing of it', why, refs);
}

// 4 — never for an order received before REVIEW_FROM (Brussels date): one received the day before gets no mail at
// ridicată; one received at 00:30 on REVIEW_FROM gets it
{
  const why = [];
  clock = Date.parse(`${REVIEW_FROM}T00:30:00+01:00`) - 86400000;
  const old = await body(await postJson(orderInput()));
  clock = Date.parse(`${REVIEW_FROM}T00:30:00+01:00`);
  const first = await body(await postJson(orderInput()));
  clock = day0 + 3600000;
  for (const [label, ref, want] of [['the day before', old.ref, false], ['00:30 on REVIEW_FROM', first.ref, true]]) {
    if (reviewDue(recOf(ref)) !== want) why.push(`${label}: reviewDue ${!want}`);
    await toGata(ref);
    mails.length = 0;
    const d = await next(ref);
    if (d.mailed !== want || mails.filter(isReview).length !== (want ? 1 : 0)) why.push(`${label} (received ${recOf(ref).receivedAt}): mailed ${d.mailed}, ${mails.length} mails`);
  }
  record(`12d never for an order received before REVIEW_FROM (${REVIEW_FROM}, Brussels)`, why, { old: old.ref, first: first.ref });
}

// 5 — a failed send frees the claim: „Salvat.” without „Clientul a primit e-mailul.”; Înapoi + the step again sends it
{
  const why = [];
  const o = await body(await postJson(orderInput()));
  await toGata(o.ref);
  failCustomer = true;
  mails.length = 0;
  const err = console.error;
  const said = [];
  console.error = (...a) => said.push(a.join(' '));
  const d = await next(o.ref);
  console.error = err;
  failCustomer = false;
  if (d.order?.status !== 'ridicata' || d.mailed !== false) why.push(`Resend fails → status ${d.order?.status}, mailed ${d.mailed}`);
  if (recOf(o.ref).sent?.review) why.push('the claim stayed after the failed send');
  if (!said.some((x) => /step mail failed .* review/.test(x))) why.push('no log line for the failed mail');
  // no mail service at all → the same
  storeOn({ RESEND_API_KEY: '' });
  await back(o.ref);
  const none = await next(o.ref);
  storeOn();
  if (none.mailed !== false || recOf(o.ref).sent?.review) why.push('without a mail service the claim stayed');
  mails.length = 0;
  await back(o.ref);
  const again = await next(o.ref);
  if (again.mailed !== true || mails.filter(isReview).length !== 1) why.push(`Înapoi, then A fost ridicată with Resend up → mailed ${again.mailed}, ${mails.length} mails`);
  mails.length = 0;
  await back(o.ref);
  await next(o.ref);
  if (mails.length) why.push('a fourth tap sent a second review mail');
  record('12d a failed send frees the claim („Salvat.”), a later tap sends it once', why, { log: said[0]?.replace(/SJ-\S+/, 'SJ-…') });
}

// 6 — /review → 302 to entity.json reviewUrl with and without src; a bad src counts as none; the row in review_clicks
{
  const why = [];
  setEnv({ METRICS_URL: METRICS, METRICS_KEY: 'test-metrics-key' });
  const logs = [];
  const log = console.log;
  console.log = (...a) => logs.push(a.join(' '));
  const settle = () => new Promise((r) => setTimeout(r, 20));
  const get = (q, headers = {}, method = 'GET') => reviewApi.default.fetch(new Request(`https://slagerij-john.be/review${q}`, { method, headers }));
  const cases = [
    ['?src=mail', {}, 'mail', null, 'slagerij-john-preview'],
    ['', {}, 'none', null, 'slagerij-john-preview'],
    ['?src=MAIL', {}, 'none', null, 'slagerij-john-preview'],
    ['?src=a%20b', {}, 'none', null, 'slagerij-john-preview'],
    [`?src=${'a'.repeat(61)}`, {}, 'none', null, 'slagerij-john-preview'],
    [`?src=${'a'.repeat(60)}`, {}, 'a'.repeat(60), null, 'slagerij-john-preview'],
    ['?src=site-reviews', { referer: 'https://slagerij-john.be/ro', 'x-forwarded-host': 'slagerij-john.be' }, 'site-reviews', 'ro', 'slagerij-john'],
    ['?src=site-footer', { referer: 'https://slagerij-john.be/producten', 'x-forwarded-host': 'slagerij-john.be' }, 'site-footer', 'nl', 'slagerij-john'],
    ['?src=status&lang=ro', { referer: 'https://slagerij-john.be/bestelling?r=x', 'x-forwarded-host': 'slagerij-john.be' }, 'status', 'ro', 'slagerij-john'],
    ['?src=site-footer', { referer: 'https://example.com/ro' }, 'site-footer', null, 'slagerij-john-preview'],
  ];
  for (const [q, h, src, locale, site] of cases) {
    rows.length = 0;
    const r = await get(q, h);
    await settle();
    if (r.status !== 302 || r.headers.get('location') !== entity.reviewUrl) why.push(`${q || '(no src)'} → ${r.status} ${r.headers.get('location')}`);
    if (r.headers.get('cache-control') !== 'no-store' || r.headers.get('x-robots-tag') !== 'noindex') why.push(`${q}: headers ${r.headers.get('cache-control')} / ${r.headers.get('x-robots-tag')}`);
    const row = rows[0]?.row;
    if (rows.length !== 1 || rows[0].table !== 'review_clicks' || row.src !== src || row.locale !== locale || row.site_id !== site || !/^\d{4}-\d{2}-\d{2}$/.test(row.day) || Object.keys(row).sort().join() !== 'day,locale,site_id,src') why.push(`${q || '(no src)'}: row ${JSON.stringify(rows)}`);
  }
  rows.length = 0;
  const head = await get('?src=mail', {}, 'HEAD');
  await settle();
  if (head.status !== 302 || rows.length) why.push(`HEAD → ${head.status}, ${rows.length} rows (want 302, not counted)`);
  const p = await get('?src=mail', {}, 'POST');
  if (p.status !== 405) why.push(`POST → ${p.status}`);
  // the insert fails → the redirect stands, one log line
  metricsDown = true;
  logs.length = 0;
  const down = await get('?src=mail');
  await settle();
  metricsDown = false;
  if (down.status !== 302 || logs.filter((l) => /"event":"metrics","table":"review_clicks","error"/.test(l)).length !== 1) why.push(`metrics down → ${down.status}, logs ${JSON.stringify(logs)}`);
  console.log = log;
  if (JSON.stringify(readFileSync(join(root, 'api/review.js'), 'utf8')).includes(entity.reviewUrl.replace('https://', ''))) why.push('api/review.js types the review link (it comes from entity.json)');
  if (entity.reviewUrl !== 'https://g.page/r/CTjjDgVcugnqEAE/review') why.push(`entity.json reviewUrl = ${entity.reviewUrl}`);
  storeOn();
  record('12d /review → 302 to reviewUrl with and without src, a bad src → none; one review_clicks row, HEAD not counted, a failed insert never blocks', why);
}

// 7 — the status page: the invite only at the last step (`done`), for every order (also a ticked one)
{
  const why = [];
  const seen = [];
  for (const o of [orderInput(), orderInput({ method: 'delivery', lang: 'ro' }), orderInput({ noReview: true })]) {
    const r = await body(await postJson(o));
    const steps = [];
    for (let i = 0; i < 5; i++) {
      const s = await body(await statusApi.default.fetch(new Request(`https://slagerij-john.be/api/bestelling?${new URLSearchParams(signStatus(SECRET, r.ref))}`)));
      const status = recOf(r.ref).status;
      steps.push(`${status}:${s.done}`);
      if (s.done !== (status === 'ridicata' || status === 'livrata')) why.push(`${r.ref} at ${status}: done ${s.done}`);
      if (i < 4) await next(r.ref);
    }
    seen.push(steps.join(' '));
  }
  const html = readFileSync(join(root, 'dist/bestelling.html'), 'utf8');
  const card = html.match(/<section[^>]*data-thanks[^>]*>[\s\S]*?<\/section>/)?.[0] ?? '';
  if (!/\bhidden\b/.test(card.match(/<section[^>]*>/)?.[0] ?? '')) why.push('the built thank-you card is not hidden before the script reads done');
  if (!card.includes('href="/review?src=status"') || !card.includes(CUSTOMER.nl.reviewAsk) || !card.includes(CUSTOMER.nl.reviewButton)) why.push('the built thank-you card lacks the ask or the button');
  const script = readFileSync(join(root, 'src/scripts/order-status.ts'), 'utf8');
  if (!/if \(o\.done\)/.test(script) || !/classList\.replace\('btn--primary', 'btn--secondary'\)/.test(script)) why.push('order-status.ts: the card on done, „Bel” secondary');
  record('12d the status page shows the invite only at the last step, for every order', why, seen);
}

// 8 — every page: the home block (/review?src=site-reviews) and the footer (site-footer), NL and RO twins; the order
// form's box, unticked, under „Mijn gegevens onthouden”, a real field (no-script); the privacy paragraph and note
{
  const why = [];
  const page = (p) => readFileSync(join(root, 'dist', p), 'utf8');
  const html = (p) => (existsSync(join(root, 'dist', p)) ? page(p) : '');
  const home = { nl: html('index.html'), ro: html('ro.html') || html('ro/index.html') };
  const homeT = { nl: ['Al bij ons gekocht?', 'Schrijf een beoordeling op Google'], ro: ['Ai cumpărat deja de la noi?', 'Scrie o recenzie pe Google'] };
  for (const L of ['nl', 'ro']) {
    if (!home[L]) {
      why.push(`no built ${L} home`);
      continue;
    }
    if ((home[L].match(/href="\/review\?src=site-reviews"/g) ?? []).length !== 1) why.push(`${L} home: the reviews button`);
    for (const s of homeT[L]) if (!home[L].includes(s)) why.push(`${L} home lacks „${s}”`);
  }
  // the footer's button on every built page that has the footer
  const pages = [];
  const walk = (d) => {
    for (const f of readdirSync(join(root, 'dist', d), { withFileTypes: true })) {
      const p = d ? `${d}/${f.name}` : f.name;
      if (f.isDirectory() && !['_astro', 'mail', 'fonts', 'img'].includes(f.name)) walk(p);
      else if (f.name.endsWith('.html')) pages.push(p);
    }
  };
  walk('');
  let withFoot = 0;
  for (const p of pages) {
    const h = page(p);
    // the site's footer (Footer.astro: <footer class="foot on-ink">), not /admin's own foot
    if (!/<footer[^>]*class="foot[ "]/.test(h)) continue;
    withFoot++;
    const ro = /<html[^>]*lang="ro/.test(h);
    const label = ro ? 'Scrie o recenzie' : 'Schrijf een beoordeling';
    if (!new RegExp(`<a class="btn btn--primary btn--sm ffig__btn[^"]*" href="/review\\?src=site-footer"[^>]*>[\\s\\S]*?${label}</a>`).test(h)) why.push(`${p}: the footer button`);
  }
  if (withFoot < 20) why.push(`only ${withFoot} pages carry the footer`);
  for (const [p, label] of [['bestellen.html', 'Geen vraag om een beoordeling'], ['ro/comanda.html', 'Fără cerere de recenzie']]) {
    const h = html(p);
    const box = h.match(/<label class="check[^"]*"[^>]*>\s*<input type="checkbox" name="noReview" value="1"[^>]*>\s*<span[^>]*>([^<]*)<\/span>\s*<\/label>/);
    if (!box || box[1] !== label) why.push(`${p}: the opt-out box „${label}”`);
    else {
      if (/checked/.test(box[0])) why.push(`${p}: the box is ticked`);
      const remember = h.indexOf('data-remember-box');
      const privacy = h.indexOf('class="os__note"', remember);
      const at = h.indexOf(box[0]);
      if (!(remember < at && at < privacy)) why.push(`${p}: the box is not right under „Mijn gegevens onthouden”`);
    }
  }
  for (const [p, para, note] of [
    ['privacy.html', 'Na uw bestelling sturen wij u één e-mail met de vraag om een beoordeling op Google.', ': één e-mail na uw bestelling, met de vraag om een beoordeling.'],
    ['ro/confidentialitate.html', 'După comandă vă trimitem un singur e-mail prin care vă rugăm să lăsați o recenzie pe Google.', ': un singur e-mail după comandă, cu rugămintea de a lăsa o recenzie.'],
  ]) {
    const h = html(p).replace(/&#39;/g, "'").replace(/&quot;/g, '"');
    if (!h.includes(para)) why.push(`${p}: the paragraph`);
    if (!h.includes(note)) why.push(`${p}: the dated note`);
  }
  record('12d every page: the home block and the footer link to /review, the form\'s box, the privacy paragraph and note', why, { pagesWithFooter: withFoot });
}

// 9 — every new string word for word from lexicon §5.43 + §6 „Recenzii după comandă, 07.12” (the built pages and
// scripts, the mails, the WhatsApp texts); the WhatsApp Business quick reply is the owners' own (not on the site)
{
  const why = [];
  const lexPath = join(root, '..', 'docs', 'lexicon.md');
  if (!existsSync(lexPath)) why.push('docs/lexicon.md not found next to site/ (run in Dan\'s working folder)');
  else {
    const lex = readFileSync(lexPath, 'utf8').split(/\r?\n/);
    const i = lex.findIndex((l) => l.startsWith('**5.43 '));
    const nl = lex.slice(i + 1, lex.findIndex((l, j) => j > i && l.startsWith('## ')));
    const ro = lex.filter((l) => l.startsWith('- **Recenzii după comandă, 07.12'));
    const bold = (lines) => lines.flatMap((l) => [...l.matchAll(/\*\*(.+?)\*\*/g)].map((m) => m[1]));
    const strings = [...bold(nl), ...bold(ro)].filter((s) => !/:$/.test(s) && !/^(Recenzii după comandă|RO lint)/.test(s) && !/^(Bedankt voor uw bestelling en smakelijk|Mulțumim pentru comandă și poftă bună)!/.test(s));
    // the haystack: every built page and script, the two review mails, the WhatsApp texts with a name and the link
    const decode = (t) => t.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\\u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
    let hay = '';
    const walk = (d) => {
      for (const f of readdirSync(join(root, 'dist', d), { withFileTypes: true })) {
        const p = d ? `${d}/${f.name}` : f.name;
        if (f.isDirectory()) walk(p);
        else if (/\.(html|js)$/.test(f.name)) hay += decode(readFileSync(join(root, 'dist', p), 'utf8'));
      }
    };
    walk('');
    hay += [nlMail?.subject, nlMail?.text, roMail?.subject, roMail?.text, CUSTOMER.nl.waReview('Jan', reviewHref(entity.url, 'wa')), CUSTOMER.ro.waReview('Ion', reviewHref(entity.url, 'wa')), SHOP.saved, SHOP.savedMailed, SHOP.writeWa].join('\n');
    const missing = [];
    for (const s of strings) {
      const re = new RegExp(s.split(/\{[^}]+\}/).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+?'));
      if (!re.test(hay)) missing.push(s);
    }
    if (missing.length) why.push(`not on the site word for word: ${missing.map((m) => `„${m}”`).join(' · ')}`);
    if (strings.length < 25) why.push(`only ${strings.length} strings read from the lexicon`);
    record('12d every new string word for word from lexicon §5.43 + §6', why, { strings: strings.length });
  }
  if (why.length && !results.some((r) => r.id.startsWith('12d every new string'))) record('12d every new string word for word from lexicon §5.43 + §6', why);
}

globalThis.fetch = realFetch;
const pass = results.filter((r) => r.ok).length;
console.log(`\nreview tests ${pass}/${results.length} · REVIEW_FROM ${REVIEW_FROM}`);
if (out) writeFileSync(resolve(out), JSON.stringify({ _source: `scripts/review-test.mjs on ${new Date().toISOString()} — the functions in-process, the store a local double, Resend and the metrics insert stubbed; nothing left this machine [MEASURED-OURS] local`, pass, total: results.length, results }, null, 1));
process.exit(pass === results.length ? 0 : 1);
