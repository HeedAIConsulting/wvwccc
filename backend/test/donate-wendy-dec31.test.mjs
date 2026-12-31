/* Diana, Dec 31 2026 (text to Michael): "I just asked Wendy how to donate to
   the Chamber of Commerce and where is the donation page and it was unable to
   tell me. I still can't find it and I'm afraid that community can't find
   it." Then: "This should be so visible on the front page ... It shouldn't
   direct them to the food pantry or other organizations right away before
   us." And the Grateful Hearts page still showed November 14, 2026 after the
   office had put the April 10, 2027 fair on the calendar.

   Run: npm test */
import { test, mock, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chamberPages } from '../chamber-pages.js';

const ROOT = new URL('../../', import.meta.url);
const read = (p) => readFileSync(new URL(p, ROOT), 'utf8');
const keys = (q) => chamberPages(q).map((p) => p.key);

test("Diana's questions reach the Chamber's Donate page, in English and Spanish", () => {
  for (const q of ['how do I donate to the Chamber of Commerce', 'where is the donation page',
    'I want to make a donation', 'is my gift tax deductible', 'how can I give back',
    '¿Cómo puedo donar a la Cámara? (responde en español)', 'quiero hacer una donación']) {
    assert.equal(keys(q)[0], 'donate', q);
  }
  assert.deepEqual(chamberPages('donate')[0].url, '/donate.html');
});

test('everyday member searches are still member searches', () => {
  for (const q of ['gift baskets', 'join a gym', 'breakfast spot in Tarzana', 'food pantry', 'caterer for 50 people',
    'plumber', 'wedding photographer', 'payroll services', 'event venue', 'nonprofit']) {
    assert.deepEqual(keys(q), [], q);
  }
});

test('the other Chamber pages answer their own questions', () => {
  assert.equal(keys('how do I join the chamber')[0], 'join');
  assert.equal(keys('pay my dues')[0], 'pay');
  assert.equal(keys('renew my membership')[0], 'pay');
  assert.equal(keys('I want to sponsor the gala')[0], 'sponsor');
  assert.equal(keys("what is the chamber's phone number")[0], 'contact');
  assert.equal(keys('when is grateful hearts')[0], 'grateful-hearts');
  assert.equal(keys('upcoming chamber events')[0], 'events');
});

let server, base;
before(async () => {
  mock.module('../llm.js', { namedExports: { enabled: () => true, provider: () => 'stub',
    // If Wendy reached the model she would pick the food pantry; she must not get there.
    complete: async () => JSON.stringify({ memberIds: ['pantry'], answer: 'Try the food pantry.' }) } });
  const express = (await import('express')).default;
  const routes = (await import('../chamber-routes.js')).default;
  const app = express(); app.use(express.json()); app.use('/api', routes);
  server = app.listen(0); await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server && server.close(); mock.reset(); });
const ask = async (q) => (await fetch(base + '/api/concierge', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q }) })).json();

test('Wendy answers "how do I donate" with the Donate page and no member businesses', async () => {
  const r = await ask('how do I donate to the chamber of commerce');
  assert.equal(r.pages[0].url, '/donate.html');
  assert.deepEqual(r.members, [], 'no food pantry, no Salvation Army store');
  assert.match(r.answer, /Donate page/);
  assert.doesNotMatch(r.answer, /pantry/i);
  const es = await ask('¿cómo puedo donar? (responde en español)');
  assert.match(es.answer, /página Donar/);
  const ex = await (await fetch(base + '/api/explore?q=' + encodeURIComponent('where is the donation page'))).json();
  assert.equal(ex.pages[0].key, 'donate', 'Explore shows it first too');
});

test('Donate is in the header on every page and in the home page hero', () => {
  const partials = read('js/partials.js');
  const nav = partials.slice(partials.indexOf('<nav'), partials.indexOf('</nav>'));
  assert.match(nav, /href="\/donate\.html" class="btn[^"]*nav-cta"/);
  const hero = read('index.html');
  assert.match(hero.slice(hero.indexOf('hero__cta'), hero.indexOf('hero__stats')), /href="donate\.html"[^>]*>♥ Donate</);
  assert.match(read('es/index.html'), /href="\.\.\/donate\.html"[^>]*>♥ Donar</);
});

test('Wendy shows the page as a button, ahead of members, everywhere she answers', () => {
  const js = read('js/chamber.js');
  assert.match(js, /function chamberPageButtons\(pages\)/);
  assert.match(js, /return chamberPageButtons\(r\.pages\) \+/, 'wendyExtras leads with it');
  assert.match(js, /\(data\.pages \|\| \[\]\)\.length \? chamberPageButtons\(data\.pages\)/, 'home page Wendy');
});

test('Grateful Hearts takes its date from the events calendar, not from the page', () => {
  const html = read('community/grateful-hearts.html');
  assert.doesNotMatch(html.replace(/<!--[\s\S]*?-->/g, ''), /November 14, 2026/);
  assert.match(html, /\/api\/events/);
  assert.match(html, /grateful\\s\*hearts/);
  assert.match(html, /js\/api-base\.js/);
});

test('on phones and tablets Donate is in the always-visible top bar', () => {
  const partials = read('js/partials.js');
  const top = partials.slice(partials.indexOf('site-header__top-actions'), partials.indexOf('lang-switch'));
  assert.match(top, /href="\/donate\.html" class="top-donate"/);
  assert.match(read('css/chamber.css'), /@media \(max-width: 1260px\) \{ \.top-donate, \.top-donate-sep \{ display: inline; \} \}/,
    'shown exactly where the nav collapses into the menu button');
});
