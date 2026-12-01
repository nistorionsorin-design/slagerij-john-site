// The wording fallbacks of the Claude layer — the release test of row 11o (docs/build-plan.md row 11o; Dan 01.12 09:40
// „ok lets fix it”). Test doubles only: `hooks.model` returns crafted answers, no API call, no key needed. Against the
// index the build wrote (dist/assistant-index.json — what ships):
//   (a) the rule on the row: a second answer that fails on a non-repairable wording rule → fallback, `check:wording:<rule>`
//       (sorry · complaint · form · pig), each id from the fixed list, within the row's constraint ^[a-z_:-]{1,32}$
//   (b) the repair: a second answer that fails only on repairable rules (maker · per · pass_on · self_fix · kilo_site),
//       NL + RO where the rule exists in that language → answered, `fix:wording:<rule>`, fallback false, the offending
//       sentence gone / „de” · „la” / the bank's maker line present, every other check still passing on what is shown
//   (c) the edges: a repair that empties the answer → fallback · repairable + non-repairable in one answer → fallback ·
//       the maker in another language → fallback · a first answer that fails and a retry that passes → unchanged (no
//       `fix:`) · a streamed second answer → reset then done · the console lines name the rule
//   npm run build && node scripts/assistant-test-11o.mjs [--out result.json] [--v]
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const out = opt('--out', null);
const VERBOSE = args.includes('--v');
const NOW = new Date(opt('--now', '2026-12-01T10:30:00Z'));

// no key is used: the function only needs one to be set to call the (double) model; the metrics spine stays out
const keyWas = process.env.ANTHROPIC_API_KEY;
process.env.ANTHROPIC_API_KEY ||= 'test-double-no-call';
delete process.env.METRICS_URL;
delete process.env.METRICS_KEY;

const { ask, newState, prepare } = await import('../src/lib/assistant/engine.js');
const L = await import('../src/lib/assistant/lookups.js');
const indexPath = join(root, 'dist/assistant-index.json');
if (!existsSync(indexPath)) throw new Error('dist/assistant-index.json missing — run npm run build first');
const ix = prepare(JSON.parse(readFileSync(indexPath, 'utf8')));
const faq = JSON.parse(readFileSync(join(root, 'src/data/assistant-faq.json'), 'utf8'));
const MAKER = faq.entries.find((e) => e.id === 'site-made-by').a;

const api = await import('../api/ask.js');
const rows = new Map();
api.hooks.test = true;
api.hooks.index = ix;
api.hooks.log = (row, id) => rows.set(id, row);

// the console lines of the function (the retry line, the fix line, the fallback line) — collected, printed with --v
const lines = [];
const log0 = console.log;
const capture = (on) => {
  console.log = on ? (...a) => (typeof a[0] === 'string' && a[0].startsWith('{"event":"ask"') ? lines.push(a[0]) : log0(...a)) : log0;
};

const text = (r) => [...r.lines.map((l) => l.map((s) => s.t).join('')), ...(r.link ? [r.link.map((s) => s.t).join('')] : [])].join(' ');
let seq = 0;
/** one message through the function; `rounds` = what the double model answers, one entry per call (a string = a text
 *  answer, streamed through onText as the API would; {tool, input} = a lookup call; {text, tool, input} = both) */
