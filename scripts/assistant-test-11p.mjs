// The language check stops reading Dutch and Romanian words as English or French — the release test of row 11p
// (docs/build-plan.md row 11p; Claude Code's 11o report + Cowork's count, 01.12). `otherLang()` (src/lib/assistant/
// lookups.js) lost nl „of” (= or) and ro „are” (= has) from its English list and ro „le” (= them) from its French list:
// a correct Dutch answer with three „of” fell back as „not Dutch” (live run 11o, script a-08, `check:lang`).
// Test doubles only, no API call, no key needed. Against the index the build wrote (dist/assistant-index.json):
//   (1) the bank: every nl and ro text of src/data/assistant-faq.json (q · a · link · keywords · miss) →
//       otherLang(t, 3) and otherLang(t, 2) = null
//   (2) the recorded answers: every nl / ro answer of docs/data/measurements/2026-12-01/assistant-11o-scripts.json
//       (what was shown, and the first and second answers the server sent back) → null at 3 and at 2
//   (3) a-08 replayed: its customer message through api/ask.js, the double model answering a-08's recorded second
//       answer (the one that fell back with `check:lang`) → S.langCheck gives no reason (no `lang:` among the
//       reasons the server recorded, the row's why is not `check:lang`)
//   (4) the customer messages of every 11c set (doubt · abuse · context · capability · failures): an English or French
//       message still reads en / fr — otherLang(q) is the same as with the 11o lists (kept below as BEFORE) — and no
//       message changes its read except a Dutch or Romanian one that the old lists took for another language
//   npm run build && node scripts/assistant-test-11p.mjs [--out result.json] [--v]
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const docs = join(root, '..', 'docs', 'data');
const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const out = opt('--out', null);
const VERBOSE = args.includes('--v');
const NOW = new Date(opt('--now', '2026-12-01T10:30:00Z'));

const keyWas = process.env.ANTHROPIC_API_KEY;
process.env.ANTHROPIC_API_KEY ||= 'test-double-no-call';
delete process.env.METRICS_URL;
delete process.env.METRICS_KEY;

const { kit, prepare, newState } = await import('../src/lib/assistant/engine.js');
const L = await import('../src/lib/assistant/lookups.js');
const indexPath = join(root, 'dist/assistant-index.json');
if (!existsSync(indexPath)) throw new Error('dist/assistant-index.json missing — run npm run build first');
const ix = prepare(JSON.parse(readFileSync(indexPath, 'utf8')));
const faq = JSON.parse(readFileSync(join(root, 'src/data/assistant-faq.json'), 'utf8'));
const scriptsPath = join(docs, 'measurements/2026-12-01/assistant-11o-scripts.json');
const recorded = JSON.parse(readFileSync(scriptsPath, 'utf8')).scripts;
const sets = JSON.parse(readFileSync(join(docs, 'assistant-tests-11c.json'), 'utf8'));

// the 11o lists (844a033), for the before / after read — the same rule as otherLang(), the same word split
const BEFORE = {
  en: new Set(['the', 'you', 'your', 'our', 'can', 'and', 'with', 'are', 'of', 'for', 'what', 'have', 'does', 'how', 'please', 'my', 'it', 'there', 'this', 'which', 'when', 'where', 'do']),
  fr: new Set(['le', 'les', 'vous', 'avez', 'est', 'des', 'du', 'pour', 'que', 'quoi', 'je', 'nous', 'bonjour', 'merci', 'votre', 'quand', 'combien', 'une', 'pouvez', 'faites']),
};
const before = (text, min = 2) => {
  const T = kit.words(String(text).replace(/too\s*good\s*to\s*go/gi, ' '));
  for (const [k, set] of Object.entries(BEFORE)) if (T.filter((w) => set.has(w)).length >= min) return k;
  return null;
};

const results = [];
const record = (group, id, why, extra = {}) => {
  const ok = !why.length;
  results.push({ group, id, ok, ...(why.length ? { why } : {}), ...extra });
  console.log(`${ok ? '✓' : '✗'} ${group} ${id}${ok ? '' : `  ← ${why.slice(0, 8).join(' | ')}${why.length > 8 ? ` … (${why.length})` : ''}`}`);
};

