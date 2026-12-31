/* A member tried to pay, could not, and nobody was told (Dec 31 2026).

   Three weeks of December: seven payers refused with no successful retry,
   about $3,875, the largest a $1,100 sponsorship and one of them a $400
   renewal refused twice on Dec 31. Each wrote a Pay Log row and sent nothing,
   because the only email on the decline path is the breaker's, and the breaker
   never fired. (The payers are not named here or in any committed file: a
   refused card is the member's business. They are in Admin -> Pay Log.)

   The second test is the one that makes this safe to ship: in the same three
   weeks four payers declined once and paid on the retry, so an alert on the
   first decline would have been a false alarm nearly half the time.

   Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  PENDING_KEY, GRACE_MS, declineKey, readPending, foldDecline,
  dueDeclines, prunePending, declineAlert, recordDecline, clearDeclinesFor, sweepDeclines,
} from '../pay-declines.js';

// A repo with just the two things this module touches.
function fakeRepo(orders = []) {
  const settings = new Map();
  return {
    orders,
    getSetting: async (k) => settings.get(k),
    setSetting: async (k, v) => { settings.set(k, v); },
    listOrders: async () => orders,
    pending: () => readPending(settings.get(PENDING_KEY)),
  };
}
function stubMailer() {
  const sent = [];
  return { sent, send: async (m) => { sent.push(m); return { ok: true }; }, notifyTo: () => 'felicia@woodlandhillscc.net' };
}
const LISA = {
  email: 'payer1@example.com', name: 'Test Payer One', phone: '818-555-0100',
  what: 'Membership renewal', amount: 400, kind: 'payment', sku: 'payment:membership-renewal',
  reason: 'Do Not Honor',
};
const iso = (ms) => new Date(ms).toISOString();

test('a refused payment with no retry reaches the office', async () => {
  const repo = fakeRepo();
  const mail = stubMailer();
  const t0 = Date.parse('2026-12-31T20:41:00Z');
  await recordDecline(repo, LISA, iso(t0));

  // Still inside the grace period: she may yet come back.
  assert.equal((await sweepDeclines(repo, mail, t0 + GRACE_MS - 1000)).sent, 0, 'alerted before giving her a chance to retry');
  assert.equal(mail.sent.length, 0);

  const out = await sweepDeclines(repo, mail, t0 + GRACE_MS + 1000);
  assert.equal(out.sent, 1);
  assert.equal(out.due, 1);
  assert.equal(mail.sent.length, 1);
  const { subject, text } = mail.sent[0];
  assert.match(subject, /Test Payer One/);
  assert.match(subject, /\$400\.00/);
  assert.match(text, /payer1@example\.com/);
  assert.match(text, /818-555-0100/, 'the office has to be able to call them');
  assert.match(text, /Membership renewal/);
  assert.match(text, /Do Not Honor/, 'the gateway reason decides what that call is about');
  assert.match(text, /Nothing was charged/);
});

test('a decline the payer fixes on the retry is never mentioned', async () => {
  // Dec 15: an $800 renewal declined and paid in the same minute. Three others
  // did the same in those three weeks, the slowest after eight minutes.
  const t0 = Date.parse('2026-12-15T00:56:00Z');
  const repo = fakeRepo([
    { email: 'payer5@example.com', status: 'paid', amount: 800, created: iso(t0 + 40_000) },
  ]);
  const mail = stubMailer();
  await recordDecline(repo, {
    email: 'payer5@example.com', name: 'Test Payer Five', phone: '818-555-0177',
    what: 'Membership renewal', amount: 800, reason: 'Insufficient funds',
  }, iso(t0));

  const out = await sweepDeclines(repo, mail, t0 + GRACE_MS + 1000);
  assert.equal(out.sent, 0, 'a member who sorted it out themselves is not a job for the office');
  assert.equal(mail.sent.length, 0);
  assert.deepEqual(Object.keys(repo.pending()), [], 'and is forgotten rather than left pending for ever');
});

test('an approved payment clears what that payer was about to be chased for', async () => {
  const repo = fakeRepo();
  await recordDecline(repo, LISA, iso(Date.now()));
  assert.equal(Object.keys(repo.pending()).length, 1);
  assert.equal(await clearDeclinesFor(repo, 'PAYER1@Example.com '), 1, 'the address is matched however it was typed');
  assert.deepEqual(Object.keys(repo.pending()), []);
});

test('a payment made BEFORE the decline does not silence it', async () => {
  /* The trap in the live data: the Dec 31 payer whose $400 renewal was refused
     twice had bought a $35 breakfast ticket two days earlier. Comparing against
     any payment they had ever made would have hidden the very case this was
     built for. */
  const t0 = Date.parse('2026-12-31T20:41:00Z');
  const repo = fakeRepo([
    { email: 'payer1@example.com', status: 'paid', amount: 35, created: '2026-12-29T00:59:00Z' },
  ]);
  const mail = stubMailer();
  await recordDecline(repo, LISA, iso(t0));
  assert.equal((await sweepDeclines(repo, mail, t0 + GRACE_MS + 1000)).sent, 1);
  assert.match(mail.sent[0].subject, /Test Payer One/);
});

