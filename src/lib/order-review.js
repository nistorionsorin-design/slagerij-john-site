// Row 12d (D-78; lexicon §5.43 / §6) — which order gets the review mail at its last step, in one place: the order store
// (src/lib/order-store.js step(): the claim), the shop's screen (src/scripts/admin.ts: the WhatsApp tap) and the privacy
// page's change note + version date (src/i18n/legal.ts) read it. Plain JS, no order data: safe in a page's script.
import { brussels, iso } from './order-core.js';

// REVIEW_FROM = the push day of row 12d (Brussels date) — the KEEP_FROM pattern (order-keep.js). Only an order received
// from this day on saw the tick „Geen vraag om een beoordeling” / „Fără cerere de recenzie” on the form, so only such an
// order gets the mail; an older one never does. If the push lands on another day than this one, this line moves to that
// day — the store's rule and the privacy page's note follow it, nothing else changes.
export const REVIEW_FROM = '2026-12-07';

/** received from REVIEW_FROM on (its Brussels day) */
export const reviewEra = (receivedAt) => iso(brussels(new Date(receivedAt)).day) >= REVIEW_FROM;
/** the order gets the review mail at its last step: received from REVIEW_FROM on, and the customer did not tick the box */
export const reviewDue = (rec) => !rec.noReview && reviewEra(rec.receivedAt);
