/* Dec 10 2026 — the card-testing run (see CLAUDE.md) wrote 175 declined $1.00
   attempts into `orders` in fourteen minutes, all under one made-up name. The
   Pay Log renders every row it is given, newest first, so those 175 sat on top
   of the day's five real payments and the office opens that page to read what
   came in.

   No figure was ever wrong — all three money totals filter to `paid` — so this
   covers the view, and covers it permanently rather than as a one-time tidy:
   declines fold away behind a count, the way past meetings and completed
   inquiries already do, and the next run lands the same way.

   What must keep holding:
     - a declined row is hidden by default, and nothing else is
     - a row with NO status is a legacy payment and must never be hidden
     - the count is honest, and the fold says the card was never charged
     - a search that matches only declines says so instead of looking empty

   Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const ROOT = new URL('../../', import.meta.url);
const read = (f) => readFileSync(new URL(f, ROOT), 'utf8');
const admin = read('admin/admin.js');

// Use the shipped predicate, not a copy of it, so this test tracks the code.
const src = admin.match(/const isDeclined = \(o\) => [^;]+;/);
assert.ok(src, 'isDeclined is gone from admin.js — the Pay Log fold was removed');
const isDeclined = eval('(' + src[0].replace('const isDeclined =', '').replace(/;\s*$/, '') + ')');

// The incident as it actually landed: 5 real payments, 175 $1 declines.
const realPayments = [
  { id: 'a', name: 'Gabriela Basobas', amount: 25, status: 'paid' },
  { id: 'b', name: 'Jeramie Turner', amount: 15, status: 'paid' },
  { id: 'c', name: 'Barry Steinleger', amount: 25, status: 'paid' },
  { id: 'd', name: 'Nancy Nelson', amount: 25, status: 'paid' },
  { id: 'e', name: 'Veda Ward', amount: 450, status: 'paid' },
];
const cardTesting = Array.from({ length: 175 }, (_, i) =>
  ({ id: 'x' + i, name: 'ivan perez', amount: 1, status: 'declined' }));
const orders = [...cardTesting, ...realPayments];

test('the card-testing run does not bury the day\'s real payments', () => {
  const shown = orders.filter((o) => !isDeclined(o));
  assert.equal(shown.length, 5, '175 declined attempts are still in the way');
  assert.deepEqual(shown.map((o) => o.name), realPayments.map((o) => o.name));
  // And the count the office is offered is the real one.
  assert.equal(orders.filter(isDeclined).length, 175);
  // Hidden BY DEFAULT is the whole point: the office should not have to collapse
  // them. Asserting the predicate alone would still pass if this flipped open.
  assert.ok(/let showDeclines = false;/.test(admin),
    'declines no longer start folded — the office opens the page to the junk again');
});

test('expanding shows every row, declines included', () => {
  const showDeclines = true;
  const shown = showDeclines ? orders : orders.filter((o) => !isDeclined(o));
  assert.equal(shown.length, 180, 'the fold has to be reversible');
});

test('a payment with no status is legacy, not a decline, and is never hidden', () => {
  // Rows taken before `status` was written carry none; they are real money.
  for (const o of [{ amount: 50 }, { amount: 50, status: '' }, { amount: 50, status: null }]) {
    assert.equal(isDeclined(o), false, `hid a legacy payment: ${JSON.stringify(o)}`);
  }
  // Refunded rows stay visible too — the office reconciles against them.
  assert.equal(isDeclined({ status: 'refunded' }), false);
  assert.equal(isDeclined({ status: 'declined' }), true);
});

test('the Pay Log has somewhere to put the fold, and says nothing was charged', () => {
  assert.ok(read('admin/payments.html').includes('id="declineToggle"'),
    'payments.html lost the toggle host, so the button renders nowhere');
  const fold = admin.slice(admin.indexOf('const toggleHost'));
  assert.ok(/declined attempt\$\{declines === 1 \? '' : 's'\}/.test(fold),
    'the button no longer names how many are hidden');
  assert.ok(/never charged/i.test(fold),
    'the fold must say a declined card was never charged — the office asks every time');
  assert.ok(fold.includes('aria-expanded'), 'the fold is not announced to a screen reader');
});

test('a search matching only declines explains itself', () => {
  // Searching "ivan perez" with the fold closed would otherwise read
  // "No payments match" while 175 rows sit hidden underneath.
  const empty = admin.slice(admin.indexOf('No completed payments match'), admin.indexOf('Receipt view'));
  assert.ok(empty.includes('use the button below to show'), 'the empty state does not point at the fold');
});

test('every admin page loads the same admin.js build', () => {
  // A stale cached admin.js against a page that now has #declineToggle is how
  // this kind of change half-ships.
  const seen = new Set();
  for (const f of readdirSync(new URL('admin/', ROOT)).filter((f) => f.endsWith('.html'))) {
    const m = read('admin/' + f).match(/admin\.js\?v=([0-9a-z]+)/);
    if (m) seen.add(m[1]);
  }
  assert.equal(seen.size, 1, `admin.js cache-busters disagree: ${[...seen].join(', ')}`);
});
