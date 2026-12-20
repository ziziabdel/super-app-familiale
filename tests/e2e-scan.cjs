// Test du scanner dans un vrai navigateur : photo de biais avec ombre → page redressée → PDF.
// Lancer : node tests/e2e-scan.cjs   (captures dans tests/screenshots/)
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PORT = 8766;
const BASE = `http://127.0.0.1:${PORT}/`;
const SHOTS = path.join(__dirname, 'screenshots');
const PW = 'Ma-fille-adore-les-crepes';

// Fabrique une « photo » : feuille inclinée, en perspective, avec une ombre, sur une table sombre.
async function makePhoto(browser, file, { tilt, title }) {
  const p = await browser.newPage({ viewport: { width: 900, height: 1200 } });
  const lines = Array.from({ length: 14 }, (_, i) => `<p style="margin:0 0 10px;height:12px;background:#333;width:${60 + ((i * 37) % 35)}%"></p>`).join('');
  await p.setContent(`<html><body style="margin:0;height:100vh;background:radial-gradient(circle at 30% 20%,#5a4632,#2a2018);display:grid;place-items:center;perspective:1400px">
    <div style="width:560px;height:780px;background:#f7f5f0;padding:50px;box-sizing:border-box;transform:rotateX(14deg) rotate(${tilt}deg);font:bold 30px sans-serif;color:#222;position:relative;box-shadow:0 20px 40px rgba(0,0,0,.5)">
      <div style="margin-bottom:28px">${title}</div>${lines}
      <div style="position:absolute;inset:0;background:linear-gradient(110deg,rgba(0,0,0,.38),rgba(0,0,0,0) 60%)"></div>
    </div></body></html>`);
  await p.screenshot({ path: file, type: 'jpeg', quality: 90 });
  await p.close();
}

