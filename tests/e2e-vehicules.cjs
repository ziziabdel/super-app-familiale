// Espace Véhicules : fiche remplie depuis la photo de la carte grise, échéances (assurance,
// vignette, visite technique) avec rappel, renouvellement, entretien et kilométrage, import de
// documents rattachés au bon véhicule par l'immatriculation, second véhicule créé à l'import.
// Données fictives. Lancer : node tests/e2e-vehicules.cjs
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PORT = 8772;
const BASE = `http://127.0.0.1:${PORT}/`;
const SHOTS = path.join(__dirname, 'screenshots');
const PW = 'Ma-fille-adore-les-crepes';

function textPdf(lines) {
  const content = 'BT /F1 16 Tf 50 780 Td 22 TL ' + lines.map((l) => `(${l}) Tj T*`).join(' ') + ' ET';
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

const clean = (s) => s.replace(/\u200E/g, ''); // marques de sens d'écriture autour de la lettre arabe
const iso = (d) => d.toISOString().slice(0, 10);
const fr = (s) => s.split('-').reverse().join('/');
const addDays = (n) => iso(new Date(Date.now() + n * 86400000));

(async () => {
  const { serve } = await import('./serve.mjs');
  const server = await serve(PORT);
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch();

  // Photo d'une carte grise marocaine fictive (côté « Marque, châssis »), posée sur une table.
  const photo = await browser.newPage({ viewport: { width: 1100, height: 1000 } });
  await photo.setContent(`<body style="margin:0;height:100vh;background:#5d5446;display:grid;place-items:center">
    <div style="width:880px;background:#eef0ea;border-radius:16px;padding:34px 40px;transform:rotate(-2deg);font:30px/1.55 Arial,sans-serif;color:#111;box-shadow:0 14px 36px rgba(0,0,0,.5)">
      <div style="font-weight:bold;font-size:32px">ROYAUME DU MAROC — CERTIFICAT D'IMMATRICULATION</div>
      <div>Numéro d'immatriculation : 12345 | أ | 6</div>
      <div>Première mise en circulation : 15/03/2019</div>
      <div>Marque : DACIA</div>
      <div>Modèle : LOGAN</div>
      <div>Genre : VP</div>
      <div>Type carburant : Diesel</div>
      <div>N° du châssis : UU1LSDAEH61234567</div>
      <div>Puissance fiscale : 6</div>
      <div>Nombre de places : 5</div>
    </div></body>`);
  const carteGrise = await photo.screenshot({ type: 'jpeg', quality: 90 });
  await photo.close();
  fs.writeFileSync(path.join(SHOTS, 'photo-carte-grise.jpg'), carteGrise);

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const LEPTONICA = /^Error in \w+: /;
  page.on('console', (m) => m.type() === 'error' && !LEPTONICA.test(m.text()) && errors.push(m.text()));
  page.on('dialog', (d) => d.accept());
  const step = (msg) => console.log(`✓ ${msg}`);
  const shot = (name, full = false) => page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: full });
  const save = () => page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  const thisYear = new Date().getFullYear();

  try {
    await page.goto(BASE);
    await page.getByRole('link', { name: 'Créer un nouveau coffre' }).click();
    await page.getByLabel('Nom du foyer').fill('Famille Test');
    await page.getByLabel('Votre prénom').fill('Karim');
    await page.locator('input[name="pw"]').fill(PW);
    await page.getByLabel('Confirmez le mot de passe').fill(PW);
    await page.getByRole('button', { name: 'Créer le coffre' }).click();
    await page.getByRole('heading', { name: 'Accueil', exact: true }).waitFor({ timeout: 20000 });
    await page.goto(`${BASE}#/foyer/membre/new`);
    await page.getByLabel('Prénom et nom').fill('Sara');
    await page.getByLabel('Lien de parenté').selectOption('conjoint');
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByRole('heading', { name: 'Foyer' }).waitFor();

    // Accueil → tuile « Véhicules » : aucun véhicule, on propose de scanner la carte grise.
    await page.goto(`${BASE}#/`);
    await page.getByRole('link', { name: /Véhicules/ }).click();
    await page.getByText('Ajoutez votre premier véhicule.').waitFor();
    await shot('60-vehicules-vide');
    step('espace Véhicules ouvert depuis l’accueil : proposition de scanner la carte grise');

    // Fiche : photo de la carte grise → données de la voiture lues.
    await page.getByRole('link', { name: 'Saisir à la main' }).click();
    await page.getByLabel('Choisir une photo de la carte grise').setInputFiles({ name: 'carte-grise.jpg', mimeType: 'image/jpeg', buffer: carteGrise });
    await page.getByText(/Lu sur la carte grise/).waitFor({ timeout: 90000 });
    const val = (n) => page.locator(`[name="${n}"]`).inputValue();
    const got = { brand: await val('brand'), model: await val('model'), plate: await val('plate'), vin: await val('vin'), fuel: await val('fuel'), cv: await val('fiscalPower'), seats: await val('seats'), first: await val('firstReg') };
    console.log('  lu :', JSON.stringify(got));
    assert.equal(got.brand, 'Dacia');
    assert.equal(got.model, 'Logan');
    assert.equal(got.vin, 'UU1LSDAEH61234567');
    assert.equal(got.fuel, 'diesel');
    assert.equal(got.cv, '6');
    assert.equal(got.first, '2019-03-15');
    assert.match(clean(got.plate), /^12345-.+-6$/);
    await shot('61-carte-grise-lue');
    step('carte grise photographiée : marque, modèle, immatriculation, châssis, carburant, puissance, mise en circulation remplis');
    await page.getByLabel('Immatriculation').fill('12345-أ-6');
    await page.getByLabel('Conducteur principal').selectOption({ label: 'Sara' });
    await page.getByLabel('Kilométrage actuel').fill('95 000');
    await save();
    await page.getByRole('heading', { name: 'Véhicules' }).waitFor();
    await page.locator('.veh-head', { hasText: 'Dacia Logan' }).waitFor();
    await page.locator('.veh-paper:not(.missing)', { hasText: 'Carte grise' }).waitFor();
    step('véhicule « Dacia Logan » créé ; la photo de la carte grise est rangée dans ses papiers');

    // Assurance depuis la tuile « Échéances » : +1 an calcule la fin.
    const start = `${thisYear}-01-01`;
    await page.locator('.veh-paper.missing', { hasText: 'Assurance' }).click();
    await page.getByLabel('Assureur').fill('Wafa Assurance');
    await page.getByLabel('Début').fill(start);
    await page.getByRole('button', { name: '+1 an' }).click();
    assert.equal(await page.getByLabel('Fin de validité').inputValue(), `${thisYear}-12-31`);
    await page.getByLabel('Assistance, dépannage (téléphone)').fill('05 22 00 00 00');
    assert.equal(await page.locator('[name="visibility"]').inputValue(), 'g-parents');
    await save();
    await page.getByRole('link', { name: /05 22 00 00 00/ }).waitFor();
    step('assurance : fin calculée (+1 an → 31 décembre), visible par les parents, n° d’assistance cliquable');

    // Ancienne assurance : marquée « Renouvelé », sans alerte.
    await page.goto(`${BASE}#/vehicules/doc/new?type=assurance_auto`);
    await page.getByLabel('Assureur').fill('Wafa Assurance');
    await page.getByLabel('Début').fill(`${thisYear - 1}-01-01`);
    await page.getByLabel('Fin de validité').fill(`${thisYear - 1}-12-31`);
    await save();
    await page.getByText('Renouvelé').first().waitFor();
    step('ancienne assurance : « Renouvelé », elle ne déclenche plus d’alerte');

    // Entretien à la main : le kilométrage du véhicule avance.
    await page.goto(`${BASE}#/module/vehicules`);
    await page.getByRole('link', { name: 'Entretien', exact: true }).click();
    await page.getByLabel('Intervention').fill('Vidange');
    await page.getByLabel('Kilométrage').fill('99 000');
    await page.getByLabel('Montant (DH)').fill('650');
    await page.getByLabel('Prochain entretien à (km, facultatif)').fill('109 000');
    await save();
    await page.getByText('99 000 km').first().waitFor();
    await page.goto(`${BASE}#/module/vehicules`);
    assert.match(await page.locator('.veh-head').innerText(), /99\s000 km/);
    step('vidange saisie : kilométrage du véhicule mis à jour (99 000 km)');

    // Import : facture de garage, vignette (même voiture, lue par l'immatriculation),
    // carte grise d'une seconde voiture (nouveau véhicule proposé).
    const vigExp = addDays(11);
    await page.goto(`${BASE}#/import`);
    await page.getByLabel('Choisir des photos ou des PDF').setInputFiles([
      { name: 'facture-garage.pdf', mimeType: 'application/pdf', buffer: textPdf(['GARAGE AL AMAL', 'FACTURE N 1452 du 03/04/' + thisYear, 'Vehicule : Dacia Logan 12345-A-6   Kilometrage : 97 800', 'Vidange huile moteur 5W30', 'Filtre a huile', "Main d'oeuvre", 'TOTAL TTC : 1 250,00 DH']) },
      { name: 'vignette.pdf', mimeType: 'application/pdf', buffer: textPdf(['DIRECTION GENERALE DES IMPOTS', 'Vignette automobile - Taxe speciale annuelle sur les vehicules', 'Immatriculation : 12345-6', 'Montant paye : 700,00 DH', 'Date de paiement : 12/01/' + thisYear, 'Valable jusqu au : ' + fr(vigExp)]) },
      { name: 'carte-grise-clio.pdf', mimeType: 'application/pdf', buffer: textPdf(['ROYAUME DU MAROC', "CERTIFICAT D'IMMATRICULATION", "Numero d'immatriculation : 67890 | B | 1", 'Premiere mise en circulation : 10/06/2021', 'Marque : RENAULT', 'Modele : CLIO', 'Type carburant : Essence', 'Puissance fiscale : 7']) },
    ]);
    await page.getByRole('button', { name: /Valider et enregistrer 3 documents/ }).waitFor({ timeout: 90000 });
    const card = (name) => page.locator('.imp-card', { hasText: name });
    const garage = card('facture-garage.pdf');
    assert.equal(await garage.locator('[data-f="type"]').inputValue(), 'entretien');
    assert.equal(clean(await garage.locator('[data-f="vehicleId"] option:checked').innerText()), 'Dacia Logan (12345-أ-6)');
    assert.equal(await garage.locator('[data-f="km"]').inputValue(), '97800');
    assert.equal(await garage.locator('[data-f="amount"]').inputValue(), '1250');
    assert.equal(await garage.locator('[data-f="issuer"]').inputValue(), 'Garage Al Amal');
    assert.equal(await garage.locator('[data-f="ownerId"]').count(), 0);
    const vig = card('vignette.pdf');
    assert.equal(await vig.locator('[data-f="type"]').inputValue(), 'vignette');
    assert.equal(clean(await vig.locator('[data-f="vehicleId"] option:checked').innerText()), 'Dacia Logan (12345-أ-6)');
    assert.equal(await vig.locator('[data-f="expiryDate"]').inputValue(), vigExp);
    const clio = card('carte-grise-clio.pdf');
    assert.equal(await clio.locator('[data-f="type"]').inputValue(), 'carte_grise');
    assert.equal(await clio.locator('[data-f="vehicleId"]').inputValue(), '__newveh');
    assert.equal(await clio.locator('[data-f="newVehicleName"]').inputValue(), 'Renault Clio');
    assert.equal(clean(await clio.locator('[data-f="newPlate"]').inputValue()), '67890-ب-1');
    await clio.scrollIntoViewIfNeeded();
    await shot('62-import-vehicules');
    step('import : facture de garage (km, montant, garage) et vignette rattachées à la Logan par l’immatriculation ; carte grise d’une Clio → nouveau véhicule proposé');
    await page.getByRole('button', { name: /Valider et enregistrer 3 documents/ }).click();
    await page.getByRole('heading', { name: 'Véhicules' }).waitFor();

    // Deux véhicules ; la Logan garde 99 000 km (la facture de 97 800 km est plus ancienne).
    await page.getByRole('button', { name: 'Renault Clio' }).waitFor();
    await page.getByRole('button', { name: 'Dacia Logan' }).click();
    assert.match(await page.locator('.veh-head').innerText(), /99\s000 km/);
    await page.getByRole('heading', { name: /Entretien et réparations/ }).waitFor();
    assert.match(await page.locator('.veh-spent').innerText(), /1\s900 DH/);
    await page.locator('.veh-paper.soon', { hasText: 'Vignette' }).waitFor();
    await shot('63-vehicule-logan', true);
    step('deux véhicules ; Logan : vignette « expire bientôt », dépenses d’entretien additionnées (1 900 DH)');
    await page.getByRole('button', { name: 'Renault Clio' }).click();
    await page.getByRole('button', { name: 'Renault Clio' }).and(page.locator('.on')).waitFor();
    await page.locator('details.veh-facts summary').click();
    const facts = clean(await page.locator('.veh-facts').innerText());
    assert.match(facts, /67890-ب-1/);
    assert.match(facts, /Essence/);
    assert.match(facts, /7 CV/);
    step('Clio : fiche créée avec les données lues sur sa carte grise (immatriculation, carburant, puissance)');

    // Accueil : la vignette est « à surveiller », avec le nom du véhicule ; pas l'ancienne assurance.
    await page.goto(`${BASE}#/`);
    const watch = page.locator('section', { has: page.getByRole('heading', { name: 'À surveiller' }) });
    await watch.locator('.doc-card', { hasText: 'Dacia Logan' }).first().waitFor();
    assert.ok(!(await watch.innerText()).includes('Expiré'), 'l’assurance renouvelée ne doit pas être en alerte');
    step('accueil : la vignette apparaît dans « À surveiller » avec le véhicule ; l’ancienne assurance non');

    // Recherche par immatriculation.
    await page.locator('#search').fill('12345');
    await page.locator('#search-results .doc-card', { hasText: 'Vidange' }).first().waitFor();
    step('recherche par immatriculation');

    // Suppression d'un véhicule qui a des documents : refusée.
    await page.goto(`${BASE}#/module/vehicules`);
    await page.getByRole('button', { name: 'Dacia Logan' }).click();
    await page.getByRole('link', { name: 'Modifier la fiche' }).click();
    await page.getByRole('button', { name: 'Supprimer ce véhicule' }).click();
    await page.getByText(/a \d+ documents : supprimez-les/).waitFor();
    step('un véhicule qui a des documents ne peut pas être supprimé');

    assert.deepEqual(errors, [], `erreurs JavaScript : ${errors.join(' | ')}`);
    step('aucune erreur JavaScript');
    console.log('\nTous les tests de l’espace Véhicules sont passés.');
  } catch (err) {
    await page.screenshot({ path: path.join(SHOTS, 'echec-vehicules.png'), fullPage: true }).catch(() => {});
    console.error('ÉCHEC :', err.message);
    if (errors.length) console.error('Erreurs console :', errors);
    process.exitCode = 1;
  } finally {
    await browser.close();
    server.close();
  }
})();
