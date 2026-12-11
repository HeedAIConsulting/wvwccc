/* Card-testing defences for /api/pay.

   Dec 10 2026: AGMS disabled the Chamber's gateway. Tokenised cards were
   posted at /api/pay for fourteen minutes (12:09:41-12:23:19 PST) as $1.00
   "Membership renewal" sales: 175 attempts, 155 distinct card numbers, in
   bursts peaking at 42 in a minute. That is card testing: a stolen-card list
   is run against any payment endpoint that will answer, to learn which
   numbers are still live. Nothing was approved and no money moved, but the
   volume is what got the merchant account switched off, and the Chamber
   cannot take a dues payment, a ticket or a donation while it is off.

   Read AGMS's own transaction list before reasoning about this (it arrived
   the same evening; the first read of it corrected two things an example
   screenshot had suggested). The attempts were NOT all from one address:
   most came from 105.155.87.183, but roughly one in seven came from a spread
   of residential addresses used once each, so a per-address limit alone
   would not have stopped it. And they did not all fail on our side for a
   missing CVV — only 2 of 171 were CVV REQUIRED. The rest reached the
   issuers and came back with real decline reasons, 106 of them the kind that
   confirm a live card (Do Not Honor, Insufficient funds, Pick up card). The
   attacker got the signal they came for; what they did not get was a charge.

   Why nothing stopped it. `/api/pay` has been behind a 20-per-15-minutes
   limiter since launch, and that limiter never fired once — there is not a
   single 429 in the day's logs. express-rate-limit keys on `req.ip`, and
   `req.ip` comes from `app.set('trust proxy', 1)`: trust exactly one hop, so
   Express reads the LAST entry of X-Forwarded-For. In production the chain is
   visitor → Cloudflare → Render → us, so that last entry is the Cloudflare
   edge that relayed the request, and Cloudflare answers from a different edge
   address almost every time. Every request therefore got its own fresh
   counter. The attacker's real address sat further left in the header, ignored.
   The same limiter guards /api/auth, so password-guessing was unprotected too.

   Two independent defences, because each covers the other's blind spot:

   1. Key the limiters on the real client (`clientIp`), which restores the
      per-address limits that were silently off. An attacker who forges the
      header gets a new bucket per request again, which is why there is a
      second defence that does not depend on addresses at all.

   2. A decline breaker. Card testing is, by definition, a flood of declines;
      ordinary Chamber traffic is a few payments a day and almost all approve.
      So declines are counted in a rolling window across every caller, and once
      they pass the threshold the route stops calling the gateway at all for a
      cooling-off period and emails the office. An approval clears the run,
      so a genuine payer fumbling their card never trips it. This is the part
      that would have held, and the only part that addresses the distributed
      share of the flood: it caps it at a dozen attempts (about fifty seconds
      in, on the real timeline) instead of the 171 that reached the gateway.

   Dec 11 2026: why the global window is an HOUR, not the fifteen minutes this
   shipped with. AGMS enabled an account-level failsafe at the Chamber's
   request: past a set number of declines in an hour they disable the gateway
   and every transaction fails until a human reactivates it, which takes the
   office's own phone payments down with it. A fifteen-minute window could be
   paced around — nine declines per quarter-hour never reaches ten, so nothing
   here fires, while thirty-six an hour reach AGMS, well over their limit. The
   gap between the two counters was the hole. Counting over the same hour they
   count over closes it: ours trips first, and ours is the soft one — this
   route only, it lifts by itself, and nothing else the Chamber uses to take
   money is switched off.

   It costs nothing against real traffic. It trips at ten declines in a rolling
   hour, and across 159 declines in the Chamber's whole history the worst hour
   is seven — the same seven as the worst quarter-hour, because that one bad
   afternoon was a single burst. The per-address window stays at fifteen
   minutes on purpose: sharing the hour would tell a member who mistyped their
   card three times to call the office for a full hour instead of a quarter of
   one.

   Tuned to be far above real traffic and far below an attack: see THRESHOLDS. */

/** The address the request really came from.
 *
 *  Cloudflare sets CF-Connecting-IP to the visitor and overwrites any copy the
 *  visitor sent, so it is the most trustworthy value we get on the live
 *  domain. Off Cloudflare (someone hitting the onrender.com host directly) we
 *  fall back to the LEFTMOST X-Forwarded-For entry, which is the originating
 *  client — the opposite end of the header from the one `trust proxy` reads.
 *  Both can be forged by a caller talking straight to the origin, which is
 *  exactly why the decline breaker below does not use addresses.
 */
