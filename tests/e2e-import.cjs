// Import groupé : plusieurs fichiers d'un coup (photos, PDF texte, Word) + un scan,
// analyse automatique de chacun, correction d'un champ, enregistrement en une fois.
// Lancer : node tests/e2e-import.cjs
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PORT = 8769;
const BASE = `http://127.0.0.1:${PORT}/`;
const SHOTS = path.join(__dirname, 'screenshots');
const PW = 'Ma-fille-adore-les-crepes';

function cd(s) {
  const v = (c) => (c >= '0' && c <= '9' ? +c : c >= 'A' && c <= 'Z' ? c.charCodeAt(0) - 55 : 0);
  return String([...s].reduce((sum, c, i) => sum + v(c) * [7, 3, 1][i % 3], 0) % 10);
}
function passportMRZ(surname, given, num, birth, expiry) {
  const l1 = `P<FRA${surname}<<${given}`.padEnd(44, '<');
  const opt = '<'.repeat(14);
  const body = `${num}${cd(num)}FRA${birth}${cd(birth)}F${expiry}${cd(expiry)}${opt}${cd(opt)}`;
  return [l1, body + cd(body.slice(0, 10) + body.slice(13, 20) + body.slice(21, 43))];
}
const esc = (s) => s.replace(/</g, '&lt;');

// Petit PDF « numérique » avec du texte (police standard Helvetica).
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

async function shoot(browser, html, size) {
  const p = await browser.newPage({ viewport: size });
  await p.setContent(html);
  const buf = await p.screenshot({ type: 'jpeg', quality: 92 });
  await p.close();
  return buf;
}
const passportHTML = (m) => `<body style="margin:0;height:100vh;background:#2a2018;display:grid;place-items:center">
  <div style="width:760px;height:540px;background:#f3efe6;transform:rotate(-2deg);padding:28px;box-sizing:border-box;font-family:sans-serif;color:#222;position:relative">
    <div style="font-weight:bold;font-size:26px">RÉPUBLIQUE FRANÇAISE · PASSEPORT</div>
    <div style="position:absolute;left:24px;bottom:30px;font:22.5px/1.5 'DejaVu Sans Mono',monospace">${esc(m[0])}<br>${esc(m[1])}</div>
  </div></body>`;

