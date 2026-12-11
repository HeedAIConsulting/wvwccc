/* Dec 10 2026 — AGMS disabled the Chamber's gateway over card testing: one
   host posting tokenised cards at /api/pay two to four times a second, $1
   "Membership renewal" sales, all failing CVV REQUIRED.

   The 20-per-15-minutes limiter that was supposed to stop it never fired —
   not one 429 in the day's logs. It keys on `req.ip`, and with
   `trust proxy: 1` that is the LAST X-Forwarded-For entry, which behind
   Cloudflare is the relaying edge server and changes almost every request. So
   every request got a fresh counter.

   The first test is that bug, written as the production proxy chain: a fixed
   attacker address with a rotating hop in front of it. It fails against the
   old `req.ip` keying and passes against `clientIp`. The rest cover the
   decline breaker, which is the half that does not depend on addresses at all.

   Dec 11 2026: AGMS enabled an account-level failsafe — past a set number of
   declines an hour they disable the gateway until a person reactivates it. The
   global window therefore counts over an hour, not fifteen minutes, so our
   breaker always trips first. The paced-flood test below is that regression:
   nine declines a batch never reaches the threshold of a fifteen-minute
   window, so the old shape never fired while the flood sailed past AGMS.

   Dec 11 2026: the captcha gate added to /api/pay with this file refused every
   card payment for twenty-two hours. TURNSTILE_SECRET is set on production, but
   the paid checkout mounts no widget, so there was never a token to send. The
   test below said it was inert — because the test environment has no secret.
   The last two tests are that gap: one keeps the gate and the widget in step,
   the other accepts the field name the browser actually posts.

   Run: npm test */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  clientIp, ipKey, checkPayAllowed, notePayResult, guardState, resetPayGuard,
  verifyTurnstile, turnstileEnabled, THRESHOLDS,
} from '../pay-guard.js';

// A request as Express hands it to us behind Cloudflare + Render.
const reqFrom = (attacker, edge = '172.68.1.1') => ({
  headers: { 'x-forwarded-for': `${attacker}, ${edge}` },
  // What `trust proxy: 1` computes: the last hop, i.e. the Cloudflare edge.
  ip: edge,
  socket: { remoteAddress: '10.0.0.1' },
  body: {},
});

beforeEach(() => resetPayGuard());

test('the attacker is identified by their own address, not the relaying edge', () => {
  const req = reqFrom('105.155.87.183', '172.68.44.9');
  assert.equal(clientIp(req), '105.155.87.183');
  assert.notEqual(clientIp(req), req.ip, 'req.ip is the Cloudflare edge — that is the bug');
});

test('Cloudflare’s own header wins when it is present', () => {
  const req = { headers: { 'cf-connecting-ip': '105.155.87.183', 'x-forwarded-for': '9.9.9.9, 172.68.1.1' }, ip: '172.68.1.1' };
  assert.equal(clientIp(req), '105.155.87.183');
});

test('one attacker behind a rotating edge is ONE key, not a fresh one each time', () => {
  // The regression. Keyed the old way these are 50 different buckets.
  const keys = new Set();
  for (let i = 0; i < 50; i++) keys.add(ipKey(reqFrom('105.155.87.183', `172.68.${i}.${i + 1}`)));
  assert.equal(keys.size, 1, 'the flood must count against a single bucket');

  const oldKeys = new Set();
  for (let i = 0; i < 50; i++) oldKeys.add(reqFrom('105.155.87.183', `172.68.${i}.${i + 1}`).ip);
  assert.equal(oldKeys.size, 50, 'and this is why the old limiter never fired');
});

test('an address that keeps getting declined is refused before the gateway', () => {
  const req = reqFrom('105.155.87.183');
  assert.equal(checkPayAllowed(req), null, 'first attempt goes through');
  for (let i = 0; i < THRESHOLDS.perIpDeclines; i++) notePayResult(req, false);
  const blocked = checkPayAllowed(req);
  assert.ok(blocked, 'refused after repeated declines');
  assert.equal(blocked.reason, 'ip-declines');
  assert.match(blocked.error, /347-4737/, 'tells them how to pay instead');
  assert.doesNotMatch(blocked.error, /cvv|card number|expir/i, 'never says WHY a card failed');
});

