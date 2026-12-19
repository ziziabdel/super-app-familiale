# Coffre familial (nom de travail)

Le coffre-fort numérique d'un foyer : papiers, échéances et documents de toute la famille, sur téléphone et sur ordinateur.

Cahier des charges : https://claude.ai/artifact/8nLBpP7kMxvViYj1exTLhm

## Où en est le projet

**Étape 1 (cette version)**

- Coffre chiffré sur l'appareil, protégé par un mot de passe (bouton « œil » pour voir ce qu'on tape). La clé de secours a été retirée de l'interface (jugée trop compliquée) : elle sera remplacée par la récupération par e-mail avec les comptes en ligne. En attendant, un mot de passe oublié oblige à effacer le coffre (lien sur l'écran verrouillé).
- Import groupé, l'entrée principale (boutons « Importer » et « Scanner » de l'accueil) : plusieurs photos, PDF ou scans d'un coup ; chacun est analysé sur l'appareil (texte des PDF numériques lu directement avec PDF.js, OCR pour les photos et les PDF scannés), pré-rempli, puis tout est validé en un geste. La saisie manuelle reste possible.
- Espace « Santé » : ordonnances, analyses, imagerie, comptes rendus, certificats, vaccinations, arrêts de travail, mutuelle, factures de soins. Le type choisi range le document dans le bon espace.
- Spécialité des documents de santé (médecine générale, cardiologie, orthopédie, kiné, dentaire, analyses, imagerie…) : proposée par la reconnaissance, modifiable, affichée sur la carte et filtrable dans l'espace « Santé ». Pas de badge « Sans échéance » sur un document de santé sans date d'expiration.
- Classement de chaque document, quel qu'il soit : 13 espaces actifs (Identité et papiers, Santé, Finances et impôts, Travail et carrière, Assurances et protection sociale, Logement et propriété, Véhicules, Achats et garanties, Contrats et abonnements, Scolarité et enfants, Voyages, Animaux, Autres documents). La reconnaissance choisit l'espace et le type (bulletin de salaire, avis d'impôt, facture d'énergie, attestation d'assurance, certificat de scolarité, carte grise…), lit l'organisme (CNSS, Lydec, Maroc Telecom, banques, assureurs…), la date du document et l'échéance quand le type en a une. Un document lisible mais non reconnu va dans « Autres documents » (« À classer »). Identité et Santé sont toujours sur l'accueil ; les autres espaces apparaissent dès qu'ils contiennent un document, avec un filtre par type.
- Personnes, pour tous les documents : titulaire, assuré, salarié, élève, client… ; sexe ; parents (« fils de … et de … ») et conjoint cités. Personne absente du foyer : lien de parenté proposé (parents cités, nom de famille commun et écart d'âge avec vous), à confirmer. Date de naissance des membres (remplie à l'import d'une pièce d'identité, modifiable dans la fiche) pour mieux deviner le lien.
- Validation document par document dans l'import (« Enregistrer ce document », puis « Annuler l'import » possible sur la carte), ou tout d'un coup. Bouton « Choisir plusieurs photos » (photothèque, sélection multiple).
- Scanner : bords détectés et page recadrée automatiquement, sans écran d'ajustement (« Ajuster les bords » reste disponible) ; plusieurs images importées d'un coup deviennent chacune une page.
- Lecture des photos renforcée : la page est découpée dans la photo en pleine résolution puis agrandie à une taille lisible ; la page est repérée même à moitié dans l'ombre (le papier est clair et peu coloré, le fond non) ; niveaux de gris avec ombres retirées, contraste et netteté ; sens de la page trouvé même à l'envers ; si la lecture est médiocre, autres lectures (bloc unique, noir et blanc adaptatif, version douce) dont les textes s'ajoutent. Banc d'essai `node tests/bench-ocr.cjs` (25 photos difficiles : de biais, ombre, flou, faible lumière, de loin, à l'envers, de côté) : 91 % des mots retrouvés et 25/25 documents bien classés, contre 54 % et 18/25 avant.
- Types ajoutés : Visa (dans « Identité et papiers », bande MRZ des vignettes lue) ; « Carte Vitale » remplacée par « Carte CNSS (AMO) ».
- Import : chaque document a une case « Importer » (décochée, il est laissé de côté). Un import incomplet ou raté dit pourquoi (photo floue ou sombre, type non reconnu, lecture partielle, fichier trop lourd, format non lisible) et propose « Relancer l'analyse », « Reprendre au scanner » ou « Remplacer le fichier ». Bouton « Annuler l'import ». Le lien de parenté choisi pour un nom s'applique aux autres documents du même nom.
- Téléphone : champs en 16 px pour éviter le zoom automatique de l'iPhone, intitulés des cartes sur deux lignes.
- Reconnaissance des documents médicaux : type (mots-clés tolérants aux fautes de lecture), patient, médecin ou établissement, date du document. Les photos prises à la main sont recadrées, redressées et nettoyées avant lecture, et relues d'un quart de tour si elles sont de côté.
- « Personne concernée » : choix d'un membre ou « Nouvelle personne » (nom + lien de parenté). Nom lu mais absent du foyer : l'app propose « Ajouter au foyer » ou « Ne pas en tenir compte » (document attribué à la personne choisie dans la liste). Personne ajoutée au foyer à l'enregistrement avec un rôle déduit du lien (père, mère → personne gérée ; fils, fille → enfant ; conjoint → groupe Parents). Lien de parenté aussi dans la fiche membre.
- Logo « famille et bouclier » (icône de l'écran d'accueil comprise).
- Verrouillage automatique après quelques minutes sans activité.
- Foyer : membres (adulte, enfant, personne gérée) et groupes de partage (« Moi seul », « Parents », « Tout le foyer », groupes personnalisés).
- Aperçu « Voir en tant que » : ce que chaque membre verra.
- Module « Identité et papiers » : carte d'identité, passeport, permis, titre de séjour, livret de famille, actes, carte CNSS (AMO)… avec photos ou PDF, numéro, dates et notes.
- Scanner intégré : photo avec l'appareil du téléphone, détection des bords (ajustables du doigt), page redressée, ombres retirées, rendus Document, Gris, Noir et blanc ou Original. Plusieurs pages forment un seul PDF. Tout est fait sur l'appareil, rien n'est envoyé.
- Reconnaissance automatique, sur l'appareil (rien n'est envoyé) : après un scan ou l'import d'une photo, l'app lit le document (OCR Tesseract, fourni dans `vendor/`), reconnaît sa nature (passeport, carte d'identité, titre de séjour, permis, actes…), lit la bande MRZ avec ses chiffres de contrôle, et propose le titulaire, le numéro et les dates. Rien n'est rempli sans validation. Désactivable dans les Réglages.
- Fichiers : import de photos et de documents (PDF, Word, Excel…) depuis le téléphone, directement depuis la fiche d'un document ; visionneuse plein écran ; bouton « Enregistrer » qui ouvre la feuille de partage du téléphone (enregistrer dans Photos ou Fichiers, envoyer par e-mail…), « Télécharger » sur ordinateur.
- Alertes d'expiration sur l'accueil, et notification à l'ouverture si elle est autorisée.
- Recherche dans tous les documents, sans tenir compte des accents.
- Sauvegarde chiffrée téléchargeable et restauration sur un autre appareil.
- Fonctionne hors ligne et s'installe sur l'écran d'accueil du téléphone (PWA).