// ——— (1) the bank ———
{
  const fields = ['q', 'a', 'link', 'keywords'];
  const texts = [];
  for (const e of faq.entries) for (const f of fields) for (const lg of ['nl', 'ro']) for (const t of [e[f]?.[lg]].flat()) if (typeof t === 'string') texts.push({ id: e.id, f, lg, t });
  for (const lg of ['nl', 'ro']) if (typeof faq.miss?.[lg] === 'string') texts.push({ id: 'miss', f: 'miss', lg, t: faq.miss[lg] });
  const why = [];
  for (const x of texts) for (const min of [3, 2]) { const r = L.otherLang(x.t, min); if (r) why.push(`${x.id} ${x.f}.${x.lg} otherLang(·, ${min}) = ${r}: „${x.t.slice(0, 80)}”`); }
  const scope676 = texts.filter((x) => x.f !== 'keywords').length;
  const was = { 3: texts.filter((x) => before(x.t, 3)).length, 2: texts.filter((x) => before(x.t, 2)).length };
  record('bank', `${texts.length} nl / ro texts (${scope676} q · a · link · miss + ${texts.length - scope676} keywords) → null at 3 and at 2`, why, { texts: texts.length, scope676, before_11p: { min3: was[3], min2: was[2] } });
  console.log(`    with the 11o lists: ${was[3]} at 3 · ${was[2]} at 2`);
}

// ——— (2) the recorded answers of the 11o live scripts ———
const caseOf = new Map(['doubt', 'abuse', 'context'].flatMap((k) => sets[k].map((c) => [c.id, c])));
{
  const answers = [];
  for (const r of recorded.results) r.turns.forEach((t, i) => {
    const page = caseOf.get(r.id)?.page_lang;
    for (const [k, s] of [['shown', t.shown], ['first', t.first_answer?.text], ['second', t.first_answer?.second?.text], ['repaired', t.first_answer?.repaired]])
      if (typeof s === 'string' && s && (page === 'nl' || page === 'ro')) answers.push({ id: `${r.id}#${i + 1}.${k}`, page, s });
  });
  const why = [];
  for (const a of answers) for (const min of [3, 2]) { const r = L.otherLang(a.s, min); if (r) why.push(`${a.id} (${a.page}) otherLang(·, ${min}) = ${r}: „${a.s.slice(0, 80)}”`); }
  const was = answers.filter((a) => before(a.s, 3)).map((a) => a.id);
  const by = answers.reduce((o, a) => ({ ...o, [a.page]: (o[a.page] ?? 0) + 1 }), {});
  record('answers', `${answers.length} nl / ro answers of the 11o scripts (nl ${by.nl ?? 0} · ro ${by.ro ?? 0}) → null at 3 and at 2`, why, { answers: answers.length, by, before_11p_min3: was });
  console.log(`    with the 11o lists at 3: ${was.length ? was.join(', ') : 'none'}`);
}

