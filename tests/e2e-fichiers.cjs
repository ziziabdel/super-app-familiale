// Import et récupération de fichiers : ajout direct depuis la fiche, visionneuse,
// « Enregistrer » via la feuille de partage (téléphone) et « Télécharger » (ordinateur).
// Lancer : node tests/e2e-fichiers.cjs
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PORT = 8767;
const BASE = `http://127.0.0.1:${PORT}/`;
const SHOTS = path.join(__dirname, 'screenshots');
const PW = 'Ma-fille-adore-les-crepes';

async function createVault(page) {
  await page.goto(BASE);
  await page.getByRole('link', { name: 'Créer un nouveau coffre' }).click();
  await page.getByLabel('Nom du foyer').fill('Famille Test');
  await page.getByLabel('Votre prénom').fill('Karim');
  await page.getByLabel('Mot de passe maître').fill(PW);
  await page.getByLabel('Confirmez le mot de passe').fill(PW);
  await page.getByRole('button', { name: 'Créer le coffre' }).click();
  await page.getByLabel("J'ai noté ma clé de secours en lieu sûr").check({ timeout: 20000 });
  await page.getByRole('button', { name: 'Accéder à mon coffre' }).click();
  await page.goto(`${BASE}#/doc/new?module=identite`);
  await page.getByLabel('Type de document').selectOption('passeport');
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await page.getByRole('heading', { name: 'Passeport' }).waitFor();
}

(async () => {
  const { serve } = await import('./serve.mjs');
  const server = await serve(PORT);
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch();
  const photo = path.join(SHOTS, 'photo-page1.jpg');
  const photoMaker = await browser.newPage({ viewport: { width: 600, height: 800 } });
  await photoMaker.setContent('<body style="margin:0;background:linear-gradient(#2d6a5a,#c9a463)"><h1 style="color:#fff;font:60px sans-serif;padding:40px">Photo</h1></body>');
  await photoMaker.screenshot({ path: photo, type: 'jpeg' });
  await photoMaker.close();
  const docx = { name: 'contrat.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from('PK faux document Word') };
  const errors = [];
  const step = (msg) => console.log(`✓ ${msg}`);

  try {
    // ---- Téléphone : écran tactile, feuille de partage disponible ----
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
    await phone.addInitScript(() => {
      window.__shared = [];
      navigator.canShare = (data) => Array.isArray(data?.files) && data.files.length > 0;
      navigator.share = async (data) => {
        window.__shared.push(data.files.map((f) => ({ name: f.name, type: f.type, size: f.size })));
      };
    });
    const page = await phone.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await createVault(page);

    await page.locator('#add-files').setInputFiles([{ name: 'photo-page1.jpg', mimeType: 'image/jpeg', buffer: fs.readFileSync(photo) }, docx]);
    await page.getByText('2 fichiers ajoutés.').waitFor({ timeout: 15000 });
    await page.locator('.file-thumb img').waitFor();
    await page.getByText('contrat.docx').waitFor();
    step('photo et document Word ajoutés directement depuis la fiche');

    await page.screenshot({ path: path.join(SHOTS, '20-fichiers-telephone.png') });
    await page.locator('.file-thumb').click();
    await page.getByRole('dialog', { name: /photo-page1/ }).waitFor();
    await page.screenshot({ path: path.join(SHOTS, '21-visionneuse.png') });
    await page.getByRole('dialog').getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByRole('button', { name: 'Fermer' }).click();
    assert.equal(await page.locator('.viewer').count(), 0);
    step('visionneuse : agrandir, enregistrer, fermer');

    await page.locator('[data-share]').last().click();
    await page.getByRole('button', { name: /Tout enregistrer \(2 fichiers\)/ }).click();
    const shared = await page.evaluate(() => window.__shared);
    assert.equal(shared.length, 3);
    assert.equal(shared[0][0].type, 'image/jpeg');
    assert.equal(shared[1][0].name, 'contrat.docx');
    assert.equal(shared[2].length, 2);
    step('« Enregistrer » ouvre la feuille de partage du téléphone (photo, document, tout)');

    // Les fichiers sont toujours là après verrouillage et réouverture.
    await page.getByRole('button', { name: 'Verrouiller le coffre' }).click();
    await page.getByLabel('Mot de passe maître').fill(PW);
    await page.getByRole('button', { name: 'Déverrouiller' }).click();
    await page.getByRole('heading', { name: 'Accueil', exact: true }).waitFor({ timeout: 20000 });
    await page.goto(`${BASE}#/module/identite`);
    await page.getByRole('link', { name: /Passeport/ }).click();
    await page.getByText('contrat.docx').waitFor({ timeout: 15000 });
    step('fichiers toujours présents après verrouillage');

    const tooBig = { name: 'enorme.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(26 * 1024 * 1024) };
    await page.locator('#add-files').setInputFiles(tooBig);
    await page.getByText('« enorme.pdf » dépasse 25 Mo.').waitFor();
    step('fichier trop lourd refusé avec un message clair');
    await phone.close();

    // ---- Ordinateur : bouton Télécharger classique ----
    const desk = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
    const dpage = await desk.newPage();
    dpage.on('pageerror', (e) => errors.push(e.message));
    await createVault(dpage);
    await dpage.locator('#add-files').setInputFiles([docx]);
    await dpage.getByText('1 fichier ajouté.').waitFor({ timeout: 15000 });
    const [download] = await Promise.all([dpage.waitForEvent('download'), dpage.getByRole('link', { name: 'Télécharger' }).click()]);
    assert.equal(download.suggestedFilename(), 'contrat.docx');
    assert.equal(fs.readFileSync(await download.path()).toString(), 'PK faux document Word');
    await dpage.screenshot({ path: path.join(SHOTS, '22-fichiers-ordinateur.png') });
    step('ordinateur : téléchargement du fichier d’origine, intact');
    await desk.close();

    assert.deepEqual(errors, [], `erreurs JavaScript : ${errors.join(' | ')}`);
    step('aucune erreur JavaScript');
    console.log('\nTous les tests des fichiers sont passés.');
  } catch (err) {
    console.error('ÉCHEC :', err.message);
    if (errors.length) console.error('Erreurs console :', errors);
    process.exitCode = 1;
  } finally {
    await browser.close();
    server.close();
  }
})();
