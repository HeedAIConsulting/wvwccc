/* From the Dec 10 2026 auth audit.

   Three sessions in thirty days ran the same script from three different Tor
   exits — open the sign-in page, try three passwords exactly five seconds
   apart, ask for a magic link, leave. Every control on the site counted
   requests per address, and rotating circuits makes addresses free, so three
   tries per circuit sat under any per-address limit. Nothing would have
   stopped them continuing.

   The first test is that scenario: an attacker with a fresh address every
   attempt still runs out, because the count is kept against the ACCOUNT.

   The rest guard the thing that makes account lockout safe to ship — that a
   member locked out by someone ELSE's guessing is not shut out of their own
   account, because the emailed link still works — and the constant-time
   recovery endpoints.

   Run: npm test */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  accountLocked, noteLoginFailure, clearLoginFailures, lockoutState, resetLockouts,
  afterResponse, LOCKOUT,
} from '../auth-guard.js';

const VICTIM = 'member@example.com';

beforeEach(() => resetLockouts());

test('rotating the source address no longer buys unlimited guesses', () => {
  // The real pattern: 3 tries, new Tor circuit, 3 more, and so on. The source
  // changes every time and is never consulted.
  let attempts = 0;
  while (!accountLocked(VICTIM) && attempts < 100) {
    noteLoginFailure(VICTIM);   // a different exit node each time; irrelevant here
    attempts++;
  }
  assert.ok(accountLocked(VICTIM), 'the account closes its password door');
  assert.equal(attempts, LOCKOUT.attempts, `after exactly ${LOCKOUT.attempts} failures`);
});

test('the threshold sits above how a real member actually fumbles', () => {
  // The worst genuine run in the month of logs behind this was five.
  for (let i = 0; i < 5; i++) noteLoginFailure(VICTIM);
  assert.equal(accountLocked(VICTIM), false, 'five wrong tries is a person, not an attack');
});

test('getting the password right clears the run', () => {
  for (let i = 0; i < LOCKOUT.attempts - 1; i++) noteLoginFailure(VICTIM);
  clearLoginFailures(VICTIM);
  for (let i = 0; i < LOCKOUT.attempts - 1; i++) noteLoginFailure(VICTIM);
  assert.equal(accountLocked(VICTIM), false, 'the ninth-go success is not then punished');
});

test('one account locking does not touch anybody else', () => {
  for (let i = 0; i < LOCKOUT.attempts; i++) noteLoginFailure(VICTIM);
  assert.equal(accountLocked(VICTIM), true);
  assert.equal(accountLocked('someone.else@example.com'), false);
  assert.equal(lockoutState().locked, 1);
});

test('the magic link is the way back in for a member locked out by someone else', () => {
  // This is what makes account lockout safe: the worst an attacker achieves
  // is making the member use the link in their inbox.
  for (let i = 0; i < LOCKOUT.attempts; i++) noteLoginFailure(VICTIM);
  assert.equal(accountLocked(VICTIM), true);
  clearLoginFailures(VICTIM);            // what /auth/magic/verify now does
  assert.equal(accountLocked(VICTIM), false);
});

test('the address is matched however it is typed', () => {
  for (let i = 0; i < LOCKOUT.attempts; i++) noteLoginFailure('  MEMBER@Example.COM ');
  assert.equal(accountLocked(VICTIM), true, 'case and spacing cannot buy a fresh count');
});

test('a lockout lifts on its own', () => {
  const t0 = Date.now();
  for (let i = 0; i < LOCKOUT.attempts; i++) noteLoginFailure(VICTIM, t0);
  assert.equal(accountLocked(VICTIM, t0), true);
  assert.equal(accountLocked(VICTIM, t0 + LOCKOUT.cooldownMs + 1), false, 'nobody has to be phoned to undo it');
});

test('failures age out of the window', () => {
  const t0 = Date.now();
  for (let i = 0; i < LOCKOUT.attempts - 1; i++) noteLoginFailure(VICTIM, t0);
  // A single fresh failure long after must not be the straw that locks it.
  const later = t0 + LOCKOUT.windowMs + 1000;
  const hit = noteLoginFailure(VICTIM, later);
  assert.equal(hit.locked, false);
  assert.equal(accountLocked(VICTIM, later), false);
});

test('the tracker does not grow without bound', () => {
  const t0 = Date.now();
  for (let i = 0; i < 50; i++) noteLoginFailure(`throwaway${i}@example.com`, t0);
  assert.equal(lockoutState(t0).tracked, 50);
  assert.equal(lockoutState(t0 + LOCKOUT.windowMs + LOCKOUT.cooldownMs + 1000).tracked, 0);
});

test('the admin view never hands back the addresses themselves', () => {
  for (let i = 0; i < LOCKOUT.attempts; i++) noteLoginFailure(VICTIM);
  const st = lockoutState();
  assert.deepEqual(Object.keys(st).sort(), ['locked', 'tracked']);
  assert.ok(!JSON.stringify(st).includes('example.com'));
});

test('recovery work runs after the response, so both answers take the same time', async () => {
  // The leak was that an address WITH an account awaited an email send before
  // replying (~200ms) and one without replied at once (~4ms).
  const order = [];
  await new Promise((resolve) => {
    afterResponse(async () => { order.push('work'); resolve(); });
    order.push('responded');
  });
  assert.deepEqual(order, ['responded', 'work'], 'the reply is flushed before any lookup or send');
});

test('a failure in that background work never reaches the caller', async () => {
  // The caller already gets the same sentence either way; a thrown error must
  // not become an unhandled rejection that takes the process down.
  let logged = false;
  const realError = console.error;
  console.error = () => { logged = true; };
  try {
    afterResponse(async () => { throw new Error('mail provider down'); });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(logged, true, 'it is logged for us');
  } finally { console.error = realError; }
});
