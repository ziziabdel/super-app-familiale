// Lecture des PDF sur l'appareil (PDF.js, licence Apache 2.0, fourni dans vendor/pdfjs).
// Chargé seulement quand un PDF est importé. Aucun serveur extérieur.
//
// - PDF « numérique » (avis d'impôt, facture…) : on récupère directement son texte.
// - PDF scanné (images) : on rend les premières pages en images pour l'OCR.

const BASE = new URL('../vendor/pdfjs/', import.meta.url).href;
const RENDER_MAX_SIDE = 1800;

let libPromise = null;

function getLib() {
  if (!libPromise) {
    libPromise = import('../vendor/pdfjs/pdf.min.js')
      .then((lib) => {
        lib.GlobalWorkerOptions.workerSrc = `${BASE}pdf.worker.min.js`;
        return lib;
      })
      .catch((err) => {
        libPromise = null;
        throw err;
      });
  }
  return libPromise;
}

const toBlob = (canvas, q = 0.88) => new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', q));

async function renderPage(page, maxSide) {
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(3, maxSide / Math.max(base.width, base.height));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, canvas, viewport }).promise;
  return canvas;
}

// Renvoie { text, images (pages en JPEG pour l'OCR, si le PDF n'a pas de texte), thumb, pageCount }.
export async function readPdf(file, { maxPages = 2 } = {}) {
  const lib = await getLib();
  const task = lib.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    isEvalSupported: false,
    enableXfa: false,
    wasmUrl: `${BASE}wasm/`,
    standardFontDataUrl: `${BASE}standard_fonts/`,
  });
  const pdf = await task.promise;
  try {
    const n = Math.min(pdf.numPages, maxPages);
    let text = '';
    const pages = [];
    for (let i = 1; i <= n; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      text += `${content.items.map((it) => it.str + (it.hasEOL ? '\n' : ' ')).join('')}\n`;
      pages.push(page);
    }
    const hasText = text.replace(/\s+/g, '').length >= 40;
    const images = [];
    if (!hasText) for (const page of pages) images.push(await toBlob(await renderPage(page, RENDER_MAX_SIDE)));
    const thumb = await toBlob(await renderPage(pages[0], 360), 0.8);
    return { text: hasText ? text : '', images, thumb, pageCount: pdf.numPages };
  } finally {
    task.destroy();
  }
}

// Pages du PDF en images, pour les regarder avant de valider un import.
export async function renderPdfPages(file, { maxPages = 10, maxSide = 1600 } = {}) {
  const lib = await getLib();
  const task = lib.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    isEvalSupported: false,
    enableXfa: false,
    wasmUrl: `${BASE}wasm/`,
    standardFontDataUrl: `${BASE}standard_fonts/`,
  });
  const pdf = await task.promise;
  try {
    const images = [];
    for (let i = 1; i <= Math.min(pdf.numPages, maxPages); i++) images.push(await toBlob(await renderPage(await pdf.getPage(i), maxSide)));
    return { images, pageCount: pdf.numPages };
  } finally {
    task.destroy();
  }
}
