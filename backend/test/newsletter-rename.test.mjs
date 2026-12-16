/* Dec 16 2026 — Felicia: "How do we edit a title of a newsletter we have
   added?" November went up as "Valley Biz Connect - November", without the
   year. The Newsletters panel had Remove and nothing else; the only editor was
   the general one under Published content, which also shows the PDF's link,
   where a slip breaks the issue on the public page.

   Each newsletter row now has ✏️ Rename, which changes the title only.

   Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const js = readFileSync(new URL('../../admin/admin.js', import.meta.url), 'utf8');
const nl = js.slice(js.indexOf('async function loadNewsletters()'), js.indexOf('async function nlApi('));

test('every newsletter row has Rename beside Remove', () => {
  assert.match(nl, /data-nl-rename>✏️ Rename<\/button> <button class="btn btn--ghost btn--sm" data-nl-del>Remove/);
});

test('Rename saves the title and nothing else', () => {
  assert.match(nl, /method: 'PATCH', body: JSON\.stringify\(\{ title \}\)/,
    'only the title may be sent: the link is the PDF, and changing it breaks the issue');
  assert.doesNotMatch(nl, /linkUrl:/, 'the rename must never touch the link');
});

test('an empty title is not saved', () => {
  assert.match(nl, /if \(!title\) \{ note\.hidden = false; note\.textContent = 'Give the issue a title\.'; return; \}/);
});
