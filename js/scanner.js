// Écran du scanner : viseur en direct (bords détectés pendant la visée, prise automatique)
// ou photo → ajustement des bords → rendu → pages → JPEG ou PDF.
import { detectCorners, buildPdf, warpPerspective, enhance, outputSize, MAX_SIDE } from './scan.js';
import { todayISO } from './dates.js';

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const MODE_LABELS = { document: 'Document', gris: 'Gris', nb: 'Noir et blanc', original: 'Original' };
const JPEG_QUALITY = 0.9;

// ---------- Calculs dans un Web Worker (repli sur le fil principal) ----------

let worker;
let seq = 0;
const pending = new Map();

function direct(cmd, payload) {
  if (cmd === 'warp') {
    const { width, height } = outputSize(payload.corners, MAX_SIDE);
    return warpPerspective(payload.img, payload.corners, width, height);
  }
  return enhance(payload.img, payload.mode);
}

function getWorker() {
  if (worker === undefined) {
    try {
      worker = new Worker(new URL('./scan-worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = (e) => {
        const job = pending.get(e.data.id);
        if (!job) return;
        pending.delete(e.data.id);
        if (e.data.error) job.reject(new Error(e.data.error));
        else job.resolve(e.data.img);
      };
      worker.onerror = () => {
        worker = null;
        for (const [id, job] of pending) {
          pending.delete(id);
          try {
            job.resolve(direct(job.cmd, job.payload));
          } catch (err) {
            job.reject(err);
          }
        }
      };
    } catch {
      worker = null;
    }
  }
  return worker;
}

function run(cmd, payload) {
  const w = getWorker();
  if (!w) return new Promise((resolve) => setTimeout(() => resolve(direct(cmd, payload)), 30));
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject, cmd, payload });
    w.postMessage({ id, cmd, ...payload });
  });
}

// ---------- Outils image ----------

async function loadImage(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => createImageBitmap(file));
  const s = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * s);
  canvas.height = Math.round(bmp.height * s);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close?.();
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return { img: { width: data.width, height: data.height, data: data.data }, canvas };
}

function imageToCanvas(img, rotation = 0) {
  const base = document.createElement('canvas');
  base.width = img.width;
  base.height = img.height;
  base.getContext('2d').putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
  if (!rotation) return base;
  const turned = document.createElement('canvas');
  const swap = rotation % 180 !== 0;
  turned.width = swap ? img.height : img.width;
  turned.height = swap ? img.width : img.height;
  const ctx = turned.getContext('2d');
  ctx.translate(turned.width / 2, turned.height / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.drawImage(base, -img.width / 2, -img.height / 2);
  return turned;
}

function previewOf(canvas, maxSide = 1400) {
  const s = Math.min(1, maxSide / Math.max(canvas.width, canvas.height));
  const p = document.createElement('canvas');
  p.width = Math.round(canvas.width * s);
  p.height = Math.round(canvas.height * s);
  p.getContext('2d').drawImage(canvas, 0, 0, p.width, p.height);
  return p;
}

const toBlob = (canvas, type, q) => new Promise((resolve) => canvas.toBlob(resolve, type, q));

const DEFAULT_CORNERS = [
  { x: 0.06, y: 0.06 },
  { x: 0.94, y: 0.06 },
  { x: 0.94, y: 0.94 },
  { x: 0.06, y: 0.94 },
];

const ICON_CAMERA =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';

// ---------- Viseur en direct ----------

// Caméra en direct possible (https, navigateur récent) ? Sinon : appareil photo du téléphone.
const liveCamera = () => !!navigator.mediaDevices?.getUserMedia && window.isSecureContext !== false;

const LIVE_SIDE = 480; // taille de l'image analysée à chaque instant (rapide)
const STABLE_FRAMES = 7; // ~1 s sans bouger avant la prise automatique
const AUTO_KEY = 'scan-auto';

function quadArea(q) {
  let a = 0;
  for (let i = 0; i < 4; i++) {
    const p = q[i];
    const n = q[(i + 1) % 4];
    a += p.x * n.y - n.x * p.y;
  }
  return Math.abs(a) / 2;
}

function isConvex(q) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    const c = q[(i + 2) % 4];
    const z = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(z) < 1e-9) return false;
    if (sign && Math.sign(z) !== sign) return false;
    sign = Math.sign(z);
  }
  return true;
}

