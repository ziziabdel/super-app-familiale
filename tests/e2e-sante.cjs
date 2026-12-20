// Documents de santé photographiés à la main : ordonnance de travers sur une table,
// résultats d'analyses pris de côté. Lecture du type, du patient, du médecin et de la date ;
// patient absent du foyer → « nouvelle personne » avec lien de parenté, créée à l'enregistrement.
// Lancer : node tests/e2e-sante.cjs
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PORT = 8770;
const BASE = `http://127.0.0.1:${PORT}/`;
const SHOTS = path.join(__dirname, 'screenshots');
const PW = 'Ma-fille-adore-les-crepes';

// Page A4 posée sur une table sombre, légèrement tournée, avec une ombre sur un côté.
const photoHTML = (body, rotate) => `<body style="margin:0;height:100vh;background:radial-gradient(circle at 30% 20%,#5b4636,#2b1f16);display:grid;place-items:center;overflow:hidden">
  <div style="width:760px;height:1075px;background:linear-gradient(100deg,#fdfcf8 60%,#d9d4c8);transform:rotate(${rotate}deg);padding:70px 64px;box-sizing:border-box;font:24px/1.5 'DejaVu Sans',sans-serif;color:#1d1d1d;box-shadow:0 20px 50px rgba(0,0,0,.5)">${body}</div></body>`;

const ORDONNANCE = `<div style="font-size:30px;font-weight:bold">Docteur Claire MARTIN</div>
  <div>Médecine générale — RPPS 10003456789</div><div>12 rue des Lilas, 69003 Lyon</div>
  <div style="text-align:right;margin-top:50px">Lyon, le 14/03/2025</div>
  <div style="margin-top:40px;font-size:27px">Monsieur ZIZI Mohamed</div>
  <div style="text-align:center;font-size:34px;font-weight:bold;letter-spacing:4px;margin:50px 0 30px">ORDONNANCE</div>
  <div>DOLIPRANE 1000 mg</div><div>1 comprimé matin, midi et soir pendant 5 jours</div>
  <div style="margin-top:24px">KARDEGIC 75 mg</div><div>1 sachet par jour, QSP 3 mois</div>`;

// Autre ordonnance du même médecin pour le même patient : ce n'est PAS un doublon.
const ORDONNANCE_2 = ORDONNANCE.replace('14/03/2025', '02/06/2025')
  .replace('DOLIPRANE 1000 mg', 'VENTOLINE 100 µg')
  .replace('1 comprimé matin, midi et soir pendant 5 jours', '2 bouffées en cas de gêne respiratoire')
  .replace('KARDEGIC 75 mg', 'SERUM PHYSIOLOGIQUE')
  .replace('1 sachet par jour, QSP 3 mois', 'lavage de nez 3 fois par jour');

const ANALYSES = `<div style="font-size:28px;font-weight:bold">LABORATOIRE DE BIOLOGIE MÉDICALE</div><div>Site Lyon Centre</div>
  <div style="margin-top:40px">Patiente : Mme ZIZI Khadija</div><div>Née le 02/05/1958</div><div>Prélevé le 03/02/2025</div>
  <div style="font-size:28px;font-weight:bold;margin:40px 0 20px">HÉMOGRAMME</div>
  <div>Hémoglobine ........ 13,2 g/dl</div><div>Leucocytes ........ 6,1 G/L</div><div>Plaquettes ........ 250 G/L</div>
  <div style="margin-top:20px">Glycémie à jeun ........ 1,02 g/l</div><div>Cholestérol total ........ 1,85 g/l</div>`;

async function shoot(browser, html, size, turn = 0) {
  const p = await browser.newPage({ viewport: size });
  await p.setContent(html);
  let buf = await p.screenshot({ type: 'jpeg', quality: 90 });
  if (turn) {
    // Photo prise de côté : on fait pivoter l'image d'un quart de tour.
    await p.setViewportSize({ width: size.height, height: size.width });
    await p.setContent(`<body style="margin:0"><img id="i" src="data:image/jpeg;base64,${buf.toString('base64')}" style="transform-origin:0 0;transform:translate(${size.height}px,0) rotate(90deg)"></body>`);
    await p.locator('#i').evaluate((img) => img.decode());
    buf = await p.screenshot({ type: 'jpeg', quality: 90 });
  }
  await p.close();
  return buf;
}

