/* ============================================================
   Newsletter import-from-link (Felicia/Diana self-serve, Aug 2026).

   The office's newsletter PDFs come out of Canva at print quality —
   the August issue was 49MB, far over the upload cap — so instead of
   asking them to compress files, they paste the public link (Google
   Drive share link, Dropbox, or any direct PDF URL) into Admin →
   Content → Newsletters. The server downloads it, shrinks it to a
   web-friendly size, makes a cover image from page 1, and publishes
   it to the public Valley Biz Connect page. No file juggling.

   Big files take ~15-60s, longer than a proxied request should hang,
   so the POST starts a background job and the admin page polls.
   ============================================================ */
import dns from 'node:dns/promises';
import net from 'node:net';
import { Worker } from 'node:worker_threads';
import express from 'express';
import * as repo from './repo.js';

// Compress only when the source is heavier than the site would want to
// serve; smaller PDFs pass through untouched (keeps their selectable text).
const KEEP_AS_IS_BYTES = 6_500_000;
/* Absolute size cap, for a link and an upload alike.
   100MB until Sep 4 2026 (September's issue was over it), 200MB until Dec 16:
   the office's November and December PDFs were refused four times as "over
   200MB" (Felicia, Dec 15: "it still says our files are too big"). They upload
   the file rather than share a Drive link, because some people could not open
   the links.

   What sets the ceiling is memory: the service has 2GB and idles near 250MB.
   The file is held ONCE — upload pieces are written into one buffer, that
   buffer is handed (not copied) to the worker, and the worker lets go of it
   once mupdf has its own copy — and only one newsletter is taken in at a time
   (`busyFor`). Measured through the real upload route: peak memory is about
   3.2x the file above idle (309MB file: +1,033MB; 458MB file: +1,456MB).
   Production idles near 250MB, so 400MB tops out near 1.5GB with room left
   for the site itself. Do not raise it without measuring again. */
const DOWNLOAD_CAP = 400_000_000;
const PAGE_CAP = 80;                // a "newsletter" sanity bound
const RASTER_DPI = 125;             // crisp on phones, ~250KB/page
const JPEG_QUALITY = 74;
/* Direct uploads arrive in pieces this size (Oct 13 2026). Felicia's October
   issue was a 194MB Canva export: the old "upload the PDF" button sent the
   whole file as one base64 JSON body, capped at ~20MB, and a single request
   that size would not get through the CDN in front of the site anyway. The
   browser now slices the file, the server reassembles it, and it goes through
   the same shrink-and-publish job as a pasted link. */
const UPLOAD_CHUNK = 8 * 1024 * 1024;

// Canva "view" links (often behind a bit.ly) open a web page, not a PDF —
// October's issue arrived with one. Say so plainly instead of "not a PDF".
const CANVA_MSG = 'That link opens the newsletter in Canva, which is a web page, not the PDF file. '
  + 'Paste the Google Drive link to the PDF instead, or download the PDF and use "upload the PDF file".';
export const isCanvaUrl = (url) => {
  try { return /(^|\.)canva\.com$/i.test(new URL(url).hostname); } catch { return false; }
};

// ── URL handling ────────────────────────────────────────────
// Share links people actually paste, rewritten to direct downloads.
export function normalizeShareUrl(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.toLowerCase();
  // Google Drive: /file/d/<id>/view, open?id=<id>, uc?id=<id>
  if (host === 'drive.google.com' || host === 'docs.google.com') {
    const id = (u.pathname.match(/\/file\/d\/([\w-]+)/) || [])[1] || u.searchParams.get('id');
    if (!id) return null;
    return `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`;
  }
  // Dropbox: shared links serve an HTML preview unless dl=1
  if (host.endsWith('dropbox.com')) { u.searchParams.set('dl', '1'); return u.toString(); }
  return u.toString();
}

// SSRF guard: the URL's host must resolve to public addresses only.
export async function assertPublicHost(url) {
  const host = new URL(url).hostname;
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true });
  for (const { address } of addrs) {
    if (isPrivateAddress(address)) throw new Error('That address is not reachable from here.');
  }
}
function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 169 && b === 254);
  }
  const low = ip.toLowerCase();
  return low === '::1' || low === '::' || low.startsWith('fe80') || low.startsWith('fc') || low.startsWith('fd')
    || low.startsWith('::ffff:127.') || low.startsWith('::ffff:10.') || low.startsWith('::ffff:192.168.');
}