**Pas encore fait**

- Comptes en ligne (Supabase) : inscription avec e-mail et numéro de téléphone, connexion avec l'un ou l'autre et le mot de passe, validation de l'e-mail, « Mot de passe oublié » par e-mail, chacun peut créer son propre coffre. En attente de la création du projet Supabase.

- Synchronisation entre plusieurs appareils et partage réel entre membres : les données restent sur un seul appareil pour l'instant.
- Rappels quand l'app est fermée (il faudra un serveur).
- Les 6 autres modules du cahier des charges (contacts, agenda, urgence et succession, photos, mots de passe, loisirs).

## Sécurité, en bref

- Tout est chiffré sur l'appareil (AES-GCM 256 bits). La clé de données est protégée par le mot de passe maître (PBKDF2-SHA256, 600 000 itérations) (une clé de secours est encore générée par `crypto.js`, mais n'est plus affichée).
- Rien n'est envoyé sur internet : l'app ne fait aucun appel réseau.
- Sans le mot de passe, les données sont **définitivement perdues** (pas de récupération tant que les comptes en ligne ne sont pas en place).
- Cette version n'a pas encore été auditée par un professionnel de la sécurité. Un audit est prévu avant toute ouverture au public.

## Essayer l'application

Sur un ordinateur où Node.js est installé :