(async () => {
  const { serve } = await import('./serve.mjs');
  const server = await serve(PORT);
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch();
  const passAnna = await shoot(browser, passportHTML(passportMRZ('MARTIN', 'ANNA', '18AB12345', '900215', '320614')), { width: 900, height: 1200 });
  const passKarim = await shoot(browser, passportHTML(passportMRZ('BENALI', 'KARIM', '21CD67890', '850312', '310901')), { width: 900, height: 1200 });
  fs.writeFileSync(path.join(SHOTS, 'photo-passeport-karim.jpg'), passKarim);
  const permis = await shoot(
    browser,
    `<body style="margin:0;background:#fff;font:28px/1.6 sans-serif;padding:50px;color:#111"><div style="font-weight:bold;font-size:40px">PERMIS DE CONDUIRE</div>
     <div>1. BENALI</div><div>2. KARIM</div><div>4a. 05.07.2019</div><div>4b. 05.07.2034</div><div>5. 190775300123</div></body>`,
    { width: 1000, height: 640 },
  );
  const files = [
    { name: 'passeport-anna.jpg', mimeType: 'image/jpeg', buffer: passAnna },
    { name: 'permis.jpg', mimeType: 'image/jpeg', buffer: permis },
    { name: 'avis-impot-2025.pdf', mimeType: 'application/pdf', buffer: textPdf(['DIRECTION GENERALE DES FINANCES PUBLIQUES', "AVIS D'IMPOT 2025", 'SUR LES REVENUS DE 2024']) },
    { name: 'contrat_location.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from('PK faux Word') },
  ];

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // Les diagnostics internes de Leptonica (bibliothèque d'image de Tesseract) du type
  // « Error in boxClipToRectangle: … » sont sans effet sur la lecture : on les ignore.
  const LEPTONICA = /^Error in \w+: /;
  page.on('console', (m) => m.type() === 'error' && !LEPTONICA.test(m.text()) && errors.push(m.text()));
  page.on('dialog', (d) => d.accept());
  const step = (msg) => console.log(`✓ ${msg}`);
  const card = (name) => page.locator('.imp-card', { hasText: name });

  try {
    await page.goto(BASE);
    await page.getByRole('link', { name: 'Créer un nouveau coffre' }).click();
    await page.getByLabel('Nom du foyer').fill('Famille Benali');
    await page.getByLabel('Votre prénom').fill('Karim');
    await page.locator('input[name="pw"]').fill(PW);
    await page.getByLabel('Confirmez le mot de passe').fill(PW);
    await page.getByRole('button', { name: 'Créer le coffre' }).click();
    await page.getByRole('heading', { name: 'Accueil', exact: true }).waitFor({ timeout: 20000 });
    await page.goto(`${BASE}#/foyer/membre/new`);
    await page.getByLabel('Prénom').fill('Anna');
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByRole('heading', { name: 'Foyer' }).waitFor();

    // Accueil → Importer
    await page.goto(`${BASE}#/`);
    await page.getByRole('link', { name: 'Importer' }).click();
    await page.getByRole('heading', { name: 'Ajoutez vos documents' }).waitFor();
    await page.screenshot({ path: path.join(SHOTS, '40-import-accueil.png') });
    const t0 = Date.now();
    await page.getByLabel('Choisir des photos ou des PDF').setInputFiles(files);
    await page.getByRole('button', { name: /Valider et enregistrer 4 documents/ }).waitFor({ timeout: 120000 });
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    await page.screenshot({ path: path.join(SHOTS, '41-import-a-valider.png'), fullPage: true });
    step(`4 fichiers importés d'un coup et analysés (${secs} s)`);

    const val = (name, f) => card(name).locator(`[data-f="${f}"]`).inputValue();
    assert.equal(await val('passeport-anna.jpg', 'type'), 'passeport');
    assert.equal(await card('passeport-anna.jpg').locator('[data-f="ownerId"] option:checked').innerText(), 'Anna');
    assert.equal(await val('passeport-anna.jpg', 'number'), '18AB12345');
    assert.equal(await val('passeport-anna.jpg', 'expiryDate'), '2032-06-14');
    assert.match(await card('passeport-anna.jpg').innerText(), /Lecture sûre/);
    step('passeport : type, titulaire (Anna), numéro et expiration');

    assert.equal(await val('permis.jpg', 'type'), 'permis');
    assert.equal(await val('permis.jpg', 'expiryDate'), '2034-07-05');
    step('permis : type et date de fin de validité');

    assert.equal(await val('avis-impot-2025.pdf', 'type'), 'autre');
    assert.equal(await val('avis-impot-2025.pdf', 'title'), 'Avis d’impôt');
    assert.match(await card('avis-impot-2025.pdf').innerText(), /Finances et impôts/);
    step('PDF numérique : texte lu directement, reconnu comme avis d’impôt');

    assert.equal(await val('contrat_location.docx', 'type'), 'autre');
    assert.equal(await val('contrat_location.docx', 'title'), 'contrat location');
    step('fichier Word : importé sans analyse, intitulé tiré du nom');

    // Voir le fichier avant de valider : pages du PDF, rappel des informations lues.
    await card('avis-impot-2025.pdf').getByRole('button', { name: 'Voir le fichier pour vérifier' }).click();
    const pdfView = page.getByRole('dialog', { name: 'avis-impot-2025.pdf' });
    await pdfView.locator('.viewer-pages img').first().waitFor({ timeout: 20000 });
    assert.match(await pdfView.locator('.viewer-summary').innerText(), /Autre document/);
    await pdfView.getByRole('button', { name: 'Fermer et corriger' }).click();
    assert.equal(await page.locator('.viewer').count(), 0);
    await card('contrat_location.docx').getByRole('button', { name: 'Voir le fichier pour vérifier' }).click();
    await page.getByRole('dialog').getByText('Pas d’aperçu pour ce type de fichier').waitFor();
    await page.getByRole('dialog').getByRole('button', { name: 'Fermer', exact: true }).click();
    step('voir le fichier avant validation : pages du PDF ; Word sans aperçu, expliqué');

    // Correction manuelle d'un champ avant validation.
    await card('permis.jpg').locator('[data-f="number"]').fill('PERMIS-123');
    await card('contrat_location.docx').getByRole('button', { name: /Retirer/ }).click();
    await page.getByRole('button', { name: /Valider et enregistrer 3 documents/ }).waitFor();

    // Scan depuis l'écran d'import : s'ajoute à la liste et est analysé.
    await page.getByRole('button', { name: 'Scanner un document' }).click();
    await page.locator('.scanner input[capture]').setInputFiles(path.join(SHOTS, 'photo-passeport-karim.jpg'));
    await page.getByRole('button', { name: 'Suivant' }).click();
    await page.getByRole('button', { name: 'Valider la page' }).click({ timeout: 30000 });
    await page.getByRole('button', { name: 'Terminer (1 page)' }).click();
    await page.getByRole('button', { name: /Valider et enregistrer 4 documents/ }).waitFor({ timeout: 60000 });
    const scanCard = page.locator('.imp-card', { hasText: 'scan-' });
    assert.equal(await scanCard.locator('[data-f="type"]').inputValue(), 'passeport');
    assert.equal(await scanCard.locator('[data-f="ownerId"] option:checked').innerText(), 'Karim');
    step('scan ajouté à la liste et reconnu (passeport de Karim)');

    await page.getByRole('button', { name: /Valider et enregistrer 4 documents/ }).click();
    await page.getByText('4 documents enregistrés.').waitFor({ timeout: 30000 });
    await page.getByRole('heading', { name: 'Identité et papiers' }).waitFor();
    const listText = await page.locator('.content').innerText();
    for (const t of ['Passeport', 'Permis de conduire', 'Avis d’impôt']) assert.ok(listText.includes(t), `manque ${t}`);
    await page.screenshot({ path: path.join(SHOTS, '42-import-enregistre.png') });
    await page.getByRole('link', { name: /Permis de conduire/ }).click();
    assert.match(await page.locator('.detail').innerText(), /PERMIS-123/);
    await page.locator('.file-thumb img').waitFor({ timeout: 15000 });
    step('4 documents chiffrés et enregistrés, correction conservée, fichier joint');

    // Valider un par un : bouton sur chaque fiche, puis mode « Un par un ».
    await page.goto(`${BASE}#/import`);
    await page.getByRole('heading', { name: 'Ajoutez vos documents' }).waitFor();
    await page.getByLabel('Choisir des photos ou des PDF').setInputFiles([
      { name: 'ordo-khadija.pdf', mimeType: 'application/pdf', buffer: textPdf(['Docteur Claire MARTIN', 'Medecine generale', 'Patiente : ZIZI Khadija DDN : 02/05/1958', 'ORDONNANCE', 'DOLIPRANE 1000 mg', 'Lyon 14/03/2025']) },
      { name: 'cr-cardio.pdf', mimeType: 'application/pdf', buffer: textPdf(['Dr Anne LEROY - Cardiologue', 'COMPTE RENDU DE CONSULTATION', 'Patient : M. BENALI Karim', 'Date de naissance   Date de consultation', '12/03/1985   09/10/2025', 'Examen cardiovasculaire normal']) },
      { name: 'facture-edf.pdf', mimeType: 'application/pdf', buffer: textPdf(['EDF', 'FACTURE', 'Montant 84,20 EUR']) },
    ]);
    await page.getByRole('button', { name: /Valider et enregistrer 3 documents/ }).waitFor({ timeout: 60000 });
    assert.equal(await val('ordo-khadija.pdf', 'issueDate'), '2025-03-14');
    assert.equal(await val('cr-cardio.pdf', 'issueDate'), '2025-10-09');
    step('dates : « DDN » et colonnes, la date de naissance n’est pas prise pour la date du document');

    await card('facture-edf.pdf').getByRole('button', { name: 'Enregistrer ce document' }).click();
    await page.getByText('« facture-edf.pdf » enregistré. Encore 2 à valider.').waitFor();
    assert.equal(await page.locator('.imp-card').count(), 2);
    await page.getByRole('button', { name: /Valider et enregistrer 2 documents/ }).waitFor();
    step('« Enregistrer ce document » : une fiche enregistrée seule, les autres attendent');

    await page.getByRole('button', { name: 'Un par un' }).click();
    await page.getByText('Document 1 sur 2').waitFor();
    assert.equal(await page.locator('.imp-card').count(), 1);
    await page.waitForTimeout(3800); // le message « enregistré » s'efface
    await page.screenshot({ path: path.join(SHOTS, '44-import-un-par-un.png') });
    await page.getByRole('button', { name: 'Document suivant' }).click();
    await page.getByText('Document 2 sur 2').waitFor();
    await page.getByRole('button', { name: 'Document précédent' }).click();
    await page.getByText('Document 1 sur 2').waitFor();
    const first = await page.locator('.imp-card .imp-name strong').innerText();
    await page.getByRole('button', { name: 'Enregistrer et suivant' }).click();
    await page.getByText(`« ${first} » enregistré. Encore 1 à valider.`).waitFor();
    await page.getByText('Document 1 sur 1').waitFor();
    await page.getByRole('button', { name: 'Ne pas importer' }).click();
    await page.getByText('2 documents enregistrés.').waitFor({ timeout: 15000 });
    step('mode « Un par un » : navigation, « Enregistrer et suivant », « Ne pas importer », fin de l’import');

    // Écran verrouillé → « Effacer ce coffre et recommencer » → retour à l'accueil de bienvenue.
    await page.getByRole('button', { name: 'Verrouiller le coffre' }).click();
    await page.getByRole('link', { name: /Effacer ce coffre et recommencer/ }).click();
    await page.getByRole('heading', { name: 'Effacer ce coffre ?' }).waitFor();
    await page.screenshot({ path: path.join(SHOTS, '43-effacer-coffre.png') });
    await page.getByRole('button', { name: 'Effacer définitivement' }).click();
    assert.ok(await page.getByRole('heading', { name: 'Effacer ce coffre ?' }).isVisible(), 'case à cocher obligatoire');
    await page.getByLabel(/J'ai compris/).check();
    await page.getByRole('button', { name: 'Effacer définitivement' }).click();
    await page.getByRole('link', { name: 'Créer un nouveau coffre' }).waitFor({ timeout: 15000 });
    const left = await page.evaluate(() => new Promise((res) => {
      const r = indexedDB.open('super-app-familiale');
      r.onsuccess = () => {
        const db = r.result;
        const names = [...db.objectStoreNames];
        const tx = db.transaction(names, 'readonly');
        Promise.all(names.map((n) => new Promise((ok) => { const q = tx.objectStore(n).count(); q.onsuccess = () => ok(q.result); }))).then((c) => res(c.reduce((a, b) => a + b, 0)));
      };
      r.onerror = () => res(-1);
    }));
    assert.equal(left, 0, 'stockage non vidé');
    step('coffre effacé depuis l’écran verrouillé (case à cocher obligatoire), stockage vide');

    assert.deepEqual(errors, [], `erreurs JavaScript : ${errors.join(' | ')}`);
    step('aucune erreur JavaScript');
    console.log('\nTous les tests de l’import groupé sont passés.');
  } catch (err) {
    await page.screenshot({ path: path.join(SHOTS, 'echec-import.png'), fullPage: true }).catch(() => {});
    console.error('ÉCHEC :', err.message);
    if (errors.length) console.error('Erreurs console :', errors);
    process.exitCode = 1;
  } finally {
    await browser.close();
    server.close();
  }
})();
