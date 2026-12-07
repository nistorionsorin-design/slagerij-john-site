// /bestellen (stage 5) — the bestelbon, docs/order-flow.md; canvas board Bestellen (mobile 390), desktop derived (D-30).
// Strings: lexicon §5.20 (07.10 17:40), one line per key in this order, swapped 1:1; §5.3 / §5.5 / §5.15 / §5.18 / §5.19
// where §5.20 points to them. Left visible until FACTS.md has the value: [BETALING] (D6) and [PRIJS].
// /ro/comanda (stage 9) = `bestellenRo`, lexicon §6 „Comandă” (+ §6 „Sărbători” for the menu lines), same keys.

export const bestellenNl = {
  /** meta: §5.20 (60 / 144) */
  title: 'Bestellen – afhalen of levering in Zwevezele | Slagerij John',
  description: "Bestel online bij Slagerij John: vers vlees, colli's, gourmet, tapas en meer. Afhalen in de winkel of levering aan huis, op het uur dat u kiest.",

  /** §5.15 footer column head „Bestellen” = the page's name */
  eyebrow: 'Bestellen',
  /** §5.20 head */
  h1: 'Bestel zoals aan de toog.',
  lead: 'Kies uw producten, kies een dag en een uur, betaal bij afhaling of levering. Geen account nodig.',

  /** pickup / delivery choice (order-flow §2.1), §5.20 method: pickup + pickupSub = §5.5, deliverySub = §5.5 delivery
   *  rule (D6); the legend is for screen readers (the board shows two cards) */
  method: {
    legend: 'Afhalen of leveren?',
    pickup: 'Afhalen in de winkel, op het uur dat u kiest.',
    pickupSub: 'Geen minimumbestelling bij afhaling.',
    delivery: 'Levering aan huis',
    deliverySub: 'Gratis levering tot 10 km vanaf €50; tot 20 km vanaf €100; daarbuiten €1 per km. Levering maandag tot zaterdag vanaf 18:00.',
  },

  /** step 1: §5.20 */
  products: {
    eyebrow: '1 · Producten',
    title: 'Wat mag het zijn?',
    /** the jump pills = products.json category names + this one for the per-kg group */
    kgGroup: 'Vers vlees per kg',
    less: 'Minder', // aria
    more: 'Meer', // aria
    qty: 'Aantal', // the number field's label (screen readers)
    /** row 18b (D-47, lexicon §5.19 „20.10 12:5x — the counter board”): the fold's summary per category (the count is
     *  the live number of board rows); the sub-headings inside a fold = products.json `categories[].groups` (row 21).
     *  Row 21: the three new folds = §5.19 „23.10”; kip, lam and roemeens = Dan 23.10 („use the proposed fold labels”,
     *  the „Meer rund” pattern; not in the lexicon yet) */
    more_rund: 'Meer rund',
    more_varken: 'Meer varken',
    more_kip: 'Meer kip & kalkoen',
    more_lam: 'Meer lam',
    more_bereidingen: 'Meer bereidingen',
    more_marinades: 'Meer marinades',
    more_charcuterie: 'Meer charcuterie',
    more_roemeens: 'Meer Roemeense specialiteiten',
  },

  /** stage 7: the menu section on top when the bestelbon opens with ?menu=eindejaar (lexicon §5.22 „menus.json”).
   *  The section's title = menus.json `name`. [UUR] / [DATUM] are swapped for menus.json's values once they are set;
   *  `closed` replaces the rows once the deadline (FACTS.md) has passed. */
  menu: {
    note: 'Afhalen op 24 of 31 december, van [UUR] tot [UUR]. Bestellen tot [DATUM]. Met een voorschot, in de winkel of via overschrijving.', // row 15, §5.30 deposit
    closed: 'De besteltermijn voor het eindejaarsmenu is verstreken. Bel ons, dan kijken wij wat kan.',
  },

  /** row 11b (lexicon §5.34): above the slip, once, when the page opens from the assistant (?add=…); {list} = the ids
   *  the page did not find, as they stand in the address */
  assist: {
    filled: 'Ingevuld door de assistent. Kijk uw bestelling na en kies het uur.',
    missing: 'Niet gevonden en niet toegevoegd: {list}.',
  },

  /** free request (order-flow §2.3): §5.20 */
  request: {
    title: 'Niet gevonden wat u zoekt?',
    intro: 'Schrijf het hier; wij bekijken wat mogelijk is.',
    label: 'Product of aanvraag',
    add: 'Voeg toe aan de bestelling',
    remove: 'Verwijder',
  },

  /** step 2: §5.20; `noteDelivery` replaces `note` when delivering (= §5.5, D6) */
  when: {
    eyebrow: '2 · Wanneer',
    titlePickup: 'Wanneer haalt u af?',
    titleDelivery: 'Wanneer leveren wij?',
    day: 'Dag',
    time: 'Uur',
    note: 'Alleen uren waarop de winkel open is.',
    noteDelivery: 'Levering maandag tot zaterdag, vanaf 18:00.',
    none: 'Kies eerst een dag.',
  },

  /** step 3: §5.20 */
  details: {
    eyebrow: '3 · Uw gegevens',
    title: 'Voor wie is de bestelling?',
    name: 'Naam',
    phone: 'Telefoon',
    email: 'E-mail',
    remarks: 'Opmerkingen',
    street: 'Straat',
    nr: 'Nr',
    postcode: 'Postcode',
    place: 'Gemeente',
    remember: 'Mijn gegevens onthouden op dit toestel',
    /** row 12d, lexicon §5.43 „Order form”: the opt-out box, unticked (D-78) */
    noReview: 'Geen vraag om een beoordeling',
    /** §5.15 form basics */
    required: 'Verplicht veld',
    /** §5.20 privacy line (order-flow §5, GDPR art. 13); its last two words link to the privacy page. §5.41 (row 12c,
     *  D-72 A): kept until the customer asks */
    privacy: 'Uw gegevens gebruiken wij alleen voor uw bestelling en bewaren wij tot u ons vraagt ze te wissen. Geen account, geen nieuwsbrief. Meer in',
    privacyLink: 'ons privacybeleid',
    /** §5.15 legal link (the page comes at stage 10) */
    privacyHref: '/privacy',
  },

  /** allergen notice (order-flow §2.6): §5.18 accent + §5.18 „Uw verantwoordelijkheid” + the workshop notice
   *  (allergens.json `workshop_notice_nl`, = §5.18 lead) — §5.20: „as built” */
  allergy: {
    title: 'Ernstige allergie? Bel ons vooraf.',
    duty: 'Meld een ernstige allergie altijd vóór u bestelt, telefonisch of in de winkel. Zonder die melding kunnen wij er geen rekening mee houden.',
  },

  /** the slip (OrderSlip): §5.20; payment lines = §5.5 with [BETALING] (D6); legal = §5.5 art. VI.53 4° */
  slip: {
    title: 'Uw bestelbon',
    empty: 'Nog niets gekozen.',
    pickup: 'Afhalen',
    delivery: 'Levering',
    whenPending: 'Kies een dag en een uur.',
    pay: 'Betalen bij afhaling: cash, Bancontact, Payconiq, Visa of Mastercard',
    payDelivery: 'Betalen bij levering: cash, Bancontact, Payconiq, Visa of Mastercard',
    total: 'Totaal',
    priceTbc: 'op aanvraag', // row 15, §5.30: a request line and the total while a request is in
    /** row 15d (lexicon §5.22 „19.10 — ninth rubric”): a ro-feest line's cell, and the note under Totaal when one is in the slip */
    inStore: 'prijs in de winkel',
    inStoreNote: 'Zonder de gerechten met prijs in de winkel; wij bevestigen het bedrag.',
    /** the delivery-cost row (delivery.json + order-core deliveryQuote): free · beyond the free ring (per km, distance
     *  unknown) · under the €50 delivery minimum · outside the zones („Bel ons”, §5.3) · not known yet */
    feeLabel: 'Leveringskosten',
    fee: { free: 'Gratis', fee: '€1 per km; wij bevestigen het bedrag.', 'below-minimum': 'Minimum €50 voor levering', outside: 'Bel ons', unknown: 'na uw postcode' },
    legal: 'Vers vlees wordt niet teruggenomen (art. VI.53, 4° WER).',
  },

  /** the two sends (order-flow §3): §5.20 — submit is this page's own label (§5.15 „Verzenden” stays for the contact
   *  form) · §5.3 „Bestel via WhatsApp” · the label above the message = §5.19 „WhatsApp-bericht” */
  send: {
    submit: 'Bestelling verzenden',
    whatsapp: 'Bestel via WhatsApp',
    promise: 'U krijgt meteen een bevestiging per e-mail. Wij bevestigen uw bestelling daarna via WhatsApp of telefoon.',
    msgLabel: 'WhatsApp-bericht',
    /** §5.10 home NL — the WhatsApp button's text before anything is chosen (and without script) */
    msgEmpty: 'Dag, ik wil graag bestellen bij Slagerij John:',
    sending: 'Bezig met verzenden…',
  },

  /** after the send: §5.20 (thanks = this page's own; §5.15's line stays for the contact form) */
  done: {
    thanks: 'Bedankt, uw bestelling is verstuurd.',
    ref: 'Uw referentie',
    error: 'Niet verzonden. Probeer opnieuw of bestel via WhatsApp.',
    fix: 'Kijk de gemarkeerde velden na.',
    call: 'Bel ons', // §5.3
  },

  /** one line under what needs attention: §5.20 field errors (`address` = one line for the four address fields) */
  errors: {
    name: 'Vul uw naam in.',
    phone: 'Vul een telefoonnummer in.',
    email: 'Vul een geldig e-mailadres in.',
    address: 'Vul het adres volledig in.',
    items: 'Kies minstens één product.',
    when: 'Kies een dag en een uur.',
  },

  /** FAQ: §5.20 „the three Bestellen items of §5.11” (faq.json pages.bestellen); heading = §5.15 home FAQ heading */
  faq: 'Wat klanten ons vragen',

  /** BreadcrumbList (lexicon §8.4: „Home” + the page's name) */
  crumbs: { home: 'Home', page: 'Bestellen' },
};