async function fetchBinary(url, redirectsLeft = 5) {
  await assertPublicHost(url);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 300_000);   // 200MB needs longer than 2 minutes
  try {
    // Manual redirect handling so every hop gets the SSRF check.
    const r = await fetch(url, { redirect: 'manual', signal: ctl.signal });
    if ([301, 302, 303, 307, 308].includes(r.status)) {
      if (!redirectsLeft) throw new Error('Too many redirects.');
      const loc = new URL(r.headers.get('location'), url).toString();
      return fetchBinary(loc, redirectsLeft - 1);
    }
    if (!r.ok) throw new Error(`The link answered ${r.status} — is it shared publicly ("Anyone with the link")?`);
    // Say the real limit and what to do about it, rather than implying they
    // picked the wrong file.
    const tooBig = () => new Error(`That file is over ${Math.round(DOWNLOAD_CAP / 1e6)}MB, which is bigger than the site will pull in. `
      + 'In Canva, export again as "PDF Standard" instead of "PDF Print" and paste the new link.');
    const declared = Number(r.headers.get('content-length')) || 0;
    if (declared > DOWNLOAD_CAP) { ctl.abort(); throw tooBig(); }
    const reader = r.body.getReader();
    // With a declared length, write straight into one buffer: joining a list of
    // chunks would briefly hold the whole file twice.
    const into = declared ? Buffer.allocUnsafe(declared) : null;
    const chunks = []; let total = 0, filled = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (total + value.length > DOWNLOAD_CAP) { ctl.abort(); throw tooBig(); }
      if (into && filled === total && total + value.length <= declared) { into.set(value, total); filled += value.length; }
      else chunks.push(value);
      total += value.length;
    }
    const buffer = !into ? Buffer.concat(chunks)
      : chunks.length ? Buffer.concat([into.subarray(0, filled), ...chunks]) : into.subarray(0, filled);
    return { buffer, contentType: r.headers.get('content-type') || '', finalUrl: url };
  } finally { clearTimeout(timer); }
}

// Google Drive's large-file interstitial ("can't scan for viruses") is an
// HTML form — extract its fields and retry once with them.
function driveConfirmUrl(html) {
  const action = (html.match(/action="([^"]+)"/) || [])[1];
  if (!action || !/drive\.usercontent\.google\.com/.test(action)) return null;
  const inputs = [...html.matchAll(/<input[^>]+name="([^"]+)"[^>]+value="([^"]*)"/g)];
  const qs = new URLSearchParams(inputs.map(([, n, v]) => [n, v]));
  return `${action}?${qs}`;
}

async function downloadPdf(url) {
  let { buffer, contentType, finalUrl } = await fetchBinary(url);
  if (buffer.subarray(0, 5).toString() !== '%PDF-' && isCanvaUrl(finalUrl)) throw new Error(CANVA_MSG);
  if (buffer.subarray(0, 5).toString() !== '%PDF-' && /html/.test(contentType)) {
    const confirm = driveConfirmUrl(buffer.toString('utf8', 0, 60_000));
    if (confirm) ({ buffer, contentType } = await fetchBinary(confirm));
  }
  if (buffer.subarray(0, 5).toString() !== '%PDF-') {
    throw new Error('That link did not return a PDF. In Google Drive use Share → "Anyone with the link", then paste the link here.');
  }
  return buffer;
}

// ── PDF processing (mupdf WASM + pdf-lib — no native binaries) ──
/* Runs on its own worker thread with its own mupdf (backend/newsletter-worker.js).
   Dec 15 2026: in-process, it shared one mupdf with the image resizer, and
   four days of failed resizes broke that mupdf for everything ("memory access
   out of bounds") while Diana tried to publish November and December. A
   worker starts clean every time and hands all its memory back when it ends.

   The PDF's memory is handed to the worker, not copied, when the buffer owns
   all of it (an upload's or a download's always does): after this call the
   caller's buffer is empty. Anything else is copied. */
const WORKER_URL = new URL('./newsletter-worker.js', import.meta.url);
const WORKER_TIMEOUT_MS = 10 * 60 * 1000;

