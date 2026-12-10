/* Per-account login lockout, and constant-time account recovery.

   From the Dec 10 2026 auth audit. Three sessions in thirty days walked the
   same script from three different Tor exit nodes (109.228.160.190 and
   185.220.101.17 on Nov 28, 23.129.64.168 on Dec 9): open the sign-in page,
   try three passwords exactly five seconds apart, ask for a magic link, move
   on. None got in. But nothing on the site would have stopped them if they had
   kept going, because every control we had counted requests per ADDRESS, and
   the whole point of rotating Tor circuits is that the address is free. Three
   tries per circuit sits under any per-address limit anyone would set.

   So this counts failures against the ACCOUNT. Circuits are free; a particular
   member's email is not, and that is the thing actually under attack.

   The obvious objection to account lockout is that it hands anyone a way to
   lock a member out by guessing badly at them on purpose. Two things make that
   acceptable here:

     - The threshold is well clear of real use. In the month of logs behind
       this, the most any genuine member fumbled was five in a row, and the
       usual shape is two or three then a magic link. Ten in fifteen minutes is
       not a person who has forgotten their password.
     - A locked account can still sign in. The lockout covers the PASSWORD
       door only: the emailed magic link and the password-reset link both still
       work, and both prove far more than a password does. So the worst an
       attacker achieves is making a member use the link in their inbox.

   A correct password clears the count, so somebody who gets it right on the
   ninth go is not then locked out.

   The refusal is byte-identical to a wrong password — same status, same text.
   Saying "this account is locked" would confirm the address exists, and would
   tell whoever is doing the guessing that they are getting somewhere. */

export const LOCKOUT = {
  attempts: 10,          // failures in the window before the password door shuts
  windowMs: 15 * 60_000, // how far back failures are counted
  cooldownMs: 15 * 60_000, // how long it stays shut
};

/* In memory on purpose, like the payment guard: it has to answer on every
   sign-in with no round trip, and a restart losing it is harmless — an
   attacker mid-run simply starts the count again from zero while a locked-out
   member gets in sooner. */
const failures = new Map();   // email -> { at: number[], until: number }

const key = (email) => String(email || '').trim().toLowerCase();

function prune(now) {
  const cut = now - LOCKOUT.windowMs;
  for (const [k, rec] of failures) {
    rec.at = rec.at.filter((t) => t >= cut);
    if (!rec.at.length && (!rec.until || rec.until <= now)) failures.delete(k);
  }
}

/** Is the password door shut for this account right now? */
export function accountLocked(email, now = Date.now()) {
  const rec = failures.get(key(email));
  return !!(rec && rec.until && now < rec.until);
}

/** Record a wrong password. Returns whether that shut the door. */
export function noteLoginFailure(email, now = Date.now()) {
  prune(now);
  const k = key(email);
  if (!k) return { locked: false, count: 0 };
  const rec = failures.get(k) || { at: [], until: 0 };
  rec.at.push(now);
  if (rec.at.length >= LOCKOUT.attempts && now >= (rec.until || 0)) {
    rec.until = now + LOCKOUT.cooldownMs;
    failures.set(k, rec);
    return { locked: true, count: rec.at.length, until: new Date(rec.until) };
  }
  failures.set(k, rec);
  return { locked: false, count: rec.at.length };
}

/** A correct password (or a magic link) clears the run. */
export function clearLoginFailures(email) {
  failures.delete(key(email));
}

/** For the admin view and the tests. Never returns the addresses themselves. */
export function lockoutState(now = Date.now()) {
  prune(now);
  let locked = 0;
  for (const rec of failures.values()) if (rec.until && now < rec.until) locked++;
  return { tracked: failures.size, locked };
}

export function resetLockouts() { failures.clear(); }

/* Constant-time account recovery.

   /auth/forgot and /auth/magic/request have always answered with the same
   generic sentence whether or not the address has an account — but they did
   not take the same TIME. When the account existed they awaited an email send
   before replying; when it did not they replied straight away. In the logs
   that is ~160-215ms against ~4-9ms, which tells anyone watching exactly what
   the wording refuses to. (It is how this audit established that the address
   the Tor prober was guessing has no account here: both of its requests came
   back in single-digit milliseconds.)

   The fix is to stop making the answer wait on the work. Reply first, then do
   the lookup and the send. Both paths now return on the same path in the same
   time, and nothing about the account is observable from the outside.

   Failures still reach the log, they just no longer reach the caller — which
   was already true, since the caller always got the same sentence. */
export function afterResponse(fn) {
  // setImmediate rather than a bare promise so the response is flushed first.
  setImmediate(() => { Promise.resolve().then(fn).catch((e) => console.error('[auth] background task failed:', e && e.message)); });
}