(async () => {
  const { serve } = await import('./serve.mjs');
  const server = await serve(PORT);
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch();
  const photo1 = path.join(SHOTS, 'photo-page1.jpg');
  const photo2 = path.join(SHOTS, 'photo-page2.jpg');
  await makePhoto(browser, photo1, { tilt: -6, title: 'ATTESTATION' });
  await makePhoto(browser, photo2, { tilt: 4, title: 'PAGE 2' });

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('dialog', (d) => d.accept());
  const shot = (name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  const step = (msg) => console.log(`✓ ${msg}`);

  try {
    await page.goto(BASE);
    await page.getByRole('link', { name: 'Créer un nouveau coffre' }).click();
    await page.getByLabel('Nom du foyer').fill('Famille Test');
    await page.getByLabel('Votre prénom').fill('Karim');
    await page.locator('input[name="pw"]').fill(PW);
    await page.getByLabel('Confirmez le mot de passe').fill(PW);
    await page.getByRole('button', { name: 'Créer le coffre' }).click();
    await page.getByRole('heading', { name: 'Accueil', exact: true }).waitFor({ timeout: 20000 });

    await page.goto(`${BASE}#/doc/new?module=identite`);
    await page.getByLabel('Type de document').selectOption('autre');
    await page.getByLabel('Intitulé (facultatif)').fill('Attestation scannée');
    await page.getByRole('button', { name: 'Scanner le document' }).click();
    await page.getByRole('dialog', { name: 'Scanner un document' }).waitFor();
    await shot('10-scanner-accueil');

    // Page 1 : photo de biais, bords détectés automatiquement
    let t0 = Date.now();
    await page.locator('.scanner input[capture]').setInputFiles(photo1);
    await page.getByText('Bords détectés automatiquement').waitFor({ timeout: 15000 });
    await shot('11-scanner-bords');
    step(`bords détectés automatiquement (${Date.now() - t0} ms)`);
    t0 = Date.now();
    await page.getByRole('button', { name: 'Suivant' }).click();
    await page.locator('.scan-page').waitFor({ timeout: 30000 });
    const ms = Date.now() - t0;
    await shot('12-scanner-rendu-document');
    const size = await page.locator('.scan-page').evaluate((c) => [c.width, c.height]);
    assert.ok(size[1] > size[0], 'la page redressée devrait être en portrait');
    // Le rendu doit avoir un fond blanc : on mesure la luminosité du coin haut-gauche (zone ombrée au départ).
    const corner = await page.locator('.scan-page').evaluate((c) => {
      const d = c.getContext('2d').getImageData(Math.round(c.width * 0.05), Math.round(c.height * 0.5), 10, 10).data;
      let s = 0;
      for (let i = 0; i < d.length; i += 4) s += d[i];
      return s / (d.length / 4);
    });
    assert.ok(corner > 225, `ombre mal retirée (luminosité ${corner.toFixed(0)})`);
    step(`page redressée ${size[0]}×${size[1]} px, ombre retirée (traitement ${ms} ms)`);
    await page.getByRole('radio', { name: 'Noir et blanc' }).click();
    await page.getByRole('radio', { name: 'Noir et blanc', checked: true }).waitFor();
    await shot('13-scanner-rendu-nb');
    await page.getByRole('radio', { name: 'Document' }).click();
    await page.getByRole('radio', { name: 'Document', checked: true }).waitFor();
    await page.getByRole('button', { name: 'Valider la page' }).click();
    await page.getByText('Pages scannées').waitFor();
    step('rendus Document / Noir et blanc, page validée');

    // Page 2 : import d'une image, ajustement manuel « Toute l'image » puis détection auto
    await page.locator('.scanner input:not([capture])').setInputFiles(photo2);
    await page.getByRole('button', { name: "Toute l'image" }).click();
    await page.getByRole('button', { name: 'Détection auto' }).click();
    await page.getByRole('button', { name: 'Suivant' }).click();
    await page.locator('.scan-page').waitFor({ timeout: 30000 });
    await page.getByRole('button', { name: 'Tourner à droite' }).click();
    await page.getByRole('button', { name: 'Tourner à gauche' }).click();
    await page.getByRole('button', { name: 'Valider la page' }).click();
    await shot('14-scanner-pages');
    await page.getByRole('button', { name: 'Terminer (2 pages)' }).click();
    await page.locator('.scan-item', { hasText: '2 pages' }).waitFor();
    assert.ok(await page.locator('.scan-item').getByText(/scan-.*\.pdf/).isVisible());
    await shot('15-formulaire-scan');
    step('2 pages regroupées en un PDF dans le formulaire');

    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByRole('heading', { name: 'Attestation scannée' }).waitFor();
    const openLink = page.getByRole('link', { name: 'Ouvrir' });
    await openLink.waitFor({ timeout: 15000 });
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name: 'Télécharger' }).click(),
    ]);
    const buf = fs.readFileSync(await download.path());
    const text = buf.toString('latin1');
    const pdfInfo = { start: text.slice(0, 8), pages: (text.match(/\/Type \/Page /g) || []).length, size: buf.length };
    assert.match(download.suggestedFilename(), /^scan-.*\.pdf$/);
    assert.equal(pdfInfo.start, '%PDF-1.4');
    assert.equal(pdfInfo.pages, 2);
    await shot('16-document-pdf');
    step(`PDF chiffré puis relu : 2 pages, ${(pdfInfo.size / 1024).toFixed(0)} Ko`);

    // Viseur en direct : fausse caméra (un canvas filme la photo de biais ; elle bouge, puis s'immobilise).
    const fakeCam = async (src, { moveMs = 1500, deny = false } = {}) =>
      page.evaluate(
        ({ src, moveMs, deny }) => {
          navigator.mediaDevices.getUserMedia = async () => {
            if (deny) throw new DOMException('refus', 'NotAllowedError');
            const img = new Image();
            img.src = src;
            await img.decode();
            const c = document.createElement('canvas');
            c.width = 1080;
            c.height = 1440;
            const ctx = c.getContext('2d');
            const t0 = performance.now();
            const draw = () => {
              const t = performance.now() - t0;
              const dx = t < moveMs ? Math.sin(t / 90) * 60 : 0;
              ctx.fillStyle = '#2a2018';
              ctx.fillRect(0, 0, c.width, c.height);
              ctx.drawImage(img, dx, 0, c.width, c.height);
              window.__camTimer = setTimeout(draw, 40);
            };
            clearTimeout(window.__camTimer);
            draw();
            return c.captureStream(25);
          };
        },
        { src, moveMs, deny },
      );
    const photoURL = `data:image/jpeg;base64,${fs.readFileSync(photo1).toString('base64')}`;
    await page.goto(`${BASE}#/doc/new?module=identite`);
    await page.getByLabel('Type de document').selectOption('autre');
    await page.getByRole('button', { name: 'Scanner le document' }).click();
    await fakeCam(photoURL, { moveMs: 2500 });
    await page.evaluate(() => localStorage.removeItem('scan-auto'));
    t0 = Date.now();
    await page.getByRole('button', { name: 'Scanner avec la caméra' }).click();
    await page.locator('.cam-quad.on').waitFor({ timeout: 10000 });
    step(`viseur : cadre affiché sur les bords du document pendant la visée (${Date.now() - t0} ms)`);
    await page.waitForTimeout(300);
    await shot('17-scanner-viseur');
    await page.getByText('Bords détectés automatiquement').waitFor({ timeout: 15000 });
    const liveMs = Date.now() - t0;
    assert.ok(liveMs > 2500, `prise automatique trop tôt, pendant que ça bougeait (${liveMs} ms)`);
    const pts = await page.locator('.scan-quad polygon').getAttribute('points');
    const svgBox = await page.locator('.scan-quad').getAttribute('viewBox');
    const [, , vbw, vbh] = svgBox.split(' ').map(Number);
    const xy = pts.trim().split(' ').map((p) => p.split(',').map(Number));
    // Les coins ne sont pas ceux « par défaut » (6 % du bord) : le document a été trouvé.
    const share = Math.abs(xy.reduce((a, [x, y], i) => { const [nx, ny] = xy[(i + 1) % 4]; return a + x * ny - nx * y; }, 0)) / 2 / (vbw * vbh);
    assert.ok(share > 0.25 && share < 0.8, `surface du document inattendue : ${share.toFixed(2)}`);
    await shot('18-scanner-viseur-pris');
    step(`photo prise toute seule une fois immobile (${liveMs} ms), bords repris pour l’ajustement (${Math.round(share * 100)} % de l’image)`);
    await page.getByRole('button', { name: 'Suivant' }).click();
    await page.locator('.scan-page').waitFor({ timeout: 30000 });
    const liveSize = await page.locator('.scan-page').evaluate((c) => [c.width, c.height]);
    assert.ok(liveSize[1] > liveSize[0], 'page en portrait');
    await page.getByRole('button', { name: 'Valider la page' }).click();
    await page.getByText('Pages scannées').waitFor();

    // Prise auto désactivée : rien ne se prend tout seul, le déclencheur le fait.
    await fakeCam(photoURL, { moveMs: 0 });
    await page.getByRole('button', { name: 'Ajouter une page' }).click();
    await page.locator('.cam-quad.on').waitFor({ timeout: 10000 });
    await page.getByLabel('Prise auto').uncheck();
    await page.waitForTimeout(2500);
    assert.equal(await page.locator('.cam-video').count(), 1, 'photo prise alors que la prise auto est coupée');
    await page.getByText('Document bien cadré : prenez la photo.').waitFor();
    await page.getByRole('button', { name: 'Prendre la photo' }).click();
    await page.getByText('Bords détectés automatiquement').waitFor({ timeout: 15000 });
    assert.equal(await page.evaluate(() => localStorage.getItem('scan-auto')), '0');
    await page.getByRole('button', { name: '‹ Retour' }).click();
    step('prise auto coupée (choix retenu) : photo au déclencheur');

    // Caméra refusée : message clair, puis l'appareil photo du téléphone prend le relais.
    await fakeCam(photoURL, { deny: true });
    await page.getByRole('button', { name: 'Ajouter une page' }).click();
    await page.getByText(/Accès à la caméra refusé/).waitFor();
    await shot('19-scanner-camera-refusee');
    await page.getByRole('button', { name: '‹ Retour' }).click();
    await page.locator('label.btn.primary', { hasText: 'Ajouter une page' }).locator('input[capture]').waitFor({ state: 'attached' });
    assert.equal(await page.locator('.cam-video').count(), 0);
    const tracks = await page.evaluate(() => document.querySelectorAll('video').length);
    assert.equal(tracks, 0);
    step('caméra refusée : explication, puis appareil photo du téléphone proposé');
    await page.evaluate(() => localStorage.removeItem('scan-auto'));
    await page.getByRole('button', { name: 'Annuler' }).click();

    // Un scan d'une seule page reste une image affichée directement
    await page.goto(`${BASE}#/doc/new?module=identite`);
    await page.getByRole('button', { name: 'Scanner le document' }).click();
    await page.locator('.scanner input[capture]').setInputFiles(photo1);
    await page.getByRole('button', { name: 'Suivant' }).click();
    await page.locator('.scan-page').waitFor({ timeout: 30000 });
    await page.getByRole('button', { name: 'Valider la page' }).click();
    await page.getByRole('button', { name: 'Terminer (1 page)' }).click();
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.locator('.file-slot img').waitFor({ timeout: 15000 });
    step('scan d’une page enregistré en image JPEG');

    assert.deepEqual(errors, [], `erreurs dans la console : ${errors.join(' | ')}`);
    step('aucune erreur JavaScript');
    console.log('\nTous les tests du scanner sont passés.');
  } catch (err) {
    await shot('echec-scan').catch(() => {});
    console.error('ÉCHEC :', err.message);
    if (errors.length) console.error('Erreurs console :', errors);
    process.exitCode = 1;
  } finally {
    await browser.close();
    server.close();
  }
})();
