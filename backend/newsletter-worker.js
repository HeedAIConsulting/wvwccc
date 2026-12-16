/* The newsletter's PDF work, run on its own worker thread (Dec 15 2026).

   Diana could not publish the November or December issue: every try ended
   "memory access out of bounds". Her 155MB file was fine — it processes in
   seven seconds in a fresh process. What had failed was the server's one
   shared copy of mupdf, worn out by four days of failed image resizes
   elsewhere on the site (backend/images.js). Each worker loads its own mupdf,
   so nothing else the server does can break a newsletter import, and when the
   worker ends every byte it used goes with it: a 150MB print export no longer
   stays in the main process's WebAssembly memory for good.

   In: workerData { buffer (ArrayBuffer), keepAsIsBytes, pageCap, rasterDpi,
   jpegQuality }. Out: { step } messages while it works, then one
   { ok: true, pdfOut, cover, pages } or { ok: false, error }. */
import { parentPort, workerData } from 'node:worker_threads';

function renderPageJpeg(mupdf, doc, index, dpi, quality) {
  const page = doc.loadPage(index);
  let pix;
  try {
    const [x0, y0, x1, y1] = page.getBounds();
    const s = dpi / 72;
    pix = page.toPixmap(mupdf.Matrix.scale(s, s), mupdf.ColorSpace.DeviceRGB, false, true);
    return { jpg: pix.asJPEG(quality, false), width: x1 - x0, height: y1 - y0 };
  } finally {
    if (pix) pix.destroy();
    page.destroy();
  }
}

async function processPdf(data) {
  const { keepAsIsBytes, pageCap, rasterDpi, jpegQuality } = data;
  const step = (s) => parentPort.postMessage({ step: s });
  const mupdf = await import('mupdf');
  const { PDFDocument } = await import('pdf-lib');
  let bytes = new Uint8Array(data.buffer);
  data.buffer = null;
  const src = mupdf.Document.openDocument(bytes, 'application/pdf');
  // mupdf now holds its own copy. A big file is rasterised from that copy, so
  // let go of ours: keeping both would hold a 400MB print export twice.
  const keepAsIs = bytes.length <= keepAsIsBytes;
  if (!keepAsIs) bytes = null;
  try {
    const pages = src.countPages();
    if (!pages) throw new Error('That PDF has no pages.');
    if (pages > pageCap) throw new Error(`That PDF has ${pages} pages — newsletters cap at ${pageCap}.`);

    // Cover: page 1 as a card image for the Valley Biz Connect grid.
    step('Making the cover image');
    const cover = renderPageJpeg(mupdf, src, 0, 100, 80).jpg;

    let pdfOut = bytes;
    if (!keepAsIs) {
      const out = await PDFDocument.create();
      for (let i = 0; i < pages; i++) {
        step(`Optimizing page ${i + 1} of ${pages}`);
        const { jpg, width, height } = renderPageJpeg(mupdf, src, i, rasterDpi, jpegQuality);
        const img = await out.embedJpg(jpg);
        out.addPage([width, height]).drawImage(img, { x: 0, y: 0, width, height });
      }
      pdfOut = await out.save();
    }
    return { pdfOut, cover: new Uint8Array(cover), pages };
  } finally {
    src.destroy();
  }
}

const data = { ...workerData };
workerData.buffer = null;   // so the only reference left is the one processPdf drops
processPdf(data).then(
  ({ pdfOut, cover, pages }) => {
    // Copy out of mupdf's memory into transferable buffers of our own.
    const pdf = Uint8Array.from(pdfOut);
    const cov = Uint8Array.from(cover);
    parentPort.postMessage({ ok: true, pdfOut: pdf, cover: cov, pages }, [pdf.buffer, cov.buffer]);
  },
  (e) => parentPort.postMessage({ ok: false, error: (e && e.message) || 'Import failed.' }),
);
