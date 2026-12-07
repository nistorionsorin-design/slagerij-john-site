// Build gate — docs/qa.md §1. Runs astro check + astro build, then inspects dist/.
// FAIL = exit 1. WARN = the check cannot bite yet (stub data, nothing mounted)
// or needs a browser/deployed URL; it never hides a failure on real content.
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { brotliDecompressSync, gzipSync } from 'node:zlib';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// --release (before a push to main): placeholders FAIL. Default (dev, preview branch): they
// WARN — docs/build-plan.md §0 allows them in dev and on `preview`, never on `main`.
const RELEASE = process.argv.includes('--release');
const dist = join(root, 'dist');
const OWN_HOST = 'slagerij-john.be';
/** row 12: the private pages (docs/admin.md §3–§4) — built shells, noindex, outside the sitemap */
const PRIVATE = ['admin.html', 'admin/pas.html', 'bestelling.html'];
const GEO = { latitude: 51.041, longitude: 3.2185 };

const results = [];
const pass = (id, msg) => results.push({ s: 'PASS', id, msg });
const warn = (id, msg) => results.push({ s: 'WARN', id, msg });
const fail = (id, msg) => results.push({ s: 'FAIL', id, msg });
const verdict = (id, errors, okMsg) => (errors.length ? fail(id, errors.join('\n         ')) : pass(id, okMsg));

const walk = (dir) =>
  existsSync(dir)
    ? readdirSync(dir).flatMap((f) => {
        const p = join(dir, f);
        return statSync(p).isDirectory() ? walk(p) : [p];
      })
    : [];
