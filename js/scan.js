// Traitement d'image du scanner, sans dépendance et sans accès au DOM
// (utilisable dans un Web Worker et testable avec Node).
// Une image est un objet { width, height, data } où data est un tableau RGBA
// (Uint8ClampedArray), comme un ImageData de canvas.

export const MAX_SIDE = 2800; // ~240 dpi pour une page A4 : net à l'écran et à l'impression

const lum = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
const clamp255 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

export function makeImage(width, height) {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

// Image réduite en niveaux de gris (moyenne de quelques points par bloc).
// Avec paper = true, la valeur mesure « ressemble à du papier » : claire ET peu colorée.
// Une page dans l'ombre reste grise (peu saturée) alors qu'une table en bois ou un tissu
// est coloré : la page entière se détache du fond, même à moitié ombrée.
export function downscaleGray(img, maxSide, paper = false) {
  const s = Math.min(1, maxSide / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * s));
  const h = Math.max(1, Math.round(img.height * s));
  const gray = new Float32Array(w * h);
  const bx = img.width / w;
  const by = img.height / h;
  const d = img.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      let n = 0;
      for (let j = 0; j < 3; j++) {
        const sy = Math.min(img.height - 1, Math.floor((y + (j + 0.5) / 3) * by));
        for (let i = 0; i < 3; i++) {
          const sx = Math.min(img.width - 1, Math.floor((x + (i + 0.5) / 3) * bx));
          const k = (sy * img.width + sx) * 4;
          const r = d[k];
          const g = d[k + 1];
          const b = d[k + 2];
          sum += paper ? lum(r, g, b) - 1.6 * (Math.max(r, g, b) - Math.min(r, g, b)) : lum(r, g, b);
          n++;
        }
      }
      gray[y * w + x] = sum / n;
    }
  }
  return { width: w, height: h, gray };
}

// Seuil d'Otsu : sépare au mieux les pixels clairs (papier) des sombres (fond).
export function otsu(gray) {
  const hist = new Float64Array(256);
  for (const v of gray) hist[Math.round(clamp255(v))]++;
  const total = gray.length;
  let sumAll = 0;
  for (let i = 0; i < 256; i++) sumAll += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let threshold = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) {
      best = between;
      threshold = t;
    }
  }
  return threshold;
}

// Détection automatique des 4 coins d'un document clair posé sur un fond plus sombre.
// Renvoie [haut-gauche, haut-droit, bas-droit, bas-gauche] en pixels de l'image, ou null.
export function detectCorners(img) {
  const small = downscaleGray(img, 360, true);
  const { width: w, height: h, gray } = small;
  const t = otsu(gray);
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < gray.length; i++) mask[i] = gray[i] > t ? 1 : 0;

  // Plus grande zone claire d'un seul tenant.
  const label = new Int32Array(w * h).fill(-1);
  const queue = new Int32Array(w * h);
  let bestId = -1;
  let bestSize = 0;
  let id = 0;
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || label[start] !== -1) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    label[start] = id;
    while (head < tail) {
      const p = queue[head++];
      const x = p % w;
      const y = (p - x) / w;
      const nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
      for (const q of nb) {
        if (q >= 0 && mask[q] && label[q] === -1) {
          label[q] = id;
          queue[tail++] = q;
        }
      }
    }
    if (tail > bestSize) {
      bestSize = tail;
      bestId = id;
    }
    id++;
  }
  const area = w * h;
  if (bestId < 0 || bestSize < 0.08 * area || bestSize > 0.97 * area) return null;

  // Si la zone claire occupe la majeure partie du bord, c'est le fond qui est clair : abandon.
  let border = 0;
  let borderHits = 0;
  for (let x = 0; x < w; x++) {
    for (const y of [0, h - 1]) {
      border++;
      if (label[y * w + x] === bestId) borderHits++;
    }
  }
  for (let y = 1; y < h - 1; y++) {
    for (const x of [0, w - 1]) {
      border++;
      if (label[y * w + x] === bestId) borderHits++;
    }
  }
  if (borderHits / border > 0.5) return null;

  // Coins : points extrêmes selon x+y et x−y.
  let tl = null;
  let tr = null;
  let br = null;
  let bl = null;
  let minS = Infinity;
  let maxS = -Infinity;
  let minD = Infinity;
  let maxD = -Infinity;
  for (let p = 0; p < label.length; p++) {
    if (label[p] !== bestId) continue;
    const x = p % w;
    const y = (p - x) / w;
    const s = x + y;
    const dd = x - y;
    if (s < minS) { minS = s; tl = [x, y]; }
    if (s > maxS) { maxS = s; br = [x + 1, y + 1]; }
    if (dd > maxD) { maxD = dd; tr = [x + 1, y]; }
    if (dd < minD) { minD = dd; bl = [x, y + 1]; }
  }
  const sx = img.width / w;
  const sy = img.height / h;
  return [tl, tr, br, bl].map(([x, y]) => ({ x: x * sx, y: y * sy }));
}