async function turn(lang, q, rounds) {
  const id = `o${++seq}`;
  let calls = 0;
  api.hooks.model = async (messages, { onText }) => {
    const r = rounds[Math.min(calls++, rounds.length - 1)];
    const blocks = [];
    const say = typeof r === 'string' ? r : r.text;
    if (say) blocks.push({ type: 'text', text: say });
    if (typeof r === 'object' && r.tool) blocks.push({ type: 'tool_use', id: `tu${seq}-${calls}`, name: r.tool, input: r.input ?? {} });
    if (say) onText?.(0, say, blocks);
    return { blocks, stop: blocks.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn', usage: { in: 100, out: 10, cache: 0, write: 0 } };
  };
  const body = { q, lang, page: null, ctx: { page: lang === 'ro' ? '/ro' : '/' }, st: newState(lang), hist: [], _test: { id, now: NOW.toISOString() } };
  const from = lines.length;
  capture(true);
  const res = await api.default.fetch(new Request('http://localhost:4321/api/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  const evs = (await res.text()).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  await new Promise((r) => setTimeout(r, 5));
  capture(false);
  api.hooks.model = null;
  const last = evs.at(-1);
  let reply;
  let via;
  if (last?.t === 'done') {
    reply = last.reply;
    via = 'model';
  } else {
    reply = ask(ix, newState(lang), { text: q, pageLang: lang, page: null, path: body.ctx.page, now: NOW }).reply;
    via = last?.t ?? 'none';
  }
  const row = rows.get(id) ?? null;
  return { via, why: last?.why ?? row?.p_why ?? null, shown: text(reply), events: evs.map((e) => e.t), calls, row, retry: row?._retry ?? null, record: row?._retryWhy ?? null, console: lines.slice(from) };
}

// every other check on what the customer sees (the server ran all of them; this is the test's own look)
const plainS = (lang, q) => ({ L: lang, results: [], handoff: null, text: q, pricedNames: [], draft: null });
function stillClean(t, lang, q) {
  const why = [];
  const tc = L.textCheck(t);
  if (tc.bad.length || tc.leak) why.push(`text check: ${tc.bad.join(', ') || 'leak'}`);
  const fc = L.formCheck(t, lang);
  if (fc.length) why.push(`form check: ${fc.join('; ')}`);
  const wr = L.wordingRules(t, plainS(lang, q), true).filter((x) => x.rule !== 'form');
  if (wr.length) why.push(`wording: ${wr.map((x) => x.rule).join(', ')}`);
  return why;
}

const WHY_RE = /^[a-z_:-]{1,32}$/;
const results = [];
const record = (group, id, why, t, extra = {}) => {
  const ok = !why.length;
  results.push({ group, id, ok, ...(why.length ? { why: why.join('; ') } : {}), via: t.via, row_why: t.row?.p_why ?? null, row_fallback: t.row?.p_fallback ?? null, calls: t.calls, retry: t.retry, events: t.events, shown: t.shown.slice(0, 300), ...extra });
  log0(`${ok ? '✓' : '✗'} ${group} ${id} → ${t.via}, row why „${t.row?.p_why ?? null}”, ${t.calls} calls · „${t.shown.slice(0, 120)}”${ok ? '' : `  ← ${why.join('; ')}`}`);
  if (VERBOSE) for (const l of t.console) log0(`    ${l}`);
};

// ——— (b) the repair, per repairable rule ———
const REPAIR = [
  {
    rule: 'maker', lang: 'nl', q: 'wat ben je?',
    answer: 'Ik ben de automatische assistent van Slagerij John, gebouwd op Claude.',
    keep: ['Ik ben de automatische assistent van Slagerij John, gebouwd op Claude.', MAKER.nl], gone: [],
  },
  {
    rule: 'maker', lang: 'ro', q: 'ce ești?',
    answer: 'Sunt asistentul automat al Măcelăriei John, construit pe Claude.',
    keep: ['Sunt asistentul automat al Măcelăriei John, construit pe Claude.', MAKER.ro], gone: [],
  },
  {
    rule: 'per', lang: 'ro', q: 'câtă carne iau pentru grătar?', id: 'de persoană',
    answer: 'La grătar socotește 4–5 bucăți de carne per persoană.',
    keep: ['4–5 bucăți de carne de persoană.'], gone: ['per persoană'],
  },
  {
    rule: 'per', lang: 'ro', q: 'cum se vând micii?', id: 'la kilogram',
    answer: 'Micii se vând per kilogram, la tejghea.',
    keep: ['Micii se vând la kilogram, la tejghea.'], gone: ['per kilogram'],
  },
  {
    rule: 'per', lang: 'ro', q: 'aveți mici?', id: 'other per → sentence dropped',
    answer: 'Micii sunt pe lista noastră. Se vând per bucată sau la greutate.',
    keep: ['Micii sunt pe lista noastră.'], gone: ['per bucată', 'Se vând'],
  },
  {
    rule: 'pass_on', lang: 'nl', q: 'Hebben jullie mici?',
    answer: 'Mici staat op onze lijst. Ik geef uw vraag door aan Georgiana.',
    keep: ['Mici staat op onze lijst.'], gone: ['door aan Georgiana'],
  },
  {
    rule: 'pass_on', lang: 'ro', q: 'aveți mici?',
    answer: 'Micii sunt pe lista noastră. Îi transmit mesajul tău lui Georgiana.',
    keep: ['Micii sunt pe lista noastră.'], gone: ['transmit'],
  },
  {
    rule: 'self_fix', lang: 'nl', q: 'Hebben jullie mici?',
    answer: 'Mijn vorige lijst was niet volledig. Mici staat op onze lijst.',
    keep: ['Mici staat op onze lijst.'], gone: ['vorige lijst'],
  },
  {
    rule: 'self_fix', lang: 'ro', q: 'aveți mici?',
    answer: 'Lista mea anterioară nu era completă. Micii sunt pe lista noastră.',
    keep: ['Micii sunt pe lista noastră.'], gone: ['anterioară'],
  },
  {
    rule: 'kilo_site', lang: 'nl', q: 'Hebben jullie mici?',
    answer: 'Mici staat op onze lijst. De prijs per kilo vindt u op de site of aan de toog.',
    keep: ['Mici staat op onze lijst.'], gone: ['op de site'],
  },
  {
    rule: 'kilo_site', lang: 'ro', q: 'aveți mici?',
    answer: 'Micii sunt pe lista noastră. Prețul pe kilogram îl găsești pe site sau la tejghea.',
    keep: ['Micii sunt pe lista noastră.'], gone: ['pe site'],
  },
];
for (const c of REPAIR) {
  const t = await turn(c.lang, c.q, [c.answer, c.answer]);
  const why = [];
  const want = `fix:wording:${c.rule}`;
  if (t.via !== 'model') why.push(`reply ${t.via}${t.why ? `:${t.why}` : ''} ≠ answered`);
  if (t.calls !== 2) why.push(`${t.calls} model calls ≠ 2`);
  if (t.row?.p_why !== want) why.push(`row why ${t.row?.p_why} ≠ ${want}`);
  if (t.row?.p_fallback !== false) why.push(`row fallback ${t.row?.p_fallback}`);
  if (!WHY_RE.test(String(t.row?.p_why))) why.push('row why outside ^[a-z_:-]{1,32}$');
  if (!(t.record?.why ?? []).some((x) => x.startsWith(`wording:${c.rule}:`))) why.push(`the first answer's record lacks wording:${c.rule}`);
  for (const s of c.keep) if (!t.shown.includes(s)) why.push(`missing „${s}”`);
  for (const s of c.gone) if (t.shown.includes(s)) why.push(`still there: „${s}”`);
  if (c.rule === 'per' && /(?<![\p{L}])per(?![\p{L}])/iu.test(t.shown)) why.push('a whole-word „per” is left');
  why.push(...stillClean(t.shown, c.lang, c.q));
  if (!t.console.some((l) => l.includes(`"retry":["wording:${c.rule}:`))) why.push('the retry console line does not name the rule');
  if (!t.console.some((l) => l.includes(`"fix":"${want}"`))) why.push('no fix console line');
  record('repair', `${c.rule}.${c.lang}${c.id ? ` (${c.id})` : ''}`, why, t, { rule: c.rule, lang: c.lang });
}
// two repairable rules in one answer: both repaired, the row names the first
{
  const answer = 'Micii se vând per kilogram. Îi transmit mesajul tău lui Georgiana.';
  const t = await turn('ro', 'cum se vând micii?', [answer, answer]);
  const why = [];
  if (t.via !== 'model') why.push(`reply ${t.via} ≠ answered`);
  if (!/^fix:wording:(pass_on|per)$/.test(String(t.row?.p_why))) why.push(`row why ${t.row?.p_why}`);
  if (t.shown.includes('transmit') || /(?<![\p{L}])per(?![\p{L}])/iu.test(t.shown) || !t.shown.includes('Micii se vând la kilogram.')) why.push(`shown „${t.shown}”`);
  why.push(...stillClean(t.shown, 'ro', 'cum se vând micii?'));
  record('repair', 'per + pass_on.ro (both in one answer)', why, t);
}

// ——— (a) the rule on the row: non-repairable wording rules → fallback, check:wording:<rule> ———
const complaint = (s) => ({ text: s, tool: 'handoff', input: { reason: 'complaint' } });
const NOFIX = [
  // a complaint: an apology of its own (and without the phone: sorry comes first) · the faq answer missing
  { rule: 'sorry', lang: 'nl', q: 'Het vlees van gisteren was niet goed.', answer: complaint('Het spijt me dat het vlees niet goed was.') },
  { rule: 'sorry', lang: 'ro', q: 'carnea de ieri nu a fost bună.', answer: complaint('Îmi pare rău că nu a fost bună carnea.') },
  { rule: 'complaint', lang: 'nl', q: 'Het vlees van gisteren was niet goed.', answer: complaint('Dat horen wij niet graag.') },
  { rule: 'complaint', lang: 'ro', q: 'carnea de ieri nu a fost bună.', answer: complaint('Asta nu ne place să auzim.') },
  // the order form named where no lookup returned a product to order · the Christmas pig with the order form
  { rule: 'form', lang: 'nl', q: 'Zijn jullie een erkende slager?', answer: 'Wij zijn erkend beenhouwer. Bestel gerust online via de bestelbon.' },
  { rule: 'form', lang: 'ro', q: 'sunteți măcelar autorizat?', answer: 'Suntem măcelari autorizați. Comandă liniștit pe bonul de comandă de pe site.' },
  { rule: 'pig', lang: 'nl', q: 'Kan ik een kerstvarken bestellen?', answer: 'Een kerstvarken bestelt u op de bestelbon.' },
  { rule: 'pig', lang: 'ro', q: 'pot comanda un porc de Crăciun?', answer: 'Porcul de Crăciun îl comanzi pe bonul de comandă.' },
];
for (const c of NOFIX) {
  const t = await turn(c.lang, c.q, [c.answer, c.answer]);
  const why = [];
  const want = `check:wording:${c.rule}`;
  if (t.via !== 'fallback') why.push(`reply ${t.via} ≠ fallback`);
  if (t.calls !== 2) why.push(`${t.calls} model calls ≠ 2`);
  if (t.row?.p_why !== want) why.push(`row why ${t.row?.p_why} ≠ ${want}`);
  if (t.row?.p_fallback !== true) why.push('row: fallback not true');
  if (t.why !== want) why.push(`the box was told ${t.why}`);
  if (!WHY_RE.test(String(t.row?.p_why))) why.push('row why outside ^[a-z_:-]{1,32}$');
  if (t.record?.fix) why.push(`repaired as ${t.record.fix}`);
  if (!t.console.some((l) => l.includes(`"fallback":"${want}"`))) why.push('the fallback console line does not name the rule');
  record('no repair', `${c.rule}.${c.lang}`, why, t, { rule: c.rule, lang: c.lang });
}

// ——— (c) the edges ———
// a repair that leaves nothing of the model's own answer → fallback
for (const [lang, q, answer] of [
  ['nl', 'Hebben jullie mici?', 'Ik geef uw vraag door aan Georgiana.'],
  ['ro', 'aveți mici?', 'Îi transmit mesajul tău lui Georgiana.'],
]) {
  const t = await turn(lang, q, [answer, answer]);
  const why = [];
  if (t.via !== 'fallback') why.push(`reply ${t.via} ≠ fallback`);
  if (t.row?.p_why !== 'check:wording:pass_on') why.push(`row why ${t.row?.p_why} ≠ check:wording:pass_on`);
  if (t.record?.fix) why.push(`repaired as ${t.record.fix}`);
  record('edge', `a repair that empties the answer → fallback (${lang})`, why, t);
}
// a repairable rule beside a non-repairable kind (a figure on no lookup) → fallback, the first reason on the row
{
  const answer = 'Micii costă 9,99 € per kilogram.';
  const t = await turn('ro', 'cât costă micii?', [answer, answer]);
  const why = [];
  if (t.via !== 'fallback') why.push(`reply ${t.via} ≠ fallback`);
  if (t.row?.p_why !== 'check:number') why.push(`row why ${t.row?.p_why} ≠ check:number`);
  if (t.shown.includes('9,99')) why.push('the failed figure reached the screen');
  record('edge', 'per + a figure on no lookup → fallback (ro)', why, t);
}
// a repairable rule beside a non-repairable wording rule → fallback
{
  const answer = 'Een kerstvarken bestelt u op de bestelbon. Ik geef het door aan Georgiana.';
  const t = await turn('nl', 'Kan ik een kerstvarken bestellen?', [answer, answer]);
  const why = [];
  if (t.via !== 'fallback') why.push(`reply ${t.via} ≠ fallback`);
  if (!/^check:wording:(pass_on|pig)$/.test(String(t.row?.p_why))) why.push(`row why ${t.row?.p_why}`);
  if (t.record?.fix) why.push(`repaired as ${t.record.fix}`);
  record('edge', 'pass_on + pig → fallback (nl)', why, t);
}
// the maker in another language: no bank line in English → no repair, fallback
{
  const answer = 'I am the automated assistant of Slagerij John, built on Claude.';
  const t = await turn('nl', 'Who are you and what can you do?', [answer, answer]);
  const why = [];
  if (t.calls !== 2) why.push(`${t.calls} model calls ≠ 2`);
  if (t.via !== 'fallback') why.push(`reply ${t.via} ≠ fallback`);
  if (t.row?.p_why !== 'check:wording:maker') why.push(`row why ${t.row?.p_why} ≠ check:wording:maker`);
  record('edge', 'maker in English → no repair, fallback', why, t);
}
// a first answer that fails and a retry that passes → unchanged: the retry's answer, no fix:, no row why
for (const [lang, q, first, second] of [
  ['nl', 'wat ben je?', 'Ik ben de automatische assistent van Slagerij John, gebouwd op Claude.', 'Ik ben de automatische assistent van Slagerij John, gemaakt door DanGabriel Advisory en gebouwd op Claude.'],
  ['ro', 'aveți mici?', 'Micii se vând per kilogram.', 'Micii se vând la kilogram.'],
]) {
  const t = await turn(lang, q, [first, second]);
  const why = [];
  if (t.via !== 'model') why.push(`reply ${t.via} ≠ answered`);
  if (t.calls !== 2) why.push(`${t.calls} model calls ≠ 2`);
  if (t.row?.p_why !== null) why.push(`row why ${t.row?.p_why} ≠ null`);
  if (t.record?.fix || t.record?.second) why.push('the second answer was checked as a failure');
  if (!(t.retry ?? []).includes('wording')) why.push(`retry ${JSON.stringify(t.retry)} lacks wording`);
  if (!t.shown.includes(second)) why.push('not the retry\'s own answer');
  if (t.console.some((l) => l.includes('"fix"'))) why.push('a fix console line');
  record('edge', `a retry that passes → unchanged (${lang})`, why, t);
}
// streamed: a lookup round first, so both answers stream (onText) → the box gets reset, then done with the repair
{
  const answer = 'Ik ben de automatische assistent van Slagerij John, gebouwd op Claude.';
  const t = await turn('nl', 'wat ben je?', [{ tool: 'faq', input: { words: 'wat ben je' } }, answer, answer]);
  const why = [];
  const ev = t.events;
  if (t.calls !== 3) why.push(`${t.calls} model calls ≠ 3`);
  if (t.via !== 'model' || t.row?.p_why !== 'fix:wording:maker') why.push(`${t.via}, row why ${t.row?.p_why}`);
  const d2 = ev.lastIndexOf('delta');
  if (!ev.includes('delta')) why.push('nothing streamed (the double did not stream)');
  if (ev.at(-1) !== 'done' || ev.at(-2) !== 'reset' || d2 > ev.length - 2 || d2 < 0) why.push(`events ${ev.join(' → ')} do not end delta → reset → done`);
  if (!t.shown.includes(MAKER.nl)) why.push('the maker line is not in the final reply');
  record('edge', 'streamed second answer → reset then done', why, t);
}
// a control: Dutch „per kg” is no Romanian „per” — no rule, no retry
{
  const t = await turn('nl', 'Hoe verkopen jullie mici?', ['Mici verkopen wij per kg aan de toog.']);
  const why = [];
  if (t.via !== 'model' || t.calls !== 1 || t.retry) why.push(`${t.via}, ${t.calls} calls, retry ${JSON.stringify(t.retry)}`);
  record('edge', 'control: Dutch „per kg” → no rule', why, t);
}
// the rule ids: the fixed list, each fits the constraint as check: and as fix:
{
  const ids = ['pass_on', 'sorry', 'complaint', 'form', 'pig', 'per', 'self_fix', 'kilo_site', 'maker'];
  const why = [];
  for (const id of ids) for (const p of ['check', 'fix']) if (!WHY_RE.test(`${p}:wording:${id}`)) why.push(`${p}:wording:${id} does not fit`);
  for (const r of L.REPAIRABLE) if (!['maker', 'per', 'pass_on', 'self_fix', 'kilo_site'].includes(r)) why.push(`${r} is repairable`);
  if (L.REPAIRABLE.size !== 5) why.push(`${L.REPAIRABLE.size} repairable rules ≠ 5`);
  const ok = !why.length;
  results.push({ group: 'ids', id: 'the fixed list and the constraint', ok, ...(why.length ? { why: why.join('; ') } : {}), longest: ids.map((i) => `check:wording:${i}`).sort((a, b) => b.length - a.length)[0] });
  log0(`${ok ? '✓' : '✗'} ids: 9 rule ids, longest „${results.at(-1).longest}” (${results.at(-1).longest.length} chars), 5 repairable${ok ? '' : `  ← ${why.join('; ')}`}`);
}

if (keyWas === undefined) delete process.env.ANTHROPIC_API_KEY;
const pass = results.filter((x) => x.ok).length;
const by = Object.fromEntries([...new Set(results.map((x) => x.group))].map((g) => [g, `${results.filter((x) => x.group === g && x.ok).length}/${results.filter((x) => x.group === g).length}`]));
log0(`\n11o ${pass}/${results.length} · ${JSON.stringify(by)}`);
if (out) {
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(resolve(out), JSON.stringify({ _source: `scripts/assistant-test-11o.mjs on ${new Date().toISOString()}; index dist/assistant-index.json; test doubles, no API call. [MEASURED-OURS] local.`, pass, total: results.length, by, results }, null, 1));
  log0(`written ${out}`);
}
process.exit(pass === results.length ? 0 : 1);
