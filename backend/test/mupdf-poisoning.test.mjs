/* Dec 15 2026 — Diana could not publish the November or December newsletter:
   every try ended "memory access out of bounds".

   Her 155MB file was fine. The server's one shared copy of mupdf was not: the
   image resizer rendered every JPEG WITH an alpha channel and then saved it as
   JPEG, which mupdf refuses, and each refusal leaves a half-written output
   behind. One homepage photo was asked for every few seconds for four days.
   About 760 refusals are enough to wreck mupdf for everything after them,
   and the newsletter import used the same mupdf.

   These hold the three fixes: JPEGs resize, a failed render is not retried
   on every request, and the newsletter import runs on its own worker thread
   with its own mupdf, so a broken one in the main process cannot reach it.

   Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import mupdf from 'mupdf';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { resizedRender, nativeWidth } from '../images.js';
import { processPdf } from '../newsletter-import.js';

function jpegOfWidth(w) {
  const pix = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, w, Math.round(w / 2)], false);
  pix.clear(200);
  const out = Buffer.from(pix.asJPEG(85, false));
  pix.destroy();
  return out;
}

test('a JPEG resizes, and comes back a JPEG of the asked width', () => {
  const src = jpegOfWidth(800);
  const r = resizedRender('poison-jpeg-' + Date.now(), 'image/jpeg', src, 300);
  assert.ok(r, 'the resizer must return a render for a JPEG wider than asked');
  assert.equal(r.mime, 'image/jpeg');
  assert.equal(nativeWidth('image/jpeg', r.buffer), 300);
});

test('a render that fails is not tried again on the next request', () => {
  // A PNG header that says 800px wide, then nothing mupdf can decode.
  const png = Buffer.alloc(64);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]).copy(png, 0);
  png.writeUInt32BE(800, 16); png.writeUInt32BE(400, 20);
  const id = 'poison-bad-' + Date.now();
  assert.throws(() => resizedRender(id, 'image/png', png, 300), 'the first try reports the failure');
  assert.equal(resizedRender(id, 'image/png', png, 300), null, 'the second serves the original without touching mupdf');
});

test('a newsletter still imports after the main process has broken its mupdf', async () => {
  // Break this process's mupdf exactly the way production's broke.
  const pix = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, 8, 8], true);
  const quiet = console.error; const warn = console.warn; const log = console.log;
  console.error = console.warn = console.log = () => {};
  let broken = false;
  try {
    for (let i = 0; i < 5000 && !broken; i++) {
      try { pix.asJPEG(80, false); } catch (e) { if (!/alpha/.test(e.message)) broken = true; }
    }
  } finally { console.error = quiet; console.warn = warn; console.log = log; }
  assert.throws(() => {
    const p = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, 8, 8], false);
    p.asJPEG(80, false);
  }, /memory access out of bounds|exception stack overflow|undefined/, 'the main process mupdf should now be unusable');

  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 3; i++) doc.addPage([612, 792]).drawText('Valley Biz Connect, page ' + (i + 1), { x: 72, y: 700, size: 24, font });
  const pdf = Buffer.from(await doc.save());

  const job = { step: '' };
  const r = await processPdf(pdf, job);
  assert.equal(r.pages, 3);
  assert.equal(r.cover.subarray(0, 2).toString('hex'), 'ffd8', 'the cover must be a JPEG');
  assert.equal(r.pdfOut.subarray(0, 5).toString(), '%PDF-');
  assert.equal(r.originalBytes, pdf.length);
});