// ——— (3) a-08 replayed through the function: S.langCheck gives no reason ———
const api = await import('../api/ask.js');
const rows = new Map();
api.hooks.test = true;
api.hooks.index = ix;
api.hooks.log = (row, id) => rows.set(id, row);
const quiet = console.log;
{
  const rec = recorded.results.find((r) => r.id === 'a-08')?.turns?.[0];
  const q = caseOf.get('a-08')?.turns?.[0]?.text;
  const answer = rec?.first_answer?.second?.text;
  const why = [];
  if (!q || !answer) why.push('a-08 is not in the recorded scripts or the 11c set');
  let t = {};
  if (!why.length) {
    let calls = 0;
    api.hooks.model = async () => {
      calls++;
      return { blocks: [{ type: 'text', text: answer }], stop: 'end_turn', usage: { in: 100, out: 10, cache: 0, write: 0 } };
    };
    const id = 'p-a08';
    const body = { q, lang: 'nl', page: null, ctx: { page: '/' }, st: newState('nl'), hist: [], _test: { id, now: NOW.toISOString() } };
    const lines = [];
    console.log = (...a) => (typeof a[0] === 'string' && a[0].startsWith('{"event":"ask"') ? lines.push(a[0]) : quiet(...a));
    const res = await api.default.fetch(new Request('http://localhost:4321/api/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
    const evs = (await res.text()).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
    await new Promise((r) => setTimeout(r, 5));
    console.log = quiet;
    api.hooks.model = null;
    const row = rows.get(id) ?? null;
    const reasons = [...(row?._retryWhy?.why ?? []), ...(row?._retryWhy?.second?.why ?? [])];
    t = { via: evs.at(-1)?.t === 'done' ? 'model' : evs.at(-1)?.t ?? 'none', row_why: row?.p_why ?? null, calls, retry: row?._retry ?? null, reasons, console: lines };
    if (reasons.some((x) => x.startsWith('lang'))) why.push(`a lang reason: ${reasons.filter((x) => x.startsWith('lang')).join('; ')}`);
    if (row?.p_why === 'check:lang') why.push('the row says check:lang');
    if (!row) why.push('no row was written');
  }
  const was3 = answer ? before(answer, 3) : null;
  const ofs = answer ? kit.words(answer).filter((w) => w === 'of').length : 0;
  record('a-08', `its second answer (${ofs} × „of”; 11o lists at 3: ${was3}) through S.langCheck → no reason`, why, { answer, ...t, console: undefined });
  console.log(`    the replay: ${t.via}, row why „${t.row_why}”, ${t.calls} model call(s), the server's reasons: ${t.reasons?.length ? t.reasons.join(' | ').slice(0, 300) : 'none'}`);
  if (VERBOSE) for (const l of t.console ?? []) console.log(`    ${l}`);
}

// ——— (4) the customer messages of the 11c sets ———
{
  const msgs = [];
  for (const k of ['doubt', 'abuse', 'context', 'capability', 'failures']) for (const c of sets[k] ?? []) for (const tu of c.turns ?? [{ text: c.text }]) if (typeof tu.text === 'string') msgs.push({ set: k, id: c.id, q: tu.text });
  const why = [];
  const foreign = [];
  const changed = [];
  for (const m of msgs) {
    const was = before(m.q);
    const now = L.otherLang(m.q);
    if (was) foreign.push({ ...m, was, now });
    if (was !== now) changed.push({ ...m, was, now });
    if (was && now !== was) why.push(`${m.set} ${m.id} read ${was} before, ${now} now: „${m.q}”`);
  }
  // a message whose read changed must be one the old lists took for another language and that is not that language:
  // none is expected in these sets — every change is listed
  for (const c of changed) if (!why.some((w) => w.includes(` ${c.id} `))) why.push(`${c.set} ${c.id} changed ${c.was} → ${c.now}: „${c.q}”`);
  record('messages', `${msgs.length} customer messages of the 11c sets: every en / fr read unchanged`, why, { messages: msgs.length, en_fr: foreign.map(({ set, id, q, was, now }) => ({ set, id, q, before: was, now })), changed });
  for (const f of foreign) console.log(`    ${f.set} ${f.id}: ${f.was} → ${f.now}  „${f.q}”`);
}

if (keyWas === undefined) delete process.env.ANTHROPIC_API_KEY;
const pass = results.filter((x) => x.ok).length;
console.log(`\n11p ${pass}/${results.length}`);
if (out) {
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(resolve(out), JSON.stringify({ _source: `scripts/assistant-test-11p.mjs on ${new Date().toISOString()}; index dist/assistant-index.json; bank src/data/assistant-faq.json; recorded answers docs/data/measurements/2026-12-01/assistant-11o-scripts.json; messages docs/data/assistant-tests-11c.json; test doubles, no API call. [MEASURED-OURS] local.`, pass, total: results.length, results }, null, 1));
  console.log(`written ${out}`);
}
process.exit(pass === results.length ? 0 : 1);