// Homographie qui envoie src[i] sur dst[i] (4 points). Renvoie 9 coefficients.
export function solveHomography(src, dst) {
  const A = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i];
    const { x: u, y: v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  // Élimination de Gauss avec pivot partiel.
  for (let col = 0; col < 8; col++) {
    let piv = col;
    for (let r = col + 1; r < 8; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
    if (Math.abs(A[piv][col]) < 1e-12) throw new Error('Coins invalides');
    [A[col], A[piv]] = [A[piv], A[col]];
    for (let r = 0; r < 8; r++) {
      if (r === col) continue;
      const f = A[r][col] / A[col][col];
      if (!f) continue;
      for (let c = col; c < 9; c++) A[r][c] -= f * A[col][c];
    }
  }
  const h = A.map((row, i) => row[8] / row[i]);
  h.push(1);
  return h;
}

export function applyHomography(H, x, y) {
  const d = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / d, (H[3] * x + H[4] * y + H[5]) / d];
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// Taille de la page redressée, d'après la longueur des bords choisis.
export function outputSize(corners, maxSide = MAX_SIDE) {
  const [tl, tr, br, bl] = corners;
  const w = Math.max(dist(tl, tr), dist(bl, br));
  const h = Math.max(dist(tl, bl), dist(tr, br));
  const s = Math.min(1, maxSide / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * s)), height: Math.max(1, Math.round(h * s)) };
}

// Redresse le quadrilatère « corners » de l'image en un rectangle outW × outH.
export function warpPerspective(img, corners, outW, outH) {
  const rect = [
    { x: 0, y: 0 },
    { x: outW, y: 0 },
    { x: outW, y: outH },
    { x: 0, y: outH },
  ];
  const H = solveHomography(rect, corners);
  const out = makeImage(outW, outH);
  const src = img.data;
  const dst = out.data;
  const W = img.width;
  const Hh = img.height;
  let o = 0;
  for (let y = 0; y < outH; y++) {
    const yc = y + 0.5;
    for (let x = 0; x < outW; x++) {
      const xc = x + 0.5;
      const dn = H[6] * xc + H[7] * yc + H[8];
      let sx = (H[0] * xc + H[1] * yc + H[2]) / dn - 0.5;
      let sy = (H[3] * xc + H[4] * yc + H[5]) / dn - 0.5;
      if (sx < 0) sx = 0;
      if (sy < 0) sy = 0;
      if (sx > W - 1) sx = W - 1;
      if (sy > Hh - 1) sy = Hh - 1;
      const x0 = sx | 0;
      const y0 = sy | 0;
      const x1 = x0 < W - 1 ? x0 + 1 : x0;
      const y1 = y0 < Hh - 1 ? y0 + 1 : y0;
      const fx = sx - x0;
      const fy = sy - y0;
      const a = (y0 * W + x0) * 4;
      const b = (y0 * W + x1) * 4;
      const c = (y1 * W + x0) * 4;
      const d = (y1 * W + x1) * 4;
      for (let ch = 0; ch < 3; ch++) {
        const top = src[a + ch] + (src[b + ch] - src[a + ch]) * fx;
        const bot = src[c + ch] + (src[d + ch] - src[c + ch]) * fx;
        dst[o + ch] = top + (bot - top) * fy;
      }
      dst[o + 3] = 255;
      o += 4;
    }
  }
  return out;
}

// Carte d'éclairage : luminosité du papier estimée par blocs, puis lissée.
function illuminationMap(img) {
  const { width: W, height: H, data: d } = img;
  const bs = Math.max(8, Math.ceil(Math.max(W, H) / 40));
  const gw = Math.ceil(W / bs);
  const gh = Math.ceil(H / bs);
  let grid = new Float32Array(gw * gh);
  const samples = [];
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      samples.length = 0;
      const x0 = gx * bs;
      const y0 = gy * bs;
      const x1 = Math.min(W, x0 + bs);
      const y1 = Math.min(H, y0 + bs);
      const step = Math.max(1, Math.floor((x1 - x0) / 8));
      for (let y = y0; y < y1; y += step) {
        for (let x = x0; x < x1; x += step) {
          const k = (y * W + x) * 4;
          samples.push(lum(d[k], d[k + 1], d[k + 2]));
        }
      }
      samples.sort((a, b) => a - b);
      grid[gy * gw + gx] = samples[Math.floor(samples.length * 0.9)] ?? 255;
    }
  }
  // Le papier le plus clair sert de référence ; les zones sombres (photo d'identité)
  // ne doivent pas être éclaircies à l'excès.
  const sorted = Float32Array.from(grid).sort();
  const paper = sorted[Math.floor(sorted.length * 0.95)] || 255;
  for (let i = 0; i < grid.length; i++) grid[i] = Math.max(grid[i], paper * 0.6);
  for (let pass = 0; pass < 2; pass++) {
    const next = new Float32Array(grid.length);
    for (let gy = 0; gy < gh; gy++) {
      for (let gx = 0; gx < gw; gx++) {
        let s = 0;
        let n = 0;
        for (let j = -1; j <= 1; j++) {
          for (let i = -1; i <= 1; i++) {
            const xx = gx + i;
            const yy = gy + j;
            if (xx >= 0 && yy >= 0 && xx < gw && yy < gh) {
              s += grid[yy * gw + xx];
              n++;
            }
          }
        }
        next[gy * gw + gx] = s / n;
      }
    }
    grid = next;
  }
  return { grid, gw, gh, bs };
}