// Bords du document dans une image vidéo, en coordonnées 0–1 ; null si rien de crédible.
export function liveQuad(img) {
  const found = detectCorners(img);
  if (!found) return null;
  const q = found.map((p) => ({ x: p.x / img.width, y: p.y / img.height }));
  const a = quadArea(q);
  if (a < 0.12 || a > 0.97 || !isConvex(q)) return null;
  return q;
}

// Déplacement maximal d'un coin entre deux images (0–1).
export function quadMove(a, b) {
  return Math.max(...a.map((p, i) => Math.hypot(p.x - b[i].x, p.y - b[i].y)));
}

// ---------- Écran ----------

export function openScanner({ onDone, toast }) {
  const root = document.createElement('div');
  root.className = 'scanner';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', 'Scanner un document');
  document.body.appendChild(root);
  document.body.classList.add('no-scroll');

  const st = { pages: [], current: null, busy: false, cam: null, liveFailed: false };
  let autoShot = true;
  try {
    autoShot = localStorage.getItem(AUTO_KEY) !== '0';
  } catch {}

  function stopCam() {
    const cam = st.cam;
    if (!cam) return;
    st.cam = null;
    clearTimeout(cam.timer);
    cam.stream?.getTracks().forEach((t) => t.stop());
    document.removeEventListener('visibilitychange', cam.onHide);
  }

  function close() {
    stopCam();
    for (const p of st.pages) URL.revokeObjectURL(p.url);
    root.remove();
    document.body.classList.remove('no-scroll');
  }

  function frame(title, body, footer, { back } = {}) {
    stopCam(); // tout changement d'écran éteint la caméra
    st.busy = false; // chaque nouvel écran repart d'un état libre
    root.innerHTML = `
      <header class="scan-top">
        <button class="scan-link" data-s="${back ? 'back' : 'cancel'}">${back ? '‹ Retour' : 'Annuler'}</button>
        <h2>${esc(title)}</h2>
        <span class="scan-count">${st.pages.length ? `${st.pages.length} page${st.pages.length > 1 ? 's' : ''}` : ''}</span>
      </header>
      <div class="scan-body">${body}</div>
      ${footer ? `<footer class="scan-bottom">${footer}</footer>` : ''}
      <div class="scan-busy" hidden><div class="spinner" aria-hidden="true"></div><span>Traitement…</span></div>`;
  }

  function setBusy(on) {
    st.busy = on;
    root.querySelector('.scan-busy').hidden = !on;
  }

  // 1. Pages scannées + prise de photo
  function home() {
    const thumbs = st.pages
      .map(
        (p, i) => `<figure class="scan-thumb"><img src="${p.url}" alt="Page ${i + 1}"><figcaption>Page ${i + 1}</figcaption>
          <button class="scan-remove" data-s="remove" data-i="${i}" aria-label="Retirer la page ${i + 1}">×</button></figure>`,
      )
      .join('');
    const live = liveCamera() && !st.liveFailed;
    const nativeCam = (cls, label) =>
      `<label class="btn big ${cls}">${ICON_CAMERA}<span>${label}</span>
          <input type="file" accept="image/*" capture="environment" data-s="file" class="visually-hidden-input"></label>`;
    frame(
      st.pages.length ? 'Pages scannées' : 'Scanner un document',
      `
      ${st.pages.length ? `<div class="scan-thumbs">${thumbs}</div>` : `<ul class="scan-tips">
        <li>Posez le document à plat, sur une surface sombre et unie.</li>
        <li>Placez-vous bien au-dessus, dans un endroit bien éclairé.</li>
        ${live ? '<li>Visez : un cadre vert suit les bords du document. Ne bougez plus, la photo se prend toute seule.</li>' : ''}
        <li>L'app redresse la page et retire les ombres.</li>
      </ul>`}
      <div class="scan-actions">
        ${
          live
            ? `<button class="btn primary big" data-s="live">${ICON_CAMERA}<span>${st.pages.length ? 'Ajouter une page' : 'Scanner avec la caméra'}</span></button>
        ${nativeCam('ghost', 'Appareil photo du téléphone')}`
            : nativeCam('primary', st.pages.length ? 'Ajouter une page' : 'Prendre une photo')
        }
        <label class="btn big ghost">Importer une image
          <input type="file" accept="image/*" data-s="file" class="visually-hidden-input"></label>
      </div>`,
      st.pages.length
        ? `<button class="btn primary big" data-s="finish">Terminer (${st.pages.length} page${st.pages.length > 1 ? 's' : ''})</button>`
        : '',
    );
  }

  // 2. Ajustement des coins
  function adjust() {
    const c = st.current;
    const pw = c.preview.width;
    const ph = c.preview.height;
    const r = Math.max(pw, ph) * 0.035;
    frame(
      'Ajuster les bords',
      `
      <div class="scan-stage-wrap"><div class="scan-stage">
        <svg class="scan-quad" viewBox="0 0 ${pw} ${ph}" preserveAspectRatio="none" aria-label="Bords du document">
          <polygon class="quad-fill"></polygon>
          ${[0, 1, 2, 3].map((i) => `<circle class="quad-handle" data-h="${i}" r="${r}"></circle>`).join('')}
        </svg>
      </div></div>
      <p class="scan-hint">${c.autoFound ? 'Bords détectés automatiquement. Faites' : 'Bords non détectés : faites'} glisser les ronds sur les coins du document.</p>`,
      `<button class="btn ghost" data-s="full">Toute l'image</button>
       <button class="btn ghost" data-s="auto">Détection auto</button>
       <button class="btn primary" data-s="next">Suivant</button>`,
      { back: true },
    );
    const stage = root.querySelector('.scan-stage');
    stage.prepend(c.preview);
    const svg = root.querySelector('.scan-quad');
    const poly = svg.querySelector('polygon');
    const handles = [...svg.querySelectorAll('.quad-handle')];
    const draw = () => {
      poly.setAttribute('points', c.corners.map((p) => `${p.x * pw},${p.y * ph}`).join(' '));
      handles.forEach((h, i) => {
        h.setAttribute('cx', c.corners[i].x * pw);
        h.setAttribute('cy', c.corners[i].y * ph);
      });
    };
    draw();
    let drag = -1;
    svg.addEventListener('pointerdown', (e) => {
      const rect = svg.getBoundingClientRect();
      const px = (e.clientX - rect.left) / rect.width;
      const py = (e.clientY - rect.top) / rect.height;
      // Le coin le plus proche du doigt, même si on ne touche pas exactement le rond.
      let best = 0;
      let bestD = Infinity;
      c.corners.forEach((p, i) => {
        const d = Math.hypot((p.x - px) * rect.width, (p.y - py) * rect.height);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      });
      if (bestD > 70) return;
      drag = best;
      svg.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    svg.addEventListener('pointermove', (e) => {
      if (drag < 0) return;
      const rect = svg.getBoundingClientRect();
      c.corners[drag] = {
        x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
        y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
      };
      draw();
    });
    const stop = () => (drag = -1);
    svg.addEventListener('pointerup', stop);
    svg.addEventListener('pointercancel', stop);
    c.redraw = draw;
  }

  // 3. Rendu de la page redressée
  function result() {
    const c = st.current;
    frame(
      'Rendu',
      `<div class="scan-result"></div>
       <div class="scan-modes" role="radiogroup" aria-label="Rendu">${Object.entries(MODE_LABELS)
         .map(([m, label]) => `<button role="radio" aria-checked="${m === c.mode}" class="chip ${m === c.mode ? 'on' : ''}" data-s="mode" data-m="${m}">${label}</button>`)
         .join('')}</div>`,
      `<button class="btn ghost" data-s="rotate" data-r="-90" aria-label="Tourner à gauche">↺</button>
       <button class="btn ghost" data-s="rotate" data-r="90" aria-label="Tourner à droite">↻</button>
       <button class="btn primary" data-s="keep">Valider la page</button>`,
      { back: true },
    );
    const box = root.querySelector('.scan-result');
    c.shown = imageToCanvas(c.enhanced, c.rotation);
    c.shown.className = 'scan-page';
    box.appendChild(c.shown);
  }

  async function processWarp() {
    const c = st.current;
    setBusy(true);
    try {
      const corners = c.corners.map((p) => ({ x: p.x * c.img.width, y: p.y * c.img.height }));
      c.warped = await run('warp', { img: c.img, corners });
      c.enhanced = await run('enhance', { img: c.warped, mode: c.mode });
      c.step = 'result';
      result();
    } catch {
      toast('Ces coins ne forment pas un document valide. Réajustez-les.', 'error');
      setBusy(false);
    }
  }

  // 1 bis. Viseur en direct : la caméra filme, les bords du document sont suivis en continu.
  async function camera() {
    frame(
      'Visez le document',
      `<div class="cam">
        <video class="cam-video" playsinline muted autoplay></video>
        <svg class="cam-quad" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><polygon></polygon></svg>
        <div class="cam-flash"></div>
        <p class="cam-status" role="status">Ouverture de la caméra…</p>
      </div>`,
      `<label class="cam-auto"><input type="checkbox" data-s="autoshot" ${autoShot ? 'checked' : ''}><span>Prise auto</span></label>
       <button class="cam-shutter" data-s="shoot" aria-label="Prendre la photo" disabled></button>
       <label class="btn ghost cam-native">Appareil photo<input type="file" accept="image/*" capture="environment" data-s="file" class="visually-hidden-input"></label>`,
      { back: true },
    );
    const video = root.querySelector('.cam-video');
    const svg = root.querySelector('.cam-quad');
    const poly = svg.querySelector('polygon');
    const status = root.querySelector('.cam-status');
    const shutter = root.querySelector('.cam-shutter');
    const cam = { stream: null, timer: 0, quad: null, last: null, stable: 0, lost: 0, onHide: null };
    st.cam = cam;
    const say = (text, cls = '') => {
      status.textContent = text;
      status.className = `cam-status ${cls}`;
    };
    try {
      cam.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } },
      });
    } catch (err) {
      if (st.cam !== cam) return;
      st.liveFailed = true;
      const denied = err?.name === 'NotAllowedError' || err?.name === 'SecurityError';
      say(
        denied
          ? 'Accès à la caméra refusé. Autorisez-le dans les réglages du navigateur, ou touchez « Appareil photo ».'
          : 'Caméra indisponible sur cet appareil. Touchez « Appareil photo » pour prendre la photo.',
        'bad',
      );
      return;
    }
    if (st.cam !== cam) {
      cam.stream.getTracks().forEach((t) => t.stop());
      return;
    }
    cam.onHide = () => document.hidden && (st.current ? null : home());
    document.addEventListener('visibilitychange', cam.onHide);
    video.srcObject = cam.stream;
    await video.play().catch(() => {});
    const small = document.createElement('canvas');
    const sctx = small.getContext('2d', { willReadFrequently: true });

    const tick = () => {
      if (st.cam !== cam) return;
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (vw && vh) {
        shutter.disabled = false;
        svg.setAttribute('viewBox', `0 0 ${vw} ${vh}`);
        const k = LIVE_SIDE / Math.max(vw, vh);
        small.width = Math.round(vw * k);
        small.height = Math.round(vh * k);
        sctx.drawImage(video, 0, 0, small.width, small.height);
        const data = sctx.getImageData(0, 0, small.width, small.height);
        const q = liveQuad({ width: data.width, height: data.height, data: data.data });
        if (q) {
          cam.lost = 0;
          cam.stable = cam.last && quadMove(q, cam.last) < 0.02 ? cam.stable + 1 : 0;
          cam.last = q;
          // Lissage : le cadre suit le document sans trembler.
          cam.quad = cam.quad ? cam.quad.map((p, i) => ({ x: p.x * 0.4 + q[i].x * 0.6, y: p.y * 0.4 + q[i].y * 0.6 })) : q;
          poly.setAttribute('points', cam.quad.map((p) => `${p.x * vw},${p.y * vh}`).join(' '));
          const ready = cam.stable >= STABLE_FRAMES;
          svg.classList.add('on');
          svg.classList.toggle('stable', cam.stable >= 2);
          if (ready && autoShot) return shoot();
          say(cam.stable >= 2 ? (autoShot ? 'Ne bougez plus…' : 'Document bien cadré : prenez la photo.') : 'Document détecté. Tenez le téléphone immobile.', 'ok');
        } else if (++cam.lost > 3) {
          cam.quad = null;
          cam.last = null;
          cam.stable = 0;
          svg.classList.remove('on', 'stable');
          say('Cadrez tout le document, sur un fond plus sombre que lui.');
        }
      }
      cam.timer = setTimeout(tick, 110);
    };
    say('Cadrez tout le document, sur un fond plus sombre que lui.');
    tick();

    function shoot() {
      if (st.cam !== cam || !video.videoWidth) return;
      clearTimeout(cam.timer);
      root.querySelector('.cam-flash')?.classList.add('go');
      const k = Math.min(1, MAX_SIDE / Math.max(video.videoWidth, video.videoHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(video.videoWidth * k);
      canvas.height = Math.round(video.videoHeight * k);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const img = { width: data.width, height: data.height, data: data.data };
      const quad = liveQuad(img) ?? cam.quad;
      stopCam();
      useImage(img, canvas, quad);
    }
    cam.shoot = shoot;
  }

  function useImage(img, canvas, quad) {
    st.current = {
      img,
      preview: previewOf(canvas),
      autoCorners: quad ? quad.map((p) => ({ ...p })) : null,
      autoFound: !!quad,
      corners: quad ? quad.map((p) => ({ ...p })) : DEFAULT_CORNERS.map((p) => ({ ...p })),
      mode: 'document',
      rotation: 0,
      step: 'adjust',
    };
    st.current.preview.className = 'scan-photo';
    adjust();
  }

  async function onFile(file) {
    if (!file) return;
    setBusy(true);
    try {
      const { img, canvas } = await loadImage(file);
      const found = detectCorners(img);
      st.current = {
        img,
        preview: previewOf(canvas),
        autoCorners: found ? found.map((p) => ({ x: p.x / img.width, y: p.y / img.height })) : null,
        autoFound: !!found,
        corners: found ? found.map((p) => ({ x: p.x / img.width, y: p.y / img.height })) : DEFAULT_CORNERS.map((p) => ({ ...p })),
        mode: 'document',
        rotation: 0,
        step: 'adjust',
      };
      st.current.preview.className = 'scan-photo';
      adjust();
    } catch {
      toast("Impossible de lire cette image.", 'error');
      setBusy(false);
    }
  }

  async function keepPage() {
    const c = st.current;
    setBusy(true);
    const canvas = imageToCanvas(c.enhanced, c.rotation);
    const blob = await toBlob(canvas, 'image/jpeg', JPEG_QUALITY);
    st.pages.push({ blob, url: URL.createObjectURL(blob), width: canvas.width, height: canvas.height });
    st.current = null;
    home();
  }

  async function finish() {
    if (!st.pages.length) return;
    setBusy(true);
    const date = todayISO();
    let file;
    if (st.pages.length === 1) {
      file = new File([st.pages[0].blob], `scan-${date}.jpg`, { type: 'image/jpeg' });
    } else {
      const pages = [];
      for (const p of st.pages) pages.push({ jpeg: new Uint8Array(await p.blob.arrayBuffer()), width: p.width, height: p.height });
      file = new File([buildPdf(pages)], `scan-${date}.pdf`, { type: 'application/pdf' });
    }
    const count = st.pages.length;
    const images = st.pages.map((p) => p.blob);
    close();
    onDone({ file, pages: count, images });
  }

  root.addEventListener('change', (e) => {
    if (e.target.dataset.s === 'file') onFile(e.target.files[0]);
    if (e.target.dataset.s === 'autoshot') {
      autoShot = e.target.checked;
      try {
        localStorage.setItem(AUTO_KEY, autoShot ? '1' : '0');
      } catch {}
      if (st.cam) st.cam.stable = 0;
    }
  });

  root.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-s]');
    if (!el || st.busy || el.tagName === 'INPUT') return;
    const c = st.current;
    switch (el.dataset.s) {
      case 'cancel':
        if (!st.pages.length || confirm('Abandonner ce scan ?')) close();
        break;
      case 'back':
        if (c?.step === 'result') {
          c.step = 'adjust';
          adjust();
        } else {
          st.current = null;
          home();
        }
        break;
      case 'live':
        camera();
        break;
      case 'shoot':
        st.cam?.shoot?.();
        break;
      case 'remove':
        URL.revokeObjectURL(st.pages[Number(el.dataset.i)].url);
        st.pages.splice(Number(el.dataset.i), 1);
        home();
        break;
      case 'full':
        c.corners = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
        c.redraw();
        break;
      case 'auto':
        if (c.autoCorners) {
          c.corners = c.autoCorners.map((p) => ({ ...p }));
          c.redraw();
        } else toast('Bords introuvables automatiquement : placez les coins à la main.');
        break;
      case 'next':
        processWarp();
        break;
      case 'mode':
        if (el.dataset.m === c.mode) break;
        c.mode = el.dataset.m;
        setBusy(true);
        try {
          c.enhanced = await run('enhance', { img: c.warped, mode: c.mode });
        } catch {
          toast('Ce rendu a échoué.', 'error');
        }
        result();
        break;
      case 'rotate':
        c.rotation = (c.rotation + Number(el.dataset.r) + 360) % 360;
        result();
        break;
      case 'keep':
        keepPage();
        break;
      case 'finish':
        finish();
        break;
    }
  });

  home();
}
