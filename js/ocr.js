// Lecture du texte des images (OCR), entièrement sur l'appareil.
// Tesseract (licence Apache 2.0) est fourni avec l'app dans vendor/tesseract :
// aucun serveur extérieur n'est contacté. Chargé seulement à la première utilisation.

const BASE = new URL('../vendor/tesseract/', import.meta.url).href;
const OCR_MAX_SIDE = 1800;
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
async function toCanvas(blob) {
  const bmp = await createImageBitmap(blob);
  const s = Math.min(1, OCR_MAX_SIDE / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * s);
  c.height = Math.round(bmp.height * s);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return c;
}

// Renvoie le texte de chaque image, plus une seconde lecture du bas de l'image
// (là où se trouve la bande MRZ), limitée aux caractères de la bande.
export async function readImages(blobs) {
  const worker = await getWorker();
  const texts = [];
  for (const blob of blobs) {
    const canvas = await toCanvas(blob);
    await worker.setParameters({ tessedit_char_whitelist: '', tessedit_pageseg_mode: '3', user_defined_dpi: '300' });
    const page = await worker.recognize(canvas);
    texts.push(page.data.text);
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