test('a flood from many addresses still trips the breaker', () => {
  // Rotating source addresses defeat any per-address limit; this is the
  // defence that does not care about addresses.
  for (let i = 0; i < THRESHOLDS.globalDeclines; i++) {
    notePayResult(reqFrom(`45.9.0.${i}`), false);
  }
  assert.equal(guardState().open, true);
  const fresh = checkPayAllowed(reqFrom('203.0.113.7'));
  assert.ok(fresh, 'the gateway is left alone entirely');
  assert.equal(fresh.status, 503);
  assert.equal(fresh.reason, 'breaker-open');
});

test('the breaker reports when it opened and when it lifts', () => {
  for (let i = 0; i < THRESHOLDS.globalDeclines; i++) notePayResult(reqFrom(`45.9.0.${i}`), false);
  const st = guardState();
  assert.ok(st.until && Date.parse(st.until) > Date.now(), 'it lifts by itself');
  assert.ok(Date.parse(st.until) - Date.now() <= THRESHOLDS.cooldownMs + 1000);
});

test('a real sale clears the run — a fumbled card never trips it', () => {
  const buyer = reqFrom('24.6.100.20');
  notePayResult(buyer, false);   // wrong expiry
  notePayResult(buyer, false);   // wrong CVV
  notePayResult(buyer, true);    // then it goes through
  assert.equal(checkPayAllowed(buyer), null, 'the buyer is not left blocked');
  assert.equal(guardState().declines, 0);
});

test('declines age out of the window', () => {
  const req = reqFrom('105.155.87.183');
  const old = Date.now() - THRESHOLDS.windowMs - 1000;
  for (let i = 0; i < THRESHOLDS.perIpDeclines; i++) notePayResult(req, false, old);
  assert.equal(checkPayAllowed(req), null, 'yesterday’s attack does not block today’s member');
});

test('the office can reopen payments early', () => {
  for (let i = 0; i < THRESHOLDS.globalDeclines; i++) notePayResult(reqFrom(`45.9.0.${i}`), false);
  assert.equal(guardState().open, true);
  resetPayGuard();
  assert.equal(guardState().open, false);
  assert.equal(checkPayAllowed(reqFrom('203.0.113.7')), null);
});

test('the thresholds sit above real Chamber traffic and below an attack', () => {
  // The flood ran 175 attempts in 14 minutes, peaking at 42 in one minute.
  // The Chamber takes a handful of payments a day, nearly all approved.
  assert.ok(THRESHOLDS.globalDeclines >= 8 && THRESHOLDS.globalDeclines <= 25);
  assert.ok(THRESHOLDS.perIpDeclines >= 3);
});

/* NOT a statement about production, which has a secret set. This covers dev
   and CI only; the gate's real safety is the test two below. */
test('with no secret in the environment, verification is skipped', async () => {
  delete process.env.TURNSTILE_SECRET;
  assert.equal(turnstileEnabled(), false);
  const r = await verifyTurnstile({ headers: {}, body: {} });
  assert.equal(r.ok, true);
  assert.equal(r.skipped, true);
});

test('with a secret set, a missing token is refused and a good one passes', async () => {
  process.env.TURNSTILE_SECRET = 'test-secret';
  try {
    const missing = await verifyTurnstile({ headers: {}, body: {} });
    assert.equal(missing.ok, false);
    const good = await verifyTurnstile(
      { headers: {}, body: { turnstileToken: 'tok' } },
      async () => ({ json: async () => ({ success: true }) }),
    );
    assert.equal(good.ok, true);
    // What the Turnstile widget actually posts. Reading only turnstileToken is
    // how a correctly mounted widget still gets the payer refused.
    const widget = await verifyTurnstile(
      { headers: {}, body: { 'cf-turnstile-response': 'tok' } },
      async () => ({ json: async () => ({ success: true }) }),
    );
    assert.equal(widget.ok, true);
  } finally { delete process.env.TURNSTILE_SECRET; }
});

test('Cloudflare being unreachable does not take the checkout down', async () => {
  process.env.TURNSTILE_SECRET = 'test-secret';
  try {
    const r = await verifyTurnstile(
      { headers: {}, body: { turnstileToken: 'tok' } },
      async () => { throw new Error('network down'); },
    );
    assert.equal(r.ok, true, 'fails open — a dead CAPTCHA must not close the checkout');
    assert.equal(r.degraded, true);
  } finally { delete process.env.TURNSTILE_SECRET; }
});