test('repeated attempts at the same payment are one record and one email', async () => {
  // A $400 sponsorship refused four times across Dec 15-18.
  const repo = fakeRepo();
  const mail = stubMailer();
  const t0 = Date.parse('2026-12-15T02:17:00Z');
  const a = { email: 'casio@example.com', name: 'Test Payer Four', phone: '818-555-0144', what: 'Sponsorship', amount: 400, reason: 'Do Not Honor' };
  await recordDecline(repo, a, iso(t0));
  await recordDecline(repo, a, iso(t0 + 60_000));
  await recordDecline(repo, a, iso(t0 + 180_000));

  const keys = Object.keys(repo.pending());
  assert.equal(keys.length, 1, 'four tries at one payment is one thing to call about');
  assert.equal(repo.pending()[keys[0]].attempts, 3);

  // The clock runs from the LAST attempt: somebody still trying is not interrupted.
  assert.equal((await sweepDeclines(repo, mail, t0 + 180_000 + GRACE_MS - 1000)).sent, 0);
  await sweepDeclines(repo, mail, t0 + 180_000 + GRACE_MS + 1000);
  assert.equal(mail.sent.length, 1);
  assert.match(mail.sent[0].text, /3 times/);
});

test('the office is told once, not every five minutes', async () => {
  const repo = fakeRepo();
  const mail = stubMailer();
  const t0 = Date.now() - GRACE_MS - 60_000;
  await recordDecline(repo, LISA, iso(t0));
  await sweepDeclines(repo, mail, Date.now());
  await sweepDeclines(repo, mail, Date.now() + 5 * 60_000);
  await sweepDeclines(repo, mail, Date.now() + 10 * 60_000);
  assert.equal(mail.sent.length, 1);
});

test('the timer and the Pay Log sweeping at once still send one email', async () => {
  // Both triggers can land together and read the same pending map before
  // either writes it back.
  const repo = fakeRepo();
  const mail = stubMailer();
  const t0 = Date.now() - GRACE_MS - 60_000;
  await recordDecline(repo, LISA, iso(t0));
  await Promise.all([
    sweepDeclines(repo, mail, Date.now()),
    sweepDeclines(repo, mail, Date.now()),
    sweepDeclines(repo, mail, Date.now()),
  ]);
  assert.equal(mail.sent.length, 1);
});

test('several in one sweep are one list, largest first', async () => {
  const repo = fakeRepo();
  const mail = stubMailer();
  const t0 = Date.now() - GRACE_MS - 60_000;
  await recordDecline(repo, LISA, iso(t0));
  await recordDecline(repo, { email: 'ec@example.com', name: 'Test Payer Two', phone: '818-555-0122', what: 'Sponsorship', amount: 1100, reason: 'Expired card' }, iso(t0));
  await recordDecline(repo, { email: 'im@example.com', name: 'Test Payer Three', phone: '818-555-0133', what: 'Health and Wellness', amount: 100, reason: 'Account Closed' }, iso(t0));

  const out = await sweepDeclines(repo, mail, Date.now());
  assert.equal(out.sent, 1, 'three failures is one email, not three');
  assert.equal(out.due, 3);
  const { subject, text } = mail.sent[0];
  assert.match(subject, /3 card payments failed/);
  assert.match(subject, /\$1,?600\.00|\$1600\.00/);
  assert.ok(text.indexOf('Test Payer Two') < text.indexOf('Test Payer One'), 'biggest first');
  assert.ok(text.indexOf('Test Payer One') < text.indexOf('Test Payer Three'));
});

test('a later attempt after the office was told starts a fresh alert', async () => {
  const alerted = { ...foldDecline(null, LISA, iso(Date.now() - 86_400_000)), alerted: iso(Date.now() - 86_400_000) };
  const next = foldDecline(alerted, LISA);
  assert.equal(next.attempts, 1, 'a new run, not attempt five of a closed one');
  assert.equal(next.alerted, null);
});

