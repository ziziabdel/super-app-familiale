// Espace Maison : Wi-Fi lu sur l'étiquette de la box (code QR, puis texte), code QR affiché
// pour les invités, codes d'accès réservés aux parents, appareil et garantie, deux logements,
// import d'une quittance de loyer.
// Lancer : node tests/e2e-maison.cjs
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PORT = 8771;
const BASE = `http://127.0.0.1:${PORT}/`;
const SHOTS = path.join(__dirname, 'screenshots');
const PW = 'Ma-fille-adore-les-crepes';
const WIFI = { ssid: 'Livebox-1A2B', password: 'x7Kq9pLm2wTz', security: 'WPA', hidden: false };

function textPdf(lines) {
  const content = 'BT /F1 18 Tf 60 760 Td 24 TL ' + lines.map((l) => `(${l}) Tj T*`).join(' ') + ' ET';
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ];
  let out = '%PDF-1.4\n';
  const offs = [];
  objs.forEach((o, i) => {
    offs.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const x = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

// Photo d'une étiquette de box posée de biais, avec ou sans code QR.
async function labelPhoto(browser, inner) {
  const p = await browser.newPage({ viewport: { width: 1000, height: 1300 } });
  await p.setContent(`<body style="margin:0;height:100vh;background:radial-gradient(circle at 40% 30%,#6b6b6b,#2b2b2b);display:grid;place-items:center">
    <div style="width:640px;background:#fbfbf8;border-radius:18px;padding:36px;transform:rotate(-5deg);font:28px/1.45 sans-serif;color:#111;box-shadow:0 18px 40px rgba(0,0,0,.45)">${inner}</div></body>`);
  const buf = await p.screenshot({ type: 'jpeg', quality: 88 });
  await p.close();
  return buf;
}

(async () => {
  const { serve } = await import('./serve.mjs');
  const { qrSvg, wifiString } = await import('../js/home.js');
  const server = await serve(PORT);
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch();

  const qrBox = await qrSvg(wifiString(WIFI));
  const withQR = await labelPhoto(browser, `<div style="display:flex;gap:28px;align-items:center"><div style="width:260px">${qrBox}</div>
    <div><b style="font-size:34px">Livebox 6</b><br>Wi-Fi : scannez-moi<br><small>S/N 4A12-778</small></div></div>`);
  const textOnly = await labelPhoto(browser, `<b style="font-size:34px">Freebox Pop</b><br>SSID : Freebox-AB12CD<br>Clé WPA : frb-4xk9-22mm<br><small>Ne communiquez pas cette clé</small>`);
  const otherQR = await labelPhoto(browser, `<div style="width:300px">${await qrSvg('https://exemple.fr/assistance')}</div><div>Assistance en ligne</div>`);
  fs.writeFileSync(path.join(SHOTS, 'photo-etiquette-box.jpg'), withQR);

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const LEPTONICA = /^Error in \w+: /;
  page.on('console', (m) => m.type() === 'error' && !LEPTONICA.test(m.text()) && errors.push(m.text()));
  page.on('dialog', (d) => d.accept());
  const step = (msg) => console.log(`✓ ${msg}`);
  const shot = (name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  const save = () => page.getByRole('button', { name: 'Enregistrer', exact: true }).click();

  try {
    await page.goto(BASE);
    await page.getByRole('link', { name: 'Créer un nouveau coffre' }).click();
    await page.getByLabel('Nom du foyer').fill('Famille Zizi');
    await page.getByLabel('Votre prénom').fill('Karim');
    await page.locator('input[name="pw"]').fill(PW);
    await page.getByLabel('Confirmez le mot de passe').fill(PW);
    await page.getByRole('button', { name: 'Créer le coffre' }).click();
    await page.getByRole('heading', { name: 'Accueil', exact: true }).waitFor({ timeout: 20000 });
    await page.goto(`${BASE}#/foyer/membre/new`);
    await page.getByLabel('Prénom et nom').fill('Yanis');
    await page.getByLabel('Lien de parenté').selectOption('fils');
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByRole('heading', { name: 'Foyer' }).waitFor();

    // Accueil → tuile « Maison » : un premier logement est créé.
    await page.goto(`${BASE}#/`);
    await page.getByRole('link', { name: /Maison/ }).click();
    await page.getByRole('heading', { name: 'Maison' }).waitFor();
    await page.getByText('Résidence principale', { exact: true }).waitFor();
    await shot('50-maison-vide');
    step('espace Maison ouvert, logement « Résidence principale » créé');

    // Wi-Fi : photo de l'étiquette de la box → code QR lu → champs remplis.
    await page.getByRole('link', { name: 'Wi-Fi' }).click();
    await page.getByLabel('Scanner l’étiquette de la box').setInputFiles({ name: 'etiquette.jpg', mimeType: 'image/jpeg', buffer: withQR });
    await page.getByText('Réseau « Livebox-1A2B » lu sur le code QR, mot de passe compris').waitFor({ timeout: 20000 });
    assert.equal(await page.locator('[name="x-ssid"]').inputValue(), WIFI.ssid);
    assert.equal(await page.locator('[name="x-password"]').inputValue(), WIFI.password);
    assert.equal(await page.locator('[name="x-password"]').getAttribute('type'), 'password');
    assert.equal(await page.locator('[name="visibility"]').inputValue(), 'g-all');
    await shot('51-wifi-etiquette-lue');
    step('étiquette de la box photographiée de biais : réseau et mot de passe lus sur le code QR ; visible par tout le foyer');
    await save();
    await page.getByRole('button', { name: 'Afficher le code QR' }).waitFor();

    // Mot de passe masqué, affichable.
    const secret = page.locator('[data-secret="password"]');
    assert.equal(await secret.innerText(), '•••••••');
    await page.getByRole('button', { name: 'Afficher mot de passe' }).click();
    assert.equal(await secret.innerText(), WIFI.password);
    await page.getByRole('button', { name: 'Afficher mot de passe' }).click();
    assert.equal(await secret.innerText(), '•••••••');
    step('fiche Wi-Fi : mot de passe masqué, œil pour l’afficher');

    // Code QR pour les invités : relu avec jsQR, il redonne exactement le réseau.
    await page.getByRole('button', { name: 'Afficher le code QR' }).click();
    const dlg = page.getByRole('dialog', { name: 'Code QR du Wi-Fi' });
    await dlg.locator('.qr-code svg').waitFor();
    await shot('52-wifi-code-qr');
    const decoded = await page.evaluate(async () => {
      const { default: jsQR } = await import('./vendor/qr/jsqr.js');
      const svgEl = document.querySelector('.qr-code svg');
      const url = URL.createObjectURL(new Blob([svgEl.outerHTML], { type: 'image/svg+xml' }));
      const img = new Image();
      img.src = url;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = c.height = 600;
      const ctx = c.getContext('2d');
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, 0, 0, 600, 600);
      URL.revokeObjectURL(url);
      return jsQR(ctx.getImageData(0, 0, 600, 600).data, 600, 600)?.data ?? null;
    });
    assert.equal(decoded, wifiString(WIFI));
    assert.match(await dlg.innerText(), /Livebox-1A2B[\s\S]*x7Kq9pLm2wTz/);
    await dlg.getByRole('button', { name: 'Fermer' }).click();
    assert.equal(await page.locator('.qr-view').count(), 0);
    step(`code QR affiché en plein écran et relu : « ${decoded} »`);

    // Étiquette sans code QR : nom du réseau et clé lus dans le texte (à vérifier).
    await page.goto(`${BASE}#/maison/new?type=wifi`);
    await page.getByLabel('Choisir une photo de l’étiquette').setInputFiles({ name: 'freebox.jpg', mimeType: 'image/jpeg', buffer: textOnly });
    await page.getByText(/Lu dans le texte de l’étiquette/).waitFor({ timeout: 90000 });
    assert.equal(await page.locator('[name="x-ssid"]').inputValue(), 'Freebox-AB12CD');
    const pwRead = await page.locator('[name="x-password"]').inputValue();
    assert.ok(pwRead.length >= 10, `clé lue trop courte : ${pwRead}`);
    await shot('53-wifi-etiquette-texte');
    step(`étiquette sans code QR : réseau lu dans le texte, clé « ${pwRead} » (à vérifier, l’app le dit)`);

    // Un code QR qui n'est pas du Wi-Fi.
    await page.getByLabel('Choisir une photo de l’étiquette').setInputFiles({ name: 'autre.jpg', mimeType: 'image/jpeg', buffer: otherQR });
    await page.getByText(/Ce code QR n’est pas un code Wi-Fi/).waitFor({ timeout: 20000 });
    step('code QR d’un autre type : refusé avec explication');

    // Code d'accès : réservé aux parents, masqué.
    await page.goto(`${BASE}#/module/maison`);
    await page.getByRole('link', { name: 'Code d’accès' }).click();
    assert.equal(await page.locator('[name="visibility"]').inputValue(), 'g-parents');
    await page.getByLabel('Type de code').selectOption('digicode');
    await page.locator('[name="x-code"]').fill('4821B');
    await page.getByLabel('Où ? (facultatif)').fill('Porte du hall B');
    await save();
    await page.getByRole('heading', { name: 'Porte du hall B' }).waitFor();
    assert.equal(await page.locator('[data-secret="code"]').innerText(), '•••••••');
    await page.getByRole('button', { name: 'Afficher code' }).click();
    assert.equal(await page.locator('[data-secret="code"]').innerText(), '4821B');
    step('digicode enregistré : visible par les parents, masqué par défaut');

    // Appareil et garantie : « +2 ans » calcule la fin de garantie.
    await page.goto(`${BASE}#/module/maison`);
    await page.getByRole('link', { name: 'Appareil' }).click();
    await page.getByLabel('Appareil', { exact: true }).fill('Lave-linge');
    await page.getByLabel('Marque et modèle').fill('Bosch WAN28');
    await page.getByLabel('Date d’achat').fill('2025-03-10');
    await page.getByRole('button', { name: '+2 ans après l’achat' }).click();
    assert.equal(await page.getByLabel('Fin de garantie').inputValue(), '2027-03-10');
    await save();
    await page.getByRole('heading', { name: 'Lave-linge' }).waitFor();
    assert.match(await page.locator(".detail").innerText(), /Fin de garantie\s+10 mars 2027/);
    step('lave-linge : fin de garantie calculée (+2 ans), rappel d’échéance');

    // Liste de l'espace Maison.
    await page.goto(`${BASE}#/module/maison`);
    for (const t of ['Wi-Fi', 'Codes d’accès', 'Appareils et garanties']) await page.getByRole('heading', { name: new RegExp(t) }).waitFor();
    assert.ok(!(await page.locator('.content').innerText()).includes('4821B'), 'code affiché en clair dans la liste');
    await shot('54-maison-liste');
    await page.locator('.home-card', { hasText: 'Livebox-1A2B' }).getByRole('button', { name: 'Code QR' }).click();
    await page.getByRole('dialog', { name: 'Code QR du Wi-Fi' }).getByRole('button', { name: 'Fermer' }).click();
    step('liste par rubriques, bouton « Code QR » directement sur la carte Wi-Fi');

    // Deuxième logement.
    await page.getByRole('link', { name: /ajouter un logement/ }).click();
    await page.getByPlaceholder('Ex. : Maison de vacances').fill('Maison de vacances');
    await page.getByRole('button', { name: 'Ajouter le logement' }).click();
    await page.getByText('Rien d’enregistré pour « Maison de vacances »').waitFor();
    await page.getByRole('link', { name: 'Wi-Fi' }).click();
    assert.equal(await page.locator('[name="homeId"] option:checked').innerText(), 'Maison de vacances');
    await page.locator('[name="x-ssid"]').fill('Vacances-Wifi');
    await page.locator('[name="x-password"]').fill('soleil2025');
    await save();
    await page.getByRole('button', { name: 'Afficher le code QR' }).waitFor();
    await page.goto(`${BASE}#/module/maison`);
    await page.getByRole('button', { name: 'Résidence principale' }).click();
    assert.equal(await page.locator('.home-card').count(), 3);
    await page.getByRole('button', { name: 'Maison de vacances' }).click();
    assert.equal(await page.locator('.home-card').count(), 1);
    await shot('55-maison-deux-logements');
    step('deux logements : chacun ses éléments, choix par pastilles');

    // Import d'une quittance de loyer → espace Maison, logement choisi.
    await page.goto(`${BASE}#/import`);
    await page.getByLabel('Choisir des photos ou des PDF').setInputFiles([
      { name: 'quittance-septembre.pdf', mimeType: 'application/pdf', buffer: textPdf(['QUITTANCE DE LOYER', 'Mois de septembre 2025', 'Bailleur : SCI Les Tilleuls', 'Locataire : M. ZIZI Karim', 'Loyer 720,00 EUR', 'Fait a Lyon, le 01/10/2025']) },
    ]);
    await page.getByRole('button', { name: /Valider et enregistrer 1 document/ }).waitFor({ timeout: 60000 });
    const card = page.locator('.imp-card', { hasText: 'quittance-septembre.pdf' });
    assert.equal(await card.locator('[data-f="type"]').inputValue(), 'quittance');
    assert.equal(await card.locator('[data-f="issueDate"]').inputValue(), '2025-10-01');
    await card.locator('[data-f="homeId"]').selectOption({ label: 'Résidence principale' });
    assert.equal(await card.locator('[data-f="ownerId"]').count(), 0);
    await page.getByRole('button', { name: /Valider et enregistrer 1 document/ }).click();
    await page.getByRole('heading', { name: 'Maison' }).waitFor();
    await page.getByRole('button', { name: 'Résidence principale' }).click();
    await page.getByRole('heading', { name: /Documents du logement/ }).waitFor();
    await page.locator('.home-card', { hasText: 'Quittance de loyer' }).waitFor();
    step('quittance importée : reconnue, rangée dans Maison › Résidence principale');

    // Recherche : le nom du réseau oui, le mot de passe ou le code non.
    await page.goto(`${BASE}#/`);
    await page.locator('#search').fill('livebox');
    await page.locator('#search-results .home-card', { hasText: 'Livebox-1A2B' }).waitFor();
    await page.locator('#search').fill('4821B');
    await page.getByText('Aucun document trouvé.').waitFor();
    await page.locator('#search').fill('x7Kq9');
    await page.getByText('Aucun document trouvé.').waitFor();
    step('recherche : trouve le réseau, jamais par le mot de passe ou le code');

    // Ce que verra un enfant : le Wi-Fi, pas le digicode.
    await page.goto(`${BASE}#/foyer`);
    await page.getByLabel('Voir en tant que').selectOption({ label: 'Yanis' });
    const seen = await page.locator('.content').innerText();
    assert.ok(seen.includes('Livebox-1A2B'), 'Yanis devrait voir le Wi-Fi');
    assert.ok(!seen.includes('Porte du hall B'), 'Yanis ne devrait pas voir le digicode');
    step('Yanis (enfant) verra le Wi-Fi mais pas le digicode');

    // Suppression d'un logement non vide refusée.
    await page.goto(`${BASE}#/maison/logements`);
    await page.locator('.home-form', { has: page.locator('input[value="Maison de vacances"]') }).getByRole('button', { name: 'Supprimer' }).click();
    await page.getByText(/contient 1 élément/).waitFor();
    step('un logement qui contient des éléments ne peut pas être supprimé');

    assert.deepEqual(errors, [], `erreurs JavaScript : ${errors.join(' | ')}`);
    step('aucune erreur JavaScript');
    console.log('\nTous les tests de l’espace Maison sont passés.');
  } catch (err) {
    await page.screenshot({ path: path.join(SHOTS, 'echec-maison.png'), fullPage: true }).catch(() => {});
    console.error('ÉCHEC :', err.message);
    if (errors.length) console.error('Erreurs console :', errors);
    process.exitCode = 1;
  } finally {
    await browser.close();
    server.close();
  }
})();
