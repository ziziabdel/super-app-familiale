// Lecture du texte des images (OCR), entièrement sur l'appareil.
// Tesseract (licence Apache 2.0) est fourni avec l'app dans vendor/tesseract :
// aucun serveur extérieur n'est contacté. Chargé seulement à la première utilisation.

import { detectCorners, warpPerspective, enhance, outputSize } from './scan.js';

const BASE = new URL('../vendor/tesseract/', import.meta.url).href;
// Une photo de téléphone réduite à 2000 px perdait des mots en petits caractères ;
// à 2600 px, une page A4 garde environ 220 dpi, pour un temps de lecture à peine plus long.
const OCR_MAX_SIDE = 2600;
const MRZ_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<';

let workerPromise = null;

function getWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      const mod = await import('../vendor/tesseract/tesseract.esm.min.js');
      const { createWorker } = mod.default ?? mod;
      return createWorker('fra', 1, {
        workerPath: `${BASE}worker.min.js`,
        corePath: `${BASE}core`,
        langPath: `${BASE}lang`,
        workerBlobURL: false,
        gzip: true,
        cacheMethod: 'none', // le service worker garde déjà ces fichiers hors ligne
      });
    })().catch((err) => {
      workerPromise = null;
      throw err;
    });
  }
  return workerPromise;
}

// Réduit l'image pour une lecture rapide sur téléphone.
async function toCanvas(blob, maxSide = OCR_MAX_SIDE) {
  const bmp = await createImageBitmap(blob);
  const s = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * s);
  c.height = Math.round(bmp.height * s);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return c;
}

const polygonArea = (pts) =>
  Math.abs(pts.reduce((sum, p, i) => sum + p.x * pts[(i + 1) % 4].y - pts[(i + 1) % 4].x * p.y, 0)) / 2;

// Photo prise à la main : on isole la page (si elle se détache du fond), on la redresse
// et on retire les ombres, comme le fait le scanner. Sinon, on garde l'image telle quelle.
export function preparePage(canvas, maxSide = OCR_MAX_SIDE) {
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    let img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const corners = detectCorners(img);
    if (corners) {
      const share = polygonArea(corners) / (canvas.width * canvas.height);
      if (share > 0.2 && share < 0.97) {
        const { width, height } = outputSize(corners, maxSide);
        img = warpPerspective(img, corners, width, height);
      }
    }
    const out = enhance(img, 'document');
    const c = document.createElement('canvas');
    c.width = out.width;
    c.height = out.height;
    c.getContext('2d').putImageData(new ImageData(out.data, out.width, out.height), 0, 0);
    return c;
  } catch (err) {
    console.warn('Préparation de la page', err);
    return canvas;
  }
}

function rotate(canvas, quarterTurns) {
  const c = document.createElement('canvas');
  const odd = quarterTurns % 2 === 1;
  c.width = odd ? canvas.height : canvas.width;
  c.height = odd ? canvas.width : canvas.height;
  const ctx = c.getContext('2d');
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((quarterTurns * Math.PI) / 2);
  ctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  return c;
}

// Qualité d'une lecture : confiance moyenne × quantité de mots lisibles.
const quality = (data) => (data.confidence || 0) * Math.min(1, (data.text.match(/\p{L}{3,}/gu) ?? []).length / 30);

// Renvoie le texte de chaque image, plus une seconde lecture du bas de l'image
// (là où se trouve la bande MRZ), limitée aux caractères de la bande.
export async function readImages(blobs, opts = {}) {
  const worker = await getWorker();
  const texts = [];
  for (const blob of blobs) {
    let canvas = preparePage(await toCanvas(blob, opts.maxSide), opts.maxSide);
    await worker.setParameters({ tessedit_char_whitelist: '', tessedit_pageseg_mode: '3', user_defined_dpi: '300' });
    let page = (await worker.recognize(canvas)).data;
    // Lecture médiocre : la photo est peut-être de côté. On essaie un quart de tour.
    if (quality(page) < 40) {
      for (const turns of [1, 3]) {
        const turned = rotate(canvas, turns);
        const alt = (await worker.recognize(turned)).data;
        if (quality(alt) > quality(page) + 5) {
          page = alt;
          canvas = turned;
        }
      }
    }
    texts.push(page.text);
    // Bande MRZ : utile pour les cartes et passeports, pas pour une page de courrier sans « < ».
    const pageLike = canvas.height / canvas.width > 1.25 && !page.text.includes('<<');
    if (pageLike) continue;
    const top = Math.round(canvas.height * 0.6);
    await worker.setParameters({ tessedit_char_whitelist: MRZ_CHARS, tessedit_pageseg_mode: '6', user_defined_dpi: '300' });
    // Bande découpée dans une image à part (plus fiable que l'option « rectangle »).
    const strip = document.createElement('canvas');
    strip.width = canvas.width;
    strip.height = canvas.height - top;
    strip.getContext('2d').drawImage(canvas, 0, top, strip.width, strip.height, 0, 0, strip.width, strip.height);
    const band = await worker.recognize(strip);
    texts.push(band.data.text);
  }
  return texts;
}

export function ocrSupported() {
  return typeof WebAssembly === 'object' && typeof Worker === 'function' && typeof createImageBitmap === 'function';
}
