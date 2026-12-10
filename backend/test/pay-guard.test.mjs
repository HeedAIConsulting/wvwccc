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

   Run: npm test */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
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

test('Turnstile is inert until a secret is set, so shipping it cannot block a payer', async () => {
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
