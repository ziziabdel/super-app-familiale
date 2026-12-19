// Reconnaissance automatique : un faux passeport photographié de biais passe par le
// scanner, l'app lit la bande MRZ sur l'appareil, propose « Passeport » et pré-remplit
// le formulaire après validation. Puis un permis importé en photo (mots-clés et dates).
// Lancer : node tests/e2e-reconnaissance.cjs
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PORT = 8768;
const BASE = `http://127.0.0.1:${PORT}/`;
const SHOTS = path.join(__dirname, 'screenshots');
const PW = 'Ma-fille-adore-les-crepes';

// Chiffre de contrôle OACI 9303.
function cd(s) {
  const v = (c) => (c >= '0' && c <= '9' ? +c : c >= 'A' && c <= 'Z' ? c.charCodeAt(0) - 55 : 0);
  return String([...s].reduce((sum, c, i) => sum + v(c) * [7, 3, 1][i % 3], 0) % 10);
}
function passportMRZ() {
  const l1 = 'P<FRAMARTIN<<ANNA<CLAIRE'.padEnd(44, '<');
  const num = '18AB12345';
  const opt = '<'.repeat(14);
  const body = `${num}${cd(num)}FRA900215${cd('900215')}F320614${cd('320614')}${opt}${cd(opt)}`;
  const composite = cd(body.slice(0, 10) + body.slice(13, 20) + body.slice(21, 43));
  return [l1, body + composite];
}

async function photo(browser, file, html, size = { width: 900, height: 1200 }) {
  const p = await browser.newPage({ viewport: size });
  await p.setContent(html);
  await p.screenshot({ path: file, type: 'jpeg', quality: 92 });
  await p.close();
}

