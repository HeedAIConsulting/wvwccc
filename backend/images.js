/* Downscaled renders of stored assets (Felicia, Aug 26 2026 — "the Gaspar
   logo is pixelated on the September 2nd Breakfast").

   The stored file was fine: a crisp 1800×900 PNG. The event page showed it
   at 252 CSS px, and a browser squeezing 1800→252 in ONE step aliases fine
   detail — that logo's halftone dots turned to crunch. Same disease the
   chamber seal had on Aug 25, but these are office uploads, so pre-baked
   files can't cover them: /api/assets/:id?w=504 now serves a properly
   filtered smaller render, and the pages ask for ~2× the CSS size so the
   result stays sharp on retina screens too.

   mupdf is already a dependency (PDF pipeline) and its rasterizer does the
   filtering — no new packages. Renders are cached in memory; asset bytes
   never change for an id (a new upload gets a new id), so long HTTP caching
   is safe. */
import mupdf from 'mupdf';

const STEP = 100, MIN_W = 200, MAX_W = 1600;

// Snap a requested width to a coarse ladder so the whole site shares a
// handful of cached renders per asset instead of one per pixel value.
export function snapWidth(w) {
  w = Number(w);
  if (!Number.isFinite(w) || w <= 0) return 0;
  return Math.max(MIN_W, Math.min(MAX_W, Math.ceil(w / STEP) * STEP));
}

// Native pixel width straight from the file header — mupdf page bounds are
// in points (DPI-dependent), which is the wrong number for "would this be
// an upscale?".
export function nativeWidth(mime, buf) {
  try {
    if (mime === 'image/png' && buf.length > 24) return buf.readUInt32BE(16);
    if (mime === 'image/gif' && buf.length > 8) return buf.readUInt16LE(6);
    if (/^image\/jpe?g$/.test(mime)) {
      let i = 2;
      while (i + 9 < buf.length && buf[i] === 0xff) {
        const marker = buf[i + 1], len = buf.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return buf.readUInt16BE(i + 7);
        }
        i += 2 + len;
      }
    }
  } catch (e) { /* unknown header → treat as unmeasurable */ }
  return 0;
}

// Tiny LRU — renders are cheap to rebuild, so cap memory, not hit rate.
const cache = new Map(); // "id@w" → { mime, buffer }
const CACHE_MAX = 120;

// Resize to `width` px (keeping aspect). Returns { mime, buffer } or null
// when resizing doesn't apply (would upscale, unmeasurable, or animated
// GIF — a resize would freeze it on frame one). Throws on decode failure;
// the route falls back to the original bytes.
/* Renders that failed, so they are not tried again on every request.

   Until Dec 15 2026 every JPEG resize failed: the page was rendered WITH an
   alpha channel and then saved as JPEG, which mupdf refuses ("pixmap may not
   have alpha to save as JPEG"). The route served the full-size original, so
   nothing looked wrong — but each refusal leaves a half-written output inside
   mupdf, and one homepage photo was asked for every few seconds. Four days of
   that broke the process's one shared mupdf ("memory access out of bounds")
   and with it the newsletter import Diana was using. A failure is now
   remembered for the life of the process, so whatever else goes wrong in
   here can only happen once per image and size. */
const failed = new Set();

export function resizedRender(id, mime, buffer, width) {
  const key = id + '@' + width;
  const hit = cache.get(key);
  if (hit) { cache.delete(key); cache.set(key, hit); return hit; }
  if (failed.has(key)) return null;

  if (mime === 'image/gif') return null;
  const nw = nativeWidth(mime, buffer);
  if (!nw || width >= nw) return null;

  const jpeg = /^image\/jpe?g$/.test(mime);
  let doc, page, pix;
  try {
    doc = mupdf.Document.openDocument(buffer, mime);
    page = doc.loadPage(0);
    const [x0, , x1] = page.getBounds();
    const scale = width / (x1 - x0);
    // A JPEG has no transparency to keep and cannot be saved with an alpha
    // channel, so it is rendered without one. Everything else keeps alpha.
    pix = page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB, !jpeg);
    // JPEG stays JPEG (much smaller for photos); everything else PNG.
    const out = jpeg
      ? { mime: 'image/jpeg', buffer: Buffer.from(pix.asJPEG(85, false)) }
      : { mime: 'image/png', buffer: Buffer.from(pix.asPNG()) };
    if (cache.has(key)) cache.delete(key);
    cache.set(key, out);
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    return out;
  } catch (e) {
    failed.add(key);
    if (failed.size > CACHE_MAX * 4) failed.delete(failed.values().next().value);
    throw e;
  } finally {
    try { pix && pix.destroy(); } catch (e) { /* native handle already gone */ }
    try { page && page.destroy(); } catch (e) { /* ditto */ }
    try { doc && doc.destroy(); } catch (e) { /* ditto */ }
  }
}