export function processPdf(buffer, job) {
  const originalBytes = buffer.length;
  const whole = buffer.byteOffset === 0 && buffer.length === buffer.buffer.byteLength;
  const ab = whole ? buffer.buffer : buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.length);
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER_URL, {
      workerData: {
        buffer: ab,
        keepAsIsBytes: KEEP_AS_IS_BYTES, pageCap: PAGE_CAP,
        rasterDpi: RASTER_DPI, jpegQuality: JPEG_QUALITY,
      },
      transferList: [ab],
    });
    let settled = false;
    const finish = (fn, v) => { if (settled) return; settled = true; clearTimeout(timer); fn(v); worker.terminate().catch(() => {}); };
    const timer = setTimeout(() => finish(reject, new Error('The PDF took too long to process. Try again, or export it from Canva as "PDF Standard".')), WORKER_TIMEOUT_MS);
    worker.on('message', (m) => {
      if (m && m.step) { job.step = m.step; return; }
      if (m && m.ok) {
        finish(resolve, { pdfOut: Buffer.from(m.pdfOut), cover: Buffer.from(m.cover), pages: m.pages, originalBytes });
      } else if (m) {
        finish(reject, new Error(m.error || 'Import failed.'));
      }
    });
    worker.on('error', (e) => finish(reject, e));
    worker.on('exit', (code) => finish(reject, new Error(`The PDF could not be processed (worker exited ${code}). Try again.`)));
  });
}

// ── Jobs ────────────────────────────────────────────────────
const jobs = new Map();
const uploads = new Map();   // chunked direct uploads in progress
const UPLOAD_IDLE_MS = 10 * 60 * 1000;   // an upload nobody has added to for this long is abandoned
function gcJobs() {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [id, j] of jobs) if (j.startedAt < cutoff && j.status !== 'working') jobs.delete(id);
  for (const [id, u] of uploads) if ((u.touchedAt || u.startedAt) < Date.now() - UPLOAD_IDLE_MS) uploads.delete(id);
}
/* One newsletter at a time. Two 400MB print exports at once would not fit in
   the service's 2GB, and running out takes the whole website down, not just
   the newsletter. Someone starting again drops their own unfinished upload
   rather than waiting behind it. Returns the refusal to give, or ''. */
const BUSY_MSG = 'Another newsletter is being uploaded or processed right now. Try again in a few minutes.';
function busyFor(userId) {
  gcJobs();
  for (const [id, u] of uploads) if (u.userId === userId) uploads.delete(id);
  for (const j of jobs.values()) if (j.status === 'working') return BUSY_MSG;
  if (uploads.size) return BUSY_MSG;
  return '';
}
const newId = (prefix) => prefix + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
function startJob(args) {
  const id = newId('nlj-');
  const job = { id, status: 'working', step: 'Starting', startedAt: Date.now() };
  jobs.set(id, job);
  runImport(job, args);
  return id;
}

async function runImport(job, { title, url, buffer: uploaded, userId }) {
  try {
    let buffer = uploaded;
    if (!buffer) {
      job.step = 'Downloading the PDF from the link';
      buffer = await downloadPdf(url);
    }
    job.step = 'Reading the PDF';
    const { pdfOut, cover, pages, originalBytes } = await processPdf(buffer, job);

    job.step = 'Saving to the website';
    const stamp = Date.now().toString(36);
    const pdfId = 'asset-nl-' + stamp;
    const coverId = 'asset-nlc-' + stamp;
    await repo.addAsset({ id: pdfId, memberId: null, kind: 'doc', mime: 'application/pdf', buffer: pdfOut, name: title, tags: 'newsletter' });
    await repo.addAsset({ id: coverId, memberId: null, kind: 'photo', mime: 'image/jpeg', buffer: Buffer.from(cover), name: title + ' — cover', tags: 'newsletter cover' });
    const post = {
      id: 'post-' + stamp,
      type: 'newsletter', authorId: userId, authorName: 'WVWC Chamber', memberId: null,
      title: String(title).slice(0, 200), body: '',
      imageUrl: '/api/assets/' + coverId, linkUrl: '/api/assets/' + pdfId,
      ctaLabel: '', ctaUrl: '', code: '', status: 'approved', featuredHome: false, expiresAt: null,
    };
    await repo.addPost(post);
    job.status = 'done';
    job.step = 'Published';
    job.result = {
      postId: post.id, url: post.linkUrl, pages,
      originalMB: +(originalBytes / 1e6).toFixed(1), finalMB: +(pdfOut.length / 1e6).toFixed(1),
    };
  } catch (e) {
    console.error('newsletter import', e);
    job.status = 'error';
    job.error = e.message || 'Import failed.';
  }
}

