// Test de bout en bout dans un vrai navigateur (Chromium via Playwright).
// Lancer : node tests/e2e.cjs   (captures d'écran dans tests/screenshots/)
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PORT = 8765;
const BASE = `http://127.0.0.1:${PORT}/`;
const SHOTS = path.join(__dirname, 'screenshots');
const PW = 'Ma-fille-adore-les-crepes';

function isoIn(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

(async () => {
  const { serve } = await import('./serve.mjs');
  const server = await serve(PORT);
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('dialog', (d) => d.accept());
  const shot = (name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
  const step = (msg) => console.log(`✓ ${msg}`);

  try {
    // 1. Création du coffre
    await page.goto(BASE);
    await page.getByRole('link', { name: 'Créer un nouveau coffre' }).click();
    await page.getByLabel('Nom du foyer').fill('Famille Test');
    await page.getByLabel('Votre prénom').fill('Karim');
    await page.getByLabel('Mot de passe maître').fill(PW);
    await page.getByLabel('Confirmez le mot de passe').fill(PW);
    await shot('01-creation');
    await page.getByRole('button', { name: 'Créer le coffre' }).click();
    const key = await page.getByTestId('recovery-key').textContent({ timeout: 20000 });
    assert.match(key, /^([A-Z2-9]{4}-){7}[A-Z2-9]{4}$/);
    await shot('02-cle-de-secours');
    const kitDl = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Télécharger la clé' }).click();
    assert.equal((await kitDl).suggestedFilename(), 'cle-de-secours.txt');
    await page.getByLabel("J'ai noté ma clé de secours en lieu sûr").check();
    await page.getByRole('button', { name: 'Accéder à mon coffre' }).click();
    await page.getByRole('heading', { name: 'Accueil', exact: true }).waitFor();
    step('coffre créé, clé de secours affichée et téléchargeable');

    // 2. Ajout d'un enfant, hors du groupe Parents
    await page.goto(`${BASE}#/foyer/membre/new`);
    await page.getByLabel('Prénom').fill('Léa');
    await page.getByLabel('Rôle').selectOption('enfant');
    assert.equal(await page.getByLabel('Fait partie du groupe « Parents »').isChecked(), false);
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByRole('heading', { name: 'Foyer' }).waitFor();
    step('membre « Léa » (enfant) ajouté');

    // 3. Ajout d'un passeport avec photo, expirant dans 30 jours, visible par les parents
    const photo = path.join(SHOTS, 'photo-test.png');
    await page.screenshot({ path: photo, clip: { x: 0, y: 0, width: 300, height: 200 } });
    await page.goto(`${BASE}#/doc/new?module=identite`);
    await page.getByLabel('Type de document').selectOption('passeport');
    await page.getByLabel('Numéro').fill('19AB12345');
    await page.getByLabel("Date d'expiration").fill(isoIn(30));
    await page.getByLabel('Visible par').selectOption({ label: 'Parents' });
    await page.getByLabel(/Ou ajouter des photos ou des fichiers/).setInputFiles(photo);
    await shot('03-nouveau-document');
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByRole('heading', { name: 'Passeport' }).waitFor();
    await page.locator('.file-slot img').waitFor({ timeout: 10000 });
    assert.ok(await page.getByText('Expire dans 30 jours').isVisible());
    await shot('04-detail-document');
    step('passeport enregistré, photo déchiffrée et affichée');

    // 4. Un second document sans date, pour le titulaire Léa
    await page.goto(`${BASE}#/doc/new?module=identite`);
    await page.getByLabel('Type de document').selectOption('naissance');
    await page.getByLabel('Titulaire').selectOption({ label: 'Léa' });
    await page.getByLabel('Visible par').selectOption({ label: 'Parents' });
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByRole('heading', { name: 'Acte de naissance' }).waitFor();
    step('acte de naissance de Léa enregistré');

    // 5. Accueil : alerte d'expiration + recherche (changement d'ancre, sans rechargement)
    await page.goto(`${BASE}#/`);
    await page.locator('section', { hasText: 'À surveiller' }).getByText('Passeport').waitFor();
    await page.getByLabel('Rechercher un document').fill('lea');
    await page.locator('#search-results').getByText('Acte de naissance').waitFor();
    await shot('05-accueil-recherche');
    step("alerte d'expiration sur l'accueil, recherche sans accents");

    // 6. Partage : Léa voit son acte de naissance, pas le passeport réservé aux parents
    await page.goto(`${BASE}#/foyer`);
    await page.getByLabel('Voir en tant que').selectOption({ label: 'Léa' });
    await page.getByText('Léa verra 1 document sur 2').waitFor();
    assert.equal(await page.locator('.content .doc-card', { hasText: 'Passeport' }).count(), 0);
    await shot('06-foyer-apercu');
    step('aperçu du partage : Léa ne voit pas le passeport');

    // 7. Verrouillage / déverrouillage
    await page.getByRole('button', { name: 'Verrouiller le coffre' }).click();
    await page.getByRole('heading', { name: 'Coffre verrouillé' }).waitFor();
    await page.getByLabel('Mot de passe maître').fill('mauvais-mot-de-passe');
    await page.getByRole('button', { name: 'Déverrouiller' }).click();
    await page.getByText('Mot de passe incorrect.').waitFor({ timeout: 20000 });
    // Bouton « œil » : le mot de passe tapé devient lisible, puis de nouveau masqué.
    const pwField = page.getByLabel('Mot de passe maître');
    assert.equal(await pwField.getAttribute('type'), 'password');
    await page.getByRole('button', { name: 'Afficher le mot de passe' }).click();
    assert.equal(await pwField.getAttribute('type'), 'text');
    assert.equal(await pwField.inputValue(), 'mauvais-mot-de-passe');
    await page.screenshot({ path: path.join(SHOTS, '05-mot-de-passe-visible.png') });
    await page.getByRole('button', { name: 'Masquer le mot de passe' }).click();
    assert.equal(await pwField.getAttribute('type'), 'password');
    await pwField.fill(PW);
    await page.getByRole('button', { name: 'Déverrouiller' }).click();
    await page.getByRole('heading', { name: 'Accueil', exact: true }).waitFor({ timeout: 20000 });
    step('verrouillage, refus du mauvais mot de passe, œil pour voir le mot de passe, déverrouillage');

    // 8. Rien n'est stocké en clair
    const raw = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const req = indexedDB.open('super-app-familiale');
          req.onsuccess = () => {
            const tx = req.result.transaction('records');
            const all = tx.objectStore('records').getAll();
            all.onsuccess = () => resolve(JSON.stringify(all.result.map((r) => [...r.ct])));
          };
        }),
    );
    const bytes = Buffer.from(JSON.parse(raw).flat()).toString('latin1');
    assert.ok(!bytes.includes('19AB12345') && !bytes.includes('Karim'), 'des données apparaissent en clair');
    step('aucune donnée en clair dans le stockage du navigateur');

    // 9. Sauvegarde téléchargeable et chiffrée
    await page.goto(`${BASE}#/reglages`);
    const dl = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Télécharger une sauvegarde' }).click();
    const file = await (await dl).path();
    const backup = fs.readFileSync(file, 'utf8');
    assert.ok(backup.includes('super-app-familiale/backup'));
    assert.ok(!backup.includes('19AB12345') && !backup.includes('Karim'));
    await shot('07-reglages');
    step('sauvegarde téléchargée, contenu chiffré');

    // 10. Restauration dans un navigateur vierge (nouvel appareil)
    const context2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page2 = await context2.newPage();
    page2.on('dialog', (d) => d.accept());
    page2.on('pageerror', (e) => errors.push(e.message));
    await page2.goto(BASE);
    await page2.getByRole('link', { name: "J'ai déjà un coffre" }).click();
    await page2.locator('#restore-file').setInputFiles(file);
    await page2.getByRole('heading', { name: 'Coffre verrouillé' }).waitFor();
    await page2.getByLabel('Mot de passe maître').fill(PW);
    await page2.getByRole('button', { name: 'Déverrouiller' }).click();
    await page2.getByRole('heading', { name: 'Accueil', exact: true }).waitFor({ timeout: 20000 });
    await page2.goto(`${BASE}#/module/identite`);
    await page2.getByText('Passeport').first().waitFor();
    await page2.screenshot({ path: path.join(SHOTS, '08-ordinateur-papiers.png'), fullPage: true });
    await context2.close();
    step('sauvegarde restaurée sur un autre navigateur (affichage ordinateur)');

    // 11. Mot de passe oublié avec la clé de secours
    await page.getByRole('button', { name: 'Verrouiller le coffre' }).click();
    await page.getByRole('link', { name: /Mot de passe oublié/ }).click();
    await page.getByLabel('Clé de secours').fill(key);
    await page.getByLabel('Nouveau mot de passe').fill('Nouveau-mot-de-passe-2027');
    await page.getByLabel('Confirmez').fill('Nouveau-mot-de-passe-2027');
    await page.getByRole('button', { name: 'Valider' }).click();
    await page.getByRole('heading', { name: 'Accueil', exact: true }).waitFor({ timeout: 20000 });
    step('récupération par clé de secours et nouveau mot de passe');

    assert.deepEqual(errors, [], `erreurs dans la console : ${errors.join(' | ')}`);
    step('aucune erreur JavaScript');
    console.log('\nTous les tests de bout en bout sont passés.');
  } catch (err) {
    await shot('echec').catch(() => {});
    console.error('ÉCHEC :', err.message);
    if (errors.length) console.error('Erreurs console :', errors);
    process.exitCode = 1;
  } finally {
    await browser.close();
    server.close();
  }
})();