/* ── How much of a logo file is actually the logo ───────────────────────────

   Diana, Sep 18 2026, via Felicia: "Leader Level Logos static on bottom of web
   pages. Diana would like logos consistent in size. Example: Heights to all be
   200 or all to be 150."

   The cells on that banner were already identical, and so were the files: 35 of
   the 37 logos are legacy 100x60 exports from the old website, every one of them
   the same shape. What differs is how much of each file is the logo and how much
   is empty margin, and that is inside the JPEG where no stylesheet reaches.

   Measured across the live banner, the artwork runs from 10 pixels tall
   (Kaiser Permanente) to 45 (FIREHAWK, Maguire & Hart, and three others that
   fill their frame edge to edge). Drawing them all at one height therefore is
   not a matter of cropping: Kaiser would have to be blown up more than four
   times to match, and fifteen times to look right on a phone screen. It would
   come out a smear. The two logos the office has uploaded since — Marriott at
   196 pixels and UCLA at 318 — are the only ones on the banner with the detail
   to be resized at all.

   So the banner cannot be evened out from these files; the small ones need new
   artwork from the member. This measures each one so the office can see at a
   glance which those are, on the Leader Banner page where they replace them.
   Exported on its own so a test can measure a picture it built itself. */

// How far a pixel must sit from the background before it counts as the logo.
// Sum of the three channel distances, so 40 is a gentle edge: it survives JPEG
// ringing around the artwork without eating a pale logo on a white field.
const INK_THRESHOLD = 40;

/* The height the banner draws every logo at, since Diana asked for one height
   (css/chamber.css, .leader-cell__logo img). Every judgement below is made
   against it, and backend/test/leader-logo-trim.test.mjs fails if the two
   numbers drift apart.

   Under LOGO_MIN_INK_H the banner is enlarging the artwork by half again or
   more, which is where soft stops being a word only a designer would use.
   Above it the stretch is small enough that nobody should be asked for a new
   file over it — the old bar of 60 flagged a logo holding 41 pixels, which is
   being drawn 1.07 times bigger and looks perfectly fine.

   Neither is the size to ask a member FOR. 44 CSS pixels is 88 real ones on
   the phones most people read the site on, and a logo wants more than that in
   hand, so the advice quotes LOGO_GOOD_INK_H and the flag uses the low bar. */
export const LOGO_BANNER_H = 44;
export const LOGO_MIN_INK_H = Math.round(LOGO_BANNER_H / 1.5);
export const LOGO_GOOD_INK_H = 300;

export function inkBox(pix) {
  const W = pix.getWidth(), H = pix.getHeight(), N = pix.getNumberOfComponents();
  const px = pix.getPixels();
  if (!W || !H) return null;
  const at = (x, y) => (y * W + x) * N;
  // Average the four corners: one stray dark corner pixel should not decide
  // that the whole background is dark.
  const corners = [at(0, 0), at(W - 1, 0), at(0, H - 1), at(W - 1, H - 1)];
  const bg = [0, 1, 2].map((c) => Math.round(corners.reduce((sum, i) => sum + px[i + c], 0) / corners.length));
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = at(x, y);
      const d = Math.abs(px[i] - bg[0]) + Math.abs(px[i + 1] - bg[1]) + Math.abs(px[i + 2] - bg[2]);
      if (d > INK_THRESHOLD) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null;                       // one flat colour, no logo in it
  return { x0, y0, x1, y1, w: x1 - x0 + 1, h: y1 - y0 + 1, W, H };
}

/* { inkH, inkW, frameH, fills, ok } for a logo file, or null if it cannot be
   read — an unreadable file is never reported as a bad logo, only as unknown.
   `fills` is the share of the frame the artwork takes up, which is what makes
   two same-sized files look different sizes on the page. */
export function logoHealth(mime, buffer) {
  if (mime === 'image/gif') return null;
  let doc, page, pix;
  try {
    doc = mupdf.Document.openDocument(buffer, mime);
    page = doc.loadPage(0);
    pix = page.toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, false);
    const box = inkBox(pix);
    if (!box) return null;
    /* mupdf hands back a page measured in points, so a 100x60 image rasterises
       to 75x45 at identity scale. Put the measurement back into the file's own
       pixels: the office reads these numbers against what the member sees in
       an image editor, and "10px" when the file really holds 13 is a number
       nobody can check. Unmeasurable header → report what we rendered. */
    const nw = nativeWidth(mime, buffer);
    const toNative = nw && box.W ? nw / box.W : 1;
    const inkH = Math.round(box.h * toNative);
    return {
      inkH,
      inkW: Math.round(box.w * toNative),
      frameH: Math.round(box.H * toNative),
      fills: Math.round((box.h / box.H) * 100),
      ok: inkH >= LOGO_MIN_INK_H,
    };
  } catch (e) {
    return null;
  } finally {
    try { pix && pix.destroy(); } catch (e) { /* native handle already gone */ }
    try { page && page.destroy(); } catch (e) { /* ditto */ }
    try { doc && doc.destroy(); } catch (e) { /* ditto */ }
  }
}

