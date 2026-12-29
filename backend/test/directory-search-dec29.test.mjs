/* Diana, Dec 28 2026: "youth organizations" found nobody in the member
   directory, and pressing Nonprofit & Community found nobody either.

   Measured on the live roster: every typed word has to hit a listing, the
   listings say "Non-Profit Organization" (64 of them) and only one says
   "organizations"; "nonprofits" found 0 against 57 for "nonprofit". The chip
   alone finds 55; she pressed it with "youth organizations" still in the box.

   These hold the four changes in js/chamber.js initDirectory: plurals try
   their singular, generic words cannot rule a listing out, a short list of
   related words (youth -> schools, tutoring ...) counts as whole words only,
   and an empty result caused by words + a filter says so and offers each.

   Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const js = readFileSync(new URL('../../js/chamber.js', import.meta.url), 'utf8');
const dir = js.slice(js.indexOf('async function initDirectory()'), js.indexOf('async function initProfile()'));

function fnFrom(src, start) {
  const at = src.indexOf(start);
  assert.ok(at > 0, `${start} is gone`);
  const indent = src.slice(src.lastIndexOf('\n', at) + 1, at);
  const end = src.indexOf('\n' + indent + '}', at);
  return new Function(`${src.slice(at, end + indent.length + 2)}; return ${start.match(/function (\w+)/)[1]};`)();
}

test('a plural also tries its singular, and nothing shorter than four letters changes', () => {
  const singularForms = fnFrom(dir, 'function singularForms(w)');
  assert.deepEqual(singularForms('organizations'), ['organization']);
  assert.deepEqual(singularForms('nonprofits'), ['nonprofit']);
  assert.deepEqual(singularForms('charities'), ['charity']);
  assert.deepEqual(singularForms('schools'), ['school']);
  assert.deepEqual(singularForms('churches'), ['church']);
  assert.deepEqual(singularForms('glass'), [], 'glass is not a plural');
  assert.deepEqual(singularForms('campus'), []);
  assert.deepEqual(singularForms('kids'), ['kid']);
  assert.deepEqual(singularForms('bus'), [], 'three letters are left alone');
});

test('generic words cannot rule a listing out when the search has a real subject', () => {
  assert.match(dir, /const SOFT = new Set\('organization organizations[^']*'/);
  assert.match(dir, /const subject = words\.some\(\(w\) => !SOFT\.has\(w\)\)/);
  assert.match(dir, /if \(subject && SOFT\.has\(w\)\) continue;/);
});

test('youth reaches schools and programs; nonprofit reaches the listings\' own spelling', () => {
  const rel = dir.slice(dir.indexOf('const KIDS'), dir.indexOf('};', dir.indexOf('const RELATED')));
  for (const w of ['school', 'preschool', 'tutoring', 'children', 'teen']) assert.match(rel, new RegExp(`KIDS = '[^']*\\b${w}\\b`), `youth -> ${w}`);
  assert.match(rel, /youth: KIDS/);
  assert.match(rel, /nonprofits?: 'non-profit charity foundation'/);
});

test('a related word counts less, and only as a whole word', () => {
  assert.match(dir, /for \(const f of rel\) tryForm\(f, 0\.6\);/, 'related words weigh less than the word itself');
  assert.match(dir, /scoreIn\(f, wb, fields, share < 1\)/, 'related words skip the part-of-a-word match ("camp" must not find "campaign")');
  assert.match(dir, /else if \(!whole && !wholeOnly && lv\.includes\(w\)\)/);
});

test('words plus a filter that find nobody say so, and offer each on its own', () => {
  assert.match(dir, /if \(!list\.length && state\.q && filterName\)/);
  assert.match(dir, /data-hint="filter"[^`]*Show all/);
  assert.match(dir, /data-hint="words"[^`]*Search all members for/);
});
