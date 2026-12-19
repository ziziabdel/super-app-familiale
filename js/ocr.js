// Lecture du texte des images (OCR), entièrement sur l'appareil.
// Tesseract (licence Apache 2.0) est fourni avec l'app dans vendor/tesseract :
// aucun serveur extérieur n'est contacté. Chargé seulement à la première utilisation.

import { detectCorners, warpPerspective, enhance } from './scan.js';

const BASE = new URL('../vendor/tesseract/', import.meta.url).href;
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

// Photo chargée en grande résolution (jusqu'à LOAD_MAX_SIDE) : la page est découpée dans
// l'image d'origine, pas dans une copie réduite, pour garder des lettres nettes.
const LOAD_MAX_SIDE = 3400;
// Taille visée pour la page redressée : lettres d'une dizaine de points assez grandes
// pour la lecture (agrandie si la page était petite sur la photo).
const PAGE_LONG_SIDE = 2600;
const CARD_LONG_SIDE = 1900;

async function toCanvas(blob, maxSide = LOAD_MAX_SIDE) {
  const bmp = await createImageBitmap(blob);
  const s = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * s);
  c.height = Math.round(bmp.height * s);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return c;
}

const polygonArea = (pts) =>
  Math.abs(pts.reduce((sum, p, i) => sum + p.x * pts[(i + 1) % 4].y - pts[(i + 1) % 4].x * p.y, 0)) / 2;

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// Taille de sortie : une carte (format paysage ≈ 1,6) ou une page, agrandie au besoin.
function targetSize(w, h) {
  const ratio = Math.max(w, h) / Math.min(w, h);
  const long = ratio > 1.45 && ratio < 1.75 && w > h ? CARD_LONG_SIDE : PAGE_LONG_SIDE;
  const s = Math.min(2.5, long / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * s)), height: Math.max(1, Math.round(h * s)) };
}

// Niveaux de gris pour la lecture : éclairage égalisé (ombres retirées), contraste étiré
// entre l'encre et le papier, puis netteté renforcée (photos un peu floues).
function ocrGray(img, strong = true) {
  const g = enhance(img, 'gris');
  if (!strong) return new ImageData(g.data, g.width, g.height); // version douce, sans renforcement
  const { width: W, height: H, data } = g;
  const n = W * H;
  const gray = new Uint8ClampedArray(n);
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) {
    const v = data[i * 4];
    gray[i] = v;
    hist[v]++;
  }
  const pct = (p) => {
    let acc = 0;
    for (let v = 0; v < 256; v++) if ((acc += hist[v]) >= n * p) return v;
    return 255;
  };
  const lo = pct(0.01);
  const hi = Math.max(lo + 40, pct(0.6)); // la majorité des pixels est du papier
  const k = 255 / (hi - lo);
  // Flou 3 × 3 (sommes par lignes puis colonnes) pour le masque de netteté.
  const blur = new Float32Array(n);
  const tmp = new Float32Array(n);
  for (let y = 0; y < H; y++) {
    const r = y * W;
    for (let x = 0; x < W; x++) tmp[r + x] = gray[r + Math.max(0, x - 1)] + gray[r + x] + gray[r + Math.min(W - 1, x + 1)];
  }
  for (let y = 0; y < H; y++) {
    const up = Math.max(0, y - 1) * W;
    const dn = Math.min(H - 1, y + 1) * W;
    const r = y * W;
    for (let x = 0; x < W; x++) blur[r + x] = (tmp[up + x] + tmp[r + x] + tmp[dn + x]) / 9;
  }
  const out = new ImageData(W, H);
  const o = out.data;
  for (let i = 0; i < n; i++) {
    const sharp = gray[i] + 0.9 * (gray[i] - blur[i]);
    const v = (sharp - lo) * k;
    const c = v < 0 ? 0 : v > 255 ? 255 : v;
    o[i * 4] = o[i * 4 + 1] = o[i * 4 + 2] = c;
    o[i * 4 + 3] = 255;
  }
  return out;
}

// Noir et blanc adaptatif (seuil local) : seconde lecture quand la première est médiocre.
function binarize(canvas) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const { width: W, height: H } = canvas;
  const src = ctx.getImageData(0, 0, W, H).data;
  // Image intégrale pour la moyenne locale (fenêtre ~ 1/25 de la largeur).
  const integ = new Float64Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) {
    let row = 0;
    for (let x = 0; x < W; x++) {
      row += src[(y * W + x) * 4];
      integ[(y + 1) * (W + 1) + x + 1] = integ[y * (W + 1) + x + 1] + row;
    }
  }
  const r = Math.max(8, Math.round(W / 50));
  const out = ctx.createImageData(W, H);
  const o = out.data;
  for (let y = 0; y < H; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(H, y + r + 1);
    for (let x = 0; x < W; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(W, x + r + 1);
      const sum = integ[y1 * (W + 1) + x1] - integ[y0 * (W + 1) + x1] - integ[y1 * (W + 1) + x0] + integ[y0 * (W + 1) + x0];
      const mean = sum / ((x1 - x0) * (y1 - y0));
      const v = src[(y * W + x) * 4] < mean * 0.86 ? 0 : 255;
      const k = (y * W + x) * 4;
      o[k] = o[k + 1] = o[k + 2] = v;
      o[k + 3] = 255;
    }
  }
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  c.getContext('2d').putImageData(out, 0, 0);
  return c;
}