(async () => {
  const { serve } = await import('./serve.mjs');
  const server = await serve(PORT);
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch();
  const [m1, m2] = passportMRZ();
  const passport = path.join(SHOTS, 'photo-passeport.jpg');
  await photo(
    browser,
    passport,
    `<body style="margin:0;height:100vh;background:#2a2018;display:grid;place-items:center">
      <div style="width:760px;height:540px;background:#f3efe6;transform:rotate(-3deg);padding:28px;box-sizing:border-box;font-family:sans-serif;color:#222;position:relative">
        <div style="font-weight:bold;font-size:26px">RÉPUBLIQUE FRANÇAISE · PASSEPORT / PASSPORT</div>
        <div style="display:flex;gap:24px;margin-top:20px"><div style="width:150px;height:190px;background:#bbb"></div>
        <div style="font-size:20px;line-height:1.7">Nom : MARTIN<br>Prénoms : Anna, Claire<br>Date de délivrance : 15/06/2022<br>Date d'expiration : 14/06/2032</div></div>
        <div style="position:absolute;left:24px;bottom:30px;font:22.5px/1.5 'DejaVu Sans Mono',monospace;letter-spacing:0.5px">${m1.replace(/</g, '&lt;')}<br>${m2.replace(/</g, '&lt;')}</div>
      </div></body>`,
  );
  const permis = path.join(SHOTS, 'photo-permis.jpg');
  await photo(
    browser,
    permis,
    `<body style="margin:0;background:#fff;font:28px/1.6 sans-serif;padding:50px;color:#111">
      <div style="font-weight:bold;font-size:40px">PERMIS DE CONDUIRE</div>
      <div>1. BENALI</div><div>2. KARIM</div><div>3. 12.03.1985 PARIS</div>
      <div>4a. 05.07.2019 &nbsp; 4c. PRÉFECTURE DU RHÔNE</div><div>4b. 05.07.2034</div><div>5. 190775300123</div></body>`,
    { width: 1000, height: 640 },
  );

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const LEPTONICA = /^Error in \w+: |Image too small to scale|Line cannot be recognized/; // diagnostics internes de Tesseract, sans effet
  page.on('console', (m) => m.type() === 'error' && !LEPTONICA.test(m.text()) && errors.push(m.text()));
  page.on('dialog', (d) => d.accept());
  const step = (msg) => console.log(`✓ ${msg}`);

  try {
    await page.goto(BASE);
    await page.getByRole('link', { name: 'Créer un nouveau coffre' }).click();
    await page.getByLabel('Nom du foyer').fill('Famille Martin');
    await page.getByLabel('Votre prénom').fill('Karim');
    await page.locator('input[name="pw"]').fill(PW);
    await page.getByLabel('Confirmez le mot de passe').fill(PW);
    await page.getByRole('button', { name: 'Créer le coffre' }).click();
    await page.getByRole('heading', { name: 'Accueil', exact: true }).waitFor({ timeout: 20000 });
    await page.goto(`${BASE}#/foyer/membre/new`);
    await page.getByLabel('Prénom').fill('Anna');
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByRole('heading', { name: 'Foyer' }).waitFor();

    // Passeport : saisie manuelle → Scanner → photo → validation de la page → lecture automatique.
    await page.goto(`${BASE}#/module/identite`);
    await page.getByRole('link', { name: 'Ou saisir un document à la main' }).click();
    await page.getByRole('button', { name: 'Scanner le document' }).click();
    await page.locator('.scanner input[capture]').setInputFiles(passport);
    await page.locator('.scan-page, .scan-quad').first().waitFor({ timeout: 30000 });
    if (await page.locator('.scan-quad').isVisible()) await page.getByRole('button', { name: 'Suivant' }).click();
    await page.getByRole('button', { name: 'Valider la page' }).click({ timeout: 30000 });
    await page.getByRole('button', { name: 'Terminer (1 page)' }).click();
    await page.getByText('Lecture du document…').waitFor();
    const t0 = Date.now();
    await page.getByText('On dirait :').waitFor({ timeout: 60000 });
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    await page.screenshot({ path: path.join(SHOTS, '30-reconnaissance-proposition.png') });
    const box = page.locator('#suggest');
    assert.match(await box.innerText(), /Passeport/);
    assert.match(await box.innerText(), /Lecture sûre/);
    assert.match(await box.innerText(), /Anna/);
    assert.match(await box.innerText(), /18AB12345/);
    assert.match(await box.innerText(), /14 juin 2032/);
    step(`passeport reconnu par la bande MRZ, lecture sûre (${secs} s)`);

    await page.getByRole('button', { name: 'Valider et remplir' }).click();
    await page.getByText('Informations pré-remplies').waitFor();
    assert.equal(await page.getByLabel('Type de document').inputValue(), 'passeport');
    assert.equal(await page.getByLabel('Numéro').inputValue(), '18AB12345');
    assert.equal(await page.getByLabel("Date d'expiration").inputValue(), '2032-06-14');
    assert.equal(await page.getByLabel('Date de délivrance').inputValue(), '2022-06-15');
    const owner = await page.getByLabel('Personne concernée').evaluate((s) => s.options[s.selectedIndex].text);
    assert.equal(owner, 'Anna');
    await page.screenshot({ path: path.join(SHOTS, '31-reconnaissance-rempli.png'), fullPage: true });
    step('formulaire pré-rempli : type, titulaire, numéro, dates');

    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByRole('heading', { name: 'Passeport' }).waitFor();
    assert.match(await page.locator('.detail').innerText(), /Anna/);
    step('document enregistré après validation');

    // Permis : photo importée, mots-clés + champs 4a / 4b.
    await page.goto(`${BASE}#/doc/new?module=identite`);
    await page.getByLabel(/Ou ajouter des photos ou des fichiers/).setInputFiles(permis);
    await page.getByText('On dirait :').waitFor({ timeout: 60000 });
    assert.match(await box.innerText(), /Permis de conduire/);
    assert.match(await box.innerText(), /À vérifier/);
    assert.match(await box.innerText(), /juillet 2034/);
    await page.getByRole('button', { name: 'Valider et remplir' }).click();
    assert.equal(await page.getByLabel('Type de document').inputValue(), 'permis');
    assert.equal(await page.getByLabel("Date d'expiration").inputValue(), '2034-07-05');
    const owner2 = await page.getByLabel('Personne concernée').evaluate((s) => s.options[s.selectedIndex].text);
    assert.equal(owner2, 'Karim');
    step('permis reconnu par ses mots-clés, dates 4a / 4b et titulaire');

    // Option désactivée dans les Réglages : plus de lecture.
    await page.goto(`${BASE}#/reglages`);
    await page.getByLabel(/Lire automatiquement les documents/).uncheck();
    await page.getByRole('button', { name: 'Enregistrer' }).first().click();
    await page.goto(`${BASE}#/doc/new?module=identite`);
    await page.getByLabel(/Ou ajouter des photos ou des fichiers/).setInputFiles(permis);
    await page.waitForTimeout(1500);
    assert.equal(await box.isHidden(), true);
    step('réglage respecté : lecture désactivée');

    assert.deepEqual(errors, [], `erreurs JavaScript : ${errors.join(' | ')}`);
    step('aucune erreur JavaScript');
    console.log('\nTous les tests de reconnaissance sont passés.');
  } catch (err) {
    await page.screenshot({ path: path.join(SHOTS, 'echec-reconnaissance.png') }).catch(() => {});
    console.error('ÉCHEC :', err.message);
    if (errors.length) console.error('Erreurs console :', errors);
    process.exitCode = 1;
  } finally {
    await browser.close();
    server.close();
  }
})();