/** /ro/comanda (stage 9) — lexicon §6 „Comandă” (07.10 17:40), verbatim, keys of `bestellenNl`. The menu lines = §6
 *  „Sărbători” (the bestelbon's section note and the closed line). [PLATĂ] and [PREȚ] stay visible until FACTS.md. */
export const bestellenRo = {
  title: 'Comandă online – ridicare sau livrare | Măcelăria John',
  description: 'Comandă online la Măcelăria John: carne proaspătă, colli, gourmet, tapas și preparate calde. Ridici din magazin sau livrăm acasă, la ora pe care o alegi.',

  eyebrow: 'Comandă',
  h1: 'Comandă ca la tejghea.',
  lead: 'Alegi produsele, ziua și ora; plătești când ridici sau la livrare. Fără cont.',

  /** deliverySub = the §5.5 RO delivery rule */
  method: {
    legend: 'Ridicare sau livrare?',
    pickup: 'Ridicare din magazin, la ora pe care o alegi.',
    pickupSub: 'Fără comandă minimă la ridicare.',
    delivery: 'Livrare la domiciliu',
    deliverySub: 'Livrare gratuită până la 10 km de la 50 €; până la 20 km de la 100 €; peste, 1 € pe km. Livrăm de luni până sâmbătă, de la 18:00.',
  },

  products: {
    eyebrow: '1 · Produse',
    title: 'Ce să fie?',
    kgGroup: 'Carne proaspătă la kilogram',
    less: 'Mai puțin',
    more: 'Mai mult',
    qty: 'Cantitate',
    /** row 18b: §6 „Produse, 20.10 — tabla”; row 21: §6 „Produse, 23.10” (kip, lam, roemeens: Dan 23.10, not in §6 yet) */
    more_rund: 'Mai multe de vită',
    more_varken: 'Mai multe de porc',
    more_kip: 'Mai multe de pui și curcan',
    more_lam: 'Mai multe de miel',
    more_bereidingen: 'Mai multe preparate',
    more_marinades: 'Mai multe marinate',
    more_charcuterie: 'Mai multe mezeluri',
    more_roemeens: 'Mai multe specialități românești',
  },

  /** §6 „Sărbători”: the bestelbon's note and the line after the deadline */
  menu: {
    note: 'Ridicare pe 24 sau 31 decembrie, între [ORA] și [ORA]. Comenzi până pe [DATA]. Cu avans, în magazin sau prin transfer bancar.', // row 15, §5.30 deposit
    closed: 'Termenul pentru meniul de sărbători a trecut. Sună-ne, vedem ce se poate.',
  },

  /** row 11b (§6 „Asistent, comanda, 10.11”) */
  assist: {
    filled: 'Completat de asistent. Verifică comanda și alege ora.',
    missing: 'Negăsite și neadăugate: {list}.',
  },

  request: {
    title: 'Nu găsești ce cauți?',
    intro: 'Scrie aici; vedem ce se poate.',
    label: 'Produs sau cerere',
    add: 'Adaugă la comandă',
    remove: 'Șterge',
  },

  when: {
    eyebrow: '2 · Când',
    titlePickup: 'Când ridici?',
    titleDelivery: 'Când livrăm?',
    day: 'Ziua',
    time: 'Ora',
    note: 'Doar orele când magazinul e deschis.',
    noteDelivery: 'Livrare de luni până sâmbătă, de la 18:00.',
    none: 'Alege mai întâi ziua.',
  },

  details: {
    eyebrow: '3 · Datele tale',
    title: 'Pentru cine e comanda?',
    name: 'Nume',
    phone: 'Telefon',
    email: 'E-mail',
    remarks: 'Observații',
    street: 'Strada',
    nr: 'Nr.',
    postcode: 'Cod poștal',
    place: 'Localitatea',
    remember: 'Ține minte datele mele pe acest dispozitiv',
    /** row 12d, lexicon §6 „Recenzii după comandă, 07.12” */
    noReview: 'Fără cerere de recenzie',
    required: 'Câmp obligatoriu',
    /** §6 privacy line; its last words link to the privacy page (§6 legal link, stage 10). §5.41 (row 12c, D-72 A) */
    privacy: 'Datele tale le folosim doar pentru comanda ta și le păstrăm până ne ceri să le ștergem. Fără cont, fără newsletter. Mai mult în',
    privacyLink: 'politica de confidențialitate',
    privacyHref: '/ro/confidentialitate',
  },

  allergy: {
    title: 'Alergie gravă? Sună-ne înainte.',
    duty: 'Spune-ne de orice alergie gravă înainte să comanzi, la telefon sau în magazin. Fără acest anunț nu putem ține cont de ea.',
  },

  slip: {
    title: 'Bonul tău de comandă',
    empty: 'Încă n-ai ales nimic.',
    pickup: 'Ridicare',
    delivery: 'Livrare',
    whenPending: 'Alege ziua și ora.',
    pay: 'Plata la ridicare: numerar, Bancontact, Payconiq, Visa sau Mastercard',
    payDelivery: 'Plata la livrare: numerar, Bancontact, Payconiq, Visa sau Mastercard',
    total: 'Total',
    priceTbc: 'la cerere', // row 15, §5.30
    /** row 15d (lexicon §6 „Sărbători, 19.10”) */
    inStore: 'preț în magazin',
    inStoreNote: 'Fără preparatele cu preț în magazin; îți confirmăm suma.',
    feeLabel: 'Costul livrării',
    fee: { free: 'Gratuit', fee: '1 € pe km; confirmăm suma.', 'below-minimum': 'Minimum 50 € pentru livrare', outside: 'Sună-ne', unknown: 'după codul poștal' },
    legal: 'Carnea proaspătă nu se returnează (art. VI.53, 4° WER).',
  },

  send: {
    submit: 'Trimite comanda',
    whatsapp: 'Comandă pe WhatsApp',
    promise: 'Primești imediat o confirmare pe e-mail. Apoi îți confirmăm comanda pe WhatsApp sau la telefon.',
    msgLabel: 'Mesaj WhatsApp',
    /** §5.10 home RO */
    msgEmpty: 'Bună, aș vrea să comand la Măcelăria John:',
    sending: 'Se trimite…',
  },

  done: {
    thanks: 'Mulțumim, comanda a fost trimisă.',
    ref: 'Referința ta',
    error: 'Nu s-a trimis. Încearcă din nou sau comandă pe WhatsApp.',
    fix: 'Verifică câmpurile marcate.',
    call: 'Sună-ne',
  },

  errors: {
    name: 'Scrie-ți numele.',
    phone: 'Scrie un număr de telefon.',
    email: 'Scrie o adresă de e-mail validă.',
    address: 'Completează adresa.',
    items: 'Alege cel puțin un produs.',
    when: 'Alege ziua și ora.',
  },

  /** the RO FAQ heading of §6 „Acasă” / „Catering” */
  faq: 'Ce ne întreabă clienții',
  /** §6 „Comandă”: Acasă › Comandă */
  crumbs: { home: 'Acasă', page: 'Comandă' },
};

export const bestellenT = { nl: bestellenNl, ro: bestellenRo };