/* ── Cropping a logo to its own artwork ─────────────────────────────────────

   Diana, Sep 28 2026, through Felicia, after reading the measurements above:
   "Regardless of the width being square or rectangular they will all be the
   same height."

   The cells on the banner were already identical; the margin baked into each
   file is not. Across the 37 live logos the artwork fills anywhere from 22% of
   its frame (Kaiser Permanente) to 100% (Mulholland Hills, FIREHAWK, three
   others), so at one box height they render anywhere from 14 to 66 CSS pixels
   tall. No stylesheet reaches inside a JPEG, so the file is cropped to its ink
   here and the banner then sets one height and lets the width fall where the
   shape of the logo puts it.

   What this does not do is make a small logo sharp. Kaiser's artwork is 13
   pixels tall; drawn 44 tall on a retina screen it is an eight-times blow-up
   and it looks like one. Diana has the measurements and asked for equal heights
   anyway — only a new file from the member fixes the softness.

   Rendered with alpha off on purpose: mupdf flattens transparency to white,
   which is what the plate behind the logo is, and a premultiplied RGBA pixmap
   cannot tell black artwork from a transparent background at all. */
const trimCache = new Map();  // src → { mime, buffer } | null ("nothing to do")
const TRIM_CACHE_MAX = 80;

// A crop of under this much of the frame is not worth a second file: the
// browser would download two images to save a couple of pixels of margin.
const TRIM_WORTH_IT = 0.94;

/* Rasterising is the expensive half of this, and the route in front of it is
   public. A logo is a small file — the largest on the banner is 1001px wide —
   so anything past these is refused here and served as it is, rather than
   given a share of the CPU on every request. */
const TRIM_MAX_BYTES = 3 * 1024 * 1024;
const TRIM_MAX_WIDTH = 2400;

function buildTrim(mime, buffer) {
  if (mime === 'image/gif') return null;         // cropping freezes frame one
  if (buffer.length > TRIM_MAX_BYTES) return null;
  // Also the scale factor below: an unreadable header is a file we cannot
  // put back into its own pixels, so there is nothing to gain by rendering it.
  const nw = nativeWidth(mime, buffer);
  if (!nw || nw > TRIM_MAX_WIDTH) return null;
  let doc; let page; let probe; let full; let cut;
  try {
    doc = mupdf.Document.openDocument(buffer, mime);
    page = doc.loadPage(0);
    probe = page.toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, false);
    /* mupdf measures the page in points, so identity renders at 75% of the
       file. Render again at the file's own resolution — the banner is already
       enlarging most of these and there is no detail to give away. The probe
       is only for that ratio; the box is measured on the real render, so a
       flat file falls out at the inkBox below rather than being scanned twice. */
    const scale = probe.getWidth() ? nw / probe.getWidth() : 1;
    full = scale === 1 ? probe : page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB, false);
    const box = inkBox(full);
    if (!box) return null;
    if (box.w / box.W > TRIM_WORTH_IT && box.h / box.H > TRIM_WORTH_IT) return null;
    // One pixel back on each side, for the anti-aliased edge the ink threshold
    // does not count as ink.
    const x0 = Math.max(0, box.x0 - 1);
    const y0 = Math.max(0, box.y0 - 1);
    const x1 = Math.min(box.W - 1, box.x1 + 1);
    const y1 = Math.min(box.H - 1, box.y1 + 1);
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    cut = full.warp([[x0, y0], [x1 + 1, y0], [x1 + 1, y1 + 1], [x0, y1 + 1]], w, h);
    return /^image\/jpe?g$/.test(mime)
      ? { mime: 'image/jpeg', buffer: Buffer.from(cut.asJPEG(88, false)) }
      : { mime: 'image/png', buffer: Buffer.from(cut.asPNG()) };
  } catch (e) {
    return null;                                 // unreadable file → serve the original
  } finally {
    try { cut && cut.destroy(); } catch (e) { /* native handle already gone */ }
    try { full && full !== probe && full.destroy(); } catch (e) { /* ditto */ }
    try { probe && probe.destroy(); } catch (e) { /* ditto */ }
    try { page && page.destroy(); } catch (e) { /* ditto */ }
    try { doc && doc.destroy(); } catch (e) { /* ditto */ }
  }
}

/* { mime, buffer } of the logo cropped to its artwork, or null when there is
   nothing to crop or nothing readable. `key` identifies the source file; a
   stored asset's bytes never change for an id, and a file under /images is
   replaced by deploying a new one, so caching on it is safe. */
export function trimmedLogo(key, mime, buffer) {
  if (trimCache.has(key)) {
    const hit = trimCache.get(key);
    trimCache.delete(key); trimCache.set(key, hit);
    return hit;
  }
  const out = buildTrim(mime, buffer);
  trimCache.set(key, out);
  if (trimCache.size > TRIM_CACHE_MAX) trimCache.delete(trimCache.keys().next().value);
  return out;
}
