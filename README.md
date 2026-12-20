# Coffre familial (nom de travail)

Le coffre-fort numérique d'un foyer : papiers, échéances et documents de toute la famille, sur téléphone et sur ordinateur.

Cahier des charges : https://claude.ai/artifact/8nLBpP7kMxvViYj1exTLhm

## Où en est le projet

**Étape 1 (cette version)**

- Coffre chiffré sur l'appareil, protégé par un mot de passe (bouton « œil » pour voir ce qu'on tape). La clé de secours a été retirée de l'interface (jugée trop compliquée) : elle sera remplacée par la récupération par e-mail avec les comptes en ligne. En attendant, un mot de passe oublié oblige à effacer le coffre (lien sur l'écran verrouillé).
- Import groupé, l'entrée principale (boutons « Importer » et « Scanner » de l'accueil) : plusieurs photos, PDF ou scans d'un coup ; chacun est analysé sur l'appareil (texte des PDF numériques lu directement avec PDF.js, OCR pour les photos et les PDF scannés), pré-rempli, puis tout est validé en un geste. La saisie manuelle reste possible.
- Espace « Santé » : ordonnances, analyses, imagerie, comptes rendus, certificats, vaccinations, arrêts de travail, mutuelle, factures de soins. Le type choisi range le document dans le bon espace.
- Spécialité des documents de santé (médecine générale, cardiologie, orthopédie, kiné, dentaire, analyses, imagerie…) : proposée par la reconnaissance, modifiable, affichée sur la carte et filtrable dans l'espace « Santé ». Pas de badge « Sans échéance » sur un document de santé sans date d'expiration.
- Import : chaque document a une case « Importer » (décochée, il est laissé de côté). Un import incomplet ou raté dit pourquoi (photo floue ou sombre, type non reconnu, lecture partielle, fichier trop lourd, format non lisible) et propose « Relancer l'analyse », « Reprendre au scanner » ou « Remplacer le fichier ». Bouton « Annuler l'import ». Le lien de parenté choisi pour un nom s'applique aux autres documents du même nom.
- Voir le fichier avant de valider : à l'import, toucher la vignette ou « Voir le fichier pour vérifier » ouvre la photo, les pages du scan ou du PDF en plein écran, avec zoom (pincer, double toucher, boutons − / +) et le rappel des informations lues (« non trouvé » pour ce qui manque). Pas d'aperçu pour Word ou Excel : l'app le dit et propose « Enregistrer » pour l'ouvrir avec une autre application.
- Doublons : à l'import, un document déjà dans le coffre (ou deux fois dans la même liste) est signalé et décoché, avec un lien vers le document existant ; on peut l'importer quand même. Repérés : même fichier (empreinte SHA-256), même pièce d'identité (type + numéro), même papier repris en photo (texte presque identique et même date), même document de santé (type, date, médecin). Empreinte et signature du texte sont enregistrées dans la fiche, donc chiffrées. Deux ordonnances du même médecin à des dates différentes ne sont pas confondues.
- Lecture améliorée, mesurée sur 14 photos de téléphone réalistes (flou, ombre, perspective, photo réduite par une messagerie) : 62 informations justes sur 62, contre 30 sur 41 avant sur la première série. Photos lues en 2600 px au lieu de 2000 (moins de mots perdus) ; médecin auteur préféré au chef de service ; spécialité du prescripteur ; ordonnances sans le mot « ordonnance » (kiné, infirmier) ; « Enfant : » ; permis (rubriques 1 et 2) ; bande MRZ corrigée par les chiffres de contrôle (4 lu A, caractère en trop) ; un nom de famille commun ne suffit plus à attribuer un document à un membre.
- Espace « Maison » (accueil › Maison), plusieurs logements (résidence principale, maison de vacances…, avec pastilles pour passer de l'un à l'autre) :
  - Wi-Fi : « Scanner l'étiquette de la box » lit le code QR collé sous la box (nom du réseau, mot de passe, sécurité). Sans code QR, le texte de l'étiquette est lu (« SSID : … », « Clé WPA : … ») avec un avertissement de vérifier chaque caractère. Un code QR qui n'est pas du Wi-Fi est refusé avec explication. « Afficher le code QR » le présente en plein écran : un invité le scanne avec l'appareil photo de son téléphone pour se connecter. Visible par tout le foyer par défaut.
  - Codes d'accès (digicode, portail, alarme, garage, boîte aux lettres, cadenas) : réservés aux parents par défaut, masqués, avec œil et copie.
  - Compteurs et abonnements (électricité / PDL, gaz / PCE, eau, box, mobile : fournisseur, n° de contrat, service client, fin d'engagement).
  - Appareils et garanties : achat, fin de garantie (« +2 ans après l'achat »), rappel avant échéance, photo de la facture.
  - Contacts (artisans, syndic, gardien) avec appel et e-mail en un toucher.
  - Documents du logement : bail, quittance de loyer, titre de propriété, assurance habitation, taxe foncière ou d'habitation, reconnus à l'import et rangés dans le logement choisi.
  - La recherche trouve le nom du réseau, jamais un mot de passe ni un code. Tout est chiffré comme le reste du coffre. Codes QR lus avec jsQR (Apache 2.0) et fabriqués avec qrcode-generator (MIT), dans `vendor/qr`.
- Espace « Véhicules » (accueil › Véhicules), plusieurs véhicules (pastilles pour passer de l'un à l'autre), documents visibles par les parents par défaut :
  - Fiche du véhicule remplie depuis la photo de la carte grise marocaine : marque, modèle, immatriculation (« 12345-أ-6 », « WW 123456 »), n° de châssis (VIN, corrigé des I/O/Q impossibles), carburant, puissance fiscale, places, première mise en circulation ; propriétaire proposé comme conducteur principal s'il est du foyer. Couleur, dimension des pneus, kilométrage à la main. La photo est rangée dans les papiers du véhicule.
  - Échéances : assurance, vignette, visite technique, carte grise, chacune avec son état (« Expire dans 11 jours ») ou « Ajouter ». Raccourcis « +3 mois », « +6 mois », « +1 an », « 31 décembre ». Un papier renouvelé marque l'ancien « Renouvelé » : il ne déclenche plus d'alerte. Le permis du conducteur principal est rappelé.
  - Entretien et réparations : date, garage, kilométrage, montant (DH), prochain entretien (km ou date) ; dépenses de l'année et totales ; le kilométrage du véhicule avance tout seul (jamais en arrière).
  - Achat, crédit ou leasing, contrat d'assistance, constat d'accident, procuration, autres documents.
  - Import : carte grise, attestation d'assurance (assureur, n° de police, période, téléphone d'assistance), vignette (année → 31 décembre, montant), visite technique (centre, prochaine visite, kilométrage), facture de garage (vidange/pneus → entretien, sinon réparation ; garage, kilométrage, « Net à payer » / « Total TTC ») sont reconnus et rattachés au véhicule de même immatriculation ou châssis ; une immatriculation inconnue propose un nouveau véhicule, créé avec les données lues. La lettre arabe de la plaque est ignorée pour comparer (souvent mal lue) et affichée dans le bon ordre.
- Scanner avec viseur en direct : « Scanner avec la caméra » filme le document ; un cadre suit ses bords pendant la visée (doré quand il est trouvé, vert quand il est stable) et la photo se prend toute seule après environ une seconde sans bouger (« Prise auto », retenu d'une fois sur l'autre ; sinon le déclencheur). Les bords trouvés sont repris pour l'écran « Ajuster les bords ». Caméra refusée ou absente : message clair, et l'appareil photo du téléphone prend le relais (toujours proposé, en meilleure définition). Détection faite sur l'appareil, sur une image réduite à 480 px environ 9 fois par seconde.
- Comptes rendus de laboratoire (cas réel signalé) : dates avec l'année sur 2 chiffres (« 14/06/22 »), y compris quand la photo floue fait disparaître les barres juste après un libellé (« effectué le 14/0622 ») ; date de prélèvement préférée à la date d'édition et aux antériorités ; nom du laboratoire réparti sur plusieurs lignes et mêlé à sa traduction (« Laboratoire d'analyses médicales du Phare ») ; nom du patient coupé par la colonne voisine (« ABDERRA… ») rattaché au bon membre (5 lettres au moins).
- Validation un par un : chaque fiche de l'import a son bouton « Enregistrer ce document » (les autres restent à valider), et le mode « Un par un » affiche un seul document à la fois (« Document 2 sur 5 », flèches ‹ ›) avec « Enregistrer et suivant » et « Ne pas importer ». « Tout enregistrer » reste possible dans les deux modes.
- Dates : la date de naissance n'est plus prise pour la date du document (ni l'inverse). Lecture ligne par ligne : un libellé prend la date qui le suit ; des libellés en colonnes (« Date de naissance   Date de prélèvement ») prennent dans l'ordre les dates de la ligne suivante, et « Date de délivrance / Date of issue » compte pour une seule colonne. Libellés reconnus en plus : DDN, D.N., « Date naiss. », « Naissance », « Née Ie » mal lu, Date of birth, « Date d'expir. ». Une date seule sur la ligne du patient (« Mme X 02/05/1958 ») est sa naissance ; sans libellé, la date du document est la plus récente. Contrôles : jamais délivré avant la naissance, expiration après délivrance, naissance et date inversées si elles sont dans le mauvais ordre. Permis : rubrique 3 (naissance) distincte de 4a.
- Téléphone : champs en 16 px pour éviter le zoom automatique de l'iPhone, intitulés des cartes sur deux lignes.
- Reconnaissance des documents médicaux : type (mots-clés tolérants aux fautes de lecture), patient, médecin ou établissement, date du document. Les photos prises à la main sont recadrées, redressées et nettoyées avant lecture, et relues d'un quart de tour si elles sont de côté.
- « Personne concernée » : choix d'un membre ou « Nouvelle personne » (nom + lien de parenté). Nom lu mais absent du foyer : l'app propose « Ajouter au foyer » ou « Ne pas en tenir compte » (document attribué à la personne choisie dans la liste). Personne ajoutée au foyer à l'enregistrement avec un rôle déduit du lien (père, mère → personne gérée ; fils, fille → enfant ; conjoint → groupe Parents). Lien de parenté aussi dans la fiche membre.
- Logo « famille et bouclier » (icône de l'écran d'accueil comprise).
- Verrouillage automatique après quelques minutes sans activité.
- Foyer : membres (adulte, enfant, personne gérée) et groupes de partage (« Moi seul », « Parents », « Tout le foyer », groupes personnalisés).
- Aperçu « Voir en tant que » : ce que chaque membre verra.
- Module « Identité et papiers » : carte d'identité, passeport, permis, titre de séjour, livret de famille, actes, carte Vitale… avec photos ou PDF, numéro, dates et notes.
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
- Les 16 autres modules du cahier des charges.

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
node --test tests/unit.test.mjs tests/scan.test.mjs tests/recognize.test.mjs tests/dupes.test.mjs tests/home.test.mjs tests/vehicles.test.mjs   # chiffrement, dates, scanner, reconnaissance, doublons, Wi-Fi, véhicules
node tests/e2e.cjs                                    # parcours complet dans un navigateur (Playwright)
node tests/e2e-scan.cjs                               # scanner : photo de biais → PDF de 2 pages ; viseur en direct (fausse caméra)
node tests/e2e-fichiers.cjs                           # import, visionneuse, enregistrement et téléchargement
node tests/e2e-reconnaissance.cjs                     # faux passeport et permis : lecture et pré-remplissage
node tests/e2e-import.cjs                             # import groupé : photos, PDF, Word, scan → 4 documents ; un par un ; dates
node tests/e2e-sante.cjs                              # ordonnance de travers, analyses de côté → Santé, parents ajoutés, doublons
node tests/e2e-maison.cjs                             # étiquette de box → Wi-Fi, code QR, digicode, garantie, 2 logements, quittance
node tests/e2e-vehicules.cjs                          # carte grise → fiche, échéances, renouvellement, entretien, import rattaché par immatriculation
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
| `js/dupes.js` | Doublons : empreinte du fichier, signature du texte, comparaison |
| `js/home.js` | Maison : codes QR Wi-Fi (lecture, fabrication), étiquette de box |
| `js/vehicles.js` | Véhicules : immatriculation, n° de châssis, carburants, montants |
| `js/ocr.js` | Lecture du texte des images, sur l'appareil |
| `vendor/tesseract/` | Moteur OCR Tesseract.js 7 (Apache 2.0) et modèle français |
| `js/pdfread.js` | Lecture des PDF : texte, rendu des pages scannées, miniature |
| `vendor/pdfjs/` | PDF.js 6 (Apache 2.0), fichiers renommés en `.js` |
| `js/scan-worker.js` | Calculs du scanner en arrière-plan, pour garder l'écran fluide |
| `sw.js` | Fonctionnement hors ligne |
| `manifest.webmanifest`, `icons/` | Installation sur l'écran d'accueil |

Aucune étape de compilation. Seule dépendance : Tesseract.js, copié tel quel dans `vendor/` : les fichiers sont servis tels quels.