// Photo prise à la main : on isole la page dans l'image en pleine résolution (si elle se
// détache du fond), on la redresse à une taille lisible et on prépare les niveaux de gris.
export function preparePage(canvas) {
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    let img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const corners = detectCorners(img);
    let cropped = false;
    if (corners) {
      const share = polygonArea(corners) / (canvas.width * canvas.height);
      if (share > 0.06 && share < 0.97) {
        const [tl, tr, br, bl] = corners;
        const { width, height } = targetSize(Math.max(dist(tl, tr), dist(bl, br)), Math.max(dist(tl, bl), dist(tr, br)));
        img = warpPerspective(img, corners, width, height);
        cropped = true;
      }
    }
    if (!cropped) {
      // Pas de page détectée : image entière, ramenée à une taille de lecture.
      const { width, height } = targetSize(img.width, img.height);
      if (width !== img.width) {
        const c = document.createElement('canvas');
        c.width = width;
        c.height = height;
        const cx = c.getContext('2d', { willReadFrequently: true });
        cx.imageSmoothingQuality = 'high';
        cx.drawImage(canvas, 0, 0, width, height);
        img = cx.getImageData(0, 0, width, height);
      }
    }
    const toCanvasOf = (data) => {
      const c = document.createElement('canvas');
      c.width = data.width;
      c.height = data.height;
      c.getContext('2d').putImageData(data, 0, 0);
      return c;
    };
    const c = toCanvasOf(ocrGray(img));
    // Version douce (sans contraste renforcé) : meilleure sur une photo floue ou sombre, où
    // le renforcement fait baver les lettres. Préparée seulement si on en a besoin.
    c.soft = () => toCanvasOf(ocrGray(img, false));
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
// Une carte compte moins de mots qu'une page : on en attend moins.
const quality = (data, card = false) => (data.confidence || 0) * Math.min(1, (data.text.match(/\p{L}{3,}/gu) ?? []).length / (card ? 12 : 30));
const isCard = (c) => c.width > c.height * 1.3;

// Lecture à l'échelle réduite, juste pour trouver le bon sens de la page.
function small(canvas, maxSide = 1300) {
  const s = Math.min(1, maxSide / Math.max(canvas.width, canvas.height));
  if (s === 1) return canvas;
  const c = document.createElement('canvas');
  c.width = Math.round(canvas.width * s);
  c.height = Math.round(canvas.height * s);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(canvas, 0, 0, c.width, c.height);
  return c;
}

// Renvoie le texte de chaque image : lecture principale (dans le bon sens), éventuellement
// une seconde lecture en noir et blanc quand la première est médiocre (les deux textes sont
// gardés : chacun rattrape des mots que l'autre a manqués), plus une lecture du bas de
// l'image limitée aux caractères de la bande MRZ.
export async function readImages(blobs) {
  const worker = await getWorker();
  const texts = [];
  for (const blob of blobs) {
    let canvas = preparePage(await toCanvas(blob));
    const soft = canvas.soft;
    let turnsDone = 0;
    const q = (data) => quality(data, isCard(canvas));
    await worker.setParameters({ tessedit_char_whitelist: '', tessedit_pageseg_mode: '3', user_defined_dpi: '300' });
    let page = (await worker.recognize(canvas)).data;
    // Lecture médiocre : la photo est peut-être de côté ou à l'envers. On compare les sens
    // sur une version réduite (rapide), puis on relit en grand dans le meilleur sens.
    if (q(page) < 55) {
      const base = q((await worker.recognize(small(canvas))).data);
      let best = { turns: 0, q: base };
      for (const turns of [2, 1, 3]) {
        const qq = q((await worker.recognize(small(rotate(canvas, turns)))).data);
        if (qq > best.q + 5) best = { turns, q: qq };
      }
      if (best.turns) {
        const turned = rotate(canvas, best.turns);
        const alt = (await worker.recognize(turned)).data;
        if (q(alt) > q(page)) {
          page = alt;
          canvas = turned;
          turnsDone = best.turns;
        }
      }
    }
    texts.push(page.text);
    // Lecture médiocre : autres façons de lire la même page, tant qu'aucune n'est bonne :
    // découpage en un seul bloc de texte (l'analyse de mise en page échoue parfois sur une
    // photo floue), noir et blanc adaptatif, version douce. Les textes utiles s'ajoutent.
    let best = q(page);
    if (best < 75) {
      const tries = [
        () => ({ img: canvas, psm: '6' }),
        () => ({ img: binarize(canvas), psm: '3' }),
        () => (soft ? { img: turnsDone ? rotate(soft(), turnsDone) : soft(), psm: '6' } : null),
      ];
      for (const make of tries) {
        if (best >= 60) break;
        const t = make();
        if (!t) continue;
        await worker.setParameters({ tessedit_pageseg_mode: t.psm });
        const alt = (await worker.recognize(t.img)).data;
        if (q(alt) > 15) texts.push(alt.text);
        best = Math.max(best, q(alt));
      }
      await worker.setParameters({ tessedit_pageseg_mode: '3' });
    }
    // Bande MRZ : utile pour les cartes et passeports, pas pour une page de courrier sans « < ».
    const pageLike = canvas.height / canvas.width > 1.25 && !page.text.includes('<');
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
