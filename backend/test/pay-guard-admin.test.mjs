/* Dec 11 2026 — the office's own switch for online card payments.

   The decline breaker shipped on Dec 10 with `GET/POST /api/admin/pay-guard`
   and nothing on screen: the only way to reopen payments early was an
   authenticated POST, which means a developer. That is the one rule this
   project checks first — never build something only reachable by a developer —
   and the breaker is precisely the thing the office would need to clear while
   members are failing to pay.

   These assert against the shipped files, not a copy of them, so deleting the
   panel fails here rather than quietly going unnoticed.

   Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const page = read('../../admin/payments.html');
const adminJs = read('../../admin/admin.js');
const routes = read('../chamber-routes.js');

test('the Pay Log has somewhere to show the state of online payments', () => {
  assert.match(page, /id="payGuard"/, 'the Pay Guard panel is gone from payments.html');
  assert.match(page, /Online card payments/, 'the panel needs a heading the office can recognise');
});

test('the panel is drawn on every visit to the Pay Log', () => {
  assert.match(adminJs, /async function initPayGuard\(\)/, 'initPayGuard is gone');
  const initOrders = adminJs.slice(adminJs.indexOf('async function initOrders()'));
  assert.match(initOrders.slice(0, 400), /initPayGuard\(\)/, 'initOrders no longer calls it');
  assert.match(adminJs, /api\('\/api\/admin\/pay-guard'\)/, 'it must read the live guard state');
});

test('the office can turn payments back on without a developer', () => {
  assert.match(adminJs, /data-pg-reset/, 'the Reopen button is gone');
  assert.match(adminJs, /'\/api\/admin\/pay-guard\/reset', \{ method: 'POST' \}/, 'the button must call the reset route');
  assert.match(adminJs, /Turn payments back on now/, 'the button needs a label that says what it does');
});

test('both routes are open to a staff login, which is what Felicia and Diana have', () => {
  assert.match(routes, /\/admin\/pay-guard', requireAdmin/, 'the read route must stay behind requireAdmin');
  assert.match(routes, /\/admin\/pay-guard\/reset', requireAdmin/, 'the reset route must stay behind requireAdmin');
  assert.match(routes, /requireAuth\(\['staff', 'admin', 'super_admin'\]\)/,
    'requireAdmin must keep accepting staff — a staff login is what the office signs in with');
});

test('the paused message says nobody was charged and how to take money meanwhile', () => {
  // Felicia reads this while a member is on the phone saying their card failed.
  assert.match(adminJs, /Online card payments are paused/);
  assert.match(adminJs, /Nobody was charged/, 'the first question is whether members were charged');
  assert.match(adminJs, /over the phone/, 'it has to say how to take the payment instead');
  assert.match(adminJs, /come back on their own/, 'and that it lifts without anyone doing anything');
});

test('the panel is shown even when nothing is wrong, so the switch is findable', () => {
  assert.match(adminJs, /Working normally/, 'a healthy state must still render the panel');
});

test('a failure in the panel never takes the Pay Log down with it', () => {
  const fn = adminJs.slice(adminJs.indexOf('async function initPayGuard()'));
  const body = fn.slice(0, fn.indexOf('\n  async function', 1));
  assert.match(body, /catch \(e\) \{/, 'the guard fetch must be caught');
  assert.match(adminJs, /initPayGuard\(\);\s*\/\/ never awaited/, 'and it must not be awaited');
});
