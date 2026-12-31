/* A member tried to pay and could not, and nobody was told (Dec 31 2026).

   The decline branch of /api/pay has always written the attempt to the Pay Log
   so the office can see it, and the breaker emails them when a flood of
   declines looks like card testing. Between those two there was nothing: one
   member, one declined card, one Pay Log row nobody is watching. Three weeks of
   December found seven of them, about $3,875 — a $1,100 sponsorship, a $725 and
   two $575 memberships, a $400 sponsorship over four attempts, a $100, and a
   $400 renewal refused twice on Dec 31. Every one of them meant to pay the
   Chamber and quietly stopped.

   The payers are not named here or in any other committed file. Who was refused
   and for how much is in Admin → Pay Log, where the office can see it; a
   declined card says something about a member's own finances, and that does not
   belong in a commit message or a comment that outlives the incident.

   Why this waits instead of emailing on the spot. Most declines are a member
   fumbling an expiry date and getting it right a minute later: in the same
   three weeks four payers declined once and paid on the retry, the slowest
   after eight minutes. An
   alert on the first decline would have been wrong four times out of eleven,
   and an alert that is wrong that often is one the office learns to ignore. So
   a decline is recorded, and only becomes an email once the payer has gone
   quiet for GRACE_MS with nothing paid since. The clock restarts on each
   further attempt, so somebody still trying is never interrupted — they get one
   email after they have actually given up, naming every attempt.

   Why the record is in the database, unlike the breaker's counters. The
   breaker is deliberately in memory: it has to answer in front of a card
   charge and a restart is a fresh start. This is the opposite — a decline at
   9pm has to still be there in the morning, and Render puts the service to
   sleep. For the same reason the sweep runs both on a timer and lazily when
   the office opens the Pay Log, rather than trusting a tick to arrive.

   Keyed by payer + item + amount, so a run of attempts at the same thing is one
   record and one email however many times it is tried. The 175 attempts of the
   Dec 10 card-testing flood all carried one name, one address and one $1.00
   sku, so they would fold into a single record; a decline that trips the
   breaker is not recorded at all, because the breaker sends its own email. */
import * as email from './email.js';

export const PENDING_KEY = 'payDeclinesPending';

// How long a payer has to come back and succeed before the office is told.
// Fifteen minutes clears the slowest real retry in the Chamber's history
// (eight minutes) with room to spare.
export const GRACE_MS = Math.max(1, Number(process.env.PAY_DECLINE_GRACE_MIN || 15)) * 60_000;
// A record is forgotten this long after it was dealt with, so a payer who
// comes back next month is a fresh alert rather than a silent one.
const FORGET_MS = 30 * 86_400_000;
// Never let the map grow without bound, whatever arrives.
const MAX_RECORDS = 200;

const alertsOn = () => String(process.env.PAY_DECLINE_ALERTS || 'on').trim().toLowerCase() !== 'off';

const norm = (s) => String(s || '').trim().toLowerCase();
const money = (n) => `$${Number(n || 0).toFixed(2)}`;
const when = (iso) => new Date(iso).toLocaleString('en-US', {
  timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
});
const times = (n) => (n > 2 ? `, ${n} times` : n === 2 ? ', twice' : '');

/** One payer, one thing, one price — so retries at the same payment fold
 *  together instead of becoming an email each. */
export function declineKey({ email: addr, sku, kind, amount }) {
  return [norm(addr), norm(sku) || norm(kind), Number(amount || 0).toFixed(2)].join('|');
}

