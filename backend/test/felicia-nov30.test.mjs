/* Felicia, for Diana, Nov 30 2026 — "2 Requests as Per Diana":
   1. "When we are adding text to the blurb for the home page events ... we
      would like to be able to change the font type (Arial, Times Roman..) and
      color."
   2. "We think maybe the calendar view is set for mobile but not desktop ...
      it is cut off on the side." One long title widened Sun–Tue until
      Wed–Sat fell off the page.

   Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sanitizeBlurbHtml, buildEvent } from '../chamber-routes.js';

const read = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');

test('the blurb toolbar has a font picker and a colour', () => {
  const html = read('admin/events.html');
  const bar = html.slice(html.indexOf('id="evBlurbBar"'), html.indexOf('id="evBlurb"'));
  assert.match(bar, /<select data-rt-font[\s\S]*?<option value="Arial, sans-serif">Arial<\/option><option value="'Times New Roman', serif">Times New Roman<\/option>/);
  assert.match(bar, /<input type="color" data-rt-color/);
});

test('a font with a space in its name survives the save (it used to come back as "&quot")', () => {
  // How the browser writes it after the picker: quotes as &quot;.
  const out = sanitizeBlurbHtml('<span style="font-family: &quot;Times New Roman&quot;, serif;">Breakfast</span>'
    + ' <span style="color: rgb(178, 34, 34);">at Fogo</span>');
  assert.equal(out, `<span style="font-family:'Times New Roman', serif">Breakfast</span> <span style="color:rgb(178, 34, 34)">at Fogo</span>`);
  assert.equal(out.includes('&quot'), false);
  // Arial and a hex colour, as typed.
  assert.equal(sanitizeBlurbHtml('<span style="font-family: Arial, sans-serif; color: #1e5631">x</span>'),
    '<span style="font-family:Arial, sans-serif;color:#1e5631">x</span>');
  // The same fix reaches Full details.
  const ev = buildEvent({ title: 't', descriptionHtml: '<p><span style="font-family: &quot;Courier New&quot;, monospace;">c</span></p>' });
  assert.match(ev.descriptionHtml, /font-family:'Courier New', monospace/);
});

test('a quote cannot break out of the style attribute', () => {
  const out = sanitizeBlurbHtml('<span style="font-family: x&quot; onmouseover=&quot;alert(1)">x</span>');
  assert.equal(/onmouseover\s*=/.test(out.replace(/style="[^"]*"/g, '')), false, out);
  assert.equal((out.match(/"/g) || []).length % 2, 0, out);
});

test('calendar columns share the width whatever the titles', () => {
  const css = read('css/chamber.css');
  assert.match(css, /\.cal-grid \{ display: grid; grid-template-columns: repeat\(7, minmax\(0, 1fr\)\);/);
  assert.match(css, /\.cal-cell \{[^}]*min-width: 0; \}/);
  // The fix shipped in chamber.css?v=20261130a; any later version carries it.
  for (const f of ['events/index.html', 'index.html']) {
    const v = (read(f).match(/chamber\.css\?v=(\d{8}[a-z]?)/) || [])[1] || '';
    assert.ok(v >= '20261130a', `${f} loads chamber.css ${v}`);
  }
});
