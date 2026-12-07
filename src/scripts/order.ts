// The bestelbon's live layer (stage 5, OrderForm.astro). Without it the form still posts; with it:
// −/+ steppers per product · day and time chips from hours.json / delivery.json (no closed hours, no past days) · the
// free request list · the slip and the WhatsApp text, recomputed on every change · the delivery quote · the details
// remembered on this device (localStorage, nothing sent anywhere — order-flow §3) · the send as JSON with the same
// reference the WhatsApp text quotes. Every rule is src/lib/order-core.js — the same code the server runs.
// Stage 7: ?menu=<param> shows that seasonal menu's section on top; once a row of it is chosen, the days are the menu's
// own (menus.json `pickup`) and the WhatsApp text opens with the menu's §5.10 message.
// Row 18: ?product=<id> (a „Bestel” card on /producten) starts that row at its minimum quantity. Row 18b: it opens the
// board fold the row sits in; the kg / stuk steppers show their reading („300 g”, „2 stuks”, D-48). Row 21 (D-50 (2)):
// a kg row from 3 kg shows the volume-discount note under it — words only, nothing computed, the slip unchanged.
// Row 22 (D-50 (3)): &q=<quantity> from the product sheet starts the row at that quantity.
import { readOrder, daysFor, dayLabel, money, qtyLabel, waText, newRef, qtyRule, snapQty, toMin, menuOf, menuOpen, totalLabel } from '../lib/order-core.js';

type Unit = 'kg' | 'pers' | 'colli' | 'stuk' | 'liter' | 'portie';
interface Item { id: string; category: string; name: Partial<Record<'nl' | 'ro', string>>; alias?: { ro: string }; unit: Unit; price: number | null; priceFrom?: boolean; priceInStore?: boolean; min?: number; step?: number }
interface Data {
  locale: 'nl' | 'ro';
  items: Item[];
  delivery: { pickup: { leadDays: number; cutoff: string | null; stepMin: number; horizonDays: number }; [k: string]: unknown };
  menus: { menus: { id: string; param: string; deadline: string | null; [k: string]: unknown }[] };
  qtyUnit: Record<Unit, string>;
  t: {
    slip: { pickup: string; delivery: string; pay: string; payDelivery: string; whenPending: string; total: string; priceTbc: string; inStore: string; inStoreNote: string; empty: string; fee: Record<string, string> };
    when: { none: string };
    send: { sending: string; submit: string };
    done: { error: string; fix: string };
    details: { required: string };
    errors: { name: string; phone: string; email: string; address: string; items: string; when: string };
    assist: { filled: string; missing: string };
  };
  discountNote: string;
}

const form = document.querySelector<HTMLFormElement>('[data-order]');
const dataEl = document.getElementById('order-data');
const hoursEl = document.getElementById('hours');
if (form && dataEl && hoursEl) init(form, JSON.parse(dataEl.textContent ?? '{}') as Data, JSON.parse(hoursEl.textContent ?? '{}'));