export function readPending(raw) {
  try { const v = JSON.parse(raw || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
  catch { return {}; }
}

/** Fold one declined attempt into whatever is already known about it. An
 *  attempt after the office was told starts the record over, so a member who
 *  tries again next week is reported again. */
export function foldDecline(prev, attempt, now = new Date().toISOString()) {
  const fresh = !prev || prev.alerted;
  return {
    name: String(attempt.name || (prev && prev.name) || '').slice(0, 160),
    email: norm(attempt.email) || (prev && prev.email) || '',
    phone: String(attempt.phone || (prev && prev.phone) || '').slice(0, 40),
    what: String(attempt.what || (prev && prev.what) || '').slice(0, 300),
    amount: Number(attempt.amount || 0),
    reason: String(attempt.reason || '').slice(0, 200) || (prev && prev.reason) || '',
    first: fresh ? now : prev.first,
    last: now,
    attempts: fresh ? 1 : (prev.attempts || 0) + 1,
    alerted: null,
  };
}

/** Records whose payer has gone quiet long enough, and who have not paid
 *  since. `paidSince(record)` answers the second half. */
export function dueDeclines(pending, now = Date.now(), graceMs = GRACE_MS, paidSince = () => false) {
  return Object.entries(pending || {})
    .filter(([, r]) => r && !r.alerted && Date.parse(r.last) + graceMs <= now && !paidSince(r))
    .sort((a, b) => Number(b[1].amount) - Number(a[1].amount));
}

/** Drop records that are spent: dealt with and long past, or malformed. */
export function prunePending(pending, now = Date.now()) {
  const out = {};
  const keep = Object.entries(pending || {})
    .filter(([, r]) => r && r.last && (!r.alerted || now - Date.parse(r.alerted) < FORGET_MS))
    .sort((a, b) => String(b[1].last).localeCompare(String(a[1].last)))
    .slice(0, MAX_RECORDS);
  for (const [k, v] of keep) out[k] = v;
  return out;
}

function one(r, n = 0) {
  const head = n ? `${n}. ` : '';
  return [
    `${head}${r.name || r.email || 'Someone'} — ${money(r.amount)}${r.what ? `, ${r.what}` : ''}`,
    `   ${[r.email, r.phone].filter(Boolean).join(' · ')}`,
    `   Tried ${when(r.last)}${times(r.attempts)}.${r.reason ? ` The card was refused: ${r.reason}` : ''}`,
  ].join('\n');
}

/** The office's email. One payer reads as a note about them; several read as a
 *  list, because three people to call is a list however it arrived. */
export function declineAlert(records) {
  const rs = records.map(([, r]) => r);
  const total = rs.reduce((s, r) => s + Number(r.amount || 0), 0);
  const tail = [
    '',
    'Nothing was charged. Take the payment over the phone on (818) 347-4737, or',
    'send them a payment link from Admin → Pay Log.',
    '',
    'Every attempt, including these, is listed in Admin → Pay Log.',
  ];
  if (rs.length === 1) {
    const r = rs[0];
    return {
      subject: `Card payment failed — ${r.name || r.email} (${money(r.amount)})`,
      text: [
        `${r.name || r.email} tried to pay on the website and the card was refused.`,
        `Nothing has been paid since, so this one needs a call.`,
        '',
        `Name:    ${r.name || '(not given)'}`,
        `Email:   ${r.email}`,
        r.phone ? `Phone:   ${r.phone}` : null,
        r.what ? `For:     ${r.what}` : null,
        `Amount:  ${money(r.amount)}`,
        `Tried:   ${when(r.last)}${times(r.attempts)}`,
        r.reason ? `Card:    ${r.reason}` : null,
        ...tail,
      ].filter((l) => l !== null).join('\n'),
    };
  }
  return {
    subject: `${rs.length} card payments failed — ${money(total)} not taken`,
    text: [
      `${rs.length} people tried to pay on the website and their cards were refused.`,
      `None of them has paid since. ${money(total)} in all, largest first:`,
      '',
      ...rs.map((r, i) => one(r, i + 1) + '\n'),
      ...tail.slice(1),
    ].join('\n'),
  };
}

/* ---- the three things the pay route and the sweep actually call ---- */

/** A declined attempt, remembered. Not called when the decline tripped the
 *  breaker: that sends its own email, and a card-testing run is not a member
 *  to call back. */
export async function recordDecline(repo, attempt, now = new Date().toISOString()) {
  if (!alertsOn() || !norm(attempt.email)) return null;
  const pending = prunePending(readPending(await repo.getSetting(PENDING_KEY)), Date.parse(now));
  const key = declineKey(attempt);
  pending[key] = foldDecline(pending[key], attempt, now);
  await repo.setSetting(PENDING_KEY, JSON.stringify(pending));
  return pending[key];
}

/** An approved payment settles everything that payer had outstanding. Keyed on
 *  the address rather than the item: somebody who declined on a $575 renewal
 *  and then paid $575 by a slightly different route has sorted it out, and a
 *  false alarm costs more here than a missed one. */
export async function clearDeclinesFor(repo, addr) {
  const a = norm(addr);
  if (!a) return 0;
  const pending = readPending(await repo.getSetting(PENDING_KEY));
  const keys = Object.keys(pending).filter((k) => k.startsWith(a + '|'));
  if (!keys.length) return 0;
  for (const k of keys) delete pending[k];
  await repo.setSetting(PENDING_KEY, JSON.stringify(pending));
  return keys.length;
}

/* Two things trigger the sweep — the timer and the Pay Log — so they can land
   together, both read the same pending map before either writes, and both send.
   One run at a time per process, which is all of them: the service runs a
   single instance. */
let sweeping = false;

/** Everyone who has gone quiet gets reported in one email. Runs on a timer and
 *  again whenever the office opens the Pay Log, because the service sleeps. */
export async function sweepDeclines(repo, mailer = email, now = Date.now()) {
  if (!alertsOn() || sweeping) return { sent: 0, due: 0 };
  sweeping = true;
  try { return await runSweep(repo, mailer, now); }
  finally { sweeping = false; }
}

async function runSweep(repo, mailer, now) {
  const stored = readPending(await repo.getSetting(PENDING_KEY));
  if (!Object.keys(stored).length) return { sent: 0, due: 0 };
  const pending = prunePending(stored, now);

  /* A payment that succeeded after the decline closes it even if the approval
     itself never reached clearDeclinesFor — a restart in between, or the
     office keying it in under a different item. */
  let orders = [];
  try { orders = await repo.listOrders(); } catch { orders = []; }
  const paidSince = (r) => orders.some((o) => norm(o.email) === r.email
    && String(o.status) === 'paid'
    && Date.parse(o.created || o.createdAt || 0) >= Date.parse(r.first));

  const due = dueDeclines(pending, now, GRACE_MS, paidSince);
  // Anyone who paid in the meantime is simply forgotten, with no email.
  for (const [k, r] of Object.entries(pending)) if (!r.alerted && paidSince(r)) delete pending[k];

  if (!due.length) {
    await repo.setSetting(PENDING_KEY, JSON.stringify(pending));
    return { sent: 0, due: 0 };
  }
  const { subject, text } = declineAlert(due);
  const stamp = new Date(now).toISOString();
  for (const [k] of due) if (pending[k]) pending[k].alerted = stamp;
  // Marked before the send, so a provider error cannot turn into the same
  // email every five minutes.
  await repo.setSetting(PENDING_KEY, JSON.stringify(pending));
  await mailer.send({ to: mailer.notifyTo(), subject, text });
  console.warn(`[pay-declines] told the office about ${due.length} failed payment(s)`);
  return { sent: 1, due: due.length, subject };
}

/** Timer, production only. The lazy half is on Admin → Pay Log. */
export function startDeclineSweep(repo, everyMs = 5 * 60_000) {
  if (!process.env.DATABASE_URL) return null;
  const t = setInterval(() => {
    sweepDeclines(repo).catch((e) => console.error('[pay-declines] sweep failed', e.message));
  }, everyMs);
  if (t.unref) t.unref();
  return t;
}