```
node tests/serve.mjs 8080
```

Puis ouvrir http://localhost:8080 dans le navigateur.

Pour l'utiliser sur un téléphone, l'app doit être hébergée en HTTPS (Netlify, Cloudflare Pages, ou GitHub Pages). Ensuite :

- **iPhone** : ouvrir le lien dans Safari, bouton Partager, puis « Sur l'écran d'accueil ». C'est indispensable : sans cela, Safari peut effacer les données d'un site non visité pendant 7 jours.
- **Android** : ouvrir le lien dans Chrome, menu, puis « Installer l'application ».

Pensez à télécharger régulièrement une sauvegarde (Réglages, puis Sauvegarde) et à la garder ailleurs que sur le téléphone.

## Tests

```
node --test tests/unit.test.mjs tests/scan.test.mjs tests/recognize.test.mjs   # chiffrement, dates, scanner, reconnaissance
node tests/e2e.cjs                                    # parcours complet dans un navigateur (Playwright)
node tests/e2e-scan.cjs                               # scanner : photo de biais → PDF de 2 pages
node tests/e2e-fichiers.cjs                           # import, visionneuse, enregistrement et téléchargement
node tests/e2e-reconnaissance.cjs                     # faux passeport et permis : lecture et pré-remplissage
node tests/e2e-import.cjs                             # import groupé : photos, PDF, Word, scan → 4 documents
node tests/e2e-sante.cjs                              # ordonnance de travers, analyses de côté → Santé, parents ajoutés
npm test                                              # tout
```

Le test de bout en bout vérifie : création du coffre, ajout d'un membre, ajout d'un document avec photo, alerte d'expiration, recherche, partage par groupe, verrouillage, absence de données en clair, sauvegarde, restauration sur un autre navigateur, et le lien « Mot de passe oublié » vers l'effacement du coffre.

## Organisation du code

| Fichier | Rôle |
| --- | --- |
| `index.html` | Page d'entrée |
| `css/styles.css` | Apparence (téléphone, ordinateur, mode sombre) |
| `js/app.js` | Écrans et logique de l'application |
| `js/crypto.js` | Chiffrement, mot de passe, clé de secours |
| `js/store.js` | Stockage local chiffré (IndexedDB) |
| `js/dates.js` | Calcul des échéances |
| `js/modules.js` | Liste des modules et types de documents |
| `js/scanner.js` | Écrans du scanner |
| `js/scan.js` | Calculs du scanner : bords, redressement, ombres, PDF |
| `js/recognize.js` | Reconnaissance : bande MRZ, mots-clés, dates, titulaire |
| `js/ocr.js` | Lecture du texte des images, sur l'appareil |
| `vendor/tesseract/` | Moteur OCR Tesseract.js 7 (Apache 2.0) et modèle français |
| `js/pdfread.js` | Lecture des PDF : texte, rendu des pages scannées, miniature |
| `vendor/pdfjs/` | PDF.js 6 (Apache 2.0), fichiers renommés en `.js` |
| `js/scan-worker.js` | Calculs du scanner en arrière-plan, pour garder l'écran fluide |
| `sw.js` | Fonctionnement hors ligne |
| `manifest.webmanifest`, `icons/` | Installation sur l'écran d'accueil |

Aucune étape de compilation. Seule dépendance : Tesseract.js, copié tel quel dans `vendor/` : les fichiers sont servis tels quels.