(async () => {
  const { serve } = await import('./serve.mjs');
  const server = await serve(PORT);
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch();
  const ordo = await shoot(browser, photoHTML(ORDONNANCE, -4), { width: 1100, height: 1450 });
  const analyses = await shoot(browser, photoHTML(ANALYSES, 2), { width: 1100, height: 1450 }, 1);
  // Photo ratée : page blanche, rien à lire.
  const blank = await shoot(browser, photoHTML('', 3), { width: 1100, height: 1450 });
  const ordo2 = await shoot(browser, photoHTML(ORDONNANCE_2, 2), { width: 1100, height: 1450 });
  // Le même papier, photographié une seconde fois (autre angle) : fichier différent, même texte.
  const ordoBis = await shoot(browser, photoHTML(ORDONNANCE, 3), { width: 1100, height: 1450 });
  fs.writeFileSync(path.join(SHOTS, 'photo-ordonnance.jpg'), ordo);
  fs.writeFileSync(path.join(SHOTS, 'photo-analyses-de-cote.jpg'), analyses);

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const errors = [];
  const LEPTONICA = /^Error in \w+: /; // diagnostics internes de Tesseract, sans effet
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !LEPTONICA.test(m.text()) && errors.push(m.text()));
  page.on('dialog', (d) => d.accept());
  const step = (msg) => console.log(`✓ ${msg}`);
  const card = (name) => page.locator('.imp-card', { has: page.locator('.imp-name strong', { hasText: name }) });
  const val = (name, f) => card(name).locator(`[data-f="${f}"]`).inputValue();

  try {
    await page.goto(BASE);
    await page.getByRole('link', { name: 'Créer un nouveau coffre' }).click();
    await page.getByLabel('Nom du foyer').fill('Famille Zizi');
    await page.getByLabel('Votre prénom').fill('Karim');
    await page.locator('input[name="pw"]').fill(PW);
    await page.getByLabel('Confirmez le mot de passe').fill(PW);
    await page.getByRole('button', { name: 'Créer le coffre' }).click();
    await page.getByRole('heading', { name: 'Accueil', exact: true }).waitFor({ timeout: 20000 });
    assert.ok(await page.locator('.tile', { hasText: 'Santé' }).isVisible(), 'espace Santé sur l’accueil');
    step('espace « Santé » disponible sur l’accueil');

    await page.getByRole('link', { name: 'Importer' }).click();
    const t0 = Date.now();
    await page.getByLabel('Choisir des photos ou des PDF').setInputFiles([
      { name: 'IMG_2041.jpg', mimeType: 'image/jpeg', buffer: ordo },
      { name: 'IMG_2042.jpg', mimeType: 'image/jpeg', buffer: analyses },
      { name: 'IMG_2043.jpg', mimeType: 'image/jpeg', buffer: ordo2 },
      { name: 'IMG_2044.jpg', mimeType: 'image/jpeg', buffer: ordo },
      { name: 'IMG_2099.jpg', mimeType: 'image/jpeg', buffer: blank },
    ]);
    await page.getByRole('button', { name: /Valider et enregistrer 4 documents/ }).waitFor({ timeout: 180000 });
    step(`5 photos analysées (${((Date.now() - t0) / 1000).toFixed(1)} s)`);

    // Même fichier deux fois dans l'import : signalé, décoché ; une autre ordonnance du même médecin ne l'est pas.
    assert.match(await card('IMG_2044').innerText(), /Doublon · non importé/);
    assert.match(await card('IMG_2044').locator('.imp-dup').innerText(), /Ce fichier est en double dans cet import : «\sIMG_2041\.jpg\s», plus haut dans la liste\. Il ne sera pas importé/);
    assert.equal(await card('IMG_2044').getByLabel('Importer').isChecked(), false);
    assert.equal(await card('IMG_2043').locator('.imp-dup').count(), 0, 'autre ordonnance du même médecin : pas un doublon');
    assert.equal(await card('IMG_2043').getByLabel('Importer').isChecked(), true);
    await page.screenshot({ path: path.join(SHOTS, '55-doublon-import.png'), fullPage: true });
    step('doublon dans l’import : signalé et décoché ; autre ordonnance du même médecin acceptée');

    // Photo sans texte : la raison est donnée, avec de quoi reprendre ; on peut la laisser de côté.
    const blankCard = card('IMG_2099');
    assert.match(await blankCard.innerText(), /Non reconnu/);
    assert.match(await blankCard.locator('.imp-reason').innerText(), /Aucun texte lisible : la photo est peut-être floue, trop sombre/);
    for (const b of ['Reprendre au scanner', 'Relancer l’analyse']) assert.ok(await blankCard.getByRole('button', { name: b }).isVisible(), b);
    assert.ok(await blankCard.getByText('Remplacer le fichier').isVisible());
    await blankCard.getByLabel('Importer').uncheck();
    assert.match(await blankCard.innerText(), /Ne sera pas importé/);
    await page.getByRole('button', { name: /Valider et enregistrer 3 documents/ }).waitFor();
    step('photo illisible : raison expliquée, reprise proposée, laissée de côté');

    assert.equal(await val('IMG_2041', 'type'), 'ordonnance');
    assert.match(await card('IMG_2041').locator('.person-suggest').innerText(), /Zizi Mohamed, lu sur le document, n’est pas dans votre foyer/);
    assert.equal(await card('IMG_2041').locator('[data-f="ownerId"] option:checked').innerText(), 'Karim');
    assert.equal(await val('IMG_2041', 'issuer'), 'Dr Claire Martin');
    assert.equal(await val('IMG_2041', 'issueDate'), '2025-03-14');
    assert.equal(await val('IMG_2041', 'title'), 'Ordonnance – Dr Claire Martin');
    assert.equal(await val('IMG_2041', 'specialty'), 'generale');
    step('ordonnance de travers : type, patient, médecin, date et intitulé lus');

    // Voir la photo pour vérifier : zoom, et rappel de ce qui a été lu (ce qui manque est signalé).
    await card('IMG_2041').locator('.imp-thumb').click();
    const view = page.getByRole('dialog', { name: 'IMG_2041.jpg' });
    await view.locator('.viewer-pages img').waitFor();
    const facts = await view.locator('.viewer-summary').innerText();
    for (const t of ['Ordonnance', 'Médecine générale', 'Dr Claire Martin', '14 mars 2025', 'Zizi Mohamed : lu, pas dans votre foyer']) assert.ok(facts.includes(t), `rappel : ${t}`);
    await view.getByRole('button', { name: 'Zoomer', exact: true }).click();
    assert.equal(await view.locator('[data-zoom]').innerText(), '150 %');
    const wide = await view.locator('.viewer-pages').evaluate((n) => n.getBoundingClientRect().width);
    const box = await view.locator('.viewer-body').evaluate((n) => n.clientWidth);
    assert.ok(wide > box * 1.3, 'image agrandie');
    await page.screenshot({ path: path.join(SHOTS, '57-voir-fichier-import.png') });
    await view.getByRole('button', { name: 'Taille normale' }).click();
    await page.screenshot({ path: path.join(SHOTS, '58-voir-fichier-rappel.png') });
    await view.getByRole('button', { name: 'Fermer et corriger' }).click();
    assert.equal(await page.locator('.viewer').count(), 0);
    step('photo ouverte depuis la carte : zoom, informations lues rappelées, retour à la carte');

    assert.equal(await val('IMG_2042', 'type'), 'analyses');
    assert.match(await card('IMG_2042').locator('.person-suggest').innerText(), /Zizi Khadija/);
    assert.equal(await val('IMG_2042', 'issueDate'), '2025-02-03');
    assert.equal(await val('IMG_2042', 'specialty'), 'biologie');
    step('analyses photographiées de côté : redressées, type, patiente et date lus');
    await page.screenshot({ path: path.join(SHOTS, '50-sante-import.png'), fullPage: true });

    // Personne absente du foyer : « Ajouter au foyer » ou « Ne pas en tenir compte ».
    await card('IMG_2041').getByRole('button', { name: 'Ajouter au foyer' }).click();
    assert.equal(await val('IMG_2041', 'ownerId'), '__new');
    assert.equal(await val('IMG_2041', 'newName'), 'Zizi Mohamed');
    await card('IMG_2042').getByRole('button', { name: 'Ne pas en tenir compte' }).click();
    assert.equal(await card('IMG_2042').locator('.person-suggest').count(), 0);
    assert.equal(await card('IMG_2042').locator('[data-f="ownerId"] option:checked').innerText(), 'Karim');
    // Même nom sur un autre document : le choix « Ajouter au foyer » y est repris.
    assert.equal(await val('IMG_2043', 'ownerId'), '__new');
    assert.equal(await card('IMG_2043').locator('.person-suggest').count(), 0);
    await page.screenshot({ path: path.join(SHOTS, '53-sante-ajouter-ou-ignorer.png'), fullPage: true });
    step('proposition : ajouter Mohamed au foyer, ignorer le nom de Khadija');

    // Lien de parenté obligatoire pour une nouvelle personne.
    await page.getByRole('button', { name: /Valider et enregistrer 3 documents/ }).click();
    await page.getByText(/IMG_2041.jpg » : indiquez le nom et le lien de parenté/).waitFor();
    await card('IMG_2041').locator('[data-f="newRelation"]').selectOption('pere');
    assert.equal(await val('IMG_2043', 'newRelation'), 'pere');
    step('lien de parenté choisi une fois, appliqué aux autres documents au même nom');
    // Changement d'avis par la liste : le nom lu reste pré-rempli.
    await card('IMG_2042').locator('[data-f="ownerId"]').selectOption('__new');
    assert.equal(await val('IMG_2042', 'newName'), 'Zizi Khadija');
    await card('IMG_2042').locator('[data-f="newRelation"]').selectOption('mere');
    step('lien de parenté demandé ; changement d’avis possible par la liste');

    await page.getByRole('button', { name: /Valider et enregistrer 3 documents/ }).click();
    await page.getByText('3 documents enregistrés · 2 non importés.').waitFor({ timeout: 30000 });
    await page.getByRole('heading', { name: 'Santé', exact: true }).waitFor({ timeout: 30000 });
    const santeText = await page.locator('.content').innerText();
    for (const t of ['Zizi Mohamed', 'Zizi Khadija', 'Ordonnance – Dr Claire Martin', 'Résultats d']) assert.ok(santeText.includes(t), `manque ${t}`);
    await page.screenshot({ path: path.join(SHOTS, '51-sante-espace.png') });
    step('documents rangés dans « Santé », par personne');
    // Filtre par spécialité.
    await page.getByRole('button', { name: /Médecine générale/ }).click();
    const filtered = await page.locator('.content').innerText();
    assert.ok(filtered.includes('Ordonnance') && !filtered.includes('Résultats d'), 'filtre spécialité');
    await page.screenshot({ path: path.join(SHOTS, '54-sante-filtre-specialite.png') });
    await page.getByRole('button', { name: /Toutes/ }).click();
    step('filtre par spécialité (médecine générale, analyses)');

    await page.getByRole('link', { name: /Ordonnance – Dr Claire Martin/ }).first().click();
    const detail = await page.locator('.detail').innerText();
    assert.match(detail, /Père/);
    assert.match(detail, /Date du document/);
    assert.match(detail, /14 mars 2025/);
    assert.match(detail, /Médecin ou établissement\s*Dr Claire Martin/);
    step('fiche : date du document, médecin, lien de parenté');

    await page.goto(`${BASE}#/foyer`);
    const foyer = await page.locator('.content').innerText();
    assert.match(foyer, /Zizi Mohamed\s*Père · Personne gérée[^]*?2 doc\./);
    assert.match(foyer, /Zizi Khadija\s*Mère · Personne gérée/);
    await page.screenshot({ path: path.join(SHOTS, '52-foyer-parente.png') });
    step('Mohamed (père) et Khadija (mère) ajoutés au foyer');

    // Nouvelle ordonnance du même patient : reconnu directement, plus de « nouvelle personne ».
    await page.goto(`${BASE}#/import`);
    // Photo ratée remplacée par une bonne : nouvelle analyse, patient reconnu directement.
    await page.getByLabel('Choisir des photos ou des PDF').setInputFiles([{ name: 'IMG_2050.jpg', mimeType: 'image/jpeg', buffer: blank }]);
    await card('IMG_2050').locator('.imp-reason').waitFor({ timeout: 120000 });
    await card('IMG_2050').locator('[data-imp-replace]').setInputFiles({ name: 'IMG_2051.jpg', mimeType: 'image/jpeg', buffer: ordo });
    await page.getByLabel('Choisir des photos ou des PDF').setInputFiles([{ name: 'IMG_2052.jpg', mimeType: 'image/jpeg', buffer: ordoBis }]);
    await page.getByRole('button', { name: 'Aucun document à enregistrer' }).waitFor({ timeout: 120000 });

    // Déjà dans le coffre : même fichier, ou même papier repris en photo ; décochés, avec le document existant.
    assert.match(await card('IMG_2051').locator('.imp-dup').innerText(), /Ce fichier est déjà dans le coffre : «\sOrdonnance – Dr Claire Martin\s» \(Zizi Mohamed, 14 mars 2025\)/);
    assert.match(await card('IMG_2052').locator('.imp-dup').innerText(), /Ce document semble déjà dans le coffre \(même texte, même date\) : «\sOrdonnance – Dr Claire Martin\s»/);
    assert.ok(await card('IMG_2052').getByRole('link', { name: 'Voir le document existant' }).isVisible());
    await page.screenshot({ path: path.join(SHOTS, '56-doublon-coffre.png'), fullPage: true });
    // Importer quand même : possible ; les champs réapparaissent, patient reconnu directement.
    await card('IMG_2051').getByLabel('Importer').check();
    assert.match(await card('IMG_2051').locator('.imp-dup').innerText(), /Vous avez choisi de l’importer quand même/);
    assert.equal(await card('IMG_2051').locator('[data-f="ownerId"] option:checked').innerText(), 'Zizi Mohamed (Père)');
    await page.getByRole('button', { name: /Valider et enregistrer 1 document/ }).waitFor();
    step('fichier remplacé et réanalysé ; patient déjà dans le foyer reconnu automatiquement');
    step('déjà dans le coffre : même fichier et même papier repris en photo repérés ; import forcé possible');
    await page.getByRole('button', { name: 'Annuler l’import' }).click();
    await page.getByText('Import annulé : rien n’a été enregistré.').waitFor();
    step('import annulé sans rien enregistrer');

    // Saisie manuelle avec une nouvelle personne.
    await page.goto(`${BASE}#/doc/new?module=sante`);
    await page.getByLabel('Type de document').selectOption('vaccination');
    await page.getByLabel('Personne concernée').selectOption('__new');
    await page.getByLabel('Prénom et nom').fill('Youssef Zizi');
    await page.getByLabel('Lien de parenté').selectOption('fils');
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByRole('heading', { name: 'Vaccination' }).waitFor({ timeout: 20000 });
    await page.goto(`${BASE}#/foyer`);
    assert.match(await page.locator('.content').innerText(), /Youssef Zizi\s*Fils · Enfant ou ado/);
    step('saisie manuelle : nouvelle personne (fils) créée avec le bon rôle');

    assert.deepEqual(errors, [], `erreurs JavaScript : ${errors.join(' | ')}`);
    step('aucune erreur JavaScript');
    console.log('\nTous les tests des documents de santé sont passés.');
  } catch (err) {
    await page.screenshot({ path: path.join(SHOTS, 'echec-sante.png'), fullPage: true }).catch(() => {});
    console.error('ÉCHEC :', err.message);
    if (errors.length) console.error('Erreurs console :', errors);
    process.exitCode = 1;
  } finally {
    await browser.close();
    server.close();
  }
})();