test('a flood paced under the burst threshold still trips — it cannot sit in the gap', () => {
  /* The attack a fifteen-minute global window could not see. Nine declines a
     batch never reaches ten, so a quarter-hour counter never fires, while more
     than thirty an hour reach the gateway — well past the declines-an-hour
     AGMS disables the account at. Counted over an hour, ours trips first. */
  assert.ok(9 < THRESHOLDS.globalDeclines, 'nine a batch is deliberately under the burst threshold');
  const t0 = Date.now();
  let caught = null;
  for (let batch = 0; batch < 4 && !caught; batch++) {
    for (let i = 0; i < 9 && !caught; i++) {
      // Batches sit 16 minutes apart, so no two of them ever share a
      // fifteen-minute window: nothing here is a burst.
      const at = t0 + batch * 16 * 60_000 + i * 1000;
      if (notePayResult(reqFrom(`45.9.${batch}.${i}`), false, at).tripped) caught = { batch, i };
    }
  }
  assert.ok(caught, 'the breaker must catch a paced flood, not only a burst');
  assert.equal(caught.batch, 1, 'caught in the second batch, inside twenty minutes');
});

test('the two windows are separate — a fumbled card is not an hour in the cold', () => {
  assert.ok(THRESHOLDS.windowMs < THRESHOLDS.globalWindowMs, 'the per-address window stays the shorter one');
  const buyer = reqFrom('24.6.100.20');
  const earlier = Date.now() - THRESHOLDS.windowMs - 1000;
  for (let i = 0; i < THRESHOLDS.perIpDeclines; i++) notePayResult(buyer, false, earlier);
  assert.equal(checkPayAllowed(buyer), null, 'back in a quarter of an hour later, not an hour');
  // Still counted in the global hour, just no longer held against them.
  assert.equal(guardState().open, false);
  assert.equal(guardState().declines, THRESHOLDS.perIpDeclines);
});

test('what we can hand the gateway in an hour stays well under the account failsafe', () => {
  /* AGMS disables the gateway past a set number of declines an hour (set
     around twenty) and a person has to turn it back on, which stops the
     office taking payment by phone too. So our ceiling has to sit under
     theirs: the most a paced flood gets through is one short of the threshold
     per window. Shortening the global window back to fifteen minutes makes
     that 36 an hour and fails here. */
  const pacedPerHour = (THRESHOLDS.globalDeclines - 1) * (3_600_000 / THRESHOLDS.globalWindowMs);
  assert.ok(pacedPerHour <= 12, `a paced flood would deliver ${pacedPerHour} declines an hour`);
  assert.equal(THRESHOLDS.globalWindowMs, 60 * 60_000);
});

/* The Dec 11 outage, as the one rule that would have caught it. A captcha on a
   route is only safe when the form that posts to it shows the widget; checking
   the shipped files rather than a copy means putting the gate back without the
   widget fails here instead of on members' cards. */
test('a captcha gate on /api/pay requires the paid checkout to mount a widget', () => {
  const routes = readFileSync(new URL('../chamber-routes.js', import.meta.url), 'utf8');
  const start = routes.indexOf("router.post('/pay'");
  assert.ok(start > 0, 'the payment route must be findable');
  const payRoute = routes.slice(start, start + 4000);
  if (!/\bawait verifyTurnstile\(/.test(payRoute)) return;   // no gate, nothing to keep in step
  const client = readFileSync(new URL('../../js/chamber.js', import.meta.url), 'utf8');
  assert.ok(
    !/if \(freeMode && form0\) mountTurnstile/.test(client),
    'the paid checkout mounts the widget only for a free RSVP, so a gate on '
    + '/api/pay refuses every card payment before the gateway is called',
  );
});

test('the payment route carries no captcha gate today', () => {
  const routes = readFileSync(new URL('../chamber-routes.js', import.meta.url), 'utf8');
  const start = routes.indexOf("router.post('/pay'");
  const payRoute = routes.slice(start, start + 4000);
  assert.ok(!/\bawait verifyTurnstile\(/.test(payRoute));
  // and the helper is still exported, ready for the day the widget is mounted
  assert.equal(typeof verifyTurnstile, 'function');
});
