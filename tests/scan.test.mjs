import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  makeImage,
  detectCorners,
  solveHomography,
  applyHomography,
  warpPerspective,
  outputSize,
  enhance,
  buildPdf,
} from '../js/scan.js';

function inQuad(px, py, q) {
  // point dans un quadrilatère convexe (sens horaire)
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    if ((b.x - a.x) * (py - a.y) - (b.y - a.y) * (px - a.x) < 0) return false;
  }
  return true;
}

function paperOnTable(w, h, quad) {
  const img = makeImage(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = (y * w + x) * 4;
      const v = inQuad(x + 0.5, y + 0.5, quad) ? 235 : 45;
      img.data[k] = v;
      img.data[k + 1] = v;
      img.data[k + 2] = v;
      img.data[k + 3] = 255;
    }
  }
  return img;
}

test('homographie : les 4 coins sont respectés', () => {
  const src = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }, { x: 0, y: 50 }];
  const dst = [{ x: 10, y: 5 }, { x: 120, y: 15 }, { x: 110, y: 90 }, { x: 5, y: 70 }];
  const H = solveHomography(src, dst);
  src.forEach((p, i) => {
    const [u, v] = applyHomography(H, p.x, p.y);
    assert.ok(Math.abs(u - dst[i].x) < 1e-6 && Math.abs(v - dst[i].y) < 1e-6);
  });
});

test('détection : retrouve les coins d’une feuille inclinée', () => {
  const quad = [{ x: 120, y: 60 }, { x: 520, y: 90 }, { x: 490, y: 640 }, { x: 90, y: 610 }];
  const img = paperOnTable(640, 720, quad);
  const found = detectCorners(img);
  assert.ok(found, 'aucun document détecté');
  found.forEach((p, i) => {
    const err = Math.hypot(p.x - quad[i].x, p.y - quad[i].y);
    assert.ok(err < 12, `coin ${i} trop loin : ${err.toFixed(1)} px`);
  });
});

test('détection : renonce quand tout est clair', () => {
  const img = paperOnTable(200, 200, [{ x: -10, y: -10 }, { x: 210, y: -10 }, { x: 210, y: 210 }, { x: -10, y: 210 }]);
  assert.equal(detectCorners(img), null);
});

test('redressement : un rectangle reste identique', () => {
  const img = makeImage(60, 40);
  for (let i = 0; i < img.data.length; i += 4) {
    const p = i / 4;
    img.data[i] = (p % 60) * 4;
    img.data[i + 1] = Math.floor(p / 60) * 6;
    img.data[i + 2] = 100;
    img.data[i + 3] = 255;
  }
  const corners = [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }];
  const { width, height } = outputSize(corners);
  assert.deepEqual([width, height], [60, 40]);
  const out = warpPerspective(img, corners, width, height);
  let maxDiff = 0;
  for (let i = 0; i < img.data.length; i++) maxDiff = Math.max(maxDiff, Math.abs(out.data[i] - img.data[i]));
  assert.ok(maxDiff <= 1, `écart ${maxDiff}`);
});

test('redressement : la feuille inclinée devient une page blanche', () => {
  const quad = [{ x: 120, y: 60 }, { x: 520, y: 90 }, { x: 490, y: 640 }, { x: 90, y: 610 }];
  const img = paperOnTable(640, 720, quad);
  const { width, height } = outputSize(quad);
  const out = warpPerspective(img, quad, width, height);
  let dark = 0;
  for (let i = 0; i < out.data.length; i += 4) if (out.data[i] < 200) dark++;
  assert.ok(dark / (width * height) < 0.01, 'du fond sombre reste dans la page');
});

test('amélioration : une ombre est effacée, le texte reste noir', () => {
  const W = 400;
  const H = 300;
  const img = makeImage(W, H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const k = (y * W + x) * 4;
      const light = 140 + (100 * x) / W; // ombre forte à gauche
      const text = y > 140 && y < 150 && x % 20 < 10; // une ligne de « texte »
      const v = text ? light * 0.3 : light;
      img.data[k] = v;
      img.data[k + 1] = v;
      img.data[k + 2] = v;
      img.data[k + 3] = 255;
    }
  }
  for (const mode of ['document', 'gris', 'nb']) {
    const out = enhance(img, mode);
    const at = (x, y) => out.data[(y * W + x) * 4];
    assert.ok(at(10, 50) > 235 && at(390, 50) > 235, `${mode} : fond pas assez blanc (${at(10, 50)}, ${at(390, 50)})`);
    assert.ok(at(5, 145) < 60, `${mode} : texte pas assez noir (${at(5, 145)})`);
  }
  assert.deepEqual(enhance(img, 'original').data, img.data);
});

test('PDF : structure valide et index exact', () => {
  const fakeJpeg = new Uint8Array([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9]);
  const pdf = buildPdf([
    { jpeg: fakeJpeg, width: 100, height: 141 },
    { jpeg: fakeJpeg, width: 200, height: 100 },
  ]);
  const text = Buffer.from(pdf).toString('latin1');
  assert.ok(text.startsWith('%PDF-1.4'));
  assert.ok(text.trimEnd().endsWith('%%EOF'));
  assert.equal(text.match(/\/Type \/Page /g).length, 2);
  const startxref = Number(text.match(/startxref\n(\d+)/)[1]);
  assert.ok(text.slice(startxref).startsWith('xref'));
  const entries = [...text.slice(startxref).matchAll(/(\d{10}) 00000 n /g)].map((m) => Number(m[1]));
  entries.forEach((off, i) => assert.ok(text.slice(off).startsWith(`${i + 1} 0 obj`), `objet ${i + 1} mal indexé`));
});
