/* Dec 11 2026 — the "I am human" box on the card checkout.

   AGMS asked for a CAPTCHA after the Dec 10 card testing. The server check
   shipped first and switched itself on while checkout.html had no box, so
   every real card payment was refused for a day (Felicia's $5 test, Marcia
   Israel). These hold the box and the check to one switch, PAY_TURNSTILE:
   the page asks the server whether to show the box, and sends what it gets.

   They read the shipped files, so a refactor that drops a piece fails here.

   Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const js = read('../../js/chamber.js');
const routes = read('../chamber-routes.js');
const server = read('../../server.js');

const checkout = js.slice(js.indexOf('const cfg = window.WVWCCC_PAY'), js.indexOf('// ── Generic lead/contact form'));

test('the server says whether the checkout needs the box, from the same switch it checks', () => {
  assert.match(routes, /router\.get\('\/pay-human-check'/, 'the route the checkout asks is gone');
  const route = routes.slice(routes.indexOf("router.get('/pay-human-check'"), routes.indexOf("router.post('/pay'"));
  assert.match(route, /required: turnstileEnabled\(\)/,
    'it must answer from turnstileEnabled(), the same function verifyTurnstile uses on /api/pay');
});

test('asking costs a payer none of their payment attempts', () => {
  // server.js limits /api/pay to six requests a quarter-hour per address, and
  // app.use matches every path under it. A page load must not spend one.
  assert.match(server, /app\.use\('\/api\/pay', payLimiter\)/);
  assert.doesNotMatch(routes, /router\.get\('\/pay\/human-check'/, 'the question must not sit under /pay/');
  assert.match(checkout, /ChamberAPI\.url\('\/api\/pay-human-check'\)/);
});

test('the box is shown only when the server asks for it', () => {
  assert.match(checkout, /j && j\.required\) \{ humanCheck = true; mountTurnstile\(form, payBtnEl\)/,
    'the page must mount the box when, and because, the server says it checks');
});

test('the token goes to /api/pay with the payment', () => {
  assert.match(checkout, /turnstileToken: ChamberAPI\.turnstileToken\(form\)/,
    'pay-guard.js reads req.body.turnstileToken; without it every checked payment is refused');
});

test('no box ticked: the page says so before the card is sent anywhere', () => {
  const submit = checkout.slice(checkout.indexOf("form.addEventListener('submit'"));
  const guard = submit.indexOf('humanCheck && !ChamberAPI.turnstileToken(form)');
  assert.ok(guard > 0, 'submit must check for a token when the box is required');
  assert.ok(guard < submit.indexOf('window.CollectJS.startPaymentRequest()'),
    'the check must come before the card is tokenized');
  assert.match(checkout, /call the Chamber office at \(818\) 347-4737 to pay by phone/,
    'if no box appears the payer needs another way to pay');
});

test('a refused payment gets a fresh box, because each token works once', () => {
  assert.match(checkout, /if \(!data\.ok\) \{ resetTurnstile\(form\); return showErr/);
  assert.match(checkout, /catch \(e\) \{ resetTurnstile\(form\); showErr\('Could not complete payment/);
});