function init(form: HTMLFormElement, d: Data, hours: unknown) {
  const { locale, t } = d;
  const products = { items: d.items };
  const data = { products, hours, delivery: d.delivery, menus: d.menus };
  const ref = newRef();
  const $ = <T extends Element = HTMLElement>(s: string, root: ParentNode = form) => root.querySelector<T>(s);
  const $$ = <T extends Element = HTMLElement>(s: string, root: ParentNode = form) => [...root.querySelectorAll<T>(s)];
  const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement | null;
  const byId = new Map(d.items.map((p) => [p.id, p]));
  const state = { date: '', time: '', requests: [] as string[] };
  // the script checks the fields itself (same rules as the server, the lexicon §5.20 error line under the field);
  // without it the browser's own required/pattern checks stay in force
  form.noValidate = true;

  // ── the seasonal menu asked for in the address (?menu=eindejaar): its section shows on top; past its deadline
  //    (menus.json, once FACTS.md has it) the rows give way to the closed line ──
  const wanted = new URLSearchParams(location.search).get('menu');
  const wantedMenu = d.menus.menus.find((m) => m.param === wanted);
  const menuBox = wantedMenu ? $(`[data-season="${wantedMenu.param}"]`) : null;
  if (wantedMenu && menuBox) {
    menuBox.hidden = false;
    if (!menuOpen(wantedMenu)) {
      for (const el of $$('.ocat__list, .ocat__sub', menuBox)) el.remove();
      $('[data-season-note]', menuBox)!.hidden = true;
      $('[data-season-closed]', menuBox)!.hidden = false;
    }
  }

  // ── steppers ──
  for (const box of $$('.qty')) {
    const input = $<HTMLInputElement>('.qty__in', box)!;
    const p = byId.get(input.name.slice(2));
    if (!p) continue;
    const r = qtyRule(p);
    box.classList.add('is-live');
    for (const b of $$<HTMLButtonElement>('.qty__b', box)) {
      b.hidden = false;
      b.addEventListener('click', () => {
        const v = Number(input.value) || 0;
        const up = b.dataset.step === '1';
        const next = up ? (v < r.min ? r.min : Math.min(r.max, v + r.step)) : v - r.step < r.min ? 0 : v - r.step;
        input.value = String(+next.toFixed(2));
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }
    // a typed amount snaps to the rule when the field is left (1,25 kg → 1,3 kg; 1 pers. gourmet → 2); to the gram (D-48)
    input.addEventListener('change', () => {
      const v = Number(input.value.replace(',', '.')) || 0;
      input.value = v <= 0 ? '0' : String(+Math.min(r.max, Math.max(r.min, Math.round(v / r.step) * r.step)).toFixed(3));
      update();
    });
  }

  // ── day and time chips (the no-script date field and time list leave the form) ──
  $('[data-when-fallback]')?.remove();
  const daysBox = $('[data-days]')!;
  const timesBox = $('[data-times]')!;
  daysBox.hidden = false;
  const method = () => (field('method') as unknown as RadioNodeList).value === 'delivery' ? 'delivery' : 'pickup';
  let days: { date: string; times: string[] }[] = [];

  const chip = (name: string, value: string, label: string, sub: string, checked: boolean) => {
    const id = `${name}-${value.replace(/\W/g, '')}`;
    const input = Object.assign(document.createElement('input'), { type: 'radio', name: `${name}-chip`, id, value, checked });
    const l = Object.assign(document.createElement('label'), { htmlFor: id, textContent: label });
    if (sub) {
      const s = document.createElement('span');
      s.textContent = sub;
      s.style.cssText = 'font-size:10px;font-weight:500;opacity:.75';
      l.append(s);
    }
    return [input, l];
  };

  /** „tot 13:00” / „vanaf 13:00” under a pickup day whose hours are short (lexicon §5.4 words) */
  const daySub = (times: string[]) => {
    if (method() === 'delivery' || !times.length) return '';
    const step = d.delivery.pickup.stepMin;
    const close = toMin(times[times.length - 1]) + step;
    if (toMin(times[0]) >= 10 * 60) return locale === 'ro' ? `de la ${times[0]}` : `vanaf ${times[0]}`;
    if (close <= 16 * 60) return `${locale === 'ro' ? 'până la' : 'tot'} ${String(Math.floor(close / 60)).padStart(2, '0')}:${String(close % 60).padStart(2, '0')}`;
    return '';
  };

  const items = () => Object.fromEntries($$<HTMLInputElement>('.qty__in').map((f) => [f.name.slice(2), f.value]));
  let menuId = '';
  function renderDays() {
    const m = menuOf(items(), d.menus);
    menuId = m?.id ?? '';
    days = daysFor(method(), hours, d.delivery, undefined, m);
    if (!days.some((x) => x.date === state.date)) state.date = '';
    daysBox.replaceChildren(...days.flatMap((x) => chip('date', x.date, dayLabel(x.date, locale, 'chip'), daySub(x.times), x.date === state.date)));
    renderTimes();
  }
  function renderTimes() {
    const day = days.find((x) => x.date === state.date);
    if (!day) {
      state.time = '';
      timesBox.hidden = true;
      timesBox.replaceChildren();
      return;
    }
    if (!day.times.includes(state.time)) state.time = '';
    timesBox.hidden = false;
    timesBox.replaceChildren(...day.times.flatMap((x) => chip('time', x, x, '', x === state.time)));
  }
  daysBox.addEventListener('change', (e) => {
    state.date = (e.target as HTMLInputElement).value;
    daysBox.removeAttribute('aria-invalid');
    renderTimes();
    update();
  });
  timesBox.addEventListener('change', (e) => {
    state.time = (e.target as HTMLInputElement).value;
    timesBox.removeAttribute('aria-invalid');
    $('[data-err="when"]')?.remove();
    update();
  });

  // ── pickup or delivery ──
  const addressFields = ['street', 'nr', 'postcode', 'place'];
  const syncMethod = () => {
    for (const n of addressFields) field(n)!.required = method() === 'delivery';
    renderDays();
  };
  for (const r of $$<HTMLInputElement>('input[name="method"]')) r.addEventListener('change', () => { syncMethod(); update(); });

  // ── a menu row chosen: pickup only (lexicon §5.22, 08.10 17:50) — the delivery card leaves, the menu's line shows,
  //    a delivery already chosen turns into pickup; the server refuses a menu order for delivery all the same ──
  const methodBox = $('.om')!;
  const syncMenu = (id: string) => {
    methodBox.classList.toggle('is-menu', !!id);
    for (const el of $$('[data-delivery]', methodBox)) el.hidden = !!id;
    for (const el of $$<HTMLElement>('[data-season-pickup]', methodBox)) el.hidden = el.dataset.seasonPickup !== id;
    if (id && method() === 'delivery') {
      $<HTMLInputElement>('#m-pickup')!.checked = true;
      for (const n of addressFields) field(n)!.required = false;
    }
  };

  // ── free requests: one line each, listed under the field (the no-script textarea becomes their carrier) ──
  const reqArea = $<HTMLTextAreaElement>('[data-requests]')!;
  reqArea.closest('label')!.hidden = true;
  const reqAdd = $('[data-request-add]')!;
  const reqInput = $<HTMLInputElement>('[data-request-input]')!;
  const reqList = $('[data-request-list]')!;
  const reqTpl = $<HTMLTemplateElement>('[data-request-tpl]')!;
  reqAdd.hidden = false;
  const renderRequests = () => {
    reqArea.value = state.requests.join('\n');
    reqList.hidden = !state.requests.length;
    reqList.replaceChildren(
      ...state.requests.map((r, i) => {
        const li = reqTpl.content.firstElementChild!.cloneNode(true) as HTMLLIElement;
        li.querySelector('span')!.textContent = r;
        li.querySelector('button')!.addEventListener('click', () => {
          state.requests.splice(i, 1);
          renderRequests();
          update();
          reqInput.focus();
        });
        return li;
      }),
    );
  };
  const addRequest = () => {
    const v = reqInput.value.trim();
    if (!v) return;
    state.requests.push(v.slice(0, 200));
    reqInput.value = '';
    renderRequests();
    update();
  };
  $('[data-request-button]')!.addEventListener('click', addRequest);
  reqInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addRequest();
    }
  });

  // ── details remembered on this device ──
  const KEY = 'sj-bestelbon';
  const remembered = $$<HTMLInputElement>('[data-remember]');
  const rememberBox = $('[data-remember-box]')!;
  const rememberCheck = $<HTMLInputElement>('[data-remember-check]')!;
  rememberBox.hidden = false;
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (saved) for (const f of remembered) if (!f.value && typeof saved[f.name] === 'string') f.value = saved[f.name];
  } catch {}
  const remember = () => {
    try {
      if (rememberCheck.checked) localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(remembered.map((f) => [f.name, f.value.trim()]))));
      else localStorage.removeItem(KEY);
    } catch {}
  };

  // ── the order as the script sees it ──
  const input = () => ({
    lang: locale,
    ref,
    method: method(),
    date: state.date,
    time: state.time,
    items: items(),
    requests: state.requests,
    name: field('name')!.value,
    phone: field('phone')!.value,
    email: field('email')!.value,
    remarks: (form.elements.namedItem('remarks') as HTMLTextAreaElement).value,
    address: Object.fromEntries(addressFields.map((n) => [n, field(n)!.value])),
    website: field('website')!.value,
    // row 12d: „Geen vraag om een beoordeling” ticked → the record keeps noReview (order-core.js readOrder)
    noReview: field('noReview')!.checked,
  });

  // ── the slip, the WhatsApp text ──
  const slipLines = document.querySelector('[data-slip-lines]')!;
  const slipMethod = document.querySelector('[data-slip-method]')!;
  const slipWhen = document.querySelector('[data-slip-when]')!;
  const slipFeeL = document.querySelector<HTMLElement>('[data-slip-fee-label]')!;
  const slipFee = document.querySelector<HTMLElement>('[data-slip-fee]')!;
  const slipTotal = document.querySelector('[data-slip-total]')!;
  const slipInStore = document.querySelector<HTMLElement>('[data-slip-instore]')!;
  const slipPay = document.querySelector('[data-slip-pay]')!;
  document.querySelector('[data-slip-ref]')!.textContent = ref;
  const wa = document.querySelector<HTMLAnchorElement>('[data-wa]')!;
  const waPreview = document.querySelector('[data-wa-preview]')!;
  const span = (text: string) => Object.assign(document.createElement('span'), { textContent: text });

  function update() {
    const { order } = readOrder(input(), data);
    // a menu row chosen or dropped: the day list changes to (or back from) the menu's own days
    if ((order.menu?.id ?? '') !== menuId) {
      syncMenu(order.menu?.id ?? '');
      renderDays();
      return update();
    }
    for (const row of $$('.oi')) {
      const qtyIn = $<HTMLInputElement>('.qty__in', row)!;
      const q = Number(qtyIn.value) || 0;
      row.classList.toggle('is-on', q > 0);
      // row 18b (D-48): the stepper's reading over the kg / stuk field — „300 g”, „1,2 kg”, „2 stuks” — while it is not
      // being typed in (CSS); the field itself stays the number in kg or pieces
      const unit = byId.get(qtyIn.name.slice(2))!.unit;
      const reading = $('.qty__r', row);
      if (reading) reading.textContent = q > 0 ? qtyLabel(q, unit, locale) : '';
      // row 21 (lexicon §5.19 „23.10”): the volume-discount note under a kg row from 3 kg, made once, then shown or hidden
      if (unit === 'kg') {
        let note = $('.oi__disc', row);
        if (q >= 3 && !note) row.append((note = Object.assign(document.createElement('p'), { className: 'oi__disc', textContent: d.discountNote })));
        if (note) note.hidden = q < 3;
      }
    }
    const rows = [
      ...order.lines.flatMap((l: { qty: number; unit: Unit; name: string; sum: number | null; inStore: boolean }) => [span(`${qtyLabel(l.qty, l.unit, locale)} ${l.name}`), span(l.inStore ? t.slip.inStore : l.sum === null ? t.slip.priceTbc : money(l.sum, locale, true))]),
      ...order.requests.flatMap((r: string) => [span(`„${r}”`), span(t.slip.priceTbc)]),
    ];
    if (rows.length) slipLines.replaceChildren(...rows);
    else slipLines.replaceChildren(Object.assign(document.createElement('p'), { className: 'slip__empty', textContent: t.slip.empty }));

    const delivery = order.method === 'delivery';
    slipMethod.textContent = delivery ? t.slip.delivery : t.slip.pickup;
    slipWhen.textContent = order.date && order.time ? `${dayLabel(order.date, locale, 'long')}, ${order.time}` : t.slip.whenPending;
    slipFeeL.hidden = slipFee.hidden = !delivery;
    slipPay.textContent = delivery ? t.slip.payDelivery : t.slip.pay;
    if (delivery) slipFee.textContent = t.slip.fee[order.quote?.status ?? 'unknown'];
    slipTotal.textContent = totalLabel(order, { tbc: t.slip.priceTbc, inStore: t.slip.inStore });
    slipInStore.hidden = !order.inStore;

    const text = waText({ ...order, date: state.date, time: state.time });
    waPreview.textContent = text;
    wa.href = `/wa?src=${locale === 'ro' ? 'ro-comanda' : 'bestelbon'}&text=${encodeURIComponent(text)}`;
  }

  // ── the send ──
  const status = document.querySelector<HTMLElement>('[data-status]')!;
  const submit = document.querySelector<HTMLButtonElement>('[data-submit]')!;
  const clearErrors = () => {
    for (const f of $$('[aria-invalid="true"]')) f.removeAttribute('aria-invalid');
    for (const e of $$('.field__err')) e.remove();
    status.textContent = '';
  };
  // one line per thing to fix: the four address fields share one („Vul het adres volledig in.”), as do day and time
  const errLine = (key: string, text: string, tag = 'span') => {
    const el = Object.assign(document.createElement(tag), { className: 'field__err', textContent: text });
    el.dataset.err = key;
    return el;
  };
  const showErrors = (errors: string[]) => {
    clearErrors();
    let first: HTMLElement | null = null;
    for (const e of errors) {
      if (e === 'date' || e === 'time') {
        const box = e === 'time' && state.date ? timesBox : daysBox;
        box.setAttribute('aria-invalid', 'true');
        if (!$('[data-err="when"]')) timesBox.after(errLine('when', t.errors.when, 'p'));
        first ??= box;
        continue;
      }
      if (e === 'items') {
        const title = document.getElementById('os-products')!;
        title.after(errLine('items', t.errors.items, 'p'));
        first ??= title;
        continue;
      }
      // the server refused delivery for a menu order (the page normally prevents it): the menu's pickup line is the reason
      if (e === 'method') {
        const line = $<HTMLElement>('[data-season-pickup]:not([hidden])');
        first ??= line ?? methodBox;
        continue;
      }
      const f = field(e);
      if (!f) continue;
      f.setAttribute('aria-invalid', 'true');
      const address = addressFields.includes(e);
      if (!address || !$('[data-err="address"]')) {
        const key = address ? 'address' : e;
        f.after(errLine(key, (t.errors as Record<string, string>)[key] ?? t.details.required));
      }
      first ??= f;
    }
    status.textContent = t.done.fix;
    first?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    if (first instanceof HTMLInputElement) first.focus({ preventScroll: true });
  };

  form.addEventListener('input', (e) => {
    const f = e.target as HTMLElement;
    if (f.getAttribute('aria-invalid') === 'true') {
      f.removeAttribute('aria-invalid');
      f.nextElementSibling?.classList.contains('field__err') && f.nextElementSibling.remove();
      if (addressFields.some((n) => field(n)?.getAttribute('aria-invalid') === 'true') === false) $('[data-err="address"]')?.remove();
    }
    if (f.matches('.qty__in, [data-requests]')) $('[data-err="items"]')?.remove();
    update();
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (submit.getAttribute('aria-busy') === 'true') return;
    const body = input();
    const { errors } = readOrder(body, data);
    if (errors.length) return showErrors(errors);
    clearErrors();
    submit.setAttribute('aria-busy', 'true');
    submit.textContent = t.send.sending;
    try {
      const r = await fetch(form.action, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) });
      const res = await r.json().catch(() => ({ ok: false, errors: ['send'] }));
      if (res.ok) {
        remember();
        // the dry-run line never shows off the dev machine, whatever the server says
        done(res.ref ?? ref, !!res.dryRun && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname));
        return;
      }
      if (r.status === 422 && Array.isArray(res.errors)) showErrors(res.errors);
      else status.textContent = t.done.error;
    } catch {
      status.textContent = t.done.error;
    } finally {
      submit.removeAttribute('aria-busy');
      submit.textContent = t.send.submit;
    }
  });

  function done(r: string, dry: boolean) {
    const panel = document.querySelector<HTMLElement>('[data-done]')!;
    panel.querySelector('[data-done-ref]')!.textContent = r;
    panel.querySelector<HTMLElement>('[data-done-ref-row]')!.hidden = false;
    const dryEl = panel.querySelector<HTMLElement>('[data-done-dry]')!;
    dryEl.hidden = !dry;
    dryEl.textContent = dry ? '(dry run: nothing was sent — see the dev-server terminal)' : '';
    form.hidden = true;
    panel.classList.add('is-on');
    panel.scrollIntoView({ block: 'start' });
    panel.focus();
  }

  // landing back from the no-script send (?ref=… #bedankt)
  const back = new URLSearchParams(location.search).get('ref');
  if (back && location.hash === '#bedankt') {
    const panel = document.querySelector<HTMLElement>('[data-done]')!;
    panel.querySelector('[data-done-ref]')!.textContent = back;
    panel.querySelector<HTMLElement>('[data-done-ref-row]')!.hidden = false;
  }

  // row 18 (lexicon §5.19 20.10): a card's „Bestel” on /producten = ?product=<id>#n-<id>. The anchor brings the row into
  // view without this script; with it the row's quantity starts at its minimum (1, or the row's `min`) and, once the page
  // has loaded (the browser's own jump to the anchor resets the focus), the row is put in place under the sign and its
  // „+” takes the focus — a button, so no phone keyboard opens. A quantity the browser restored is kept.
  // Row 18b (D-47): a board row sits folded in „Meer rund / varken” — the fold opens first.
  // Row 22 (D-50 (3)): the product sheet on /producten sends its stepper's quantity along (&q=0.3) — the row starts
  // there, snapped to the row's rule (snapQty); no q, or one that is not a quantity = the minimum as before.
  const params = new URLSearchParams(location.search);
  const asked = byId.get(params.get('product') ?? '');
  const askedQty = asked && field(`q-${asked.id}`);
  const fold = askedQty ? askedQty.closest('details') : null;
  if (fold) fold.open = true;
  if (asked && askedQty && !(Number(askedQty.value) > 0)) {
    askedQty.value = String(snapQty(asked, params.get('q')) || qtyRule(asked).min);
    const land = () => setTimeout(() => {
      document.getElementById(`n-${asked.id}`)?.scrollIntoView({ block: 'start', behavior: 'instant' });
      askedQty.closest('.oi')?.querySelector<HTMLButtonElement>('.qty__b--more')?.focus({ preventScroll: true });
    });
    if (document.readyState === 'complete') land();
    else addEventListener('load', land, { once: true });
  }

  // row 11b — opened from the assistant: ?add=<id>:<qty>,…&day=YYYY-MM-DD&mode=pickup|delivery (lib/assistant/order.js
  // formHref; a menu order opens with menu=… first, OrderForm.season.js shows its section). Ids and numbers only: an
  // id that is no row of this page is named in the notice and never added; each quantity goes through snapQty; a day or
  // a method that does not fit is dropped and the customer picks; the hour is never set. One notice above the slip
  // (lexicon §5.34); the open counts as `qa-order` (docs/assistant.md §10.4: POST /wa?src=qa-order, no text, skipped
  // under automation like the page beacon). Without ?add the page is as before.
  const qa = params.get('add');
  let qaDay = '';
  let qaNote: HTMLElement | null = null;
  if (qa !== null) {
    const missing: string[] = [];
    let added = 0;
    for (const part of qa.split(',').slice(0, 40)) {
      const m = /^([a-z0-9-]{1,60}):(\d{1,3}(?:\.\d{1,3})?)$/.exec(part.trim());
      if (!m) continue;
      const p = byId.get(m[1]);
      const f = p ? field(`q-${p.id}`) : null;
      if (!p || !f) {
        if (!missing.includes(m[1])) missing.push(m[1]);
        continue;
      }
      const q = snapQty(p, m[2]);
      if (!q) continue;
      f.value = String(q);
      const fold = f.closest('details');
      if (fold) fold.open = true;
      added++;
    }
    const mode = params.get('mode');
    if (mode === 'pickup' || mode === 'delivery') {
      const r = $<HTMLInputElement>(mode === 'delivery' ? '#m-delivery' : '#m-pickup');
      if (r) r.checked = true;
    }
    const day = params.get('day') ?? '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(day)) qaDay = day;
    qaNote = document.querySelector<HTMLElement>('[data-assist]');
    if (qaNote && (added || missing.length)) {
      qaNote.textContent = [added ? t.assist.filled : '', missing.length ? t.assist.missing.replace('{list}', missing.join(', ')) : ''].filter(Boolean).join(' ');
      qaNote.hidden = false;
    } else qaNote = null;
    if (added && !navigator.webdriver) navigator.sendBeacon?.('/wa?src=qa-order');
  }

  syncMethod();
  // the assistant's day, once the method (and a menu's own days) is known — only a day the chips offer
  if (qaDay && days.some((x) => x.date === qaDay)) {
    state.date = qaDay;
    renderDays();
  }
  update();
  if (qaNote) {
    const note = qaNote;
    const land = () => {
      if (note.getBoundingClientRect().top > innerHeight - 80) note.scrollIntoView({ block: 'center', behavior: 'instant' });
    };
    if (document.readyState === 'complete') land();
    else addEventListener('load', land, { once: true });
  }
}
