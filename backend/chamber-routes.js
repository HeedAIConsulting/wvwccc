/* ============================================================
   WVWCCC — API routes (mounted at /api by server.js)
   Durable data via backend/repo.js (Postgres when DATABASE_URL set).
   ============================================================ */
import express from 'express';
import QRCode from 'qrcode';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sale, addRecurring, refundTransaction, voidTransaction,
  normalizeFund, processorFor, fundRoutable, fundEntity } from './payments-agms.js';
import * as auth from './auth.js';
import * as users from './users.js';
import * as images from './images.js';
import * as repo from './repo.js';
import * as llm from './llm.js';
import * as turnstile from './turnstile.js';
import * as email from './email.js';
import { checkPayAllowed, notePayResult, clientIp, verifyTurnstile, turnstileEnabled, guardState, resetPayGuard } from './pay-guard.js';
import { accountLocked, noteLoginFailure, clearLoginFailures, lockoutState, resetLockouts, afterResponse } from './auth-guard.js';
import { SOCIAL_KEYS, normalizeUrl, sanitizePrimaryImage, sanitizeTeam, buildRewritePrompt, parseRewriteResponse } from './profile-helpers.js';
import { registerNewsletterImport } from './newsletter-import.js';
import * as albumImport from './album-import.js';
import { randomBytes } from 'node:crypto';
import { BIZBUZZ_KEY, cleanBizBuzz, loadBizBuzz } from './bizbuzz.js';
import { readWebsite, memberWebsite } from './website-field.js';
import { searchGuides, referralFor, expand } from './explore.js';
import { siteBase, greetingName } from './site-base.js';
import { eventEmailBlock } from './calendar-links.js';
import { money, tidyTime, parseAmount } from './display-format.js';
import * as siteKw from './site-keywords.js';
import { listOfficeBlocks, unblockOffice } from './email-events.js';

const router = express.Router();

// Per-member cooldown for the AI rewrite endpoint (simple in-memory guard).
const aiRewriteCooldown = new Map();
const magicLinkCooldown = new Map();
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

// Staff/admin gate — real session auth.
const requireAdmin = auth.requireAuth(['staff', 'admin', 'super_admin']);
const requireSuper = auth.requireAuth(['super_admin']);

// HTML-escape for the emails this file composes (payment links, notifications).
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const LEADER_OPTS = ['', 'Leader', 'Board Member', 'New Member', 'Past President', 'Ambassador', 'Staff'];
const STATUS_OPTS = ['approved', 'pending', 'suspended', 'inactive'];

// ── Auth ────────────────────────────────────────────────────
router.post('/auth/login', async (req, res) => {
  const { email, password, remember } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: 'email and password required' });
  /* Per-ACCOUNT lockout (Dec 10 2026 audit — a prober rotating Tor exits got
     three tries per circuit, which no per-address limit can catch). The
     refusal is byte-identical to a wrong password: naming the lockout would
     confirm the address exists and tell the guesser they are getting
     somewhere. The magic link and the reset link both still work while this
     is shut, so a member locked out by someone else's guessing still gets in.
     See backend/auth-guard.js. */
  if (accountLocked(email)) {
    console.warn(`[auth] login refused — account locked (${clientIp(req)})`);
    return res.status(401).json({ error: 'Invalid email or password.' });
  }
  try {
    const user = await users.getUserByEmail(email);
    if (!user || user.status === 'suspended' || user.status === 'inactive') {
      noteLoginFailure(email);
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    if (user.needsReset || user.passwordAlgo === 'unknown' || !user.passwordHash) {
      return res.status(403).json({ error: 'A password reset is required for this account.', needsReset: true });
    }
    const { ok, rehash } = auth.verifyPassword(password, user.passwordHash, user.passwordAlgo);
    if (!ok) {
      const hit = noteLoginFailure(email);
      if (hit.locked) console.warn(`[auth] account locked after ${hit.count} failed sign-ins (${clientIp(req)})`);
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    clearLoginFailures(email);   // a correct password ends the run
    if (rehash) { try { await users.updatePassword(email, rehash); } catch (e) { console.error('rehash failed', e.message); } }
    users.setLastLogin(email).catch(() => {});
    user.role = auth.effectiveRole(user.email, user.role);   // elevate super-admins
    // "Keep me signed in" → 30-day session instead of 8 hours.
    auth.setCookie(res, auth.signSession(user, !!remember), !!remember);
    // Members keep their existing password — we do NOT force a change on login
    // (per Chamber preference). Voluntary change is available on the account page.
    res.json({ ok: true, role: user.role });
  } catch (e) { console.error('login error', e); res.status(500).json({ error: 'login failed' }); }
});

router.post('/auth/logout', (_req, res) => { auth.clearCookie(res); res.json({ ok: true }); });

// Forgot password — records the request and (when SMTP is configured) emails a
// reset link. Always returns a generic success so we never reveal who has an
// account. NOTE: actual email delivery needs an SMTP/email sender (TODO).
router.post('/auth/forgot', async (req, res) => {
  // NB: keep the address in `addr` — `email` is the imported mail module.
  const addr = String((req.body && req.body.email) || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addr)) return res.status(400).json({ error: 'Enter a valid email address.' });
  /* Answer BEFORE the lookup and the send, so an address with an account and
     one without take the same time. They have always returned the same
     sentence; they did not take the same time (~200ms against ~4ms in the
     logs), which told a watcher exactly what the wording refuses to.
     Dec 10 2026 audit. */
  res.json({ ok: true, message: 'If an account exists for that email, password-reset instructions are on the way.' });
  afterResponse(async () => {
    const user = await users.getUserByEmail(addr);
    if (user) {
      const token = auth.signResetToken(addr);
      const base = siteBase(req);
      const link = `${base}/auth/reset.html?token=${encodeURIComponent(token)}`;
      const result = await email.send({
        to: addr,
        subject: 'Reset your West Valley · Warner Center Chamber password',
        text: `We received a request to reset your Chamber account password.\n\nReset it here (link expires in 1 hour):\n${link}\n\nIf you didn't request this, you can ignore this email.`,
        html: `<p>We received a request to reset your Chamber account password.</p><p><a href="${link}">Reset your password</a> (link expires in 1 hour).</p><p>If you didn't request this, you can ignore this email.</p>`,
      });
      // Log server-side (never leaked to the client) so a missing mail provider
      // or a send failure is visible instead of silently swallowed.
      if (result && result.skipped) console.warn('[auth/forgot] email provider not configured — reset link NOT sent for', addr);
      else if (result && result.ok === false) console.error('[auth/forgot] reset email failed:', result.error);
    }
  });
});

// Complete a password reset from the emailed link (stateless signed token).
router.post('/auth/reset', async (req, res) => {
  const { token, password } = req.body || {};
  if (!password || String(password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
  const email = auth.verifyResetToken(token);
  if (!email) return res.status(400).json({ error: 'This reset link is invalid or has expired. Request a new one.' });
  try { await users.updatePassword(email, auth.hashPassword(password)); clearLoginFailures(email); res.json({ ok: true }); }
  catch (e) { console.error('reset failed', e); res.status(500).json({ error: 'Could not reset password.' }); }
});

// ── Magic-link login (passwordless) ─────────────────────────
// Request a one-time sign-in link by email. Generic response (never reveal
// whether an account exists). 60s per-email cooldown to prevent inbox spam.
router.post('/auth/magic/request', async (req, res) => {
  const addr = String((req.body && req.body.email) || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addr)) return res.status(400).json({ error: 'Enter a valid email address.' });
  const now = Date.now();
  if (now - (magicLinkCooldown.get(addr) || 0) < 60000) {
    return res.json({ ok: true, message: 'If an account exists for that email, a sign-in link is on the way.' });
  }
  magicLinkCooldown.set(addr, now);
  // Answer first — see /auth/forgot above. Same timing leak, same fix.
  res.json({ ok: true, message: 'If an account exists for that email, a sign-in link is on the way.' });
  afterResponse(async () => {
    const user = await users.getUserByEmail(addr);
    if (user) {
      const token = auth.signMagicToken(addr);
      const base = siteBase(req);
      const link = `${base}/api/auth/magic/verify?token=${encodeURIComponent(token)}`;
      const result = await email.send({
        to: addr,
        subject: 'Your West Valley · Warner Center Chamber sign-in link',
        text: `Click to sign in to your Chamber account. This link expires in 20 minutes:\n${link}\n\nIf you didn't request this, you can ignore this email.`,
        html: `<p>Click to sign in to your Chamber account. This link expires in 20 minutes:</p><p><a href="${link}">Sign in to the Chamber</a></p><p>If you didn't request this, you can ignore this email.</p>`,
      });
      if (result && result.skipped) console.warn('[auth/magic] email provider not configured — link NOT sent for', addr);
      else if (result && result.ok === false) console.error('[auth/magic] email failed:', result.error);
    }
  });
});

// Consume the link → establish a session and redirect to the right home.
router.get('/auth/magic/verify', async (req, res) => {
  const addr = auth.verifyMagicToken(req.query.token);
  if (!addr) return res.redirect('/auth/login.html?magic=expired');
  try {
    const user = await users.getUserByEmail(addr);
    if (!user) return res.redirect('/auth/login.html?magic=expired');
    // Proving you can read the account's inbox ends any lockout on it — the
    // link is the way back in for a member somebody else guessed at.
    clearLoginFailures(addr);
    auth.setCookie(res, auth.signSession({ email: user.email, role: user.role, memberId: user.memberId }));
    const admin = ['staff', 'admin', 'super_admin'].includes(user.role);
    res.redirect(admin ? '/admin/index.html' : '/member/index.html');
  } catch (e) { console.error('[auth/magic/verify]', e.message); res.redirect('/auth/login.html?magic=error'); }
});

router.get('/auth/me', (req, res) => {
  const s = auth.readSession(req);
  if (!s) return res.status(401).json({ error: 'no session' });
  res.json({ email: s.sub, role: s.role, memberId: s.mid });
});

router.post('/auth/set-password', auth.requireAuth(), async (req, res) => {
  const { password } = req.body || {};
  if (!password || String(password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
  try { await users.updatePassword(req.user.sub, auth.hashPassword(password)); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ error: 'could not update password' }); }
});

// ── Directory members ───────────────────────────────────────
// Base roster = imported store (gitignored) when present, else committed seed.
// Admin overrides (status/tier/leader/featured) come from the durable repo.
const PUBLIC_FIELDS = ['id', 'slug', 'name', 'category', 'group', 'tier', 'neighborhood', 'contactName',
  // Search words read from the member's own website (backend/site-keywords.js);
  // only the kept words, never the ones the office removed.
  'siteKeywords',
  'address', 'city', 'state', 'zip', 'phone', 'fax', 'website', 'tagline',
  'description', 'leaderStatus', 'designations', 'boardTitle', 'leaderLogo', 'seal', 'featured', 'tags', 'keywords', 'categories',
  // richer profile (member-managed)
  'hours', 'occupation', 'typeOfBusiness', 'yearEstablished', 'employees',
  'logo', 'pageImage', 'photos', 'social', 'reviewLinks', 'ctaLinks', 'video',
  'services', 'accomplishments', 'associations', 'team', 'primaryImage',
  /* joinDate went public on Sep 22 2026. Felicia asked for it twice in one
     message: a New Members page, and the join date shown against each listing
     where a company has more than one of them. These are business listings the
     Chamber publishes anyway, and how long a member has been a member is the
     sort of thing the directory is for. */
  'joinDate'];

let _kw = null;
function readKeywords() {
  if (_kw) return _kw;
  try { _kw = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'member-keywords.json'), 'utf8')); }
  catch { _kw = {}; }
  return _kw;
}
function rawMembers() {
  const storePath = path.join(ROOT, 'data', '_store', 'members.json');
  const seed = path.join(ROOT, 'data', 'directory.json');
  const usingStore = fs.existsSync(storePath);
  const raw = JSON.parse(fs.readFileSync(usingStore ? storePath : seed, 'utf8'));
  const kw = readKeywords();
  const members = (raw.members || []).map((m) => {
    const k = kw[m.id]; if (!k) return m;
    return {
      ...m,
      keywords: (k.keywords && k.keywords.length) ? k.keywords : m.keywords,
      description: (m.description && String(m.description).trim()) ? m.description : (k.description || m.description),
    };
  });
  return { source: usingStore ? 'imported' : 'seed', members };
}

// Merge precedence: base directory  <  member self-edits  <  admin overrides.
async function loadMembersFull() {
  const { source, members } = rawMembers();
  const [edits, overrides, added, userList, siteWords] = await Promise.all([
    repo.getMemberEdits(), repo.getOverrides(), repo.listAddedMembers(),
    users.listUsers().catch(() => []),
    siteKw.wordsByMember(repo).catch(() => ({})),
  ]);
  // The directory roster doesn't carry the login email (it lives in the auth/users
  // store). Map it back by member id so admin views can show + act on each login.
  const emailByMember = {};
  for (const u of (userList || [])) if (u.memberId && u.email && !emailByMember[u.memberId]) emailByMember[u.memberId] = u.email;
  const base = members.concat(added || []);
  return { source, members: base.map((m) => {
    const merged = { ...m, ...(edits[m.id] || {}), ...(overrides[m.id] || {}) };
    if (!merged.email) merged.email = emailByMember[m.id] || '';
    if (siteWords[m.id]) merged.siteKeywords = siteWords[m.id];
    return merged;
  }) };
}
const slugify = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

// Scalar fields a member may edit (admin-only: status/tier/leader/featured).
const MEMBER_STR_FIELDS = ['name', 'category', 'neighborhood', 'contactName', 'phone', 'fax',
  'website', 'address', 'city', 'state', 'zip', 'tagline', 'description', 'hours',
  'occupation', 'typeOfBusiness', 'yearEstablished', 'employees', 'logo', 'pageImage', 'video',
  'services', 'accomplishments', 'associations'];
const clampUrl = (s) => String(s || '').trim().slice(0, 600);
// Fields on the profile that end up inside an href or a src. Every one of them
// goes through normalizeUrl, so a member may type a bare domain and nothing
// but http(s), mailto/tel or one of our own rooted paths is ever stored.
const MEMBER_URL_FIELDS = ['website', 'video', 'logo', 'pageImage'];
function sanitizeProfile(b) {
  const patch = {};
  for (const f of MEMBER_STR_FIELDS) if (b[f] !== undefined) patch[f] = String(b[f]).slice(0, 5000);
  for (const f of MEMBER_URL_FIELDS) if (patch[f] !== undefined) patch[f] = normalizeUrl(patch[f]);
  // Member-selectable categories (up to 3). First one is the primary `category`.
  if (Array.isArray(b.categories)) {
    const cats = [...new Set(b.categories.map((c) => String(c || '').trim()).filter(Boolean))].slice(0, 3);
    patch.categories = cats;
    if (cats[0]) patch.category = cats[0];
  }
  if (b.social && typeof b.social === 'object') {
    const out = {};
    for (const k of SOCIAL_KEYS) if (b.social[k]) { const u = normalizeUrl(b.social[k]); if (u) out[k] = u; }
    patch.social = out;
  }
  if (b.reviewLinks && typeof b.reviewLinks === 'object') {
    const out = {};
    for (const k of ['google', 'yelp']) if (b.reviewLinks[k]) { const u = normalizeUrl(b.reviewLinks[k]); if (u) out[k] = u; }
    patch.reviewLinks = out;
  }
  if (Array.isArray(b.ctaLinks)) patch.ctaLinks = b.ctaLinks.slice(0, 4)
    .map((c) => ({ label: String(c.label || '').slice(0, 40), url: normalizeUrl(c.url) }))
    .filter((c) => c.label && c.url);
  if (Array.isArray(b.photos)) patch.photos = b.photos.slice(0, 8).map(normalizeUrl).filter(Boolean);
  if (Array.isArray(b.contacts)) patch.contacts = b.contacts.slice(0, 3)
    .map((c) => ({ name: String(c.name || '').slice(0, 80), email: String(c.email || '').slice(0, 160) }))
    .filter((c) => c.name || c.email);
  if (b.primaryImage !== undefined) { const p = sanitizePrimaryImage(b.primaryImage); if (p) patch.primaryImage = p; }
  if (Array.isArray(b.team)) patch.team = sanitizeTeam(b.team);
  return patch;
}

// ── Member portal (any signed-in user) ──────────────────────
router.get('/me', auth.requireAuth(), async (req, res) => {
  try {
    const mid = req.user.mid;
    const member = mid ? (await loadMembersFull()).members.find((x) => x.id === mid) || null : null;
    res.json({ user: { email: req.user.sub, role: req.user.role }, member });
  } catch (e) { res.status(500).json({ error: 'profile unavailable' }); }
});

router.patch('/me/profile', auth.requireAuth(), async (req, res) => {
  const mid = req.user.mid;
  if (!mid) return res.status(400).json({ error: 'No member listing is linked to this account.' });
  const patch = sanitizeProfile(req.body || {});
  if (!Object.keys(patch).length) return res.status(400).json({ error: 'No editable fields provided.' });
  try { await repo.setMemberEdit(mid, patch); res.json({ ok: true, applied: patch }); }
  catch (e) { console.error(e); res.status(500).json({ error: 'could not save profile' }); }
});

// AI draft for tagline/description. Never saves — returns a suggestion the
// member edits, then saves via PATCH /me/profile. Gemini 2.5 Flash.
router.post('/me/profile/ai-rewrite', auth.requireAuth(), async (req, res) => {
  const mid = req.user.mid;
  if (!mid) return res.status(400).json({ error: 'No member listing is linked to this account.' });
  const now = Date.now();
  if (now - (aiRewriteCooldown.get(mid) || 0) < 8000) {
    return res.status(429).json({ error: 'Please wait a few seconds before trying again.' });
  }
  aiRewriteCooldown.set(mid, now);
  try {
    const member = (await loadMembersFull()).members.find((x) => x.id === mid);
    if (!member) return res.status(404).json({ error: 'Listing not found.' });
    if (!llm.enabled()) {
      return res.json({ unavailable: true, message: 'AI writing is not configured yet. You can still write your description by hand.' });
    }
    const { system, prompt } = buildRewritePrompt(member, req.body || {});
    // Prefer 2.5 Flash; fall back to the proven alias if that id isn't enabled for the key.
    let text = await llm.complete({ system, prompt, json: true, maxTokens: 500, model: 'gemini-2.5-flash' });
    let parsed = parseRewriteResponse(text);
    if (!parsed) { text = await llm.complete({ system, prompt, json: true, maxTokens: 500, model: 'gemini-flash-latest' }); parsed = parseRewriteResponse(text); }
    if (!parsed) return res.json({ unavailable: true, message: 'Could not draft a suggestion just now. Please try again.' });
    res.json({ ok: true, ...parsed });
  } catch (e) {
    console.error('ai-rewrite', e);
    res.status(500).json({ error: 'Could not generate a suggestion.' });
  }
});

// Member submits an offer/discount, community post, job opening, or
// real-estate listing → pending admin approval.
const MEMBER_POST_TYPES = ['discount', 'member_post', 'job', 'listing'];
function sanitizePostMeta(type, raw) {
  const b = raw && typeof raw === 'object' ? raw : {};
  const s = (v, n) => String(v || '').slice(0, n);
  if (type === 'job') {
    return {
      jobType: ['Full-time', 'Part-time', 'Contract', 'Internship', 'Temporary'].includes(b.jobType) ? b.jobType : 'Full-time',
      location: s(b.location, 120),
      payRange: s(b.payRange, 80),
      applyEmail: s(b.applyEmail, 160),
    };
  }
  if (type === 'listing') {
    return {
      listingType: ['Commercial', 'Residential'].includes(b.listingType) ? b.listingType : 'Residential',
      dealType: ['For Sale', 'For Lease', 'For Rent'].includes(b.dealType) ? b.dealType : 'For Sale',
      price: s(b.price, 40),
      address: s(b.address, 200),
      beds: s(b.beds, 10),
      baths: s(b.baths, 10),
      sqft: s(b.sqft, 12),
    };
  }
  return undefined;
}
router.post('/me/post', auth.requireAuth(), async (req, res) => {
  const mid = req.user.mid;
  if (!mid) return res.status(400).json({ error: 'No member listing is linked to this account.' });
  const b = req.body || {};
  const type = MEMBER_POST_TYPES.includes(b.type) ? b.type : null;
  if (!type) return res.status(400).json({ error: 'Invalid post type.' });
  if (!b.title || !b.body) return res.status(400).json({ error: 'Title and body are required.' });
  const badWords = flagContent(`${b.title} ${b.body}`);
  if (badWords) return res.status(400).json({ error: badWords });
  let authorName = req.user.sub;
  try { authorName = (await loadMembersFull()).members.find((m) => m.id === mid)?.name || authorName; } catch (e) {}
  const post = {
    id: 'post-' + Date.now().toString(36),
    type, authorId: req.user.sub, authorName, memberId: mid,
    title: String(b.title).slice(0, 160), body: String(b.body).slice(0, 4000),
    imageUrl: clampUrl(b.imageUrl), linkUrl: clampUrl(b.linkUrl),
    ctaLabel: String(b.ctaLabel || '').slice(0, 40), ctaUrl: clampUrl(b.ctaUrl),
    code: String(b.code || '').slice(0, 80), status: 'pending', featuredHome: false,
    expiresAt: b.expiresAt || null,
    meta: sanitizePostMeta(type, b.meta),
  };
  try { await repo.addPost(post); res.json({ ok: true, status: 'pending' }); }
  catch (e) { console.error(e); res.status(500).json({ error: 'could not submit' }); }
});

router.get('/me/posts', auth.requireAuth(), async (req, res) => {
  if (!req.user.mid) return res.json({ posts: [] });
  try { res.json({ posts: await repo.listPosts({ memberId: req.user.mid }) }); }
  catch (e) { res.status(500).json({ error: 'failed' }); }
});

/* ── Members manage their own posts (Felicia, Jul 29 2026) ──
   "You'd have the ability to edit your post, or duplicate it, or change it, or
   delete it." Editing sends it back through review — the office still has the
   last word on anything that reaches the public site. */
async function ownPost(req, id) {
  if (!req.user.mid) return null;
  const posts = await repo.listPosts({ memberId: req.user.mid });
  return posts.find((p) => p.id === id) || null;
}
router.patch('/me/post/:id', auth.requireAuth(), async (req, res) => {
  try {
    const p = await ownPost(req, req.params.id);
    if (!p) return res.status(404).json({ error: 'That post is not yours, or no longer exists.' });
    const b = req.body || {};
    const patch = { status: 'pending' };   // any edit goes back through review
    if (b.title !== undefined) patch.title = String(b.title).slice(0, 160);
    if (b.body !== undefined) patch.body = String(b.body).slice(0, 4000);
    if (b.imageUrl !== undefined) patch.imageUrl = clampUrl(b.imageUrl);
    if (b.linkUrl !== undefined) patch.linkUrl = clampUrl(b.linkUrl);
    if (b.ctaLabel !== undefined) patch.ctaLabel = String(b.ctaLabel || '').slice(0, 40);
    if (b.ctaUrl !== undefined) patch.ctaUrl = clampUrl(b.ctaUrl);
    if (b.code !== undefined) patch.code = String(b.code || '').slice(0, 80);
    if (b.meta !== undefined) patch.meta = sanitizePostMeta(p.type, b.meta);
    if (!String(patch.title ?? p.title).trim() || !String(patch.body ?? p.body).trim()) {
      return res.status(400).json({ error: 'Title and details are both required.' });
    }
    const bad = flagContent(`${patch.title ?? p.title} ${patch.body ?? p.body}`);
    if (bad) return res.status(400).json({ error: bad });
    await repo.updatePost(req.params.id, patch);
    res.json({ ok: true, status: 'pending' });
  } catch (e) { console.error('me/post patch', e); res.status(500).json({ error: 'Could not save that change.' }); }
});
router.delete('/me/post/:id', auth.requireAuth(), async (req, res) => {
  try {
    const p = await ownPost(req, req.params.id);
    if (!p) return res.status(404).json({ error: 'That post is not yours, or no longer exists.' });
    await repo.deletePost(req.params.id);
    res.json({ ok: true });
  } catch (e) { console.error('me/post delete', e); res.status(500).json({ error: 'Could not remove that post.' }); }
});

/* ── Content guard for anything the public can submit ───────
   Michael's push-back on open posting (Jul 29 2026): the chamber's name is on
   whatever appears, so screen the obvious categories the board would never
   co-sign, on top of the captcha and the mandatory admin approval. This is a
   coarse first pass, not a substitute for the human review that follows. */
const BLOCKED_PATTERNS = [
  /\b(escort|escorts|hookup|hook-?ups?|adult\s+entertainment|strip\s?club|porn\w*|xxx|onlyfans|sugar\s?(baby|daddy|momma))\b/i,
  /\b(firearms?\s+(sales?|dealer)|gun\s?shows?|ammo\s+sales?|silencers?|ghost\s?guns?)\b/i,
  /\b(campaign\s+(for|to\s+elect)|vote\s+(for|against)\b|elect\s+\w+\s+for\b|ballot\s+measure|political\s+action\s+committee)\b/i,
  /\b(cbd|thc|cannabis|marijuana|dispensar\w+|kratom|vape\s+shop)\b/i,
  /\b(payday\s+loans?|debt\s+relief\s+guarantee|guaranteed\s+income|work\s+from\s+home\s+\$?\d|crypto\s+(giveaway|doubl\w+)|forex\s+signals?|mlm|multi-?level\s+marketing|pyramid\s+scheme)\b/i,
];
function flagContent(text) {
  const s = String(text || '');
  for (const re of BLOCKED_PATTERNS) {
    if (re.test(s)) {
      return 'This posting covers a topic the Chamber does not publish (adult, firearms, political campaigning, cannabis, or high-risk financial offers). '
        + 'If you believe that is a mistake, call the office at (818) 347-4737 and we will post it for you.';
    }
  }
  return '';
}

/* ── Public (non-member) job posting ───────────────────────
   Felicia: "the public can post a position." Michael's conditions: a captcha,
   a content filter, a verified email so the post is attributable, and nothing
   goes live without an admin approving it. Non-members get the plain fields —
   no logo, no flyer, no linked profile — which is the member/non-member
   difference she asked for. */
/* ── Community (non-member) event submission ────────────────
   Felicia, Jul 29 2026: the chamber needs to see what else is happening on a
   date so its own events and members' ribbon cuttings don't collide with, say,
   another organisation's gala. Michael's condition was accountability: the
   submitter verifies their email FIRST, so every community listing is tied to
   a real address, is labelled as a non-member submission, and still needs an
   admin to approve it. Codes live in memory with a 30-minute life — this is a
   spam speed-bump, not an account system. */
const evCodes = new Map(); // email → { code, expires, tries }
const EV_CODE_TTL = 30 * 60 * 1000;
/* Abuse guards (Aug 2026). This route mails a code to WHATEVER address is in
   the request body, so it is the one public endpoint that can send to a
   stranger. The captcha above it fails open whenever TURNSTILE_SECRET is
   unset, which leaves only the global 120-req/min limiter — enough to push
   ~172k messages a day at one victim, out of the Chamber's sending domain.
   The sibling magic-link route already carries a per-address cooldown; this
   one now matches it, plus a per-IP cap on how many DIFFERENT addresses a
   single source may mail in an hour (a cooldown alone does not stop someone
   spraying thousands of distinct victims). Both are in-memory, like evCodes
   itself — a speed bump that survives no restart, which is the right weight
   for this, but the real fix is setting TURNSTILE_SECRET. */
const evCodeCooldown = new Map(); // email → last-sent ms
const evCodeByIp = new Map();     // ip → { hour, addrs:Set }
const EV_CODE_COOLDOWN = 60 * 1000;
const EV_CODE_IP_ADDRS_PER_HOUR = 8;
function pruneEvCodes() {
  const now = Date.now();
  for (const [k, v] of evCodes) if (v.expires < now) evCodes.delete(k);
  for (const [k, t] of evCodeCooldown) if (now - t > EV_CODE_COOLDOWN) evCodeCooldown.delete(k);
  const hour = Math.floor(now / 3600000);
  for (const [k, v] of evCodeByIp) if (v.hour !== hour) evCodeByIp.delete(k);
}
router.post('/public/event/verify', async (req, res) => {
  const b = req.body || {};
  const cap = await turnstile.verify(b['cf-turnstile-response'] || b.turnstileToken, req.ip);
  if (!cap.ok) return res.status(400).json({ error: 'Please complete the human-verification check and try again.' });
  const to = String(b.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) return res.status(400).json({ error: 'Please enter a valid email address.' });
  pruneEvCodes();
  // One code per address per minute. A visitor who genuinely missed the email
  // waits a moment; a script pointed at someone else's inbox gets nowhere.
  const now = Date.now();
  if (now - (evCodeCooldown.get(to) || 0) < EV_CODE_COOLDOWN) {
    return res.status(429).json({ error: 'A code was just sent to that address — please check your inbox (and spam folder), then try again in a minute.' });
  }
  // And one source may only mail a handful of DIFFERENT addresses per hour.
  const hour = Math.floor(now / 3600000);
  const ipKey = String(req.ip || 'unknown');
  let seen = evCodeByIp.get(ipKey);
  if (!seen || seen.hour !== hour) { seen = { hour, addrs: new Set() }; evCodeByIp.set(ipKey, seen); }
  if (!seen.addrs.has(to) && seen.addrs.size >= EV_CODE_IP_ADDRS_PER_HOUR) {
    console.warn('[event verify] per-IP address cap hit', ipKey);
    return res.status(429).json({ error: 'Too many verification codes requested from this connection. Please try again later, or call the office at (818) 347-4737 and we will add your event for you.' });
  }
  // 6 digits, generated server-side and never echoed in the response.
  const code = String(Math.floor(100000 + Math.random() * 900000));
  evCodes.set(to, { code, expires: Date.now() + EV_CODE_TTL, tries: 0 });
  const text = `Your West Valley · Warner Center Chamber of Commerce verification code is:\n\n    ${code}\n\n`
    + `Enter it on the community event form to finish submitting your event. The code expires in 30 minutes.\n\n`
    + `If you did not request this, you can ignore this email.\n`;
  try {
    const r = await email.send({ to, subject: `Your verification code: ${code}`, text });
    // `skipped` means no mail provider is configured — the visitor would never
    // receive the code, so never claim it was sent.
    if (!r || r.ok === false || r.skipped) throw new Error(r && r.skipped ? 'email not configured' : 'send failed');
    // Count it only once a message actually went out: a provider outage must
    // not lock a real visitor out of retrying, and a send that never happened
    // is not abuse worth throttling.
    evCodeCooldown.set(to, Date.now());
    seen.addrs.add(to);
    res.json({ ok: true, sent: true });
  } catch (e) {
    evCodes.delete(to);
    console.error('event verify send', e.message);
    res.status(502).json({ error: 'We could not send the code right now. Please call the office at (818) 347-4737 and we will add your event for you.' });
  }
});
router.post('/public/event', async (req, res) => {
  const b = req.body || {};
  const to = String(b.email || '').trim().toLowerCase();
  pruneEvCodes();
  const rec = evCodes.get(to);
  if (!rec) return res.status(400).json({ error: 'Please request a verification code first (or request a new one — codes expire after 30 minutes).' });
  if (rec.tries >= 5) { evCodes.delete(to); return res.status(429).json({ error: 'Too many incorrect codes. Please request a new one.' }); }
  if (String(b.code || '').trim() !== rec.code) {
    rec.tries++;
    return res.status(400).json({ error: 'That code does not match. Check the email and try again.' });
  }
  const title = String(b.title || '').trim().slice(0, 200);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(b.date || '')) ? b.date : '';
  const org = String(b.organization || '').trim().slice(0, 120);
  if (!title) return res.status(400).json({ error: 'The event name is required.' });
  if (!date) return res.status(400).json({ error: 'Please give the event date.' });
  if (!org) return res.status(400).json({ error: 'Please name the organization putting on the event.' });
  const bad = flagContent(`${title} ${b.summary || ''} ${org}`);
  if (bad) return res.status(400).json({ error: bad });
  try {
    // Deliberately the plain fields — no flyer, no rich text, no images. That
    // is the member/non-member difference Felicia described.
    const ev = buildEvent({
      id: 'ce-' + Date.now().toString(36),
      title, date,
      time: String(b.time || '').slice(0, 40),
      endDate: /^\d{4}-\d{2}-\d{2}$/.test(String(b.endDate || '')) ? b.endDate : '',
      venue: String(b.venue || '').slice(0, 160),
      address: String(b.address || '').slice(0, 200),
      summary: String(b.summary || '').slice(0, 600),
      category: 'Community',
      // No action button (Felicia, Aug 12 2026). This form offers no CTA choice,
      // so submissions used to publish with an RSVP button by default — the
      // ribbon-cutting host who wanted RSVPs sent to her own address had guests
      // clicking a button that filed nothing. The office adds a button on approval.
      hideCta: true,
      // Pending until an admin approves; confirmed because a date is required.
      status: 'pending', confirmed: true, showOnCalendar: true,
      imageMode: 'logo',        // no flyer to show, so no giant placeholder
      links: sanitizeLinkUrl(b.website) ? [{ type: 'info', label: 'Event details', url: sanitizeLinkUrl(b.website) }] : [],
    }, {});
    // Attribution — the listing says who submitted it and that they are not a
    // Chamber member, so making the date visible never reads as an endorsement.
    ev.hostKind = 'community';
    ev.hostName = org;
    ev.submittedByName = org;
    /* A MEMBER who happens to use this form still owns what they posted.
       Debra Gordon (Artfully Made) submitted her Labor Day sale here on Sep 4
       and it landed with no owner at all, so it never appeared in her profile
       and Felicia could not help her swap the image (Felicia, Sep 8 2026: "I
       am not seeing the past event in her profile"). The form is public and
       stays public — this only attributes it when the person happens to be
       signed in, which costs nothing and makes the event theirs to edit. */
    try {
      const sess = auth.readSession(req);
      if (sess && sess.mid) ev.submittedBy = sess.mid;
    } catch (e) { /* signed out is the normal case */ }
    ev.source = 'community';
    ev.communityEmail = to;
    await repo.upsertEvent(ev);
    evCodes.delete(to);
    res.json({ ok: true, status: 'pending' });
  } catch (e) { console.error('public event', e); res.status(500).json({ error: 'Could not submit the event — please try again.' }); }
});

router.post('/public/job', async (req, res) => {
  const b = req.body || {};
  const cap = await turnstile.verify(b['cf-turnstile-response'] || b.turnstileToken, req.ip);
  if (!cap.ok) return res.status(400).json({ error: 'Please complete the human-verification check and try again.' });
  const title = String(b.title || '').trim().slice(0, 160);
  const body = String(b.body || '').trim().slice(0, 4000);
  const company = String(b.company || '').trim().slice(0, 120);
  const contact = String(b.email || '').trim().slice(0, 160);
  if (!title || !body) return res.status(400).json({ error: 'The job title and the description are both required.' });
  if (!company) return res.status(400).json({ error: 'Please include the name of the business hiring.' });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(contact)) return res.status(400).json({ error: 'Please give a valid email address so we can confirm this posting with you.' });
  const bad = flagContent(`${title} ${body} ${company}`);
  if (bad) return res.status(400).json({ error: bad });
  const post = {
    id: 'post-' + Date.now().toString(36) + 'p',
    type: 'job',
    authorId: null, authorName: company, memberId: null,
    title, body,
    imageUrl: '', linkUrl: '',
    ctaLabel: '', ctaUrl: clampUrl(b.applyUrl),
    code: '', status: 'pending', featuredHome: false, expiresAt: null,
    // `community` + `submitterEmail` live in meta because that is the only
    // free-form field the posts table persists — they mark this as a community
    // submission on the public card and in the admin queue, so the Chamber is
    // never implying it vouches for the poster.
    meta: {
      ...sanitizePostMeta('job', b.meta),
      applyEmail: contact,
      community: true,
      submitterEmail: contact,
    },
  };
  try {
    await repo.addPost(post);
    res.json({ ok: true, status: 'pending' });
  } catch (e) { console.error('public job', e); res.status(500).json({ error: 'Could not submit the posting — please try again.' }); }
});

// ── Group-leader event submission → publishes straight to the calendar ──
// Chamber group/circle leaders and board members may add and manage their own
// events; regular members are routed to the office.
const EVENT_LEADER_STATUSES = ['Leader', 'Board Member', 'Ambassador', 'Past President'];
function memberIsLeader(m) {
  return !!m && (EVENT_LEADER_STATUSES.includes(m.leaderStatus) || String(m.tier || '').toLowerCase() === 'leader');
}
async function myMember(mid) {
  return mid ? (await loadMembersFull()).members.find((x) => x.id === mid) || null : null;
}
// A member who manages a Connection Circle counts as a leader even if their
// directory record carries no leaderStatus. Matched by the account email.
async function managedGroups(email) {
  const e = String(email || '').toLowerCase();
  if (!e) return [];
  try { return (await loadGroups()).filter((g) => g && g.manager && String(g.manager.email || '').toLowerCase() === e); }
  catch { return []; }
}
// The groups this LOGIN leads: the named manager (by login email), or a roster
// entry with a leadership role — Leader / Chair / Co-Chair — matched by the
// roster email or by the member listing linked to the login. Needed because
// most groups name the office as manager (felicia@), so a chair like Priscilla
// has to count as the leader of her own group without an office email swap
// (Felicia call, Aug 19 2026).
async function groupsLedBy(user) {
  const e = String((user && user.sub) || '').toLowerCase();
  const mid = (user && user.mid) || null;
  if (!e && !mid) return [];
  try {
    return (await loadGroups()).filter((g) => {
      if (!g) return false;
      if (e && g.manager && String(g.manager.email || '').toLowerCase() === e) return true;
      return (g.members || []).some((m) => m && m.status !== 'pending'
        && /^(leader|chair|co-chair)$/i.test(String(m.role || ''))
        && ((e && String(m.email || '').toLowerCase() === e) || (mid && m.memberId === mid)));
    });
  } catch { return []; }
}

// The identities a member can post an event "as" (per Diana/Felicia, Jul 15 —
// this replaces the old two-logins setup: one login, but a chair chooses
// whether an event is on behalf of their BUSINESS or a GROUP they lead).
// First entry is the default. Business (if they have a listing) leads, then
// each group they manage.
async function postingIdentities(user) {
  const out = [];
  const m = await myMember(user.mid);
  if (m) out.push({ key: 'business', kind: 'business', name: m.name, memberId: m.id });
  for (const g of await groupsLedBy(user)) out.push({ key: g.slug, kind: 'group', name: g.name, slug: g.slug });
  return out;
}

router.get('/me/is-leader', auth.requireAuth(), async (req, res) => {
  try {
    const m = await myMember(req.user.mid); const g = await groupsLedBy(req.user);
    res.json({ leader: memberIsLeader(m) || g.length > 0, canSubmit: !!req.user.mid, name: m ? m.name : null, groups: g.map((x) => x.name), identities: await postingIdentities(req.user) });
  } catch (e) { res.json({ leader: false }); }
});

router.get('/me/events', auth.requireAuth(), async (req, res) => {
  try {
    const mid = req.user.mid;
    const mine = (await loadEvents()).filter((e) => e.submittedBy && e.submittedBy === mid)
      .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
    const identities = await postingIdentities(req.user);
    // canSubmit = any member with a listing may add an event. isLeader drives
    // the "posting as" chooser; instantPublish tells the form whether leader
    // events skip the office queue (the Diana switch, Aug 20 2026).
    let leaderInstant = false;
    try { leaderInstant = (await repo.getSetting('leaderInstantPublish')) === 'on'; } catch (e) {}
    // `staff` and `signedInAs` let the portal name the account you are actually
    // signed in as. Felicia, Sep 2 2026: "I went in to United Chambers incognito
    // and I am still not seeing the event" — a Chamber staff login carries no
    // member_id, so this list is empty for it by definition, and nothing on the
    // screen said which account was being used.
    res.json({ events: mine, canSubmit: !!mid, staff: req.user.role === 'staff', signedInAs: req.user.sub || '',
      isLeader: memberIsLeader(await myMember(mid)) || identities.some((i) => i.kind === 'group'), instantPublish: leaderInstant, identities });
  } catch (e) { res.status(500).json({ error: 'failed' }); }
});

/* The sentence under the heading on /events/. It was written into the page by
   hand in July and still read "Black, White & Bold! on July 25" in late
   September, because there was nowhere for the office to change it — Diana
   spotted it and Felicia went looking for the edit box and found none
   (Sep 18 2026). The default below is her sentence with the dated half
   removed; Admin → Events is where it is changed from now on.

   The page carries the default in its own markup too, so a visitor sees the
   right words before this ever loads and a search engine sees them at all. */
const EVENTS_INTRO_KEY = 'eventsIntro';
const EVENTS_INTRO_DEFAULT =
  'Monthly breakfasts, networking groups, ribbon cuttings, and our signature Gala. RSVP and buy tickets right here.';
const cleanIntro = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, 400);
async function loadEventsIntro() {
  try { const raw = await repo.getSetting(EVENTS_INTRO_KEY); return cleanIntro(raw) || EVENTS_INTRO_DEFAULT; }
  catch { return EVENTS_INTRO_DEFAULT; }
}
router.get('/events-intro', async (_req, res) => {
  try { res.json({ intro: await loadEventsIntro() }); }
  catch (e) { res.json({ intro: EVENTS_INTRO_DEFAULT }); }
});

// The Diana switch (Aug 20 2026): do group-leader events publish instantly,
// or wait in "Needs publish" like everyone else's? Office-controlled from the
// admin Events page. Default OFF — approval required.
router.get('/admin/event-settings', requireAdmin, async (_req, res) => {
  try {
    res.json({
      ok: true,
      leaderInstantPublish: (await repo.getSetting('leaderInstantPublish')) === 'on',
      intro: await loadEventsIntro(),
      introDefault: EVENTS_INTRO_DEFAULT,
    });
  } catch (e) { res.json({ ok: true, leaderInstantPublish: false, intro: EVENTS_INTRO_DEFAULT, introDefault: EVENTS_INTRO_DEFAULT }); }
});
router.post('/admin/event-settings', requireAdmin, async (req, res) => {
  try {
    const b = req.body || {};
    if (b.leaderInstantPublish !== undefined) await repo.setSetting('leaderInstantPublish', b.leaderInstantPublish ? 'on' : 'off');
    // Emptying the box puts the standing sentence back rather than leaving the
    // page with a blank space where the description was.
    if (b.intro !== undefined) await repo.setSetting(EVENTS_INTRO_KEY, cleanIntro(b.intro) || EVENTS_INTRO_DEFAULT);
    res.json({ ok: true, leaderInstantPublish: (await repo.getSetting('leaderInstantPublish')) === 'on', intro: await loadEventsIntro() });
  } catch (e) { res.status(500).json({ error: 'could not save' }); }
});

router.post('/me/event', auth.requireAuth(), async (req, res) => {
  const mid = req.user.mid;
  if (!mid) return res.status(400).json({ error: 'No member listing is linked to this account.' });
  const member = await myMember(mid);
  const lead = await groupsLedBy(req.user);
  const b = req.body || {};
  if (!b.title || !/^\d{4}-\d{2}-\d{2}$/.test(String(b.date || ''))) {
    return res.status(400).json({ error: 'An event title and a valid date are required.' });
  }
  // ANY member with a listing can submit an event (matching the old site, per
  // the office, Jul 16). Whether group leaders/board publish IMMEDIATELY is an
  // office switch: Diana (Aug 20 2026, via Felicia) wants leader events
  // approved before publishing, reversing the office's own Jul 16 preference —
  // so it's a setting, default OFF, instead of another code flip-flop.
  // Everyone else always goes to the "Needs publish" queue.
  const isLeaderSubmitter = memberIsLeader(member) || lead.length > 0;
  let leaderInstant = false;
  try { leaderInstant = (await repo.getSetting('leaderInstantPublish')) === 'on'; } catch (e) {}
  const immediate = isLeaderSubmitter && leaderInstant;
  // Which identity are they posting as (their business, or a group they lead)?
  // Only identities they actually hold are accepted; default = business first,
  // else their first group (per Diana/Felicia, Jul 15).
  const identities = await postingIdentities(req.user);
  const host = identities.find((i) => i.key === b.postAs)
    || identities.find((i) => i.kind === 'business') || identities[0] || null;
  const base = {
    title: b.title, time: b.time, endTime: b.endTime, venue: b.venue, address: b.address,
    neighborhood: b.neighborhood, category: b.category || 'Community',
    description: b.description, summary: b.summary, flyer: b.flyer, thumbnail: b.thumbnail,
    // Formatted description (Felicia, Sep 1 2026 — members could only write
    // flat text, so a sign-up link published as a bare URL instead of "Click
    // Here To Sign Up"). Same editor and same allowlist sanitizer as the
    // office's; never trust what the browser sends.
    descriptionHtml: sanitizeRichHtml(b.descriptionHtml || ''),
    // Always date-confirmed (a valid date is required above); `status` is the
    // public gate, not `confirmed`. A regular member's event sits as 'pending'
    // (hidden) until the office publishes it — and because it's already
    // confirmed, publishing makes it show on the calendar instead of staying
    // hidden (the bug Felicia hit: published events not populating).
    confirmed: true, status: immediate ? 'approved' : 'pending', showOnCalendar: true,
    // Action button (Felicia, Aug 12 2026): a member event starts with NO
    // button — the ribbon-cutting host published a default RSVP button that
    // collected nothing. The poster opts into RSVP and names the address the
    // RSVPs are emailed to (the box the old site opened). Ticket sales are
    // still set up by the office, so RSVP is the only opt-in here.
    hideCta: b.actionButton !== 'rsvp',
    rsvpEmail: b.actionButton === 'rsvp' ? b.rsvpEmail : '',
  };
  // Recurrence. Either an explicit, member-confirmed list of dates (the
  // monthly "first Monday of the next N months" wizard sends exactly the dates
  // the leader checked — Felicia call, Aug 19 2026), or the older weekly
  // repeat: one event per week through `until` (cap 52).
  let dates = [];
  if (Array.isArray(b.dates) && b.dates.length) {
    dates = [...new Set(b.dates.slice(0, 24).map((s) => String(s || '')).filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s)))].sort();
  } else if (b.recurrence === 'weekly' && /^\d{4}-\d{2}-\d{2}$/.test(String(b.until || ''))) {
    let cur = new Date(b.date + 'T12:00:00'); const until = new Date(b.until + 'T12:00:00'); let guard = 0;
    while (cur <= until && guard < 52) { dates.push(cur.toISOString().slice(0, 10)); cur.setDate(cur.getDate() + 7); guard++; }
  }
  if (!dates.length) dates.push(b.date);
  const seriesId = dates.length > 1 ? ('ser-' + Date.now().toString(36)) : null;
  try {
    const ids = [];
    for (const dt of dates) {
      const ev = buildEvent({ ...base, date: dt }, {});
      ev.submittedBy = mid; ev.submittedByName = (member && member.name) || (lead[0] && lead[0].manager && lead[0].manager.name) || ''; ev.source = 'member';
      // Attribution from the chosen identity — a group they lead, or their own
      // business. hostName/hostSlug drive the public "Hosted by" line; groupSlug
      // also lands the event on that group's page.
      if (host && host.kind === 'group') {
        ev.hostKind = 'group'; ev.hostName = host.name; ev.hostSlug = host.slug;
        ev.groupName = host.name; ev.groupSlug = host.slug;
      } else if (host) {
        ev.hostKind = 'business'; ev.hostName = host.name; ev.hostSlug = '';
        ev.groupName = ''; ev.groupSlug = '';
      }
      if (seriesId) ev.seriesId = seriesId;
      await repo.upsertEvent(ev); ids.push(ev.id);
    }
    res.json({ ok: true, count: ids.length, seriesId, published: immediate });
  } catch (e) { console.error('me/event', e); res.status(500).json({ error: 'Could not add the event. Please try again.' }); }
});

// Can this login touch this event? Their own submission — or any event that
// belongs to a group they lead, however it got there (posted by the office,
// imported from the old site, or added by another leader). That is exactly
// Felicia's Aug 19 ask: leaders manage their group's postings, not just the
// ones they personally typed in.
async function canManageEvent(user, ev) {
  if (!ev) return false;
  if (user.mid && ev.submittedBy === user.mid) return true;
  if (!ev.groupSlug) return false;
  return (await groupsLedBy(user)).some((g) => g.slug === ev.groupSlug);
}

router.get('/me/event/:id', auth.requireAuth(), async (req, res) => {
  try {
    const ev = (await loadEvents()).find((e) => e.id === req.params.id);
    if (!(await canManageEvent(req.user, ev))) return res.status(404).json({ error: 'Event not found.' });
    // Only the plain fields the member form edits — never ticketing/admin state.
    const { id, title, date, time, endTime, venue, address, category, description, descriptionHtml,
      summary, flyer, hideCta, rsvpEmail, status, seriesId, groupSlug, groupName, hostKind, hostName } = ev;
    // images ride along read-only (they're public on the event page anyway) so
    // the edit form can show the legacy images[0] picture as the current flyer
    // (Felicia, Aug 25 2026 — form said "no flyer" while the page showed one).
    res.json({ ok: true, event: { id, title, date, time, endTime, venue, address, category, description: description || '', descriptionHtml: descriptionHtml || '', summary: summary || '', flyer: flyer || '', hideCta: !!hideCta, rsvpEmail: rsvpEmail || '', status, seriesId: seriesId || null, groupSlug: groupSlug || '', groupName: groupName || '', hostKind: hostKind || '', hostName: hostName || '', images: Array.isArray(ev.images) ? ev.images : [] } });
  } catch (e) { console.error('me/event get', e); res.status(500).json({ error: 'Could not load the event.' }); }
});

// Edit an event (Felicia, Aug 19 2026 — the old site had Edit next to Delete;
// here leaders could only remove and re-type). A leader's edit goes straight
// to the live calendar; a regular member's goes back through office review,
// the same way an edited post does.
router.patch('/me/event/:id', auth.requireAuth(), async (req, res) => {
  const b = req.body || {};
  try {
    const all = await loadEvents();
    const ev = all.find((e) => e.id === req.params.id);
    if (!(await canManageEvent(req.user, ev))) return res.status(404).json({ error: 'Event not found.' });
    if (b.date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(String(b.date || ''))) {
      return res.status(400).json({ error: 'Use a valid date (YYYY-MM-DD).' });
    }
    if (b.title !== undefined && !String(b.title).trim()) {
      return res.status(400).json({ error: 'The event needs a title.' });
    }
    // Only the plain details the member form carries — ticketing, images,
    // featured placement, and everything else admin-side stays exactly put.
    const patch = {};
    for (const k of ['title', 'date', 'time', 'endTime', 'venue', 'address', 'category', 'description', 'summary', 'flyer']) {
      if (b[k] !== undefined) patch[k] = b[k];
    }
    if (b.descriptionHtml !== undefined) patch.descriptionHtml = sanitizeRichHtml(b.descriptionHtml);
    // One scoped exception to "images stay put" (Felicia, Aug 25 2026): events
    // imported from the old website carry their flyer as a plain-string FIRST
    // entry under images — the public page shows it, the flyer slot is empty.
    // When the leader replaces or removes that picture, this flag drops exactly
    // that one legacy entry; curated {src,href} images are never touched.
    if (b.dropLegacyImage === true && Array.isArray(ev.images) && typeof ev.images[0] === 'string') {
      patch.images = ev.images.slice(1);
    }
    // RSVP button opt-in/out follows the same rules as posting (Aug 12 2026) —
    // but never on a ticketed event, whose buttons the office controls.
    if (b.actionButton !== undefined && !ev.ticketed) {
      patch.hideCta = b.actionButton !== 'rsvp';
      patch.rsvpEmail = b.actionButton === 'rsvp' ? (b.rsvpEmail || ev.rsvpEmail || '') : '';
    }
    const leaderNow = memberIsLeader(await myMember(req.user.mid)) || (await groupsLedBy(req.user)).length > 0;
    if (!leaderNow) patch.status = 'pending';
    const next = buildEvent(patch, ev);
    await repo.upsertEvent(next);
    res.json({ ok: true, published: next.status === 'approved' });
  } catch (e) { console.error('me/event patch', e); res.status(500).json({ error: 'Could not save the event.' }); }
});

/* Duplicate an event onto a new date (Felicia, Sep 8 2026: "if they have the
   same type of event for a later date and only need to change a date it is
   easy for them to go in to edit it so it will repost").

   Editing the old one would have MOVED it — the previous occurrence would
   vanish from the record along with its RSVPs. Copying keeps both.

   A duplicate is a fresh event, so it deliberately does NOT inherit:
     • homepage placement — a copy should never silently take a featured slot
     • ticketing, prices, caps and sold-out — prices change, and a stale price
       on a live listing takes money at the wrong number
     • the series it belonged to
   Everything the office actually retypes — title, venue, address, blurb,
   description, flyer, links, category — comes across. */
function duplicateOf(orig, date, status) {
  // Keep the length of a multi-day event rather than collapsing it to one day.
  let endDate = date;
  if (orig.endDate && orig.date && orig.endDate > orig.date) {
    const span = Math.round((new Date(orig.endDate + 'T00:00:00') - new Date(orig.date + 'T00:00:00')) / 864e5);
    const d = new Date(date + 'T00:00:00'); d.setDate(d.getDate() + span);
    endDate = d.toISOString().slice(0, 10);
  }
  const copy = buildEvent({
    ...orig, id: undefined, date, endDate,
    featured: false, homeOrder: null, homeBlurb: '', homeBlurbHtml: '',
    ticketed: false, ticketTypes: [], soldOut: false, ticketCap: null, rsvpCutoff: null,
  }, {});
  copy.seriesId = null;
  copy.status = status;
  copy.created = new Date().toISOString();
  copy.duplicatedFrom = orig.id;   // so the office can see where a copy came from
  return copy;
}
const DUP_BAD_DATE = 'Pick the date the new one is on (YYYY-MM-DD).';

router.post('/me/event/:id/duplicate', auth.requireAuth(), async (req, res) => {
  try {
    const date = String((req.body && req.body.date) || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: DUP_BAD_DATE });
    const ev = (await loadEvents()).find((e) => e.id === req.params.id);
    if (!(await canManageEvent(req.user, ev))) return res.status(404).json({ error: 'Event not found.' });
    // Same gate a brand-new submission goes through, so duplicating is not a
    // way around the office's review.
    let instant = false;
    try { instant = (await repo.getSetting('leaderInstantPublish')) === 'on'; } catch (e) {}
    const isLeader = !!ev.groupSlug && (await groupsLedBy(req.user)).some((g) => g.slug === ev.groupSlug);
    const copy = duplicateOf(ev, date, (isLeader && instant) ? 'approved' : 'pending');
    copy.submittedBy = req.user.mid || ev.submittedBy || '';
    await repo.upsertEvent(copy);
    res.json({ ok: true, event: { id: copy.id, title: copy.title, date: copy.date, status: copy.status } });
  } catch (e) { console.error('me duplicate event', e); res.status(500).json({ error: 'Could not copy that event.' }); }
});

router.post('/admin/events/:id/duplicate', requireAdmin, async (req, res) => {
  try {
    const date = String((req.body && req.body.date) || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: DUP_BAD_DATE });
    const ev = (await loadEvents()).find((e) => e.id === req.params.id);
    if (!ev) return res.status(404).json({ error: 'Event not found.' });
    const copy = withChamberJobs(duplicateOf(ev, date, 'approved'));
    await repo.upsertEvent(copy);
    res.json({ ok: true, event: copy });
  } catch (e) { console.error('admin duplicate event', e); res.status(500).json({ error: 'Could not copy that event.' }); }
});

router.delete('/me/event/:id', auth.requireAuth(), async (req, res) => {
  const mid = req.user.mid;
  try {
    const all = await loadEvents();
    const ev = all.find((e) => e.id === req.params.id);
    if (!(await canManageEvent(req.user, ev))) return res.status(404).json({ error: 'Event not found.' });
    const own = mid && ev.submittedBy === mid;
    // A series comes off together — scoped to what this login controls (their
    // own submissions, or their group's dates when acting as its leader).
    const toDelete = ev.seriesId
      ? all.filter((e) => e.seriesId === ev.seriesId && (own ? e.submittedBy === mid : e.groupSlug === ev.groupSlug))
      : [ev];
    for (const e of toDelete) await repo.deleteEvent(e.id);
    res.json({ ok: true, deleted: toDelete.length });
  } catch (e) { console.error('me/event delete', e); res.status(500).json({ error: 'Could not remove the event.' }); }
});

/* ── Group management for leaders (Felicia call, Aug 19 2026) ──
   "They were able to log into their group profile and see the events they have
   posted… edit, delete." One page per group: its upcoming events (with the
   RSVPs), the roster with join requests to approve, and add-a-member — the
   same jobs the office does in Admin → Groups, scoped to the one group this
   login leads. */

// Which events belong to a group — the same match the public group page uses:
// a groupSlug tag when a leader posted "as the group", else the group's
// eventMatch text appearing in the title or category (imported meetings).
function eventsOfGroup(g, evs) {
  const mm = String(g.eventMatch || '').toLowerCase();
  return evs.filter((e) => e.groupSlug === g.slug
    || (mm && ((e.title || '').toLowerCase().includes(mm) || (e.category || '').toLowerCase().includes(mm))));
}

/* The group an RSVP belongs to when the visitor did NOT come from the group
   page. Felicia, Sep 3 2026: "The Group RSVPs should be going to the group
   leaders, not me." They never were — an RSVP only carried a group when the
   link was clicked ON the group page, so the same meeting RSVP'd from the main
   calendar reached nobody but the office. Three DBN RSVPs were lost that way.

   Deliberately keyed on groupSlug ALONE — the event's "Hosted by" group, which
   the office sets in Admin — and NOT on the eventMatch keyword that
   eventsOfGroup also accepts. That keyword is fine for gathering events onto a
   group page, but far too loose to decide who gets mailed: eventMatch "Mixer"
   belongs to the Ambassador Committee, so a keyword rule would have routed the
   Chamber's own September 23rd Networking Mixer to that committee and stopped
   Felicia receiving it — the exact opposite of what she asked for. Routing on
   a keyword mails the wrong person; routing on groupSlug cannot. Events that
   ARE a group's own meeting get their groupSlug backfilled instead (see
   applyEventGroupHosts). */
/* An event id as an RSVP carries it, in brackets after the title. Group
   meetings the office set up in Admin are stored as "grp-<group>-<date>"
   (grp-dbn-20261109), and until Oct 21 2026 only le-/ev-/ce- were recognised,
   so an RSVP to one of those meetings matched no event: the leaders and the
   event's own RSVP address got nothing, the guest got no confirmation, and
   the office got it instead (Felicia, Oct 21: "I am getting all of the group
   RSVPs again"). */
const EVENT_ID = '(?:le|ev|ce|grp)-[a-z0-9-]+';
const EVENT_ID_BRACKET = new RegExp(`\\[(${EVENT_ID})\\]`, 'i');
const EVENT_ID_EXACT = new RegExp(`^${EVENT_ID}$`, 'i');

function groupOfEvent(ev, groups) {
  if (!ev || !ev.groupSlug) return null;
  return groups.find((g) => g.slug === ev.groupSlug) || null;
}

// RSVP leads for one event. Recent leads carry the event id in brackets
// ("Summer Mixer (2026-08-26) [ev-x1]") — exact. Older, title-only leads fall
// back to title (+ the bracketed date when there is one), so a monthly series
// never soaks up every same-titled RSVP.
function rsvpsForEvent(ev, rsvpLeads) {
  const id = String(ev.id).toLowerCase();
  const title = String(ev.title || '').toLowerCase().slice(0, 40);
  return rsvpLeads.filter((l) => {
    const le = String(l.event || '').toLowerCase();
    if (!le) return false;
    const br = EVENT_ID_BRACKET.exec(le);
    if (br) return br[1] === id;
    if (le === id) return true;
    if (!title || !le.includes(title)) return false;
    const d = /\((\d{4}-\d{2}-\d{2})\)/.exec(le);
    return d ? d[1] === ev.date : true;
  });
}
// Head count for one RSVP — the public form writes "Attending: N" into the
// message; a lead without it is one person.
const rsvpQty = (l) => { const m = /attending:\s*(\d+)/i.exec(String(l.message || '')); return m ? Math.max(1, Math.min(50, parseInt(m[1], 10))) : 1; };
// An RSVP the office threw away (Trash) or that was screened as spam does
// not count toward anyone's head count.
const countsAsRsvp = (l) => l && l.kind === 'rsvp' && l.status !== 'spam' && l.status !== 'trash';

/* Who a group's RSVPs go to: its manager, its contact address and every
   roster Leader / Chair / Co-Chair — never the office inbox, which the caller
   adds when nobody is found. Roster rows from the directory carry only a
   memberId, so those resolve against the listing. */
async function groupLeaderAddresses(g) {
  const out = [];
  const ok = (a) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(a || ''));
  const add = (a) => {
    const addr = String(a || '').trim().toLowerCase();
    if (ok(addr) && addr !== String(email.notifyTo()).toLowerCase() && !out.includes(addr)) out.push(addr);
  };
  add(g.manager && g.manager.email);
  add(g.contactEmail);
  try {
    const { members: dir } = await loadMembersFull();
    const emailById = new Map(dir.filter((m) => m.email).map((m) => [m.id, m.email]));
    for (const m of (g.members || [])) {
      if (m.status === 'pending') continue;
      if (!/^(leader|chair|co-chair)$/i.test(String(m.role || ''))) continue;
      add(m.email || emailById.get(m.memberId));
    }
  } catch (e) { /* manager/contact address still gets it */ }
  return out;
}

/* The RSVP receipt — THANK YOU / GUEST INFO, laid out like the old site's
   (Felicia, Aug 18 2026). Used for a website RSVP and for an Ambassador's job
   sign-up, so both reach the office looking the same. */
function rsvpReceiptParts({ lead, evTitle, tier = '', qty = 1, groupName = '', guests = [] }) {
  const eh = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const row = (k, v) => (v ? `<tr><td style="padding:2px 16px 2px 0;font-weight:bold;vertical-align:top;white-space:nowrap">${k}:</td><td style="padding:2px 0">${eh(v)}</td></tr>` : '');
  const html = `
        <div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#111;max-width:560px;border:1px solid #ccc;padding:20px 24px">
          <img src="https://woodlandhillscc.net/images/wvwccc-logo-200.png" alt="WVWC Chamber of Commerce" width="72" style="display:block;margin:0 0 12px">
          <p style="color:#188038;font-weight:bold;margin:0">THANK YOU</p>
          <table style="border-collapse:collapse;font-size:14px;margin-top:10px">
            ${row('Name', lead.name)}
            ${row('Event', evTitle)}
            ${row('Registration', tier)}
            ${row('RSVP Qty', String(qty))}
            ${groupName ? row('Group', groupName) : ''}
          </table>
          <p style="font-weight:bold;text-decoration:underline;margin:16px 0 4px">GUEST INFO</p>
          <table style="border-collapse:collapse;font-size:14px">
            ${row('Company', lead.company)}
            ${row('Name', lead.name)}
            ${row('Email', lead.email)}
            ${row('Phone', lead.phone)}
          </table>
          ${guests.length ? guests.map((g) => `
          <table style="border-collapse:collapse;font-size:14px;margin-top:10px">
            ${row('Name', g.name)}
            ${row('Email', g.email)}
            ${row('Phone', g.phone)}
          </table>`).join('') : ''}
          <p style="margin:14px 0 0;color:#666;font-size:12px">Also filed under Admin &rarr; Inquiries on the Chamber website.</p>
        </div>`;
  const text = `THANK YOU\n\n`
    + `Name: ${lead.name || '—'}\nEvent: ${evTitle || '—'}\n`
    + `${tier ? `Registration: ${tier}\n` : ''}RSVP Qty: ${qty}\n${groupName ? `Group: ${groupName}\n` : ''}`
    + `\nGUEST INFO\n`
    + `Company: ${lead.company || '—'}\nName: ${lead.name || '—'}\nEmail: ${lead.email}\nPhone: ${lead.phone || '—'}\n`
    + guests.map((g) => `\nName: ${g.name || '—'}\nEmail: ${g.email || '—'}\nPhone: ${g.phone || '—'}\n`).join('')
    + `\n—\nAlso filed under Admin → Inquiries on the Chamber website.\n`;
  return { html, text };
}
// The same receipt as the person's own copy: no admin footer.
function guestCopy({ html, text }) {
  return {
    html: html.replace(/<p style="margin:14px 0 0;color:#666;font-size:12px">.*?<\/p>/s,
      '<p style="margin:14px 0 0;color:#666;font-size:12px">West Valley &middot; Warner Center Chamber of Commerce &middot; (818)&nbsp;347-4737</p>'),
    text: text.replace(/\n—\nAlso filed under Admin → Inquiries on the Chamber website\.\n$/,
      '\n—\nWest Valley · Warner Center Chamber of Commerce · (818) 347-4737\n'),
  };
}

/* An Ambassador's job sign-up is their RSVP too (Diana, via Felicia, Nov 18
   2026: "Diana would like the Ambassadors to only have to RSVP once so when
   they sign up for a task it will populate the overall event RSVP as well ...
   I would still like to get that generated receipt.").

   The sign-up files an ordinary RSVP for the event — so it counts on the
   event's RSVPs / $ and in Inquiries → Event RSVPs — and sends the same
   receipt a website RSVP sends, to the same people (the office, or a group's
   leaders for a group's own meeting, plus the event's own RSVP address), and
   the Ambassador their confirmation. Somebody who already RSVP'd to that
   event is not filed twice. Returns the lead, or null when nothing was filed. */
export const AMBASSADOR_RSVP_MARK = 'Ambassador sign-up:';
async function rsvpFromAmbassadorSignup(ev, vol, business, req, { confirm = true } = {}) {
  if (!ev || (ev.status || 'approved') !== 'approved') return null;
  const addr = String(vol.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addr)) return null;
  const leads = (await repo.listLeads()).filter(countsAsRsvp);
  if (rsvpsForEvent(ev, leads).some((l) => String(l.email || '').trim().toLowerCase() === addr)) return null;
  const evTitle = `${ev.title || 'Chamber event'}${ev.date ? ` (${ev.date})` : ''}`;
  const lead = {
    id: 'lead-' + Date.now().toString(36) + Math.floor(Math.random() * 1e3).toString(36),
    kind: 'rsvp', reason: 'RSVP',
    name: String(vol.name || '').slice(0, 160), email: addr, phone: String(vol.phone || '').slice(0, 40),
    company: String(business || '').slice(0, 160),
    event: `${evTitle} [${ev.id}]`,
    message: `${AMBASSADOR_RSVP_MARK} ${vol.role}\nAttending: 1`,
    status: 'new', received: new Date().toISOString(),
  };
  await repo.addLead(lead);
  let groupName = ''; let to = [];
  try {
    const g = groupOfEvent(ev, await loadGroups());
    if (g) { groupName = g.name; to = await groupLeaderAddresses(g); }
  } catch (e) {}
  if (!to.length) to.push(email.notifyTo());
  if (ev.rsvpEmail) to.push(String(ev.rsvpEmail).trim().toLowerCase());
  const parts = rsvpReceiptParts({ lead, evTitle, tier: `Ambassador — ${vol.role}`, qty: 1, groupName });
  const subject = `${groupName ? `[${groupName}] ` : ''}New RSVP — ${evTitle}${lead.name ? ` (${lead.name})` : ''}`.replace(/[\r\n]+/g, ' ');
  for (const rcpt of [...new Set(to)]) {
    email.send({ to: rcpt, replyTo: addr, subject, text: parts.text, html: parts.html })
      .catch((e) => console.error('ambassador rsvp notify failed', rcpt, e));
  }
  if (!confirm) return lead;
  const mine = guestCopy(parts);
  const cal = eventEmailBlock(ev, siteBase(req));
  email.send({ to: addr, subject: `Your RSVP is confirmed — ${evTitle}`.replace(/[\r\n]+/g, ' ').slice(0, 200),
    text: mine.text + (cal.text ? `\n${cal.text}\n` : ''), html: mine.html + cal.html })
    .catch((e) => console.error('ambassador rsvp confirmation failed', e));
  return lead;
}
/* One-time catch-up (Felicia, for Diana, Nov 25 2026: "We have had
   Ambassadors sign up for December 2nd tasks and December 16th tasks and I
   have not received any generated emails for those"). Those 11 sign-ups were
   made Nov 6 and Nov 18, before a sign-up became an RSVP on Nov 19. This
   files the RSVP each would have filed and sends the office its receipt,
   once per person per upcoming event, with every job they took. The
   Ambassadors are not emailed again. Anyone who already RSVP'd is skipped by
   rsvpFromAmbassadorSignup itself. Run once on production, from server.js. */
export const AMBASSADOR_RSVP_BACKFILL_KEY = 'ambassadorRsvpBackfill-20261126';
export async function backfillAmbassadorRsvps({ today } = {}) {
  try {
    if (await repo.getSetting(AMBASSADOR_RSVP_BACKFILL_KEY)) return { skipped: true };
    // Marked first: a crash halfway must never send the same receipts twice.
    await repo.setSetting(AMBASSADOR_RSVP_BACKFILL_KEY, JSON.stringify({ at: new Date().toISOString(), started: true }));
    const day = today || new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
    const events = new Map((await loadEvents())
      .filter((e) => e.date && e.date >= day && (e.status || 'approved') === 'approved').map((e) => [e.id, e]));
    const [vols, userList, { members }] = await Promise.all([
      repo.listVolunteers({}), users.listUsers().catch(() => []), loadMembersFull(),
    ]);
    const login = new Map();
    for (const u of userList) if (u.memberId && u.email && !login.has(u.memberId)) login.set(u.memberId, String(u.email).toLowerCase());
    const business = new Map(members.map((m) => [m.id, m.name || '']));
    const pairs = new Map();
    for (const v of vols.filter((x) => x.status === 'signed-up' && events.has(x.eventId) && x.memberId)) {
      const k = `${v.eventId}|${v.memberId}`;
      if (!pairs.has(k)) pairs.set(k, { ...v, roles: [] });
      pairs.get(k).roles.push(v.role);
    }
    const filed = [];
    for (const p of pairs.values()) {
      // In the event's own job order, as the sign-up sheet shows them.
      const order = (events.get(p.eventId).volunteerRoles || []).map((r) => r.role);
      const roles = [...new Set(p.roles)].sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
      const vol = { ...p, role: roles.join(', '), email: login.get(p.memberId) || p.email };
      const lead = await rsvpFromAmbassadorSignup(events.get(p.eventId), vol, business.get(p.memberId), null, { confirm: false })
        .catch((e) => { console.error('ambassador rsvp backfill', p.name, e); return null; });
      if (lead) filed.push(`${p.name} — ${events.get(p.eventId).date} — ${vol.role}`);
    }
    await repo.setSetting(AMBASSADOR_RSVP_BACKFILL_KEY, JSON.stringify({ at: new Date().toISOString(), filed }));
    console.log(`ambassador rsvp backfill: ${filed.length} filed`, filed);
    return { filed };
  } catch (e) { console.error('ambassador rsvp backfill', e); return { error: String(e && e.message) }; }
}

// Cancelling the last job at an event takes the RSVP it filed off the count
// (moved to Trash, so nothing is lost). An RSVP the person made themselves is
// never touched.
async function dropAmbassadorRsvp(ev, addr, by) {
  const a = String(addr || '').trim().toLowerCase();
  if (!ev || !a) return 0;
  const mine = rsvpsForEvent(ev, (await repo.listLeads()).filter(countsAsRsvp))
    .filter((l) => String(l.email || '').trim().toLowerCase() === a && String(l.message || '').startsWith(AMBASSADOR_RSVP_MARK));
  for (const l of mine) await repo.setLeadStatus(l.id, 'trash', by || 'Ambassador cancelled');
  return mine.length;
}

/* ── Welcome-to-the-group email (Michael, Aug 20 2026) ──
   Anyone ADDED to a group's roster — approved from a join request, picked
   from the directory, or typed in by hand — gets one email saying what the
   group is, when it meets, and what they can do now (the group page, RSVPs,
   photo albums, their member portal). Fires on every roster write path
   (admin full save, admin roster-only save, leader save), diffing
   before/after so role edits and removals never email anyone. */
async function notifyNewGroupMembers(beforeMembers, g, req) {
  try {
    const wasActive = new Set((beforeMembers || [])
      .filter((m) => m && m.status !== 'pending').map((m) => m.id));
    const fresh = (g.members || []).filter((m) => m && m.status !== 'pending' && !wasActive.has(m.id));
    if (!fresh.length) return { welcomed: 0, noEmail: 0 };
    const skipped = [];
    const { members: dir } = await loadMembersFull();
    const emailById = new Map(dir.filter((m) => m.email).map((m) => [m.id, m.email]));
    const dirById = new Map(dir.map((m) => [m.id, m]));
    const base = siteBase(req);
    const groupUrl = `${base}/groups/${g.slug}`;
    const mgrName = (g.manager && g.manager.name) || 'the group leader';
    const replyTo = (g.manager && g.manager.email) || undefined;
    // Replies go to the leader, so the From line says so (Sheryl, Nov 5 2026).
    const fromName = replyTo && g.manager.name ? g.manager.name : '';
    const eh = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const seen = new Set();
    for (const m of fresh) {
      const addr = String(m.email || emailById.get(m.memberId) || '').trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addr)) { skipped.push(m.name || '(unnamed)'); continue; }
      if (seen.has(addr)) continue;
      seen.add(addr);
      const first = greetingName(m, m.memberId ? dirById.get(m.memberId) : null);
      const sched = String(g.meetingSchedule || '').trim().replace(/^(Monthly|Weekly|Quarterly|Every|Each|Twice|Once|On)\b/, (w) => w.toLowerCase());
      const meets = sched ? `The group meets ${sched.replace(/[.\s]+$/, '')}.` : '';
      const html = `
      <div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#111;max-width:560px;border:1px solid #ccc;padding:20px 24px">
        <img src="https://woodlandhillscc.net/images/wvwccc-logo-200.png" alt="WVWC Chamber of Commerce" width="72" style="display:block;margin:0 0 12px">
        <p style="color:#188038;font-weight:bold;margin:0">WELCOME TO ${eh(String(g.name).toUpperCase())}</p>
        <p style="margin:12px 0 0">Hi ${eh(first)},</p>
        <p style="margin:10px 0 0">You've been added to <strong>${eh(g.name)}</strong>, a West Valley &middot; Warner Center Chamber group.${meets ? ' ' + eh(meets) : ''}</p>
        <p style="font-weight:bold;text-decoration:underline;margin:16px 0 6px">WHAT YOU CAN DO</p>
        <table style="border-collapse:collapse;font-size:14px">
          <tr><td style="padding:3px 10px 3px 0;vertical-align:top">&#128197;</td><td style="padding:3px 0"><strong>See the meetings.</strong> Every upcoming meeting and event is on <a href="${groupUrl}" style="color:#1E5631">the group's page</a> — open any event to RSVP or add it to your calendar.</td></tr>
          <tr><td style="padding:3px 10px 3px 0;vertical-align:top">&#128248;</td><td style="padding:3px 0"><strong>Share photos.</strong> The group's photo albums live on the same page — sign in and add your own shots from a meeting.</td></tr>
          <tr><td style="padding:3px 10px 3px 0;vertical-align:top">&#127963;</td><td style="padding:3px 0"><strong>Use your member portal.</strong> Sign in at <a href="${base}/auth/member-login.html" style="color:#1E5631">woodlandhillscc.net</a> with this email address — no password yet? Choose "Email me a sign-in link".</td></tr>
        </table>
        <p style="margin:16px 0 0">Questions about the group? Just reply to this email${replyTo ? ` — it goes to ${eh(mgrName)}` : ''} — or call the Chamber office at (818)&nbsp;347-4737.</p>
        <p style="margin:14px 0 0;color:#666;font-size:12px">West Valley &middot; Warner Center Chamber of Commerce &middot; <a href="${groupUrl}" style="color:#666">${groupUrl.replace(/^https?:\/\//, '')}</a></p>
      </div>`;
      const text = `Hi ${first},\n\nYou've been added to ${g.name}, a West Valley · Warner Center Chamber group.${meets ? ' ' + meets : ''}\n\nWHAT YOU CAN DO\n`
        + `• See the meetings — every upcoming meeting and event is on the group's page: ${groupUrl} — open any event to RSVP or add it to your calendar.\n`
        + `• Share photos — the group's photo albums live on the same page; sign in and add your own shots from a meeting.\n`
        + `• Use your member portal — sign in at ${base}/auth/member-login.html with this email address. No password yet? Choose "Email me a sign-in link".\n\n`
        + `Questions about the group? Just reply to this email${replyTo ? ` — it goes to ${mgrName}` : ''} — or call the Chamber office at (818) 347-4737.\n\n—\nWest Valley · Warner Center Chamber of Commerce\n${groupUrl}\n`;
      email.send({ to: addr, replyTo, fromName, subject: `Welcome to ${g.name}!`, text, html })
        .then((r) => { if (r && (r.skipped || r.ok === false)) console.error('group welcome email not sent', addr, r.error || 'mailer not configured'); });
    }
    // Callers surface this so a leader is never left believing "everyone gets
    // a welcome email" when someone had no address on file (Aug 20 2026 review).
    if (skipped.length) console.warn(`group welcome email: no address on file for ${skipped.join(', ')} (${g.slug})`);
    return { welcomed: seen.size, noEmail: skipped.length };
  } catch (e) { console.error('group welcome email', e); return { welcomed: 0, noEmail: 0 }; }
}

// Resolve :slug to a group the caller leads — or answer 404/403 and return null.
async function ledGroupOr403(req, res) {
  const g = (await loadGroups()).find((x) => x.slug === req.params.slug || x.id === req.params.slug);
  if (!g) { res.status(404).json({ error: 'That group no longer exists.' }); return null; }
  const led = await groupsLedBy(req.user);
  if (!led.some((x) => x.id === g.id)) { res.status(403).json({ error: 'You are not a leader of this group.' }); return null; }
  return g;
}

// The groups this login leads — drives the "Groups you lead" card on the
// member dashboard, so management sits at the very top at login.
router.get('/me/my-groups', auth.requireAuth(), async (req, res) => {
  try {
    const led = await groupsLedBy(req.user);
    res.json({ ok: true, groups: led.map((g) => ({
      slug: g.slug, name: g.name,
      memberCount: (g.members || []).filter((m) => m.status !== 'pending').length,
      pendingCount: (g.members || []).filter((m) => m.status === 'pending').length,
    })) });
  } catch (e) { res.json({ ok: true, groups: [] }); }
});

// Everything the management page needs in one call: the group, its roster
// (join requests included), its upcoming events, and each event's RSVPs.
router.get('/me/group/:slug', auth.requireAuth(), async (req, res) => {
  try {
    const g = await ledGroupOr403(req, res); if (!g) return;
    const today = new Date().toISOString().slice(0, 10);
    const all = await loadEvents();
    const ofGroup = eventsOfGroup(g, all);
    const mine = ofGroup
      .filter((e) => (e.date && e.date >= today) || e.status === 'pending')
      .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')))
      .slice(0, 30);
    /* Past meetings were filtered out entirely, so a leader could not see a
       single thing their group had already done — 47 of them across the site
       (Felicia, Sep 8 2026: "Can all members/group leaders see their past
       events? I tried... but was unable to see it"). Newest first, because
       last month's meeting is the one you want to copy. */
    const past = ofGroup
      .filter((e) => e.date && e.date < today && e.status !== 'pending')
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
      .slice(0, 60);
    let rsvpLeads = [];
    try { rsvpLeads = (await repo.listLeads()).filter(countsAsRsvp); } catch (e) {}
    const rsvps = {};
    const events = mine.map((e) => {
      const list = rsvpsForEvent(e, rsvpLeads).map((l) => ({
        name: l.name || '', company: l.company || '', email: l.email || '', phone: l.phone || '',
        qty: rsvpQty(l), received: l.received || '',
      }));
      if (list.length) rsvps[e.id] = list;
      return {
        id: e.id, title: e.title, date: e.date, time: e.time || '', endTime: e.endTime || '',
        venue: e.venue || '', address: e.address || '', status: e.status, seriesId: e.seriesId || null,
        groupSlug: e.groupSlug || '', hostName: e.hostName || '', flyer: e.flyer || '',
        hideCta: !!e.hideCta, ticketed: !!e.ticketed, rsvpEmail: e.rsvpEmail || '',
        rsvpCount: list.length, rsvpAttending: list.reduce((t, r) => t + r.qty, 0),
        /* eventsOfGroup ALSO matches on the group's eventMatch keyword, but
           canManageEvent honours groupSlug alone — deliberately, so a group
           whose keyword is "Mixer" can never edit the Chamber's flagship
           Mixer. The two disagreeing meant Edit and Remove were offered on
           rows that answer 404. Say which rows are really theirs. */
        canManage: e.groupSlug === g.slug,
      };
    });
    const pastEvents = past.map((e) => ({
      id: e.id, title: e.title, date: e.date, time: e.time || '', venue: e.venue || '',
      status: e.status, seriesId: e.seriesId || null, groupSlug: e.groupSlug || '',
      canManage: e.groupSlug === g.slug,
    }));
    res.json({ ok: true, pastEvents,
      group: {
        id: g.id, slug: g.slug, name: g.name, tagline: g.tagline || '',
        meetingSchedule: g.meetingSchedule || '', meetingNotes: g.meetingNotes || '',
        heroImage: g.heroImage || '', logo: g.logo || '',
        manager: { name: (g.manager && g.manager.name) || '', email: (g.manager && g.manager.email) || '' },
        // noEmail marks the rows a group email would skip (Felicia, Nov 17
        // 2026: she and Diana were added from listings with no address, so
        // Sheryl's invite never reached them). Only the flag is sent, never a
        // listing's address.
        members: await withNoEmailFlags(g.members || []),
        hasVolunteerSheet: g.id === AMBASSADOR_GROUP_ID,
      },
      events, rsvps });
  } catch (e) { console.error('me/group', e); res.status(500).json({ error: 'Could not load the group.' }); }
});

// Roster save for a leader — approve/decline join requests, add from the
// directory or by hand, change roles, remove. Writes ONLY `members`, exactly
// like the admin roster-only save, so nothing else about the group can move.
router.post('/me/group/:slug/members', auth.requireAuth(), async (req, res) => {
  try {
    const g = await ledGroupOr403(req, res); if (!g) return;
    const before = (g.members || []).slice();
    const next = buildGroup({ ...g, members: Array.isArray(req.body && req.body.members) ? req.body.members : [] }, g);
    await repo.upsertGroup(next);
    const welcome = await notifyNewGroupMembers(before, next, req);
    res.json({ ok: true, members: next.members || [], welcome });
  } catch (e) { console.error('me group members', e); res.status(500).json({ error: 'Could not save the roster.' }); }
});

// Leader edits to the group page itself — meeting notes and the meeting
// schedule line (Michael, Aug 20 2026: "a place for meeting notes"). Nothing
// else about the group is writable from the portal.
router.patch('/me/group/:slug', auth.requireAuth(), async (req, res) => {
  try {
    const g = await ledGroupOr403(req, res); if (!g) return;
    const b = req.body || {};
    const patch = {};
    if (b.meetingNotes !== undefined) patch.meetingNotes = String(b.meetingNotes).slice(0, 12000);
    if (b.meetingSchedule !== undefined) patch.meetingSchedule = String(b.meetingSchedule).slice(0, 200);
    if (b.logo !== undefined) {
      patch.logo = groupLogoUrl(b.logo);
      if (b.logo && !patch.logo) return res.status(400).json({ error: 'Upload the logo here rather than linking to it.' });
    }
    if (!Object.keys(patch).length) return res.status(400).json({ error: 'Nothing to save.' });
    const next = buildGroup({ ...g, ...patch }, g);
    await repo.upsertGroup(next);
    res.json({ ok: true, group: { meetingNotes: next.meetingNotes, meetingSchedule: next.meetingSchedule, logo: next.logo } });
  } catch (e) { console.error('me group patch', e); res.status(500).json({ error: 'Could not save.' }); }
});

// 📷 A leader creates a photo album for their group (Michael, Aug 20 2026 —
// "photo galleries of meetings and from members"). The album is tagged with
// the group's slug so it shows on the group page, and it starts UNLOCKED so
// any signed-in member can add their own shots from the album page.
router.post('/me/group/:slug/albums', auth.requireAuth(), async (req, res) => {
  try {
    const g = await ledGroupOr403(req, res); if (!g) return;
    const title = String((req.body && req.body.title) || '').trim().slice(0, 120);
    if (!title) return res.status(400).json({ error: 'Give the album a title — the meeting or event it covers.' });
    const bad = flagContent(title + ' ' + String((req.body && req.body.body) || ''));
    if (bad) return res.status(400).json({ error: bad });
    let who = req.user.name || req.user.sub;
    try { who = (await loadMembersFull()).members.find((m) => m.id === req.user.mid)?.name || who; } catch (e) {}
    // A meeting's own album (Nov 17 2026): tied to the event only when the
    // event is one of THIS group's, and reused if that meeting has one.
    let eventId = '';
    if (req.body && req.body.eventId) {
      const ev = eventsOfGroup(g, await loadEvents()).find((e) => e.id === String(req.body.eventId));
      if (ev) {
        eventId = ev.id;
        const have = (await loadAlbums()).find((p) => (p.meta || {}).eventId === ev.id);
        if (have) return res.json({ ok: true, album: albumOut(have, false) });
      }
    }
    const id = 'alb-' + Date.now().toString(36);
    const album = await saveAlbum(id, {
      title,
      body: String((req.body && req.body.body) || '').slice(0, 2000),
      groupSlug: g.slug,
      eventId,
      locked: false,
      authorName: who,
    }, null);
    res.json({ ok: true, album: albumOut(album, false) });
  } catch (e) { console.error('me group album', e); res.status(500).json({ error: 'Could not create the album.' }); }
});

// 📣 A leader emails their own group — same machinery as the admin announce.
router.post('/me/group/:slug/announce', auth.requireAuth(), async (req, res) => {
  const subject = String((req.body && req.body.subject) || '').trim().slice(0, 160);
  const message = String((req.body && req.body.message) || '').trim().slice(0, 5000);
  if (!subject || !message) return res.status(400).json({ error: 'Subject and message are required.' });
  try {
    const g = await ledGroupOr403(req, res); if (!g) return;
    res.json({ ok: true, ...(await sendGroupAnnouncement(g, subject, message, req, req.body && req.body.eventId)) });
  } catch (e) { console.error('me group announce', e); res.status(500).json({ error: 'could not send' }); }
});

// Image upload (data URL) → stored in Postgres, served at /api/assets/:id.
router.post('/me/asset', auth.requireAuth(), async (req, res) => {
  const b = req.body || {};
  // Images (logos/photos/flyers/thumbnails), PDFs (event documents), and audio
  // (album slideshow soundtracks — Aug 5 2026).
  const m = /^data:(image\/(?:png|jpe?g|gif|webp)|application\/pdf|audio\/(?:mpeg|mp3|mp4|ogg|wav|x-m4a|aac));base64,([A-Za-z0-9+/=]+)$/.exec(b.dataUrl || '');
  if (!m) return res.status(400).json({ error: 'Provide a PNG, JPG, GIF, or WebP image, a PDF, or an MP3/M4A audio file.' });
  const mime = m[1];
  const buffer = Buffer.from(m[2], 'base64');
  const isAudio = mime.startsWith('audio/');
  const limit = mime === 'application/pdf' ? 20_000_000 : (isAudio ? 15_000_000 : 2_500_000);
  if (buffer.length > limit) {
    return res.status(413).json({
      error: mime === 'application/pdf' ? 'PDF too large (max ~20MB). Please compress/optimize the PDF and try again.'
        : isAudio ? 'Audio too large (max ~15MB). A 3–4 minute MP3 at 128kbps is about 3MB.'
        : 'Image too large (max ~2.5MB).',
    });
  }
  const kind = mime === 'application/pdf' ? 'doc' : (isAudio ? 'audio' : (b.kind === 'logo' ? 'logo' : 'photo'));
  const id = 'asset-' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);
  try {
    // The original filename becomes the library name so the gallery is
    // searchable from day one instead of a wall of unlabelled thumbnails.
    await repo.addAsset({
      id, memberId: req.user.mid || null, kind, mime, buffer,
      name: String(b.name || '').replace(/\.[a-z0-9]{2,5}$/i, '').slice(0, 160),
      tags: String(b.tags || '').slice(0, 300),
    });
    res.json({ ok: true, id, url: '/api/assets/' + id });
  } catch (e) { console.error(e); res.status(500).json({ error: 'upload failed' }); }
});

// ?w=<px> serves a properly downscaled render (Felicia, Aug 26 2026 — the
// Gaspar sponsor logo, a crisp 1800px upload, looked pixelated at 252px
// because the browser's one-step downscale aliases fine detail). Pages ask
// for ~2× the CSS size; see backend/images.js. Falls back to the original
// bytes on anything the resizer can't handle.
router.get('/assets/:id', async (req, res) => {
  try {
    const a = await repo.getAsset(req.params.id);
    if (!a) return res.status(404).end();
    const w = images.snapWidth(req.query.w);
    if (w && /^image\/(png|jpe?g|gif|webp)$/.test(a.mime)) {
      try {
        const r = images.resizedRender(req.params.id, a.mime, a.buffer, w);
        if (r) return res.type(r.mime).set('Cache-Control', 'public, max-age=31536000, immutable').send(r.buffer);
      } catch (e) { console.error('asset resize', req.params.id, e.message); }
    }
    res.type(a.mime).set('Cache-Control', 'public, max-age=86400').send(a.buffer);
  } catch (e) { res.status(500).end(); }
});

/* ── Who joined lately ──────────────────────────────────────────────────────

   Felicia, Sep 18 2026: "Yes, we still want a new member page. We would like
   the duration of the new members staying on it for 30 days."

   Thirty days from the join date, then a member drops off by itself — nobody
   has to remember to take anyone down, which is the whole point of doing it
   here rather than on a page somebody edits by hand. The office can change the
   thirty in Admin → Members if it turns out to be the wrong number. */
const NEW_MEMBER_DAYS_KEY = 'newMemberDays';
const NEW_MEMBER_DAYS_DEFAULT = 30;
async function newMemberDays() {
  try {
    const raw = parseInt(await repo.getSetting(NEW_MEMBER_DAYS_KEY), 10);
    return Number.isFinite(raw) && raw >= 1 && raw <= 365 ? raw : NEW_MEMBER_DAYS_DEFAULT;
  } catch { return NEW_MEMBER_DAYS_DEFAULT; }
}

/* Newest first. A member with no join date is not new — it means we never knew
   when they joined, which is true of anyone carried over from the old system,
   and putting those on this page would fill it with the 1966 intake. */
export function pickNewMembers(members, days, today = new Date()) {
  const cutoff = new Date(today.getTime() - days * 86400000).toISOString().slice(0, 10);
  const todayStr = today.toISOString().slice(0, 10);
  return (members || [])
    .filter((m) => /^\d{4}-\d{2}-\d{2}$/.test(String(m.joinDate || '')))
    .filter((m) => m.joinDate >= cutoff && m.joinDate <= todayStr)
    .sort((a, b) => b.joinDate.localeCompare(a.joinDate) || String(a.name).localeCompare(String(b.name)));
}

router.get('/members/new', async (_req, res) => {
  try {
    const days = await newMemberDays();
    // The same shape and the same approved-only filter the directory serves,
    // so this page can never show a listing the directory would not.
    const { members } = await loadMembersPublic();
    res.json({ ok: true, days, members: pickNewMembers(members, days) });
  } catch (e) { console.error('members/new', e); res.status(500).json({ error: 'failed' }); }
});

router.get('/admin/new-member-window', requireAdmin, async (_req, res) => {
  try { res.json({ ok: true, days: await newMemberDays(), defaultDays: NEW_MEMBER_DAYS_DEFAULT }); }
  catch (e) { res.json({ ok: true, days: NEW_MEMBER_DAYS_DEFAULT, defaultDays: NEW_MEMBER_DAYS_DEFAULT }); }
});
router.post('/admin/new-member-window', requireAdmin, async (req, res) => {
  try {
    const d = parseInt((req.body || {}).days, 10);
    if (!Number.isFinite(d) || d < 1 || d > 365) return res.status(400).json({ error: 'Choose between 1 and 365 days.' });
    await repo.setSetting(NEW_MEMBER_DAYS_KEY, String(d));
    res.json({ ok: true, days: d });
  } catch (e) { res.status(500).json({ error: 'could not save' }); }
});

/* ── Is this logo big enough for the banner? ────────────────────────────────

   Diana, Sep 18 2026, via Felicia: "Diana would like logos consistent in size.
   Example: Heights to all be 200 or all to be 150."

   She is looking at a real thing and it cannot be fixed on our side. The cells
   are already identical; so are the files — 35 of the 37 logos down there are
   legacy 100x60 exports from the old website. What differs is how much of each
   file is the logo: from 10 pixels of artwork (Kaiser Permanente) to 45, the
   full frame (FIREHAWK, Maguire & Hart, and three others). Evening them out
   would mean blowing the small ones up four to fifteen times, which turns a
   logo into a smear. They need new artwork from the member, and that is the
   office's call to make, member by member.

   So measure each one and say so plainly on the Leader Banner page, next to
   the Replace button that already exists. Measuring costs a decode per logo,
   which is why it is its own call and not part of loading the roster.

   Reading bytes off disk from a name in a query string is the sort of thing
   that goes wrong quietly, so: the only paths accepted are ones this site
   itself serves under /images, resolved and then checked to still be inside
   that directory. Anything else is reported as unreadable. */
// The same six the public banner draws (LEADER_RANK in js/chamber.js).
const LEADER_TIERS = new Set(['platinum', 'gold', 'silver', 'bronze', 'supporter', 'friend']);
const LOGO_DIR = path.join(ROOT, 'images');
async function logoBytes(src) {
  const u = String(src || '').trim();
  const asset = u.match(/^\/api\/assets\/([A-Za-z0-9_-]+)$/);
  if (asset) {
    const a = await repo.getAsset(asset[1]);
    return a ? { mime: a.mime, buffer: a.buffer } : null;
  }
  const m = u.match(/^\/?(images\/[^?#]*)$/);
  if (!m) return null;                       // off-site, or somewhere we do not serve
  const file = path.resolve(ROOT, m[1]);
  const inside = path.relative(LOGO_DIR, file);
  if (inside.startsWith('..') || path.isAbsolute(inside)) return null;
  let buffer;
  try { buffer = await fs.promises.readFile(file); } catch { return null; }
  const ext = path.extname(file).toLowerCase();
  const mime = ext === '.png' ? 'image/png' : ext === '.gif' ? 'image/gif'
    : ext === '.webp' ? 'image/webp' : /^\.jpe?g$/.test(ext) ? 'image/jpeg' : '';
  return mime ? { mime, buffer } : null;
}

/* The leader banner's logos, cropped to their own artwork (Diana, Sep 28:
   "Regardless of the width being square or rectangular they will all be the
   same height" — see backend/images.js). Public, because the banner is on
   every public page, and it opens nothing new: `src` goes through logoBytes,
   which serves only /images under the logo directory and /api/assets/:id, and
   both of those are already public URLs. Anything else, or anything that will
   not crop, falls back to the file itself so the banner never shows a gap. */
router.get('/logo-trim', async (req, res) => {
  const src = String(req.query.src || '');
  try {
    const bytes = await logoBytes(src);
    // 404 rather than a guess: the banner's <img> falls back to the file it
    // was going to load anyway, so a miss here costs a round trip, not a gap.
    if (!bytes) return res.status(404).end();
    const cut = images.trimmedLogo(src, bytes.mime, bytes.buffer);
    const out = cut || bytes;
    res.set('Content-Type', out.mime);
    res.set('Cache-Control', 'public, max-age=86400');
    res.send(out.buffer);
  } catch (e) {
    console.error('logo-trim', e.message);
    res.status(404).end();
  }
});

router.get('/admin/leader-logo-health', requireAdmin, async (_req, res) => {
  try {
    const { members } = await loadMembersFull();
    const leaders = members.filter((m) => LEADER_TIERS.has(String(m.tier || '').toLowerCase()));
    const out = {};
    for (const m of leaders) {
      const src = m.leaderLogo || m.logo || (m.photos && m.photos[0]) || '';
      if (!src) continue;
      try {
        const bytes = await logoBytes(src);
        out[m.id] = bytes ? (images.logoHealth(bytes.mime, bytes.buffer) || null) : null;
      } catch (e) { out[m.id] = null; }
    }
    res.json({ ok: true, bannerHeight: images.LOGO_BANNER_H,
      minInkHeight: images.LOGO_MIN_INK_H, goodInkHeight: images.LOGO_GOOD_INK_H, health: out });
  } catch (e) { console.error('leader-logo-health', e); res.status(500).json({ error: 'failed' }); }
});

// ── Member-to-member messages (Felicia, Aug 27 2026) ────────
// A member at the mixer was "unable to use the messaging feature to message
// a member" — there wasn't one: the public directory strips email addresses
// on purpose. This relays the message server-side instead. Any signed-in
// user writes to a member THROUGH the website; the member receives it at
// their on-file address (never exposed), Reply-To goes straight back to the
// sender, and the office sees the traffic in Admin → Inquiries.
const _memberMsgRate = new Map(); // sender email → recent send timestamps
router.post('/members/:id/message', auth.requireAuth(), async (req, res) => {
  const b = req.body || {};
  const text = String(b.message || '').trim().slice(0, 4000);
  if (text.length < 3) return res.status(400).json({ error: 'Write a message first.' });
  const senderEmail = String(req.user.sub || '').toLowerCase();
  // 5 an hour per sender keeps a compromised login from spraying the roster.
  const now = Date.now();
  const recent = (_memberMsgRate.get(senderEmail) || []).filter((t) => now - t < 3600_000);
  if (recent.length >= 5) return res.status(429).json({ error: 'You have sent several messages in the last hour — please try again a little later.' });
  try {
    const { members } = await loadMembersFull();
    const m = members.find((x) => x.id === req.params.id);
    if (!m) return res.status(404).json({ error: 'Member not found.' });
    const addr = String(m.email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addr)) return res.status(409).json({ error: 'no-email' });
    let senderName = String(b.name || '').trim().slice(0, 120);
    let senderBusiness = '';
    if (req.user.mid) {
      const me = members.find((x) => x.id === req.user.mid);
      if (me) { senderBusiness = me.name || ''; if (!senderName) senderName = me.contactName || me.name || ''; }
    }
    if (!senderName) senderName = senderEmail;
    const from = senderBusiness && senderBusiness !== senderName ? `${senderName} (${senderBusiness})` : senderName;
    const phone = String(b.phone || '').trim().slice(0, 40);
    const r = await email.send({
      to: addr,
      replyTo: senderEmail,
      subject: `Message from ${from} — via your Chamber listing`,
      text: `Hello${m.contactName ? ' ' + m.contactName : ''},\n\n${from} sent you a message through your listing on the West Valley · Warner Center Chamber website:\n\n${text}\n\nReply to this email to answer ${senderName} directly (${senderEmail}${phone ? ' · ' + phone : ''}).\n\n— West Valley · Warner Center Chamber of Commerce\n(818) 347-4737 · https://woodlandhillscc.net`,
      html: `<p>Hello${esc(m.contactName ? ' ' + m.contactName : '')},</p><p><strong>${esc(from)}</strong> sent you a message through your listing on the West Valley · Warner Center Chamber website:</p><blockquote style="border-left:3px solid #C9A227;margin:12px 0;padding:8px 14px;background:#faf6ea">${esc(text).replace(/\n/g, '<br>')}</blockquote><p>Reply to this email to answer ${esc(senderName)} directly (${esc(senderEmail)}${phone ? ' · ' + esc(phone) : ''}).</p><p>— West Valley · Warner Center Chamber of Commerce<br>(818) 347-4737 · <a href="https://woodlandhillscc.net">woodlandhillscc.net</a></p>`,
    });
    if (r && (r.skipped || r.ok === false)) {
      return res.status(500).json({ error: 'The message could not be sent right now — please try again, or call the office at (818) 347-4737.' });
    }
    recent.push(now);
    _memberMsgRate.set(senderEmail, recent);
    // Office visibility, same store the contact form writes to.
    try {
      await repo.addLead({
        id: 'lead-' + Date.now().toString(36), kind: 'member-message',
        name: from, email: senderEmail, phone, company: senderBusiness,
        reason: `Member message → ${m.name}`, message: text,
        status: 'new', received: new Date().toISOString(),
      });
    } catch (e) { /* the message itself already went out */ }
    res.json({ ok: true });
  } catch (e) { console.error('member message', e); res.status(500).json({ error: 'The message could not be sent.' }); }
});

// ── Image Library (Felicia, Jul 29 2026) ────────────────────
// "Is there a gallery now in the back end?" — every image the office has ever
// uploaded, browsable and reusable, so a council-member headshot or a sponsor
// logo gets uploaded once and picked from a list forever after.
router.get('/admin/assets', requireAdmin, async (req, res) => {
  try {
    const rows = await repo.listAssets({
      q: String(req.query.q || '').trim().slice(0, 80),
      kind: ['logo', 'photo', 'headshot', 'doc'].includes(req.query.kind) ? req.query.kind : '',
      limit: +req.query.limit || 500,
      includeArchived: req.query.archived === '1',
    });
    res.json({ ok: true, assets: rows });
  } catch (e) { console.error('admin/assets', e); res.status(500).json({ error: 'Could not load the image library.' }); }
});

// A member's own uploads — lets the member portal reuse the same picker.
router.get('/me/assets', auth.requireAuth(), async (req, res) => {
  if (!req.user.mid) return res.json({ ok: true, assets: [] });
  try {
    res.json({ ok: true, assets: await repo.listAssets({ memberId: req.user.mid, limit: 200 }) });
  } catch (e) { res.status(500).json({ error: 'Could not load your images.' }); }
});

router.patch('/admin/assets/:id', requireAdmin, async (req, res) => {
  const b = req.body || {};
  try {
    await repo.updateAsset(req.params.id, {
      ...(b.name !== undefined ? { name: b.name } : {}),
      ...(b.tags !== undefined ? { tags: b.tags } : {}),
      ...(b.kind !== undefined ? { kind: b.kind } : {}),
      ...(b.archived !== undefined ? { archived: b.archived } : {}),
    });
    res.json({ ok: true });
  } catch (e) { console.error('patch asset', e); res.status(500).json({ error: 'Could not save that change.' }); }
});

// Where is this image actually used? Checked before a delete so the office
// can't silently blank a live event flyer or a member logo.
async function assetUsage(id) {
  const url = '/api/assets/' + id;
  const hits = [];
  const scan = (val, where) => {
    if (!val) return;
    if (typeof val === 'string') { if (val.includes(url)) hits.push(where); return; }
    if (Array.isArray(val)) { val.forEach((v) => scan(v, where)); return; }
    if (typeof val === 'object') { Object.values(val).forEach((v) => scan(v, where)); }
  };
  try {
    for (const ev of await repo.listEventsStore()) scan(ev, `Event — ${ev.title || ev.id}`);
  } catch (_) {}
  try {
    const edits = await repo.getMemberEdits();
    for (const [mid, d] of Object.entries(edits)) scan(d, `Member profile ${mid}`);
  } catch (_) {}
  try {
    const ov = await repo.getOverrides();
    for (const [mid, d] of Object.entries(ov)) scan(d, `Member record ${mid}`);
  } catch (_) {}
  try {
    for (const g of await repo.listGroupsStore()) scan(g, `Group — ${g.name || g.id}`);
  } catch (_) {}
  try {
    for (const p of await repo.listPosts({})) scan(p, `Post — ${p.title || p.id}`);
  } catch (_) {}
  try { scan(await repo.getSetting('homePopup'), 'Homepage popup'); } catch (_) {}
  try { scan(await repo.getSetting('slides'), 'Homepage slides'); } catch (_) {}
  return [...new Set(hits)];
}

router.get('/admin/assets/:id/usage', requireAdmin, async (req, res) => {
  try { res.json({ ok: true, usedIn: await assetUsage(req.params.id) }); }
  catch (e) { res.status(500).json({ error: 'Could not check where this image is used.' }); }
});

router.delete('/admin/assets/:id', requireAdmin, async (req, res) => {
  try {
    const usedIn = await assetUsage(req.params.id);
    // Deleting an in-use image would leave broken images on the live site, so
    // it takes a deliberate second step (?force=1) after seeing the list.
    if (usedIn.length && req.query.force !== '1') {
      return res.status(409).json({ error: 'This image is still in use.', usedIn });
    }
    await repo.deleteAsset(req.params.id);
    res.json({ ok: true, usedIn });
  } catch (e) { console.error('delete asset', e); res.status(500).json({ error: 'Could not delete that image.' }); }
});

// ── Admin tools: QR codes + AI image creation (per Diana, Jul 24 2026) ──
// QR codes render server-side (qrcode npm) so admin pages need no client
// library. Returns a PNG data URL (preview / attach to an event) and an SVG
// (crisp at any print size).
router.get('/admin/tools/qr', requireAdmin, async (req, res) => {
  const data = String(req.query.data || '').slice(0, 1500);
  if (!data) return res.status(400).json({ error: 'data (the link to encode) is required' });
  try {
    const opts = { errorCorrectionLevel: 'M', margin: 2, color: { dark: '#12241a', light: '#ffffff' } };
    const png = await QRCode.toDataURL(data, { ...opts, width: 1024 });
    const svg = await QRCode.toString(data, { ...opts, type: 'svg' });
    res.json({ ok: true, png, svg });
  } catch (e) { console.error('qr', e); res.status(500).json({ error: 'Could not create the QR code.' }); }
});

// AI images via the Higgsfield platform (text-to-image, Soul model).
// Auth = `Key <key>:<secret>` header; submit returns a request_id, results are
// fetched from /requests/<id>/status. Needs HIGGSFIELD_API_KEY +
// HIGGSFIELD_API_SECRET set in the Render dashboard (see render.yaml).
const HF_BASE = 'https://platform.higgsfield.ai';
const HF_MODEL = process.env.HIGGSFIELD_MODEL || 'higgsfield-ai/soul/standard';
const HF_ASPECTS = ['1:1', '3:4', '4:3', '16:9', '9:16'];
const hfAuth = () => (process.env.HIGGSFIELD_API_KEY && process.env.HIGGSFIELD_API_SECRET
  ? `Key ${process.env.HIGGSFIELD_API_KEY}:${process.env.HIGGSFIELD_API_SECRET}` : null);
const _hfIngested = new Map(); // request_id → stored asset url (re-polls stay idempotent)

router.post('/admin/tools/image', requireAdmin, async (req, res) => {
  const authz = hfAuth();
  if (!authz) return res.status(503).json({ error: 'Image creation is not configured yet — add HIGGSFIELD_API_KEY and HIGGSFIELD_API_SECRET on Render, then redeploy.' });
  const prompt = String((req.body || {}).prompt || '').trim().slice(0, 2000);
  if (!prompt) return res.status(400).json({ error: 'Describe the image you want.' });
  const aspect = HF_ASPECTS.includes((req.body || {}).aspect) ? req.body.aspect : '3:4';
  try {
    const r = await fetch(`${HF_BASE}/${HF_MODEL}`, {
      method: 'POST',
      headers: { Authorization: authz, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ prompt, aspect_ratio: aspect, resolution: '720p' }),
    });
    const out = await r.json().catch(() => ({}));
    if (!r.ok || !out.request_id) {
      console.error('higgsfield submit', r.status, JSON.stringify(out).slice(0, 400));
      const raw = String(out.detail || out.error || '');
      const friendly = /not_enough_credits|insufficient/i.test(raw + JSON.stringify(out))
        ? 'The image account is out of credits — ask Michael to top up Higgsfield API credits, then try again.'
        : (raw || `The image service returned an error (${r.status}).`);
      return res.status(502).json({ error: friendly });
    }
    res.json({ ok: true, requestId: out.request_id });
  } catch (e) { console.error('higgsfield submit', e); res.status(502).json({ error: 'Could not reach the image service.' }); }
});

// Poll a generation. When it completes we pull the image into our own asset
// store (repo.addAsset) so the URL never expires — Higgsfield result links are
// temporary.
router.get('/admin/tools/image/:id', requireAdmin, async (req, res) => {
  const authz = hfAuth();
  if (!authz) return res.status(503).json({ error: 'Image creation is not configured.' });
  const id = String(req.params.id).slice(0, 80);
  if (_hfIngested.has(id)) return res.json({ ok: true, status: 'completed', url: _hfIngested.get(id) });
  try {
    const r = await fetch(`${HF_BASE}/requests/${encodeURIComponent(id)}/status`, { headers: { Authorization: authz, Accept: 'application/json' } });
    const out = await r.json().catch(() => ({}));
    const status = out.status || 'failed';
    if (status === 'failed' || status === 'nsfw') {
      return res.json({ ok: false, status, error: status === 'nsfw' ? 'The image was blocked by the content filter — try rewording the prompt.' : 'The image could not be generated — please try again.' });
    }
    if (status !== 'completed') return res.json({ ok: true, status }); // queued / in_progress
    const remote = out.images && out.images[0] && out.images[0].url;
    if (!remote) return res.json({ ok: false, status: 'failed', error: 'No image was returned.' });
    const img = await fetch(remote);
    const buffer = Buffer.from(await img.arrayBuffer());
    if (!img.ok || !buffer.length || buffer.length > 12_000_000) return res.json({ ok: false, status: 'failed', error: 'Could not download the finished image.' });
    const mime = (img.headers.get('content-type') || 'image/jpeg').split(';')[0];
    const assetId = 'asset-' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);
    await repo.addAsset({ id: assetId, memberId: null, kind: 'photo', mime, buffer });
    const url = '/api/assets/' + assetId;
    _hfIngested.set(id, url);
    if (_hfIngested.size > 200) _hfIngested.delete(_hfIngested.keys().next().value);
    res.json({ ok: true, status: 'completed', url });
  } catch (e) { console.error('higgsfield poll', e); res.status(502).json({ error: 'Could not check on the image.' }); }
});

// Public posts feed (approved, not expired).
router.get('/posts', async (req, res) => {
  const type = ['discount', 'member_post', 'news', 'announcement', 'gallery', 'job', 'listing', 'newsletter', 'video'].includes(req.query.type) ? req.query.type : undefined;
  try {
    const now = Date.now();
    const posts = (await repo.listPosts({ type, status: 'approved' }))
      .filter((p) => !p.expiresAt || new Date(p.expiresAt).getTime() > now);
    res.json({ posts });
  } catch (e) { res.status(500).json({ error: 'failed' }); }
});

// ── Link preview (Open Graph unfurl) ────────────────────────
// Fetches a URL and extracts og:image / title / description so the news feed
// can show rich preview cards for posts that link out. SSRF-guarded (http(s)
// only, private ranges blocked), size- and time-capped, cached in memory.
const _ogCache = new Map(); // url -> { data, exp }
const OG_TTL = 6 * 60 * 60 * 1000;
function isBlockedHost(host) {
  const h = (host || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80')) return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 10 || a === 127 || a === 0 || a >= 224) return true;
    if (a === 169 && b === 254) return true;          // link-local / cloud metadata
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  }
  return false;
}
function metaTag(html, names) {
  for (const name of names) {
    const re = new RegExp('<meta[^>]+(?:property|name)=["\']' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '["\'][^>]*>', 'i');
    const tag = re.exec(html);
    if (tag) {
      const c = /content=["\']([^"\']*)["\']/i.exec(tag[0]);
      if (c && c[1]) return c[1].trim();
    }
  }
  return '';
}
const decodeEntities = (s) => String(s || '')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#x27;/gi, "'").replace(/&nbsp;/g, ' ');

router.get('/link-preview', async (req, res) => {
  let target;
  try { target = new URL(String(req.query.url || '')); } catch { return res.status(400).json({ error: 'bad url' }); }
  if (!/^https?:$/.test(target.protocol) || isBlockedHost(target.hostname)) {
    return res.status(400).json({ error: 'url not allowed' });
  }
  const key = target.href;
  const hit = _ogCache.get(key);
  if (hit && hit.exp > Date.now()) return res.json(hit.data);
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    const r = await fetch(key, {
      redirect: 'follow', signal: ctrl.signal,
      headers: { 'User-Agent': 'WVWCCC-LinkPreview/1.0 (+https://woodlandhillscc.net)', Accept: 'text/html,*/*' },
    }).finally(() => clearTimeout(timer));
    const ct = r.headers.get('content-type') || '';
    if (!r.ok || !/text\/html|application\/xhtml/i.test(ct)) {
      const data = { url: key, ok: false };
      _ogCache.set(key, { data, exp: Date.now() + OG_TTL });
      return res.json(data);
    }
    // read at most ~256KB of the <head>
    const reader = r.body.getReader();
    let html = '', received = 0;
    const dec = new TextDecoder();
    while (received < 262144) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.length;
      html += dec.decode(value, { stream: true });
      if (/<\/head>/i.test(html)) break;
    }
    try { await reader.cancel(); } catch {}
    const titleTag = /<title[^>]*>([^<]*)<\/title>/i.exec(html);
    let image = metaTag(html, ['og:image:secure_url', 'og:image', 'twitter:image', 'twitter:image:src']);
    if (image) { try { image = new URL(image, key).href; } catch {} }
    const data = {
      url: key, ok: true,
      siteName: decodeEntities(metaTag(html, ['og:site_name'])) || target.hostname.replace(/^www\./, ''),
      title: decodeEntities(metaTag(html, ['og:title', 'twitter:title']) || (titleTag ? titleTag[1] : '')).slice(0, 200),
      description: decodeEntities(metaTag(html, ['og:description', 'twitter:description', 'description'])).slice(0, 300),
      image: image || '',
    };
    _ogCache.set(key, { data, exp: Date.now() + OG_TTL });
    res.json(data);
  } catch (e) {
    const data = { url: key, ok: false };
    _ogCache.set(key, { data, exp: Date.now() + 10 * 60 * 1000 }); // short cache on failure
    res.json(data);
  }
});

// Homepage hero slider (admin-managed). Order is set in Admin → Hero Slider and
// stored on each slide's meta.sortOrder; slides without one sort to the end.
const slideOrder = (s) => { const n = Number(s && s.meta && s.meta.sortOrder); return Number.isFinite(n) ? n : 1e9; };
router.get('/slides', async (_req, res) => {
  try {
    const slides = (await repo.listPosts({ type: 'slide', status: 'approved' })).filter((s) => s.imageUrl);
    slides.sort((a, b) => slideOrder(a) - slideOrder(b));
    res.json({ slides });
  } catch (e) { res.status(500).json({ error: 'failed' }); }
});

// ── Events ──────────────────────────────────────────────────
const MONTHS3 = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function readSeedEvents() {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'events.json'), 'utf8')).events || []; }
  catch { return []; }
}
async function loadEvents() {
  await ensureEventsSeeded(); // seed-if-empty + one-time flyer backfill (covers public routes too)
  const stored = await repo.listEventsStore();
  return stored.length ? stored : readSeedEvents().map((e) => buildEvent(e, e));
}
let _eventImgBackfillDone = false;
let _legacyMergeChecked = false;
let _groupMergeChecked = false;
let _galaFlyerChecked = false;
let _urbrandPhotosChecked = false;
let _confirmPublishedChecked = false;
let _galaSoldOutChecked = false;
let _mixerPricesChecked = false;
let _foodWineButtonChecked = false;
let _galaAlbumChecked = false;
let _galaPopupChecked = false;
let _circleRsvpChecked = false;
let _eventGroupHostChecked = false;
let _confirmDatedChecked = false;
/* Tag each event with the group whose meeting it is, so an RSVP reaches that
   group's leaders (see groupOfEvent). Matches ONLY when the title is exactly the
   group's name or eventMatch - ignoring case, punctuation and a trailing
   "(DBN)" - never a substring, or the Ambassador Committee's eventMatch "Mixer"
   would swallow the Chamber's own Networking Mixers and divert their RSVPs.

   Runs on a fresh seed as well as on an existing store: the seed file carries no
   groupSlug at all, so a brand-new deployment would otherwise start life with
   the very bug this fixes. */
async function applyEventGroupHosts() {
  if (_eventGroupHostChecked) return;
  _eventGroupHostChecked = true;
  try {
    const KEY = 'eventGroupHosts-20260904';
    if (await repo.getSetting(KEY)) return;
    const norm = (s) => String(s || '').toLowerCase()
      .replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
    const groups = await loadGroups();
    let set = 0, fixed = 0;
    for (const ev of await repo.listEventsStore()) {
      const t = norm(ev.title);
      if (!t) continue;
      const hits = groups.filter((g) => t === norm(g.name) || (g.eventMatch && t === norm(g.eventMatch)));
      if (hits.length !== 1) continue;            // ambiguous -> leave it to the office
      const g = hits[0];
      const cur = String(ev.groupSlug || '').trim();
      if (cur === g.slug) continue;
      if (cur) fixed++; else set++;
      // groupSlug ONLY. groupName is a fallback in hostLine(), so setting it
      // would print a "Hosted by ..." line on 66 public listings that do not
      // have one today - a visible change nobody asked for, on a fix about
      // where the email goes.
      await repo.upsertEvent(buildEvent({ groupSlug: g.slug }, ev));
    }
    await repo.setSetting(KEY, `set ${set}, corrected ${fixed} @ ${new Date().toISOString()}`);
    console.log(`[events] group host set on ${set} meetings, ${fixed} corrected - RSVPs now reach group leaders`);
  } catch (e) { _eventGroupHostChecked = false; console.error('event group-host backfill failed (will retry next boot)', e); }
}
async function ensureEventsSeeded() {
  if (!(await repo.hasEvents())) {
    for (const e of readSeedEvents()) await repo.upsertEvent(buildEvent(e, e));
    _eventImgBackfillDone = true;
    try { await repo.setSetting('legacyEventsMerge-20260711', 'seeded ' + new Date().toISOString()); } catch (e) {}
    // The seed carries no groupSlug, so a fresh store needs this too.
    await applyEventGroupHosts();
    return;
  }
  // One-time add-only merge of the Jul 2026 archive recovery (166 legacy
  // events) so production gets them without an admin click. The settings
  // marker means it runs exactly once — events the office deletes afterwards
  // are never resurrected by a redeploy.
  if (!_legacyMergeChecked) {
    _legacyMergeChecked = true;
    try {
      const KEY = 'legacyEventsMerge-20260711';
      if (!(await repo.getSetting(KEY))) {
        const existing = new Set((await repo.listEventsStore()).map((e) => e.id));
        let added = 0;
        for (const e of readSeedEvents()) {
          if (existing.has(e.id)) continue;
          await repo.upsertEvent(buildEvent(e, e));
          added++;
        }
        await repo.setSetting(KEY, `merged ${added} @ ${new Date().toISOString()}`);
        console.log(`[events] one-time legacy merge: added ${added} restored events`);
      }
    } catch (e) { _legacyMergeChecked = false; console.error('legacy event merge failed (will retry next boot)', e); }
  }
  // One-time (Jul 14 2026, per Diana/Susan): list YPN / DBN / Martin's Circle
  // monthly meetings (generated from each group's real meeting schedule — the
  // old site only ever listed Health & Wellness this way), and correct the
  // 20th Annual Food & Wine date to Oct 21 (the legacy backup carried Sep 16).
  if (!_groupMergeChecked) {
    _groupMergeChecked = true;
    try {
      const KEY = 'groupEventsAndFoodWine-20260714';
      if (!(await repo.getSetting(KEY))) {
        const existing = new Set((await repo.listEventsStore()).map((e) => e.id));
        let added = 0;
        for (const e of readSeedEvents()) {
          if (!String(e.id).startsWith('grp-') || existing.has(e.id)) continue;
          await repo.upsertEvent(buildEvent(e, e));
          added++;
        }
        const fw = (await repo.listEventsStore()).find((e) => e.id === 'le-11262');
        // Only touch the date if the office hasn't already fixed it themselves.
        if (fw && fw.date === '2026-09-16') await repo.upsertEvent(buildEvent({ date: '2026-10-21', confirmed: true }, fw));
        await repo.setSetting(KEY, `applied +${added} @ ${new Date().toISOString()}`);
        console.log(`[events] one-time group meetings merge: added ${added}; Food & Wine date checked`);
      }
    } catch (e) { _groupMergeChecked = false; console.error('group events merge failed (will retry next boot)', e); }
  }
  // One-time (Jul 16 2026, per Diana): point the Gala (le-11209) at the current
  // Black, White & Bold flyer, replacing the old imported image — so the event
  // page matches the homepage popup. Only runs if the office hasn't already set
  // its own flyer.
  if (!_galaFlyerChecked) {
    _galaFlyerChecked = true;
    try {
      const KEY = 'galaFlyer-20260716';
      if (!(await repo.getSetting(KEY))) {
        const g = (await repo.listEventsStore()).find((e) => e.id === 'le-11209');
        const NEW = 'assets/events/gala-2026-black-white-bold.jpg';
        if (g && !g.flyer) {
          const imgs = (g.images || []).filter((u) => !/11209\.jpg/.test(String(u)));
          await repo.upsertEvent(buildEvent({ flyer: NEW, images: imgs }, g));
        }
        await repo.setSetting(KEY, `applied @ ${new Date().toISOString()}`);
        console.log('[events] one-time: gala flyer updated to current Black, White & Bold');
      }
    } catch (e) { _galaFlyerChecked = false; console.error('gala flyer update failed (will retry next boot)', e); }
  }
  // One-time (Jul 16 2026): remove the 3 cropped gallery photos UrBrand Studio
  // (m15911) asked to have taken down. Members can now remove their own gallery
  // photos, so this is just clearing the specific ones already flagged.
  if (!_urbrandPhotosChecked) {
    _urbrandPhotosChecked = true;
    try {
      const KEY = 'urbrandPhotos-20260716';
      if (!(await repo.getSetting(KEY))) {
        await repo.setMemberEdit('m15911', { photos: [] });
        await repo.setSetting(KEY, `cleared @ ${new Date().toISOString()}`);
        console.log('[members] one-time: cleared UrBrand Studio (m15911) gallery photos per request');
      }
    } catch (e) { _urbrandPhotosChecked = false; console.error('urbrand photos clear failed (will retry next boot)', e); }
  }
  // One-time (Jul 17 2026): repair events the office published that never showed
  // on the calendar. The old ✓ Publish only set status='approved' and left
  // `confirmed` false, but the public calendar hides unconfirmed events — so an
  // approved, dated event stayed invisible (Felicia: TCCC 7/26, Fogo 8/13, +1).
  // Any approved event that has a date should be confirmed; flip those on.
  if (!_confirmPublishedChecked) {
    _confirmPublishedChecked = true;
    try {
      const KEY = 'confirmPublishedEvents-20260717';
      if (!(await repo.getSetting(KEY))) {
        let fixed = 0;
        for (const ev of await repo.listEventsStore()) {
          if ((ev.status || 'approved') === 'approved' && ev.date && !ev.confirmed) {
            await repo.upsertEvent(buildEvent({ confirmed: true }, ev)); fixed++;
          }
        }
        await repo.setSetting(KEY, `confirmed ${fixed} @ ${new Date().toISOString()}`);
        console.log(`[events] one-time: confirmed ${fixed} approved+dated event(s) stuck hidden by the publish bug`);
      }
    } catch (e) { _confirmPublishedChecked = false; console.error('publish-confirm backfill failed (will retry next boot)', e); }
  }
  // One-time (Jul 24 2026, per Felicia): ticket sales for the July 25 Gala are
  // CLOSED — flag the event Sold Out (it stays listed; buttons become a Sold
  // Out notice and checkout refuses it). The marker means the office can
  // re-open sales from Admin → Events later without a redeploy flipping it back.
  if (!_galaSoldOutChecked) {
    _galaSoldOutChecked = true;
    try {
      const KEY = 'galaSoldOut-20260724';
      if (!(await repo.getSetting(KEY))) {
        const g = (await repo.listEventsStore()).find((e) => e.id === 'le-11209');
        if (g && !g.soldOut) await repo.upsertEvent(buildEvent({ soldOut: true }, g));
        await repo.setSetting(KEY, `applied @ ${new Date().toISOString()}`);
        console.log('[events] one-time: July 25 Gala (le-11209) marked Sold Out per Felicia');
      }
    } catch (e) { _galaSoldOutChecked = false; console.error('gala sold-out flag failed (will retry next boot)', e); }
  }
  /* One-time (Jul 30 2026, per Felicia): repair ticket rows whose NAME and
     AMOUNT disagree. The Aug 26 Belmont Village mixer went live with both rows
     at $100 — "Member Free With Pre-registration" would have charged $100, and
     "Guests $15 with Pre-registration" charged $100 instead of $15 (before that
     it had no amount at all, so the checkout said "Free / No payment needed",
     which is what she wrote in about). The rule is deliberately narrow: only
     touch a row whose own name states the price, and only set it to the number
     that name already promises. The marker means the office can overrule any of
     this from Admin → Events without a redeploy undoing their change. */
  if (!_mixerPricesChecked) {
    _mixerPricesChecked = true;
    try {
      const KEY = 'ticketNamePriceRepair-20260730';
      if (!(await repo.getSetting(KEY))) {
        const named = (n) => { const m = String(n || '').match(/\$\s*(\d[\d,]*(?:\.\d{1,2})?)/); return m ? Number(m[1].replace(/,/g, '')) : null; };
        const saysFree = (n) => /\bfree\b/i.test(String(n || ''));
        let fixed = 0;
        for (const ev of await repo.listEventsStore()) {
          if (!Array.isArray(ev.ticketTypes) || !ev.ticketTypes.length) continue;
          let touched = false;
          const rows = ev.ticketTypes.map((t) => {
            const price = Number(t.price) || 0;
            const want = named(t.name);
            // "…$15…" priced at anything else → charge the $15 it advertises.
            if (want != null && Math.abs(want - price) >= 0.005) { touched = true; return { ...t, price: want }; }
            // "Member Free…" priced above zero → it says free, so make it free.
            if (want == null && saysFree(t.name) && price > 0) { touched = true; return { ...t, price: 0 }; }
            return t;
          });
          if (touched) {
            await repo.upsertEvent(buildEvent({ ticketTypes: rows }, ev));
            fixed++;
            console.log(`[events] one-time price repair on ${ev.id} (${ev.title}): `
              + rows.map((r) => `${r.name} → $${Number(r.price) || 0}`).join(' · '));
          }
        }
        await repo.setSetting(KEY, `repaired ${fixed} event(s) @ ${new Date().toISOString()}`);
      }
    } catch (e) { _mixerPricesChecked = false; console.error('ticket price repair failed (will retry next boot)', e); }
  }
  /* One-time (Aug 3 2026, per Felicia + Diana's call): the Oct 21 Food & Wine
     (le-11262) had four priced ticket rows and the custom button label
     "Sponsor/Exhibit/Purchase" saved, but ticketed was still false — the office
     set the prices and the wording without switching the Action button off
     "RSVP", so the public page kept a plain RSVP button and the prices were
     unreachable. Flip it to ticket sales. Narrow on purpose: only this event,
     and only while it still has priced rows but no ticket button. The marker
     means the office can change the button from Admin → Events later without a
     redeploy flipping it back. */
  if (!_foodWineButtonChecked) {
    _foodWineButtonChecked = true;
    try {
      const KEY = 'foodWineTicketButton-20260804';
      if (!(await repo.getSetting(KEY))) {
        const fw = (await repo.listEventsStore()).find((e) => e.id === 'le-11262');
        const priced = fw && Array.isArray(fw.ticketTypes) && fw.ticketTypes.some((t) => (Number(t.price) || 0) > 0);
        if (fw && priced && !fw.ticketed && !fw.soldOut && !fw.hideCta) {
          await repo.upsertEvent(buildEvent({ ticketed: true, alsoRsvp: false }, fw));
          console.log('[events] one-time: Food & Wine (le-11262) switched to ticket sales — its saved prices and "Sponsor/Exhibit/Purchase" button now show');
        }
        await repo.setSetting(KEY, `applied @ ${new Date().toISOString()}`);
      }
    } catch (e) { _foodWineButtonChecked = false; console.error('food & wine ticket-button flip failed (will retry next boot)', e); }
  }
  /* One-time (Aug 18 2026, per Felicia, Aug 11): strip the RSVP button off the
     recurring connection-circle and group meetings. Lee Levy and the other
     leaders posted a year of dates on the OLD site, where those listings had no
     RSVP link; the import gave every one of them the default RSVP button, so
     28 upcoming meetings were inviting RSVPs nobody collects. Her words: "The
     connection circles do not take RSVPs because they are category specific."

     The Aug 12 default-button change fixed only NEW events and deliberately
     left the existing 234 alone, which is why these survived it.

     Narrow on purpose, because the office DOES take RSVPs for real Chamber
     events: matched by the circle's own recurring name, and only while the
     event still shows a plain RSVP button (no tickets, no prices, not already
     switched off). Chamber events are named with a date prefix — "October 17th
     ~ LIGHT THE NIGHT Walk" — so none of them match. The marker means the
     office can switch a button back on from Admin → Events without a redeploy
     undoing it. */
  if (!_circleRsvpChecked) {
    _circleRsvpChecked = true;
    try {
      const KEY = 'circleRsvpButtonsOff-20260818';
      if (!(await repo.getSetting(KEY))) {
        // Leading-anchored so "Lee's Luncheon Connection Circle 9/9/2026" matches
        // while a one-off event that merely mentions a circle does not.
        const CIRCLES = [
          "martin's connection circle",
          "lee's luncheon connection circle",
          'young professionals network',
          'home improvement professionals network',
          'health & wellness resource network',
          'dynamic business networking',
          'valley senior resource and network',
          'board of directors monthly meeting',
        ];
        let off = 0;
        for (const ev of await repo.listEventsStore()) {
          const t = String(ev.title || '').trim().toLowerCase();
          if (!CIRCLES.some((c) => t.startsWith(c))) continue;
          // Only a plain, unpriced RSVP button — never touch ticketing.
          if (ev.hideCta || ev.ticketed || ev.soldOut) continue;
          if (Array.isArray(ev.ticketTypes) && ev.ticketTypes.length) continue;
          await repo.upsertEvent(buildEvent({ hideCta: true }, ev));
          off++;
        }
        await repo.setSetting(KEY, `applied @ ${new Date().toISOString()}`);
        console.log(`[events] one-time: RSVP button removed from ${off} connection-circle/group meetings per Felicia (Aug 11)`);
      }
    } catch (e) { _circleRsvpChecked = false; console.error('circle RSVP-button cleanup failed (will retry next boot)', e); }
  }
  /* One-time (Sep 4 2026, per Felicia: "The Group RSVPs should be going to the
     group leaders, not me"). A group's own meeting only routes its RSVPs to
     that group's leaders when the event carries the group's slug, and almost
     none did - 64 meetings titled exactly after their group were untagged, so
     every RSVP to them reached the office and nobody else. Three DBN RSVPs were
     lost that way before this was spotted.

     Matches on the event title being EXACTLY the group's name or eventMatch,
     ignoring case, punctuation and a trailing "(DBN)"-style abbreviation. Not a
     substring test: "September 23rd ... Networking Mixer" must NOT be swept
     into the Ambassador Committee (whose eventMatch is the single word
     "Mixer"), because that would divert the Chamber's own mixer RSVPs away
     from Felicia - the opposite of what she asked for. Verified against live
     data: 64 tagged, 1 contradiction corrected, 0 ambiguous, and every mixer,
     board meeting and ribbon cutting untouched.

     A groupSlug the office set themselves is left alone unless the title names
     a DIFFERENT group outright (one such: a "Martin's Connection Circle"
     meeting tagged onto the Community Clean Up Crew), since routing that one's
     RSVPs to the wrong leaders is the very failure this is fixing. */
  await applyEventGroupHosts();
  await applyNov4BlurbLines();
  await applyBreakfastMixerJobs();
  /* One-time (Aug 19 2026, per Felicia): rescue any dated event left stuck at
     confirmed:false by the ?? bug fixed in buildEvent above. Those events look
     perfectly normal in Admin - approved, dated, showing on the list - but the
     public calendar filters on `confirmed && date`, so they were invisible to
     members with nothing on screen to explain why. Her Nov 18 mixer was one.
     Only touches events that already have a real date and are approved; a
     ribbon cutting still waiting on a date stays unconfirmed, which is what
     that flag is actually for. */
  if (!_confirmDatedChecked) {
    _confirmDatedChecked = true;
    try {
      const KEY = 'confirmDatedEvents-20260819';
      if (!(await repo.getSetting(KEY))) {
        let fixed = 0;
        for (const ev of await repo.listEventsStore()) {
          if (ev.confirmed) continue;
          if (!/^\d{4}-\d{2}-\d{2}$/.test(String(ev.date || ''))) continue;
          if ((ev.status || 'approved') !== 'approved') continue;
          await repo.upsertEvent(buildEvent({ confirmed: true }, ev));
          fixed++;
        }
        await repo.setSetting(KEY, `applied @ ${new Date().toISOString()}`);
        if (fixed) console.log(`[events] one-time: ${fixed} dated event(s) un-stuck from confirmed:false and now show on the calendar`);
      }
    } catch (e) { _confirmDatedChecked = false; console.error('confirmed-flag repair failed (will retry next boot)', e); }
  }
  /* One-time (Jul 30 2026): stand up the album Diana asked for by name — "a
     photo gallery for the Black and White Gala" — attached to the Gala event
     and covered by its flyer, so the office only has to drop photos in. Empty
     albums are legitimate: the page invites members to add the first shots. */
  if (!_galaAlbumChecked) {
    _galaAlbumChecked = true;
    try {
      const KEY = 'galaAlbum-20260730';
      if (!(await repo.getSetting(KEY))) {
        const have = (await repo.listPosts({ type: 'album' })).some((p) => (p.meta || {}).eventId === 'le-11209');
        if (!have) {
          await repo.addPost({
            id: 'alb-gala-2026',
            type: 'album',
            status: 'approved',
            authorName: 'Chamber office',
            title: 'Black, White & Bold Gala 2026',
            body: 'Photos from our 2026 installation gala at the Woodland Hills Country Club.',
            imageUrl: '/assets/events/gala-2026-black-white-bold.jpg',
            meta: { eventId: 'le-11209', groupSlug: '', locked: false, photos: [] },
          });
          console.log('[albums] one-time: created the Black, White & Bold Gala 2026 album (Diana, Jul 30)');
        }
        await repo.setSetting(KEY, `applied @ ${new Date().toISOString()}`);
      }
    } catch (e) { _galaAlbumChecked = false; console.error('gala album seed failed (will retry next boot)', e); }
  }
  /* One-time (Jul 30 2026, per Felicia — "the gala pop up program link is still
     displayed on mobile device view"): the homepage popup was still pushing the
     July 25 Gala program five days after the Gala, because it was saved with an
     empty end date and nothing retires a popup on its own. Turn it off. It only
     LOOKED like a mobile problem: the popup shows once per browser session, so
     the office dismissed it on the desktop they work on and then met it again
     on a phone. The admin now refuses to enable a popup with no end date, so
     the next one retires itself. */
  if (!_galaPopupChecked) {
    _galaPopupChecked = true;
    try {
      const KEY = 'retireGalaPopup-20260730';
      if (!(await repo.getSetting(KEY))) {
        const raw = await repo.getSetting(POPUP_KEY);
        const cur = raw ? JSON.parse(raw) : null;
        // Only touch it if it is still the Gala one — never stomp a popup the
        // office has since put up for something else.
        if (cur && cur.enabled && /gala/i.test(`${cur.title || ''} ${cur.image || ''} ${cur.buttonLabel || ''}`)) {
          await repo.setSetting(POPUP_KEY, JSON.stringify({ ...cur, enabled: false }));
          console.log('[popup] one-time: retired the July 25 Gala homepage popup (Felicia, Jul 30)');
        }
        await repo.setSetting(KEY, `applied @ ${new Date().toISOString()}`);
      }
    } catch (e) { _galaPopupChecked = false; console.error('gala popup retire failed (will retry next boot)', e); }
  }
  // Store already populated (e.g. seeded before flyers existed). Once per boot,
  // backfill flyer images from the committed seed onto stored events that lack
  // one. Add-only by id — never wipes admin edits or deletes events.
  if (!_eventImgBackfillDone) {
    _eventImgBackfillDone = true;
    try {
      const seed = new Map(readSeedEvents().map((e) => [e.id, e]));
      for (const ev of await repo.listEventsStore()) {
        const s = seed.get(ev.id);
        if (s && Array.isArray(s.images) && s.images.length && !(ev.images && ev.images.length)) {
          await repo.upsertEvent(buildEvent({ ...ev, images: s.images }, ev));
        }
      }
    } catch (e) { console.error('event image backfill failed', e); }
  }
}
// ── Rich event descriptions: server-side HTML allowlist sanitizer ──
// The admin editor writes formatted HTML (font/size/color/align + hyperlinks +
// linked images). Only these tags survive, and only href/style attributes with
// safe values — everything else (scripts, handlers, iframes) is stripped.
const RICH_TAGS = new Set(['a', 'b', 'strong', 'i', 'em', 'u', 's', 'p', 'div', 'br', 'ul', 'ol', 'li', 'h3', 'h4', 'span', 'blockquote']);
function sanitizeRichStyle(s) {
  const out = [];
  /* A font with a space in its name arrives quoted, and the browser writes
     the quotes as &quot; — which split on ";" into "font-family:&quot" and
     lost the font (Times New Roman, Courier New, Hanken Grotesk; Nov 30
     2026, when the blurb got a font picker). Quotes become single quotes,
     which are safe inside the double-quoted style attribute we write. */
  const src = String(s || '').replace(/&quot;|&#0*34;|&#x0*22;|"/gi, "'").replace(/&#0*39;|&#x0*27;|&apos;/gi, "'");
  for (const decl of src.split(';')) {
    const m = decl.match(/^\s*(color|background-color|font-size|font-family|text-align|font-weight|font-style|text-decoration)\s*:\s*([^;<>"{}]{1,90}?)\s*$/i);
    if (m && !/url\s*\(|expression|javascript|@import/i.test(m[2])) out.push(m[1].toLowerCase() + ':' + m[2]);
  }
  return out.join(';');
}
function sanitizeRichHref(u) {
  u = String(u || '').trim();
  if (/^(https?:|mailto:|tel:|\/)/i.test(u)) return u.slice(0, 600);
  if (/^www\./i.test(u)) return ('https://' + u).slice(0, 600);
  return '';
}
/* Event links were stored exactly as typed. clampUrl only trimmed and
   truncated, so "www.woodlandhillscc.net" was written into href= verbatim,
   the browser read it as a RELATIVE path, and the link resolved to
   /events/www.woodlandhillscc.net — a 404. Three live links were broken this
   way, including one on the Small Business Resource Event.

   It also let any scheme through. Event links reach this from the PUBLIC
   community submit form, which needs no login, so "javascript:…" was storable
   and would have rendered as a live href on an approved event page. The
   allowlist below is the part that matters. */
function sanitizeLinkUrl(u) {
  const raw = String(u || '').trim();
  if (!raw) return '';
  if (/^(https?:|mailto:|tel:)/i.test(raw)) return raw.slice(0, 600);
  if (/^[/#]/.test(raw)) return raw.slice(0, 600);              // our own pages
  if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(raw)) return ('mailto:' + raw).slice(0, 600);
  // A bare host — "www.example.org", "example.org/page". Anything else (a
  // scheme we do not allow, or free text) is dropped rather than published.
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$|\?|#)/i.test(raw)) return ('https://' + raw).slice(0, 600);
  return '';
}

function richAttr(attrs, name) {
  const m = String(attrs || '').match(new RegExp(name + `\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'));
  return m ? (m[1] ?? m[2] ?? '') : '';
}
function sanitizeRichHtml(html) {
  let s = String(html || '').slice(0, 20000);
  if (!s.trim()) return '';
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/<(script|style|iframe|object|embed|form|link|meta|svg|math)\b[\s\S]*?<\/\1\s*>/gi, '');
  s = s.replace(/<\/?([a-zA-Z0-9]+)((?:[^>"']|"[^"]*"|'[^']*')*)\/?>/g, (m0, tag, attrs) => {
    tag = tag.toLowerCase();
    if (tag === 'img') { // linked sponsor/inline images keep src (+ optional link handled via <a>)
      const src = sanitizeRichHref(richAttr(attrs, 'src'));
      // Keep the author's size (percent OR exact pixels) and position (wrap
      // left/right, centered) from the editor's image toolbar — per the
      // office, Jul 14 2026. Everything else is stripped.
      const st = richAttr(attrs, 'style') || '';
      const out = [];
      // Anchored to a declaration boundary so "max-width:100%" never matches.
      const wpct = /(?:^|;)\s*width:\s*(\d{1,3})%/i.exec(st);
      const wpx = /(?:^|;)\s*width:\s*(\d{2,4})(?:\.\d+)?px/i.exec(st);
      if (wpct) out.push(`width:${Math.min(100, Math.max(5, Number(wpct[1])))}%`);
      else if (wpx) out.push(`width:${Math.min(2000, Math.max(20, Number(wpx[1])))}px`);
      const fl = /float:\s*(left|right)/i.exec(st);
      if (fl) out.push(`float:${fl[1].toLowerCase()}`, fl[1].toLowerCase() === 'left' ? 'margin:4px 14px 8px 0' : 'margin:4px 0 8px 14px');
      else if (/display:\s*block/i.test(st) && /margin[^;]*auto/i.test(st)) out.push('display:block', 'margin:8px auto');
      out.push('max-width:100%');
      return src ? `<img src="${src}" alt="${richAttr(attrs, 'alt').replace(/[<>"]/g, '')}" style="${out.join(';')}">` : '';
    }
    if (!RICH_TAGS.has(tag)) return '';
    if (m0.startsWith('</')) return `</${tag}>`;
    let keep = '';
    if (tag === 'a') {
      const href = sanitizeRichHref(richAttr(attrs, 'href'));
      if (href) keep += ` href="${href}" target="_blank" rel="noopener"`;
    }
    const st = sanitizeRichStyle(richAttr(attrs, 'style'));
    if (st) keep += ` style="${st}"`;
    return tag === 'br' ? '<br>' : `<${tag}${keep}>`;
  });
  return s;
}

/* Felicia, Sep 28 2026: "Can we have tools to change the font size, bold,
   italicize, link the text in the home page blurb box? (As the old site was)"

   The blurb is one line inside a small card in a four-across row, so it takes a
   narrower slice of the editor than an event description does: the marks she
   named, and nothing that owns a block or a picture of its own. sanitizeRichHtml
   is still the security boundary — everything below runs after it and only
   takes things away.

   A size is clamped rather than refused. The card cannot grow, so a 2.5rem
   blurb would push the four events out of line for every visitor; the office
   would have no way to see that from the admin panel, and it is not the kind of
   mistake that should need a phone call to undo. */
const BLURB_TAGS = new Set(['a', 'b', 'strong', 'i', 'em', 'u', 's', 'span', 'br']);
const BLURB_BLOCKS = /<\/(?:p|div|li|ul|ol|h3|h4|blockquote)\s*>/gi;
const BLURB_MIN_REM = 0.7;
const BLURB_MAX_REM = 1.4;
export const BLURB_MAX_CHARS = 400;

/* The plain text behind a blurb — what the old textarea held, and still what
   anything that is not the home page reads. */
export function blurbText(html) {
  return String(html || '')
    .replace(BLURB_BLOCKS, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/* Cut to a character budget without cutting through a tag or leaving one open.
   Counts what a reader sees: an entity is one character, markup is none. */
function clampBlurbHtml(s, max) {
  let budget = max;
  const open = [];
  let out = '';
  for (const part of String(s).match(/<[^>]*>|[^<]+/g) || []) {
    if (part[0] === '<') {
      const m = /^<(\/?)([a-z0-9]+)/i.exec(part);
      if (!m) continue;
      const tag = m[2].toLowerCase();
      if (m[1]) {
        const i = open.lastIndexOf(tag);
        if (i === -1) continue;                       // a close with no open
        open.splice(i, 1);
      } else if (tag !== 'br') open.push(tag);
      out += part;
      continue;
    }
    const seen = part.match(/&[a-z]+;|&#\d+;|[\s\S]/gi) || [];
    if (seen.length <= budget) { out += part; budget -= seen.length; continue; }
    out += seen.slice(0, budget).join('');
    break;
  }
  while (open.length) out += '</' + open.pop() + '>';
  return out;
}

export function sanitizeBlurbHtml(html) {
  let s = sanitizeRichHtml(html);
  if (!s.trim()) return '';
  // A paragraph break is a line break here (Felicia, Oct 28 2026: an address
  // pasted as paragraphs should keep its lines, not run together).
  s = s.replace(BLURB_BLOCKS, '<br>');
  s = s.replace(/<\/?([a-z0-9]+)[^>]*>/gi, (m0, tag) =>
    (BLURB_TAGS.has(tag.toLowerCase()) ? m0 : ''));
  // A link whose address the sanitizer refused comes back as a bare <a>. Unwrap
  // it: the words stay, and nothing on the page pretends to be a link.
  s = s.replace(/<a(?![^>]*\shref=)[^>]*>([\s\S]*?)<\/a>/gi, '$1');
  s = s.replace(/font-size:\s*([\d.]+)\s*(rem|em|px|pt)/gi, (m0, n, unit) => {
    const u = unit.toLowerCase();
    const v = Number(n);
    const rem = u === 'px' ? v / 16 : u === 'pt' ? v / 12 : v;
    if (!Number.isFinite(rem) || rem <= 0) return 'font-size:1rem';
    return 'font-size:' + Math.min(BLURB_MAX_REM, Math.max(BLURB_MIN_REM,
      Math.round(rem * 100) / 100)) + 'rem';
  });
  s = s.replace(/\s{2,}/g, ' ');
  // One break at a time — she asked for lines with no gap between them — and
  // none at the start or the end, where they would only pad the card.
  s = s.replace(/<br\s*\/?>/gi, '<br>').replace(/(?:\s*<br>\s*)+/g, '<br>')
    .replace(/^(?:\s|<br>)+/, '').replace(/(?:\s|<br>)+$/, '');
  return clampBlurbHtml(s, BLURB_MAX_CHARS).trim();
}

export function buildEvent(b, existing = {}) {
  const blurbHtml = b.homeBlurbHtml !== undefined
    ? sanitizeBlurbHtml(b.homeBlurbHtml) : (existing.homeBlurbHtml ?? '');
  const date = b.date ?? existing.date ?? '';
  const d = date ? new Date(date + 'T12:00:00') : null;
  // Images may be plain URLs or {src, href, label} (hyperlinked image, e.g. a
  // sponsor logo that clicks through to the sponsor's site). Up to 6.
  const images = Array.isArray(b.images)
    ? b.images.slice(0, 6).map((it) => {
        if (typeof it === 'string') return clampUrl(it);
        const src = clampUrl(it && (it.src || it.url));
        if (!src) return '';
        const href = it && it.href ? sanitizeRichHref(it.href) : '';
        return href ? { src, href, label: String(it.label || '').slice(0, 80) } : src;
      }).filter(Boolean)
    : (existing.images || []);
  const links = Array.isArray(b.links)
    ? b.links.slice(0, 8).map((l) => ({
        label: String(l.label || '').slice(0, 40),
        url: sanitizeLinkUrl(l.url),
        type: String(l.type || 'info').slice(0, 20),
      })).filter((l) => l.url)
    : (existing.links || []);
  return {
    id: existing.id || b.id || ('ev-' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36)),
    title: String(b.title ?? existing.title ?? '').slice(0, 200),
    category: String(b.category ?? existing.category ?? 'Event').slice(0, 40),
    /* A dated event is date-confirmed. `status` is the public gate, not this
       (Felicia, Aug 19 2026: her Nov 18 mixer saved fine, showed in Admin, and
       never appeared on the calendar). The old expression was
       `existing.confirmed ?? !!date`, and ?? only falls through on null or
       undefined - never on false. So an event first saved without a date stuck
       at confirmed:false, and adding the date afterwards could not clear it:
       the public list filters on `e.confirmed && e.date`, so it stayed
       invisible forever. Now the date decides, unless a caller says otherwise
       explicitly (the ribbon-cutting queue does, for a date not yet set). */
    confirmed: b.confirmed !== undefined ? !!b.confirmed : (date ? true : (existing.confirmed ?? false)),
    date,
    month: d ? MONTHS3[d.getMonth()] : (b.month ?? existing.month ?? ''),
    day: d ? String(d.getDate()).padStart(2, '0') : (existing.day ?? ''),
    time: String(b.time ?? existing.time ?? '').slice(0, 40),
    endDate: b.endDate ?? existing.endDate ?? '',
    endTime: String(b.endTime ?? existing.endTime ?? '').slice(0, 40),
    venue: String(b.venue ?? existing.venue ?? '').slice(0, 160),
    address: String(b.address ?? existing.address ?? '').slice(0, 200),
    neighborhood: String(b.neighborhood ?? existing.neighborhood ?? '').slice(0, 80),
    summary: String(b.summary ?? existing.summary ?? '').slice(0, 600),
    description: String(b.description ?? existing.description ?? '').slice(0, 8000),
    // Rich (formatted) description from the admin editor — sanitized HTML.
    // When present the public site renders this instead of plain `description`.
    descriptionHtml: b.descriptionHtml !== undefined ? sanitizeRichHtml(b.descriptionHtml) : (existing.descriptionHtml ?? ''),
    /* Which entity's bank account this event's ticket money settles into
       (Felicia, Sep 9 2026: "as an Admin we need to determine whether an event
       is a Chamber event or Foundation event so that the funds are deposited
       in the correct account"). Chamber unless the office says otherwise —
       the Foundation runs a handful of events a year, the Chamber runs the
       rest, so the safe default is the common case. */
    fund: b.fund !== undefined ? normalizeFund(b.fund) : (existing.fund ?? 'chamber'),
    ticketed: b.ticketed !== undefined ? !!b.ticketed : (existing.ticketed ?? false),
    // Show BOTH buttons (RSVP + Buy tickets) — e.g. members RSVP free while
    // guests buy a ticket. Only meaningful when ticketed is true.
    alsoRsvp: b.alsoRsvp !== undefined ? !!b.alsoRsvp : (existing.alsoRsvp ?? false),
    // Sold out (per Felicia, Jul 24 2026): the event stays listed but every
    // RSVP/Buy button becomes a "Sold Out" notice and ticket checkout is closed.
    soldOut: b.soldOut !== undefined ? !!b.soldOut : (existing.soldOut ?? false),
    // No button at all (Felicia, Jul 30 2026): plenty of events take neither an
    // RSVP nor a payment — a ribbon cutting, a members-only briefing, or a
    // ticketed event whose prices are not settled yet. Wins over every other
    // CTA setting so the office can switch buttons off without clearing the
    // ticket prices they have already entered.
    hideCta: b.hideCta !== undefined ? !!b.hideCta : (existing.hideCta ?? false),
    ticketCap: b.ticketCap ?? existing.ticketCap ?? null,
    rsvpCutoff: b.rsvpCutoff ?? existing.rsvpCutoff ?? null,
    featured: b.featured !== undefined ? !!b.featured : (existing.featured ?? false),
    // Home-page placement order (lower = higher on the home page; among featured events).
    homeOrder: b.homeOrder !== undefined ? (b.homeOrder === null || b.homeOrder === '' ? null : Number(b.homeOrder)) : (existing.homeOrder ?? null),
    // Distinct images: a portrait flyer (detail) + a square thumbnail (cards). Fall back to images[].
    flyer: b.flyer !== undefined ? clampUrl(b.flyer) : (existing.flyer ?? ''),
    // Additional flyers (an event can attach several — all render in the detail view).
    flyers: Array.isArray(b.flyers) ? b.flyers.slice(0, 5).map(clampUrl).filter(Boolean) : (existing.flyers || []),
    thumbnail: b.thumbnail !== undefined ? clampUrl(b.thumbnail) : (existing.thumbnail ?? ''),
    // What fills the image slot on the event page (Felicia, Jul 29 2026). With
    // no flyer the chamber logo used to blow up to full width and shove the
    // details off the screen; the office now chooses:
    //   auto  — flyer if there is one, otherwise a compact logo banner (default)
    //   flyer — the flyer only; nothing at all when there isn't one
    //   logo  — the compact logo banner only, even if a flyer exists
    //   both  — the logo banner AND the flyer
    //   none  — no image block
    imageMode: ['auto', 'flyer', 'logo', 'both', 'none'].includes(b.imageMode)
      ? b.imageMode : (existing.imageMode ?? 'auto'),
    // Volunteer roles the office needs covered at this event (Felicia, Jul 29
    // 2026 — the ambassador tracker). Each role carries the points an
    // ambassador earns and how many people are needed.
    volunteerRoles: Array.isArray(b.volunteerRoles)
      ? b.volunteerRoles.slice(0, 12).map((r) => ({
          role: String((r && r.role) || '').slice(0, 80),
          points: Math.max(0, Math.min(100, Number(r && r.points) || 0)),
          needed: Math.max(1, Math.min(50, Number(r && r.needed) || 1)),
        })).filter((r) => r.role)
      : (existing.volunteerRoles || []),
    // "No Ambassador jobs at this event" (Admin → Events). Without it a Chamber
    // breakfast or mixer gets the five jobs back on every save (withChamberJobs).
    volunteerRolesOff: b.volunteerRolesOff !== undefined ? !!b.volunteerRolesOff : !!existing.volunteerRolesOff,
    // Custom wording for the action button (Felicia, Jul 29 2026): "Buy Tickets"
    // is wrong when someone is buying an ad, a name badge or a sponsorship.
    // Blank = the standard label for whichever button kind is selected.
    ctaLabel: b.ctaLabel !== undefined ? String(b.ctaLabel || '').slice(0, 40) : (existing.ctaLabel ?? ''),
    // Where this event's RSVPs are emailed (Felicia, Aug 12 2026 — the old
    // site opened a box for this when a poster chose RSVP; usually the poster,
    // sometimes their assistant). Blank = the Chamber office only. Anything
    // that is not a plain email address is dropped rather than stored.
    rsvpEmail: b.rsvpEmail !== undefined
      ? (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(b.rsvpEmail || '').trim())
          ? String(b.rsvpEmail).trim().toLowerCase().slice(0, 160) : '')
      : (existing.rsvpEmail ?? ''),
    // Sponsor logos — each optionally hyperlinked to the sponsor's site.
    sponsorLogos: Array.isArray(b.sponsorLogos)
      ? b.sponsorLogos.slice(0, 8).map((s) => {
          const src = clampUrl(s && (s.src || s.url || (typeof s === 'string' ? s : '')));
          if (!src) return null;
          return { src, href: s && s.href ? sanitizeRichHref(s.href) : '', label: String((s && s.label) || '').slice(0, 80) };
        }).filter(Boolean)
      : (existing.sponsorLogos || []),
    /* Two fields, one source. The office writes the formatted one; the plain
       one is derived from it so nothing that reads homeBlurb — a card outside
       the home page, a search index — can go stale against what is published.
       An event saved before the toolbar existed has only the plain one, and
       keeps it. */
    homeBlurbHtml: blurbHtml,
    homeBlurb: b.homeBlurbHtml !== undefined
      ? blurbText(blurbHtml).slice(0, BLURB_MAX_CHARS)
      : String(b.homeBlurb ?? existing.homeBlurb ?? '').slice(0, BLURB_MAX_CHARS),
    showOnCalendar: b.showOnCalendar !== undefined ? !!b.showOnCalendar : (existing.showOnCalendar ?? true),
    // Up to 6 attached PDFs (forms: donation, sponsorship levels, menus, …).
    documents: Array.isArray(b.documents)
      ? b.documents.slice(0, 6).map((dme) => ({ label: String(dme.label || 'Document').slice(0, 80), url: clampUrl(dme.url) })).filter((dme) => dme.url)
      : (existing.documents || []),
    // Ticket types for AGMS checkout: name / price / quantity / available.
    ticketTypes: Array.isArray(b.ticketTypes)
      ? b.ticketTypes.slice(0, 30).map((t) => ({
          name: String(t.name || '').slice(0, 80),
          group: t.group ? String(t.group).slice(0, 40) : undefined,
          // parseAmount takes "1,500" and "$1,500.00" as the office types them
          // (Diana, Dec 28 2026). The admin routes refuse a price that is not a
          // number before it gets here (badTicketPrice), so the || 0 is only
          // ever reached by code that already passes numbers.
          price: Math.max(0, parseAmount(t.price) || 0),
          // Optional early-bird price used while now < earlyUntil (ISO date).
          earlyPrice: (t.earlyPrice === null || t.earlyPrice === undefined || t.earlyPrice === '') ? undefined : Math.max(0, parseAmount(t.earlyPrice) || 0),
          earlyUntil: t.earlyUntil ? String(t.earlyUntil).slice(0, 40) : undefined,
          // Optional secret link key (per Diana, Jul 14 — board members sell
          // $150 gala tickets via a special link). The type only shows at
          // checkout when the URL carries ?key=<linkKey>.
          linkKey: t.linkKey ? String(t.linkKey).slice(0, 40).toLowerCase() : undefined,
          qty: (t.qty === null || t.qty === undefined || t.qty === '') ? null : Math.max(0, parseInt(t.qty, 10) || 0),
          available: t.available !== false,
          // Per-price sold-out: still listed in the checkout dropdown, but
          // greyed out as "SOLD OUT" and not selectable (Felicia, Jul 24).
          soldOut: t.soldOut === true ? true : undefined,
        })).filter((t) => t.name)
      : (existing.ticketTypes || []),
    status: ['approved', 'pending', 'draft'].includes(b.status) ? b.status : (existing.status || 'approved'),
    images, links,
    // Attribution (who/what an event is posted on behalf of) is set on member
    // submissions; carry it through admin edits so a staff tweak never erases
    // the "Hosted by" line or drops the event off its group page.
    // communityEmail keeps a non-member submission attributable even after an
    // admin edits the event (Felicia + Michael, Jul 29 2026).
    ...(pick(b, existing, ['hostKind', 'hostName', 'hostSlug', 'groupName', 'groupSlug', 'submittedBy', 'submittedByName', 'source', 'seriesId', 'communityEmail'])),
    created: existing.created || new Date().toISOString(),
    updated: new Date().toISOString(),
  };
}
// Copy through only the keys that are present on the patch or the existing
// record — keeps buildEvent's output clean (no stray undefined fields).
function pick(b, existing, keys) {
  const out = {};
  for (const k of keys) { const v = b[k] !== undefined ? b[k] : existing[k]; if (v !== undefined) out[k] = v; }
  return out;
}

// Public: approved events only.
// Private contact addresses ride on the event record (where RSVPs are emailed,
// who submitted a community event) but must not be scrapeable from the public
// calendar API. The admin endpoint keeps the full record.
function publicEvent(ev) {
  const { rsvpEmail, communityEmail, ...pub } = ev;
  // "7:00 AM" reads "7 AM" everywhere the public sees it (Diana, Dec 28 2026).
  // The stored text is untouched, so Admin -> Events still shows what was typed.
  if (pub.time) pub.time = tidyTime(pub.time);
  if (pub.endTime) pub.endTime = tidyTime(pub.endTime);
  return pub;
}
/* A ticket price that is not a number ("TBD", "1.500,00") — named, so the
   save is refused instead of the row quietly becoming free. */
export function badTicketPrice(b) {
  for (const t of (Array.isArray(b && b.ticketTypes) ? b.ticketTypes : [])) {
    if (!t || !String(t.name || '').trim()) continue;
    for (const f of ['price', 'earlyPrice']) {
      if (t[f] === undefined || t[f] === null || t[f] === '') continue;
      if (Number.isNaN(parseAmount(t[f]))) return `The amount for "${String(t.name).trim()}" is not a number. Type it like 1,500 or 1500.`;
    }
  }
  return '';
}
/* What is coming up, small enough for the site-wide voice agent to read as a
   tool (Nov 2026; /api/events is the whole calendar, ~450 KB). Same rule as
   the calendar: approved and shown on it. Dates are the Chamber's own day. */
export function upcomingEvents(events, today, days = 45, limit = 15) {
  const end = new Date(Date.parse(today + 'T12:00:00Z') + days * 86400000).toISOString().slice(0, 10);
  return events
    .filter((e) => (e.status || 'approved') === 'approved' && e.showOnCalendar !== false && e.date)
    .filter((e) => (e.endDate || e.date) >= today && e.date <= end)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.time || '').localeCompare(String(b.time || '')))
    .slice(0, limit)
    .map((e) => ({ title: e.title, date: e.date, endDate: e.endDate || '', time: tidyTime(e.time || ''), venue: e.venue || '',
      address: e.address || '', summary: String(e.summary || '').slice(0, 200), ticketed: !!e.ticketed,
      url: '/events/view.html?id=' + encodeURIComponent(e.id) }));
}
router.get('/events-upcoming', async (req, res) => {
  try {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
    const days = Math.max(1, Math.min(120, parseInt(req.query.days, 10) || 45));
    res.set('Cache-Control', 'public, max-age=300');
    res.json({ today, events: upcomingEvents(await loadEvents(), today, days) });
  } catch (e) { console.error(e); res.status(500).json({ error: 'events unavailable' }); }
});

router.get('/events', async (_req, res) => {
  try {
    const all = await loadEvents();
    /* "Show on calendar" is the office's own toggle in Admin > Events, and until
       now nothing read it — they could untick it and the event still appeared,
       which is worse than the option not existing. Diana asked for exactly this
       on Sep 4 (via Felicia): an event with a working RSVP link that is not on
       the website for public view. Unticking it now takes the event off the
       calendar while leaving it approved, so /api/events/:id still serves it and
       RSVPs, confirmations and leader routing all work off the shared link. */
    res.json({ events: all.filter((e) => (e.status || 'approved') === 'approved' && e.showOnCalendar !== false).map(publicEvent) });
  } catch (e) { console.error(e); res.status(500).json({ error: 'events unavailable' }); }
});
/* A real .ics download for one event (Aug 20 2026 — group members add the
   recurring meetings to their calendars). The site's "Apple / .ics" chip used
   a data: URI, which iOS Safari and in-app browsers quietly ignore — the exact
   phones group members carry to a mixer. A served file with the right
   Content-Type opens straight into Apple/Google/Outlook calendar apps.
   Times are floating local (no TZID), matching the client-side links.
   Registered BEFORE /events/:id so the .ics suffix isn't swallowed by it. */
router.get('/events/:id.ics', async (req, res) => {
  try {
    const ev = (await loadEvents()).find((e) => e.id === req.params.id);
    if (!ev || (ev.status || 'approved') !== 'approved' || !ev.date) return res.status(404).type('text/plain').send('not found');
    const esc2 = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
    const d8 = String(ev.date).replace(/-/g, '');
    // Mirrors the client's _parseTime exactly (js/chamber.js) — a naive %12
    // here turned office-typed 24-hour times ("18:00") into 6 AM and bare
    // "12:00" into midnight, disagreeing with the Google/Outlook chips
    // rendered beside the .ics link. Out-of-range → null → all-day entry.
    const parseT = (t) => {
      const m = /(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(String(t || ''));
      if (!m) return null;
      let h = parseInt(m[1], 10);
      const min = parseInt(m[2] || '0', 10);
      const ap = (m[3] || '').toLowerCase();
      if (ap === 'pm' && h < 12) h += 12;
      if (ap === 'am' && h === 12) h = 0;
      if (h > 23 || min > 59) return null;
      return { h, min };
    };
    const t = parseT(ev.time);
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//WVWCCC//Events//EN', 'BEGIN:VEVENT',
      'UID:' + ev.id + '@wvwccc', 'DTSTAMP:' + new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')];
    if (t) {
      const pad = (n) => String(n).padStart(2, '0');
      const start = `${d8}T${pad(t.h)}${pad(t.min)}00`;
      const te = parseT(ev.endTime);
      const endDate = new Date(`${ev.date}T${pad(t.h)}:${pad(t.min)}:00`);
      if (te) { endDate.setHours(te.h, te.min, 0, 0); if (endDate <= new Date(`${ev.date}T${pad(t.h)}:${pad(t.min)}:00`)) endDate.setHours(t.h + 2, t.min, 0, 0); }
      else endDate.setHours(endDate.getHours() + 2); // no end time on file → 2 hours
      const pd = (dd) => `${dd.getFullYear()}${pad(dd.getMonth() + 1)}${pad(dd.getDate())}T${pad(dd.getHours())}${pad(dd.getMinutes())}00`;
      lines.push('DTSTART:' + start, 'DTEND:' + pd(endDate));
    } else {
      // No time on file → all-day entry (DTEND is exclusive, so next day).
      const next = new Date(ev.date + 'T12:00:00'); next.setDate(next.getDate() + 1);
      const nd8 = `${next.getFullYear()}${String(next.getMonth() + 1).padStart(2, '0')}${String(next.getDate()).padStart(2, '0')}`;
      lines.push('DTSTART;VALUE=DATE:' + d8, 'DTEND;VALUE=DATE:' + nd8);
    }
    const loc = [ev.venue, ev.address].filter(Boolean).join(', ');
    const base = siteBase(req);
    lines.push('SUMMARY:' + esc2(ev.title),
      'LOCATION:' + esc2(loc),
      'DESCRIPTION:' + esc2([ev.summary || '', `${base}/events/view.html?id=${ev.id}`].filter(Boolean).join('\n')),
      'URL:' + `${base}/events/view.html?id=${ev.id}`,
      'END:VEVENT', 'END:VCALENDAR');
    res.type('text/calendar')
      .set('Content-Disposition', `attachment; filename="${String(ev.id).replace(/[^a-z0-9-]/gi, '')}.ics"`)
      .send(lines.join('\r\n'));
  } catch (e) { console.error('event ics', e); res.status(500).type('text/plain').send('failed'); }
});
router.get('/events/:id', async (req, res) => {
  try {
    const ev = (await loadEvents()).find((e) => e.id === req.params.id);
    if (!ev || (ev.status || 'approved') !== 'approved') return res.status(404).json({ error: 'not found' });
    res.json(publicEvent(ev));
  } catch (e) { res.status(500).json({ error: 'failed' }); }
});

async function loadMembersPublic() {
  const { source, members } = await loadMembersFull();
  const pub = members
    .filter((m) => (m.status || 'approved') === 'approved')
    .map((m) => {
      const o = {};
      for (const f of PUBLIC_FIELDS) if (m[f] !== undefined) o[f] = m[f];
      return o;
    });
  return { _meta: { source, count: pub.length }, members: pub };
}

router.get('/members', async (_req, res) => {
  try { res.json(await loadMembersPublic()); }
  catch (e) { console.error(e); res.status(500).json({ error: 'directory unavailable' }); }
});

// ── Groups / networks (YPN, Home Improvement, etc.) ─────────
function readSeedGroups() {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'groups.json'), 'utf8')).groups || []; }
  catch { return []; }
}
const slugifyGroup = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
// Group roster entries. Handles directory members (memberId set), manual
// additions (name/email only), and pending join requests (status 'pending').
function normalizeGroupMembers(list) {
  if (!Array.isArray(list)) return [];
  const ROLES = ['Member', 'Leader', 'Chair', 'Co-Chair', 'Ambassador'];
  return list.slice(0, 1000).map((m, i) => ({
    id: String(m.id || ('gm-' + Date.now().toString(36) + i.toString(36) + Math.floor(Math.random() * 1e3).toString(36))),
    memberId: m.memberId ? String(m.memberId).slice(0, 48) : null,
    name: String(m.name || '').slice(0, 160),
    business: String(m.business || '').slice(0, 160),
    email: String(m.email || '').slice(0, 160),
    phone: String(m.phone || '').slice(0, 40),
    role: ROLES.includes(m.role) ? m.role : 'Member',
    status: m.status === 'pending' ? 'pending' : 'active',
    source: ['admin', 'manual', 'request'].includes(m.source) ? m.source : 'admin',
    message: m.message ? String(m.message).slice(0, 500) : undefined,
    added: m.added || new Date().toISOString(),
  })).filter((m) => m.name);
}

// The person who runs a group — receives its join requests & meeting RSVPs.
/* `prev` is the manager already on file. A caller that omits `phone`
   ENTIRELY keeps the stored number rather than blanking it — the admin group
   form left it out of every save, so each time the office edited a group the
   leader's phone was silently erased (it is office reference data and never
   shown publicly, so nothing on screen revealed the loss). Sending
   `phone: ''` still clears it deliberately: absent and empty mean different
   things here. */
function normalizeGroupManager(m, prev = {}) {
  m = m || {};
  const phone = Object.prototype.hasOwnProperty.call(m, 'phone') ? m.phone : (prev && prev.phone);
  return { name: String(m.name || '').slice(0, 160), email: String(m.email || '').slice(0, 160), phone: String(phone || '').slice(0, 40), memberId: m.memberId ? String(m.memberId).slice(0, 48) : null };
}
// Group photos may carry an optional date + associated event for captions.
function normalizeGroupPhotos(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 24).map((p) => {
    const o = (typeof p === 'string') ? { url: p } : (p || {});
    return { url: clampUrl(o.url || ''), date: String(o.date || '').slice(0, 10), event: String(o.event || '').slice(0, 160) };
  }).filter((p) => p.url);
}

// Strip a group to what's safe for the public site: only ACTIVE members, the
// manager's NAME (never email), and never pending requests / internal notes.
function publicGroup(g) {
  const members = (g.members || []).filter((m) => m.status === 'active')
    .map((m) => ({ memberId: m.memberId || null, name: m.name, business: m.business || '', role: m.role || 'Member' }));
  return { ...g, members, memberCount: members.length, manager: { name: (g.manager && g.manager.name) || '' } };
}

/* A group's own logo (Marcia Israel, Oct 2026: the Valley Senior Resource
   Network had a logo and nowhere on the site to put it; the banner photo is
   cropped to fill a strip and darkened under the title, which ruins lettering).
   Only one of our own image paths is kept: it is drawn as an <img src>, and a
   leader as well as the office can set it. */
export function groupLogoUrl(v) {
  const s = clampUrl(v);
  return /^\/(api\/assets\/asset-[a-z0-9]+|images\/[a-z0-9._\/-]+\.(png|jpe?g|webp|gif))$/i.test(s) && !s.includes('..') ? s : '';
}

function buildGroup(b, existing = {}) {
  const name = String(b.name ?? existing.name ?? '').slice(0, 120);
  return {
    id: existing.id || b.id || ('grp-' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36)),
    slug: slugifyGroup(b.slug ?? existing.slug ?? name),
    name,
    tagline: String(b.tagline ?? existing.tagline ?? '').slice(0, 200),
    description: String(b.description ?? existing.description ?? '').slice(0, 8000),
    heroImage: clampUrl(b.heroImage ?? existing.heroImage ?? ''),
    logo: groupLogoUrl(b.logo ?? existing.logo ?? ''),
    photos: normalizeGroupPhotos(b.photos ?? existing.photos),
    manager: normalizeGroupManager(b.manager ?? existing.manager, existing.manager),
    meetingSchedule: String(b.meetingSchedule ?? existing.meetingSchedule ?? '').slice(0, 200),
    meetingNotes: String(b.meetingNotes ?? existing.meetingNotes ?? '').slice(0, 12000),
    contactEmail: String(b.contactEmail ?? existing.contactEmail ?? '').slice(0, 160),
    eventMatch: String(b.eventMatch ?? existing.eventMatch ?? '').slice(0, 120),
    status: ['approved', 'draft'].includes(b.status) ? b.status : (existing.status || 'approved'),
    members: normalizeGroupMembers(b.members ?? existing.members ?? []),
    created: existing.created || new Date().toISOString(),
    updated: new Date().toISOString(),
  };
}
let _groupsSeeded = false;
async function loadGroups() {
  if (!_groupsSeeded) {
    _groupsSeeded = true;
    try {
      if (!(await repo.hasGroups())) {
        for (const g of readSeedGroups()) await repo.upsertGroup(buildGroup(g, g));
      } else {
        // add-only for new groups; plus a one-time leader/manager BACKFILL for
        // existing groups that still have no roster/manager (so the imported
        // Connection Circle leaders land without clobbering any admin edits).
        const live = new Map((await repo.listGroupsStore()).map((g) => [g.id, g]));
        for (const g of readSeedGroups()) {
          const cur = live.get(g.id);
          if (!cur) { await repo.upsertGroup(buildGroup(g, g)); continue; }
          const noRoster = !Array.isArray(cur.members) || cur.members.length === 0;
          // A leader counts as "set" if either a name or an email is on file —
          // some committee leaders come off the office's flyer with a phone
          // number and no address (Education Committee, Aug 2026).
          const noManager = !cur.manager || (!cur.manager.email && !cur.manager.name);
          // "Contact the Chamber office" is the placeholder we write when the
          // meeting time is unknown, not a real schedule — so the seed may
          // replace it, but never a time the office actually set in admin.
          const isPlaceholder = (v) => !v || /contact the chamber office/i.test(String(v));
          const addRoster = noRoster && Array.isArray(g.members) && g.members.length;
          const addManager = noManager && g.manager && (g.manager.email || g.manager.name);
          const addSchedule = !isPlaceholder(g.meetingSchedule) && isPlaceholder(cur.meetingSchedule);
          if (addRoster || addManager || addSchedule) {
            const merged = { ...cur };
            if (addRoster) merged.members = g.members;
            if (addManager) merged.manager = g.manager;
            if (addSchedule) { merged.meetingSchedule = g.meetingSchedule; merged.description = g.description || cur.description; }
            await repo.upsertGroup(buildGroup(merged, cur));
          }
        }
      }
    } catch (e) { console.error('group seed failed', e); }
  }
  await applyFlyerCorrections();
  await applySustainableAndLegacyPage();
  await applyVolunteerPointsOn();
  await repairLoginUsernames();
  await applyVsrnLogo();
  await applyHospitalityRoster();
  await applyHospitalityRosterFix();
  await applyHospitalityDeborah();
  await applyAmbassadorSchedule();
  return repo.listGroupsStore();
}

/* Nov 5 2026: Sheryl Tratner set the Ambassador Committee's meetings for the
   3rd Wednesday of each month and put them on the calendar, but the schedule
   line still said "30 minutes before each mixer starts", and every welcome
   email repeated it. She asked for it to send people to the calendar. Only
   the stale line is replaced; the leader can change it from Manage group. */
export const AMBASSADOR_SCHEDULE = {
  id: 'grp-ambassador-committee',
  from: '30 minutes before each mixer starts',
  to: 'Monthly \u2014 check the calendar for each meeting date',
};
export function ambassadorScheduleFix(g) {
  if (!g || String(g.meetingSchedule || '').trim() !== AMBASSADOR_SCHEDULE.from) return null;
  return AMBASSADOR_SCHEDULE.to;
}
let _ambassadorScheduleChecked = false;
async function applyAmbassadorSchedule() {
  if (_ambassadorScheduleChecked) return;
  _ambassadorScheduleChecked = true;
  const KEY = 'ambassadorSchedule-20261105';
  try {
    if (await repo.getSetting(KEY)) return;
    const g = (await repo.listGroupsStore()).find((x) => x.id === AMBASSADOR_SCHEDULE.id);
    const to = ambassadorScheduleFix(g);
    let note = 'left alone (changed since Nov 5, or not found)';
    if (to) { await repo.upsertGroup(buildGroup({ ...g, meetingSchedule: to }, g)); note = 'set to the calendar line'; }
    await repo.setSetting(KEY, `${note} @ ${new Date().toISOString()}`);
    console.log(`[groups] Ambassador schedule: ${note}`);
  } catch (e) { _ambassadorScheduleChecked = false; console.error('ambassador schedule fix failed (will retry next boot)', e); }
}

/* Oct 15 2026: Marcia Israel sent the Valley Senior Resource Network logo
   (inside a Word file, 410x310 with a wide white margin) and could not find
   anywhere to put it. Trimmed and sized to images/groups/vsrn-logo.png. Once,
   and only while the group still has no logo, so a logo she or the office
   uploads later is never replaced by a redeploy. */
let _vsrnLogoChecked = false;
async function applyVsrnLogo() {
  if (_vsrnLogoChecked) return;
  _vsrnLogoChecked = true;
  const KEY = 'vsrnLogo-20261015';
  try {
    if (await repo.getSetting(KEY)) return;
    const cur = (await repo.listGroupsStore()).find((g) => g.id === 'grp-valley-senior');
    let did = 'skipped';
    if (cur && !cur.logo) {
      await repo.upsertGroup(buildGroup({ ...cur, logo: '/images/groups/vsrn-logo.png' }, cur));
      did = 'applied';
    }
    await repo.setSetting(KEY, `${did} ${new Date().toISOString()}`);
  } catch (e) { _vsrnLogoChecked = false; console.error('VSRN logo migration failed (will retry next boot)', e); }
}

/* Nov 2 2026: the business cards from the November meeting of the Event
   Planning & Hospitality Professionals Network (Warner Center Marriott). Its
   roster had four names on it, so the people who actually came were not on
   the group page. Each is added once, as a roster Member, unless the roster
   already has them (same email, or same name), so anyone the office has added,
   removed-and-re-added or promoted is left as it is. Monica Battisti runs the
   group and is its manager, not a roster row. Businesses that are Chamber
   members carry their directory id, so the group page links their listing. */
export const HOSPITALITY_ROSTER = [
  { name: 'Corina Ayers', business: 'AGS Cleaning Services', memberId: 'm16043', email: 'ayersgreensanitation@gmail.com', phone: '818-276-6917' },
  { name: 'Amanda Dickey', business: 'All Valley Party Rentals', memberId: 'm14965', email: 'amanda@allvalleypartyrentals.com', phone: '818-943-5417' },
  { name: 'Rob Dickey', business: 'All Valley Party Rentals', memberId: 'm14965', email: 'rob@allvalleypartyrentals.com', phone: '818-891-3676' },
  { name: 'Derek Maglinte', business: "Buckley's Family Adventure", memberId: 'm-mtdj26fq27f', email: 'Derek.M@buckleys.fun', phone: '805-206-1550' },
  { name: 'Virgie Van Horst', business: "Buckley's Family Adventure", memberId: 'm-mtdj26fq27f', email: 'Virgie.V@buckleys.fun', phone: '805-206-1550' },
  { name: 'Alexis Lopez', business: 'California MusicBox Studios', memberId: 'm15834', email: 'camusicbox@gmail.com', phone: '818-960-2700' },
  { name: 'Gary Huettinger', business: 'Lady Fortunes Inc.', memberId: 'm-mrdmstbeu8', email: 'gary@ladyfortunes.com', phone: '818-497-4000' },
  { name: 'Etienne Tardy', business: 'Marriott Warner Center', memberId: 'm2138', email: '', phone: '818-887-4800' },
  { name: 'Mary Johnson', business: 'Peacock Print Co.', memberId: 'm15808', email: 'mary@peacockprintco.com', phone: '562-732-2625' },
  { name: 'Robyn Richardson', business: 'Richardson Portraits', memberId: 'm15849', email: 'robyn@richardsonportraits.com', phone: '818-875-5950' },
  { name: 'Damon Buford', business: 'Sunberry Acai Bowls', memberId: 'm15869', email: 'info@sunberryacaibowls.com', phone: '818-646-8868' },
  { name: 'Odessa Varvatsoulis', business: 'Tainos L.A.', memberId: 'm16185', email: 'odessavarv@gmail.com', phone: '818-792-3997' },
  { name: 'Nick Varvatsoulis', business: 'Tainos L.A.', memberId: 'm16185', email: 'nickvarv@gmail.com', phone: '818-792-3997' },
  { name: 'Tamika Jeanty', business: 'Taomi Tea N Treats', memberId: 'm-mvsagr6l32s', email: 'info@taomiteantreats.com', phone: '818-724-8976' },
  { name: 'Jameela Baliwala', business: 'Woodland Warner Flowers', memberId: 'm12341', email: 'woodlandwarner@gmail.com', phone: '818-587-3650' },
  { name: 'Ron Rubin', business: 'Ron Rubin Events', memberId: 'm12146', email: '', phone: '818-345-2115' },
  { name: 'Howie Baron', business: 'Baron Shutters and Blinds', memberId: 'm15907', email: 'baronshuttersandblinds@gmail.com', phone: '' },
  { name: 'Marcia Israel', business: 'Stan Israel Insurance Services, Inc.', memberId: 'm10438', email: '', phone: '818-706-1100' },
  { name: 'Stan Israel', business: 'Stan Israel Insurance Services, Inc.', memberId: 'm10438', email: '', phone: '818-706-1100' },
  { name: 'Tawny Goralnick', business: 'RoomRite Group Solutions', memberId: null, email: 'tawny@roomrite.io', phone: '888-577-3633' },
  // Nov 5: at the meeting (Diana's Hot Sheet) but left no card. See applyHospitalityDeborah.
  { name: 'Deborah Alexander', business: 'H20 Droplet', memberId: 'm16063', email: '', phone: '213-361-4719' },
];
// The rows to add to this group: everyone above not already on its roster.
export function hospitalityRosterAdds(group) {
  const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const emails = new Set((group.members || []).map((m) => norm(m.email)).filter(Boolean));
  const names = new Set((group.members || []).map((m) => norm(m.name)).filter(Boolean));
  const mgr = group.manager || {};
  if (mgr.email) emails.add(norm(mgr.email));
  if (mgr.name) names.add(norm(mgr.name));
  return HOSPITALITY_ROSTER
    .filter((p) => !names.has(norm(p.name)) && !(p.email && emails.has(norm(p.email))))
    .map((p) => ({
      id: 'gm-hosp-' + norm(p.name).replace(/[^a-z0-9]+/g, '-'),
      ...p, role: 'Member', status: 'active', source: 'admin', added: '2026-11-02T18:00:00.000Z',
    }));
}
/* Nov 2 2026, the same evening: the first pass put four non-members on the
   roster and read Amanda's handwritten surname wrong (Diana's attendance sheet:
   Amanda Dickey). This takes out exactly the rows that pass added for the
   non-members, only while they are still unlinked to a member listing, and
   corrects Amanda only while her row still reads as it was written. */
export const HOSPITALITY_NONMEMBER_IDS = ['gm-hosp-linda-campanella', 'gm-hosp-lacey', 'gm-hosp-alex-asencio', 'gm-hosp-alice-roth'];
export function hospitalityRosterFix(members) {
  let changed = 0;
  const out = [];
  for (const m of members || []) {
    if (HOSPITALITY_NONMEMBER_IDS.includes(m.id) && !m.memberId) { changed++; continue; }
    if (m.id === 'gm-hosp-amanda-sajcy' && m.name === 'Amanda Sajcy') {
      out.push({ ...m, name: 'Amanda Dickey', email: m.email || 'amanda@allvalleypartyrentals.com' });
      changed++;
      continue;
    }
    out.push(m);
  }
  return { members: out, changed };
}
let _hospFixChecked = false;
async function applyHospitalityRosterFix() {
  if (_hospFixChecked) return;
  _hospFixChecked = true;
  const KEY = 'hospitalityRosterFix-20261102';
  try {
    if (await repo.getSetting(KEY)) return;
    const cur = (await repo.listGroupsStore()).find((g) => g.id === 'grp-event-hospitality');
    let note = 'group not found';
    if (cur) {
      const { members, changed } = hospitalityRosterFix(cur.members);
      if (changed) await repo.upsertGroup(buildGroup({ ...cur, members }, cur));
      note = `changed ${changed}`;
    }
    await repo.setSetting(KEY, `${note} @ ${new Date().toISOString()}`);
    console.log(`[groups] hospitality roster fix: ${note}`);
  } catch (e) { _hospFixChecked = false; console.error('hospitality roster fix failed (will retry next boot)', e); }
}
/* Nov 5 2026: Diana's Nov 2 Hot Sheet marks Deborah Alexander (H20 Droplet,
   a member) as there, but the roster above was built from the business cards
   and she left none. Added once, unless the roster already has her by name or
   has the H20 Droplet listing on any row (the office adding it from the
   directory names the row after the business). */
export const HOSPITALITY_DEBORAH = 'm16063';
export function hospitalityDeborahAdd(group) {
  if ((group.members || []).some((m) => m.memberId === HOSPITALITY_DEBORAH)) return [];
  return hospitalityRosterAdds(group).filter((p) => p.memberId === HOSPITALITY_DEBORAH);
}
let _hospDeborahChecked = false;
async function applyHospitalityDeborah() {
  if (_hospDeborahChecked) return;
  _hospDeborahChecked = true;
  const KEY = 'hospitalityDeborah-20261105';
  try {
    if (await repo.getSetting(KEY)) return;
    const cur = (await repo.listGroupsStore()).find((g) => g.id === 'grp-event-hospitality');
    let note = 'group not found';
    if (cur) {
      const adds = hospitalityDeborahAdd(cur);
      if (adds.length) await repo.upsertGroup(buildGroup({ ...cur, members: (cur.members || []).concat(adds) }, cur));
      note = adds.length ? 'added Deborah Alexander' : 'already on the roster';
    }
    await repo.setSetting(KEY, `${note} @ ${new Date().toISOString()}`);
    console.log(`[groups] hospitality roster, H20 Droplet: ${note}`);
  } catch (e) { _hospDeborahChecked = false; console.error('hospitality H20 Droplet add failed (will retry next boot)', e); }
}
let _hospRosterChecked = false;
async function applyHospitalityRoster() {
  if (_hospRosterChecked) return;
  _hospRosterChecked = true;
  const KEY = 'hospitalityRoster-20261102';
  try {
    if (await repo.getSetting(KEY)) return;
    const cur = (await repo.listGroupsStore()).find((g) => g.id === 'grp-event-hospitality');
    let note = 'group not found';
    if (cur) {
      const adds = hospitalityRosterAdds(cur);
      if (adds.length) await repo.upsertGroup(buildGroup({ ...cur, members: (cur.members || []).concat(adds) }, cur));
      note = `added ${adds.length}`;
    }
    await repo.setSetting(KEY, `${note} @ ${new Date().toISOString()}`);
    console.log(`[groups] hospitality network roster: ${note}`);
  } catch (e) { _hospRosterChecked = false; console.error('hospitality roster failed (will retry next boot)', e); }
}

// One-time corrections from the office's updated "Networks and Committees 2026"
// flyer (Felicia, Aug 31 2026). The group seed is add-only, so it never touches
// a group that already exists in the live store — which is what protects the
// office's own admin edits, and also why these four could not ride in on it.
//
// Each correction only applies when the live value is still EXACTLY the stale
// one, so anything the office has since edited by hand is left alone. The
// settings marker means it runs once; a value the office changes back after
// this is never re-corrected by a redeploy.
let _flyerFixChecked = false;
/* Sep 29 2026: usernames left holding a departed rep's address by an email
   change (see users.updateEmailByMemberId). Premier America's was the one
   Felicia saw; this catches any other. Guarded: only a username that is an
   email address other than the login's own is touched. */
let _usernameFixChecked = false;
async function repairLoginUsernames() {
  if (_usernameFixChecked) return;
  _usernameFixChecked = true;
  const KEY = 'loginUsernames-20260929';
  try {
    if (await repo.getSetting(KEY)) return;
    const fixed = await users.repairStaleUsernames();
    await repo.setSetting(KEY, `repaired ${fixed.length} on ${new Date().toISOString()}`);
    if (fixed.length) console.log('[users] stale usernames repaired:', fixed.join(', '));
  } catch (e) { _usernameFixChecked = false; console.error('login username repair failed (will retry next boot)', e); }
}
/* Sep 4 2026, Felicia and Diana, both asking the same thing: "I'm curious where
   you saw Star and Steve Hochman as Co-Leaders for the Sustainability
   Committee. The last list I sent you has just Steve Hochman."

   Neither of them sent it. It came off the OLD website. The migrated page
   "Committees, Connection Circles & Networking Groups" says, word for word:
   "Contact Co-Leaders: Steve Hochman steve@thesolarhawk.com and Star Tomlinson
   star@thedrainco.com" — so both names rode in with the migration and became
   the group's two Leaders.

   Two corrections, both guarded on the stale value so an office edit made in
   the meantime is never stomped:

   1. The group: Steve becomes the manager (the name the group page publishes)
      and Star's Leader row goes. She was only ever on the roster as the
      co-leader that line named.
   2. That old page: hidden. It is a public duplicate of what now lives under
      Groups, still reachable from Resources and by search, and stale well
      beyond this one line — it lists six groups the Chamber no longer runs
      (Legislative, Home Based Business, HPN, LPN, R & B Realtors, Warner
      Center Property Managers). Hiding is reversible from Admin > Content. */
/* Diana, Sep 4 2026: "the Ambassadors need to access the tracker." They always
   could — the sign-up sheet has been on their dashboard since July. What was
   off is the points and tier half, deliberately: Felicia, Jul 30, "we do not
   have a point system at this moment". The committee has now decided, so this
   turns it on once.

   Only when the office has expressed NO opinion (the setting is absent). A
   stored '0' is a deliberate "off" and is left alone, so this can never undo a
   decision they make later — and the toggle in Admin > Ambassadors > Points &
   tiers stays the way they change it from here. Tiers themselves are left
   unset so the Bronze/Silver/Gold/Platinum defaults apply and the office can
   rename and renumber them there. */
let _volPointsChecked = false;
async function applyVolunteerPointsOn() {
  if (_volPointsChecked) return;
  _volPointsChecked = true;
  const KEY = 'volunteerPointsEnabled-20260904';
  try {
    if (await repo.getSetting(KEY)) return;
    const current = await repo.getSetting(VOL_POINTS_KEY);
    if (current === null || current === undefined || current === '') {
      await repo.setSetting(VOL_POINTS_KEY, '1');
      await repo.setSetting(KEY, `points turned on @ ${new Date().toISOString()}`);
      console.log('[ambassadors] points and tiers turned on (Diana, Sep 4)');
    } else {
      await repo.setSetting(KEY, `left as the office set it ("${current}") @ ${new Date().toISOString()}`);
    }
  } catch (e) { _volPointsChecked = false; console.error('volunteer points enable failed (will retry next boot)', e); }
}
let _sustainableFixChecked = false;
async function applySustainableAndLegacyPage() {
  if (_sustainableFixChecked) return;
  _sustainableFixChecked = true;
  const KEY = 'sustainableLeaderAndLegacyPage-20260904';
  try {
    if (await repo.getSetting(KEY)) return;
    const notes = [];

    const g = (await repo.listGroupsStore()).find((x) => x.slug === 'sustainable-professionals-network');
    if (g) {
      const mgrIsStar = /star/i.test(String((g.manager || {}).name || ''));
      const star = (g.members || []).find((m) => /star\s+tomlinson/i.test(String(m.name || '')));
      const steve = (g.members || []).find((m) => /steve\s+hochman/i.test(String(m.name || '')));
      if (mgrIsStar && steve) {
        g.manager = { ...(g.manager || {}), name: 'Steve Hochman', email: steve.email || 'steve@thesolarhawk.com', phone: '', memberId: steve.memberId || null };
        notes.push('manager -> Steve Hochman');
      }
      if (star) {
        g.members = (g.members || []).filter((m) => m !== star);
        notes.push('removed Star Tomlinson from the roster');
      }
      if (notes.length) await repo.upsertGroup(buildGroup(g, g));
    }

    // Hide the migrated duplicate, unless the office already hid or restored it.
    const ov = await repo.getPageOverrides();
    const slug = 'committees-connection-circles-networking-groups';
    if (!ov[slug]) {
      await repo.setPageOverride(slug, { hidden: true });
      notes.push('hid the legacy Committees page');
    }

    await repo.setSetting(KEY, `${notes.join('; ') || 'nothing to do'} @ ${new Date().toISOString()}`);
    if (notes.length) console.log('[groups] Sustainable/legacy page:', notes.join('; '));
  } catch (e) { _sustainableFixChecked = false; console.error('sustainable/legacy-page fix failed (will retry next boot)', e); }
}
/* One-time (Oct 30 2026): the Nov 4 breakfast blurb as the five lines Felicia
   wrote out on Oct 28 — club name, date, venue, street, city, no gaps. She
   could not make them herself: Enter was off in the blurb box (now it starts a
   new line) and her save ran four of the lines together. Only changes the
   blurb if it is still exactly what she saved then. */
export const NOV4_BLURB = {
  id: 'ev-mss55jq962h',
  from: '<span style="font-size:0.95rem">West Valley~Warner Center Chamber of Commerce Breakfast<br> Wednesday, November 4th at 7 AM&nbsp;</span><b style="font-size:0.95rem">Woodland Hills Country Club&nbsp;</b><span style="font-size:0.95rem">21150 Dumetz Rd.&nbsp;</span><span style="font-size:0.95rem">Woodland Hills, CA 91364</span>',
  to: '<span style="font-size:0.95rem">West Valley~Warner Center Chamber of Commerce Breakfast<br>Wednesday, November 4th at 7 AM</span><br><b style="font-size:0.95rem">Woodland Hills Country Club</b><br><span style="font-size:0.95rem">21150 Dumetz Rd.</span><br><span style="font-size:0.95rem">Woodland Hills, CA 91364</span>',
};
// The new blurb when this is the event and it is still exactly as saved; else null.
export function nov4BlurbFix(ev) {
  const norm = (h) => String(h || '').replace(/\s+/g, ' ').trim();
  return ev && ev.id === NOV4_BLURB.id && norm(ev.homeBlurbHtml) === norm(NOV4_BLURB.from) ? NOV4_BLURB.to : null;
}
let _nov4BlurbChecked = false;
export async function applyNov4BlurbLines() {
  if (_nov4BlurbChecked) return;
  _nov4BlurbChecked = true;
  const KEY = 'blurbLines-20261030';
  try {
    if (await repo.getSetting(KEY)) return;
    const ev = (await repo.listEventsStore()).find((e) => e.id === NOV4_BLURB.id);
    let note = 'left alone (changed since Oct 28, or not found)';
    const to = nov4BlurbFix(ev);
    if (to) {
      await repo.upsertEvent(buildEvent({ homeBlurbHtml: to }, ev));
      note = 'set to five lines';
    }
    await repo.setSetting(KEY, `${note} @ ${new Date().toISOString()}`);
    console.log(`[events] Nov 4 breakfast blurb: ${note}`);
  } catch (e) { _nov4BlurbChecked = false; console.error('nov 4 blurb fix failed (will retry next boot)', e); }
}
/* Nov 5 2026: Felicia asked for Ambassador sign-ups at the breakfasts and
   mixers. The tracker has taken per-event jobs since July, but no event had
   ever been given any, so Ambassadors had nothing to sign up for. The next
   three Chamber breakfasts and mixers get the five jobs, only while they still
   have none; a duplicated event carries them on. */
/* Nov 7 2026, Felicia: "Will the tasks be static when we start adding 2027
   events? We would like them to be." So nobody adds them: every upcoming
   Chamber breakfast and mixer the office saves (new, edited or duplicated)
   with no jobs gets the five. The Chamber's own are the monthly "Start Your
   Month With a Motivating and Fun Breakfast" and the "Networking Mixer"
   nights; a group's or member's event (VSRN's breakfast, the LAPD pancake
   breakfast) never qualifies. Jobs the office set are kept, and "No
   Ambassador jobs at this event" (volunteerRolesOff) leaves one without. */
export function isChamberBreakfastOrMixer(ev) {
  if (!ev || ev.groupSlug || ev.submittedBy || ev.source === 'member' || ev.source === 'community') return false;
  const t = String(ev.title || '');
  const c = String(ev.category || '').trim().toLowerCase();
  return /start your month/i.test(t) || /networking mixer/i.test(t) || c === 'mixer' || c === 'breakfast';
}
export function withChamberJobs(ev, today = new Date().toISOString().slice(0, 10)) {
  if (!isChamberBreakfastOrMixer(ev) || ev.volunteerRolesOff) return ev;
  if (Array.isArray(ev.volunteerRoles) && ev.volunteerRoles.length) return ev;
  if (!ev.date || ev.date < today) return ev;
  return { ...ev, volunteerRoles: BREAKFAST_MIXER_ROLES.map((r) => ({ ...r })) };
}
export const BREAKFAST_MIXER_EVENTS = ['ev-msz4whul5c4', 'le-11223', 'le-office-20261216-mixer'];
export function breakfastMixerJobsFor(ev) {
  if (!ev || !BREAKFAST_MIXER_EVENTS.includes(ev.id)) return null;
  if (Array.isArray(ev.volunteerRoles) && ev.volunteerRoles.length) return null;
  return BREAKFAST_MIXER_ROLES.map((r) => ({ ...r }));
}
let _breakfastJobsChecked = false;
async function applyBreakfastMixerJobs() {
  if (_breakfastJobsChecked) return;
  _breakfastJobsChecked = true;
  const KEY = 'breakfastMixerJobs-20261105';
  try {
    if (await repo.getSetting(KEY)) return;
    const evs = (await repo.listEventsStore()).filter((e) => BREAKFAST_MIXER_EVENTS.includes(e.id));
    let n = 0;
    for (const ev of evs) {
      const roles = breakfastMixerJobsFor(ev);
      if (!roles) continue;
      await repo.upsertEvent(buildEvent({ ...ev, volunteerRoles: roles }, ev));
      n++;
    }
    await repo.setSetting(KEY, `jobs on ${n} @ ${new Date().toISOString()}`);
    console.log(`[events] breakfast/mixer volunteer jobs: ${n}`);
  } catch (e) { _breakfastJobsChecked = false; console.error('breakfast/mixer jobs failed (will retry next boot)', e); }
}
async function applyFlyerCorrections() {
  if (_flyerFixChecked) return;
  _flyerFixChecked = true;
  const KEY = 'flyerCorrections-20260831';
  try {
    if (await repo.getSetting(KEY)) return;
    const live = await repo.listGroupsStore();
    const byId = new Map(live.map((g) => [g.id, g]));
    const changed = [];

    const setSchedule = (id, from, to) => {
      const g = byId.get(id);
      if (g && String(g.meetingSchedule || '').trim() === from) { g.meetingSchedule = to; changed.push(g); }
    };
    setSchedule('grp-community-cleanup', '3rd Saturday of the month', '3rd Saturday of the month · 8:00 AM');
    setSchedule('grp-toastmasters', '1st & 3rd Friday of the month · 7:30 AM',
      '1st & 3rd Friday of the month · 7:30 AM · Zoom and Hornstein Law Offices');

    // Damon's committee number; the one on file was his business listing.
    const edu = byId.get('grp-education-committee');
    if (edu && edu.manager && String(edu.manager.phone || '').replace(/\D/g, '') === '8186468868') {
      edu.manager = { ...edu.manager, phone: '(602)690-2173' };
      changed.push(edu);
    }
    // Co-leader the site has never carried.
    const hip = byId.get('grp-home-improvement');
    if (hip && !(hip.members || []).some((m) => /Berthiaume/i.test(m.name || ''))) {
      hip.members = (hip.members || []).concat([{
        id: 'gm-sara-berthiaume', name: 'Sara Berthiaume', email: '', phone: '(818)697-4600',
        role: 'Leader', status: 'active', source: 'admin',
      }]);
      changed.push(hip);
    }

    for (const g of changed) await repo.upsertGroup(buildGroup(g, g));
    await repo.setSetting(KEY, `applied ${changed.length} on ${new Date().toISOString()}`);
    if (changed.length) console.log('[groups] flyer corrections applied:', changed.map((g) => g.name).join(', '));
  } catch (e) { console.error('flyer corrections failed', e); }
}
router.get('/groups', async (_req, res) => {
  try { res.json({ groups: (await loadGroups()).filter((g) => g.status === 'approved').map(publicGroup) }); }
  catch (e) { console.error(e); res.status(500).json({ error: 'groups unavailable' }); }
});
router.get('/groups/:slug', async (req, res) => {
  try {
    const g = (await loadGroups()).find((x) => x.slug === req.params.slug || x.id === req.params.slug);
    if (!g || g.status !== 'approved') return res.status(404).json({ error: 'not found' });
    res.json({ group: publicGroup(g) });
  } catch (e) { res.status(500).json({ error: 'failed' }); }
});
// Public "Join this group" → a PENDING roster entry the admin approves.
router.post('/groups/:slug/join', async (req, res) => {
  try {
    const b = req.body || {};
    const name = String(b.name || '').trim().slice(0, 160);
    const reqEmail = String(b.email || '').trim().slice(0, 160);
    const business = String(b.business || b.company || '').slice(0, 160);
    if (!name || !reqEmail) return res.status(400).json({ error: 'Name and email are required.' });
    const g = (await loadGroups()).find((x) => x.slug === req.params.slug || x.id === req.params.slug);
    if (!g || g.status !== 'approved') return res.status(404).json({ error: 'not found' });
    g.members = Array.isArray(g.members) ? g.members : [];
    const dupe = g.members.some((m) => m.email && m.email.toLowerCase() === reqEmail.toLowerCase()
      && (m.status === 'pending' || m.status === 'active'));
    if (!dupe) {
      g.members.push({
        id: 'gm-' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36),
        memberId: null, name, business, email: reqEmail,
        role: 'Member', status: 'pending', source: 'request',
        message: String(b.message || '').slice(0, 500), added: new Date().toISOString(),
      });
      await repo.upsertGroup(g);
      // Notify the group manager (falls back to the Chamber office), and log a
      // lead so the request also surfaces in Inquiries as a backstop.
      const to = (g.manager && g.manager.email) || email.notifyTo();
      email.send({ to, replyTo: reqEmail, subject: `New join request: ${g.name}`,
        text: `${name} <${reqEmail}>${business ? ` — ${business}` : ''} requested to join ${g.name}.\n\n${b.message || ''}\n\nApprove or decline in the admin → Groups & Networks.` }).catch(() => {});
      try { await repo.addLead({ id: 'lead-' + Date.now().toString(36), kind: 'group-join', name, email: reqEmail, company: business, reason: `Join request: ${g.name}`, message: b.message || '', status: 'new' }); } catch (e) {}
    }
    res.json({ ok: true });
  } catch (e) { console.error('group join', e); res.status(500).json({ error: 'Could not submit your request.' }); }
});
/* Each group carries whether its leader can actually sign in and run it
   themselves (Diana, Sep 4 2026: "The group leaders need to be able to add
   their own members"). They can — /me/group/:slug has been a full management
   page since August — but ONLY for a leader groupsLedBy() recognises, and that
   comes down to the manager email. Nine groups have a named leader and no
   address, so their leader is locked out and nothing on screen said so. The
   office needs to see which, and that the email is the switch. */
/* The office's own view of the card-testing breaker, and the way to reopen
   payments early. Without this the only handle on a paused checkout is a
   developer, which is exactly what this project does not do. */
router.get('/admin/auth-guard', requireAdmin, (_req, res) => res.json({ ok: true, guard: lockoutState() }));
router.post('/admin/auth-guard/reset', requireAdmin, (req, res) => {
  resetLockouts();
  console.warn(`[auth] lockouts cleared by ${req.user && req.user.sub}`);
  res.json({ ok: true, guard: lockoutState() });
});
router.get('/admin/pay-guard', requireAdmin, (_req, res) => res.json({ ok: true, guard: guardState() }));
router.post('/admin/pay-guard/reset', requireAdmin, (req, res) => {
  resetPayGuard();
  console.warn(`[pay] guard reset by ${req.user && req.user.sub}`);
  res.json({ ok: true, guard: guardState() });
});

router.get('/admin/groups', requireAdmin, async (_req, res) => {
  try {
    const groups = await loadGroups();
    let accounts = new Set();
    let accountsByMember = new Set();
    try {
      const list = await users.listUsers();
      accounts = new Set(list.map((u) => String(u.email || '').toLowerCase()).filter(Boolean));
      // A roster leader picked from the directory signs in with their own
      // member login, which has no address on the group at all.
      accountsByMember = new Set(list.map((u) => u.memberId).filter(Boolean));
    } catch (e) { accounts = null; accountsByMember = null; }   // unknown beats a wrong "locked out"
    res.json({ groups: groups.map((g) => {
      const email = String((g.manager && g.manager.email) || '').toLowerCase();
      // A roster Leader/Chair/Co-Chair with an address counts too — same rule
      // groupsLedBy() applies, so this reports what the leader will actually get.
      const rosterLeaders = (g.members || []).filter((m) => m && m.status !== 'pending'
        && /^(leader|chair|co-chair)$/i.test(String(m.role || '')));
      const rosterLeader = rosterLeaders.find((m) => String(m.email || '').trim());
      const candidate = email || String((rosterLeader && rosterLeader.email) || '').toLowerCase();

      /* Everyone who can run this group, not just the first one found.
         Diana, Sep 24 2026, via Felicia: "If there are 2 co-leaders, Diana
         would like them to both be able to sign in with their own email
         address." They can — groupsLedBy() has always taken any number of
         roster leaders — but the office had no way to see whether the second
         one was actually set, so this reports each of them. */
      const seen = new Set();
      const leaders = [];
      const add = (name, addr, memberId, via) => {
        const key = addr ? 'e:' + addr : memberId ? 'm:' + memberId : '';
        if (!key || seen.has(key)) return;
        seen.add(key);
        leaders.push({
          name: name || '',
          email: addr || '',
          via,
          canManage: addr
            ? (accounts ? accounts.has(addr) : null)
            : (accountsByMember ? accountsByMember.has(memberId) : null),
        });
      };
      if (email) add((g.manager && g.manager.name) || '', email, null, 'manager');
      for (const m of rosterLeaders) {
        add(m.name, String(m.email || '').trim().toLowerCase(), m.memberId || null, m.memberId ? 'listing' : 'roster');
      }

      return { ...g, leaderAccess: {
        email: candidate,
        name: (g.manager && g.manager.name) || (rosterLeader && rosterLeader.name) || '',
        canManage: candidate ? (accounts ? accounts.has(candidate) : null) : false,
        leaders,
      } };
    }) });
  } catch (e) { res.status(500).json({ error: 'failed' }); }
});
router.post('/admin/groups', requireAdmin, async (req, res) => {
  try {
    const b = req.body || {};
    const existing = b.id ? (await loadGroups()).find((g) => g.id === b.id) : null;
    const g = buildGroup(b, existing || {});
    await repo.upsertGroup(g);
    // Members added in this save get their welcome email — but only on an
    // EDIT of an existing group. Creating (or importing) a group with a
    // pre-filled roster stays silent: nobody "was just added" to a group
    // that didn't exist a second ago.
    if (existing) notifyNewGroupMembers(existing.members || [], g, req);
    res.json({ ok: true, group: g });
  } catch (e) { console.error(e); res.status(500).json({ error: 'save failed' }); }
});
// Roster-only save (Felicia, Jul 29 2026): approving a pending join request
// used to change the screen but nothing else — the roster only reached the
// server on "Save group", which is easy to miss, so the request came back as
// still-pending. Approve/Decline now writes through here immediately, and it
// touches nothing but `members` so unrelated edits in the open form are safe.
router.post('/admin/groups/:id/members', requireAdmin, async (req, res) => {
  try {
    const existing = (await loadGroups()).find((g) => g.id === req.params.id);
    if (!existing) return res.status(404).json({ error: 'That group no longer exists.' });
    const before = (existing.members || []).slice();
    const g = buildGroup({ ...existing, members: Array.isArray(req.body?.members) ? req.body.members : [] }, existing);
    await repo.upsertGroup(g);
    notifyNewGroupMembers(before, g, req);
    res.json({ ok: true, members: g.members || [] });
  } catch (e) { console.error('group members', e); res.status(500).json({ error: 'Could not save the roster.' }); }
});

router.delete('/admin/groups/:id', requireAdmin, async (req, res) => {
  try { await repo.deleteGroup(req.params.id); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ error: 'delete failed' }); }
});

// Roster rows a group email cannot reach: no address on the row, and none on
// the directory listing it was picked from.
async function withNoEmailFlags(roster) {
  let emailById = new Map();
  try { emailById = new Map((await loadMembersFull()).members.filter((m) => m.email).map((m) => [m.id, m.email])); } catch (e) {}
  const ok = (a) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(a || '').trim());
  return roster.map((m) => ({ ...m, noEmail: !ok(m.email) && !ok(emailById.get(m.memberId)) }));
}

// 📣 Email every active member of a group (meeting reminders, agendas,
// announcements). Roster entries added from the directory carry only a
// memberId — their email resolves from the member roster/login at send time.
// Shared by the admin route and the group leader's own announce.
/* `eventId` (optional, Nov 17 2026) attaches one of the group's own meetings:
   its date, place and Google / Outlook / Apple calendar buttons go under the
   message. Only an approved event of THIS group is accepted, so the route can
   never be used to mail details of something else. */
async function sendGroupAnnouncement(g, subject, message, req, eventId = '') {
  const { members: dir } = await loadMembersFull();
  const emailById = new Map(dir.filter((m) => m.email).map((m) => [m.id, m.email]));
  const roster = (g.members || []).filter((m) => m.status !== 'pending');
  const targets = new Map(); // email → name (dedup)
  for (const m of roster) {
    const addr = String(m.email || emailById.get(m.memberId) || '').toLowerCase();
    if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addr) && !targets.has(addr)) targets.set(addr, m.name || '');
  }
  const base = siteBase(req);
  const groupUrl = `${base}/groups/${g.slug}`;
  let block = { html: '', text: '' };
  if (eventId) {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
    const ev = eventsOfGroup(g, await loadEvents())
      .find((e) => e.id === String(eventId) && (e.status || 'approved') === 'approved');
    if (ev) block = eventEmailBlock(ev, base, { heading: ev.date >= today ? 'Coming up' : 'Meeting' });
  }
  const text = `${message}${block.text ? `\n\n${block.text}` : ''}\n\n—\n${g.name} · West Valley · Warner Center Chamber of Commerce\n${g.meetingSchedule ? `Meets: ${g.meetingSchedule}\n` : ''}${groupUrl}`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#111;max-width:600px">
    ${message.split(/\n{2,}/).map((para) => `<p style="margin:0 0 12px">${esc(para).replace(/\n/g, '<br>')}</p>`).join('')}
    ${block.html}
    <p style="margin:18px 0 0;padding-top:10px;border-top:1px solid #ddd;color:#666;font-size:12px">${esc(g.name)} · West Valley · Warner Center Chamber of Commerce${g.meetingSchedule ? `<br>Meets: ${esc(g.meetingSchedule)}` : ''}<br><a href="${esc(groupUrl)}" style="color:#1E5631">${esc(groupUrl)}</a></p>
  </div>`;
  let sent = 0;
  for (const [addr] of targets) {
    // Individually addressed (never expose the roster in To/CC); best-effort per recipient.
    const r = await email.send({ to: addr, subject: `[${g.name}] ${subject}`, text, html, replyTo: (g.manager && g.manager.email) || undefined,
      fromName: (g.manager && g.manager.email && g.manager.name) || '' }).catch(() => null);
    if (r && r.ok) sent++;
  }
  // Who was skipped, by name, so the sender can add their address under
  // Members instead of wondering why someone says they got nothing.
  // A row can also share its address with another row — the same person
  // added twice, once by name and once by business (Sheryl, Nov 24 2026: the
  // page said "Not sent to 2 members: no email on file" when all 23 people
  // had it and 2 of the 25 rows were repeats). Those are reported as sharing,
  // not as missing.
  const addrOf = (m) => String(m.email || emailById.get(m.memberId) || '').trim().toLowerCase();
  const missing = roster.filter((m) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addrOf(m)));
  const skippedNames = missing.map((m) => m.name).filter(Boolean).slice(0, 50);
  const byAddr = new Map();
  for (const m of roster) {
    const a = addrOf(m); if (!targets.has(a)) continue;
    if (!byAddr.has(a)) byAddr.set(a, []);
    byAddr.get(a).push(m.name || '');
  }
  const sharedNames = [...byAddr.values()].filter((names) => names.length > 1).slice(0, 25);
  return { sent, skipped: missing.length, total: roster.length, skippedNames, sharedNames };
}
router.post('/admin/groups/:id/announce', requireAdmin, async (req, res) => {
  const subject = String((req.body && req.body.subject) || '').trim().slice(0, 160);
  const message = String((req.body && req.body.message) || '').trim().slice(0, 5000);
  if (!subject || !message) return res.status(400).json({ error: 'Subject and message are required.' });
  try {
    const g = (await loadGroups()).find((x) => x.id === req.params.id || x.slug === req.params.id);
    if (!g) return res.status(404).json({ error: 'group not found' });
    res.json({ ok: true, ...(await sendGroupAnnouncement(g, subject, message, req, req.body && req.body.eventId)) });
  } catch (e) { console.error('group announce', e); res.status(500).json({ error: 'could not send' }); }
});

// ── Static content pages (migrated legacy IA) ──
let _pages = null;
function readPages() {
  if (_pages) return _pages;
  try { _pages = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'pages.json'), 'utf8')).pages || []; }
  catch { _pages = []; }
  return _pages;
}
router.get('/pages', async (req, res) => {
  const es = req.query.lang === 'es';
  const title = (p) => (es && p.title_es) ? p.title_es : p.title;
  try {
    const ov = await repo.getPageOverrides();
    res.json({ pages: readPages().filter((p) => !(ov[p.slug] && ov[p.slug].hidden))
      .map((p) => ({ slug: p.slug, title: title(p), group: p.group, translated: !!p.html_es })) });
  } catch (e) { res.json({ pages: readPages().map((p) => ({ slug: p.slug, title: title(p), group: p.group, translated: !!p.html_es })) }); }
});
router.get('/pages/:slug', async (req, res) => {
  const p = readPages().find((x) => x.slug === req.params.slug);
  if (!p) return res.status(404).json({ error: 'not found' });
  try {
    const ov = await repo.getPageOverrides();
    if (ov[p.slug] && ov[p.slug].hidden) return res.status(404).json({ error: 'not found' });
  } catch (e) {}
  if (req.query.lang === 'es') {
    return res.json({
      slug: p.slug, group: p.group,
      title: p.title_es || p.title, html: p.html_es || p.html,
      translated: !!p.html_es,
    });
  }
  res.json(p);
});

// Staff page manager — list every migrated page (incl. hidden) and hide/restore.
router.get('/admin/pages', requireAdmin, async (_req, res) => {
  try {
    const ov = await repo.getPageOverrides();
    res.json({ pages: readPages().map((p) => ({
      slug: p.slug, title: p.title, group: p.group,
      hidden: !!(ov[p.slug] && ov[p.slug].hidden),
      size: (p.html || '').length,
    })) });
  } catch (e) { console.error(e); res.status(500).json({ error: 'failed' }); }
});
router.patch('/admin/pages/:slug', requireAdmin, async (req, res) => {
  const p = readPages().find((x) => x.slug === req.params.slug);
  if (!p) return res.status(404).json({ error: 'not found' });
  const hidden = !!(req.body || {}).hidden;
  try { await repo.setPageOverride(p.slug, { hidden }); res.json({ ok: true, slug: p.slug, hidden }); }
  catch (e) { console.error(e); res.status(500).json({ error: 'save failed' }); }
});

// ── Community guides (data-driven: Senior Living, Health & Wellness, …) ──
let _guides = null;
function readGuides() {
  if (_guides) return _guides;
  try { _guides = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'guides.json'), 'utf8')).guides || []; }
  catch { _guides = []; }
  return _guides;
}
router.get('/guides', (_req, res) => {
  res.json({ guides: readGuides().map(({ slug, title, kicker, lede, emoji, image, title_es, kicker_es, lede_es }) =>
    ({ slug, title, kicker, lede, emoji, image, title_es, kicker_es, lede_es })) });
});
router.get('/guides/:slug', (req, res) => {
  const g = readGuides().find((x) => x.slug === req.params.slug);
  if (!g) return res.status(404).json({ error: 'not found' });
  res.json(g);
});

// ── Featured placements: one sponsored member per page/guide slot ──
function placementSlots() {
  const fixed = [
    { slot: 'directory', label: 'Business Directory', page: '/members/directory.html' },
    { slot: 'dining', label: 'Dining Guide', page: '/dining.html' },
    { slot: 'deals', label: 'Member Deals', page: '/deals.html' },
    { slot: 'events', label: 'Events', page: '/events/index.html' },
    { slot: 'jobs', label: 'Jobs Board', page: '/jobs/index.html' },
    { slot: 'real-estate', label: 'Real Estate', page: '/real-estate.html' },
    { slot: 'news', label: 'Valley Biz Buzz', page: '/community/news.html' },
  ];
  const guides = readGuides().map((g) => ({ slot: 'guide:' + g.slug, label: 'Guide — ' + g.title, page: '/guides/' + g.slug }));
  return fixed.concat(guides);
}
// Public: resolve one or more slots to their featured member cards.
router.get('/featured', async (req, res) => {
  try {
    const want = String(req.query.slots || req.query.slot || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 12);
    if (!want.length) return res.json({ featured: {} });
    const map = await repo.getPlacements();
    const ids = want.map((s) => map[s]).filter(Boolean);
    const out = {};
    if (ids.length) {
      const all = (await loadMembersPublic()).members;
      const byId = Object.fromEntries(all.map((m) => [m.id, m]));
      for (const s of want) if (map[s] && byId[map[s]]) out[s] = byId[map[s]];
    }
    res.json({ featured: out });
  } catch (e) { console.error('featured', e); res.status(500).json({ error: 'failed' }); }
});
router.get('/admin/placements', requireAdmin, async (_req, res) => {
  try {
    const map = await repo.getPlacements();
    const { members } = await loadMembersFull();
    const byId = Object.fromEntries(members.map((m) => [m.id, m]));
    const placements = placementSlots().map((s) => ({
      ...s,
      memberId: map[s.slot] || null,
      memberName: map[s.slot] && byId[map[s.slot]] ? byId[map[s.slot]].name : null,
    }));
    res.json({ placements });
  } catch (e) { console.error(e); res.status(500).json({ error: 'failed' }); }
});
router.post('/admin/placements', requireAdmin, async (req, res) => {
  const b = req.body || {};
  const slot = String(b.slot || '');
  if (!placementSlots().some((s) => s.slot === slot)) return res.status(400).json({ error: 'Unknown placement slot.' });
  const memberId = b.memberId ? String(b.memberId) : null;
  if (memberId) {
    const exists = (await loadMembersFull()).members.some((m) => m.id === memberId);
    if (!exists) return res.status(404).json({ error: 'Member not found.' });
  }
  try { await repo.setPlacement(slot, memberId); res.json({ ok: true, slot, memberId }); }
  catch (e) { console.error(e); res.status(500).json({ error: 'save failed' }); }
});

// ── Home "Featured this week" spotlight ──────────────────────
// The top-right card on the homepage. Blank until staff pick a member OR upload
// an image (Chamber feedback). Stored in the placements store under the reserved
// 'home' slot: a plain member id, or a JSON string {image,caption,href}.
function parseSpotlight(raw) {
  if (!raw) return null;
  if (typeof raw === 'string' && raw[0] === '{') {
    try { const o = JSON.parse(raw); if (o && o.image) return { type: 'image', image: o.image, caption: o.caption || '', href: o.href || '' }; } catch (e) { /* fall through */ }
  }
  return { type: 'member', memberId: String(raw) };
}
router.get('/home-spotlight', async (_req, res) => {
  try {
    const sp = parseSpotlight((await repo.getPlacements()).home);
    if (!sp) return res.json({ spotlight: null });
    if (sp.type === 'image') return res.json({ spotlight: sp });
    const m = (await loadMembersPublic()).members.find((x) => x.id === sp.memberId);
    return res.json({ spotlight: m ? { type: 'member', member: m } : null });
  } catch (e) { console.error('home-spotlight', e); res.status(500).json({ error: 'failed' }); }
});
router.get('/admin/home-spotlight', requireAdmin, async (_req, res) => {
  try {
    const sp = parseSpotlight((await repo.getPlacements()).home);
    let memberName = null;
    if (sp && sp.type === 'member') {
      const m = (await loadMembersFull()).members.find((x) => x.id === sp.memberId);
      memberName = m ? m.name : null;
    }
    res.json({ spotlight: sp, memberName });
  } catch (e) { console.error(e); res.status(500).json({ error: 'failed' }); }
});
router.post('/admin/home-spotlight', requireAdmin, async (req, res) => {
  const b = req.body || {};
  try {
    let value = null;
    if (b.memberId) {
      const exists = (await loadMembersFull()).members.some((m) => m.id === String(b.memberId));
      if (!exists) return res.status(404).json({ error: 'Member not found.' });
      value = String(b.memberId);
    } else if (b.image) {
      value = JSON.stringify({ image: String(b.image).slice(0, 800), caption: String(b.caption || '').slice(0, 200), href: String(b.href || '').slice(0, 800) });
    }
    await repo.setPlacement('home', value);
    res.json({ ok: true });
  } catch (e) { console.error(e); res.status(500).json({ error: 'save failed' }); }
});

// ── Homepage popup (the "shows-once" promo over the homepage) ──
// Editable from Admin → Sponsorships so the office can swap the image/text and
// sell the placement, instead of it being hardcoded (Diana, Jul 16 2026).
const POPUP_KEY = 'homePopup';
/* Default = OFF. It used to default to the July 25 Gala, which meant a site
   with no popup saved would interrupt every visitor with a past event (Felicia,
   Jul 30 2026). The office turns one on in Admin → Homepage Management when
   there is something to promote, and gives it an end date. */
const POPUP_DEFAULT = {
  enabled: false,
  image: '',
  // A YouTube/Vimeo link plays in the popup instead of showing the image
  // (Diana, Sep 2026 — the welcome video). The office pastes the same link they
  // put on the Videos page; nothing needs uploading and no file is copied here.
  video: '',
  title: '',
  subtitle: '',
  buttonLabel: '',
  href: '',
  retireAt: '', // ISO date; blank = never auto-hide (the admin warns about this)
};
async function loadPopup() {
  try { const raw = await repo.getSetting(POPUP_KEY); return raw ? { ...POPUP_DEFAULT, ...JSON.parse(raw) } : { ...POPUP_DEFAULT }; }
  catch { return { ...POPUP_DEFAULT }; }
}
function cleanPopup(b) {
  return {
    enabled: !!b.enabled,
    image: clampUrl(b.image),
    video: clampUrl(b.video),
    title: String(b.title || '').slice(0, 160),
    subtitle: String(b.subtitle || '').slice(0, 240),
    buttonLabel: String(b.buttonLabel || '').slice(0, 80),
    href: clampUrl(b.href),
    retireAt: /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2})?/.test(String(b.retireAt || '')) ? String(b.retireAt).slice(0, 25) : '',
  };
}
// ── Valley Biz Buzz page settings (backend/bizbuzz.js) ──────
router.get('/bizbuzz-page', async (_req, res) => {
  res.json({ page: await loadBizBuzz(repo) });
});
router.get('/admin/bizbuzz-page', requireAdmin, async (_req, res) => {
  res.json({ page: await loadBizBuzz(repo) });
});
router.post('/admin/bizbuzz-page', requireAdmin, async (req, res) => {
  try {
    const page = cleanBizBuzz(req.body || {});
    await repo.setSetting(BIZBUZZ_KEY, JSON.stringify(page));
    res.json({ ok: true, page });
  } catch (e) { console.error('bizbuzz save', e); res.status(500).json({ error: 'Could not save. Try again.' }); }
});

router.get('/home-popup', async (_req, res) => {
  try { res.json({ popup: await loadPopup() }); }
  catch (e) { console.error('home-popup', e); res.status(500).json({ error: 'failed' }); }
});
router.get('/admin/home-popup', requireAdmin, async (_req, res) => {
  try { res.json({ popup: await loadPopup() }); }
  catch (e) { console.error(e); res.status(500).json({ error: 'failed' }); }
});
router.post('/admin/home-popup', requireAdmin, async (req, res) => {
  try {
    const popup = cleanPopup(req.body || {});
    // A video popup needs no image — the player fills that space instead.
    if (popup.enabled && !popup.title) return res.status(400).json({ error: 'An enabled popup needs a title.' });
    if (popup.enabled && !popup.image && !popup.video) return res.status(400).json({ error: 'An enabled popup needs either a picture or a video link.' });
    await repo.setSetting(POPUP_KEY, JSON.stringify(popup));
    res.json({ ok: true, popup });
  } catch (e) { console.error('home-popup save', e); res.status(500).json({ error: 'save failed' }); }
});

/* ── Payment portal catalog (Felicia, Jul 29 2026) ──────────
   "Instead of them typing it in, they can choose from a drop down." The things
   people actually pay the Chamber for, with prices, so nobody guesses an amount
   and the office stops making correction calls. Office-editable in
   Admin → Pay Log, and this seed is the list Felicia named on the call —
   she is sending the confirmed prices, which drop straight in here. */
const PAY_ITEMS_KEY = 'payItems';
const PAY_ITEMS_DEFAULT = [
  { label: 'Breakfast tickets', amount: null, note: 'Monthly membership breakfast' },
  { label: 'Mixer tickets', amount: null, note: 'Evening networking mixer' },
  { label: 'Name badge', amount: null, note: 'Member name badge' },
  { label: 'Membership renewal', amount: null, note: 'Annual renewal — amount varies by level' },
  { label: 'New membership', amount: null, note: 'First-year dues' },
  { label: 'Sponsorship', amount: null, note: 'Event or program sponsorship' },
  { label: 'Program ad', amount: null, note: 'Ad in an event program' },
];
function cleanPayItems(raw) {
  const list = Array.isArray(raw) ? raw : [];
  return list.slice(0, 40).map((i) => ({
    label: String((i && i.label) || '').slice(0, 80),
    // null = "the office will tell you" → the payer types the amount.
    amount: i && i.amount !== '' && i.amount != null && !isNaN(Number(i.amount)) ? Number(i.amount) : null,
    note: String((i && i.note) || '').slice(0, 140),
  })).filter((i) => i.label);
}
async function loadPayItems() {
  try {
    const raw = await repo.getSetting(PAY_ITEMS_KEY);
    if (!raw) return PAY_ITEMS_DEFAULT;
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const clean = cleanPayItems(parsed);
    return clean.length ? clean : PAY_ITEMS_DEFAULT;
  } catch (e) { return PAY_ITEMS_DEFAULT; }
}
router.get('/pay-items', async (_req, res) => {
  try { res.json({ ok: true, items: await loadPayItems() }); }
  catch (e) { res.json({ ok: true, items: PAY_ITEMS_DEFAULT }); }
});
router.get('/admin/pay-items', requireAdmin, async (_req, res) => {
  try { res.json({ ok: true, items: await loadPayItems() }); }
  catch (e) { res.status(500).json({ error: 'Could not load the payment list.' }); }
});
router.post('/admin/pay-items', requireAdmin, async (req, res) => {
  try {
    const items = cleanPayItems(req.body && req.body.items);
    await repo.setSetting(PAY_ITEMS_KEY, JSON.stringify(items));
    res.json({ ok: true, items });
  } catch (e) { console.error('pay-items save', e); res.status(500).json({ error: 'Could not save the payment list.' }); }
});

/* ══ Photo albums (Diana, Jul 30 2026) ══════════════════════════════════
   "A photo gallery for the Black and White Gala … a photo gallery for events
   or whatever the admins want to create. Especially to associate with the
   groups so that the members and group managers are encouraged to share
   activity. All the images should be shareable to social."

   An album is ONE post row (type 'album') carrying its photos in `meta`, not a
   row per photo — adding a photo is a single PATCH, and an album renders from
   one fetch. It can hang off an event, a group, both, or neither (a standalone
   album like the Gala). Per Michael, uploads go live immediately: no approval
   queue, because a queue is exactly the friction that stops members posting.
   Captions still run through flagContent, and the office can lock an album. */
// Raised from 300 on Oct 29 2026 for the 351-photo Food & Wine Tour set. The
// grid loads thumbnails lazily, so the page cost is in what is scrolled to.
const ALBUM_PHOTO_CAP = 500;
/* A photo URL is rendered both as <img src> AND as the <a href> behind the
   lightbox, so it has to be scheme-checked — clampUrl only trims length, and a
   `javascript:` href would run on click. Site-relative, http(s) and inline
   image data only. */
function safePhotoUrl(raw) {
  const u = clampUrl(raw);
  if (!u) return '';
  if (u.startsWith('/') && !u.startsWith('//')) return u;
  if (/^https?:\/\//i.test(u)) return u;
  if (/^data:image\/(png|jpe?g|gif|webp|avif);base64,/i.test(u)) return u;
  return '';
}
function cleanPhotos(raw) {
  return (Array.isArray(raw) ? raw : []).slice(0, ALBUM_PHOTO_CAP).map((p) => {
    const url = safePhotoUrl(typeof p === 'string' ? p : (p && p.url));
    if (!url) return null;
    return {
      url,
      // Grid thumbnail. The album page used to put the FULL-SIZE photo in every
      // grid tile, so a 180-photo album pulled ~30MB on a phone before anyone
      // clicked anything. Optional and back-compatible: photos saved before
      // this have no thumb and simply fall back to `url` (Aug 5 2026, for the
      // 683-photo Gala set).
      thumb: safePhotoUrl(p && p.thumb) || '',
      caption: String((p && p.caption) || '').slice(0, 180),
      by: String((p && p.by) || '').slice(0, 80),
      at: (p && p.at) || new Date().toISOString(),
      // Where an imported photo came from, so running the same Lightroom link
      // again adds only what is missing (album-import.js).
      ...(/^lr:[0-9a-f]{32}$/.test(String((p && p.src) || '')) ? { src: p.src } : {}),
    };
  }).filter(Boolean);
}
function albumOut(p, full) {
  const meta = p.meta || {};
  const photos = Array.isArray(meta.photos) ? meta.photos : [];
  const base = {
    id: p.id,
    title: p.title || 'Photos',
    body: p.body || '',
    // Cover falls back to the first photo, so an album is never a blank card.
    // Prefer its thumbnail: the gallery page shows every album's cover at card
    // size, so full-size covers made that page heavy for no visible gain.
    cover: p.imageUrl || (photos[0] && (photos[0].thumb || photos[0].url)) || '',
    count: photos.length,
    eventId: meta.eventId || '',
    groupSlug: meta.groupSlug || '',
    locked: !!meta.locked,
    music: meta.music || '',
    musicCredit: meta.musicCredit || '',
    created: p.created,
  };
  return full ? { ...base, photos } : base;
}
/* One-time (Oct 30 2026): Robyn Richardson asked for "RichardsonPortraits.com"
   after her name on the Food & Wine Tour album's credit line. Only if the line
   is still the one the import wrote; the office can edit it in Admin now. */
export const ALBUM_CREDIT_FIX = { id: 'alb-mvu3wnlq', from: 'Photos by Robyn Richardson.', to: 'Photos by Robyn Richardson, RichardsonPortraits.com' };
// The new credit line when this is the album and its line is untouched; else null.
export function albumCreditFix(a) {
  return a && a.id === ALBUM_CREDIT_FIX.id && String(a.body || '').trim() === ALBUM_CREDIT_FIX.from ? ALBUM_CREDIT_FIX.to : null;
}
let _albumCreditChecked = false;
export async function applyAlbumCreditFix() {
  if (_albumCreditChecked) return;
  _albumCreditChecked = true;
  const KEY = 'albumCredit-20261030';
  try {
    if (await repo.getSetting(KEY)) return;
    const a = (await repo.listPosts({ type: 'album' })).find((x) => x.id === ALBUM_CREDIT_FIX.id);
    let note = 'left alone (changed, or not found)';
    const to = albumCreditFix(a);
    if (to) {
      await repo.updatePost(a.id, { body: to });
      note = 'credit line set';
    }
    await repo.setSetting(KEY, `${note} @ ${new Date().toISOString()}`);
    console.log(`[albums] Food & Wine Tour credit: ${note}`);
  } catch (e) { _albumCreditChecked = false; console.error('album credit fix failed (will retry)', e); }
}
async function loadAlbums() {
  await applyAlbumCreditFix();
  return (await repo.listPosts({ type: 'album', status: 'approved' }));
}
router.get('/albums', async (req, res) => {
  try {
    const ev = String(req.query.event || '').trim();
    const grp = String(req.query.group || '').trim().toLowerCase();
    let list = await loadAlbums();
    if (ev) list = list.filter((p) => (p.meta || {}).eventId === ev);
    if (grp) list = list.filter((p) => String((p.meta || {}).groupSlug || '').toLowerCase() === grp);
    res.json({ ok: true, albums: list.map((p) => albumOut(p, false)) });
  } catch (e) { console.error('albums list', e); res.json({ ok: true, albums: [] }); }
});
router.get('/albums/:id', async (req, res) => {
  try {
    const p = (await loadAlbums()).find((x) => x.id === req.params.id);
    if (!p) return res.status(404).json({ error: 'Album not found.' });
    res.json({ ok: true, album: albumOut(p, true) });
  } catch (e) { console.error('album get', e); res.status(500).json({ error: 'Could not load the album.' }); }
});
// Shared writer for both the admin editor and a member adding shots.
async function saveAlbum(id, body, existing) {
  const meta = { ...((existing && existing.meta) || {}) };
  if (body.photos !== undefined) meta.photos = cleanPhotos(body.photos);
  if (body.eventId !== undefined) meta.eventId = String(body.eventId || '').slice(0, 60);
  if (body.groupSlug !== undefined) meta.groupSlug = String(body.groupSlug || '').slice(0, 80);
  if (body.locked !== undefined) meta.locked = !!body.locked;
  // Optional soundtrack for the slideshow ("Play as a video"). Scheme-checked
  // like a photo URL — it becomes an <audio src> on a public page. Office-only:
  // the member photo-add route never reaches saveAlbum's music branch.
  if (body.music !== undefined) meta.music = safePhotoUrl(body.music);
  if (body.musicCredit !== undefined) meta.musicCredit = String(body.musicCredit || '').slice(0, 200);
  meta.photos = cleanPhotos(meta.photos);
  const patch = {
    title: String(body.title || (existing && existing.title) || 'Photos').slice(0, 120),
    body: String(body.body != null ? body.body : ((existing && existing.body) || '')).slice(0, 2000),
    imageUrl: body.cover !== undefined ? safePhotoUrl(body.cover) : ((existing && existing.imageUrl) || ''),
    status: 'approved',
    meta,
  };
  if (existing) { await repo.updatePost(id, patch); return { ...existing, ...patch }; }
  const post = { id, type: 'album', authorId: body.authorId || '', authorName: body.authorName || '', ...patch };
  await repo.addPost(post);
  return post;
}
router.post('/admin/albums', requireAdmin, async (req, res) => {
  try {
    const b = req.body || {};
    if (!String(b.title || '').trim()) return res.status(400).json({ error: 'Give the album a name.' });
    const id = 'alb-' + Date.now().toString(36);
    const saved = await saveAlbum(id, { ...b, authorName: req.user.name || 'Chamber office' }, null);
    res.json({ ok: true, album: albumOut(saved, true) });
  } catch (e) { console.error('album create', e); res.status(500).json({ error: 'Could not create the album.' }); }
});
router.patch('/admin/albums/:id', requireAdmin, async (req, res) => {
  try {
    const existing = (await repo.listPosts({ type: 'album' })).find((x) => x.id === req.params.id);
    if (!existing) return res.status(404).json({ error: 'Album not found.' });
    const saved = await saveAlbum(req.params.id, req.body || {}, existing);
    res.json({ ok: true, album: albumOut(saved, true) });
  } catch (e) { console.error('album save', e); res.status(500).json({ error: 'Could not save the album.' }); }
});
router.delete('/admin/albums/:id', requireAdmin, async (req, res) => {
  try { await repo.deletePost(req.params.id); res.json({ ok: true }); }
  catch (e) { console.error('album delete', e); res.status(500).json({ error: 'Could not delete the album.' }); }
});

/* Import from a Lightroom share link (backend/album-import.js, Oct 29 2026 —
   Robyn Richardson's 351 Food & Wine Tour photos). The office pastes the
   link; with no albumId a new album is made, named after the Lightroom one
   and credited to the photographer. A few minutes of downloading, so it runs
   as a job the admin page polls. */
const albumImports = new Map();
async function runAlbumImport(job, lr) {
  const current = async () => (await repo.listPosts({ type: 'album' })).find((x) => x.id === job.albumId);
  const start = await current();
  const startPhotos = ((start && start.meta) || {}).photos || [];
  const coverSrc = lr.coverId ? 'lr:' + lr.coverId : '';
  const imported = [];
  let coverUrl = '';
  // Each save re-reads the album and puts back any of this import's photos
  // that are missing: the admin page saves an album by sending its whole photo
  // list, so a rename mid-import would otherwise drop what arrived meanwhile.
  const commit = async (batch) => {
    imported.push(...batch);
    const hit = batch.find((p) => p.src === coverSrc);
    if (hit) coverUrl = hit.thumb || hit.url;
    const a = await current();
    if (!a) throw new Error('The album was deleted during the import.');
    const meta = { ...(a.meta || {}) };
    const cur = meta.photos || [];
    const there = new Set(cur.map((p) => p.src).filter(Boolean));
    const photos = cleanPhotos([...cur, ...imported.filter((p) => !there.has(p.src))]);
    const patch = { meta: { ...meta, photos } };
    if (!a.imageUrl && coverUrl) patch.imageUrl = coverUrl;
    await repo.updatePost(a.id, patch);
  };
  const tags = String(job.title || '').slice(0, 300);
  const store = async (buffer, name, isThumb) => {
    const id = 'asset-' + Date.now().toString(36) + randomBytes(3).toString('hex');
    await repo.addAsset({
      id, memberId: null, kind: 'photo', mime: 'image/jpeg', buffer,
      name: (String(name || 'photo').replace(/\.[a-z0-9]{2,5}$/i, '') + (isThumb ? ' (thumbnail)' : '')).slice(0, 160),
      tags,
    });
    return '/api/assets/' + id;
  };
  try {
    const result = await albumImport.copyPhotos({
      photos: lr.photos,
      have: new Set(startPhotos.map((p) => p.src).filter(Boolean)),
      room: ALBUM_PHOTO_CAP - startPhotos.length,
      by: lr.author,
      fetchImage: albumImport.fetchImage,
      store, commit,
      onProgress: (p) => Object.assign(job, p),
    });
    Object.assign(job, result, { state: 'done' });
  } catch (e) {
    console.error('album import', job.albumId, e);
    Object.assign(job, { state: 'error', error: e.message || 'The import stopped.' });
  }
}
router.post('/admin/albums/import', requireAdmin, async (req, res) => {
  const b = req.body || {};
  let lr;
  try { lr = await albumImport.readLightroomAlbum(b.url, albumImport.fetchText); }
  catch (e) { return res.status(400).json({ error: e.message || 'Could not open that Lightroom album.' }); }
  try {
    let album;
    if (b.albumId) {
      album = (await repo.listPosts({ type: 'album' })).find((x) => x.id === b.albumId);
      if (!album) return res.status(404).json({ error: 'Album not found.' });
    } else {
      album = await saveAlbum('alb-' + Date.now().toString(36), {
        title: String(b.title || '').trim() || lr.title || 'Photos',
        body: lr.author ? `Photos by ${lr.author}.` : '',
        eventId: b.eventId || '', groupSlug: b.groupSlug || '', photos: [],
        authorName: req.user.name || 'Chamber office',
      }, null);
    }
    const jobId = 'imp-' + Date.now().toString(36) + randomBytes(2).toString('hex');
    const job = { state: 'running', albumId: album.id, title: album.title, total: lr.photos.length, done: 0, added: 0, skipped: 0, failed: 0, overCap: 0 };
    albumImports.set(jobId, job);
    res.json({ ok: true, jobId, albumId: album.id, title: album.title, total: lr.photos.length, author: lr.author });
    runAlbumImport(job, lr);
  } catch (e) { console.error('album import start', e); res.status(500).json({ error: 'Could not start the import.' }); }
});
/* One-time: Robyn Richardson's Food & Wine Tour 2026 album (Michael,
   Oct 29 2026: "Why isn't it there? Add it!"). There is no write path to the
   production database but the site itself, so the server imports it once,
   after startup, onto the Cheers to 20 Years Food and Wine event. Resumable:
   the marker holds the album id until every photo is in, and a restart picks
   up where it stopped (photos already there are skipped by Lightroom id). */
export const FOOD_WINE_IMPORT = { key: 'albumImport-foodWine-20261029', link: 'https://adobe.ly/4zlPbgp', eventId: 'le-11262' };
export async function importFoodWineAlbum() {
  const { key, link, eventId } = FOOD_WINE_IMPORT;
  try {
    const raw = await repo.getSetting(key);
    let state = {};
    try { state = raw ? JSON.parse(raw) : {}; } catch { state = {}; }
    if (state.done) return state;
    const lr = await albumImport.readLightroomAlbum(link, albumImport.fetchText);
    let album = state.albumId && (await repo.listPosts({ type: 'album' })).find((x) => x.id === state.albumId);
    if (!album) {
      if (state.albumId) return state;   // the office deleted it: leave it deleted
      album = await saveAlbum('alb-' + Date.now().toString(36), {
        title: lr.title || 'Food & Wine Tour 2026',
        body: lr.author ? `Photos by ${lr.author}.` : '',
        eventId, photos: [], authorName: 'Chamber office',
      }, null);
      await repo.setSetting(key, JSON.stringify({ albumId: album.id, started: new Date().toISOString() }));
    }
    const job = { state: 'running', albumId: album.id, title: album.title, total: lr.photos.length, done: 0, added: 0, skipped: 0, failed: 0, overCap: 0 };
    albumImports.set('imp-foodwine', job);
    await runAlbumImport(job, lr);
    const out = { albumId: album.id, added: job.added, skipped: job.skipped, failed: job.failed };
    if (job.state === 'done' && !job.failed) await repo.setSetting(key, JSON.stringify({ ...out, done: new Date().toISOString() }));
    console.log(`[albums] Food & Wine Tour import: ${job.state}, ${job.added} added, ${job.skipped} already there, ${job.failed} failed`);
    return out;
  } catch (e) { console.error('[albums] Food & Wine Tour import', e); return null; }
}
router.get('/admin/albums/import/:jobId', requireAdmin, (req, res) => {
  const job = albumImports.get(req.params.jobId);
  if (!job) return res.status(404).json({ error: 'That import is no longer running. Reload the page to see the album.' });
  res.json({ ok: true, ...job });
});
/* Members and group managers adding to an album. This is the whole point of
   the feature per Diana — the people who were AT the mixer have the photos. */
router.get('/me/albums', auth.requireAuth(), async (req, res) => {
  try {
    // groupsLedBy, not managedGroups — a roster chair (Leader/Chair/Co-Chair)
    // leads her group everywhere else on the site, so she can manage its
    // albums too (Aug 20 2026; before this, only the named manager email
    // counted and most groups name the office).
    const mine = (await groupsLedBy(req.user)).map((g) => String(g.slug).toLowerCase());
    res.json({
      ok: true,
      canAdd: !!req.user.mid || mine.length > 0,
      myGroups: mine,
      albums: (await loadAlbums()).map((p) => albumOut(p, false)),
    });
  } catch (e) { console.error('me albums', e); res.json({ ok: true, canAdd: false, myGroups: [], albums: [] }); }
});
router.post('/me/albums/:id/photos', auth.requireAuth(), async (req, res) => {
  try {
    const existing = (await repo.listPosts({ type: 'album' })).find((x) => x.id === req.params.id);
    if (!existing) return res.status(404).json({ error: 'Album not found.' });
    const meta = existing.meta || {};
    const managed = (await groupsLedBy(req.user)).map((g) => String(g.slug).toLowerCase());
    const managesThis = meta.groupSlug && managed.includes(String(meta.groupSlug).toLowerCase());
    if (meta.locked && !managesThis) {
      return res.status(403).json({ error: 'This album is closed to new photos — contact the Chamber office.' });
    }
    if (!req.user.mid && !managed.length) {
      return res.status(403).json({ error: 'Only Chamber members can add photos.' });
    }
    const adding = cleanPhotos(req.body && req.body.photos);
    if (!adding.length) return res.status(400).json({ error: 'Pick at least one photo.' });
    const bad = flagContent(adding.map((p) => p.caption).join(' '));
    if (bad) return res.status(400).json({ error: bad });
    let who = req.user.name || req.user.sub;
    try { who = (await loadMembersFull()).members.find((m) => m.id === req.user.mid)?.name || who; } catch (e) {}
    const stamped = adding.map((p) => ({ ...p, by: p.by || who }));
    const photos = cleanPhotos([...(meta.photos || []), ...stamped]);
    if (photos.length > ALBUM_PHOTO_CAP) return res.status(400).json({ error: `An album holds up to ${ALBUM_PHOTO_CAP} photos.` });
    await repo.updatePost(existing.id, { meta: { ...meta, photos } });
    res.json({ ok: true, added: stamped.length, count: photos.length });
  } catch (e) { console.error('album add photos', e); res.status(500).json({ error: 'Could not add the photos.' }); }
});

/* ══ Ambassador / volunteer tracker (Felicia, Jul 29 2026) ══
   "We have ambassadors that volunteer for things and they can accumulate
   points." An ambassador signs in, claims a role at an upcoming event
   ("registration at the Aug 5 breakfast"), and the office sees who covered
   what plus a running total per person. Tiers are point thresholds the office
   sets, because Felicia said they had not settled on names yet. */
/* Points are OFF until the Chamber decides it wants a scoring system. Felicia,
   Jul 30 2026: "Points taking a backseat. We do not have a point system at this
   moment." Members were being shown a big points total and a tier name for a
   scheme that does not exist. The tracker still records who covered which role
   at which event — that part is useful on its own — it just stops keeping
   score. The office flips this on from Admin → Ambassador Tracker when they
   have settled on one. */
const VOL_POINTS_KEY = 'volunteerPointsOn';
async function pointsOn() {
  try { return String(await repo.getSetting(VOL_POINTS_KEY) || '') === '1'; }
  catch { return false; }
}
const VOL_TIERS_KEY = 'volunteerTiers';
const VOL_TIERS_DEFAULT = [
  { name: 'Bronze Ambassador', min: 0 },
  { name: 'Silver Ambassador', min: 25 },
  { name: 'Gold Ambassador', min: 60 },
  { name: 'Platinum Ambassador', min: 120 },
];
/* The five contribution tiers, verbatim from Diana's "Ambassador Tiers.xlsx"
   (Sep 4 2026). Her sheet opens with "These tiers describe the type and effort
   of the contribution—not the value of the person" — so these are KINDS of
   work, not a ranking, and deliberately have nothing to do with the points
   ladder in volunteerTiers.

   Tiers 2, 3 and 4 happen at an event and the existing sign-up sheet covers
   them. Tiers 1 and 5 do not happen at an event at all — a social post, a
   review, a Buddy check-in, a referral — and until now there was nowhere to
   record them, which is the real reason an ambassador could not "enter their
   activity on the tracker". */
const CONTRIBUTION_TIERS = [
  { id: 'tier1', name: 'Tier 1 — Connect & Promote',
    track: 'Posts/engagement • businesses helped • reviews provided' },
  { id: 'tier2', name: 'Tier 2 — Represent & Engage',
    track: 'Events represented • ribbon cuttings • breakfasts/mixers' },
  { id: 'tier3', name: 'Tier 3 — Serve at Events',
    track: 'Event • role • hours/shift • impact' },
  { id: 'tier4', name: 'Tier 4 — Hands-on Event Support',
    track: 'Specific tasks completed • event • time commitment' },
  { id: 'tier5', name: 'Tier 5 — Grow & Retain (Member TLC)',
    track: 'Buddy TLC • Buddy Report • member engagement/retention • new members referred' },
];
/* The 30-Day Ambassador Challenge, from page 12 of Diana's Ambassador Training
   deck (sent to Sheryl Tratner, Aug 25 2026, for the Sept 18 workshop). Her
   deck states each as a 30-day GOAL with a count — "Welcome 5 members you do
   not already know" — but the tracker records one thing at a time, so each is
   phrased here as the single act. Her list, one for one, in her order.

   `tier` is the contribution tier the preset selects by default and the person
   can change; the last two map to none of the five cleanly, so they set no
   tier rather than a guessed one. */
const CHALLENGE_PRESETS = [
  { id: 'ch1', tier: 'tier2', label: 'Attended a Chamber event or meeting' },
  { id: 'ch2', tier: 'tier5', label: 'Welcomed a member I did not already know' },
  { id: 'ch3', tier: 'tier5', label: 'Made a member-to-member introduction' },
  { id: 'ch4', tier: 'tier5', label: 'Invited a prospective member to a Chamber experience' },
  { id: 'ch5', tier: 'tier2', label: 'Visited or learned about a Network / Connection Circle' },
  { id: 'ch6', tier: 'tier1', label: 'Shared a Chamber or member post on social media' },
  { id: 'ch7', tier: '',      label: 'Learned the Chamber website well enough to help a member' },
  { id: 'ch8', tier: '',      label: 'Identified a way to strengthen the Ambassador program' },
];

const LOGGED_CAP = 200;   // per member, so the form cannot be used to flood the tracker

// Starting point for events that have no roles set — the tasks Felicia named
// plus the usual mixer/breakfast jobs. The office edits these per event.
/* The jobs at a breakfast or mixer, two people each (Felicia, Nov 5 2026:
   "1) Greeter 2) Name Tags 3) Check In 4) Floater 5) Packing Items Up").
   Admin → Events → Volunteer roles → "+ Add the breakfast/mixer jobs" adds
   these; keep admin.js BREAKFAST_JOBS the same list. */
export const BREAKFAST_MIXER_ROLES = [
  { role: 'Greeter', points: 8, needed: 2 },
  { role: 'Name Tags', points: 6, needed: 2 },
  { role: 'Check In', points: 10, needed: 2 },
  { role: 'Floater', points: 8, needed: 2 },
  { role: 'Packing Items Up', points: 8, needed: 2 },
];
const VOL_ROLE_SUGGESTIONS = [
  ...BREAKFAST_MIXER_ROLES,
  { role: 'Setup', points: 8, needed: 2 },
  { role: 'Raffle / prizes', points: 6, needed: 1 },
  { role: 'Photographer', points: 6, needed: 1 },
];
function cleanTiers(raw) {
  const list = Array.isArray(raw) ? raw : [];
  return list.slice(0, 12).map((t) => ({
    name: String((t && t.name) || '').slice(0, 60),
    min: Math.max(0, Math.min(100000, Number(t && t.min) || 0)),
  })).filter((t) => t.name).sort((a, b) => a.min - b.min);
}
async function loadTiers() {
  try {
    const raw = await repo.getSetting(VOL_TIERS_KEY);
    if (!raw) return VOL_TIERS_DEFAULT;
    const clean = cleanTiers(typeof raw === 'string' ? JSON.parse(raw) : raw);
    return clean.length ? clean : VOL_TIERS_DEFAULT;
  } catch (e) { return VOL_TIERS_DEFAULT; }
}
const tierFor = (tiers, pts) => {
  let out = tiers[0] ? tiers[0].name : '';
  for (const t of tiers) if (pts >= t.min) out = t.name;
  return out;
};
// Only confirmed shifts count toward points — a no-show should not earn a tier.
const countsForPoints = (v) => v.status !== 'no-show';

/* Who is covering which job at the coming events (Felicia, Nov 7 2026: "I
   am a bit confused ... where on the Ambassador page to look to see if they
   signed up", and Sheryl, the Ambassador chair, could not see it at all).
   One sheet per upcoming event that has jobs: each job, the names on it and
   how many are still open. Admin → Ambassadors shows it at the top, and so
   does the Ambassador Committee's Manage group page for its leaders. */
export function signupSheet(events, signups, today = new Date().toISOString().slice(0, 10)) {
  return (events || [])
    .filter((e) => e && e.date && e.date >= today && (e.status || 'approved') === 'approved'
      && Array.isArray(e.volunteerRoles) && e.volunteerRoles.length)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .map((e) => ({
      id: e.id, title: e.title || '', date: e.date, time: e.time || '', venue: e.venue || '',
      jobs: e.volunteerRoles.map((r) => {
        const who = (signups || []).filter((v) => v.eventId === e.id && v.role === r.role && v.status !== 'no-show');
        return {
          role: r.role, needed: r.needed,
          people: who.map((v) => ({ name: v.name || '', email: v.email || '', phone: v.phone || '' })),
          open: Math.max(0, r.needed - who.length),
          extra: Math.max(0, who.length - r.needed),   // signed up beyond the target
        };
      }),
    }));
}
const AMBASSADOR_GROUP_ID = 'grp-ambassador-committee';
router.get('/admin/volunteer-sheet', requireAdmin, async (_req, res) => {
  try { res.json({ ok: true, events: await sheetWithAsks(signupSheet(await loadEvents(), await repo.listVolunteers({}))) }); }
  catch (e) { console.error('volunteer sheet', e); res.status(500).json({ error: 'Could not load the sign-ups.' }); }
});
router.get('/me/group/:slug/volunteer-sheet', auth.requireAuth(), async (req, res) => {
  try {
    const g = await ledGroupOr403(req, res); if (!g) return;
    if (g.id !== AMBASSADOR_GROUP_ID) return res.status(404).json({ error: 'Only the Ambassador Committee has a sign-up sheet.' });
    res.json({ ok: true, events: await sheetWithAsks(signupSheet(await loadEvents(), await repo.listVolunteers({}))) });
  } catch (e) { console.error('leader volunteer sheet', e); res.status(500).json({ error: 'Could not load the sign-ups.' }); }
});

/* ── Ask Ambassadors to sign up (Diana, via Felicia, Nov 24 2026) ──
   Nobody had signed up for the Dec 2 breakfast, because nothing tells an
   Ambassador that jobs are posted: they only see them if they sign in. One
   click from Admin → Ambassadors, or from the Ambassador Committee's own
   sign-up list, emails every Ambassador the open jobs at that event with a
   button to their dashboard. Anyone already doing a job there is left out,
   each email is individually addressed, and the last send is recorded so
   the next person can see it went. */
const ambIsAmbassador = (m) => String(m.leaderStatus || '') === 'Ambassador'
  || (Array.isArray(m.designations) && m.designations.includes('Ambassador'));
const okAddr = (a) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(a || '').trim());

export function ambassadorAskEmail(ev, jobs, base, firstName = '') {
  const eh = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const site = String(base || 'https://woodlandhillscc.net').replace(/\/$/, '');
  const portal = `${site}/member/`;
  const d = /^\d{4}-\d{2}-\d{2}$/.test(String(ev.date || '')) ? new Date(ev.date + 'T12:00:00Z') : null;
  const day = d ? d.toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' }) : '';
  const short = d ? d.toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }) : '';
  const when = [day, tidyTime(ev.time || '')].filter(Boolean).join(' at ');
  const all = jobs || [];
  const line = (j) => (j.open > 0 ? `${j.open} of ${j.needed} still needed` : 'covered, more welcome');
  const title = ev.title || 'our next event';
  const subject = `Ambassadors needed: ${title}${short ? ` (${short})` : ''}`.replace(/[\r\n]+/g, ' ').slice(0, 160);
  const hi = `Hi ${firstName || 'there'},`;
  const lead = `We're asking every Ambassador to help at ${title}${when ? ` on ${when}` : ''}${ev.venue ? ` at ${ev.venue}` : ''}. Please pick a job, even if it already shows as covered.`;
  const how = 'Sign in, and under "Volunteer at an event" on your dashboard click the job you want. Signing up for a job also RSVPs you for the event.';
  const text = `${hi}\n\n${lead}\n\nThe jobs:\n${all.map((j) => `- ${j.role}: ${line(j)}`).join('\n')}\n\n${how}\n\nPick a job: ${portal}\n\n—\nWest Valley · Warner Center Chamber of Commerce · (818) 347-4737\n`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#111;max-width:600px">
    <p style="margin:0 0 12px">${eh(hi)}</p>
    <p style="margin:0 0 12px">${eh(lead)}</p>
    <table style="border-collapse:collapse;font-size:15px;margin:0 0 14px">
      ${all.map((j) => `<tr><td style="padding:4px 18px 4px 0;font-weight:bold">${eh(j.role)}</td><td style="padding:4px 0;color:#7a6a3a">${eh(line(j))}</td></tr>`).join('')}
    </table>
    <p style="margin:0 0 16px">${eh(how)}</p>
    <p style="margin:0 0 18px"><a href="${eh(portal)}" style="display:inline-block;padding:11px 20px;border-radius:8px;background:#1E5631;color:#ffffff;text-decoration:none;font-weight:bold">Pick a job</a></p>
    <p style="margin:18px 0 0;padding-top:10px;border-top:1px solid #ddd;color:#666;font-size:12px">West Valley · Warner Center Chamber of Commerce · (818) 347-4737</p>
  </div>`;
  return { subject, text, html };
}

// Who gets the ask: every Ambassador not already doing a job at this event.
// Their sign-in address first (that is where they sign up), else the listing's.
async function ambassadorAskTargets(ev) {
  const [{ members }, userList, signups] = await Promise.all([
    loadMembersFull(), users.listUsers().catch(() => []), repo.listVolunteers({ eventId: ev.id }),
  ]);
  const doing = new Set(signups.filter((v) => v.status !== 'no-show').map((v) => v.memberId));
  const loginsBy = new Map();
  for (const u of userList) {
    if (!u.memberId || !okAddr(u.email) || u.status === 'rejected') continue;
    if (!loginsBy.has(u.memberId)) loginsBy.set(u.memberId, []);
    loginsBy.get(u.memberId).push(String(u.email).toLowerCase());
  }
  const to = new Map(); const noEmail = []; let already = 0;
  for (const m of members.filter(ambIsAmbassador)) {
    if (doing.has(m.id)) { already++; continue; }
    const addrs = loginsBy.get(m.id) || (okAddr(m.email) ? [String(m.email).toLowerCase()] : []);
    if (!addrs.length) { noEmail.push(m.contactName || m.name); continue; }
    const first = String(m.contactName || '').trim().split(/\s+/)[0] || '';
    for (const a of addrs) if (!to.has(a)) to.set(a, first);
  }
  return { to, noEmail, already };
}

const ASK_KEY = (id) => `ambassadorAsk:${id}`;
async function lastAmbassadorAsk(id) {
  try { const v = await repo.getSetting(ASK_KEY(id)); return v ? JSON.parse(v) : null; } catch (e) { return null; }
}
async function sheetWithAsks(sheet) {
  return Promise.all(sheet.map(async (e) => ({ ...e, lastAsked: await lastAmbassadorAsk(e.id) })));
}

async function askAmbassadors(evId, req, { by = '', replyTo, fromName = '' } = {}) {
  const ev = (await loadEvents()).find((e) => e.id === String(evId));
  if (!ev) return { status: 404, error: 'That event no longer exists.' };
  const sheet = signupSheet([ev], await repo.listVolunteers({ eventId: ev.id }))[0];
  if (!sheet) return { status: 400, error: 'That event has no Ambassador jobs, or it has already happened.' };
  const { to, noEmail, already } = await ambassadorAskTargets(ev);
  const base = siteBase(req);
  let sent = 0;
  for (const [addr, first] of to) {
    const m = ambassadorAskEmail(ev, sheet.jobs, base, first);
    const r = await email.send({ to: addr, subject: m.subject, text: m.text, html: m.html, replyTo, fromName })
      .catch((e) => { console.error('ambassador ask', addr, e); return null; });
    if (r && r.ok) sent++;
  }
  const record = { at: new Date().toISOString(), by, sent };
  try { await repo.setSetting(ASK_KEY(ev.id), JSON.stringify(record)); } catch (e) {}
  return { ok: true, sent, alreadySignedUp: already, noEmail: noEmail.slice(0, 50), lastAsked: record };
}

router.post('/admin/events/:id/ask-ambassadors', requireAdmin, async (req, res) => {
  try {
    const r = await askAmbassadors(req.params.id, req, { by: (req.user && req.user.sub) || 'office', replyTo: email.notifyTo() });
    res.status(r.status || 200).json(r.status ? { error: r.error } : r);
  } catch (e) { console.error('ask ambassadors', e); res.status(500).json({ error: 'Could not send — please try again.' }); }
});
router.post('/me/group/:slug/ask-ambassadors/:eventId', auth.requireAuth(), async (req, res) => {
  try {
    const g = await ledGroupOr403(req, res); if (!g) return;
    if (g.id !== AMBASSADOR_GROUP_ID) return res.status(404).json({ error: 'Only the Ambassador Committee can do this.' });
    const lead = g.manager && okAddr(g.manager.email) ? g.manager : null;
    const r = await askAmbassadors(req.params.eventId, req, {
      by: req.user.sub, replyTo: (lead && lead.email) || req.user.sub, fromName: (lead && lead.name) || '',
    });
    res.status(r.status || 200).json(r.status ? { error: r.error } : r);
  } catch (e) { console.error('leader ask ambassadors', e); res.status(500).json({ error: 'Could not send — please try again.' }); }
});

// What an ambassador can sign up for: upcoming events that have roles defined,
// with the remaining headcount per role.
router.get('/me/volunteer/openings', auth.requireAuth(), async (_req, res) => {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const events = (await loadEvents()).filter((e) =>
      e.date && e.date >= today && (e.status || 'approved') === 'approved'
      && Array.isArray(e.volunteerRoles) && e.volunteerRoles.length);
    const signups = await repo.listVolunteers({});
    const out = events
      .sort((a, b) => String(a.date).localeCompare(String(b.date)))
      .map((e) => ({
        id: e.id, title: e.title, date: e.date, time: e.time || '', venue: e.venue || '',
        roles: e.volunteerRoles.map((r) => {
          const taken = signups.filter((s) => s.eventId === e.id && s.role === r.role && s.status !== 'no-show').length;
          return { ...r, taken, open: Math.max(0, r.needed - taken) };
        }),
      }));
    res.json({ ok: true, events: out, pointsOn: await pointsOn() });
  } catch (e) { console.error('volunteer openings', e); res.status(500).json({ error: 'Could not load the volunteer list.' }); }
});

/* Is this login an Ambassador? Exactly the rule the public Ambassadors page
   uses (initAmbassadors in js/chamber.js) — the member's own designation, set
   in Admin > Members. NOT the Ambassador Committee roster, which is empty; 22
   members carry the designation and they are who Diana means.

   This exists because the tracker card hid itself whenever there was nothing
   to sign up for, and no event has ever carried volunteer roles — so the card
   returned early for every member, every time. An ambassador signed in and
   there was no tracker on the page at all (Diana, Sep 4 2026: "the Ambassadors
   need to access the tracker"). For them the tracker IS the dashboard, so it
   shows whether or not anything is open. */
async function isAmbassador(user) {
  try {
    const m = await myMember(user && user.mid);
    if (!m) return false;
    return String(m.leaderStatus || '') === 'Ambassador'
      || (Array.isArray(m.designations) && m.designations.includes('Ambassador'));
  } catch { return false; }
}

// My shifts + my running total and tier.
router.get('/me/volunteer', auth.requireAuth(), async (req, res) => {
  try {
    if (!req.user.mid) return res.json({ ok: true, mine: [], points: 0, tier: '', ambassador: false });
    const mine = await repo.listVolunteers({ memberId: req.user.mid });
    const tiers = await loadTiers();
    const points = mine.filter(countsForPoints).reduce((s, v) => s + (Number(v.points) || 0), 0);
    const on = await pointsOn();
    res.json({ ok: true, mine, points, tier: tierFor(tiers, points), tiers, pointsOn: on,
      ambassador: await isAmbassador(req.user), contributionTiers: CONTRIBUTION_TIERS,
      challengePresets: CHALLENGE_PRESETS });
  } catch (e) { res.status(500).json({ error: 'Could not load your volunteer history.' }); }
});

router.post('/me/volunteer', auth.requireAuth(), async (req, res) => {
  const mid = req.user.mid;
  if (!mid) return res.status(400).json({ error: 'No member listing is linked to this account.' });
  const b = req.body || {};
  try {
    const ev = (await loadEvents()).find((e) => e.id === b.eventId);
    if (!ev) return res.status(404).json({ error: 'That event no longer exists.' });
    const role = (ev.volunteerRoles || []).find((r) => r.role === b.role);
    if (!role) return res.status(400).json({ error: 'That volunteer role is not on this event.' });
    const existing = await repo.listVolunteers({ eventId: ev.id });
    if (existing.some((v) => v.memberId === mid && v.role === role.role)) {
      return res.status(409).json({ error: 'You are already signed up for that role at this event.' });
    }
    // No cap (Sheryl, Nov 24 2026: "I want the ambassadors to be able to
    // volunteer no matter how many have already said so"). "People needed"
    // is the target the office sets, not a limit.
    const m = await myMember(mid);
    const vol = {
      id: 'vol-' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36),
      eventId: ev.id, eventTitle: ev.title || '', eventDate: ev.date || '',
      memberId: mid,
      name: (m && (m.contactName || m.name)) || req.user.sub,
      email: (m && m.email) || req.user.sub, phone: (m && m.phone) || '',
      role: role.role, points: Number(role.points) || 0,
      status: 'signed-up', note: String(b.note || '').slice(0, 300),
    };
    await repo.addVolunteer(vol);
    // The sign-up is their RSVP too. The person signed in is who is coming,
    // so their own sign-in address carries it.
    let rsvp = null;
    try { rsvp = await rsvpFromAmbassadorSignup(ev, { ...vol, email: req.user.sub || vol.email }, m && m.name, req); }
    catch (e) { console.error('ambassador rsvp', e); }
    res.json({ ok: true, rsvp: !!rsvp });
  } catch (e) { console.error('volunteer signup', e); res.status(500).json({ error: 'Could not sign you up — please try again.' }); }
});

/* Log a contribution that did not happen at an event (Diana, Sep 4 2026:
   "teach the ambassadors how to enter their activity on the tracker").
   Two of her five tiers — a social post, a review, a Buddy check-in, a
   referral — have no event to hang off, so the sign-up sheet could never
   record them.

   Points are always 0 here and any value in the body is ignored: what a
   contribution is worth is the office's call, set in Admin > Ambassadors
   exactly as it is for a shift. Nobody scores themselves. */
router.post('/me/volunteer/log', auth.requireAuth(), async (req, res) => {
  const mid = req.user.mid;
  if (!mid) return res.status(400).json({ error: 'No member listing is linked to this account.' });
  const b = req.body || {};
  const tier = CONTRIBUTION_TIERS.find((t) => t.id === b.tier);
  if (!tier) return res.status(400).json({ error: 'Pick which kind of contribution this was.' });
  const activity = String(b.activity || '').trim().slice(0, 120);
  if (!activity) return res.status(400).json({ error: 'Say in a few words what you did.' });
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(b.date || '')) ? b.date : new Date().toISOString().slice(0, 10);
  if (date > new Date().toISOString().slice(0, 10)) {
    return res.status(400).json({ error: 'That date is in the future — log it once you have done it.' });
  }
  try {
    const bad = flagContent(activity + ' ' + String(b.note || ''));
    if (bad) return res.status(400).json({ error: bad });
    const mine = await repo.listVolunteers({ memberId: mid });
    if (mine.filter((v) => v.status === 'logged').length >= LOGGED_CAP) {
      return res.status(429).json({ error: 'That is a lot of entries — check with the office before adding more.' });
    }
    const m = await myMember(mid);
    await repo.addVolunteer({
      id: 'vol-' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36),
      // No event: the tier name goes in the title column so the office's
      // tracker reads sensibly next to the event shifts.
      eventId: '', eventTitle: tier.name, eventDate: date,
      memberId: mid,
      name: (m && (m.contactName || m.name)) || req.user.sub,
      email: (m && m.email) || req.user.sub, phone: (m && m.phone) || '',
      role: activity, points: 0,
      status: 'logged', note: String(b.note || '').slice(0, 300),
    });
    res.json({ ok: true });
  } catch (e) { console.error('volunteer log', e); res.status(500).json({ error: 'Could not save that — please try again.' }); }
});

router.delete('/me/volunteer/:id', auth.requireAuth(), async (req, res) => {
  try {
    /* No member listing means no shifts of your own — and it MUST be checked
       here. listVolunteers ignored a falsy memberId and returned every row in
       the table, so `mine` was the whole tracker and this route would delete
       anyone's entry for a staff login or any account not linked to a listing.
       Harmless while the table was empty; not once ambassadors are asked to
       log their own contributions into it. */
    const mid = req.user.mid;
    if (!mid) return res.status(404).json({ error: 'That sign-up is not yours.' });
    const mine = await repo.listVolunteers({ memberId: mid });
    const gone = mine.find((v) => v.id === req.params.id);
    if (!gone) return res.status(404).json({ error: 'That sign-up is not yours.' });
    await repo.deleteVolunteer(req.params.id);
    // No jobs left at that event → the RSVP the sign-up filed comes off too.
    if (gone.eventId && !mine.some((v) => v.id !== gone.id && v.eventId === gone.eventId)) {
      try {
        const ev = (await loadEvents()).find((e) => e.id === gone.eventId);
        await dropAmbassadorRsvp(ev, req.user.sub, 'Ambassador cancelled their sign-up');
      } catch (e) { console.error('ambassador rsvp drop', e); }
    }
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Could not cancel that sign-up.' }); }
});

// Admin: every shift, plus the leaderboard the office asked to "look and see".
router.get('/admin/volunteers', requireAdmin, async (req, res) => {
  try {
    const all = await repo.listVolunteers(req.query.event ? { eventId: req.query.event } : {});
    const tiers = await loadTiers();
    const byPerson = new Map();
    for (const v of await repo.listVolunteers({})) {
      const key = v.memberId || (v.email || v.name || '').toLowerCase();
      if (!key) continue;
      const cur = byPerson.get(key) || { key, name: v.name, email: v.email || '', memberId: v.memberId || '', points: 0, shifts: 0, lastDate: '' };
      cur.shifts++;
      if (countsForPoints(v)) cur.points += Number(v.points) || 0;
      if (String(v.eventDate || '') > String(cur.lastDate)) cur.lastDate = v.eventDate || '';
      byPerson.set(key, cur);
    }
    const leaderboard = [...byPerson.values()]
      .map((p) => ({ ...p, tier: tierFor(tiers, p.points) }))
      .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
    res.json({ ok: true, volunteers: all, leaderboard, tiers, roleSuggestions: VOL_ROLE_SUGGESTIONS });
  } catch (e) { console.error('admin volunteers', e); res.status(500).json({ error: 'Could not load the volunteer tracker.' }); }
});

// Add a helper by hand — plenty of ambassadors sign up by phone or in person.
router.post('/admin/volunteers', requireAdmin, async (req, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim().slice(0, 120);
  if (!name) return res.status(400).json({ error: 'Whose name should go on the shift?' });
  try {
    let ev = null;
    if (b.eventId) ev = (await loadEvents()).find((e) => e.id === b.eventId) || null;
    const role = String(b.role || '').slice(0, 80);
    const fromEvent = ev && (ev.volunteerRoles || []).find((r) => r.role === role);
    await repo.addVolunteer({
      id: 'vol-' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36),
      eventId: ev ? ev.id : '', eventTitle: ev ? (ev.title || '') : String(b.eventTitle || '').slice(0, 200),
      eventDate: ev ? (ev.date || '') : String(b.eventDate || '').slice(0, 10),
      memberId: String(b.memberId || '') || null,
      name, email: String(b.email || '').slice(0, 160), phone: String(b.phone || '').slice(0, 40),
      role,
      points: b.points != null && b.points !== '' ? Math.max(0, Math.min(100, Number(b.points) || 0)) : (fromEvent ? fromEvent.points : 0),
      status: ['signed-up', 'confirmed', 'no-show'].includes(b.status) ? b.status : 'confirmed',
      note: String(b.note || '').slice(0, 300),
    });
    res.json({ ok: true });
  } catch (e) { console.error('admin volunteer add', e); res.status(500).json({ error: 'Could not add that volunteer.' }); }
});

router.patch('/admin/volunteers/:id', requireAdmin, async (req, res) => {
  const b = req.body || {};
  const patch = {};
  if (b.status !== undefined) {
    if (!['signed-up', 'confirmed', 'no-show'].includes(b.status)) return res.status(400).json({ error: 'Unknown status.' });
    patch.status = b.status;
  }
  if (b.points !== undefined) patch.points = Math.max(0, Math.min(100, Number(b.points) || 0));
  if (b.role !== undefined) patch.role = String(b.role).slice(0, 80);
  if (b.note !== undefined) patch.note = String(b.note).slice(0, 300);
  try {
    const ok = await repo.updateVolunteer(req.params.id, patch);
    if (!ok) return res.status(404).json({ error: 'That shift no longer exists.' });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Could not save that change.' }); }
});

router.delete('/admin/volunteers/:id', requireAdmin, async (req, res) => {
  try { await repo.deleteVolunteer(req.params.id); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ error: 'Could not remove that shift.' }); }
});

router.get('/admin/volunteer-tiers', requireAdmin, async (_req, res) => {
  try { res.json({ ok: true, tiers: await loadTiers(), pointsOn: await pointsOn() }); }
  catch (e) { res.status(500).json({ error: 'Could not load the tiers.' }); }
});
router.post('/admin/volunteer-tiers', requireAdmin, async (req, res) => {
  try {
    const b = req.body || {};
    // The points switch rides along with the tiers — they are the same decision.
    if (b.pointsOn !== undefined) await repo.setSetting(VOL_POINTS_KEY, b.pointsOn ? '1' : '0');
    const tiers = cleanTiers(b.tiers);
    await repo.setSetting(VOL_TIERS_KEY, JSON.stringify(tiers));
    res.json({ ok: true, tiers, pointsOn: await pointsOn() });
  } catch (e) { res.status(500).json({ error: 'Could not save the tiers.' }); }
});

// CSV of every shift — the office keeps this history in Excel today.
router.get('/admin/volunteers.csv', requireAdmin, async (_req, res) => {
  try {
    const all = await repo.listVolunteers({});
    const tiers = await loadTiers();
    const totals = new Map();
    for (const v of all) {
      const k = v.memberId || (v.email || v.name || '').toLowerCase();
      if (countsForPoints(v)) totals.set(k, (totals.get(k) || 0) + (Number(v.points) || 0));
    }
    const cell = (s) => `"${String(s == null ? '' : s).replace(/"/g, '""')}"`;
    const rows = [['Date', 'Event', 'Volunteer', 'Email', 'Phone', 'Task', 'Points', 'Status', 'Running total', 'Tier', 'Note']];
    for (const v of all) {
      const k = v.memberId || (v.email || v.name || '').toLowerCase();
      const tot = totals.get(k) || 0;
      rows.push([v.eventDate, v.eventTitle, v.name, v.email, v.phone, v.role, v.points, v.status, tot, tierFor(tiers, tot), v.note]);
    }
    res.type('text/csv').set('Content-Disposition', 'attachment; filename="ambassador-tracker.csv"')
      .send(rows.map((r) => r.map(cell).join(',')).join('\r\n'));
  } catch (e) { res.status(500).send('export failed'); }
});

/* ── Community Benefit Foundation donation projects ─────────
   Felicia, Jul 29 2026: "We used to have a donation page for our Community
   Benefit Foundation... it pertained to each of the individual Community
   Benefit Foundation events." The legacy site did this with
   choose_donation_project.php; the initiatives here come from the Chamber's own
   archived CBF page (beautification, education, Adopt-A-School, Earth Day and
   tree planting), and the office can add or retire them without a developer. */
const DONATION_PROJECTS_KEY = 'donationProjects';
const DONATION_PROJECTS_DEFAULT = [
  { key: 'Beautification & Community Cleanups', blurb: 'Supplies and equipment for the Saturday cleanups — graffiti removal, weed cutting, litter pickup and parkway care across the West Valley.', cbf: true, active: true },
  { key: 'Earth Day & Tree Planting', blurb: 'Earth Day events and tree giveaways with the neighborhood councils. Over 500 trees planted in the West Valley so far.', cbf: true, active: true },
  { key: 'Education & Youth Programs', blurb: 'Career days, Get Empowered / Get Employed workshops, and education and art grants for West Valley students.', cbf: true, active: true },
  { key: 'Adopt-A-School Program', blurb: 'Connects West Valley businesses with local schools through cash grants and supplies — $500 minimum per adoption.', cbf: true, active: true },
  { key: 'Community Benefit Foundation — General Fund', blurb: 'Goes wherever the need is greatest across the Foundation\'s beautification and education work.', cbf: true, active: true },
  { key: 'Grateful Hearts', blurb: 'Honoring and supporting our local LAPD and LAFD first responders.', cbf: false, active: true },
  { key: 'Valley Asian Cultural Festival', blurb: 'Celebrating the Valley\'s vibrant Asian and Pacific Islander communities.', cbf: false, active: true },
];
function cleanDonationProjects(raw) {
  const list = Array.isArray(raw) ? raw : [];
  return list.slice(0, 40).map((p) => ({
    key: String((p && p.key) || '').slice(0, 120),
    blurb: String((p && p.blurb) || '').slice(0, 400),
    cbf: !!(p && p.cbf),
    active: p && p.active === false ? false : true,
  })).filter((p) => p.key);
}
async function loadDonationProjects() {
  try {
    const raw = await repo.getSetting(DONATION_PROJECTS_KEY);
    if (!raw) return DONATION_PROJECTS_DEFAULT;
    const clean = cleanDonationProjects(typeof raw === 'string' ? JSON.parse(raw) : raw);
    return clean.length ? clean : DONATION_PROJECTS_DEFAULT;
  } catch (e) { return DONATION_PROJECTS_DEFAULT; }
}
router.get('/donation-projects', async (req, res) => {
  try {
    let list = (await loadDonationProjects()).filter((p) => p.active);
    if (req.query.cbf === '1') list = list.filter((p) => p.cbf);
    res.json({ ok: true, projects: list });
  } catch (e) { res.json({ ok: true, projects: DONATION_PROJECTS_DEFAULT.filter((p) => p.active) }); }
});
router.get('/admin/donation-projects', requireAdmin, async (_req, res) => {
  try { res.json({ ok: true, projects: await loadDonationProjects() }); }
  catch (e) { res.status(500).json({ error: 'Could not load the donation projects.' }); }
});
router.post('/admin/donation-projects', requireAdmin, async (req, res) => {
  try {
    const projects = cleanDonationProjects(req.body && req.body.projects);
    await repo.setSetting(DONATION_PROJECTS_KEY, JSON.stringify(projects));
    res.json({ ok: true, projects });
  } catch (e) { console.error('donation-projects save', e); res.status(500).json({ error: 'Could not save the donation projects.' }); }
});

/* ── Custom payment link (Felicia + Michael, Jul 29 2026) ───
   The invoice equivalent: the office names the charge and the amount, gets a
   link, and can email it from the site. `lock=1` freezes the amount so the
   payer can't fat-finger $2,000 instead of $200. */
router.post('/admin/payment-link', requireAdmin, async (req, res) => {
  const b = req.body || {};
  const what = String(b.for || '').trim().slice(0, 120);
  const amount = Number(b.amount);
  if (!what) return res.status(400).json({ error: 'Describe what the payment is for.' });
  if (!(amount > 0)) return res.status(400).json({ error: 'Enter an amount greater than zero.' });
  const origin = process.env.PUBLIC_ORIGIN || siteBase(req);
  const qs = new URLSearchParams({ type: 'payment', for: what, amount: amount.toFixed(2) });
  if (b.lock !== false) qs.set('lock', '1');
  // Chamber or Foundation (Felicia, Sep 9 2026). A custom link has no record
  // to look up, so the fund rides in the link the office built — the same
  // trust the locked amount already gets.
  const fund = normalizeFund(b.fund);
  if (fund === 'foundation') qs.set('fund', 'foundation');
  const url = `${origin}/checkout.html?${qs}`;

  // Nothing to send → just hand back the link for the office to paste.
  const to = String(b.to || '').trim();
  if (!to) return res.json({ ok: true, url, sent: false });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) return res.status(400).json({ error: 'That email address does not look right.' });

  const who = String(b.name || '').trim().slice(0, 80);
  const note = String(b.message || '').trim().slice(0, 1200);
  const subject = String(b.subject || '').trim().slice(0, 140)
    || `Your payment link — ${what} (${money(amount)})`;
  const text = [
    who ? `Hi ${who},` : 'Hello,',
    '',
    note || `Here is your secure payment link for ${what}.`,
    '',
    `${what} — ${money(amount)}`,
    ...(fund === 'foundation' ? ['Payable to the WVWCCC Community Benefit Foundation, a 501(c)(3).'] : []),
    url,
    '',
    'The link opens our secure checkout. Card details are encrypted and never stored on our site.',
    '',
    'Thank you,',
    'West Valley · Warner Center Chamber of Commerce',
    '(818) 347-4737',
  ].join('\n');
  const html = `<p>${who ? `Hi ${esc(who)},` : 'Hello,'}</p>
    <p>${esc(note || `Here is your secure payment link for ${what}.`).replace(/\n/g, '<br>')}</p>
    <table role="presentation" style="border-collapse:collapse;margin:18px 0">
      <tr><td style="padding:10px 14px;border:1px solid #dcd6c4;background:#faf8f3">
        <strong>${esc(what)}</strong><br><span style="font-size:1.3rem;color:#12241a">${money(amount)}</span>
      </td></tr></table>
    <p><a href="${esc(url)}" style="display:inline-block;background:#C9A227;color:#12241a;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600">Pay securely →</a></p>
    <p style="font-size:.85rem;color:#5d6b63">Or paste this into your browser:<br>${esc(url)}</p>
    <p style="font-size:.85rem;color:#5d6b63">Card details are encrypted and never stored on our site.</p>
    <p>Thank you,<br><strong>West Valley · Warner Center Chamber of Commerce</strong><br>(818) 347-4737</p>`;
  try {
    const r = await email.send({ to, subject, text, html, replyTo: email.notifyTo() });
    // `skipped` = no mail provider configured; the link is still valid, but the
    // office needs to know it has to send it by hand.
    const sent = !!(r && r.ok !== false && !r.skipped);
    res.json({
      ok: true, url, sent, provider: email.provider(),
      ...(sent ? {} : { error: 'The link is ready, but the website could not send the email — copy the link and send it yourself.' }),
    });
  } catch (e) {
    console.error('payment-link send', e);
    res.json({ ok: true, url, sent: false, error: 'The link is ready, but the email could not be sent — copy the link and send it yourself.' });
  }
});

// Pricing catalog (memberships, donation presets, ticket convention).
let _skus = null;
function readSkus() {
  if (!_skus) { try { _skus = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'skus.json'), 'utf8')); } catch { _skus = { memberships: [], donations: [] }; } }
  return _skus;
}
router.get('/skus', (_req, res) => res.json(readSkus()));

// Distinct category list (for the member category picker + facets).
router.get('/categories', async (_req, res) => {
  try {
    const { members } = await loadMembersPublic();
    const set = new Set();
    for (const m of members) {
      if (m.category) set.add(m.category);
      if (Array.isArray(m.categories)) m.categories.forEach((c) => c && set.add(c));
    }
    res.json({ categories: [...set].sort((a, b) => a.localeCompare(b)) });
  } catch (e) { res.status(500).json({ error: 'categories unavailable' }); }
});

// Recently active members (signed in most recently) — for the homepage rotation.
router.get('/members/recent', async (_req, res) => {
  try {
    const ids = await users.recentMemberIds(8);
    const all = (await loadMembersPublic()).members;
    const byId = Object.fromEntries(all.map((m) => [m.id, m]));
    const members = ids.map((id) => byId[id]).filter(Boolean); // approved + public only
    res.json({ members });
  } catch (e) { res.status(500).json({ error: 'failed' }); }
});

router.get('/members/:id', async (req, res) => {
  try {
    const key = req.params.id;
    const m = (await loadMembersPublic()).members.find((x) => x.id === key || x.slug === key);
    if (!m) return res.status(404).json({ error: 'not found' });
    res.json(m);
  } catch (e) { res.status(500).json({ error: 'directory unavailable' }); }
});

// ── Coupons (checkout promo codes) ──────────────────────────
// Shared validation: exists, active, unexpired, uses left, applies to this purchase.
async function validCoupon(code, kind, sku) {
  const c = await repo.getCoupon(code);
  if (!c) return { ok: false, error: 'Unknown promo code.' };
  if (!c.active) return { ok: false, error: 'This promo code is no longer active.' };
  if (c.expiresAt && Date.now() > Date.parse(c.expiresAt)) return { ok: false, error: 'This promo code has expired.' };
  if (c.maxUses != null && c.used >= c.maxUses) return { ok: false, error: 'This promo code has reached its limit.' };
  const scope = c.appliesTo || 'all';
  const applies = scope === 'all'
    || scope === kind
    || (scope.startsWith('event:') && String(sku || '').startsWith('ticket:' + scope.slice(6)));
  if (!applies) return { ok: false, error: 'This promo code does not apply to this purchase.' };
  return { ok: true, coupon: c };
}
const couponDiscount = (c, amount) => c.kind === 'fixed'
  ? Math.min(Number(c.amount), amount)
  : Math.round(amount * Number(c.amount)) / 100;

// Public: pre-check a code at checkout (server recomputes at /pay regardless).
router.get('/coupons/:code/validate', async (req, res) => {
  try {
    const v = await validCoupon(req.params.code, req.query.kind || 'ticket', req.query.sku || '');
    if (!v.ok) return res.json(v);
    const amt = Math.max(0, Number(req.query.amount) || 0);
    res.json({ ok: true, code: v.coupon.code, kind: v.coupon.kind, amount: v.coupon.amount,
      discount: amt ? couponDiscount(v.coupon, amt) : undefined });
  } catch (e) { res.status(500).json({ ok: false, error: 'validation failed' }); }
});

router.get('/admin/coupons', requireAdmin, async (_req, res) => {
  try { res.json({ coupons: await repo.listCoupons() }); }
  catch (e) { res.status(500).json({ error: 'coupons failed' }); }
});
router.post('/admin/coupons', requireAdmin, async (req, res) => {
  const b = req.body || {};
  if (!b.code || !/^[A-Za-z0-9-]{3,24}$/.test(b.code)) return res.status(400).json({ error: 'Code: 3-24 letters/numbers/dashes.' });
  const amount = Number(b.amount);
  if (!(amount > 0)) return res.status(400).json({ error: 'Amount must be greater than 0.' });
  if (b.kind === 'percent' && amount > 100) return res.status(400).json({ error: 'Percent cannot exceed 100.' });
  try {
    const coupon = await repo.upsertCoupon({
      code: b.code, description: String(b.description || '').slice(0, 200),
      kind: b.kind === 'fixed' ? 'fixed' : 'percent', amount,
      appliesTo: String(b.appliesTo || 'all').slice(0, 60),
      expiresAt: b.expiresAt ? new Date(b.expiresAt).toISOString() : null,
      maxUses: b.maxUses ? Math.max(1, parseInt(b.maxUses, 10)) : null,
      active: b.active !== false,
    });
    res.json({ ok: true, coupon });
  } catch (e) { console.error('coupon save', e); res.status(500).json({ error: 'could not save' }); }
});
router.delete('/admin/coupons/:code', requireAdmin, async (req, res) => {
  try { await repo.deleteCoupon(req.params.code); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ error: 'delete failed' }); }
});

// ── Payments (AGMS) ─────────────────────────────────────────
/* ── Which entity's bank account a payment settles into ──────
   Felicia, Sep 9 2026: a gift made on the Community Benefit Foundation's own
   donation page was landing in the Chamber's operating account. The Foundation
   is a separate 501(c)(3), so that is not a routing preference — it is the
   wrong entity receiving charitable money.

   The fund is decided HERE, from the Chamber's own records, for the same
   reason ticket prices are: a value posted by the browser is a value a payer
   can edit. A ticket takes its fund from the event the office marked; a
   donation from the project's CBF flag the office set in Admin. Only a custom
   payment link — which the office builds itself, and which has no record to
   look up — takes the browser's word for it. */
async function resolveFund(b) {
  const hint = normalizeFund(b.fund);
  if (b.kind === 'ticket') {
    const m = /^ticket:([^:]+):/.exec(String(b.sku || ''));
    if (m) {
      const ev = (await loadEvents()).find((e) => e.id === m[1]);
      if (ev) return normalizeFund(ev.fund);
    }
    return 'chamber';
  }
  if (b.kind === 'donation') {
    const name = String(b.project || '').trim().toLowerCase();
    const p = name && (await loadDonationProjects()).find((x) => x.key.trim().toLowerCase() === name);
    // A project the office renamed after the link went out no longer matches.
    // Falling back to 'chamber' there would recreate exactly the bug being
    // fixed, so an unmatched donation follows the page the donor gave from.
    if (p) return p.cbf ? 'foundation' : 'chamber';
    return hint;
  }
  // Membership dues belong to the Chamber, always — the Foundation has no
  // members. Everything else (a custom payment link) is the office's call.
  if (b.kind === 'membership') return 'chamber';
  return hint;
}

/* Whether the checkout must show the "I am human" box. The page asks rather
   than deciding for itself, so the box and the server's check are one switch
   (PAY_TURNSTILE). On Dec 10-11 2026 they were two: the server checked, the
   page had no box, and every card payment was refused for a day.
   Not under /pay/: server.js puts /api/pay behind a 6-per-15-minutes limiter,
   and a page load must not spend one of a payer's attempts. */
router.get('/pay-human-check', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ required: turnstileEnabled() });
});

router.post('/pay', async (req, res) => {
  try {
    const b = req.body || {};
    /* Card-testing guard (Dec 10 2026 — AGMS disabled the gateway over a flood
       of $1 declines). Refuses before the gateway is ever called: an address
       that has already been declined a few times, or everyone at once while
       the breaker is open. See backend/pay-guard.js. */
    const blocked = checkPayAllowed(req);
    if (blocked) {
      console.warn(`[pay] refused (${blocked.reason}) ip=${clientIp(req)}`);
      return res.status(blocked.status).json({ ok: false, error: blocked.error });
    }
    const human = await verifyTurnstile(req);
    if (!human.ok) return res.status(400).json({ ok: false, error: human.error });
    if (!b.paymentToken) return res.status(400).json({ ok: false, error: 'missing payment token' });
    if (!b.amount || Number(b.amount) <= 0) return res.status(400).json({ ok: false, error: 'invalid amount' });
    // Contact info is REQUIRED on every payment (Felicia, Aug 19 2026 call —
    // "Caroline paid and I can't call her to ask what for"). Checked before
    // the card is ever charged, so a refusal here costs nothing.
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(b.email || ''))) {
      return res.status(400).json({ ok: false, error: 'Please enter a valid email address so we can send your receipt.' });
    }
    if (!String(b.firstName || '').trim() && !String(b.lastName || '').trim() && !String(b.company || '').trim()) {
      return res.status(400).json({ ok: false, error: 'Please enter your name.' });
    }
    if (String(b.phone || '').replace(/\D/g, '').length < 7) {
      return res.status(400).json({ ok: false, error: 'Please enter a phone number so the office can reach you about this payment.' });
    }

    const fund = await resolveFund(b);
    const entity = fundEntity(fund);
    /* Until AGMS stands up the Foundation's own processor there is nowhere for
       a Foundation charge to settle except the Chamber's account. Two ways to
       handle that, and the office picks: refuse the charge (set
       FOUNDATION_PAYMENTS_REQUIRE_ROUTING=1) or take the money and flag it.
       Flagging is the default — turning the Foundation's donate page off would
       lose gifts, and the money is recoverable by a transfer between two
       accounts the Chamber already controls. What was NOT recoverable before
       was knowing which charges those were, so every one is marked
       fundRouted:false on the order and the office is emailed. */
    const routed = fundRoutable(fund);
    if (!routed && String(process.env.FOUNDATION_PAYMENTS_REQUIRE_ROUTING || '') === '1') {
      return res.status(503).json({ ok: false,
        error: 'Foundation payments are temporarily unavailable online. Please call the office at (818) 347-4737.' });
    }

    // Server-side price verification: never trust the browser's total for
    // tickets. sku = ticket:<eventId>:<type-slug>; recompute unit price from
    // the event's ticketTypes (honoring the early-bird window) × quantity.
    let amount = Number(b.amount);
    let subtotal = amount;
    if (b.kind === 'ticket') {
      const m = /^ticket:([^:]+):(.+)$/.exec(String(b.sku || ''));
      if (m) {
        const ev = (await loadEvents()).find((e) => e.id === m[1]);
        const t = ev && (ev.ticketTypes || []).find((x) =>
          x.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) === m[2]);
        if (t) {
          if (t.available === false) return res.status(400).json({ ok: false, error: 'That ticket type is no longer available.' });
          /* A link-key price is a SECRET price (Diana, Jul 14 2026 — board
             members selling $150 gala tickets; again Sep 9 2026 — a $50 rate
             for Ambassadors only). The checkout dropdown hides it unless the
             URL carries ?key=, but that is browser-side only, and the sku is
             just a slug of the tier name — "Ambassador" is "ambassador". So
             the key is verified HERE, or the secret price is not a secret. */
          if (t.linkKey && String(b.linkKey || '').trim().toLowerCase() !== String(t.linkKey).toLowerCase()) {
            return res.status(400).json({ ok: false, error: 'That ticket type is not available at this link.' });
          }
          const qty = Math.max(1, Math.min(10, parseInt(b.quantity, 10) || 1));
          const unit = (t.earlyPrice != null && t.earlyUntil && Date.now() < Date.parse(t.earlyUntil))
            ? Number(t.earlyPrice) : Number(t.price);
          subtotal = Math.round(unit * qty * 100) / 100;
          // Never silently charge a different amount than the buyer saw
          // (Jul 2026: a "$1 test" became a $200 Gala charge). A mismatched
          // browser total is refused, not overridden.
          if (Math.abs(Number(b.amount) - subtotal) > 0.005) {
            return res.status(400).json({ ok: false,
              error: `The total for ${qty} × ${t.name} is ${money(subtotal)} — the page showed a different amount, so no charge was made. Refresh the page and try again.` });
          }
          amount = subtotal;
        }
      }
    }
    // Membership dues follow the same rule as tickets: the price comes from the
    // catalog (data/skus.json), never from the browser. An office-quoted custom
    // amount still goes through when the sku is not in the catalog.
    if (b.kind === 'membership') {
      const item = (readSkus().memberships || []).find((x) => x.sku === String(b.sku || ''));
      if (item && item.amount != null) {
        subtotal = Number(item.amount);
        if (Math.abs(Number(b.amount) - subtotal) > 0.005) {
          return res.status(400).json({ ok: false,
            error: `${item.label} dues are ${money(subtotal)} — the page showed a different amount, so no charge was made. Refresh the page and try again.` });
        }
        amount = subtotal;
      }
    }

    // Promo code: validated + applied server-side; use count bumped after approval.
    let coupon = null, discount = 0;
    if (b.couponCode) {
      const v = await validCoupon(b.couponCode, b.kind, b.sku);
      if (!v.ok) return res.status(400).json({ ok: false, error: v.error });
      coupon = v.coupon;
      discount = couponDiscount(coupon, amount);
      amount = Math.round((amount - discount) * 100) / 100;
      if (amount <= 0) return res.status(400).json({ ok: false, error: 'Total after discount must be above $0.' });
    }
    b.amount = amount;

    const common = {
      paymentToken: b.paymentToken,
      email: b.email, firstName: b.firstName, lastName: b.lastName,
      // AVS: gateway requires billing street + ZIP or it declines "AVS REQUIRED"
      address1: b.address1, city: b.city, state: b.state, zip: b.zip,
      orderId: b.sku || b.kind, description: b.description, productSku: b.sku,
      fund, processorId: processorFor(fund),
    };
    const result = b.kind === 'membership' && b.recurring
      // `b.recurring` is browser-supplied and spread last, so the processor is
      // re-applied after it — a posted body must not pick its own processor.
      ? await addRecurring({ ...common, planAmount: b.amount, ...b.recurring, processorId: processorFor(fund) })
      : await sale({ ...common, amount: b.amount });

    if (!result.approved) {
      // Log the DECLINED attempt too (status 'declined', nothing to refund) so
      // the office can see it in the Pay Log — a declined auth can still leave
      // a temporary "pending" hold on the buyer's bank that drops off on its
      // own in a few days, and an invisible attempt caused real confusion
      // (Felicia, Jul 2026).
      try {
        await repo.addOrder({
          id: 'ord-' + Date.now().toString(36),
          kind: b.kind, sku: b.sku || '', email: b.email || '',
          name: [b.firstName, b.lastName].filter(Boolean).join(' '),
          phone: String(b.phone || '').slice(0, 40), company: String(b.company || '').slice(0, 160),
          address1: String(b.address1 || '').slice(0, 200), city: String(b.city || '').slice(0, 80),
          state: String(b.state || '').slice(0, 20), zip: String(b.zip || '').slice(0, 20),
          memo: String(b.description || '').slice(0, 300),
          amount: Number(b.amount), transactionId: result.transactionId || '',
          fund, fundRouted: routed,
          status: 'declined',
        });
      } catch (e) { console.error('declined-attempt log failed', e); }
      /* Tell the guard. A run of declines across every caller is what card
         testing looks like; past the threshold the breaker opens and the next
         attempt never reaches the gateway. The office is told once, because a
         closed checkout they do not know about is its own emergency. */
      const hit = notePayResult(req, false);
      if (hit.tripped) {
        console.error(`[pay] decline breaker OPEN — ${hit.declines} declines, latest from ${hit.ip}`);
        email.send({
          to: email.notifyTo(),
          subject: '⚠ Online payments paused automatically — repeated card declines',
          text: [
            `The website has refused ${hit.declines} card payments in the last hour, which is what`,
            'a card-testing attack looks like: someone running stolen card numbers against the',
            'payment page to see which ones still work.',
            '',
            'Online payment is paused until ' + hit.until.toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }) + ' Pacific.',
            'It will come back on by itself. Nothing was charged and no card was accepted.',
            '',
            'While it is paused, take payments over the phone at (818) 347-4737 as usual.',
            '',
            'If you need it back on sooner, sign in and open Pay Log — the panel at the top,',
            'Online card payments, has a button to turn them back on. Only use it once the',
            'attempts have stopped, or it will pause itself again.',
            '',
            'If a member says they could not pay online, that is why — call them back once it lifts.',
          ].join('\n'),
        }).catch(() => {});
      }
      return res.status(402).json({ ok: false, error: result.responseText || 'declined', code: result.raw.response });
    }
    // Phone, company, and the full "what this is for" description now ride on
    // the order itself (Felicia, Aug 19 2026) — before this they only existed
    // in the receipt email, so the Pay Log couldn't answer "who is this and
    // what did they pay for".
    const order = {
      id: 'ord-' + Date.now().toString(36),
      kind: b.kind, sku: b.sku || '', email: b.email || '',
      name: [b.firstName, b.lastName].filter(Boolean).join(' '),
      phone: String(b.phone || '').slice(0, 40), company: String(b.company || '').slice(0, 160),
      // A membership payment carries the applicant's website, or "No website"
      // (Felicia, Oct 2026: it was missing from the receipt the office gets).
      website: b.website || b.noWebsite ? (readWebsite(b.website, b.noWebsite).value || String(b.website || '').slice(0, 200)) : '',
      // Billing address (Felicia, Aug 25 2026): it was always collected for
      // AVS but dropped here, so no receipt or applicant view could ever show
      // it. Persisted now — orders from before today simply won't have one.
      address1: String(b.address1 || '').slice(0, 200), city: String(b.city || '').slice(0, 80),
      state: String(b.state || '').slice(0, 20), zip: String(b.zip || '').slice(0, 20),
      memo: String(b.description || '').slice(0, 300),
      amount: Number(b.amount), transactionId: result.transactionId,
      // Which entity this belongs to, and whether it actually settled there.
      // fundRouted:false = the Foundation's money is sitting in the Chamber's
      // account and owes a transfer (see resolveFund above).
      fund, fundRouted: routed,
      status: 'paid',
    };
    notePayResult(req, true);   // a real sale clears the decline run
    // The card is ALREADY charged past this point — a logging failure must
    // never bubble up as a payment error (the buyer would retry and get
    // double-charged) and must never leave the office blind. If the insert
    // fails, alert the office with the gateway transaction id so the books
    // can be squared from the NMI report.
    try {
      await repo.addOrder(order);
    } catch (e) {
      console.error('CRITICAL: approved charge failed to log', order, e);
      try {
        email.send({
          to: email.notifyTo(),
          subject: `⚠ ALERT: approved charge NOT in Pay Log — $${Number(order.amount).toFixed(2)} (txn ${order.transactionId})`,
          text: `A payment was APPROVED by the gateway but could not be written to the Pay Log.\n\nAmount: $${Number(order.amount).toFixed(2)}\nPayer: ${order.name} ${order.email}\nFor: ${order.kind} ${order.sku}\nGateway transaction: ${order.transactionId}\n\nFind it in the NMI/AGMS gateway reports (agms.transactiongateway.com) — refund or void from there if needed.`,
        }).catch(() => {});
      } catch (e2) { /* alert only */ }
    }
    if (coupon) repo.incrementCouponUse(coupon.code).catch(() => {});
    /* A Foundation charge that had nowhere of its own to settle into is money
       the Chamber is holding FOR the Foundation. Say so while the office can
       still act on it, rather than leaving it to be discovered at reconcile
       time — that discoverability is the whole point of the flag. */
    if (!routed) {
      email.send({
        to: email.notifyTo(),
        subject: `Foundation payment landed in the Chamber account — $${Number(order.amount).toFixed(2)} (txn ${order.transactionId})`,
        text: [
          `A payment meant for the ${entity.name} was charged, but the Foundation's own`,
          'processor is not configured yet, so it settled into the Chamber operating account.',
          '',
          `Amount:  $${Number(order.amount).toFixed(2)}`,
          `Payer:   ${order.name} ${order.email}`,
          `For:     ${order.kind} ${order.sku}${b.project ? ` — ${b.project}` : ''}`,
          `Gateway: ${order.transactionId}`,
          '',
          'This one needs a transfer to the Foundation account. It is marked in the Pay',
          'Log as "Foundation (not routed)" so the full list can be pulled at any time.',
          '',
          'This stops on its own once AGMS supplies the Foundation processor id and it is',
          'set as AGMS_PROCESSOR_ID_FOUNDATION on the website — no code change needed.',
        ].join('\n'),
      }).catch(() => {});
    }
    // Email a receipt to the payer + the Chamber office, styled after the legacy
    // ChamberWare receipts (per Felicia): "Paid Receipt For Tickets <ref>" for
    // event tickets, "Paid Receipt <ref>" for everything else; order table +
    // GUEST INFO + GRAND TOTAL.
    try {
      const amt = money(b.amount);
      const ref = result.transactionId || order.id.replace('ord-', '').toUpperCase();
      const isTicket = b.kind === 'ticket';
      const subject = isTicket ? `Paid Receipt For Tickets ${ref}` : `Paid Receipt ${ref}`;
      const h = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
      const row = (k, v) => v ? `<tr><td style="padding:2px 16px 2px 0;font-weight:bold;vertical-align:top;white-space:nowrap">${k}:</td><td style="padding:2px 0">${h(v)}</td></tr>` : '';
      const cardMethod = b.cardType ? b.cardType.charAt(0).toUpperCase() + b.cardType.slice(1) : 'Card';
      const eventLine = isTicket
        ? [b.eventTitle, b.ticketType ? `(${b.ticketType})` : ''].filter(Boolean).join(' ')
        : '';
      const html = `
        <div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#111;max-width:560px;border:1px solid #ccc;padding:20px 24px">
          <img src="https://woodlandhillscc.net/images/wvwccc-logo-200.png" alt="WVWC Chamber of Commerce" width="72" style="display:block;margin:0 0 12px">
          <p style="color:#188038;font-weight:bold;margin:0">THANK YOU</p>
          <p style="font-weight:bold;margin:2px 0 16px">Order #${h(ref)}</p>
          <table style="border-collapse:collapse;font-size:14px">
            ${row('Name', order.name)}
            ${row('Address', b.address1)}
            ${row('City', b.city)}
            ${row('State', b.state)}
            ${row('Postal Code', b.zip)}
            ${row('Paid to', entity.name)}
            ${row('Payment Type', b.kind || 'payment')}
            ${row('Paid Method', cardMethod)}
            ${isTicket ? row('Event', eventLine) : row('Description', b.description || b.sku)}
            ${isTicket ? row('Tickets Qty', b.quantity) : ''}
            ${row('Card Number', b.cardLast4 ? 'XXXX-' + b.cardLast4 : '')}
          </table>
          <p style="font-weight:bold;text-decoration:underline;margin:16px 0 4px">GUEST INFO</p>
          <table style="border-collapse:collapse;font-size:14px">
            ${row('Company', b.company)}
            ${row('Name', order.name)}
            ${row('Email', b.email)}
            ${row('Phone', b.phone)}
            ${row('Website', order.website)}
            ${b.invitedBy ? row('Invited by', String(b.invitedBy).slice(0, 80)) : ''}
            ${(Array.isArray(b.attendees) ? b.attendees.slice(0, 10) : [])
              .map((a, i) => row(`Attendee ${i + 1}`,
                typeof a === 'object' && a
                  ? [String(a.name || '').slice(0, 80), String(a.email || '').slice(0, 80), String(a.phone || a.contact || '').slice(0, 80)].filter(Boolean).join(' · ')
                  : String(a).slice(0, 80))).join('')}
          </table>
          ${coupon ? `<table style="border-collapse:collapse;font-size:14px;margin-top:14px">
            ${row('Subtotal', money(subtotal))}
            ${row(`Discount (${coupon.code})`, '-' + money(discount))}
          </table>` : ''}
          <p style="font-weight:bold;margin:18px 0 0">GRAND TOTAL: ${amt}${b.kind === 'membership' && b.recurring ? ' (annual, recurring)' : ''}</p>
          ${entity.taxDeductible ? `<p style="font-size:.85rem;color:#5d6b63;margin:14px 0 0;border-top:1px solid #e3ded1;padding-top:10px">
            The ${h(entity.name)} is a 501(c)(3) charitable organization. No goods or services were provided in
            exchange for this gift except as described above. Keep this receipt for your tax records.</p>` : ''}
        </div>`;
      const text = `THANK YOU\nOrder #${ref}\n\n`
        + `Name: ${order.name}\n${order.website ? `Website: ${order.website}\n` : ''}${isTicket ? `Event: ${eventLine}\nTickets Qty: ${b.quantity || 1}\n` : `Description: ${b.description || b.sku || b.kind}\n`}`
        + `${b.cardLast4 ? `Card Number: XXXX-${b.cardLast4}\n` : ''}GRAND TOTAL: ${amt}\n\nPaid to: ${entity.name}`
        + `${entity.taxDeductible ? '\nThe Foundation is a 501(c)(3) charitable organization — keep this receipt for your tax records.' : ''}`
        + `\n\nWest Valley · Warner Center Chamber of Commerce`;
      if (b.email) email.send({ to: b.email, subject, text, html }).catch(() => {});
      email.send({ to: email.notifyTo(), subject, text, html }).catch(() => {});
    } catch (e) { console.error('receipt email', e); }
    return res.json({ ok: true, transactionId: result.transactionId, authCode: result.authCode });
  } catch (err) {
    console.error('pay error', err);
    return res.status(500).json({ ok: false, error: 'payment processing error' });
  }
});

// ── Contact / lead inquiries ────────────────────────────────
// Spam screening (Felicia, Jul 31 2026: real membership applications were
// drowning in junk). Turnstile is the real gate once its keys are set — this
// layer works today. Suspect leads are STORED with status 'spam' (never
// dropped) and skip the notification emails; the office rescues a real one
// from Admin → Inquiries → Spam by marking it New.
function leadSmellsLikeSpam(b, lead) {
  // Honeypot: a visually hidden field humans never see. Bots fill every box.
  if (String(b._gotcha || '').trim()) return true;
  // Event fields are screened too — they end up in outbound email subjects
  // and bodies, so a URL planted there is exactly as bad as one in the
  // message (Aug 20 2026 review).
  // The applicant's own website (required on the application since Oct 2026)
  // is not a planted link, so it is left out of the count.
  const text = [lead.name, lead.company, lead.message, lead.event, b.eventTitle,
    ...(Array.isArray(b.attendees) ? b.attendees.map((a) => `${(a && a.name) || ''} ${(a && a.email) || ''}`) : [])].join(' ')
    .split(lead.website && lead.website !== 'No website' ? lead.website : '\u0000').join(' ');
  const links = (text.match(/https?:\/\/|www\.[a-z0-9-]/gi) || []).length;
  if (links >= 2) return true;
  const pitch = /(backlinks?|link.?building|guest post|seo (ranking|service|package)|rank (on google|#?1)|page ?(one|1) of google|website traffic|mass (e-?mail|marketing)|buy followers|crypto(currency)?|bitcoin|forex|casino|viagra|cialis|escorts?|adult traffic|loan (offer|approval))/i;
  if (links && pitch.test(text)) return true;
  // The site is English/Spanish — a mostly-Cyrillic message is not a member.
  if ((text.match(/[Ѐ-ӿ]/g) || []).length > 20) return true;
  return false;
}

router.post('/contact', async (req, res) => {
  const b = req.body || {};
  // Bot protection — Cloudflare Turnstile (no-op until TURNSTILE_SECRET is set).
  const cap = await turnstile.verify(b['cf-turnstile-response'] || b.turnstileToken, req.ip);
  if (!cap.ok) return res.status(400).json({ ok: false, error: 'Please complete the human-verification check and try again.' });
  if (!b.email || !(b.message || b.company || b.name)) {
    return res.status(400).json({ ok: false, error: 'Please include your email and a message.' });
  }
  // Length caps, like every other public write in this file. These values are
  // stranger-supplied and end up in the office's inbox, in notification
  // subjects, and (for an approved application) in the welcome email — so an
  // uncapped field is both a mail-bomb payload and a wall of text in Inquiries.
  const clip = (v, n) => String(v == null ? '' : v).slice(0, n);
  const lead = {
    id: 'lead-' + Date.now().toString(36),
    kind: clip(b.kind || 'contact', 40),
    name: clip([b.firstName, b.lastName].filter(Boolean).join(' ') || b.name || '', 160),
    email: clip(b.email, 160), phone: clip(b.phone, 40), company: clip(b.company, 160),
    reason: clip(b.reason || b.kind || '', 120), event: clip(b.event, 200), message: clip(b.message, 5000),
    status: 'new', received: new Date().toISOString(),
  };
  // The address is echoed into the notification's Reply-To, so it has to look
  // like an address — the check above only asked that it be non-empty.
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(lead.email)) {
    return res.status(400).json({ ok: false, error: 'Please enter a valid email address.' });
  }
  // Membership applications carry extra fields (business type, employee count,
  // level of interest) — keep them in the message so the office sees the full
  // application and one-click approval loses nothing. The business address and
  // representatives (Felicia, Aug 19 2026 call) are ALSO stored structured on
  // the lead, so approval can copy them into the member record.
  if (lead.kind === 'membership-application') {
    // Website or "No website", never blank (Felicia, Oct 12-13 2026).
    const site = readWebsite(b.website, b.noWebsite);
    if (!site.ok) return res.status(400).json({ ok: false, error: site.error });
    lead.website = site.value;
    lead.address = String(b.address || '').trim().slice(0, 200);
    lead.city = String(b.city || '').trim().slice(0, 80);
    lead.zip = String(b.zip || '').trim().slice(0, 20);
    lead.reps = [];
    for (let i = 1; i <= 4; i++) {
      const nm = String(b['rep' + i + 'Name'] || '').trim().slice(0, 120);
      const em = String(b['rep' + i + 'Email'] || '').trim().slice(0, 160);
      if (nm || em) lead.reps.push({ name: nm, email: em });
    }
  }
  if (lead.kind === 'membership-application' && !lead.message) {
    lead.message = [
      b.businessType ? `Business type: ${String(b.businessType).slice(0, 120)}` : '',
      b.employees ? `Employees: ${String(b.employees).slice(0, 20)}` : '',
      lead.website ? `Website: ${lead.website}` : '',
      (lead.address || lead.city || lead.zip) ? `Business address: ${[lead.address, lead.city, lead.zip].filter(Boolean).join(', ')}` : '',
      b.nonprofit ? 'Non-profit rate requested: yes (501(c)(3) letter required)' : '',
      b.level ? `Level of interest: ${String(b.level).slice(0, 80)}` : '',
      ...(lead.reps || []).map((r, i) => `Representative ${i + 1}: ${r.name || '—'}${r.email ? ` <${r.email}>` : ''}`),
      b.ribbonCutting ? `Ribbon cutting requested: yes${b.ribbonDate ? ` (preferred ${String(b.ribbonDate).slice(0, 20)})` : ''}` : '',
      b.password ? 'Chose their own website password: yes (active when approved)' : '',
    ].filter(Boolean).join('\n');
  }
  // Applicant-chosen website password (New Member application, like the old
  // site). Hashed IMMEDIATELY — only the bcrypt hash rides on the lead, the
  // plaintext is discarded and never logged or emailed.
  if (b.password && lead.kind === 'membership-application') {
    const pw = String(b.password);
    if (pw.length >= 8 && pw.length <= 100) lead.passwordHash = auth.hashPassword(pw);
  }
  if (leadSmellsLikeSpam(b, lead)) lead.status = 'spam';
  // If the lead references an event by raw id (older pages / direct API), resolve
  // it to the event title so the admin panel + office email are self-explanatory.
  if (lead.event && EVENT_ID_EXACT.test(lead.event)) {
    try {
      const ev = (await loadEvents()).find((x) => x.id === lead.event);
      if (ev) lead.event = `${ev.title}${ev.date ? ` (${ev.date})` : ''} [${ev.id}]`;
    } catch (e) { /* keep the raw id */ }
  }
  // An event can name its own RSVP address (Felicia, Aug 12 2026 — the old
  // site's "where should the RSVPs go" box). Resolve it from the event id the
  // checkout page carries in brackets, e.g. "Summer Mixer (2026-08-26) [ev-x1]".
  let rsvpTo = '';
  // The REAL event this RSVP references. Besides routing rsvpTo, it gates the
  // guest confirmation below: without it, /api/contact would be an open relay
  // that mails chamber-branded "confirmations" with attacker-typed subjects to
  // any address (found in the Aug 20 2026 review).
  let rsvpEvent = null;
  if (lead.kind === 'rsvp') {
    try {
      const ref = String(lead.event || '');
      const id = (EVENT_ID_BRACKET.exec(ref) || [])[1]
        || (EVENT_ID_EXACT.test(ref) ? ref : '');
      const ev = id && (await loadEvents()).find((x) => x.id === id);
      if (ev && (ev.status || 'approved') === 'approved') rsvpEvent = ev;
      if (rsvpEvent && rsvpEvent.rsvpEmail) rsvpTo = String(rsvpEvent.rsvpEmail).trim().toLowerCase();
    } catch (e) { /* the office copy still goes */ }
  }
  // If the inquiry came from a group page (e.g. a meeting RSVP), notify that
  // group's own leaders. Felicia, Jul 29 2026: the leaders were NOT getting
  // these — routing sent the mail to the manager INSTEAD of the office, so a
  // group with no manager email notified nobody, and the Wendy inbox lost its
  // copy. Now every group leader is emailed AND the Wendy inbox always keeps
  // one, as the log of all activity.
  // An RSVP to a group's own meeting counts as coming from that group even when
  // it was made from the main events calendar — see groupOfEvent above.
  let notifyTo = email.notifyTo(), groupName = '';
  const leaderTo = [];
  if (b.group || rsvpEvent) {
    try {
      const groups = await loadGroups();
      const g = b.group
        ? groups.find((x) => x.slug === b.group || x.id === b.group)
        : groupOfEvent(rsvpEvent, groups);
      if (g) {
        groupName = g.name;
        lead.reason = lead.reason || `Group: ${g.name}`;
        leaderTo.push(...await groupLeaderAddresses(g));
      }
    } catch (e) {}
  }
  try {
    await repo.addLead(lead);
    // A New Member application may carry a ribbon-cutting request (per the
    // Chamber office, Jul 2026 — the application is the only place that offers
    // it). File it as its own inquiry so it lands in the admin's pending
    // Ribbon Cutting queue with its one-click approve.
    if (lead.kind === 'membership-application' && b.ribbonCutting && lead.status !== 'spam') {
      const rcDate = String(b.ribbonDate || '').slice(0, 40);
      try {
        await repo.addLead({
          id: 'lead-' + Date.now().toString(36) + 'r',
          kind: 'ribbon-cutting',
          reason: 'Ribbon Cutting — new member application',
          name: lead.name, email: lead.email, phone: lead.phone, company: lead.company,
          event: rcDate,
          message: `OCCASION: Grand opening / new member ribbon cutting\nBUSINESS: ${lead.company || lead.name}\nPREFERRED DATE: ${rcDate || '—'}\n\n(Requested on the New Member application.)`,
          status: 'new', received: new Date().toISOString(),
        });
      } catch (e) { console.error('ribbon lead from application failed', e); }
    }
    res.json({ ok: true });
    // Inquiry notification emails to the OFFICE are off by default (per Felicia,
    // Jul 2026 — she only wants payment receipts by email; every inquiry is
    // visible under Admin → Inquiries). Re-enable with INQUIRY_EMAILS=on.
    // Group inquiries still notify that group's own manager either way.
    const officeWantsEmail = String(process.env.INQUIRY_EMAILS || '').toLowerCase() === 'on';
    // Group leaders always get theirs. The Wendy inbox gets a copy whenever a
    // leader was notified (so it stays the complete log) or when the office has
    // inquiry emails switched on.
    // RSVPs always email out (Felicia, Aug 11 2026: "those receipts/
    // notifications need to be generated to me!"): the office gets every one —
    // her July inquiries-off preference predates this and still applies to the
    // other inquiry kinds — and an event that names its own RSVP address gets
    // a copy there too (the poster or their assistant).
    //
    // EXCEPT a group's own RSVPs, which now stop at that group's leaders
    // (Felicia, Sep 3 2026: "The Group RSVPs should be going to the group
    // leaders, not me"), narrowing her Aug 11 ask. Only when a leader was
    // actually found — no leader still means the office, so an RSVP can never
    // reach nobody. Every one is still filed under Admin → Inquiries and on the
    // event, so this drops the mail, not the record.
    const groupRsvp = lead.kind === 'rsvp' && leaderTo.length > 0;
    const recipients = [...leaderTo];
    if (rsvpTo) recipients.push(rsvpTo);
    // A referral request (Nov 2026) is somebody asking the office to connect
    // them with member businesses: it is answered by a person, so it always
    // reaches the office inbox, like an RSVP.
    if (!groupRsvp && (officeWantsEmail || leaderTo.length || lead.kind === 'rsvp' || lead.kind === 'referral')) recipients.push(notifyTo);
    // Screened spam stays out of everyone's inbox — it waits in Admin →
    // Inquiries → Spam instead.
    if (recipients.length && lead.status !== 'spam') {
      const body = `New ${lead.reason || lead.kind} from the website\n\n`
        + `Name: ${lead.name || '—'}\nEmail: ${lead.email}\nPhone: ${lead.phone || '—'}\n`
        + `Company: ${lead.company || '—'}\nEvent: ${lead.event || '—'}${groupName ? `\nGroup: ${groupName}` : ''}\n\nMessage:\n${lead.message || '—'}\n`
        + `\n—\nAlso filed under Admin → Inquiries on the Chamber website.\n`;
      // An RSVP notification should read like one in the inbox — the event and
      // who's coming, not a generic "Website inquiry".
      const subject = lead.kind === 'rsvp'
        ? `${groupName ? `[${groupName}] ` : ''}New RSVP — ${String(lead.event || 'event').replace(/\s*\[[^\]]*\]\s*$/, '')}${lead.name ? ` (${lead.name})` : ''}`
        : lead.kind === 'referral'
          ? `${lead.reason || 'Referral request'}${lead.name ? ' — ' + lead.name : ''}`.replace(/[\r\n]+/g, ' ')
          : `${groupName ? `[${groupName}] ` : ''}Website inquiry: ${lead.reason || lead.kind}${lead.company ? ' — ' + lead.company : ''}`;
      /* An RSVP notification is laid out like the old site's confirmation
         (Felicia, Aug 18 2026: "We like the look of the old receipts"). Same
         THANK YOU / GUEST INFO shape as the payment receipt above, so the two
         look like they come from the same Chamber. The generic inquiry body is
         kept for every other kind. The raw event id is stripped — it was
         showing in her inbox as "[ev-mruu80zk6qp]". */
      let html = '';
      let text = body;
      if (lead.kind === 'rsvp') {
        const evTitle = String(b.eventTitle || lead.event || '').replace(/\s*\[[^\]]*\]\s*$/, '');
        const qty = Math.max(1, Math.min(50, parseInt(b.quantity, 10) || 1));
        const tier = String(b.ticketType || '').slice(0, 120);
        const guests = (Array.isArray(b.attendees) ? b.attendees : []).slice(0, 20).map((a) => ({
          name: String((a && a.name) || '').slice(0, 120),
          email: String((a && a.email) || '').slice(0, 160),
          phone: String((a && a.phone) || '').slice(0, 40),
        })).filter((a) => a.name || a.email || a.phone);
        ({ html, text } = rsvpReceiptParts({ lead, evTitle, tier, qty, groupName, guests }));
      }
      // Individually addressed so leaders never see each other's addresses.
      for (const to of [...new Set(recipients)]) {
        email.send({ to, replyTo: lead.email, subject, text, ...(html ? { html } : {}) })
          .catch((e) => console.error('notify email failed', to, e));
      }
      // The person who RSVP'd gets their own copy (Aug 20 2026) — the screen
      // has promised "a confirmation is on its way to your email" since the
      // start, but nothing was ever sent to them; the receipt only went to
      // leaders and the office. Same THANK YOU box, minus the admin footer.
      // ONLY when the RSVP references a real approved event, and the subject
      // is built from OUR event record, never from submitter-typed text — an
      // unauthenticated route must not mail arbitrary content to arbitrary
      // addresses under the Chamber's own domain.
      if (lead.kind === 'rsvp' && rsvpEvent && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(lead.email || ''))) {
        const guestSubject = `Your RSVP is confirmed — ${String(rsvpEvent.title || 'Chamber event').replace(/[\r\n]+/g, ' ').slice(0, 140)}${rsvpEvent.date ? ` (${rsvpEvent.date})` : ''}`;
        const { html: guestHtml, text: guestText } = guestCopy({ html, text });
        // The calendar buttons go in the confirmation too (Nov 17 2026): the
        // moment someone has said yes is when they put it in their diary.
        const cal = eventEmailBlock(rsvpEvent, siteBase(req));
        email.send({ to: lead.email, subject: guestSubject, text: guestText + (cal.text ? `\n${cal.text}\n` : ''), html: guestHtml + cal.html })
          .then((r) => { if (r && (r.skipped || r.ok === false)) console.error('rsvp guest confirmation not sent', r.error || 'mailer not configured'); });
      }
    }
  } catch (e) { console.error('lead save failed', e); res.status(500).json({ ok: false, error: 'could not send' }); }
});

// ── AI Concierge: natural-language member finder ────────────
// Keyword pre-rank → ground an LLM on the top candidates → return an answer +
// recommended members. Falls back to pure keyword results when no LLM key is set
// (so it always works). Real member data only — the model can't invent members.
const STOPWORDS = new Set(('a an and any are am as at be been by can could did do does for find from get has have help i if in is it looking me my near need of on or please some that the them they this to want we what when where which who with you your').split(' '));
function rankMembers(members, q, limit = 20) {
  // siteKeywords: words read from the member's website, weighed below the
  // office's own keywords (backend/site-keywords.js).
  const fields = [['name', 10], ['category', 6], ['categories', 6], ['typeOfBusiness', 6], ['keywords', 5], ['group', 5],
    ['neighborhood', 4], ['city', 4], ['siteKeywords', 3], ['tagline', 3], ['tags', 2], ['description', 1]];
  const words = String(q).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOPWORDS.has(w));
  const scored = members.map((m) => {
    let total = 0;
    for (const w of words) {
      const wb = new RegExp('\\b' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b');
      let best = 0;
      for (const [f, wt] of fields) { const v = m[f]; if (!v) continue; const lv = String(v).toLowerCase(); if (wb.test(lv)) best = Math.max(best, wt * 2); else if (w.length > 3 && lv.includes(w)) best = Math.max(best, wt); }
      total += best;
    }
    return [m, total];
  }).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]);
  return scored.slice(0, limit).map(([m]) => m);
}

// A member as the explore search, Wendy's guide links and the voice agent
// hand it out: public fields only, plus the page to send someone to.
function exploreMember(m) {
  return { id: m.id, slug: m.slug, name: m.name, category: m.category || '', neighborhood: m.neighborhood || '',
    address: m.address || '', city: m.city || '', phone: m.phone || '', website: m.website || '', tagline: m.tagline || '', logo: m.logo || '',
    seal: m.seal || '', tier: m.tier || '',
    url: m.slug ? `/members/${m.slug}` : `/members/profile.html?id=${encodeURIComponent(m.id)}` };
}
/* Guides, sections and members for a question, plus whether to offer the
   referral request. Public and read-only: /explore.html searches with it as
   the visitor types, and the site-wide voice agent calls it as a tool. */
export async function exploreSearch(q, { members: limitMembers = 8 } = {}) {
  const all = (await loadMembersPublic()).members;
  const found = searchGuides(readGuides(), all, q);
  const ranked = rankMembers(all, expand(q).join(' ') || q, limitMembers);
  return { q, ...found, members: ranked.map(exploreMember), referral: referralFor(q) };
}
router.get('/explore', async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 200);
  if (!q) return res.json({ q: '', guides: [], sections: [], members: [], referral: { suggest: false } });
  try {
    const n = Math.max(1, Math.min(12, parseInt(req.query.limit, 10) || 8));
    res.set('Cache-Control', 'public, max-age=60');
    res.json(await exploreSearch(q, { members: n }));
  } catch (e) { console.error('explore error', e); res.status(500).json({ error: 'Search is unavailable right now.' }); }
});

router.post('/concierge', async (req, res) => {
  const q = String((req.body && req.body.q) || '').trim().slice(0, 400);
  // Optional page scope from a guide or the dining page, e.g. "(holiday party,
  // private dining or catering)". It steers matching and the model but is never
  // echoed back, so the visitor only ever sees their own question.
  const context = String((req.body && req.body.context) || '').trim().slice(0, 200);
  if (!q) return res.status(400).json({ error: 'Ask a question, e.g. "Who can cater a 50-person event in Tarzana?"' });
  try {
    const all = (await loadMembersPublic()).members;
    // Nov 2026: Wendy also points to the guide section that fits and, when the
    // visitor is planning something, offers the referral request. Guides are
    // matched on the question alone; the page context only steers members.
    const found = searchGuides(readGuides(), all, q, { limitGuides: 2, limitSections: 3 });
    const referral = referralFor(q + ' ' + context);
    const extras = { guides: found.guides, sections: found.sections, referral };
    // Everyday words are expanded ("DJ" → music, entertainment) so a member
    // filed under the directory's own word is still a candidate.
    const words = [q, context, expand(q).join(' ')].filter(Boolean).join(' ');
    const candidates = rankMembers(all, words, 30);
    if (!candidates.length) {
      return res.json({ answer: referral.suggest
        ? `I couldn't find a Chamber member for that exactly. Send the Chamber a referral request and the office will connect you, or call (818) 347-4737.`
        : `I couldn't find a Chamber member matching that. Try different words, browse the directory, or call the Chamber at (818) 347-4737.`, members: [], provider: 'none', ...extras });
    }
    if (!llm.enabled()) {
      // No LLM key → return the keyword matches directly.
      return res.json({ answer: `Here are the closest Chamber members for "${q}":`, members: candidates.slice(0, 6), provider: 'keyword', ...extras });
    }
    const list = candidates.map((m) => `- id:${m.id} | ${m.name} | ${[m.category].concat(m.categories || []).filter(Boolean).filter((c, i, a) => a.indexOf(c) === i).join(', ') || m.group || ''} | ${m.neighborhood || m.city || ''}${m.tagline ? ' | ' + m.tagline : ''}`).join('\n');
    const guideLine = found.sections.length || found.guides.length
      ? `\nThe page will also link these Chamber guides under your answer: ${found.sections.map((x) => `${x.guideTitle}: ${x.title}`).concat(found.guides.map((g) => g.title)).slice(0, 3).join('; ')}.`
      : '';
    const refLine = referral.suggest
      ? '\nThe visitor is planning something. The page will offer the Chamber\'s free referral request, where the office personally connects them with member businesses; you may mention it in a few words.'
      : '';
    const system = 'You are Wendy, the friendly concierge for the West Valley · Warner Center Chamber of Commerce. Recommend ONLY businesses from the provided member list — never invent members, prices, hours or services a listing does not state. Be warm, brief, and local. You may refer to yourself as Wendy.';
    // memberIds FIRST + short answer so a truncated response still yields picks.
    const prompt = `Member candidates (id | name | categories | area | tagline):\n${list}\n\nVisitor question: "${q}"${context ? `\nPage they are asking from: ${context}` : ''}${guideLine}${refLine}\n\nChoose the up to 5 most relevant members. Reply with ONLY compact JSON, answer under 30 words:\n{"memberIds":["id1","id2"],"answer":"one short helpful sentence"}`;
    const raw = await llm.complete({ system, prompt, json: true, maxTokens: 800 });
    let parsed = {};
    try {
      const jsonMatch = String(raw).replace(/```json|```/g, '').match(/\{[\s\S]*\}/);
      parsed = JSON.parse(jsonMatch ? jsonMatch[0] : raw);
    } catch (e) { console.error('concierge JSON parse failed:', String(raw).slice(0, 160)); parsed = {}; }
    const byId = Object.fromEntries(candidates.map((m) => [m.id, m]));
    let picked = (parsed.memberIds || []).map((id) => byId[id]).filter(Boolean);
    // Only fall back to raw keyword hits if the model didn't answer at all
    // (parse failure). If it answered with no picks, trust it (members: []).
    if (!picked.length && !parsed.answer) picked = candidates.slice(0, 5);
    res.json({ answer: parsed.answer || `Here are members that can help with "${q}":`, members: picked, provider: llm.provider(), ...extras });
  } catch (e) {
    console.error('concierge error', e);
    res.status(500).json({ error: 'The concierge is unavailable right now. Please try the directory search.' });
  }
});

/* ── The welcome letter, editable by the office ──────────────
   Felicia, Sep 8 2026: "We would like to add a couple things to the welcome
   letter that gets sent out to the new members. How can we do that?" She
   could not: the copy was hardcoded in THREE places here — the preview, the
   plain-text send and the HTML send — so only I could change a word of it,
   and the three could drift apart from each other.

   Now one plain-text template in settings, and the HTML is derived from it,
   so the letter the office previews is the letter that goes out. The default
   below is the existing copy verbatim, so nothing changes until they edit it.

   {{link}} is REQUIRED and the save refuses without it: it is the
   set-your-password link, and a welcome letter that has lost it is a welcome
   letter that does not work. */
const WELCOME_KEY = 'welcomeLetter';
const WELCOME_FIELDS = [
  { tag: '{{name}}', what: 'Who it is going to — their contact name, or the business name if we have no contact.' },
  { tag: '{{business}}', what: 'The business name as it appears in the directory.' },
  { tag: '{{link}}', what: 'Their set-your-password sign-in link. Required — the letter cannot be saved without it.' },
];
const WELCOME_DEFAULT = {
  subject: 'Welcome to the West Valley · Warner Center Chamber of Commerce!',
  body: [
    'Welcome, {{name}}!',
    'Log in to your very own website profile on the Chamber of Commerce website — have your logo, headshot, and headline ready, and update often.',
    'Set your password and sign in here (link expires in 1 hour; after that use "Forgot password" on the sign-in page):\n{{link}}',
    'Be sure the Chamber office has all of your preferred contact information for publishing. You will be announced in our newsletter — if you would like a social media campaign to accompany that, it is only $50. Let us know!',
    'And join our WVWC Group on Facebook.',
    'Be Connected,\nWest Valley · Warner Center Chamber of Commerce\n(818) 347-4737 · www.woodlandhillscc.net',
  ].join('\n\n'),
};
async function loadWelcomeLetter() {
  try {
    const raw = await repo.getSetting(WELCOME_KEY);
    if (!raw) return { ...WELCOME_DEFAULT, isDefault: true };
    const t = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const subject = String((t && t.subject) || '').trim();
    const body = String((t && t.body) || '').trim();
    if (!subject || !body || !body.includes('{{link}}')) return { ...WELCOME_DEFAULT, isDefault: true };
    return { subject, body, isDefault: false };
  } catch (e) { return { ...WELCOME_DEFAULT, isDefault: true }; }
}
// Merge fields → the member's own details. Never leaves a raw {{tag}} behind.
function fillWelcome(tpl, { name, business, link }) {
  const map = { '{{name}}': name, '{{business}}': business, '{{link}}': link };
  const sub = (str) => String(str || '').replace(/\{\{(name|business|link)\}\}/g, (m) => map[m] || '');
  return { subject: sub(tpl.subject), text: sub(tpl.body) };
}
/* The HTML half is GENERATED from the same plain text rather than written
   separately — blank line = paragraph, and the sign-in link becomes a real
   anchor. Two hand-kept copies is exactly how the preview and the sent mail
   drifted apart before. */
function welcomeHtml(text, link) {
  return String(text).split(/\n{2,}/).map((para) => {
    const html = esc(para).replace(/\n/g, '<br>');
    return `<p>${link ? html.split(esc(link)).join(`<a href="${esc(link)}">${esc(link)}</a>`) : html}</p>`;
  }).join('\n');
}

/* The office's letter, filled in and sent. Every path that welcomes a new
   member goes through here, so the letter edited under Admin → Content is the
   letter every one of them gets. Adding a member by hand under Members used
   to send its own hardcoded note instead (Felicia, Sep 30 2026, updating
   "our welcome email that goes out to everyone"). */
async function sendWelcomeLetter(m, addr, link) {
  const tpl = await loadWelcomeLetter();
  const filled = fillWelcome(tpl, {
    name: m.contactName || m.name || 'there', business: m.name || '', link,
  });
  return email.send({ to: addr, subject: filled.subject, text: filled.text, html: welcomeHtml(filled.text, link) });
}

router.get('/admin/welcome-letter', requireAdmin, async (_req, res) => {
  try { res.json({ ok: true, ...(await loadWelcomeLetter()), fields: WELCOME_FIELDS, defaultBody: WELCOME_DEFAULT.body, defaultSubject: WELCOME_DEFAULT.subject }); }
  catch (e) { res.status(500).json({ error: 'Could not load the welcome letter.' }); }
});
router.post('/admin/welcome-letter', requireAdmin, async (req, res) => {
  const b = req.body || {};
  try {
    if (b.reset) {
      await repo.setSetting(WELCOME_KEY, '');
      return res.json({ ok: true, ...(await loadWelcomeLetter()) });
    }
    const subject = String(b.subject || '').trim().slice(0, 200);
    const body = String(b.body || '').trim().slice(0, 8000);
    if (!subject) return res.status(400).json({ error: 'Give the email a subject line.' });
    if (!body) return res.status(400).json({ error: 'The letter cannot be empty.' });
    if (!body.includes('{{link}}')) {
      return res.status(400).json({ error: 'The letter must keep {{link}} somewhere in it — that is the new member’s set-your-password link, and without it they cannot get into their profile.' });
    }
    const unknown = [...body.matchAll(/\{\{\s*([a-z_]+)\s*\}\}/gi)].map((m) => m[1].toLowerCase())
      .filter((n) => !['name', 'business', 'link'].includes(n));
    if (unknown.length) {
      return res.status(400).json({ error: `There is no {{${unknown[0]}}} to fill in. You can use {{name}}, {{business}} and {{link}}.` });
    }
    await repo.setSetting(WELCOME_KEY, JSON.stringify({ subject, body }));
    res.json({ ok: true, ...(await loadWelcomeLetter()) });
  } catch (e) { console.error('welcome-letter save', e); res.status(500).json({ error: 'Could not save the welcome letter.' }); }
});

// ── Admin API ───────────────────────────────────────────────
// Send (or resend) the member welcome email — the office's welcome letter
// with their website login link (per Felicia, Jul 2026: "I approved a new
// member. Where/how do I send the welcome email?"). Works whether or not the
// login exists yet: it's created on the fly, and the email carries a
// set-your-password link either way.
router.post('/admin/members/:id/send-welcome', requireAdmin, async (req, res) => {
  try {
    const { members } = await loadMembersFull();
    const m = members.find((x) => x.id === req.params.id);
    if (!m) return res.status(404).json({ error: 'member not found' });
    const addr = String((req.body && req.body.email) || m.email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addr)) return res.status(400).json({ error: 'This member has no email on file — add one first.' });
    // Preview mode: return the exact copy without creating a login or sending
    // (per the office, Jul 2026 — "we want to see a copy of the welcome
    // letter that is being sent"). The sign-in link shows as a placeholder.
    if (req.body && req.body.preview) {
      // Same template the send uses, so the preview cannot drift from the mail.
      const tpl = await loadWelcomeLetter();
      const filled = fillWelcome(tpl, {
        name: m.contactName || m.name || 'there', business: m.name || '',
        link: '[ their personal sign-in link goes here ]',
      });
      return res.json({ ok: true, preview: true, to: addr, isDefault: tpl.isDefault, ...filled });
    }
    const existingUser = await users.getUserByEmail(addr);
    if (!existingUser) {
      await users.bulkImportMembers([{ email: addr, memberId: m.id, username: m.contactName || m.name, passwordHash: null, passwordAlgo: 'unknown', needsReset: true }]);
    }
    const token = auth.signResetToken(addr);
    const base = siteBase(req);
    const link = `${base}/auth/reset.html?token=${encodeURIComponent(token)}`;
    const r = await sendWelcomeLetter(m, addr, link);
    if (r && r.ok === false) return res.status(500).json({ error: 'Email could not be sent: ' + (r.error || 'provider error') });
    if (r && r.skipped) return res.status(500).json({ error: 'Email provider is not configured on the server.' });
    // Stamp the member so the panel shows "welcome sent <date>" instead of
    // leaving the office guessing whether it went out (Felicia, Jul 13).
    const welcomeSent = new Date().toISOString();
    try { await repo.setOverride(req.params.id, { welcomeSent }); } catch (e) { /* non-fatal */ }
    res.json({ ok: true, email: addr, loginCreated: !existingUser, welcomeSent });
  } catch (e) { console.error('send-welcome', e); res.status(500).json({ error: 'could not send the welcome email' }); }
});

// Force a member to reset their password (old password stops working).
// A member can have more than one login (one per representative) — when they
// do, the office must say WHICH one, so forcing a reset on one rep never
// locks the other rep out too.
router.post('/admin/members/:id/reset-password', requireAdmin, async (req, res) => {
  try {
    const which = String((req.body && req.body.email) || '').trim().toLowerCase();
    const logins = await users.listByMemberId(req.params.id);
    if (!logins.length) return res.status(404).json({ error: 'No login is linked to that member.' });
    if (which && !logins.some((u) => u.email === which)) {
      return res.status(404).json({ error: 'That email is not one of this member\'s logins.' });
    }
    if (!which && logins.length > 1) {
      return res.status(409).json({ error: 'multiple-logins', logins: logins.map((u) => u.email) });
    }
    const reset = await users.requireReset(req.params.id, which || logins[0].email);
    if (!reset.length) return res.status(404).json({ error: 'No login is linked to that member.' });
    res.json({ ok: true, email: reset[0], message: `${reset.join(', ')} will be required to set a new password at next login.` });
  } catch (e) { console.error('reset-password', e); res.status(500).json({ error: 'could not reset' }); }
});

// Admin sets a login's password directly (e.g. the office sets it for a member
// over the phone). Keyed by email (shown on the Users & Roles page). Min 8 chars;
// clears any pending reset so the member can sign in immediately.
router.post('/admin/users/:email/set-password', requireAdmin, async (req, res) => {
  const pw = String((req.body && req.body.password) || '');
  if (pw.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
  try {
    await users.updatePassword(decodeURIComponent(req.params.email), auth.hashPassword(pw));
    res.json({ ok: true });
  } catch (e) { console.error('admin set-password', e); res.status(500).json({ error: 'could not set password' }); }
});

// Admin creates a LOGIN for an existing directory member — the first one, or
// an ADDITIONAL one for a second representative (Felicia, Aug 25 2026: "some
// accounts have 2 admins working on their profiles"). Each rep signs in with
// their own email and password; they all open the same business profile.
router.post('/admin/members/:id/create-login', requireAdmin, async (req, res) => {
  const emailAddr = String((req.body && req.body.email) || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(emailAddr)) return res.status(400).json({ error: 'A valid email address is required.' });
  try {
    const m = (await loadMembersFull()).members.find((x) => x.id === req.params.id);
    if (!m) return res.status(404).json({ error: 'member not found' });
    const existing = await users.getUserByEmail(emailAddr);
    if (existing && ['staff', 'admin', 'super_admin'].includes(existing.role || 'member')) {
      return res.status(409).json({ error: 'That email is a Chamber staff login — it can\'t double as a member sign-in.' });
    }
    if (existing && existing.memberId && existing.memberId !== m.id) {
      return res.status(409).json({ error: 'That email already belongs to another member\'s login.' });
    }
    const detail = await attachLoginAndInvite(m.id, emailAddr, req.body.name || m.contactName, m.name, req, req.body.sendInvite !== false);
    res.json({ ok: true, email: emailAddr, detail, already: !!existing });
  } catch (e) { console.error('create-login', e); res.status(500).json({ error: 'could not create the login' }); }
});

// The logins on file for one member — every representative's sign-in, so the
// office can see who has access to the profile and manage each one.
router.get('/admin/members/:id/logins', requireAdmin, async (req, res) => {
  try { res.json({ logins: await users.listByMemberId(req.params.id) }); }
  catch (e) { console.error('list logins', e); res.status(500).json({ error: 'could not load logins' }); }
});

// Remove one representative's website access (they left the company, etc.).
// The business profile is untouched — only that person's sign-in goes away.
router.post('/admin/members/:id/remove-login', requireAdmin, async (req, res) => {
  const emailAddr = String((req.body && req.body.email) || '').trim().toLowerCase();
  if (!emailAddr) return res.status(400).json({ error: 'Say which login to remove.' });
  try {
    const ok = await users.removeLogin(req.params.id, emailAddr);
    if (!ok) return res.status(404).json({ error: 'That login is not one of this member\'s (staff accounts can\'t be removed here).' });
    res.json({ ok: true, email: emailAddr });
  } catch (e) { console.error('remove-login', e); res.status(500).json({ error: 'could not remove the login' }); }
});

// Admin generates a one-time SIGN-IN link for a member's login — so the office
// can open the member's portal view to assist them (open it in a private/
// incognito window to keep your admin session), or text/email it to the member.
// Uses the existing 20-minute magic-link tokens; no password is exposed.
// With two or more representatives on the account, ?email= says whose view;
// leaving it off when there are several returns the list so the office can pick.
router.get('/admin/members/:id/login-link', requireAdmin, async (req, res) => {
  try {
    const logins = await users.listByMemberId(req.params.id);
    if (!logins.length) return res.status(404).json({ error: 'No login is linked to that member.' });
    const which = String(req.query.email || '').trim().toLowerCase();
    let u = which ? logins.find((x) => x.email === which) : (logins.length === 1 ? logins[0] : null);
    if (which && !u) return res.status(404).json({ error: 'That email is not one of this member\'s logins.' });
    if (!u) return res.status(409).json({ error: 'multiple-logins', logins: logins.map((x) => x.email) });
    const token = auth.signMagicToken(u.email);
    const base = siteBase(req);
    res.json({ ok: true, email: u.email, link: `${base}/api/auth/magic/verify?token=${encodeURIComponent(token)}`, expiresInMinutes: 20 });
  } catch (e) { console.error('login-link', e); res.status(500).json({ error: 'could not generate link' }); }
});

// Same 20-minute view link, resolved by EMAIL instead of member id (Felicia,
// Aug 20 2026 — she starts from Groups → Manage, where the group manager's
// LOGIN address is what's on file; it often differs from the address on their
// directory listing, so a listing lookup would come up empty).
router.get('/admin/login-link-by-email', requireAdmin, async (req, res) => {
  try {
    const em = String(req.query.email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) return res.status(400).json({ error: 'Provide a valid email address.' });
    const list = await users.listUsers();
    const u = (list || []).find((x) => String(x.email || '').toLowerCase() === em) || null;
    if (!u) return res.status(404).json({ error: 'no-login' });
    const token = auth.signMagicToken(u.email);
    const base = siteBase(req);
    res.json({ ok: true, email: u.email, link: `${base}/api/auth/magic/verify?token=${encodeURIComponent(token)}`, expiresInMinutes: 20 });
  } catch (e) { console.error('login-link-by-email', e); res.status(500).json({ error: 'could not generate link' }); }
});

// Admin generates a password-reset LINK for a login — useful while transactional
// email isn't configured yet: staff can copy the link and send it to the member.
router.get('/admin/users/:email/reset-link', requireAdmin, async (req, res) => {
  try {
    const em = decodeURIComponent(req.params.email);
    const token = auth.signResetToken(em);
    const base = siteBase(req);
    res.json({ ok: true, email: em, link: `${base}/auth/reset.html?token=${encodeURIComponent(token)}`, expiresInHours: 1 });
  } catch (e) { console.error('reset-link', e); res.status(500).json({ error: 'could not generate link' }); }
});

// Resolve a member's login address (per the office, Jul 15 — sends must go
// FROM the website, not pasted into staff Outlook where filters eat them).
// `wanted` picks a specific representative's login when the account has more
// than one; it must be one of the member's logins or the listing email.
async function memberLoginAddress(id, wanted) {
  const { members } = await loadMembersFull();
  const m = members.find((x) => x.id === id);
  if (!m) return { error: 'member not found', code: 404 };
  let addr = String(m.email || '').trim().toLowerCase();
  if (wanted) {
    wanted = String(wanted).trim().toLowerCase();
    const logins = await users.listByMemberId(id);
    if (wanted !== addr && !logins.some((u) => u.email === wanted)) {
      return { error: 'That email is not one of this member\'s logins.', code: 404 };
    }
    addr = wanted;
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addr)) return { error: 'This member has no email on file — add one first.', code: 400 };
  return { m, addr };
}

// Email the member a password-reset link, sent BY the website (Graph/Resend) —
// this is what the old "Reset link" button should have done instead of just
// copying a URL for staff to forward from Outlook (Felicia, Jul 15).
router.post('/admin/members/:id/send-reset', requireAdmin, async (req, res) => {
  try {
    const info = await memberLoginAddress(req.params.id, req.body && req.body.email);
    if (info.error) return res.status(info.code).json({ error: info.error });
    const { m, addr } = info;
    if (!(await users.getUserByEmail(addr))) {
      await users.bulkImportMembers([{ email: addr, memberId: m.id, username: m.contactName || m.name, passwordHash: null, passwordAlgo: 'unknown', needsReset: true }]);
    }
    const base = siteBase(req);
    const link = `${base}/auth/reset.html?token=${encodeURIComponent(auth.signResetToken(addr))}`;
    const hello = m.contactName ? `, ${m.contactName}` : '';
    const r = await email.send({
      to: addr,
      subject: 'Set your West Valley · Warner Center Chamber password',
      text: `Hello${hello},\n\nHere is your link to set a new password for your Chamber account (${addr}). It expires in 1 hour:\n${link}\n\nIf the link expires, ask the Chamber office to send a new one, or use “Forgot password” on the sign-in page.\n\nWest Valley · Warner Center Chamber of Commerce\n(818) 347-4737`,
      html: `<p>Hello${esc(hello)},</p><p>Here is your link to set a new password for your Chamber account (<strong>${esc(addr)}</strong>). It expires in 1 hour:</p><p><a href="${link}"><strong>Set your password</strong></a></p><p>If the link expires, ask the Chamber office to send a new one, or use “Forgot password” on the <a href="${base}/auth/login.html">sign-in page</a>.</p><p>West Valley · Warner Center Chamber of Commerce<br>(818) 347-4737</p>`,
    });
    if (r && r.skipped) return res.status(500).json({ error: 'Email provider is not configured on the server.' });
    if (r && r.ok === false) return res.status(500).json({ error: 'Email could not be sent: ' + (r.error || 'provider error') });
    res.json({ ok: true, email: addr });
  } catch (e) { console.error('send-reset', e); res.status(500).json({ error: 'could not send the reset link' }); }
});

// Email the member a one-click passwordless SIGN-IN link, sent by the website.
// Best for members who can't manage passwords: they click and they're in.
router.post('/admin/members/:id/send-signin', requireAdmin, async (req, res) => {
  try {
    const info = await memberLoginAddress(req.params.id, req.body && req.body.email);
    if (info.error) return res.status(info.code).json({ error: info.error });
    const { m, addr } = info;
    // The magic-verify step needs a user record to exist; create a passwordless
    // one if there isn't a login yet, so the link works the first time too.
    if (!(await users.getUserByEmail(addr))) {
      await users.bulkImportMembers([{ email: addr, memberId: m.id, username: m.contactName || m.name, passwordHash: null, passwordAlgo: 'unknown', needsReset: true }]);
    }
    const base = siteBase(req);
    const link = `${base}/api/auth/magic/verify?token=${encodeURIComponent(auth.signMagicToken(addr))}`;
    const hello = m.contactName ? `, ${m.contactName}` : '';
    const r = await email.send({
      to: addr,
      subject: 'Your West Valley · Warner Center Chamber sign-in link',
      text: `Hello${hello},\n\nClick to sign straight in to your Chamber account (${addr}) — no password needed. This link expires in 20 minutes:\n${link}\n\nOnce you're in, you can set a password under your profile if you'd like.\n\nWest Valley · Warner Center Chamber of Commerce\n(818) 347-4737`,
      html: `<p>Hello${esc(hello)},</p><p>Click to sign straight in to your Chamber account (<strong>${esc(addr)}</strong>) — no password needed. This link expires in 20 minutes:</p><p><a href="${link}"><strong>Sign in to the Chamber</strong></a></p><p>Once you're in, you can set a password under your profile if you'd like.</p><p>West Valley · Warner Center Chamber of Commerce<br>(818) 347-4737</p>`,
    });
    if (r && r.skipped) return res.status(500).json({ error: 'Email provider is not configured on the server.' });
    if (r && r.ok === false) return res.status(500).json({ error: 'Email could not be sent: ' + (r.error || 'provider error') });
    res.json({ ok: true, email: addr });
  } catch (e) { console.error('send-signin', e); res.status(500).json({ error: 'could not send the sign-in link' }); }
});

// Admin-only: verify the transactional-email pipeline end-to-end.
// GET /api/admin/email-test?to=someone@example.com  (defaults to the chamber notify inbox)
router.get('/admin/email-test', requireAdmin, async (req, res) => {
  const to = String(req.query.to || email.notifyTo());
  const detail = await email.diagnose(to);
  res.json({ enabled: email.enabled(), notifyTo: email.notifyTo(), to, ...detail });
});

/* Everything waiting on the office, in one list (Felicia, Jul 29 2026).
   "We don't need the notification sent to us as long as we could see it when
   we go into the dashboard." The pending counter used to mean members only, so
   a job posting or a community event could sit unseen. */
async function pendingApprovals() {
  const out = [];
  try {
    const { members } = await loadMembersFull();
    for (const m of members.filter((x) => x.status === 'pending')) {
      out.push({ kind: 'member', label: 'New member', title: m.name || m.contactName || m.id, id: m.id, href: 'approvals.html' });
    }
  } catch (e) {}
  try {
    for (const p of await repo.listPosts({ status: 'pending' })) {
      const community = p.meta && p.meta.community;
      out.push({
        kind: p.type === 'job' ? 'job' : 'post',
        label: p.type === 'job' ? (community ? 'Job posting (community)' : 'Job posting') : 'Member content',
        title: p.title || p.id, id: p.id, who: p.authorName || '', created: p.created || '',
        href: 'content.html',
      });
    }
  } catch (e) {}
  try {
    for (const ev of await loadEvents()) {
      if ((ev.status || 'approved') !== 'pending') continue;
      out.push({
        kind: ev.hostKind === 'community' ? 'community-event' : 'event',
        label: ev.hostKind === 'community' ? 'Community event' : 'Member event',
        title: ev.title || ev.id, id: ev.id, who: ev.hostName || ev.submittedByName || '',
        created: ev.date || '', href: 'events.html?tab=pending',
      });
    }
  } catch (e) {}
  try {
    for (const g of await loadGroups()) {
      for (const m of (g.members || [])) {
        if (m.status !== 'pending') continue;
        out.push({
          kind: 'group-join', label: `Join request — ${g.name}`,
          title: m.name || m.email || m.id, id: `${g.id}:${m.id}`, who: m.business || '',
          href: 'groups.html',
        });
      }
    }
  } catch (e) {}
  try {
    for (const l of await repo.listLeads()) {
      if (l.kind === 'ribbon-cutting' && l.status !== 'done') {
        out.push({ kind: 'ribbon', label: 'Ribbon cutting request', title: l.company || l.name || l.id, id: l.id, href: 'ribbon-cuttings.html' });
      }
    }
  } catch (e) {}
  return out;
}

router.get('/admin/approvals-feed', requireAdmin, async (_req, res) => {
  try {
    const items = await pendingApprovals();
    res.json({ ok: true, count: items.length, items });
  } catch (e) { console.error('approvals-feed', e); res.status(500).json({ error: 'Could not load the approvals list.' }); }
});

// A Chamber mailbox the email service has stopped sending to (Felicia, Nov 16
// 2026). The dashboard shows each one in red with an Unblock button.
router.get('/admin/office-mail', requireAdmin, async (_req, res) => {
  try { res.json({ ok: true, blocked: await listOfficeBlocks() }); }
  catch (e) { console.error('office-mail', e); res.status(500).json({ error: 'Could not check office email.' }); }
});
router.post('/admin/office-mail/unblock', requireAdmin, async (req, res) => {
  try {
    const out = await unblockOffice((req.body || {}).address);
    if (!out.ok) return res.status(out.status || 500).json({ error: out.error });
    console.log(`[office-mail] ${out.address} unblocked by ${(req.user && req.user.sub) || 'staff'}`);
    res.json(out);
  } catch (e) { console.error('office-mail unblock', e); res.status(500).json({ error: 'Could not unblock that address.' }); }
});

router.get('/admin/summary', requireAdmin, async (_req, res) => {
  try {
    const { members, source } = await loadMembersFull();
    const leads = await repo.listLeads();
    const orders = await repo.listOrders();
    const pendingPosts = (await repo.listPosts({ status: 'pending' })).length;
    const approvals = await pendingApprovals();
    res.json({
      source,
      members: members.length,
      pendingMembers: members.filter((m) => m.status === 'pending').length,
      leaders: members.filter((m) => m.leaderStatus).length,
      newLeads: leads.filter((l) => l.status === 'new').length,
      pendingPosts,
      // Every kind of approval, not just members — the office works off this
      // number instead of email notifications.
      pendingAll: approvals.length,
      pendingByKind: approvals.reduce((acc, a) => { acc[a.kind] = (acc[a.kind] || 0) + 1; return acc; }, {}),
      // Declined attempts are visible in the Pay Log but never count as money.
      orders: orders.filter((o) => (o.status || 'paid') !== 'declined').length,
      revenue: orders.filter((o) => (o.status || 'paid') === 'paid').reduce((s, o) => s + (Number(o.amount) || 0), 0),
      // ── At-a-glance detail for the dashboard cards (Michael, Jul 30 2026:
      // "the top cards need more description and information at a glance").
      // A bare number tells the office how much there is, never what it is —
      // these are the one-line answers to "…of what?" for each card.
      glance: await dashboardGlance({ members, leads, orders }),
    });
  } catch (e) { console.error(e); res.status(500).json({ error: 'summary failed' }); }
});
/* The second line on each dashboard card. Everything here is derived from data
   the summary already loaded, plus the event list — no extra round trips. */
async function dashboardGlance({ members, leads, orders }) {
  const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString();
  const since7 = daysAgo(7);
  const since30 = daysAgo(30);
  // Leads stamp `received`, orders `created`, events `date` — without the
  // received fallback the "came in this week" hint always read zero.
  const when = (x) => String((x && (x.created || x.date || x.received)) || '');
  const paid = orders.filter((o) => (o.status || 'paid') === 'paid');
  const money = (n) => '$' + Math.round(n).toLocaleString('en-US');
  /* A bare 'YYYY-MM-DD' parses as UTC midnight, so formatting it in a US
     timezone lands on the day BEFORE — an Aug 3 event read "Aug 2" on the
     dashboard. Format date-only strings from their own parts and never involve
     a timezone; full timestamps (orders) still convert normally. */
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dayLabel = (iso) => {
    const s = String(iso || '');
    const dateOnly = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateOnly) return `${MON[Number(dateOnly[2]) - 1]} ${Number(dateOnly[3])}`;
    const d = new Date(s);
    return isNaN(d) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  };
  let nextEvent = null;
  try {
    const today = new Date().toISOString().slice(0, 10);
    nextEvent = (await loadEvents())
      .filter((e) => e.confirmed && e.date && e.date >= today && (e.status || 'approved') === 'approved')
      .sort((a, b) => String(a.date).localeCompare(String(b.date)))[0] || null;
  } catch (e) { /* events unavailable → the card just omits its hint */ }
  const lastPaid = paid.slice().sort((a, b) => when(b).localeCompare(when(a)))[0];
  return {
    membersPending: members.filter((m) => m.status === 'pending').length,
    membersActive: members.filter((m) => (m.status || 'approved') === 'approved').length,
    leads7: leads.filter((l) => l.status !== 'spam' && when(l) >= since7).length,
    revenue30: money(paid.filter((o) => when(o) >= since30).reduce((s, o) => s + (Number(o.amount) || 0), 0)),
    lastPayment: lastPaid ? `${money(Number(lastPaid.amount) || 0)} on ${dayLabel(when(lastPaid))}` : '',
    nextEvent: nextEvent ? { title: nextEvent.title, date: nextEvent.date, when: dayLabel(nextEvent.date), id: nextEvent.id } : null,
  };
}

router.get('/admin/members', requireAdmin, async (req, res) => {
  try {
    let { members } = await loadMembersFull();
    if (req.query.status) members = members.filter((m) => (m.status || 'approved') === req.query.status);
    if (req.query.q) {
      /* Diana, Sep 9 2026, trying to pull a list of restaurants to invite:
         she typed "restaurants" and the roster said 2 members. There are 40.

         Two reasons, both here. The categories are stored singular
         ("Restaurant"), and a substring test means the PLURAL matches nothing —
         the 2 she saw were businesses with "restaurants" inside their email
         domain. And only the PRIMARY category was searched, so a caterer who
         is also a restaurant never showed up.

         So: search every category a member carries, and let a trailing "s"
         fall off. Both only ever widen the result. */
      const q = req.query.q.toLowerCase().trim();
      /* Plurals only, and only the mechanical ones. Every rule strictly ADDS a
         candidate, so a search can widen but never lose a member it used to
         find. Checked against all 257 categories on the roster: these three
         cover every one a plural search was missing.
           notaries  -> notary     (bakeries, groceries, pharmacies, cemeteries)
           presses   -> press      (businesses, glasses)
           restaurants -> restaurant
         Derivational forms are deliberately NOT guessed — "caterers" will not
         find "Catering", because turning caterers into cater means guessing at
         word roots and quietly returning the wrong businesses. The Guide says
         to use the shortest distinctive word instead. */
      const alts = [q];
      if (q.endsWith('ies') && q.length > 4) alts.push(q.slice(0, -3) + 'y');
      if (q.endsWith('es') && q.length > 4) alts.push(q.slice(0, -2));
      // Not after another "s": no English plural is made that way, and
      // "press" -> "pres" quietly dragged in every "Past President".
      if (q.endsWith('s') && !q.endsWith('ss') && q.length > 3) alts.push(q.slice(0, -1));
      /* The one derivational pair, added Sep 16 2026. The note above says
         derivational forms are not guessed, and that still holds for stems in
         general — but the trade categories (Plumbing, Catering, Roofing) versus
         the tradesperson the office types (plumber, caterer, roofer) is a real
         and recurring mismatch, not a guess: Felicia got 3 of the 6 plumbers.
         -er/-ers and -ing are paired in both directions, so "plumber" returns
         exactly what "plumbing" returns. The public directory does the same,
         see tradeForms() in js/chamber.js. */
      const stem = /ers$/.test(q) ? q.slice(0, -3)
        : /er$/.test(q) ? q.slice(0, -2)
        : /ing$/.test(q) ? q.slice(0, -3) : '';
      if (stem.length >= 4) {
        for (const f of [stem + 'ing', stem + 'er', stem + 'ers']) if (f !== q) alts.push(f);
      }
      members = members.filter((m) => {
        const hay = [m.name, m.category, m.contactName, m.email, m.neighborhood,
          ...(Array.isArray(m.categories) ? m.categories : [])]
          .filter(Boolean).join(' ').toLowerCase();
        return alts.some((a) => hay.includes(a));
      });
    }
    // Every login on each member — a business can have one per representative
    // (Felicia, Aug 25 2026). Admin-only payload; the public /api/members
    // never carries login emails.
    const byMember = {};
    try {
      for (const u of await users.listUsers()) {
        if (!u.memberId || !u.email) continue;
        (byMember[u.memberId] = byMember[u.memberId] || []).push(u.email);
      }
    } catch (e) { /* roster still renders without login counts */ }
    members = members.map((m) => ({ ...m, logins: byMember[m.id] || [] }));
    res.json({ members });
  } catch (e) { res.status(500).json({ error: 'members failed' }); }
});

router.patch('/admin/members/:id', requireAdmin, async (req, res) => {
  try {
    const id = req.params.id;
    const exists = (await loadMembersFull()).members.some((m) => m.id === id);
    if (!exists) return res.status(404).json({ error: 'not found' });
    const b = req.body || {};
    const patch = {};
    if (b.status !== undefined && STATUS_OPTS.includes(b.status)) patch.status = b.status;
    if (b.leaderStatus !== undefined && LEADER_OPTS.includes(b.leaderStatus)) patch.leaderStatus = b.leaderStatus;
  // Extra designations: a member can also appear on other leadership pages
  // (per the office, Jul 2026 — e.g. Board Member AND Ambassador).
  if (Array.isArray(b.designations)) patch.designations = b.designations.filter((d) => d && LEADER_OPTS.includes(d)).slice(0, 5);
    if (b.tier !== undefined) patch.tier = b.tier;
    if (b.featured !== undefined) patch.featured = !!b.featured;
    if (b.expireDate !== undefined) patch.expireDate = (b.expireDate && /^\d{4}-\d{2}-\d{2}$/.test(b.expireDate)) ? b.expireDate : null;
    if (b.termMonths !== undefined) patch.termMonths = (b.termMonths === null || b.termMonths === '') ? null : Number(b.termMonths) || null;
    await repo.setOverride(id, patch);
    res.json({ ok: true, id, applied: patch });
  } catch (e) { console.error(e); res.status(500).json({ error: 'update failed' }); }
});

// Admin edit of a member's PUBLIC PROFILE (name, contact, address, tagline…).
// Same sanitizer + storage as member self-edits, so precedence rules hold.
router.patch('/admin/members/:id/profile', requireAdmin, async (req, res) => {
  try {
    const id = req.params.id;
    const exists = (await loadMembersFull()).members.some((m) => m.id === id);
    if (!exists) return res.status(404).json({ error: 'not found' });
    const patch = sanitizeProfile(req.body || {});
    // boardTitle is ADMIN-ONLY (members must not grant themselves an office) —
    // accepted here, never in the member self-edit sanitizer.
    if (req.body && req.body.boardTitle !== undefined) patch.boardTitle = String(req.body.boardTitle || '').slice(0, 80);
    /* leaderLogo is ADMIN-ONLY for the same reason: it is the logo on the
       public Leader wall, not the member's own branding, and a member must not
       be able to put anything they like on it.

       It also OVERRIDES the profile logo on that wall, which is what made it
       worth exposing at all — Felicia uploaded a new logo to Marriott Warner
       Center's profile on Sep 16 2026 and the wall did not change, because 36
       of the 37 members on it carry one of these and nothing in Admin showed it.
       An empty string clears the override and hands the wall back to the
       member's own logo. */
    if (req.body && req.body.leaderLogo !== undefined) {
      const v = String(req.body.leaderLogo || '').trim().slice(0, 600);
      patch.leaderLogo = (!v || /^(https?:\/\/|\/)/i.test(v)) ? v : '';
    }
    await repo.setMemberEdit(id, patch);
    res.json({ ok: true, id, applied: patch });
  } catch (e) { console.error(e); res.status(500).json({ error: 'update failed' }); }
});

// Change the member's login/contact email (per Felicia's Jul 14 voicemail —
// members hand over a new or rep address, and welcome/reset/sign-in emails
// must follow it). Moves the linked login account at the same time.
router.patch('/admin/members/:id/email', requireAdmin, async (req, res) => {
  const id = req.params.id;
  const newEmail = String((req.body || {}).email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) return res.status(400).json({ error: 'That does not look like a valid email address.' });
  try {
    const m = (await loadMembersFull()).members.find((x) => x.id === id);
    if (!m) return res.status(404).json({ error: 'not found' });
    const taken = await users.getUserByEmail(newEmail);
    if (taken && taken.memberId !== id) return res.status(409).json({ error: 'Another login already uses that email address.' });
    // Move the login that matches the old listing email. With several rep
    // logins and no match, none moves — the listing email still updates, and
    // the response says so instead of guessing which rep to re-address.
    const loginMoved = await users.updateEmailByMemberId(id, newEmail, m.email || '');
    await repo.setMemberEdit(id, { email: newEmail });
    const logins = await users.listByMemberId(id);
    res.json({ ok: true, email: newEmail, loginMoved, previous: m.email || '',
      note: (!loginMoved && logins.length > 1) ? 'This member has ' + logins.length + ' logins and none matched the old address — manage them under 🔑 Logins.' : undefined });
  } catch (e) { console.error('member email change', e); res.status(500).json({ error: 'could not update the email' }); }
});

// Manually add a member (offline signup — paid offline).
router.post('/admin/members', requireAdmin, async (req, res) => {
  const b = req.body || {};
  if (!b.name) return res.status(400).json({ error: 'Business / member name is required.' });
  const id = 'm-' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);
  const name = String(b.name).slice(0, 160);
  const m = {
    id, slug: slugify(name) || id, name,
    category: String(b.category || 'Member').slice(0, 60),
    group: String(b.group || '').slice(0, 60),
    tier: String(b.tier || 'member').slice(0, 30),
    neighborhood: String(b.neighborhood || b.city || '').slice(0, 80),
    contactName: String(b.contactName || '').slice(0, 120),
    email: String(b.email || '').slice(0, 160),
    phone: String(b.phone || '').slice(0, 40),
    address: String(b.address || '').slice(0, 200),
    city: String(b.city || '').slice(0, 80),
    state: String(b.state || '').slice(0, 20),
    zip: String(b.zip || '').slice(0, 20),
    website: clampUrl(b.website),
    tagline: String(b.tagline || '').slice(0, 300),
    description: String(b.description || '').slice(0, 5000),
    joinDate: /^\d{4}-\d{2}-\d{2}$/.test(b.joinDate || '') ? b.joinDate : new Date().toISOString().slice(0, 10),
    tags: Array.isArray(b.tags) ? b.tags.slice(0, 12).map((t) => String(t).slice(0, 30)) : [],
    status: STATUS_OPTS.includes(b.status) ? b.status : 'approved',
    seal: (name[0] || '?').toUpperCase(),
    paymentType: 'offline',
    addedManually: true,
  };
  if (b.expireDate && /^\d{4}-\d{2}-\d{2}$/.test(b.expireDate)) m.expireDate = b.expireDate;
  if (b.termMonths) m.termMonths = Number(b.termMonths) || null;
  try {
    await repo.addMember(m);
    // Create a member login + email a "set your password" welcome link.
    let login = null;
    if (m.email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m.email)) {
      try {
        await users.bulkImportMembers([{ email: m.email, memberId: m.id, username: m.contactName || m.name, passwordHash: null, passwordAlgo: 'unknown', needsReset: true }]);
        const token = auth.signResetToken(m.email);
        const base = siteBase(req);
        const link = `${base}/auth/reset.html?token=${encodeURIComponent(token)}`;
        const r = await sendWelcomeLetter(m, m.email, link);
        const went = r && r.ok && !r.skipped;
        // Stamped the same way the Welcome button stamps it, so the row reads
        // "Welcome sent" and nobody sends the new member a second copy.
        if (went) {
          m.welcomeSent = new Date().toISOString();
          try { await repo.setOverride(m.id, { welcomeSent: m.welcomeSent }); } catch (e) { /* non-fatal */ }
        }
        login = went ? 'login created · welcome letter sent' : 'login created · email pending (' + (r && r.error ? r.error : 'not configured') + ')';
      } catch (e) { console.error('member login/email', e); login = 'member added; login/email step failed'; }
    }
    res.json({ ok: true, member: m, login });
  }
  catch (e) { console.error('add member', e); res.status(500).json({ error: 'could not add member' }); }
});

// ── Bulk member import (Felicia's CSV upload) ──────────────
// Accepts rows parsed client-side from a ChamberWare-style export. Matches by
// company name so re-uploading an overlapping export NEVER duplicates: an
// existing member gets its blank contact fields filled and (if the row has an
// email and the member has no login yet) a login attached; new companies are
// created like the single "Add a member" form. `sendInvites` controls whether
// welcome/set-password emails go out.
function normalizeJoinDate(s) {
  s = String(s || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); // M/D/YYYY (ChamberWare)
  return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : '';
}
async function attachLoginAndInvite(memberId, emailAddr, displayName, businessName, req, sendInvite) {
  // Only CREATE when the login doesn't exist yet. Re-inviting an existing rep
  // must not blank the password they already set (the old upsert did), and an
  // email that belongs to someone else's account must never be silently
  // re-pointed here.
  let made = 'login already existed';
  if (!(await users.getUserByEmail(emailAddr))) {
    await users.bulkImportMembers([{ email: emailAddr, memberId, username: displayName || businessName, passwordHash: null, passwordAlgo: 'unknown', needsReset: true }]);
    made = 'login created';
  }
  if (!sendInvite) return made + ' (no email sent)';
  const token = auth.signResetToken(emailAddr);
  const base = siteBase(req);
  const link = `${base}/auth/reset.html?token=${encodeURIComponent(token)}`;
  // Login-focused copy (not a "welcome" — the office sends its own welcome
  // letter when members join; this email is purely their website login).
  const r = await email.send({
    to: emailAddr,
    subject: 'Your member login for the Chamber website — set your password',
    text: `Hello${displayName ? ' ' + displayName : ''},\n\nYour member listing for ${businessName} is live on the West Valley · Warner Center Chamber website, and a member login has been created for this email address.\n\nSet your password here to manage your listing (photos, description, offers, and more):\n${link}\n\n(The link expires in 1 hour — if it expires, just use "Forgot password" on the sign-in page at ${base}/auth/login.html.)\n\n— West Valley · Warner Center Chamber of Commerce\n(818) 347-4737`,
    html: `<p>Hello${displayName ? ' ' + esc(displayName) : ''},</p><p>Your member listing for <strong>${esc(businessName)}</strong> is live on the West Valley · Warner Center Chamber website, and a member login has been created for this email address.</p><p><a href="${link}">Set your password</a> to manage your listing — photos, description, offers, and more.</p><p>(The link expires in 1 hour — if it expires, just use “Forgot password” on the <a href="${base}/auth/login.html">sign-in page</a>.)</p><p>— West Valley · Warner Center Chamber of Commerce<br>(818) 347-4737</p>`,
  });
  return r && r.ok ? made + ' · set-password email sent' : made + ' · email pending (' + ((r && r.error) || 'not configured') + ')';
}
router.post('/admin/members/import', requireAdmin, async (req, res) => {
  const rows = Array.isArray(req.body && req.body.members) ? req.body.members.slice(0, 500) : [];
  const sendInvites = !!(req.body && req.body.sendInvites);
  if (!rows.length) return res.status(400).json({ error: 'No rows to import.' });
  try {
    const { members: existing } = await loadMembersFull();
    // Several members can share one company name (e.g. multiple New York Life
    // agents). Group by slug and only treat a row as "the same member" when the
    // CONTACT agrees too — same last name, or the same login email. A same-name
    // company with a different rep becomes a NEW record; nothing gets overridden.
    const bySlug = new Map();
    for (const m of existing) {
      const s = m.slug || slugify(m.name);
      if (!bySlug.has(s)) bySlug.set(s, []);
      bySlug.get(s).push(m);
    }
    const lastWord = (s) => { const p = String(s || '').trim().toLowerCase().split(/\s+/); return p[p.length - 1] || ''; };
    const userList = await users.listUsers().catch(() => []);
    const hasLogin = new Set((userList || []).filter((u) => u.memberId).map((u) => u.memberId));
    const results = [];
    for (const raw of rows) {
      const name = String(raw.name || raw.company || '').trim().slice(0, 160);
      if (!name) { results.push({ name: '(blank)', action: 'skipped', detail: 'no company name' }); continue; }
      const contactName = String(raw.contactName || [raw.firstName, raw.lastName].filter(Boolean).join(' ')).trim().slice(0, 120);
      const emailAddr = String(raw.email || '').trim().toLowerCase().slice(0, 160);
      const emailOk = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(emailAddr);
      const slug = slugify(name);
      const candidates = bySlug.get(slug) || [];
      const found = candidates.find((m) =>
        (emailOk && String(m.email || '').toLowerCase() === emailAddr) ||
        (contactName && lastWord(m.contactName) && lastWord(m.contactName) === lastWord(contactName)) ||
        (!contactName && !emailOk) ||
        (candidates.length === 1 && !String(m.contactName || '').trim()));
      try {
        if (found) {
          // Existing member: fill only blank fields, never overwrite live data.
          const patch = {};
          for (const [k, v] of Object.entries({
            contactName, phone: raw.phone, website: raw.website, address: raw.address,
            city: raw.city, state: raw.state, zip: raw.zip, category: raw.category,
          })) {
            const val = String(v || '').trim();
            if (val && !String(found[k] || '').trim()) patch[k] = val.slice(0, 200);
          }
          if (Object.keys(patch).length) await repo.setMemberEdit(found.id, patch);
          let detail = Object.keys(patch).length ? `filled: ${Object.keys(patch).join(', ')}` : 'already up to date';
          if (emailOk && !hasLogin.has(found.id)) {
            detail += ' · ' + await attachLoginAndInvite(found.id, emailAddr, contactName || found.contactName, found.name, req, sendInvites);
            hasLogin.add(found.id);
          }
          results.push({ name, action: 'matched existing', detail });
        } else {
          const id = 'm-' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);
          const m = {
            // Same company name already in the roster (different rep) → unique slug, separate record.
            id, slug: candidates.length ? `${slug}-${id.slice(-4)}` : (slug || id), name,
            category: String(raw.category || 'Member').slice(0, 60),
            group: '', tier: 'member',
            neighborhood: String(raw.city || '').slice(0, 80),
            contactName, email: emailOk ? emailAddr : '',
            phone: String(raw.phone || '').slice(0, 40),
            address: String(raw.address || '').slice(0, 200),
            city: String(raw.city || '').slice(0, 80),
            state: String(raw.state || '').slice(0, 20),
            zip: String(raw.zip || '').slice(0, 20),
            website: clampUrl(raw.website),
            tagline: '', description: '',
            joinDate: normalizeJoinDate(raw.joinDate) || new Date().toISOString().slice(0, 10),
            tags: [], status: 'approved', seal: (name[0] || '?').toUpperCase(),
            paymentType: 'offline', addedManually: true, leaderStatus: 'New Member',
          };
          await repo.addMember(m);
          if (!bySlug.has(slug)) bySlug.set(slug, []);
          bySlug.get(slug).push(m);
          let detail = candidates.length ? 'created as a separate record (same company name, different contact)' : 'created';
          if (emailOk) { detail += ' · ' + await attachLoginAndInvite(m.id, emailAddr, contactName, name, req, sendInvites); hasLogin.add(m.id); }
          results.push({ name, action: 'added', detail });
        }
      } catch (e) {
        console.error('import row', name, e);
        results.push({ name, action: 'error', detail: 'could not save this row' });
      }
    }
    const count = (a) => results.filter((r) => r.action === a).length;
    res.json({ ok: true, results, summary: { added: count('added'), matched: count('matched existing'), skipped: count('skipped'), errors: count('error') } });
  } catch (e) { console.error('bulk import', e); res.status(500).json({ error: 'import failed' }); }
});

// One-click membership approval: turn a membership-application inquiry into a
// live directory member (+ login & set-password invite), no manual re-entry.
router.post('/admin/leads/:id/approve-member', requireAdmin, async (req, res) => {
  try {
    const lead = (await repo.listLeads()).find((l) => l.id === req.params.id);
    if (!lead) return res.status(404).json({ error: 'inquiry not found' });
    const name = String(lead.company || lead.name || '').trim().slice(0, 160);
    if (!name) return res.status(400).json({ error: 'This inquiry has no company or name to create a member from.' });
    // Same-name guard: if this exact company already exists, don't double-add.
    const { members } = await loadMembersFull();
    const slug = slugify(name);
    const dupe = members.find((m) => (m.slug || slugify(m.name)) === slug && String(m.contactName || '').toLowerCase() === String(lead.name || '').toLowerCase());
    if (dupe) return res.status(409).json({ error: `"${name}" with contact ${lead.name} is already in the directory.` });
    const id = 'm-' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);
    const emailOk = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(lead.email || ''));
    const m = {
      id, slug: members.some((x) => (x.slug || slugify(x.name)) === slug) ? `${slug}-${id.slice(-4)}` : (slug || id),
      name, category: 'Member', group: '', tier: 'member',
      neighborhood: '', contactName: String(lead.name || '').slice(0, 120),
      email: emailOk ? String(lead.email).toLowerCase() : '', phone: String(lead.phone || '').slice(0, 40),
      // Business address from the application (Felicia, Aug 19 2026 call) —
      // before this, staff re-typed it from the receipt or a phone call.
      address: String(lead.address || '').slice(0, 200), city: String(lead.city || '').slice(0, 80),
      state: '', zip: String(lead.zip || '').slice(0, 20), website: memberWebsite(lead.website), tagline: '',
      description: '', joinDate: new Date().toISOString().slice(0, 10),
      tags: [], status: 'approved', seal: (name[0] || '?').toUpperCase(),
      paymentType: 'offline', addedManually: true, leaderStatus: 'New Member',
      // Representatives from the application land as the public "team" list
      // (names only — their emails stay on the lead for the office/eblast,
      // never on the public page).
      ...(Array.isArray(lead.reps) && lead.reps.some((r) => r && r.name) ? {
        team: lead.reps.filter((r) => r && r.name).slice(0, 4)
          .map((r) => ({ name: String(r.name).slice(0, 80), title: 'Representative', bio: '', photo: '' })),
      } : {}),
    };
    await repo.addMember(m);
    let login = 'no email on the application — add one in Members to create their login';
    if (emailOk) {
      try {
        if (lead.passwordHash) {
          // They chose their password on the application (old-site flow) — the
          // login is active right away, no set-password link needed.
          await users.bulkImportMembers([{ email: m.email, memberId: m.id, username: m.contactName || m.name, passwordHash: lead.passwordHash, passwordAlgo: 'bcrypt', needsReset: false }]);
          const base = siteBase(req);
          const r = await email.send({
            to: m.email,
            subject: 'Your Chamber membership is approved — you can sign in now',
            text: `Welcome${m.contactName ? ', ' + m.contactName : ''}!\n\nYour membership for ${m.name} is approved and your listing is live. Sign in with the email address and the password you chose on your application:\n${base}/auth/login.html\n\n— West Valley · Warner Center Chamber of Commerce\n(818) 347-4737`,
            html: `<p>Welcome${m.contactName ? ', ' + esc(m.contactName) : ''}!</p><p>Your membership for <strong>${esc(m.name)}</strong> is approved and your listing is live. <a href="${base}/auth/login.html">Sign in</a> with the email address and the password you chose on your application.</p><p>— West Valley · Warner Center Chamber of Commerce<br>(818) 347-4737</p>`,
          });
          login = r && r.ok ? 'login active with the password they chose · sign-in email sent' : 'login active with the password they chose · email pending';
        } else {
          login = await attachLoginAndInvite(m.id, m.email, m.contactName, m.name, req, true);
        }
      } catch (e) { console.error('approve-member login', e); login = 'member added; login step failed'; }
    }
    try { await repo.setLeadStatus(lead.id, 'done'); } catch (e) { /* non-fatal */ }
    res.json({ ok: true, member: m, login });
  } catch (e) { console.error('approve-member', e); res.status(500).json({ error: 'could not approve' }); }
});

// ── Ribbon-cutting workflow (per Diana & Felicia, Jul 13 2026) ──
// The date is confirmed BY PHONE — never auto-scheduled. The office records
// the agreed date/time here, the flyer arrives afterwards (610px-wide JPG per
// the office template), and nothing goes public until Publish.
const RC_STAGES = ['new', 'date-set', 'flyer-received', 'published', 'declined'];
router.patch('/admin/leads/:id/ribbon', requireAdmin, async (req, res) => {
  const b = req.body || {};
  const f = {};
  if (b.rcDate !== undefined) f.rcDate = (b.rcDate && /^\d{4}-\d{2}-\d{2}$/.test(b.rcDate)) ? b.rcDate : '';
  if (b.rcTime !== undefined) f.rcTime = String(b.rcTime || '').slice(0, 40);
  if (b.rcVenue !== undefined) f.rcVenue = String(b.rcVenue || '').slice(0, 200);
  if (b.rcFlyer !== undefined) f.rcFlyer = String(b.rcFlyer || '').slice(0, 300);
  if (b.rcStage !== undefined && RC_STAGES.includes(b.rcStage)) f.rcStage = b.rcStage;
  if (!Object.keys(f).length) return res.status(400).json({ error: 'nothing to update' });
  try {
    const ok = await repo.patchLeadRibbon(req.params.id, f);
    if (!ok) return res.status(404).json({ error: 'not found' });
    res.json({ ok: true });
  } catch (e) { console.error('ribbon patch', e); res.status(500).json({ error: 'update failed' }); }
});

// Ribbon-cutting / event request → calendar event in one click (per Felicia,
// Jul 2026 — requests sat under Inquiries with no approve button). A request
// that carries a usable date goes straight onto the public calendar; an
// undated one is created as Pending so the office confirms the date first.
// Office-confirmed details (rcDate/rcTime/rcVenue/rcFlyer, set after the
// phone call) always beat whatever the member typed on the request.
router.post('/admin/leads/:id/approve-event', requireAdmin, async (req, res) => {
  try {
    const lead = (await repo.listLeads()).find((l) => l.id === req.params.id);
    if (!lead) return res.status(404).json({ error: 'inquiry not found' });
    const msg = String(lead.message || '');
    const line = (label) => {
      const m = msg.match(new RegExp('^' + label + ':\\s*(.*)$', 'mi'));
      return m ? m[1].trim() : '';
    };
    const isRibbon = String(lead.kind || '') === 'ribbon-cutting';
    const dateMatch = (String(lead.event || '') + ' ' + line('PREFERRED DATE')).match(/\d{4}-\d{2}-\d{2}/);
    const date = (lead.rcDate && /^\d{4}-\d{2}-\d{2}$/.test(lead.rcDate)) ? lead.rcDate : (dateMatch ? dateMatch[0] : '');
    const timeMatch = line('PREFERRED DATE').match(/\bat\s+(.+)$/i);
    const occasion = line('OCCASION');
    const company = String(lead.company || lead.name || '').trim();
    const ev = buildEvent({
      title: ((isRibbon ? 'Ribbon Cutting — ' : '') + (company || occasion || 'New event')).slice(0, 200),
      category: isRibbon ? 'Ribbon Cutting' : 'Event',
      date,
      time: (lead.rcTime || (timeMatch ? timeMatch[1] : '')).slice(0, 40),
      venue: (lead.rcVenue || line('LOCATION')).slice(0, 160),
      flyer: lead.rcFlyer || '',
      summary: occasion ? `${occasion}${company ? ' · ' + company : ''}` : String(lead.reason || ''),
      description: msg,
      status: date ? 'approved' : 'pending',
      confirmed: !!date,
      showOnCalendar: true,
      // No action button (Felicia, Aug 12 2026) — a ribbon cutting takes neither
      // an RSVP nor a payment, so approving one no longer publishes a dead
      // RSVP button. The office can switch one on from the event editor.
      hideCta: true,
    });
    await repo.upsertEvent(ev);
    try { await repo.setLeadStatus(lead.id, 'done'); } catch (e) { /* non-fatal */ }
    if (isRibbon) { try { await repo.patchLeadRibbon(lead.id, { rcStage: 'published', rcEventId: ev.id }); } catch (e) { /* non-fatal */ } }
    res.json({ ok: true, event: ev });
  } catch (e) { console.error('approve-event', e); res.status(500).json({ error: 'could not create the event' }); }
});

// Add-only merge of the committed event seed into the live store — brings
// newly imported LEGACY events (pre-June-2026 history w/ sponsor text) into
// production WITHOUT touching events the office has created or edited.
// (Unlike /admin/events/reseed, which wipes everything.)
router.post('/admin/events/seed-merge', requireAdmin, async (_req, res) => {
  try {
    await ensureEventsSeeded();
    const existing = new Set((await repo.listEventsStore()).map((e) => e.id));
    let added = 0;
    for (const e of readSeedEvents()) {
      if (existing.has(e.id)) continue;
      await repo.upsertEvent(buildEvent(e, e));
      added++;
    }
    res.json({ ok: true, added, skippedExisting: existing.size });
  } catch (e) { console.error('seed-merge', e); res.status(500).json({ error: 'merge failed' }); }
});

router.get('/admin/leads', requireAdmin, async (_req, res) => {
  // The applicant-chosen password hash stays server-side; the panel only needs
  // to know one was chosen.
  try { res.json({ leads: (await repo.listLeads()).map(({ passwordHash, ...l }) => (passwordHash ? { ...l, chosePassword: true } : l)) }); }
  catch (e) { res.status(500).json({ error: 'leads failed' }); }
});

router.patch('/admin/leads/:id', requireAdmin, async (req, res) => {
  // 'spam' both ways: the office can flag junk the screen missed, and rescue a
  // real inquiry the screen caught (marking it New returns it to its section).
  // 'trash' (Diana, via Felicia, Nov 10 2026): out of the way, never deleted;
  // unticking it in the 🗑 Trash box brings it back.
  if (!['new', 'read', 'done', 'spam', 'trash'].includes(req.body.status)) return res.status(400).json({ error: 'bad status' });
  try {
    const ok = await repo.setLeadStatus(req.params.id, req.body.status, (req.user && req.user.sub) || '');
    if (!ok) return res.status(404).json({ error: 'not found' });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'update failed' }); }
});

router.get('/admin/orders', requireAdmin, async (_req, res) => {
  try { res.json({ orders: await repo.listOrders() }); }
  catch (e) { res.status(500).json({ error: 'orders failed' }); }
});

// Refund from Admin → Payments. NMI only refunds SETTLED charges; anything still
// pending settlement must be VOIDED instead — try refund first, fall back to void.
router.post('/admin/orders/:id/refund', requireAdmin, async (req, res) => {
  try {
    const order = (await repo.listOrders()).find((o) => o.id === req.params.id);
    if (!order) return res.status(404).json({ ok: false, error: 'order not found' });
    if (order.status === 'refunded') return res.json({ ok: true, status: 'refunded' });
    const txn = order.transactionId;
    // Orders with no gateway transaction (imported / recorded offline) can't be
    // refunded through NMI — mark them refunded in the log so the books match
    // whatever the office did outside the system (check, cash back, etc.).
    if (!txn) {
      await repo.setOrderStatus(order.id, 'refunded');
      try {
        email.send({
          to: email.notifyTo(),
          subject: `Marked refunded (no gateway txn): ${order.kind || 'order'} $${Number(order.amount).toFixed(2)}`,
          text: `An order was marked refunded from the admin panel. It has no gateway transaction, so no money moved through NMI — settle it offline if needed.\n\nOrder: ${order.id}\nPayer: ${order.name || ''} ${order.email || ''}\nAmount: $${Number(order.amount).toFixed(2)}`,
        }).catch(() => {});
      } catch (e) { /* notification only */ }
      return res.json({ ok: true, status: 'refunded', how: 'manual' });
    }

    let result = await refundTransaction({ transactionId: txn });
    let how = 'refund';
    if (!result.approved) {
      const v = await voidTransaction({ transactionId: txn });
      if (v.approved) { result = v; how = 'void'; }
    }
    if (!result.approved) {
      return res.status(402).json({ ok: false, error: result.responseText || 'refund declined' });
    }
    await repo.setOrderStatus(order.id, 'refunded');
    // Notify the office so the books stay straight.
    try {
      email.send({
        to: email.notifyTo(),
        subject: `Refunded: ${order.kind || 'order'} $${Number(order.amount).toFixed(2)}`,
        text: `Refund issued from the admin panel (${how}).\n\nOrder: ${order.id}\nPayer: ${order.name || ''} ${order.email || ''}\nAmount: $${Number(order.amount).toFixed(2)}\nGateway transaction: ${txn}`,
      }).catch(() => {});
    } catch (e) { /* notification only */ }
    res.json({ ok: true, status: 'refunded', how });
  } catch (err) {
    console.error('refund error', err);
    res.status(500).json({ ok: false, error: 'refund failed' });
  }
});

router.get('/admin/options', requireAdmin, (_req, res) => {
  res.json({ leaderOptions: LEADER_OPTS, statusOptions: STATUS_OPTS });
});

// List login accounts (+ whether the caller is a super-admin, for the UI).
router.get('/admin/users', requireAdmin, async (req, res) => {
  try { res.json({ users: await users.listUsers(), isSuper: req.user.role === 'super_admin' }); }
  catch (e) { console.error('list users', e); res.status(500).json({ error: 'could not list users' }); }
});

// Bulk-import member logins (legacy migration) — SUPER-ADMIN ONLY.
router.post('/admin/users/import', requireSuper, async (req, res) => {
  const list = Array.isArray(req.body && req.body.users) ? req.body.users : [];
  if (!list.length) return res.status(400).json({ error: 'No users provided.' });
  try { res.json({ ok: true, imported: await users.bulkImportMembers(list) }); }
  catch (e) { console.error('users import', e); res.status(500).json({ error: e.message }); }
});

// Change a user's role — SUPER-ADMIN ONLY.
router.patch('/admin/users/:email/role', requireSuper, async (req, res) => {
  const role = (req.body || {}).role;
  try {
    const ok = await users.setRole(req.params.email, role);
    if (!ok) return res.status(400).json({ error: 'Role unchanged (account not found or is env-managed).' });
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: e.message || 'could not set role' }); }
});

// Create / update a staff or member login.
router.post('/admin/users', requireAdmin, async (req, res) => {
  const b = req.body || {};
  if (!b.email || !b.password || String(b.password).length < 8) {
    return res.status(400).json({ error: 'email and an 8+ character password are required' });
  }
  try {
    if (b.role === 'member') await users.upsertMember(b.email, auth.hashPassword(b.password), b.memberId || null, b.name);
    else await users.upsertStaff(b.email, auth.hashPassword(b.password), b.name);
    res.json({ ok: true, email: b.email, role: b.role === 'member' ? 'member' : 'staff' });
  } catch (e) { console.error(e); res.status(500).json({ error: 'could not create user' }); }
});

// ── Admin content & approvals (posts: news/announcements/discounts/member posts) ──
router.get('/admin/posts', requireAdmin, async (req, res) => {
  try {
    const type = req.query.type || undefined;
    const status = req.query.status || undefined;
    res.json({ posts: await repo.listPosts({ type, status }) });
  } catch (e) { res.status(500).json({ error: 'failed' }); }
});

const ADMIN_POST_TYPES = ['news', 'announcement', 'discount', 'member_post', 'event', 'slide', 'gallery', 'job', 'listing', 'newsletter', 'video'];
router.post('/admin/posts', requireAdmin, async (req, res) => {
  const b = req.body || {};
  if (!ADMIN_POST_TYPES.includes(b.type)) return res.status(400).json({ error: 'Invalid type.' });
  if (!b.title) return res.status(400).json({ error: 'Title required.' });
  const post = {
    id: 'post-' + Date.now().toString(36),
    type: b.type, authorId: req.user.sub, authorName: 'WVWC Chamber', memberId: b.memberId || null,
    title: String(b.title).slice(0, 200), body: String(b.body || '').slice(0, 8000),
    imageUrl: clampUrl(b.imageUrl), linkUrl: clampUrl(b.linkUrl),
    ctaLabel: String(b.ctaLabel || '').slice(0, 40), ctaUrl: clampUrl(b.ctaUrl),
    code: String(b.code || '').slice(0, 80),
    status: b.status === 'pending' ? 'pending' : 'approved',
    featuredHome: !!b.featuredHome, expiresAt: b.expiresAt || null,
  };
  try { await repo.addPost(post); res.json({ ok: true, id: post.id }); }
  catch (e) { console.error(e); res.status(500).json({ error: 'could not create' }); }
});

// Newsletter import-from-link (Diana/Felicia self-serve — see backend/newsletter-import.js).
registerNewsletterImport(router, requireAdmin);

router.patch('/admin/posts/:id', requireAdmin, async (req, res) => {
  const b = req.body || {};
  const patch = {};
  if (b.status && ['pending', 'approved', 'rejected'].includes(b.status)) patch.status = b.status;
  if (b.featuredHome !== undefined) patch.featuredHome = !!b.featuredHome;
  for (const f of ['title', 'body', 'imageUrl', 'linkUrl', 'ctaLabel', 'ctaUrl', 'code', 'expiresAt']) if (b[f] !== undefined) patch[f] = b[f];
  try {
    const ok = await repo.updatePost(req.params.id, patch);
    if (!ok) return res.status(404).json({ error: 'not found' });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'update failed' }); }
});

router.delete('/admin/posts/:id', requireAdmin, async (req, res) => {
  try { await repo.deletePost(req.params.id); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ error: 'delete failed' }); }
});

// ── Hero slider manager (admin) ─────────────────────────────
// Slides are `slide`-type posts; display order lives in meta.sortOrder.
// Create/delete reuse the posts routes above; these add ordered listing + reorder.
router.get('/admin/slides', requireAdmin, async (_req, res) => {
  try {
    const slides = (await repo.listPosts({ type: 'slide' }));
    slides.sort((a, b) => slideOrder(a) - slideOrder(b));
    res.json({ slides });
  } catch (e) { res.status(500).json({ error: 'failed' }); }
});

// Persist a new order. Body: { order: [id, id, ...] } — index becomes sortOrder.
router.post('/admin/slides/reorder', requireAdmin, async (req, res) => {
  const order = Array.isArray(req.body && req.body.order) ? req.body.order : null;
  if (!order) return res.status(400).json({ error: 'order array required' });
  try {
    for (let i = 0; i < order.length; i++) {
      await repo.updatePost(String(order[i]), { meta: { sortOrder: i } });
    }
    res.json({ ok: true });
  } catch (e) { console.error('slides/reorder', e); res.status(500).json({ error: 'reorder failed' }); }
});

// ── Admin events (full CRUD; seeds the store from data/events.json on first write) ──
router.get('/admin/events', requireAdmin, async (_req, res) => {
  try { await ensureEventsSeeded(); res.json({ events: await loadEvents() }); }
  catch (e) { console.error(e); res.status(500).json({ error: 'events failed' }); }
});
/* Look at a pending or draft event exactly as it will appear, before it goes
   live (Felicia, Sep 14 2026: "we would like to be able to open a pending event
   to see all the details before we publish it"). The public /events/:id
   deliberately 404s on anything not approved, so until now the only way to see
   an unpublished event was the admin edit form — a form is not the page. This
   serves the same shape the public route does, for the office only; the event
   view falls back to it and labels the page as a preview. */
router.get('/admin/events/:id', requireAdmin, async (req, res) => {
  try {
    await ensureEventsSeeded();
    const ev = (await loadEvents()).find((e) => e.id === req.params.id);
    if (!ev) return res.status(404).json({ error: 'not found' });
    res.json({ ...publicEvent(ev), _preview: true });
  } catch (e) { console.error(e); res.status(500).json({ error: 'failed' }); }
});
/* ── Search words from member websites (Diana, Dec 28 2026) ──────────────────
   Admin -> Members -> "Search words from member websites". Status and the
   run button; one member's words with remove / restore. The batch is checked
   here too, so opening the panel collects finished results even if the
   server restarted. backend/site-keywords.js has the whole story. */
const siteKwPublicJob = (job) => job && ({ ...job, members: undefined, unreadable: undefined,
  unreadableCount: Array.isArray(job.unreadable) ? job.unreadable.length : undefined });
router.get('/admin/site-keywords', requireAdmin, async (_req, res) => {
  try {
    let job = await siteKw.readJob(repo);
    if (job && job.status === 'submitted' && process.env.ANTHROPIC_API_KEY) {
      try { job = (await siteKw.pollRun(repo)).job; siteKw.forgetCache(); } catch (e) { console.error('[site-keywords] poll', e.message); }
    }
    const map = await siteKw.readMap(repo);
    const entries = Object.values(map);
    const members = (await loadMembersFull()).members.filter((m) => (m.status || 'approved') === 'approved' && m.leaderStatus !== 'Staff');
    res.json({
      job: siteKwPublicJob(job), model: siteKw.MODEL, keyConfigured: !!process.env.ANTHROPIC_API_KEY,
      counts: {
        members: members.length,
        withWebsite: members.filter((m) => siteKw.websiteUrl(m.website)).length,
        withWords: entries.filter((e) => e && (e.words || []).length).length,
        fromWebsite: entries.filter((e) => e && e.source === 'website' && (e.words || []).length).length,
        fromListing: entries.filter((e) => e && e.source === 'listing' && (e.words || []).length).length,
        waiting: siteKw.pickMembers(members, map, 'changed').length,
      },
    });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not read the status.' }); }
});
router.get('/admin/site-keywords/member/:id', requireAdmin, async (req, res) => {
  const m = (await loadMembersFull()).members.find((x) => x.id === req.params.id);
  if (!m) return res.status(404).json({ error: 'No such member.' });
  const e = (await siteKw.readMap(repo))[m.id] || null;
  const job = await siteKw.readJob(repo);
  const why = job && Array.isArray(job.unreadable) ? (job.unreadable.find((u) => u.id === m.id) || {}).why : '';
  res.json({ id: m.id, name: m.name, website: m.website || '', entry: e, unreadable: why || '' });
});
router.post('/admin/site-keywords/member/:id/word', requireAdmin, async (req, res) => {
  const action = (req.body || {}).action;
  if (!['remove', 'restore'].includes(action)) return res.status(400).json({ error: 'Say remove or restore.' });
  const e = await siteKw.setWord(repo, req.params.id, (req.body || {}).word, action);
  if (!e) return res.status(404).json({ error: 'That member has no website words yet.' });
  siteKw.forgetCache();
  res.json({ ok: true, entry: e });
});
router.post('/admin/site-keywords/run', requireAdmin, async (req, res) => {
  const mode = (req.body || {}).mode === 'all' ? 'all' : 'changed';
  const job = await siteKw.readJob(repo);
  const stale = job && job.status === 'reading' && Date.now() - Date.parse(job.startedAt) > 3600_000;
  if (job && !stale && ['reading', 'submitted'].includes(job.status)) return res.status(409).json({ error: 'A run is already in progress.', job: siteKwPublicJob(job) });
  if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: 'The AI key is not set on the server.' });
  const members = (await loadMembersFull()).members;
  const by = (req.user && (req.user.name || req.user.email)) || 'office';
  // Reading the sites takes a few minutes, so the run carries on after this
  // answer; the panel follows it through GET /admin/site-keywords.
  siteKw.startRun(repo, members, { mode, by }).then((r) => { siteKw.forgetCache(); if (r.job) console.log('[site-keywords]', r.job.status, r.job.batchId || r.job.error || ''); })
    .catch((e) => console.error('[site-keywords] run', e.message));
  res.json({ ok: true, started: true, mode });
});
export function startSiteKeywordSchedule() {
  if (process.env.DATABASE_URL) siteKw.repairAccentWords(repo).then((n) => { if (n) console.log('[site-keywords] accent repair', n); }).catch((e) => console.error('[site-keywords] accent repair', e.message));
  return siteKw.scheduleSiteKeywords(repo, async () => (await loadMembersFull()).members);
}

router.post('/admin/events', requireAdmin, async (req, res) => {
  const b = req.body || {};
  if (!b.title) return res.status(400).json({ error: 'Title required.' });
  const badPrice = badTicketPrice(b);
  if (badPrice) return res.status(400).json({ error: badPrice });
  try {
    await ensureEventsSeeded();
    const ev = withChamberJobs(buildEvent(b));
    await repo.upsertEvent(ev);
    res.json({ ok: true, event: ev });
  } catch (e) { console.error(e); res.status(500).json({ error: 'could not create' }); }
});
router.patch('/admin/events/:id', requireAdmin, async (req, res) => {
  const badPrice = badTicketPrice(req.body);
  if (badPrice) return res.status(400).json({ error: badPrice });
  try {
    await ensureEventsSeeded();
    const existing = (await loadEvents()).find((e) => e.id === req.params.id);
    if (!existing) return res.status(404).json({ error: 'not found' });
    const ev = withChamberJobs(buildEvent({ ...req.body, id: existing.id }, existing));
    await repo.upsertEvent(ev);
    res.json({ ok: true, event: ev });
  } catch (e) { console.error(e); res.status(500).json({ error: 'update failed' }); }
});
router.delete('/admin/events/:id', requireAdmin, async (req, res) => {
  try { await ensureEventsSeeded(); await repo.deleteEvent(req.params.id); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ error: 'delete failed' }); }
});
// Wipe the events store/DB and reload from the committed data/events.json seed.
router.post('/admin/events/reseed', requireAdmin, async (_req, res) => {
  try {
    for (const e of await repo.listEventsStore()) await repo.deleteEvent(e.id);
    const seed = readSeedEvents().map((e) => buildEvent(e, e));
    for (const e of seed) await repo.upsertEvent(e);
    res.json({ ok: true, count: seed.length });
  } catch (e) { console.error('reseed', e); res.status(500).json({ error: 'reseed failed' }); }
});

// Admin DB diagnostic — confirms Postgres is connected and the schema applied.
router.get('/admin/db-test', requireAdmin, async (_req, res) => {
  try {
    const db = await import('./db.js');
    const out = { dbEnabled: db.enabled };
    if (db.enabled) {
      const t = await db.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY table_name");
      out.tables = t.rows.map((r) => r.table_name);
      try { out.events = (await db.query('SELECT count(*)::int AS n FROM events')).rows[0].n; } catch (e) {}
      try { out.posts = (await db.query('SELECT count(*)::int AS n FROM posts')).rows[0].n; } catch (e) {}
    }
    res.json(out);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Admin LLM diagnostic — which providers work, and the raw error if not.
router.get('/admin/llm-test', requireAdmin, async (_req, res) => {
  try { res.json(await llm.diagnose()); }
  catch (e) { res.status(500).json({ error: 'diagnose failed: ' + e.message }); }
});

// Flyer → event: Claude/Gemini vision reads a flyer and returns a draft to review.
router.post('/admin/events/from-flyer', requireAdmin, async (req, res) => {
  const b = req.body || {};
  if (!b.dataUrl) return res.status(400).json({ error: 'Upload a flyer image or PDF.' });
  try {
    const year = new Date().getFullYear();
    const instruction = 'You are reading an event flyer/poster for a Chamber of Commerce. Extract the event into JSON with EXACTLY these keys: '
      + 'title, date (YYYY-MM-DD or ""), time (e.g. "6:00 PM" or ""), endDate, endTime, venue, address, neighborhood, category, '
      + 'summary (a 1-2 sentence overview), description (any extra details/agenda/speakers), ticketed (true/false), '
      + 'links (array of {label,url,type} where type is one of tickets|register|sponsors|info — include only URLs actually printed on the flyer). '
      + `If the year is missing assume ${year} or the next future occurrence. Use "" for unknown text fields and [] when there are no links. Output JSON only.`;
    const out = await llm.visionJSON({ instruction, imageDataUrl: b.dataUrl });
    const raw = (out.text || '').replace(/^```json\s*|\s*```$/g, '').trim();
    let parsed = {};
    try { parsed = JSON.parse(raw); }
    catch (e) { const mm = /\{[\s\S]*\}/.exec(raw); if (mm) { try { parsed = JSON.parse(mm[0]); } catch (_) {} } }
    if (!parsed || typeof parsed !== 'object') parsed = {};
    res.json({ ok: true, draft: parsed, provider: out.provider, model: out.model });
  } catch (e) { console.error('from-flyer', e); res.status(500).json({ error: 'Could not read the flyer. Try a clearer image (PNG/JPG) or a PDF, under ~4MB.' }); }
});

// ── Internal admin assistant (Claude / Anthropic) ───────────
// Grounds analysis in live Chamber data and drafts ready-to-use content.
async function chamberSnapshot() {
  const { members } = await loadMembersFull();
  const approved = members.filter((m) => (m.status || 'approved') === 'approved');
  const byCat = {};
  approved.forEach((m) => { const c = (m.category || 'Uncategorized').trim() || 'Uncategorized'; byCat[c] = (byCat[c] || 0) + 1; });
  const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  const byHood = {};
  approved.forEach((m) => { const h = (m.neighborhood || m.city || '').trim(); if (h) byHood[h] = (byHood[h] || 0) + 1; });
  const hoods = Object.entries(byHood).sort((a, b) => b[1] - a[1]).slice(0, 15);
  let events = [], posts = [], leads = [];
  try { events = await loadEvents(); } catch (e) {}
  try { posts = await repo.listPosts({}); } catch (e) {}
  try { leads = await repo.listLeads(); } catch (e) {}
  const catLine = cats.slice(0, 120).map(([c, n]) => `${c} (${n})`).join(', ')
    + (cats.length > 120 ? `, …and ${cats.length - 120} more categories` : '');
  return [
    `Total members: ${members.length} (approved & public: ${approved.length}).`,
    `Distinct business categories: ${cats.length}.`,
    `Categories by member count: ${catLine}.`,
    `Top neighborhoods: ${hoods.map(([h, n]) => `${h} (${n})`).join(', ')}.`,
    `Events on file: ${events.length}. Content posts (all statuses): ${posts.length}. Inquiries/leads: ${leads.length}.`,
  ].join('\n');
}

// Parse data: URLs (image/PDF) into { mediaType, data } base64 blocks. Caps the
// number and total size so a stray upload can't blow the request budget.
function parseAttachments(list) {
  const re = /^data:(image\/(?:png|jpe?g|gif|webp)|application\/pdf);base64,([A-Za-z0-9+/=]+)$/;
  const out = [];
  let bytes = 0;
  for (const a of (Array.isArray(list) ? list : []).slice(0, 4)) {
    const m = re.exec(typeof a === 'string' ? a : (a && a.dataUrl) || '');
    if (!m) continue;
    bytes += Math.floor(m[2].length * 0.75);
    if (bytes > 12 * 1024 * 1024) break; // ~12MB total ceiling
    out.push({ mediaType: m[1], data: m[2] });
  }
  return out;
}

router.post('/staff-assistant', requireAdmin, async (req, res) => {
  const b = req.body || {};
  const messages = (Array.isArray(b.messages) ? b.messages : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-12)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 8000) }));
  if (!messages.length || messages[messages.length - 1].role !== 'user') {
    return res.status(400).json({ error: 'Send at least one user message.' });
  }
  const attachments = parseAttachments(b.attachments);
  try {
    const ctx = await chamberSnapshot();
    const system = 'You are the internal staff assistant for the West Valley · Warner Center Chamber of Commerce, powered by Claude. '
      + 'You help Chamber staff and admins: analyze the membership, identify gaps and opportunities, and draft ready-to-use, professional content '
      + '(recruitment emails, member newsletters, social posts, event copy, sponsor outreach, announcements). '
      + 'Voice: warm, local, professional, and concise. When asked to write something, return polished copy the admin can paste and send — '
      + 'use clear subject lines for emails. When analyzing, ground every claim in the live data below and be specific (cite category counts). '
      + 'If asked which categories need more members, reason from the per-category counts (low or missing categories are the gaps).\n\n'
      + (attachments.length ? 'The admin has attached one or more files (images/PDFs) — read them and use their contents to answer or draft. '
        + 'Common uses: read a flyer to build an event, summarize a contract, or rewrite a past email the admin pasted/attached.\n\n' : '')
      + '=== LIVE CHAMBER DATA (today) ===\n' + ctx;
    const out = await llm.chat({ system, messages, attachments, maxTokens: 1800 });
    res.json({ ok: true, answer: out.text, provider: out.provider, model: out.model });
  } catch (e) { console.error('staff-assistant', e); res.status(500).json({ error: 'The assistant is unavailable right now.' }); }
});

// ── Saved conversations (shared across staff) ───────────────
router.get('/admin/assistant/threads', requireAdmin, async (_req, res) => {
  try { res.json({ threads: await repo.listThreads() }); }
  catch (e) { console.error('listThreads', e); res.status(500).json({ error: 'could not load saved conversations' }); }
});
router.post('/admin/assistant/threads', requireAdmin, async (req, res) => {
  const b = req.body || {};
  const messages = (Array.isArray(b.messages) ? b.messages : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map((m) => ({ role: m.role, content: m.content.slice(0, 12000) }));
  if (!messages.length) return res.status(400).json({ error: 'Nothing to save yet.' });
  const id = (b.id && /^th-/.test(b.id)) ? b.id : ('th-' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36));
  const title = String(b.title || messages.find((m) => m.role === 'user')?.content || 'Conversation').slice(0, 120);
  const thread = { id, title, messages, savedBy: (req.user && req.user.sub) || 'staff', updated: new Date().toISOString() };
  try { await repo.upsertThread(thread); res.json({ ok: true, thread }); }
  catch (e) { console.error('saveThread', e); res.status(500).json({ error: 'could not save' }); }
});
router.delete('/admin/assistant/threads/:id', requireAdmin, async (req, res) => {
  try { await repo.deleteThread(req.params.id); res.json({ ok: true }); }
  catch (e) { console.error('deleteThread', e); res.status(500).json({ error: 'could not delete' }); }
});

// ── Message template library (Felicia's reusable emails) ────
router.get('/admin/templates', requireAdmin, async (_req, res) => {
  try { res.json({ templates: await repo.listTemplates() }); }
  catch (e) { console.error('listTemplates', e); res.status(500).json({ error: 'could not load templates' }); }
});
router.post('/admin/templates', requireAdmin, async (req, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim();
  const body = String(b.body || '').trim();
  if (!name || !body) return res.status(400).json({ error: 'A name and the message body are required.' });
  const id = (b.id && /^tpl-/.test(b.id)) ? b.id : ('tpl-' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36));
  const tpl = { id, name: name.slice(0, 120), category: String(b.category || '').slice(0, 60),
    subject: String(b.subject || '').slice(0, 200), body: body.slice(0, 16000),
    savedBy: (req.user && req.user.sub) || 'staff', updated: new Date().toISOString() };
  try { await repo.upsertTemplate(tpl); res.json({ ok: true, template: tpl }); }
  catch (e) { console.error('saveTemplate', e); res.status(500).json({ error: 'could not save template' }); }
});
router.delete('/admin/templates/:id', requireAdmin, async (req, res) => {
  try { await repo.deleteTemplate(req.params.id); res.json({ ok: true }); }
  catch (e) { console.error('deleteTemplate', e); res.status(500).json({ error: 'could not delete template' }); }
});

// AI redraft: take a saved template (or pasted body) + specifics → fresh copy.
router.post('/admin/template-draft', requireAdmin, async (req, res) => {
  const b = req.body || {};
  let base = String(b.body || '').trim();
  if (!base && b.templateId) {
    try { const t = (await repo.listTemplates()).find((x) => x.id === b.templateId); if (t) base = `${t.subject ? 'Subject: ' + t.subject + '\n\n' : ''}${t.body}`; } catch (e) {}
  }
  if (!base) return res.status(400).json({ error: 'Pick a template or paste an example message first.' });
  const instructions = String(b.instructions || '').slice(0, 2000);
  try {
    const ctx = await chamberSnapshot();
    const system = 'You are the internal staff assistant for the West Valley · Warner Center Chamber of Commerce, powered by Claude. '
      + 'Felicia keeps a library of past emails she reuses. Given ONE example message and a few specifics, write a fresh version '
      + 'that keeps the original tone, structure, and signature style but adapts the details. Return ready-to-send copy: a clear '
      + '"Subject:" line on the first line when it is an email, then the body. No commentary, no markdown fences.\n\n'
      + '=== LIVE CHAMBER DATA (for accurate names/numbers) ===\n' + ctx;
    const prompt = `EXAMPLE MESSAGE (match this voice and format):\n"""\n${base.slice(0, 12000)}\n"""\n\nSPECIFICS FOR THE NEW VERSION:\n${instructions || '(none given — produce a clean, reusable version of the example)'}`;
    const out = await llm.chat({ system, messages: [{ role: 'user', content: prompt }], maxTokens: 1400 });
    res.json({ ok: true, draft: out.text, provider: out.provider, model: out.model });
  } catch (e) { console.error('template-draft', e); res.status(500).json({ error: 'Could not draft right now.' }); }
});

/* ── Sitemap feed ───────────────────────────────────────────────────────────
   The database-driven half of /sitemap.xml; server.js owns the static half and
   renders the XML. Every query below reuses the SAME filter as the matching
   public endpoint above (approved members, approved+confirmed events, approved
   groups, non-hidden pages), so the sitemap can never advertise a URL the site
   would 404 or deliberately hide. Each source is wrapped on its own: if the
   database is briefly unavailable we serve a smaller sitemap rather than a 500,
   because an empty sitemap is a far worse signal to Google than a short one. */
export async function sitemapEntries() {
  const out = [];

  try {
    const { members } = await loadMembersPublic();
    for (const m of members) if (m.slug) out.push(`/members/${m.slug}`);
  } catch (e) { console.error('sitemap: members unavailable —', e.message); }

  try {
    /* Upcoming events, plus the last 12 months of history. The public calendar
       deliberately hides past events, so listing every one ever held would hand
       Google a few hundred pages nothing on the site links to — they get
       crawled, not indexed, and clutter Search Console. A year back keeps the
       recent write-ups (still reachable from albums and news) without the tail.
       Dates are plain 'YYYY-MM-DD' and compared as strings on purpose: parsing
       them makes a bare date UTC midnight, which reads as the day before in
       California. */
    const cutoff = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
    const events = (await loadEvents()).filter((e) =>
      (e.status || 'approved') === 'approved' && e.showOnCalendar !== false && e.confirmed && e.date && e.date >= cutoff);
    for (const ev of events) out.push(`/events/view.html?id=${encodeURIComponent(ev.id)}`);
  } catch (e) { console.error('sitemap: events unavailable —', e.message); }

  try {
    const groups = (await loadGroups()).filter((g) => g.status === 'approved');
    for (const g of groups) if (g.slug) out.push(`/groups/${g.slug}`);
  } catch (e) { console.error('sitemap: groups unavailable —', e.message); }

  try {
    let ov = {};
    try { ov = await repo.getPageOverrides(); } catch { ov = {}; }
    for (const p of readPages()) {
      if (ov[p.slug] && ov[p.slug].hidden) continue;
      out.push(`/p/${p.slug}`);
      if (p.html_es) out.push(`/es/p/${p.slug}`);   // only when a translation exists
    }
  } catch (e) { console.error('sitemap: pages unavailable —', e.message); }

  try {
    for (const g of readGuides()) {
      if (!g.slug) continue;
      out.push(`/guides/${g.slug}`);
      if (g.title_es) out.push(`/es/guides/${g.slug}`);
    }
  } catch (e) { console.error('sitemap: guides unavailable —', e.message); }

  return out;
}

export { sanitizeProfile };
/* server.js stamps the real business details into /members/<slug> before the
   page leaves the building — same reason the album pages stamp their og:* tags.
   Exported here so there is one definition of "what the public may see" and
   the crawler can never be shown a field the API would have withheld. */
export { loadMembersPublic };
export default router;
