/* Diana, Dec 30 2026: "Susan Roberts and I are in need of an excel worksheet
   with the following categories ... Medical, Med Spa, Gyms, athletic wear,
   fitness clubs, health food, wellness centers, health clubs, massage,
   Chiropractic, acupuncture, Nutrition, Dietician, therapy ... Is that
   something that she and I can do without your assistance? Our directory is
   not identifying multiple categories for each business."

   Admin -> Members now takes several terms separated by commas, searches
   every category plus Keywords and website words, and says on each member
   what it matched (backend/member-search.js). Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { splitTerms, termForms, termStem, memberHits, searchMembers } from '../member-search.js';

const M = [
  { id: 'chiro', name: 'Valley Spine', category: 'Chiropractor' },
  { id: 'acu', name: 'Needle Point', category: 'Health & Wellness', categories: ['Health & Wellness', 'Acupuncturist'] },
  { id: 'gym', name: 'Ethos Fitness', category: 'Fitness/Wellness', keywords: ['gym', 'personal training'] },
  { id: 'spa', name: 'Glow', category: 'Medical Spa' },
  { id: 'pt', name: 'Move Well', category: 'Physical Therapists' },
  { id: 'lmft', name: 'Alison Young', category: 'Counseling', keywords: ['therapist'] },
  { id: 'home', name: 'Kind Hands', category: 'Home Care', keywords: ['non-medical home care'] },
  { id: 'ins', name: 'Paul Davis Insurance', category: 'Insurance', siteKeywords: ['medicare', 'life insurance'] },
  { id: 'pause', name: 'Pause', category: 'Member', siteKeywords: ['wellness center', 'float therapy', 'massage'] },
  { id: 'rest', name: 'Bistro', category: 'Restaurant' },
  { id: 'plumb', name: 'Drain Pros', category: 'Plumbing' },
];
const DIANA = 'Medical, Med Spa, Gyms, athletic wear, fitness clubs, health food, wellness centers, health clubs, massage, Chiropractic, acupuncture, Nutrition, Dietician, therapy';
const ids = (q) => searchMembers(M, q).map((m) => m.id).sort();

test("Diana's list, pasted as she wrote it, finds every kind she named", () => {
  const got = ids(DIANA);
  for (const id of ['chiro', 'acu', 'gym', 'spa', 'pt', 'lmft', 'pause']) assert.ok(got.includes(id), `${id} missing`);
  assert.ok(!got.includes('rest') && !got.includes('plumb'));
});

test('her words reach the directory\'s: chiropractic -> Chiropractor, acupuncture -> Acupuncturist, therapy -> therapist', () => {
  assert.deepEqual(ids('chiropractic'), ['chiro']);
  assert.deepEqual(ids('acupuncture'), ['acu'], 'a second category counts, not just the first');
  assert.ok(ids('therapy').includes('lmft'));
  assert.equal(termStem('chiropractic'), 'chiroprac');
  assert.equal(termStem('therapy'), 'therap');
  assert.equal(termStem('medical'), '', 'a short word is not cut: "medic" found every medicare agent');
});

test('"non-medical" home care and "medicare" insurance are not "medical"', () => {
  const got = ids('medical');
  assert.ok(got.includes('spa'));
  assert.ok(!got.includes('home'), 'every home-care agency says non-medical');
  assert.ok(!got.includes('ins'));
});

test('each member says what it matched on, and where', () => {
  const [p] = searchMembers(M, 'wellness centers, massage');
  assert.equal(p.id, 'pause');
  assert.equal(p.matched, 'wellness centers → website word: wellness center; massage → website word: massage');
  assert.equal(memberHits(M[0], ['chiropractic'])[0].where, 'category');
});

test('one term still works as before, only wider; commas, semicolons and lines all separate', () => {
  assert.deepEqual(ids('restaurants'), ['rest']);
  assert.deepEqual(ids('plumber'), ['plumb'], 'the Sep 16 trade forms still hold');
  assert.deepEqual(ids('bistro'), ['rest'], 'a business name still finds it');
  assert.deepEqual(splitTerms(' Massage; gyms\nGyms , '), ['massage', 'gyms']);
  assert.ok(termForms('fitness clubs').includes('fitness club'), 'a phrase loses the plural on its last word');
  assert.equal(searchMembers(M, '').length, M.length, 'no search, no filter');
});

test('the route uses it, and the roster and CSV show the matches and every category', () => {
  const routes = readFileSync(new URL('../chamber-routes.js', import.meta.url), 'utf8');
  const admin = readFileSync(new URL('../../admin/admin.js', import.meta.url), 'utf8');
  assert.match(routes, /if \(req\.query\.q\) members = searchMembers\(members, req\.query\.q\);/);
  assert.match(admin, /\['allCategories', 'All categories', true\]/);
  assert.match(admin, /\['matched', 'Matched on', true\]/);
  assert.match(admin, /🔎 \$\{esc\(m\.matched\)\}/);
  assert.match(readFileSync(new URL('../../admin/members.html', import.meta.url), 'utf8'), /id="memberSearch"[^>]*several: massage, gyms, therapy/);
});