export function clientIp(req) {
  const cf = String(req.headers['cf-connecting-ip'] || '').trim();
  if (cf) return cf;
  const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  if (xff) return xff;
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

/** keyGenerator for express-rate-limit: count against the real client. */
export const ipKey = (req) => clientIp(req);

export const THRESHOLDS = {
  // One caller's declines before that caller is refused outright.
  perIpDeclines: 3,
  // Declines from everyone together before the gateway is left alone entirely.
  globalDeclines: 10,
  // How far back ONE address's declines are counted. Short on purpose: a
  // member who mistypes their card three times is told to call the office,
  // and a quarter of an hour later they can try again.
  windowMs: 15 * 60_000,
  // How far back EVERYONE's declines are counted. An hour, to match the
  // period AGMS's account failsafe counts over, so ours always trips first.
  // Do not shorten this: a flood paced under the threshold of a shorter
  // window reaches them without ever reaching us. See the note above.
  globalWindowMs: 60 * 60_000,
  // How long the route stays shut after tripping.
  cooldownMs: 30 * 60_000,
};

/* Deliberately in memory, not the database. It has to answer on every payment
   with no round trip, it is worthless after a restart (a restart is a fresh
   start, and the attack would simply re-trip it within seconds), and a
   write-heavy counter is the last thing to put in front of a payment. */
const declines = [];          // timestamps, newest last
const byIp = new Map();       // ip -> timestamps
let trippedUntil = 0;
let trippedAt = 0;

const prune = (now) => {
  const globalCut = now - THRESHOLDS.globalWindowMs;
  while (declines.length && declines[0] < globalCut) declines.shift();
  const ipCut = now - THRESHOLDS.windowMs;
  for (const [ip, list] of byIp) {
    while (list.length && list[0] < ipCut) list.shift();
    if (!list.length) byIp.delete(ip);
  }
};

/** Should this request be allowed to reach the gateway?
 *  Returns null to proceed, or {status, error} to refuse. */
export function checkPayAllowed(req, now = Date.now()) {
  prune(now);
  if (now < trippedUntil) {
    return {
      status: 503,
      error: 'Online payment is temporarily unavailable. Please call the Chamber office at (818) 347-4737 and we will take your payment.',
      reason: 'breaker-open',
    };
  }
  const ip = clientIp(req);
  if ((byIp.get(ip) || []).length >= THRESHOLDS.perIpDeclines) {
    return {
      status: 429,
      // Says nothing about which card or why: a card tester reads error text
      // to sort live numbers from dead ones.
      error: 'Too many failed attempts from this connection. Please call the Chamber office at (818) 347-4737.',
      reason: 'ip-declines',
    };
  }
  return null;
}

/** Record what the gateway said. `approved` clears the run. */
export function notePayResult(req, approved, now = Date.now()) {
  prune(now);
  const ip = clientIp(req);
  if (approved) {
    // A real sale means this is not a card-testing run.
    declines.length = 0;
    byIp.delete(ip);
    return { tripped: false };
  }
  declines.push(now);
  const list = byIp.get(ip) || [];
  list.push(now);
  byIp.set(ip, list);

  if (declines.length >= THRESHOLDS.globalDeclines && now >= trippedUntil) {
    trippedUntil = now + THRESHOLDS.cooldownMs;
    trippedAt = now;
    return { tripped: true, declines: declines.length, ip, until: new Date(trippedUntil) };
  }
  return { tripped: false };
}

/** For the admin dashboard and tests. */
export function guardState(now = Date.now()) {
  prune(now);
  return {
    open: now < trippedUntil,
    until: trippedUntil ? new Date(trippedUntil).toISOString() : null,
    since: trippedAt ? new Date(trippedAt).toISOString() : null,
    declines: declines.length,
    addresses: byIp.size,
  };
}

/** Office override — Admin can reopen payments early once it is clearly over. */
export function resetPayGuard() {
  declines.length = 0;
  byIp.clear();
  trippedUntil = 0;
  trippedAt = 0;
}

/* Cloudflare Turnstile, the CAPTCHA AGMS asked for. Inert until
   TURNSTILE_SECRET is set, so this ships without being able to block a payer;
   the checkout only renders the widget when the public key is present. Keeping
   it off by default is deliberate: a CAPTCHA that fails closed on a bad key
   would take the checkout down exactly like the gateway being disabled did. */
/* Dec 11 2026: TURNSTILE_SECRET was ALREADY set on Render for the lead,
   contact and job forms, so keying the payment check on it alone switched it
   on for /api/pay the moment #98 deployed. The checkout never mounts the
   widget, so every card payment was refused with "complete the I am human
   check" (Felicia + a member, Dec 10-11). The payment check now needs its own
   switch, PAY_TURNSTILE=on, set only once the checkout renders the widget. */
export function turnstileEnabled() {
  return String(process.env.PAY_TURNSTILE || '').trim().toLowerCase() === 'on'
    && !!String(process.env.TURNSTILE_SECRET || '').trim();
}

export async function verifyTurnstile(req, fetchImpl = fetch) {
  if (!turnstileEnabled()) return { ok: true, skipped: true };
  const secret = String(process.env.TURNSTILE_SECRET || '').trim();
  const token = String((req.body || {}).turnstileToken || '').trim();
  if (!token) return { ok: false, error: 'Please complete the "I am human" check and try again.' };
  try {
    const r = await fetchImpl('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret, response: token, remoteip: clientIp(req) }),
    });
    const j = await r.json();
    if (j.success) return { ok: true };
    return { ok: false, error: 'That "I am human" check expired. Please try again.' };
  } catch (e) {
    // Cloudflare unreachable must not take the checkout down with it.
    console.error('[pay-guard] turnstile verify failed, allowing', e.message);
    return { ok: true, degraded: true };
  }
}