test('records are keyed by payer, item and price', () => {
  assert.equal(declineKey({ email: 'A@B.com', sku: 'payment:x', amount: 400 }), 'a@b.com|payment:x|400.00');
  assert.notEqual(declineKey({ email: 'a@b.com', sku: 'payment:x', amount: 400 }), declineKey({ email: 'a@b.com', sku: 'payment:x', amount: 500 }));
  // No sku (a plain membership) falls back to the kind rather than colliding.
  assert.equal(declineKey({ email: 'a@b.com', kind: 'membership', amount: 575 }), 'a@b.com|membership|575.00');
});

test('nothing is recorded without an address to chase', async () => {
  const repo = fakeRepo();
  assert.equal(await recordDecline(repo, { ...LISA, email: '' }), null);
  assert.deepEqual(Object.keys(repo.pending()), []);
});

test('pending records are capped and dealt-with ones expire', () => {
  const many = {};
  for (let i = 0; i < 400; i++) many[`p${i}@x.com|s|1.00`] = { last: iso(Date.now() - i * 1000), amount: 1 };
  assert.ok(Object.keys(prunePending(many)).length <= 200, 'a flood cannot grow the record without bound');

  const old = { 'a@x.com|s|1.00': { last: iso(Date.now() - 60 * 86_400_000), alerted: iso(Date.now() - 60 * 86_400_000), amount: 1 } };
  assert.deepEqual(Object.keys(prunePending(old)), [], 'last month\'s closed alert is forgotten');

  const unsent = { 'b@x.com|s|1.00': { last: iso(Date.now() - 60 * 86_400_000), alerted: null, amount: 1 } };
  assert.equal(Object.keys(prunePending(unsent)).length, 1, 'but one never sent is kept');
});

test('a flood that trips the breaker is not recorded as members to call', () => {
  /* Dec 10's 175 attempts carried one name, one address and one $1.00 sku, so
     they would fold into a single record — but the breaker's own email already
     covers an attack, and there is nobody to call back. The route must skip
     recordDecline when the decline tripped it. */
  const routes = readFileSync(new URL('../chamber-routes.js', import.meta.url), 'utf8');
  assert.match(routes, /if \(!hit\.tripped\) \{\s*\n\s*payDeclines\.recordDecline\(/,
    'recordDecline must sit behind !hit.tripped in the /api/pay decline branch');
});

test('the sweep runs off the Pay Log as well as the timer', () => {
  // Render sleeps, so a five-minute timer alone is not something to rely on.
  const routes = readFileSync(new URL('../chamber-routes.js', import.meta.url), 'utf8');
  const payLog = routes.slice(routes.indexOf("router.get('/admin/orders'"));
  assert.match(payLog.slice(0, 700), /payDeclines\.sweepDeclines\(repo\)/,
    'Admin → Pay Log is the lazy half of the sweep');
});

test('PAY_DECLINE_ALERTS=off stops it dead', async () => {
  const repo = fakeRepo();
  const mail = stubMailer();
  process.env.PAY_DECLINE_ALERTS = 'off';
  try {
    assert.equal(await recordDecline(repo, LISA, iso(Date.now() - GRACE_MS - 1000)), null);
    assert.equal((await sweepDeclines(repo, mail, Date.now())).sent, 0);
    assert.equal(mail.sent.length, 0);
  } finally { delete process.env.PAY_DECLINE_ALERTS; }
});

test('dueDeclines leaves out anyone already told or still in the window', () => {
  const now = Date.now();
  const pending = {
    'a@x.com|s|1.00': { last: iso(now - GRACE_MS - 1000), alerted: null, amount: 10, email: 'a@x.com', first: iso(now - GRACE_MS - 1000) },
    'b@x.com|s|1.00': { last: iso(now - 1000), alerted: null, amount: 20, email: 'b@x.com', first: iso(now - 1000) },
    'c@x.com|s|1.00': { last: iso(now - GRACE_MS - 1000), alerted: iso(now), amount: 30, email: 'c@x.com', first: iso(now - GRACE_MS - 1000) },
  };
  assert.deepEqual(dueDeclines(pending, now).map(([k]) => k), ['a@x.com|s|1.00']);
});

test('the single-payer email names the member, not a count', () => {
  const r = foldDecline(null, LISA);
  const { subject, text } = declineAlert([['k', r]]);
  assert.match(subject, /^Card payment failed — Test Payer One \(\$400\.00\)$/);
  assert.doesNotMatch(text, /1 people/);
  assert.match(text, /Admin → Pay Log/);
});