const read = (p) => readFileSync(p, 'utf8');
const rel = (p) => relative(root, p).replaceAll('\\', '/');
const json = (name) => JSON.parse(read(join(root, 'src/data', name)));
const attr = (tag, name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`, 'i'))?.[1];
const decode = (s) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const visibleText = (html) => html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ');

// The code points a WOFF2 file draws (check 5b), with no dependency: WOFF2 (W3C) is a 48-byte header, a table
// directory, then one brotli stream holding the tables in directory order without padding. cmap is never transformed;
// glyf/loca carry a transformLength at transform version 0, every other table at a non-zero version. cmap subtables
// 4 and 12 are read. Matches fontTools' getBestCmap() on the six shipped files (row 20, 21.10).
function woff2Cmap(buf) {
  if (buf.toString('latin1', 0, 4) !== 'wOF2') throw new Error('not WOFF2');
  let p = 48;
  const base128 = () => {
    let v = 0;
    for (let i = 0; i < 5; i++) {
      const b = buf[p++];
      v = v * 128 + (b & 0x7f);
      if (!(b & 0x80)) return v;
    }
    throw new Error('bad UIntBase128');
  };
  const tables = [];
  for (let i = 0, n = buf.readUInt16BE(12); i < n; i++) {
    const flags = buf[p++];
    const tag = (flags & 0x3f) === 63 ? buf.toString('latin1', p, (p += 4)) : { 0: 'cmap', 10: 'glyf', 11: 'loca' }[flags & 0x3f] ?? '';
    const orig = base128();
    tables.push({ tag, len: (tag === 'glyf' || tag === 'loca' ? flags >> 6 === 0 : flags >> 6 !== 0) ? base128() : orig });
  }
  const data = brotliDecompressSync(buf.subarray(p, p + buf.readUInt32BE(20)));
  let off = 0;
  for (const t of tables) {
    if (t.tag === 'cmap') break;
    off += t.len;
  }
  const cps = new Set();
  for (let i = 0, n = data.readUInt16BE(off + 2); i < n; i++) {
    const s = off + data.readUInt32BE(off + 8 + i * 8);
    const format = data.readUInt16BE(s);
    if (format === 4) {
      const segs = data.readUInt16BE(s + 6) / 2;
      const end = s + 14, start = end + segs * 2 + 2, delta = start + segs * 2, range = delta + segs * 2;
      for (let k = 0; k < segs; k++) {
        const a = data.readUInt16BE(start + k * 2), b = data.readUInt16BE(end + k * 2), d = data.readUInt16BE(delta + k * 2), r = data.readUInt16BE(range + k * 2);
        for (let c = a; c <= b && c !== 0xffff; c++) {
          const g = r ? data.readUInt16BE(range + k * 2 + r + (c - a) * 2) : c;
          if (r ? g && (g + d) & 0xffff : (g + d) & 0xffff) cps.add(c);
        }
      }
    } else if (format === 12) {
      for (let k = 0, n = data.readUInt32BE(s + 12); k < n; k++) {
        const g = s + 16 + k * 12, a = data.readUInt32BE(g), b = data.readUInt32BE(g + 4), id = data.readUInt32BE(g + 8);
        for (let c = a; c <= b; c++) if (id + c - a) cps.add(c);
      }
    }
  }
  return cps;
}

// A JPEG's frame header, with no dependency: the markers from SOI on, each with its length, up to the first SOF
// (0xFFC0 = baseline, 0xFFC2 = progressive; C4, C8 and CC share the range and are not frames).
function jpegFrame(buf) {
  if (buf.readUInt16BE(0) !== 0xffd8) return null;
  for (let p = 2; p + 9 <= buf.length; p += 2 + buf.readUInt16BE(p + 2)) {
    if (buf[p] !== 0xff) return null;
    const m = buf[p + 1];
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { baseline: m === 0xc0, height: buf.readUInt16BE(p + 5), width: buf.readUInt16BE(p + 7) };
  }
  return null;
}

// 1 — astro check + astro build
function run(id, args) {
  const r = spawnSync('npx', ['astro', ...args], { cwd: root, shell: true, encoding: 'utf8' });
  if (r.status === 0) return pass(id, `astro ${args.join(' ')}`), true;
  fail(id, `astro ${args.join(' ')} exited ${r.status}\n${(r.stdout + r.stderr).trim().split('\n').slice(-15).join('\n')}`);
  return false;
}
const built = run('check', ['check']) && run('build', ['build']);

if (built) {
  const pages = walk(dist)
    .filter((f) => f.endsWith('.html'))
    .map((f) => {
      const html = read(f);
      const file = rel(f).replace(/^dist\//, '');
      const url = 'https://' + OWN_HOST + '/' + file.replace(/(^|\/)index\.html$/, '$1').replace(/\.html$/, '');
      return { file, url: url.endsWith('/') && file !== 'index.html' ? url.slice(0, -1) : url, html, is404: file === '404.html' || file === 'ro/404.html', isPrivate: PRIVATE.includes(file) };
    });
  // row 12: the private pages (the shop's /admin and /admin/pas, the customer's /bestelling) stand outside the site as the
  // 404s do — no canonical or hreflang pair, no JSON-LD, never in the sitemap; check 10 holds them to noindex instead
  const content = pages.filter((p) => !p.is404 && !p.isPrivate);
  const byUrl = new Map(content.map((p) => [p.url, p]));

  // 2 — one h1, title ≤ 60, meta description ≤ 155
  {
    const e = [];
    for (const p of pages) {
      const h1 = (p.html.match(/<h1[\s>]/gi) || []).length;
      if (h1 !== 1) e.push(`${p.file}: ${h1} <h1>`);
      const title = decode(p.html.match(/<title>([^<]*)<\/title>/i)?.[1] ?? '').trim();
      if (!title) e.push(`${p.file}: no <title>`);
      else if (title.length > 60) e.push(`${p.file}: title ${title.length} chars`);
      const mt = p.html.match(/<meta\s+name="description"[^>]*>/i)?.[0];
      const desc = decode((mt && attr(mt, 'content')) || '').trim();
      if (!desc) e.push(`${p.file}: no meta description`);
      else if (desc.length > 155) e.push(`${p.file}: description ${desc.length} chars`);
    }
    verdict('head', e, `${pages.length} pages: one h1, title ≤ 60, description ≤ 155`);
    const stubs = content.filter((p) => {
      const title = p.html.match(/<title>([^<]*)<\/title>/i)?.[1];
      const mt = p.html.match(/<meta\s+name="description"[^>]*>/i)?.[0];
      return mt && attr(mt, 'content') === title;
    });
    if (stubs.length) warn('head-copy', `title = description on ${stubs.map((p) => p.file).join(', ')} — stub strings, lexicon §5–6 not applied yet`);
  }

  // 3 — hreflang nl-BE / ro-BE / x-default, reciprocal; canonical self-referencing
  {
    const e = [];
    const alts = (html) =>
      Object.fromEntries((html.match(/<link\s+rel="alternate"[^>]*>/gi) || []).map((t) => [attr(t, 'hreflang'), attr(t, 'href')]));
    for (const p of content) {
      const canon = attr(p.html.match(/<link\s+rel="canonical"[^>]*>/i)?.[0] ?? '', 'href');
      if (canon !== p.url) e.push(`${p.file}: canonical ${canon} ≠ ${p.url}`);
      const a = alts(p.html);
      for (const k of ['nl-BE', 'ro-BE', 'x-default']) if (!a[k]) e.push(`${p.file}: hreflang ${k} missing`);
      if (Object.keys(a).some((k) => !['nl-BE', 'ro-BE', 'x-default'].includes(k))) e.push(`${p.file}: unexpected hreflang ${Object.keys(a)}`);
      const lang = p.html.match(/<html[^>]*\slang="([^"]+)"/i)?.[1];
      if (!a[lang] || a[lang] !== p.url) e.push(`${p.file}: <html lang="${lang}"> but hreflang ${lang} → ${a[lang]}`);
      if (a['x-default'] !== a['nl-BE']) e.push(`${p.file}: x-default ≠ nl-BE`);
      for (const k of ['nl-BE', 'ro-BE']) {
        const other = byUrl.get(a[k]);
        if (!other) e.push(`${p.file}: hreflang ${k} → ${a[k]} is not a built page`);
        else if (alts(other.html)[lang] !== p.url) e.push(`${p.file}: ${a[k]} does not link back`);
      }
    }
    verdict('hreflang', e, `${content.length} pages: canonical + reciprocal nl-BE / ro-BE / x-default`);
  }

  // 4 — JSON-LD
  {
    const e = [];
    const nodes = [];
    for (const p of content) {
      const blocks = [...p.html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi)];
      if (!blocks.length) e.push(`${p.file}: no JSON-LD`);
      for (const b of blocks) {
        try {
          const j = JSON.parse(b[1]);
          for (const n of [j].flat().flatMap((x) => x['@graph'] ?? x)) nodes.push({ p, n });
        } catch (err) {
          e.push(`${p.file}: JSON-LD does not parse (${err.message})`);
        }
      }
    }
    const types = (n) => [n['@type']].flat();
    const flat = JSON.stringify(nodes.map((x) => x.n));
    if (/"aggregateRating"|"@type":"Review"/.test(flat)) e.push('aggregateRating / Review present (self-serving, S-03)');
    const entity = json('entity.json');
    const hours = json('hours.json');
    const products = json('products.json');
    const shops = nodes.filter((x) => types(x.n).includes('ButcherShop'));
    if (!entity.name) {
      warn('jsonld-shop', 'entity.json is empty → no ButcherShop emitted; geo / hours / areaServed checks not exercised');
    } else {
      for (const p of content) if (!shops.some((s) => s.p === p)) e.push(`${p.file}: no ButcherShop`);
      for (const { p, n } of shops) {
        if (n.geo?.latitude !== GEO.latitude || n.geo?.longitude !== GEO.longitude)
          e.push(`${p.file}: geo ${n.geo?.latitude}, ${n.geo?.longitude} ≠ ${GEO.latitude}, ${GEO.longitude}`);
        if ('servesCuisine' in n) e.push(`${p.file}: servesCuisine on ButcherShop`);
        if (!n.areaServed?.length) e.push(`${p.file}: areaServed empty`);
        if (!n.knowsLanguage?.length) e.push(`${p.file}: knowsLanguage empty`);
        const want = hours.regular.reduce((t, d) => t + d.slots.length, 0);
        if (!want || (n.openingHoursSpecification?.length ?? 0) !== want)
          e.push(`${p.file}: openingHoursSpecification has ${n.openingHoursSpecification?.length ?? 0} entries, hours.json has ${want} slots`);
      }
    }
    if (!products.items.length) {
      warn('jsonld-product', 'products.json is empty → Product / UnitPriceSpecification KGM check not exercised');
    } else {
      const prods = nodes.filter((x) => types(x.n).includes('Product'));
      if (!prods.length) e.push('products.json has items but no Product node is emitted');
      // row 15 (lexicon §5.30): a per-kg row „prijs in de winkel” (priceInStore, price null) has no Offer, so only a
      // priced per-kg row asks for the KGM unit price; and no Product of an in-store row may carry an offer
      const perKg = products.items.filter((i) => i.unit === 'kg' && i.price !== null).length;
      const kgm = prods.filter((x) => JSON.stringify(x.n).includes('"unitCode":"KGM"')).length;
      if (perKg && !kgm) e.push('priced per-kg products exist but no UnitPriceSpecification with unitCode KGM');
      const inStore = new Set(products.items.filter((i) => i.priceInStore).map((i) => i.id));
      for (const x of prods) {
        const id = String(x.n['@id'] ?? '').split('#')[1];
        if (inStore.has(id) && x.n.offers) e.push(`${x.p.file}: Product #${id} is „prijs in de winkel” but carries an offer`);
      }
    }
    const sub = content.filter((p) => !/^(index|ro)\.html$/.test(p.file));
    for (const p of sub)
      if (!nodes.some((x) => x.p === p && types(x.n).includes('BreadcrumbList'))) e.push(`${p.file}: no BreadcrumbList`);
    verdict('jsonld', e, 'JSON-LD parses on every page; no aggregateRating / Review / servesCuisine');
  }

  // 5 — zero third-party requests
  {
    const e = [];
    const offsite = (u) => /^(https?:)?\/\//i.test(u) && !new RegExp(`^(https?:)?//(www\\.)?${OWN_HOST.replace('.', '\\.')}(/|$)`, 'i').test(u);
    for (const p of pages) {
      for (const tag of p.html.match(/<(script|img|source|iframe|video|audio|embed|object|link)\b[^>]*>/gi) || []) {
        if (/^<link/i.test(tag) && /rel="(canonical|alternate)"/i.test(tag)) continue;
        const urls = [attr(tag, 'src'), attr(tag, 'href'), attr(tag, 'poster'), attr(tag, 'data'), ...(attr(tag, 'srcset') ?? '').split(',').map((s) => s.trim().split(/\s+/)[0])];
        for (const u of urls.filter(Boolean)) if (offsite(u)) e.push(`${p.file}: ${u}`);
      }
      for (const m of p.html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>|style="([^"]*)"/gi))
        for (const u of (m[1] ?? m[2]).matchAll(/url\(\s*['"]?([^'")]+)/gi)) if (offsite(u[1])) e.push(`${p.file}: css ${u[1]}`);
    }
    for (const f of walk(dist).filter((f) => /\.(css|js|mjs)$/.test(f))) {
      const src = read(f);
      const hits = f.endsWith('.css')
        ? [...src.matchAll(/url\(\s*['"]?([^'")]+)/gi), ...src.matchAll(/@import\s+['"]([^'"]+)/gi)].map((m) => m[1]).filter(offsite)
        : src.match(/https?:\/\/[a-z0-9.-]*(google|gstatic|supabase|doubleclick|facebook|hotjar|clarity)[a-z0-9.-]*/gi) || [];
      for (const u of hits) e.push(`${rel(f)}: ${u}`);
      if (f.endsWith('.css') && /url\(\s*['"]?data:font/i.test(src)) e.push(`${rel(f)}: inlined font`);
    }
    for (const p of pages) if (/<style[^>]*>[\s\S]*?url\(\s*['"]?data:font/i.test(p.html)) e.push(`${p.file}: inlined font in <style>`);
    const fonts = walk(dist).filter((f) => /\.woff2?$/.test(f));
    if (fonts.some((f) => !rel(f).startsWith('dist/_astro/'))) e.push('font file outside /_astro/');
    if (!fonts.length) e.push('no self-hosted font files in dist/_astro/');
    verdict('third-party', e, `0 off-site requests in ${pages.length} pages + assets; ${fonts.length} font files, all in /_astro/`);
  }

  // 5b — font coverage (row 20, D-49): the Latin files are cut to the characters the site uses (fonts.css header,
  // scripts/glyphs.mjs). Every character of a built page's text, and of the CSS `content:` strings, must be in the cmap
  // of a font file whose @font-face unicode-range takes it — else Georgia / Arial draws it inside a brand-font word.
  // FALLBACK: the symbols the fallback font has always drawn (outside @fontsource's published range, 21.10).
  {
    const e = [];
    const FALLBACK = new Set(['→', '★']);
    const css = [
      ...walk(dist).filter((f) => f.endsWith('.css')).map(read),
      ...pages.flatMap((p) => [...p.html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1])),
    ].join('\n');
    const faces = new Map();
    for (const [face] of css.matchAll(/@font-face\s*\{[^}]*\}/gi)) {
      const url = face.match(/url\(\s*['"]?([^'")]+\.woff2)/i)?.[1];
      if (!url || faces.has(url)) continue;
      const file = join(dist, url.replace(/^\//, ''));
      if (!existsSync(file)) {
        e.push(`@font-face ${url}: no such file in dist/`);
        continue;
      }
      // U+20-7E, U+2026, or a minifier's wildcard U+201?
      const ranges = (face.match(/unicode-range:\s*([^;}]+)/i)?.[1] ?? 'U+0-10FFFF').split(',').map((r) => {
        const [a, b = a] = r.trim().replace(/^u\+/i, '').split('-');
        return [parseInt(a.replace(/\?/g, '0'), 16), parseInt(b.replace(/\?/g, 'f'), 16)];
      });
      faces.set(url, { ranges, cmap: woff2Cmap(readFileSync(file)) });
    }
    const drawn = (cp) => [...faces.values()].some((f) => f.cmap.has(cp) && f.ranges.some(([a, b]) => cp >= a && cp <= b));
    const missing = new Map();
    const scan = (label, text) => {
      for (const ch of text) {
        const cp = ch.codePointAt(0);
        if (cp > 0x20 && !FALLBACK.has(ch) && !drawn(cp)) missing.set(ch, new Set([...(missing.get(ch) ?? []), label]));
      }
    };
    const chars = (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&nbsp;/g, ' ');
    for (const p of pages) scan(p.file, chars(decode(visibleText(p.html))));
    for (const m of css.matchAll(/content:\s*(["'])(.*?)\1/g)) scan('CSS content', m[2].replace(/\\([0-9a-f]{1,6})\s?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))));
    if (!faces.size) e.push('no @font-face with a woff2 file in the built CSS');
    for (const [ch, where] of missing) {
      const list = [...where];
      e.push(`U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')} «${ch}» in no font file's cmap + unicode-range: ${list.slice(0, 4).join(', ')}${list.length > 4 ? ` +${list.length - 4}` : ''} — run scripts/glyphs.mjs, re-cut the Latin files (fonts.css header)`);
    }
    verdict('font-cmap', e, `every character of ${pages.length} pages + CSS content drawn by one of ${faces.size} font files (cmap ∩ unicode-range); ${[...FALLBACK].join(' ')} by the fallback, as always`);
  }

  // 6 — images
  {
    const e = [];
    let n = 0;
    const photos = json('photos.json');
    for (const p of pages) {
      // row 19 (the /traiteur gallery, design/css/gallery.css): a JPEG may be the <img> fallback only inside a
      // <picture> that offers AVIF and WebP first — every current browser takes a <source>, never the fallback
      const fallbackOk = new Set(
        (p.html.match(/<picture\b[\s\S]*?<\/picture>/gi) || [])
          .filter((pic) => /<source\b[^>]*type="image\/avif"/i.test(pic) && /<source\b[^>]*type="image\/webp"/i.test(pic))
          .flatMap((pic) => pic.match(/<img\b[^>]*>/gi) || []),
      );
      for (const tag of p.html.match(/<img\b[^>]*>/gi) || []) {
        n++;
        const src = attr(tag, 'src') ?? '';
        if (!attr(tag, 'width') || !attr(tag, 'height')) e.push(`${p.file}: ${src} without width/height`);
        // a bare `alt` (Astro's rendering of alt="") is a valid empty alt
        if (attr(tag, 'alt') === undefined && !/\salt(?=[\s/>])/i.test(tag)) e.push(`${p.file}: ${src} without alt`);
        const hero = attr(tag, 'fetchpriority') === 'high';
        // D-37: a piece of the first screen that is not the page's one high-priority image (the /producten head's
        // slot product 1) is eager and says so with data-first-paint (D-12)
        const firstPaint = /\sdata-first-paint(?=[\s=/>])/i.test(tag) && attr(tag, 'loading') === 'eager';
        if (!hero && !firstPaint && attr(tag, 'loading') !== 'lazy') e.push(`${p.file}: ${src} not lazy`);
        if (!/\.(avif|webp|svg)(\?|$)/i.test(src) && !(fallbackOk.has(tag) && /\.jpe?g(\?|$)/i.test(src))) e.push(`${p.file}: ${src} is not AVIF/WebP`);
      }
      // one high-priority image per page: the hero's frame 1 <img>. Row 16 prep (21.10): HeroPreload.astro also preloads
      // that frame from <head> (fetchpriority high, one link per <source media> range, so a viewport fetches one file) —
      // each such link must name a srcset + sizes of the frame's own <picture>, else the browser downloads a second file
      const highImgs = p.html.match(/<img\b[^>]*fetchpriority="high"[^>]*>/gi) || [];
      const preloads = p.html.match(/<link\b[^>]*rel="preload"[^>]*as="image"[^>]*>/gi) || [];
      if (highImgs.length > 1) e.push(`${p.file}: more than one fetchpriority=high <img>`);
      if ((p.html.match(/fetchpriority="high"/gi) || []).length > highImgs.length + preloads.length) e.push(`${p.file}: fetchpriority=high outside the hero frame and its preload`);
      if (preloads.length) {
        const at = p.html.search(/<img\b[^>]*fetchpriority="high"/i);
        const pic = at < 0 ? '' : p.html.slice(p.html.lastIndexOf('<picture', at), p.html.indexOf('</picture>', at));
        const cands = pic.match(/<(?:source|img)\b[^>]*>/gi) || [];
        for (const l of preloads) {
          const c = cands.find((t) => attr(t, 'srcset') === attr(l, 'imagesrcset'));
          if (!c || attr(c, 'sizes') !== attr(l, 'imagesizes')) e.push(`${p.file}: image preload (${attr(l, 'media') ?? 'all'}) is not a source of the hero's frame 1`);
        }
      }
    }
    for (const ph of [...photos.hero, ...photos.loop, ...photos.gallery, ...(photos.traiteur ?? []), ...(photos.contact ?? [])])
      if (!ph.alt?.nl?.trim() || !ph.alt?.ro?.trim()) e.push(`photos.json: ${ph.src} lacks alt NL/RO`);
    for (const file of ['gallery-traiteur.json', 'gallery-bbq.json', 'gallery-hapjes.json'])
      for (const g of json(file).items)
        if (!g.alt?.nl?.trim() || !g.alt?.ro?.trim()) e.push(`${file}: ${g.src} lacks alt NL/RO`);
    verdict('images', e, `${n} <img>: width/height, alt, lazy, AVIF/WebP`);
    if (!n) warn('images-empty', 'no images built yet → hero ≤ 90 kB mobile is not exercised');
    else warn('hero-weight', 'hero frame ≤ 90 kB mobile: check the served variant in the browser, not automated here');
  }

  // 6b — link previews (row 22o): every page, the 404s too, has exactly one og:image, absolute on this host, its file in
  // dist/ a baseline JPEG of 1200 × 630, ≤ 300 kB (WhatsApp drops heavier previews, [PRACTITIONER]); the size, type and
  // alt tags and twitter:image agree with it; an NL page and its RO twin share the file, each with its own alt, or (row 22t)
  // show the brand card of their own language.
  {
    const e = [];
    const MAX = 300_000;
    const CARD = { nl: `https://${OWN_HOST}/og/slagerij-john.jpg`, ro: `https://${OWN_HOST}/og/macelaria-john.jpg` };
    const meta = (html, key) => (html.match(new RegExp(`<meta\\s+(?:property|name)="${key}"[^>]*>`, 'gi')) || []).map((t) => decode(attr(t, 'content') ?? ''));
    const sizes = new Map();
    for (const p of pages) {
      const urls = meta(p.html, 'og:image');
      if (urls.length !== 1) {
        e.push(`${p.file}: ${urls.length} og:image`);
        continue;
      }
      const [url] = urls;
      for (const [key, want] of [['og:image:width', '1200'], ['og:image:height', '630'], ['og:image:type', 'image/jpeg'], ['twitter:card', 'summary_large_image'], ['twitter:image', url]])
        if (meta(p.html, key).join() !== want) e.push(`${p.file}: ${key} = ${meta(p.html, key).join() || 'missing'}, want ${want}`);
      const alts = meta(p.html, 'og:image:alt');
      if (alts.length !== 1 || !alts[0].trim()) e.push(`${p.file}: og:image:alt missing or empty`);
      if (!url.startsWith(`https://${OWN_HOST}/`)) e.push(`${p.file}: og:image ${url} is not absolute on ${OWN_HOST}`);
      else if (!sizes.has(url)) {
        const file = join(dist, new URL(url).pathname);
        if (!existsSync(file)) {
          e.push(`${p.file}: ${url} is not in dist/`);
          continue;
        }
        const buf = readFileSync(file);
        const frame = jpegFrame(buf);
        sizes.set(url, buf.length);
        if (!frame) e.push(`${rel(file)}: not a JPEG`);
        else if (!frame.baseline) e.push(`${rel(file)}: progressive, not baseline`);
        else if (frame.width !== 1200 || frame.height !== 630) e.push(`${rel(file)}: ${frame.width} × ${frame.height}, not 1200 × 630`);
        if (buf.length > MAX) e.push(`${rel(file)}: ${buf.length} B > ${MAX} B`);
      }
    }
    for (const p of content) {
      const twin = byUrl.get(attr(p.html.match(/<link\s+rel="alternate"\s+hreflang="ro-BE"[^>]*>/i)?.[0] ?? '', 'href'));
      if (!twin || twin === p) continue;
      const [nl, ro] = [meta(p.html, 'og:image').join(), meta(twin.html, 'og:image').join()];
      if (nl === CARD.nl ? ro !== CARD.ro : nl !== ro) e.push(`${p.file} and ${twin.file}: not the same og:image`);
      if (meta(p.html, 'og:image:alt').join() === meta(twin.html, 'og:image:alt').join()) e.push(`${p.file} and ${twin.file}: the same og:image:alt in both languages`);
    }
    verdict('og-image', e, `${pages.length} pages: one og:image each, ${sizes.size} files, baseline 1200 × 630, largest ${Math.max(0, ...sizes.values())} B ≤ ${MAX} B; NL and RO twins share the file or their language's card, each with its own alt`);
  }

  // 7 — placeholders (C-04). Any [UPPER-CASE] token ([PRIJS], [KOOKLIJN], RO [GĂTIRE], [ALT RO], …),
  // the {TEL}-style braces of the lexicon, or lorem. WARN in dev/preview, FAIL with --release.
  {
    const found = new Map();
    const re = /\[[A-ZĂÂÎȘȚ][A-ZĂÂÎȘȚ0-9 -]+\]|\{(?:TEL|NUME|DATUM|DATA|PRIJS)\}|[Ll]orem/g;
    const scan = (label, text) => {
      for (const m of text.matchAll(re)) found.set(label, new Set([...(found.get(label) ?? []), m[0]]));
    };
    for (const p of pages) scan(p.file, p.html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/gi, ' '));
    for (const f of walk(join(root, 'src/content')).filter((f) => /\.(md|mdx)$/.test(f))) scan(rel(f), read(f));
    // provenance is never shown: `_source`, and (row 11a) the answer bank's per-entry `facts` lists („FACTS.md: Too
    // Good To Go [OBSERVED]”) — the index the box fetches carries neither; (row 11c) the offers' `source` („FACTS.md
    // Volumekorting [OWNER] …”) — the function's offers lookup returns a row's id and sentence only. Row 11d: a `facts`
    // list of several strings, each with its own tag, is skipped whole (not only up to its first „]”)
    for (const f of walk(join(root, 'src/data')).filter((f) => f.endsWith('.json'))) scan(rel(f), read(f).replace(/"_source":\s*"(?:[^"\\]|\\.)*"/g, '').replace(/"facts":\s*\[(?:\s*"(?:[^"\\]|\\.)*"\s*,?)*\s*\]/g, '').replace(/"source":\s*"(?:[^"\\]|\\.)*"/g, ''));
    // the order mails (stage 5) are written by the functions, not the pages: their strings count too
    for (const f of walk(join(root, 'api')).filter((f) => f.endsWith('.js'))) scan(rel(f), read(f).replace(/^\s*\/\/.*$/gm, ''));
    const list = [...found].map(([k, v]) => `${k}: ${[...v].join(' ')}`);
    if (!list.length) pass('placeholders', 'no placeholder string in dist/, src/content/, src/data/');
    else if (RELEASE) fail('placeholders', list.join('\n         '));
    else warn('placeholders', `in ${list.length} files — allowed in dev/preview, FAIL under --release:\n         ${list.join('\n         ')}`);
  }

  // 8 — RO lint (mechanical subset of the Romanian bible §16)
  {
    const e = [];
    // `dashText`: the rule is „no em/en dash in RO body” (CLAUDE.md) — a page's <title> is head, not body, and keeps the
    // separator lexicon §6 gives it („Comandă online – ridicare sau livrare | Măcelăria John”); every other test reads it
    const lint = (label, text, dashText = text) => {
      if (/[şţŞŢ]/.test(text)) e.push(`${label}: cedilla ş/ţ — use comma-below ș/ț`);
      if (/"/.test(text)) e.push(`${label}: straight double quote — use „…”`);
      if (/[“]/.test(text)) e.push(`${label}: “ — Romanian opens with „`);
      if (/[–—]/.test(dashText)) e.push(`${label}: en/em dash in body`);
      // a numeral followed by a proper noun (postal code + place: „8750 Zwevezele”) is not a counted noun, nor is a
      // calendar date („pe 24 și 31 decembrie”, stage 7: the day of a month takes no „de”; „și” is too short to match,
      // stage 9 adds the other pair of days „pe 24 sau 31 decembrie”; row 10b: nor a year after its month, „din
      // februarie 2025 avem”, /ro/despre-noi)
      // row 10c: nor the last group of a phone number („la 0466 18 64 57 sau la info@…”, /ro/termeni) — the number is
      // taken out before the test
      const m = text.replace(/\b0\d{3}(?:\s\d{2}){3}\b/g, 'TEL').match(/(?<![\d.,:/])(?<!(?:ianuarie|februarie|martie|aprilie|mai|iunie|iulie|august|septembrie|octombrie|noiembrie|decembrie)\s)\b(?:[2-9]\d|\d{3,})\s+(?!de\b|%|€|kg\b|g\b|km\b|m\b|cm\b|ml\b|l\b|min\b|h\b|\p{Lu}|sau\s+\d{1,2}\s+(?:ianuarie|februarie|martie|aprilie|mai|iunie|iulie|august|septembrie|octombrie|noiembrie|decembrie)\b|(?:ianuarie|februarie|martie|aprilie|mai|iunie|iulie|august|septembrie|octombrie|noiembrie|decembrie)\b)\p{L}{3,}/u);
      if (m) e.push(`${label}: numeral ≥ 20 without „de”: «${m[0]}»`);
    };
    const md = walk(join(root, 'src/content/ro')).filter((f) => /\.(md|mdx)$/.test(f));
    for (const f of md) lint(rel(f), read(f).replace(/^---[\s\S]*?---/, '').replace(/```[\s\S]*?```/g, '').replace(/\]\([^)]*\)/g, ']'));
    // row 12: the shop's Romanian screens (/admin, /admin/pas) are linted too
    const roPages = [...content, ...pages.filter((p) => p.isPrivate)].filter((p) => /<html[^>]*lang="ro/i.test(p.html));
    for (const p of roPages) lint(p.file, decode(visibleText(p.html)), decode(visibleText(p.html.replace(/<title>[\s\S]*?<\/title>/i, ' '))));
    verdict('ro-lint', e, `${md.length} RO content files + ${roPages.length} built RO pages: diacritics, quotes, dashes, „de”`);
    warn('ro-lint-manual', 'calque / kitsch lists (LR-C, LR-K) live in the Romanian bible outside this repo — reviewed by hand');
  }

  // 9 — NL u-form
  {
    const e = [];
    const re = /\b(je|jij|jou|jouw)\b/i;
    const md = walk(join(root, 'src/content/nl')).filter((f) => /\.(md|mdx)$/.test(f));
    for (const f of md) {
      const m = read(f).replace(/^---[\s\S]*?---/, '').match(re);
      if (m) e.push(`${rel(f)}: «${m[0]}»`);
    }
    const nlPages = pages.filter((p) => /<html[^>]*lang="nl/i.test(p.html));
    for (const p of nlPages) {
      // row 10b: a <blockquote> is someone's own words, not the site addressing the reader (John's quote, /over-ons)
      const m = decode(visibleText(p.html.replace(/<[^>]+\slang="ro"[^>]*>[\s\S]*?<\/[a-z]+>|<blockquote[\s\S]*?<\/blockquote>/gi, ' '))).match(re);
      if (m) e.push(`${p.file}: «${m[0]}»`);
    }
    verdict('nl-u-form', e, `${md.length} NL content files + ${nlPages.length} built NL pages: no je/jij/jouw`);
  }

  // 9b — P-24 place lists (row 22z; SEO bible P-24 + L-03 + C-14, lexicon §5.42): no visible text block names more than
  // three places. Places = towns.json (59, Brugge · Beernem · Kortrijk · Gent among them) + those four by name, whole
  // words only („Bruggestraat” is no Brugge). A block = p · li · dd · dt · h1–h6 · td · figcaption, and span · a as Cowork's
  // ops/seo-run/p24-scan.py reads them on the live site (the same rule, so the gate and the weekly scan agree); a block
  // with another block inside is read through its inner blocks. Structured data (areaServed), <head>, scripts are not text.
  {
    const e = [];
    const places = [...new Set([...json('towns.json').towns.map((t) => t.place), 'Brugge', 'Beernem', 'Kortrijk', 'Gent'])];
    const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); // „-” stays bare: Sint-Joris, Maria-Aalter (u-flag)
    const word = places.map((x) => [x, new RegExp(`(?<![\\p{L}\\p{N}])${esc(x)}(?![\\p{L}\\p{N}])`, 'u')]);
    const BLOCK = /<(p|li|dd|dt|h[1-6]|figcaption|td|span|a)\b[^>]*>((?:(?!<(?:p|li|dd|dt|h[1-6]|div|section|ul|ol)\b)[\s\S])*?)<\/\1>/gi;
    const unent = (s) => decode(s.replace(/&nbsp;/g, ' ').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))));
    let blocks = 0;
    for (const p of pages) {
      const body = p.html.replace(/<(script|style|head|template)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
      const seen = new Set();
      for (const m of body.matchAll(BLOCK)) {
        const t = unent(m[2].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
        if (!t || seen.has(t)) continue;
        seen.add(t);
        blocks++;
        const named = word.filter(([, re]) => re.test(t)).map(([x]) => x);
        if (named.length > 3) e.push(`${p.file}: ${named.length} places (${named.join(', ')}) in «${t.slice(0, 140)}»`);
      }
    }
    verdict('p24-place-lists', e, `${pages.length} pages, ${blocks} text blocks: none names more than three of ${places.length} places (lexicon §5.42)`);
  }

  // 10 — 404, sitemap, robots
  {
    const e = [];
    // row 13: the NL 404 (Vercel's own) and the RO one (served by api/gone.js) — one h1 (check 2), noindex, html lang
    for (const [file, lang] of [['404.html', 'nl-BE'], ['ro/404.html', 'ro-BE']]) {
      const p = pages.find((x) => x.file === file);
      if (!p) e.push(`dist/${file} missing`);
      else {
        if (!/<meta name="robots" content="noindex"/i.test(p.html)) e.push(`${file} is not noindex`);
        if (p.html.match(/<html[^>]*\slang="([^"]+)"/i)?.[1] !== lang) e.push(`${file}: html lang ≠ ${lang}`);
        if (/rel="canonical"/i.test(p.html)) e.push(`${file} carries a canonical`);
      }
    }
    // row 12: the private pages — each built, noindex, no canonical, no hreflang, no JSON-LD, no page-view beacon
    for (const file of PRIVATE) {
      const p = pages.find((x) => x.file === file);
      if (!p) e.push(`dist/${file} missing (row 12)`);
      else {
        if (!/<meta name="robots" content="noindex"/i.test(p.html)) e.push(`${file} is not noindex`);
        if (/rel="canonical"|rel="alternate"|application\/ld\+json/i.test(p.html)) e.push(`${file} carries a canonical, an hreflang or JSON-LD`);
        if (/[\\/]Base\.[^"]*\.js"/.test(p.html)) e.push(`${file} ships the page-view beacon (docs/admin.md §4: no beacon)`);
      }
    }
    const maps = walk(dist).filter((f) => /sitemap-\d+\.xml$/.test(f));
    if (!existsSync(join(dist, 'sitemap-index.xml')) || !maps.length) e.push('sitemap missing');
    const entries = maps.flatMap((f) => [...read(f).matchAll(/<url>([\s\S]*?)<\/url>/g)].map((m) => m[1]));
    const locs = entries.map((u) => u.match(/<loc>([^<]+)<\/loc>/)?.[1]);
    for (const l of locs) if (!byUrl.has(l)) e.push(`sitemap lists ${l}, which is not a built page`);
    for (const p of content) if (!locs.includes(p.url)) e.push(`${p.file} not in sitemap`);
    // each entry: the page's own hreflang trio as xhtml:link; lastmod (when present) a real past date — git, never guessed
    let dated = 0;
    for (const u of entries) {
      const loc = u.match(/<loc>([^<]+)<\/loc>/)?.[1];
      const links = Object.fromEntries([...u.matchAll(/<xhtml:link[^>]*>/g)].map((m) => [attr(m[0], 'hreflang'), attr(m[0], 'href')]));
      const page = byUrl.get(loc);
      if (page) {
        const own = Object.fromEntries((page.html.match(/<link\s+rel="alternate"[^>]*>/gi) || []).map((t) => [attr(t, 'hreflang'), attr(t, 'href')]));
        for (const k of ['nl-BE', 'ro-BE', 'x-default']) if (links[k] !== own[k]) e.push(`sitemap ${loc}: xhtml:link ${k} = ${links[k]}, page says ${own[k]}`);
      }
      const lm = u.match(/<lastmod>([^<]+)<\/lastmod>/)?.[1];
      if (lm) {
        dated++;
        const t = Date.parse(lm);
        if (Number.isNaN(t) || t > Date.now() + 60_000) e.push(`sitemap ${loc}: lastmod ${lm} is not a past date`);
      }
    }
    for (const l of locs) if (/^\/(wa|api|admin|bestelling|review)(\/|$)|\/404$/.test(new URL(l).pathname)) e.push(`sitemap lists ${l}`);
    const robots = existsSync(join(dist, 'robots.txt')) ? read(join(dist, 'robots.txt')) : '';
    const dis = [...robots.matchAll(/^Disallow:\s*(.*)$/gim)].map((m) => m[1].trim()).filter(Boolean);
    // row 12d: /review (the 302 to Google's review box, api/review.js) is blocked like /wa
    if (dis.join(' ') !== '/wa /api/ /admin /review') e.push(`robots.txt Disallow = [${dis}] (want /wa, /api/, /admin, /review)`);
    if (!/^Sitemap:\s*https:\/\/slagerij-john\.be\/sitemap-index\.xml/im.test(robots)) e.push('robots.txt lacks the Sitemap line');
    verdict('404-sitemap-robots', e, `404 NL + RO built + noindex; sitemap = ${locs.length} built pages with hreflang pairs, ${dated} with a git lastmod; robots blocks /wa /api/ /admin /review`);
    if (dated < locs.length) warn('sitemap-lastmod', `${locs.length - dated} sitemap URLs without lastmod (no git history for the page) — omitted, never guessed`);
    warn('404-status', 'real 404 / 410 / 301 statuses: `node scripts/routes.mjs` replays vercel.json locally; verify on the deployed URL too');
  }

  // 10b — vercel.json routes (row 13): every redirect lands on a built page in one hop (no destination is itself
  // redirected or rewritten), no source shadows a built page, the gone routes and the /ro catch-all go to api/gone.js
  {
    const e = [];
    const v = JSON.parse(read(join(root, 'vercel.json')));
    const built = new Set(content.map((p) => new URL(p.url).pathname.replace(/\/$/, '') || '/'));
    const files = new Set(walk(dist).map((f) => '/' + rel(f).replace(/^dist\//, '')));
    const sources = new Set([...(v.redirects ?? []), ...(v.rewrites ?? [])].map((r) => r.source));
    for (const r of v.redirects ?? []) {
      const to = r.destination.split('?')[0];
      if (r.statusCode !== 301 && r.permanent !== true) e.push(`redirect ${r.source}: not permanent`);
      if (!built.has(to) && !files.has(to)) e.push(`redirect ${r.source} → ${to}: not a built page or file`);
      if (sources.has(to)) e.push(`redirect ${r.source} → ${to}: ${to} is itself a route source (chain)`);
      if (built.has(r.source)) e.push(`redirect ${r.source} shadows a built page`);
    }
    for (const r of v.rewrites ?? []) {
      if (!r.source.includes(':') && built.has(r.source)) e.push(`rewrite ${r.source} shadows a built page`);
      const fn = r.destination.split('?')[0].replace(/^\//, '') + '.js';
      if (r.destination.startsWith('/api/') && !existsSync(join(root, fn))) e.push(`rewrite ${r.source} → ${fn}: no such function`);
    }
    if (!(v.rewrites ?? []).some((r) => r.source === '/ro/:path*' && r.destination.startsWith('/api/gone?code=404'))) e.push('no /ro/:path* → /api/gone?code=404 rewrite (the RO 404)');
    const key = readdirSync(join(root, 'public')).filter((f) => /^[0-9a-f]{32}\.txt$/.test(f));
    if (key.length !== 1) e.push(`IndexNow: ${key.length} public/<32-hex>.txt key files (want 1)`);
    else if (read(join(root, 'public', key[0])).trim() !== key[0].slice(0, -4)) e.push(`IndexNow: ${key[0]} does not hold its own key`);
    verdict('vercel-routes', e, `${(v.redirects ?? []).length} redirects one hop to built pages; ${(v.rewrites ?? []).length} rewrites to existing functions; IndexNow key file`);
  }

  // 10c — the retiring worker (row 11k): browsers that knew the previous site still run its worker (/sw.js, scope /);
  // public/sw.js replaces it, clears the caches and unregisters. It stays for good, answers no request, is never cached,
  // and nothing on this site registers a worker.
  {
    const e = [];
    const v = JSON.parse(read(join(root, 'vercel.json')));
    const sw = join(dist, 'sw.js');
    if (!existsSync(sw)) e.push('dist/sw.js missing — browsers with the old site\'s worker keep it (row 11k)');
    else {
      const code = read(sw).replace(/^\s*\/\/.*$/gm, '');
      if (read(sw) !== read(join(root, 'public/sw.js'))) e.push('dist/sw.js differs from public/sw.js');
      if (/addEventListener\(\s*['"]fetch['"]|\bonfetch\b|importScripts|\bfetch\(/.test(code)) e.push('sw.js handles or makes requests — the retiring worker has no fetch handler and loads nothing');
      for (const [re, what] of [[/skipWaiting\(\)/, 'skipWaiting()'], [/caches\.delete\(/, 'caches.delete'], [/registration\.unregister\(\)/, 'registration.unregister()'], [/\.navigate\(/, 'client.navigate']])
        if (!re.test(code)) e.push(`sw.js lacks ${what}`);
    }
    const rule = (v.headers ?? []).find((h) => h.source === '/sw.js');
    if (!rule?.headers.some((h) => h.key.toLowerCase() === 'cache-control' && /no-store/.test(h.value))) e.push('vercel.json: no Cache-Control: no-store on /sw.js');
    if ([...(v.redirects ?? []), ...(v.rewrites ?? [])].some((r) => r.source === '/sw.js')) e.push('vercel.json routes /sw.js away from the file');
    for (const f of walk(dist).filter((f) => /\.(html|js|mjs)$/.test(f) && f !== sw))
      if (/serviceWorker\s*\.\s*register|rel="manifest"/.test(read(f))) e.push(`${rel(f)}: registers a service worker or links a manifest — this site runs none`);
    verdict('retiring-sw', e, 'dist/sw.js = the retiring worker (no fetch handler; clears caches, unregisters, reloads), no-store; no page registers a worker');
  }

  // 11 — motion
  {
    const e = [];
    let mounted = 0;
    for (const p of pages) {
      for (const [cls, name] of [['hero', 'hero'], ['loop', 'photo loop']]) {
        const sec = p.html.match(new RegExp(`<section class="${cls}[\\s"][\\s\\S]*?</section>`, 'i'))?.[0];
        if (!sec) continue;
        mounted++;
        const imgs = (sec.match(/<img\b/gi) || []).length;
        if (imgs > 1 && !/data-pause/.test(sec)) e.push(`${p.file}: ${name} has ${imgs} frames but no pause control`);
        if (cls === 'hero' && imgs && !/<img[^>]*fetchpriority="high"/i.test(sec)) e.push(`${p.file}: first hero frame is not a plain fetchpriority=high <img>`);
      }
      // row 14: a FrameLoop (the hero's engine in a photo slot) — frames 2… sit in a <template>, so count those too
      const fl = p.html.match(/<div class="fl[\s"][\s\S]*?<\/template>[\s\S]*?<\/span>\s*<\/div>/i)?.[0];
      if (fl) {
        mounted++;
        const imgs = (fl.match(/<img/gi) || []).length;
        if (imgs > 1 && !/data-pause/.test(fl)) e.push(`${p.file}: frame loop has ${imgs} frames but no pause control`);
        // frame 1 in the HTML as a fetchpriority=high <img> — or, the D-36 exception on /producten (data-defer-first,
        // the D-37 head is the LCP there): frame 1 waits for `load` in <template data-first>, with a <noscript> copy so
        // the slot is never empty without JS
        if (/data-defer-first/.test(fl)) {
          if (!/<template data-first[^>]*>\s*<div class="fl__f fl__f0[^>]*>[\s\S]*?<img\b/i.test(fl)) e.push(`${p.file}: deferred loop frame 1 lacks its <template data-first>`);
          if (!/<noscript>\s*<div class="fl__f fl__f0[^>]*>[\s\S]*?<img\b/i.test(fl)) e.push(`${p.file}: deferred loop frame 1 lacks its <noscript> still`);
        } else if (!/<img[^>]*fetchpriority="high"/i.test(fl.split('<template')[0])) e.push(`${p.file}: first loop frame is not in the HTML as a fetchpriority=high <img>`);
      }
    }
    // page CSS is inlined into <style> (astro.config inlineStylesheets: 'always'); read both places
    const css = [
      ...walk(dist).filter((f) => f.endsWith('.css')).map(read),
      ...pages.flatMap((p) => [...p.html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1])),
    ].join('\n');
    if (!/prefers-reduced-motion:\s*reduce/.test(css)) e.push('no prefers-reduced-motion rule in the built CSS');
    if (/\.hero__bg img[^}]*opacity:\s*0(?![.\d])/.test(css)) e.push('first hero frame starts at opacity 0');
    verdict('motion', e, 'pause control where frames rotate; reduced-motion rule present; first hero frame opacity 1');
    if (!mounted) warn('motion-empty', 'hero and photo loop are not mounted on any page yet');
    warn('motion-manual', 'working pause + reduced-motion stills: verify in the browser');
  }

  // 11b — hero tags (D-38, 17.10): a hero tag shows only what FACTS has; a placeholder ([KOOKLIJN], [PRIJS], [GĂTIRE],
  // [PREȚ] or any other [CAPS]) in a tag fails — in dev and preview too, not only under --release. Covers tag 1 in the
  // HTML and tags 2–N in their <template>.
  {
    const e = [];
    let tags = 0;
    for (const p of pages) {
      const box = p.html.match(/<div class="hero__tag[\s"][\s\S]*?<\/section>/i)?.[0];
      if (!box) continue;
      for (const tag of box.match(/<div class="ht[\s"][\s\S]*?<\/span>\s*<\/div>/gi) || []) {
        tags++;
        const text = tag.replace(/<[^>]+>/g, ' ');
        for (const m of text.match(/\[[A-ZÀ-ÞĂÂÎȘȚ][A-ZÀ-ÞĂÂÎȘȚ0-9 \-]*\]|\{[A-Z]+\}/g) || []) e.push(`${p.file}: hero tag shows ${m}`);
      }
    }
    verdict('hero-tags', e, `${tags} hero tags: no placeholder`);
  }

  // 11c — the assistant's Claude layer (row 11c, docs/assistant.md §11.4; D-64): the context whitelist the function
  // accepts (src/data/assistant-sections.json, Cowork's reading of dist) = the data-qa-section values the built pages
  // carry, page by page, in page order; and the credit line's mark (<use href="#dga-mark">) finds the footer's drawing
  // on every page that shows it
  {
    const e = [];
    const want = json('assistant-sections.json').pages;
    const seen = new Set();
    for (const p of content) {
      const path = new URL(p.url).pathname.replace(/(.)\/$/, '$1');
      const got = [...new Set([...p.html.matchAll(/\sdata-qa-section="([^"]*)"/g)].map((m) => m[1]))];
      seen.add(path);
      if (!Object.hasOwn(want, path)) {
        if (got.length) e.push(`${p.file}: sections ${got.join(', ')} — the page is not in assistant-sections.json`);
        continue;
      }
      if (got.join(' ') !== want[path].join(' ')) e.push(`${p.file}: data-qa-section = [${got.join(', ')}], assistant-sections.json = [${want[path].join(', ')}]`);
    }
    for (const path of Object.keys(want)) if (!seen.has(path)) e.push(`assistant-sections.json names ${path}, which is not built`);
    let credits = 0;
    for (const p of pages)
      if (/href="#dga-mark"/.test(p.html)) {
        credits++;
        if (!/\sid="dga-mark"/.test(p.html)) e.push(`${p.file}: the assistant's credit mark has no id="dga-mark" to draw`);
      }
    verdict('assistant-11c', e, `assistant-sections.json = dist (${Object.keys(want).length} pages); the credit line's mark resolves on ${credits} pages`);
  }

  // 13 — secrets (D-26, public repo): no key, token or password in the repo's own files or in dist/; .env files
  // ignored by git and none tracked but .env.example
  {
    const e = [];
    const PATTERNS = [
      [/sk-ant-[a-z0-9_-]{8,}/i, 'an Anthropic key'],
      [/\bre_[A-Za-z0-9]{20,}/, 'a Resend key'],
      [/eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\./, 'a JWT'],
      [/\bsb_(?:secret|publishable)_[A-Za-z0-9_-]{10,}/, 'a Supabase key'],
      [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'a private key'],
      [/(?:api[_-]?key|secret|token|password|passwd)["']?\s*[:=]\s*["'][A-Za-z0-9_\-+/=]{24,}["']/i, 'a key-like assignment'],
    ];
    const TEXT = /\.(?:js|mjs|cjs|ts|astro|json|css|md|html|txt|svg|xml|yml|yaml)$/i;
    const files = [
      ...['src', 'api', 'scripts', 'public'].flatMap((d) => walk(join(root, d))),
      ...walk(dist),
      ...['astro.config.mjs', 'vercel.json', 'package.json', 'tsconfig.json', 'README.md', '.env.example'].map((f) => join(root, f)),
    ].filter((f) => existsSync(f) && (TEXT.test(f) || /\.env\.example$/.test(f)));
    for (const f of files) {
      const text = read(f);
      for (const [re, what] of PATTERNS) if (re.test(text)) e.push(`${rel(f)}: ${what}`);
    }
    const ignore = existsSync(join(root, '.gitignore')) ? read(join(root, '.gitignore')) : '';
    if (!/^\.env$/m.test(ignore) || !/^\.env\.\*$/m.test(ignore)) e.push('.gitignore does not ignore .env and .env.*');
    const tracked = spawnSync('git', ['ls-files', '--', '.env*'], { cwd: root, encoding: 'utf8' }).stdout?.split('\n').filter(Boolean) ?? [];
    for (const f of tracked) if (f !== '.env.example') e.push(`${f} is tracked by git`);
    verdict('secrets', e, `${files.length} files of the repo and dist/: no key, token or password; .env ignored, only .env.example tracked`);
  }

  // 12 — accessibility (static subset)
  {
    const e = [];
    const tokens = Object.fromEntries([...read(join(root, 'src/styles/tokens.css')).matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2]]));
    const lum = (hex) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a, b) => {
      const [hi, lo] = [lum(tokens[a]), lum(tokens[b])].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    const pairs = [['muted', 'paper'], ['muted', 'card'], ['fg', 'paper'], ['ox', 'paper'], ['ox', 'tag'], ['on-accent', 'accent'], ['on-ink', 'ink'], ['on-ink-muted', 'ink']];
    for (const [a, b] of pairs) {
      const r = ratio(a, b);
      if (r < 4.5) e.push(`--${a} on --${b}: ${r.toFixed(2)}:1 < 4.5`);
    }
    if (!/:focus-visible/.test(read(join(root, 'src/styles/tokens.css')))) e.push('no :focus-visible style');
    let dialogs = 0;
    for (const p of pages) {
      const bar = p.html.match(/<nav class="bar"[\s\S]*?<\/nav>/i)?.[0];
      // four since row 8b (D-33): Bel · WhatsApp · Bestel · Route (row 11a's assistant floats above the bar, Dan 10.11)
      if (bar && (/<button/i.test(bar) || (bar.match(/<a\s[^>]*href=/gi) || []).length !== 4)) e.push(`${p.file}: bottom bar must be four real <a href>`);
      const qa = p.html.match(/<section class="qa"[\s\S]*?<\/section>/i)?.[0];
      if (qa && !/class="qa__auto"[^>]*>\s*[^<\s]/.test(qa)) e.push(`${p.file}: Q&A box lacks the automated-assistant label`);
      if (qa && !/<label[^>]*for="qa-input"/.test(qa)) e.push(`${p.file}: Q&A input has no label`);
      // row 22: a <dialog> (the product sheet) has a name — aria-label, or aria-labelledby naming a heading inside it —
      // and a close button inside its <form method="dialog"> that says what it does (its text or its aria-label)
      for (const dlg of p.html.match(/<dialog\b[\s\S]*?<\/dialog>/gi) || []) {
        dialogs++;
        const tag = dlg.match(/<dialog\b[^>]*>/i)[0];
        const by = attr(tag, 'aria-labelledby');
        const heading = by && new RegExp(`<h[1-6]\\b[^>]*\\sid="${by}"`, 'i').test(dlg);
        if (!attr(tag, 'aria-label')?.trim() && !heading) e.push(`${p.file}: <dialog> without a name (aria-label, or aria-labelledby → a heading inside it)`);
        const close = dlg.match(/<form\b[^>]*method="dialog"[^>]*>[\s\S]*?<\/form>/i)?.[0].match(/<button\b[^>]*>[\s\S]*?<\/button>/i)?.[0];
        if (!close || (!attr(close, 'aria-label')?.trim() && !/>\s*[^<\s]/.test(close))) e.push(`${p.file}: <dialog> without a named close button in a <form method="dialog">`);
      }
    }
    verdict('a11y', e, `${pairs.length} token pairs ≥ 4.5:1; focus-visible; bottom bar and Q&A markup; ${dialogs} <dialog>: named, with a close button`);
    warn('a11y-manual', 'text over the hero gradient and keyboard operation of the Q&A box: verify in the browser');
  }

  // client JS budget (D-06 one island + D-12 hero loop + D-20 open chip + the header's menu and
  // smart-sticky, build plan stage 0b2 + the bestelbon, stage 5 + the traiteur quote form, stage 6 + the /producten
  // tiles' chip links, D-37 v5 + the /producten hero's frame 2, PageHero's loop, row 14e + the /producten pill row's
  // scroll-spy, row 18 — ≤ 1 kB, design/css/assortment.css + the page-view beacon src/scripts/hit.ts, row 13b, on
  // every page from Base.astro — ≤ 1 kB, it posts to /api/hit on this origin and names no host + the /producten product
  // sheet src/scripts/fiche.ts ≤ 3 kB and its search src/scripts/search.ts ≤ 2 kB, row 22, + the paper rows' folds src/scripts/rows.ts ≤ 1 kB, row 22b, design/css/vitrine.css): a
  // script ships only on a page that mounts its component, from /_astro/, never inline (CSP script-src 'self').
  {
    const js = walk(dist).filter((f) => /\.(js|mjs)$/.test(f));
    const inline = pages.filter((p) => /<script(?![^>]*application\/(ld\+)?json)[^>]*>[\s\S]*?\S[\s\S]*?<\/script>/i.test(p.html.replace(/<script[^>]*src=[^>]*><\/script>/gi, '')));
    const e = inline.map((p) => `${p.file}: inline script (blocked by the CSP in vercel.json)`);
    const mounts = [
      ['Hero', /<section class="hero hw[\s"]/],
      ['Header', /<header class="sign[\s"]/],
      ['OpenChip', /class="oc[\s"]/],
      ['QaBox', /<section class="qa[\s"]/],
      ['OrderForm', /<form class="order[\s"]/],
      ['QuoteForm', /<form class="qf[\s"]/],
      ['ProductTiles', /<section class="pt[\s"]/],
      ['Producten', /<section class="hero sh sh--loop[\s"]/],
      ['Bbq', /<section class="hero sh sh--loop[\s"]/],
      ['AsPills', /<nav class="as-pills[\s"]/],
      ['Fiche', /<dialog class="fiche[\s"]/],
      ['AsSearch', /<form class="as-search[\s"]/],
      ['Rows', /<section class="rows[\s"]/],
      ['Base', /<html lang="(nl|ro)-BE"/], // Base → hit.ts, the beacon (row 13b)
      ['QaSheet', /<a class="qa-fab[\s"]/], // QaSheet → qa-salute.ts, the salute on load (row 11e)
      // row 12: the private pages' own scripts — each only on its page (no order in the HTML: they ask their function)
      ['AdminStep', /<main class="aps[\s"]/],
      ['Admin', /<main class="adm[\s"]/],
      ['OrderStatus', /<main class="ost[\s"]/],
    ];
    for (const f of js.filter((f) => /[\\/]AsPills\./.test(f))) {
      const size = statSync(f).size;
      if (size > 1024) e.push(`${rel(f)}: ${size} B — the pill row's scroll-spy is ≤ 1 kB (row 18)`);
    }
    // row 22: the sheet ≤ 3 kB, the search ≤ 2 kB, each one file (no shared chunk pulled in); row 22b: the rows' folds ≤ 1 kB
    for (const [name, max, what] of [['Fiche', 3072, 'the product sheet (fiche.ts)'], ['AsSearch', 2048, 'the search (search.ts)'], ['Rows', 1024, 'the rows\' folds (rows.ts)'], ['QaSheet', 2304, 'the salute (qa-salute.ts, rows 11e + 11g)']]) {
      // row 11e: the salute ≤ 1,5 kB → row 11g (D-69): ≤ 2,25 kB — + the browser's language and both languages' salute and
      // greeting, so a Romanian browser on a Dutch page gets its salute and Mitică's greeting at once (1 408 → 2 042 B)
      for (const f of js.filter((f) => new RegExp(`[\\\\/]${name}\\.`).test(f))) {
        const size = statSync(f).size;
        if (size > max) e.push(`${rel(f)}: ${size} B — ${what} is ≤ ${max / 1024} kB (row 22)`);
        if (/^\s*import\b|\bimport\s*\(/m.test(read(f))) e.push(`${rel(f)}: ${what} imports a chunk — it ships as one file (row 22)`);
      }
    }
    const beacon = js.filter((f) => /[\\/]Base\./.test(f));
    if (!beacon.length) e.push('no Base script in dist — the hit.ts beacon (row 13b) is not built');
    for (const f of beacon) {
      const src = read(f);
      const size = statSync(f).size;
      if (size > 1024) e.push(`${rel(f)}: ${size} B — the hit.ts beacon is ≤ 1 kB (row 13b)`);
      if (!/sendBeacon\(\s*[`'"]\/api\/hit[`'"]/.test(src)) e.push(`${rel(f)}: the beacon does not post to the same-origin /api/hit`);
      if (/https?:\/\/|\/\/[a-z0-9-]+\.[a-z]/i.test(src)) e.push(`${rel(f)}: the beacon names a host (it is same-origin only, BE-05)`);
      if (/cookie|localStorage|sessionStorage|indexedDB|userAgent/.test(src)) e.push(`${rel(f)}: the beacon touches cookies, storage or the user agent (BE-05)`);
    }
    for (const p of pages)
      for (const tag of p.html.match(/<script[^>]*\ssrc="[^"]*"[^>]*>/gi) || []) {
        const src = attr(tag, 'src');
        const file = src.split('/').pop();
        const m = mounts.find(([name]) => file.startsWith(name + '.'));
        if (!src.startsWith('/_astro/')) e.push(`${p.file}: ${src} not served from /_astro/`);
        if (!m) e.push(`${p.file}: ${src} belongs to no allowed component (Hero / Header / OpenChip / QaBox / QaSheet / OrderForm / QuoteForm / ProductTiles / Producten / Bbq / AsPills / Fiche / AsSearch / Rows / Base → hit.ts)`);
        else if (!m[1].test(p.html)) e.push(`${p.file}: ships ${file} without its component`);
      }
    // row 11a (docs/assistant.md §10.4 budgets): the box's entry (qa.ts) ships on every page, ≤ 4 kB, names no host;
    // the engine (qa-ui.ts + lib/assistant + what it imports) is the entry's lazy chunk, loaded on the first use, ≤ 40 kB
    // gzip all together; the index dist/assistant-index.json ≤ 60 kB gzip and named by no page's HTML (fetched on the
    // first question only)
    const qaEntry = js.filter((f) => /[\\/]QaBox\./.test(f));
    let qaNote = '';
    if (!qaEntry.length) e.push('no QaBox script in dist — the assistant (row 11a) is not built');
    for (const f of qaEntry) {
      const src = read(f);
      if (statSync(f).size > 4096) e.push(`${rel(f)}: ${statSync(f).size} B — the assistant's entry is ≤ 4 kB (row 11a; ~1,7 kB of it is Vite's preload helper for the lazy import)`);
      if (/https?:\/\//.test(src)) e.push(`${rel(f)}: the assistant's entry names a host (same-origin only, BE-05)`);
      // the entry's chunks, followed through their imports (Vite writes them as "./name.hash.js")
      const seen = new Set();
      const follow = (file) => {
        if (seen.has(file)) return;
        seen.add(file);
        for (const m of read(file).matchAll(/["'`]\.\/([\w.-]+\.js)["'`]/g)) {
          const next = join(dirname(file), m[1]);
          if (existsSync(next)) follow(next);
        }
      };
      follow(f);
      seen.delete(f);
      const lazy = [...seen].reduce((n, x) => n + gzipSync(readFileSync(x)).length, 0);
      if (!seen.size) e.push(`${rel(f)}: the engine is not a separate chunk — it must load on first use, not with the page`);
      if (lazy > 40 * 1024) e.push(`assistant chunks ${lazy} B gzip > 40 kB (row 11a)`);
      qaNote = `; the assistant: entry ${statSync(f).size} B, ${seen.size} lazy chunks ${(lazy / 1024).toFixed(1)} kB gzip`;
    }
    const qaIndex = join(dist, 'assistant-index.json');
    if (!existsSync(qaIndex)) e.push('dist/assistant-index.json missing (row 11a)');
    else {
      const gz = gzipSync(readFileSync(qaIndex)).length;
      if (gz > 60 * 1024) e.push(`dist/assistant-index.json ${gz} B gzip > 60 kB (row 11a)`);
      if (pages.some((p) => /assistant-index\.json/.test(p.html))) e.push('a page names assistant-index.json — it is fetched on the first question only');
      qaNote += `, index ${(gz / 1024).toFixed(1)} kB gzip`;
    }
    verdict('client-js', e, `${js.length} JS files in dist; no inline script; each script ships only with its component; the hit.ts beacon ${beacon.map((f) => statSync(f).size).join(' / ')} B, same-origin${qaNote}`);
  }
}

const icon = { PASS: '✓', WARN: '!', FAIL: '✗' };
for (const r of results) console.log(`${icon[r.s]} ${r.s}  ${r.id.padEnd(20)} ${r.msg}`);
const n = (s) => results.filter((r) => r.s === s).length;
console.log(`\n${n('PASS')} passed · ${n('WARN')} warnings · ${n('FAIL')} failed`);
process.exit(n('FAIL') ? 1 : 0);