export function registerNewsletterImport(router, requireAdmin) {
  router.post('/admin/newsletters/import', requireAdmin, async (req, res) => {
    gcJobs();
    const title = String((req.body && req.body.title) || '').trim().slice(0, 120);
    const url = normalizeShareUrl(req.body && req.body.url);
    if (!title) return res.status(400).json({ error: 'Give the issue a title first (e.g. "September 2026").' });
    if (!url) return res.status(400).json({ error: 'Paste a full link — a Google Drive share link, Dropbox link, or a direct PDF address.' });
    if (isCanvaUrl(url)) return res.status(400).json({ error: CANVA_MSG });
    const busy = busyFor(req.user.sub);
    if (busy) return res.status(409).json({ error: busy });
    res.json({ ok: true, jobId: startJob({ title, url, userId: req.user.sub }) });
  });

  // ── Direct upload, in pieces: start → PUT each slice → finish ──
  router.post('/admin/newsletters/upload', requireAdmin, (req, res) => {
    gcJobs();
    const title = String((req.body && req.body.title) || '').trim().slice(0, 120);
    const size = Number(req.body && req.body.size);
    if (!title) return res.status(400).json({ error: 'Give the issue a title first (e.g. "October 2026").' });
    if (!(size > 0)) return res.status(400).json({ error: 'Choose the newsletter PDF to upload.' });
    if (size > DOWNLOAD_CAP) {
      return res.status(400).json({ error: `That file is ${Math.round(size / 1e6)}MB, over the ${Math.round(DOWNLOAD_CAP / 1e6)}MB the site can take. In Canva, export again as "PDF Standard" instead of "PDF Print" and upload that.` });
    }
    const busy = busyFor(req.user.sub);
    if (busy) return res.status(409).json({ error: busy });
    const id = newId('nlu-');
    uploads.set(id, { title, size, received: 0, buf: null, userId: req.user.sub, startedAt: Date.now(), touchedAt: Date.now() });
    res.json({ ok: true, uploadId: id, chunkSize: UPLOAD_CHUNK });
  });

  router.put('/admin/newsletters/upload/:id', requireAdmin,
    express.raw({ type: 'application/octet-stream', limit: UPLOAD_CHUNK + 1024 }),
    (req, res) => {
      const u = uploads.get(req.params.id);
      if (!u || u.userId !== req.user.sub) return res.status(404).json({ error: 'That upload expired. Choose the file again.' });
      const offset = Number(req.query.offset);
      if (offset !== u.received) return res.status(409).json({ error: 'Out of order.', received: u.received });
      const b = req.body;
      if (!Buffer.isBuffer(b) || !b.length) return res.status(400).json({ error: 'Empty piece.' });
      if (u.received + b.length > u.size) return res.status(400).json({ error: 'The file is bigger than it said it was. Choose it again.' });
      if (offset === 0 && b.subarray(0, 5).toString() !== '%PDF-') {
        uploads.delete(req.params.id);
        return res.status(400).json({ error: 'That file is not a PDF. In Canva, use Share → Download → PDF Standard.' });
      }
      // Straight into one buffer of the declared size: a list of pieces joined
      // at the end would hold the whole file twice.
      if (!u.buf) u.buf = Buffer.allocUnsafeSlow(u.size);
      b.copy(u.buf, offset);
      u.received += b.length;
      u.touchedAt = Date.now();
      res.json({ ok: true, received: u.received });
    });

  router.post('/admin/newsletters/upload/:id/finish', requireAdmin, (req, res) => {
    const u = uploads.get(req.params.id);
    if (!u || u.userId !== req.user.sub) return res.status(404).json({ error: 'That upload expired. Choose the file again.' });
    if (u.received !== u.size) return res.status(400).json({ error: 'The upload did not finish. Choose the file again.' });
    const buffer = u.buf;
    uploads.delete(req.params.id);
    res.json({ ok: true, jobId: startJob({ title: u.title, buffer, userId: u.userId }) });
  });

  router.get('/admin/newsletters/import/:id', requireAdmin, (req, res) => {
    const job = jobs.get(req.params.id);
    if (!job) return res.status(404).json({ error: 'unknown job' });
    res.json({ status: job.status, step: job.step, error: job.error || null, result: job.result || null });
  });
}
