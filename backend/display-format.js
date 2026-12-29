/* How money and times read on the site (Diana, Dec 28 2026: "I would like to
   be able to put a comma and I never like :00 double zeros on time or .00
   dollar amounts").

   Display only. Stored values are untouched: prices stay numbers, and event
   times stay exactly what the office typed, so the admin forms still show it.
   js/chamber.js and admin/admin.js carry the same two rules for the browser;
   backend/test/display-format.test.mjs holds all three to the same cases. */

/* $1,500 · $1,500.50 · $0.50. Whole dollars drop the cents; anything with
   cents keeps both digits, so $12.5 never appears. */
export function money(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '$0';
  const cents = Math.round(v * 100) % 100 !== 0;
  return '$' + v.toLocaleString('en-US', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: 2 });
}

/* "7:00 AM" -> "7 AM", "9:00 am" -> "9 am", "7:00–9:00 PM" -> "7–9 PM".
   Only a :00 that belongs to a 12-hour time goes: "12:30 PM" keeps its minutes,
   and a 24-hour "18:00" is left alone, because "18" alone would not read as a
   time at all. */
export function tidyTime(s) {
  return String(s == null ? '' : s)
    .replace(/(\b\d{1,2}):00(?=\s*(?:[ap]\.?\s?m\b|[-–—]\s*\d{1,2}(?::\d{2})?\s*[ap]\.?\s?m\b))/gi, '$1');
}

/* A price as the office types it: "1,500", "$1,500.00", " 250 ". Anything
   that is not a number after the commas, dollar sign and spaces come out is
   NaN, so the caller decides; it must never quietly turn into 0 and make a
   $1,500 sponsorship free. */
export function parseAmount(v) {
  if (typeof v === 'number') return v;
  const s = String(v == null ? '' : v).replace(/\s/g, '').replace(/^\$/, '');
  if (s === '') return 0;
  // Commas only in the thousands places, at most two decimals: "1.500,00"
  // must not be read as $1.50.
  if (!/^(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d{1,2})?$/.test(s) || !/\d/.test(s)) return NaN;
  return Number(s.replace(/,/g, ''));
}