function sampleGrid(map, x, y) {
  const { grid, gw, gh, bs } = map;
  let gx = x / bs - 0.5;
  let gy = y / bs - 0.5;
  if (gx < 0) gx = 0;
  if (gy < 0) gy = 0;
  if (gx > gw - 1) gx = gw - 1;
  if (gy > gh - 1) gy = gh - 1;
  const x0 = gx | 0;
  const y0 = gy | 0;
  const x1 = Math.min(gw - 1, x0 + 1);
  const y1 = Math.min(gh - 1, y0 + 1);
  const fx = gx - x0;
  const fy = gy - y0;
  const top = grid[y0 * gw + x0] + (grid[y0 * gw + x1] - grid[y0 * gw + x0]) * fx;
  const bot = grid[y1 * gw + x0] + (grid[y1 * gw + x1] - grid[y1 * gw + x0]) * fx;
  return top + (bot - top) * fy;
}

export const MODES = ['document', 'gris', 'nb', 'original'];

// Améliore la page : fond blanc uniforme (ombres retirées), contraste, ou noir et blanc.
export function enhance(img, mode = 'document') {
  const out = makeImage(img.width, img.height);
  const src = img.data;
  const dst = out.data;
  if (mode === 'original') {
    dst.set(src);
    return out;
  }
  const map = illuminationMap(img);
  const { width: W, height: H } = img;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const k = (y * W + x) * 4;
      const f = 255 / Math.max(1, sampleGrid(map, x + 0.5, y + 0.5));
      const r = src[k] * f;
      const g = src[k + 1] * f;
      const b = src[k + 2] * f;
      if (mode === 'document') {
        // Niveaux : noirs plus profonds, blancs purs, couleurs conservées.
        dst[k] = clamp255((r - 28) * 1.18);
        dst[k + 1] = clamp255((g - 28) * 1.18);
        dst[k + 2] = clamp255((b - 28) * 1.18);
      } else {
        const l = lum(r, g, b);
        const v = mode === 'nb' ? clamp255(((l - 150) * 255) / 60) : clamp255((l - 32) * 1.2);
        dst[k] = v;
        dst[k + 1] = v;
        dst[k + 2] = v;
      }
      dst[k + 3] = 255;
    }
  }
  return out;
}

// PDF minimal : une page par image JPEG, sans perte de qualité (le JPEG est inséré tel quel).
export function buildPdf(pages) {
  const enc = new TextEncoder();
  const chunks = [];
  const offsets = [];
  let length = 0;
  const push = (data) => {
    const bytes = typeof data === 'string' ? enc.encode(data) : data;
    chunks.push(bytes);
    length += bytes.length;
  };
  const startObj = (n) => {
    offsets[n] = length;
    push(`${n} 0 obj\n`);
  };
  push('%PDF-1.4\n');
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // marque « fichier binaire »
  const n = pages.length;
  const pageIds = pages.map((_, i) => 3 + i * 3);
  startObj(1);
  push('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  startObj(2);
  push(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${n} >>\nendobj\n`);
  pages.forEach((p, i) => {
    const pageId = pageIds[i];
    const pw = p.width <= p.height ? 595.28 : 841.89;
    const ph = (pw * p.height) / p.width;
    const W = pw.toFixed(2);
    const Hh = ph.toFixed(2);
    startObj(pageId);
    push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${Hh}] /Resources << /XObject << /Im${i} ${pageId + 2} 0 R >> >> /Contents ${pageId + 1} 0 R >>\nendobj\n`,
    );
    const content = `q ${W} 0 0 ${Hh} 0 0 cm /Im${i} Do Q`;
    startObj(pageId + 1);
    push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`);
    startObj(pageId + 2);
    push(
      `<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`,
    );
    push(p.jpeg);
    push('\nendstream\nendobj\n');
  });
  const size = 3 + n * 3;
  const xref = length;
  let table = `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let i = 1; i < size; i++) table += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  push(table);
  push(`trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(length);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}
