/* Admin → Members search (GET /api/admin/members?q=).

   Diana, Dec 30 2026: she and Susan Roberts needed a spreadsheet of every
   member in "Medical, Med Spa, Gyms, athletic wear, fitness clubs, health
   food, wellness centers, health clubs, massage, Chiropractic, acupuncture,
   Nutrition, Dietician, therapy", and "our directory is not identifying
   multiple categories for each business". The search box took one term, so
   that list found nobody, and her words are not the directory's: she writes
   "Chiropractic", the category is "Chiropractor".

   So:
   - Commas (or semicolons, or new lines) separate terms; a member matching
     ANY term is shown. One term behaves as before, only wider.
   - Every category a member carries is searched, plus the office's Keywords
     and the website words (backend/site-keywords.js).
   - Each hit says which term matched and where ("chiropractic → category:
     Chiropractor"), shown in the roster and in the CSV's "Matched on" column,
     so the office can delete a row that does not belong before sending it on.

   Word forms, every rule only WIDENS (a search never loses a member it found):
   - plurals: restaurants → restaurant, notaries → notary, presses → press
     (the last word of a phrase too: "fitness clubs" → "fitness club");
   - trade forms: plumber ↔ plumbing ↔ plumbers (Sep 16 2026);
   - a long single word (9+ letters) also matches by its stem, the word less
     its last three letters: chiropractic → chiropractor, acupuncture →
     acupuncturist, nutrition → nutritional. Shorter words are not cut: "medical"
     cut to "medic" pulled in every "medicare" insurance agent;
   - a word ending in y also matches its stem: therapy → therapist.
   In Keywords and website words a match must start a word, and "non-medical"
   does not count as "medical" (home-care agencies all say "non-medical"). */

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function splitTerms(q) {
  const out = [];
  for (const raw of String(q || '').split(/[,;\n]/)) {
    const t = raw.toLowerCase().replace(/\s+/g, ' ').trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out.slice(0, 40);
}

/* The exact forms a term may appear as (substring-matched in names and
   categories, as the roster always did). */
export function termForms(q) {
  const alts = [q];
  const words = q.split(' ');
  const last = words[words.length - 1];
  const head = words.slice(0, -1).join(' ');
  const withLast = (w) => (head ? head + ' ' : '') + w;
  if (last.endsWith('ies') && last.length > 4) alts.push(withLast(last.slice(0, -3) + 'y'));
  if (last.endsWith('es') && last.length > 4) alts.push(withLast(last.slice(0, -2)));
  // Not after another "s": "press" -> "pres" dragged in every "Past President".
  if (last.endsWith('s') && !last.endsWith('ss') && last.length > 3) alts.push(withLast(last.slice(0, -1)));
  const stem = /ers$/.test(q) ? q.slice(0, -3) : /er$/.test(q) ? q.slice(0, -2) : /ing$/.test(q) ? q.slice(0, -3) : '';
  if (stem.length >= 4) for (const f of [stem + 'ing', stem + 'er', stem + 'ers']) if (f !== q) alts.push(f);
  return [...new Set(alts)];
}

/* A single word's stem, matched only at the start of a word. */
export function termStem(q) {
  if (/\s/.test(q)) return '';
  if (q.length >= 9) return q.slice(0, q.length - 3);
  if (q.endsWith('y') && q.length >= 6) return q.slice(0, -1);
  return '';
}

function matcher(term) {
  const forms = termForms(term);
  const stem = termStem(term);
  const pats = forms.map(escRe).concat(stem ? [escRe(stem)] : []);
  // Starts a word, and is not the tail of "non-" / "non ".
  const wordRe = new RegExp(`(?<!non[- ])(?<![a-z0-9])(?:${pats.join('|')})`, 'i');
  const stemRe = stem ? new RegExp(`(?<![a-z0-9])${escRe(stem)}`, 'i') : null;
  return {
    loose: (v) => { const s = String(v || '').toLowerCase(); return forms.some((f) => s.includes(f)) || (stemRe ? stemRe.test(s) : false); },
    word: (v) => wordRe.test(String(v || '')),
  };
}

const list = (v) => (Array.isArray(v) ? v : v ? [v] : []);

/* Every term that matches this member, first place it was found, in order:
   category, keyword, website word, then name / contact / email / area. */
export function memberHits(m, terms) {
  const hits = [];
  for (const term of terms) {
    const mt = matcher(term);
    const cat = [m.category, ...list(m.categories)].filter(Boolean).find(mt.loose);
    if (cat) { hits.push({ term, where: 'category', value: cat }); continue; }
    const kw = list(m.keywords).find(mt.word);
    if (kw) { hits.push({ term, where: 'keyword', value: kw }); continue; }
    const site = list(m.siteKeywords).find(mt.word);
    if (site) { hits.push({ term, where: 'website word', value: site }); continue; }
    const other = [m.name, m.contactName, m.email, m.neighborhood].filter(Boolean).find(mt.loose);
    if (other) hits.push({ term, where: other === m.name ? 'name' : 'contact', value: other });
  }
  return hits;
}

export const describeHits = (hits) => hits.map((h) => `${h.term} → ${h.where}: ${h.value}`).join('; ');

/* The roster search itself: members matching any term, each carrying
   `matched` (a readable line) when the query had terms. */
export function searchMembers(members, q) {
  const terms = splitTerms(q);
  if (!terms.length) return members;
  const out = [];
  for (const m of members) {
    const hits = memberHits(m, terms);
    if (hits.length) out.push({ ...m, matched: describeHits(hits) });
  }
  return out;
}
