import test from 'node:test';
import assert from 'node:assert/strict';
import { checkDigit, parseMRZ, analyzeTexts, matchMember } from '../js/recognize.js';

const pad = (s, n) => s.padEnd(n, '<');
const members = [
  { id: 'm1', name: 'Karim' },
  { id: 'm2', name: 'Léa' },
  { id: 'm3', name: 'Anna' },
];

test('chiffre de contrôle OACI', () => {
  assert.equal(checkDigit('L898902C3'), '6');
  assert.equal(checkDigit('740812'), '2');
  assert.equal(checkDigit('120415'), '9');
});

test('passeport : spécimen OACI (TD3)', () => {
  const text = `PASSPORT\nP<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<\nL898902C36UTO7408122F1204159ZE184226B<<<<<10`;
  const r = analyzeTexts([text], members);
  assert.equal(r.type, 'passeport');
  assert.equal(r.confidence, 'sure');
  assert.equal(r.number, 'L898902C3');
  assert.equal(r.expiryDate, '2012-04-15');
  assert.equal(r.birthDate, '1974-08-12');
  assert.equal(r.holderName, 'Anna Maria Eriksson');
  assert.equal(r.ownerId, 'm3');
});

test('carte d’identité : spécimen OACI (TD1)', () => {
  const r = parseMRZ('I<UTOD231458907<<<<<<<<<<<<<<<\n7408122F1204159UTO<<<<<<<<<<<6\nERIKSSON<<ANNA<MARIA<<<<<<<<<<');
  assert.equal(r.format, 'TD1');
  assert.equal(r.valid, true);
  assert.equal(r.number, 'D23145890');
});

function frenchTD1(code, num, birth, expiry, nameLine) {
  const l1 = pad(`${code}FRA${num}${checkDigit(num)}`, 30);
  const l2 = pad(`${birth}${checkDigit(birth)}M${expiry}${checkDigit(expiry)}FRA`, 29) + '0';
  return [l1, l2, pad(nameLine, 30)];
}

test('nouvelle carte d’identité française, avec erreurs d’OCR corrigées', () => {
  const [l1, l2, l3] = frenchTD1('ID', 'X4RTBPFW4', '850312', '330614', 'BENALI<<KARIM<YOUSSEF');
  // L'OCR lit souvent 0/O, 1/I, des espaces et « « » à la place de « < ».
  const noisy = `${l1.replace('IDFRA', 'IDFRA ').replace(/<</, '««')}\n${l2.replace('850312', '85O312')}\n${l3}`;
  const r = analyzeTexts(['CARTE NATIONALE D’IDENTITÉ RÉPUBLIQUE FRANÇAISE', noisy], members);
  assert.equal(r.type, 'cni');
  assert.equal(r.confidence, 'sure');
  assert.equal(r.number, 'X4RTBPFW4');
  assert.equal(r.expiryDate, '2033-06-14');
  assert.equal(r.birthDate, '1985-03-12');
  assert.equal(r.ownerId, 'm1');
});

test('numéro mal lu : corrigé grâce au chiffre de contrôle', () => {
  const [l1, l2, l3] = frenchTD1('ID', 'AB12C3456', '900101', '300101', 'MARTIN<<LEA');
  const r = parseMRZ(`${l1.replace('AB12C3456', 'AB1ZC3456')}\n${l2}\n${l3}`);
  assert.equal(r.number, 'AB12C3456');
  assert.equal(r.valid, true);
});

test('titre de séjour (TD1, code IR)', () => {
  const [l1, l2, l3] = frenchTD1('IR', '1234567890'.slice(0, 9), '920521', '290521', 'SANTOS<<ANA');
  const r = analyzeTexts([`TITRE DE SÉJOUR\n${l1}\n${l2}\n${l3}`], members);
  assert.equal(r.type, 'sejour');
  assert.equal(r.expiryDate, '2029-05-21');
});

test('ancienne carte d’identité française (2 lignes de 36)', () => {
  const l1 = pad('IDFRADUPONT', 30) + '075123';
  const num = '880692310285';
  const birth = '800101';
  const l2 = `${num}${checkDigit(num)}${pad('JEAN<<PIERRE', 14)}${birth}${checkDigit(birth)}M5`;
  const r = analyzeTexts([`${l1}\n${l2}`], members);
  assert.equal(r.type, 'cni');
  assert.equal(r.number, num);
  assert.equal(r.birthDate, '1980-01-01');
  assert.equal(r.expiryDate, '');
  assert.equal(r.holderName, 'Jean Pierre Dupont');
});

test('permis de conduire : mots-clés et champs 4a / 4b', () => {
  const text = `PERMIS DE CONDUIRE\n1. BENALI\n2. KARIM\n3. 12.03.1985 PARIS\n4a. 05.07.2019 4c. PRÉFECTURE\n4b. 05.07.2034\n5. 190775300123`;
  const r = analyzeTexts([text], members);
  assert.equal(r.type, 'permis');
  assert.equal(r.confidence, 'probable');
  assert.equal(r.issueDate, '2019-07-05');
  assert.equal(r.expiryDate, '2034-07-05');
  assert.equal(r.number, '190775300123');
  assert.equal(r.ownerId, 'm1');
});

test('acte de naissance et livret de famille', () => {
  assert.equal(analyzeTexts(["EXTRAIT D'ACTE DE NAISSANCE\nLéa MARTIN née le 2 mai 2015"], members).type, 'naissance');
  assert.equal(analyzeTexts(['LIVRET DE FAMILLE'], members).type, 'livret');
});

test('document d’un autre espace : intitulé proposé', () => {
  const r = analyzeTexts(['DIRECTION GÉNÉRALE DES FINANCES PUBLIQUES\nAVIS D’IMPÔT 2025 SUR LES REVENUS'], members);
  assert.equal(r.type, 'autre');
  assert.equal(r.titleHint, 'Avis d’impôt');
  assert.equal(r.futureModule, 'Finances et impôts');
});

test('texte sans indice : pas de proposition', () => {
  assert.equal(analyzeTexts(['Liste de courses : lait, pain'], members), null);
});

test('titulaire : pas de choix si plusieurs membres correspondent', () => {
  assert.equal(matchMember([{ id: 'a', name: 'Léa' }, { id: 'b', name: 'Lea B' }], { givenNames: 'Lea' }), null);
  assert.equal(matchMember(members, { givenNames: 'Léa Marie' }), 'm2');
});

// ---------- Documents de santé (textes tels qu'un OCR les rend, fautes comprises) ----------

const family = [
  { id: 'k', name: 'Karim' },
  { id: 'p', name: 'Mohamed Zizi' },
];

test('santé : ordonnance avec patient, médecin et date', () => {
  const text = `Docteur Claire MARTIN\nMédecine générale - RPPS 10003456789\n12 rue des Lilas 69003 Lyon\n\nLyon, le 14/03/2025\n\nMonsieur ZIZI Mohamed\n\nORDONNANCE\nDOLIPRANE 1000 mg : 1 comprimé matin midi soir\nQSP 1 mois, renouvelable 2 fois`;
  const r = analyzeTexts([text], family);
  assert.equal(r.module, 'sante');
  assert.equal(r.type, 'ordonnance');
  assert.equal(r.holderName, 'Zizi Mohamed');
  assert.equal(r.ownerId, 'p');
  assert.equal(r.issuer, 'Dr Claire Martin');
  assert.equal(r.issueDate, '2025-03-14');
  assert.equal(r.titleHint, 'Ordonnance – Dr Claire Martin');
});

test('santé : mots mal lus par l’OCR quand même reconnus', () => {
  const text = `LABORAT0IRE DE BI0LOGIE MEDlCALE DU CENTRE\nPatiente : Mme BENALI Fatima née le 02/05/1958\nPrélevé le 03/02/2025\nHEMOGRAMRE\nHémoglobine 13,2 g/dl\nPlaquettes 250 G/L\nGlycémie à jeun 1,02 g/l`;
  const r = analyzeTexts([text], family);
  assert.equal(r.module, 'sante');
  assert.equal(r.type, 'analyses');
  assert.equal(r.holderName, 'Benali Fatima');
  assert.equal(r.birthDate, '1958-05-02');
  assert.equal(r.issueDate, '2025-02-03');
  assert.equal(r.ownerId, null); // pas dans le foyer : l'app proposera de l'ajouter
});

test('santé : compte rendu d’hospitalisation, date en toutes lettres', () => {
  const text = `CENTRE HOSPITALIER LYON SUD\nService de cardiologie\n\nCOMPTE RENDU D'HOSPITALISATION\nNom : ZIZI\nPrénom : Mohamed\nDate de naissance : 01/01/1950\n\nCher confrère,\nVotre patient a été hospitalisé du 2 au 9 décembre 2024.\nDate de sortie : 9 décembre 2024\nTraitement de sortie : ...`;
  const r = analyzeTexts([text], family);
  assert.equal(r.type, 'hospitalisation');
  assert.equal(r.holderName, 'Zizi Mohamed');
  assert.equal(r.ownerId, 'p');
  assert.equal(r.issueDate, '2024-12-09');
  assert.match(r.issuer, /Centre Hospitalier Lyon Sud/);
});

test('santé : imagerie nommée (échographie) et certificat médical', () => {
  const echo = analyzeTexts([`CABINET DE RADIOLOGIE DES ALPES\nDr P. DURAND, radiologue\nECHOGRAPHIE ABDOMINALE\nPatient : M. ZIZI Mohamed\nConclusion : examen normal`], family);
  assert.equal(echo.type, 'imagerie');
  assert.match(echo.titleHint, /^Échographie/);
  const cert = analyzeTexts([`CERTIFICAT MÉDICAL\nJe soussigné, Docteur Paul HENRI, certifie avoir examiné Madame Léa MARTIN\nFait à Paris le 05/09/2024`], family);
  assert.equal(cert.type, 'certificat');
  assert.equal(cert.holderName, 'Léa Martin');
  assert.equal(cert.issueDate, '2024-09-05');
});

test('santé : document médical sans type précis', () => {
  const r = analyzeTexts([`Hôpital Édouard Herriot\nDocteur Sami K.\nPatient : M. ZIZI Mohamed\nDiagnostic et traitement à revoir au prochain rendez-vous`], family);
  assert.equal(r.module, 'sante');
  assert.equal(r.type, 'sante_autre');
});

test('santé : une facture ordinaire n’est pas médicale', () => {
  const r = analyzeTexts(['FACTURE N° 2025-118\nCuisine Plus\nTotal TTC 1 250,00 €'], family);
  assert.equal(r.module, 'identite');
  assert.equal(r.titleHint, 'Facture');
});

test('identité : mots-clés mal lus quand même reconnus', () => {
  const r = analyzeTexts(['REPUBLIQUE FRANCAISE\nPERMlS DE C0NDUIRE\n4a. 05.07.2019\n4b. 05.07.2034'], family);
  assert.equal(r.type, 'permis');
  assert.equal(r.expiryDate, '2034-07-05');
});

test('noms : I lu comme | ou 1 par l’OCR, corrigé', () => {
  const r = analyzeTexts(['Docteur Claire MARTIN\nLyon, le 14/03/2025\nMonsieur ZIZ| Mohamed\nORDONNANCE\nQSP 3 mois'], family);
  assert.equal(r.holderName, 'Zizi Mohamed');
  assert.equal(r.ownerId, 'p');
  const r2 = analyzeTexts(['Patient : M. BENAL1 Karim\nCOMPTE RENDU DE CONSULTATION\nCher confrère'], family);
  assert.equal(r2.holderName, 'Benali Karim');
});

test('titulaire : même nom de famille dans le foyer, le prénom départage', () => {
  const fam = [
    { id: 'k', name: 'Karim' },
    { id: 'p', name: 'Zizi Mohamed' },
    { id: 'm', name: 'Zizi Khadija' },
  ];
  assert.equal(matchMember(fam, { givenNames: 'Zizi Mohamed' }), 'p');
  assert.equal(matchMember(fam, { givenNames: 'Khadija ZIZI' }), 'm');
  assert.equal(matchMember(fam, { givenNames: 'Zizi' }), null);
  assert.equal(matchMember(fam, { text: 'Madame ZIZI vue en consultation' }), null);
});

test('santé : spécialité lue dans le texte, ou déduite du type', () => {
  const cardio = analyzeTexts(['Dr Paul DURAND\nCardiologue\nCOMPTE RENDU DE CONSULTATION\nCher confrère, échographie cardiaque normale.'], family);
  assert.equal(cardio.specialty, 'cardiologie');
  const ortho = analyzeTexts(["CHU de Lyon - Service d'orthopédie et traumatologie\nCOMPTE RENDU OPERATOIRE\nPatient : M. ZIZI Mohamed\nIntervention : prothèse de hanche"], family);
  assert.equal(ortho.specialty, 'orthopedie');
  const labo = analyzeTexts(['LABORATOIRE DE BIOLOGIE MEDICALE\nHEMOGRAMME\nPlaquettes 250'], family);
  assert.equal(labo.specialty, 'biologie');
});

// ---------- Cas relevés sur des photos de téléphone réalistes ----------

test('« Hémoglobine / Leucocytes » n’est pas une date de naissance (NE … LE)', () => {
  const r = analyzeTexts(['LABORATOIRE DE BIOLOGIE MÉDICALE\nHÉMOGLOBINE\nLEUCOCYTES\nMadame ZIZI Khadija\nNée le 02/05/1958\nPrélevé le 12/09/2025 à 08h15\nHÉMOGRAMME']);
  assert.equal(r.birthDate, '1958-05-02');
  assert.equal(r.issueDate, '2025-09-12');
});

test('« Dr Anne LEROY » : prénom suivi d’une autre colonne (« Pierre-Bénite, le »)', () => {
  const r = analyzeTexts(['Dr Anne LEROY Pierre-Bénite, le 12/09/2025\nCardiologue\nCOMPTE RENDU DE CONSULTATION\nPatient : M. ZIZI Mohamed, né le 03/04/1950\nCher confrère,\nBien confraternellement,\nDr Anne LEROY']);
  assert.equal(r.issuer, 'Dr Anne Leroy');
  assert.equal(r.issueDate, '2025-09-12');
});

test('médecin auteur plutôt que le chef de service ; CARDIOLOGIE ne passe pas pour RADIOLOGIE', () => {
  const r = analyzeTexts(['CENTRE HOSPITALIER LYON SUD\nService de Cardiologie — Pr J. MARTIN, chef de service\nDr Anne LEROY\nCardiologue\nCOMPTE RENDU DE CONSULTATION\nPatient : M. ZIZI Mohamed\nL’échographie cardiaque retrouve une fraction d’éjection conservée.\nDr Anne LEROY']);
  assert.equal(r.type, 'consultation');
  assert.equal(r.issuer, 'Dr Anne Leroy');
  assert.equal(r.specialty, 'cardiologie');
});

test('ordonnance de kiné sans le mot « ordonnance » ; spécialité du prescripteur', () => {
  const r = analyzeTexts(['Docteur Sophie BLANC\nChirurgien orthopédiste\nClinique du Parc\nM. ZIZ1 Karim\nFaire pratiquer par un masseur-kinésithérapeute :\n15 séances de rééducation du genou droit\nLe 03/11/2025'], members);
  assert.equal(r.type, 'ordonnance');
  assert.equal(r.specialty, 'orthopedie');
  assert.equal(r.holderName, 'Zizi Karim');
});

test('« Enfant : » désigne le patient ; Z1Z1 corrigé en ZIZI', () => {
  assert.equal(analyzeTexts(['Dr Nadia HAMIDI\nPédiatre\nORDONNANCE\nEnfant : Yanis Z1Z1 – 6 ans\nAMOXICILLINE 3 fois par jour']).holderName, 'Yanis Zizi');
});

test('nom lu différent : un nom de famille commun ne suffit pas à attribuer le document', () => {
  const r = analyzeTexts(['ORDONNANCE\nDocteur Claire MARTIN\nMonsieur ZIZI Mohamed\n1 comprimé par jour'], [{ id: 'k', name: 'Karim Zizi' }]);
  assert.equal(r.ownerId, null);
});

test('permis : rubriques 1 (nom) et 2 (prénoms)', () => {
  const r = analyzeTexts(['PERMIS DE CONDUIRE\n1.ZIZ1\n2. KARIM\n3. 14.06.1985 PARIS\n4a. 03.05.2016\n4b. 03.05.2031\n5. 16AB12345'], [{ id: 'k', name: 'Karim Zizi' }]);
  assert.equal(r.holderName, 'Zizi Karim');
  assert.equal(r.ownerId, 'k');
  assert.equal(r.number, '16AB12345');
});

test('bande MRZ : 4 lu A, ou caractère parasite inséré, corrigés par le chiffre de contrôle', () => {
  const [l1, l2, l3] = frenchTD1('ID', 'X4RTBPFW4', '850614', '310211', 'ZIZI<<KARIM');
  assert.equal(parseMRZ(`${l1.replace('X4RT', 'XART')}\n${l2}\n${l3}`).number, 'X4RTBPFW4');
  assert.equal(parseMRZ(`${l1.replace('X4RT', 'X4ART').slice(0, 30)}\n${l2}\n${l3}`).number, 'X4RTBPFW4');
});

test('ancienne carte : un caractère isolé dans le remplissage n’entre pas dans le nom', () => {
  const l1 = 'IDFRAZIZI<<<<<<<<<A<<<<<<<<<<<693013';
  const num = '880692310285';
  let l2 = `${num}${checkDigit(num)}KARIM<<<<<<<<<850614${checkDigit('850614')}M`;
  l2 += checkDigit(l1 + l2);
  const r = parseMRZ(`${l1}\n${l2}`);
  assert.equal(r.surname, 'Zizi');
  assert.equal(r.givenNames, 'Karim');
});

// ---------- Date de naissance ≠ date du document ----------

test('dates : « DDN » et date du document sans « le »', () => {
  const r = analyzeTexts(['LABORATOIRE DE BIOLOGIE MÉDICALE\nPatiente : ZIZI Khadija DDN : 02/05/1958\nVilleurbanne 12/09/2025\nHÉMOGRAMME\nHémoglobine 13,2 g/dl']);
  assert.equal(r.birthDate, '1958-05-02');
  assert.equal(r.issueDate, '2025-09-12');
  assert.equal(r.holderName, 'Zizi Khadija'); // « DDN » ne fait pas partie du nom
});

test('dates : libellés en colonnes, valeurs sur la ligne suivante (dans les deux ordres)', () => {
  const a = analyzeTexts(['LABORATOIRE DE BIOLOGIE MÉDICALE\nMadame ZIZI Khadija\nDate de prélèvement   Date de naissance\n12/09/2025   02/05/1958\nHÉMOGRAMME']);
  assert.equal(a.birthDate, '1958-05-02');
  assert.equal(a.issueDate, '2025-09-12');
  const b = analyzeTexts(['LABORATOIRE DE BIOLOGIE MÉDICALE\nMadame ZIZI Khadija\nDate de naissance   Date de prélèvement\n02/05/1958   12/09/2025\nHÉMOGRAMME']);
  assert.equal(b.birthDate, '1958-05-02');
  assert.equal(b.issueDate, '2025-09-12');
});

test('dates : « Née Ie » mal lu, « Date naiss. », libellé seul sur sa ligne', () => {
  const a = analyzeTexts(['Docteur Claire MARTIN\nMédecine générale\nMme ZIZI Khadija Née Ie 02/05/1958\nORDONNANCE\nDOLIPRANE 1000 mg\nLyon 14/03/2025']);
  assert.equal(a.birthDate, '1958-05-02');
  assert.equal(a.issueDate, '2025-03-14');
  const b = analyzeTexts(['CENTRE D’IMAGERIE MÉDICALE\nCOMPTE RENDU\nÉCHOGRAPHIE ABDOMINALE\nDate naiss. : 02/05/1958\nDate de l’examen :\n12/09/2025\nConclusion : examen normal']);
  assert.equal(b.birthDate, '1958-05-02');
  assert.equal(b.issueDate, '2025-09-12');
});

test('dates : date seule sur la ligne du patient = naissance ; la plus récente sinon', () => {
  const r = analyzeTexts(['LABORATOIRE DE BIOLOGIE MÉDICALE\nMme ZIZI Khadija 02/05/1958\nHÉMOGRAMME\nAntériorité 03/02/2024\n12/09/2025\nHémoglobine 13,2 g/dl']);
  assert.equal(r.issueDate, '2025-09-12');
  assert.equal(r.birthDate, '1958-05-02');
});

test('dates : la date du document n’est jamais la date de naissance, même seule', () => {
  const r = analyzeTexts(['ORDONNANCE\nDocteur Claire MARTIN\nMadame ZIZI Khadija née le 02/05/1958\nDOLIPRANE 1000 mg']);
  assert.equal(r.birthDate, '1958-05-02');
  assert.equal(r.issueDate, '');
});

test('dates : carte d’identité lue sans bande MRZ, en colonnes et bilingue', () => {
  const a = analyzeTexts(['CARTE NATIONALE D’IDENTITÉ\nDate de naissance   Date de délivrance\n12 03 1985   05 06 2015\nDate d’expir. 04 06 2030']);
  assert.equal(a.birthDate, '1985-03-12');
  assert.equal(a.issueDate, '2015-06-05');
  assert.equal(a.expiryDate, '2030-06-04');
  const b = analyzeTexts(['PASSEPORT\nDate de naissance / Date of birth\n12 03 1985\nDate de délivrance / Date of issue\n05 06 2015\nDate d’expiration / Date of expiry\n04 06 2025']);
  assert.equal(b.birthDate, '1985-03-12');
  assert.equal(b.issueDate, '2015-06-05');
  assert.equal(b.expiryDate, '2025-06-04');
});

test('dates : permis, rubrique 3 (naissance) jamais prise pour 4a', () => {
  const r = analyzeTexts(['PERMIS DE CONDUIRE\n1. BENALI\n2. KARIM\n3. 12.03.1985 PARIS\n4a. 4c. PRÉFECTURE\n05.07.2019\n4b. 05.07.2034'], members);
  assert.equal(r.birthDate, '1985-03-12');
  assert.notEqual(r.issueDate, '1985-03-12');
  assert.equal(r.expiryDate, '2034-07-05');
});

// ---------- Maison ----------

test('maison : documents du logement rangés dans « Maison »', () => {
  const q = analyzeTexts(['QUITTANCE DE LOYER\nMois de septembre 2025\nBailleur : SCI Les Tilleuls\nLocataire : M. ZIZI Mohamed\nLoyer 720,00 €\nFait à Lyon, le 01/10/2025']);
  assert.equal(q.module, 'maison');
  assert.equal(q.type, 'quittance');
  assert.equal(q.issueDate, '2025-10-01');
  const b = analyzeTexts(['CONTRAT DE LOCATION\nLogement nu\nEntre le bailleur M. DURAND et le locataire M. ZIZI']);
  assert.equal(b.type, 'bail');
  const t = analyzeTexts(['DIRECTION GÉNÉRALE DES FINANCES PUBLIQUES\nAVIS DE TAXE FONCIÈRE 2025\nPropriétés bâties']);
  assert.equal(t.type, 'taxe');
  assert.equal(t.titleHint, 'Taxe foncière');
  const a = analyzeTexts(['MAAF\nATTESTATION D’ASSURANCE\nMULTIRISQUE HABITATION\nValable du 01/01/2025 au 31/12/2025']);
  assert.equal(a.type, 'assurance_hab');
  const p = analyzeTexts(['Maître LEBLANC, notaire\nATTESTATION DE PROPRIÉTÉ IMMOBILIÈRE\nVente du 12/06/2019']);
  assert.equal(p.type, 'propriete');
  // L'avis d'impôt sur le revenu reste un « autre document » (espace Finances à venir).
  const i = analyzeTexts(['DIRECTION GENERALE DES FINANCES PUBLIQUES\nAVIS D\'IMPOT 2025\nSUR LES REVENUS DE 2024']);
  assert.equal(i.module, 'identite');
  assert.equal(i.type, 'autre');
});

test('laboratoire : années sur 2 chiffres, nom coupé par la colonne, nom du labo sur 3 lignes', () => {
  const fam = [{ id: 'j', name: 'Jeannot' }, { id: 'm', name: 'Marie Dupont' }];
  // Lecture d'une vraie photo (noms remplacés) : traduction du logo mêlée au texte, antériorités datées.
  const net = 'LABORATOIRE\nD’ANALYSES MEDICALES Aucdaf OH ALAN\nDU PORT fe Ù Lei\n\nDr Claire MOREAU\nPharmacien Biologiste\n\nPrélèvement effectué le 14/06/22 Mr DUPONT JEANNO)\nEdition du : 15/06/22 Né (e) le : PT be\nRéférence : 22F247\n\nHématologie\nNormales Antériorités\n(Homme Adulte)\n20/01/2020\nHEMATIES 4,88 M/mm 41-6 526\nHématocrite 44% 40-50 46\nLEUCOCYTES 6000 /mm3 3500 - 10000 10800\nBiochimie\nProtéine C réactive <5 mg/l';
  const r = analyzeTexts([net], fam);
  assert.equal(r.type, 'analyses');
  assert.equal(r.issueDate, '2022-06-14'); // prélèvement, ni l'édition ni l'antériorité de 2020
  assert.equal(r.issuer, 'Laboratoire d’analyses Medicales du Port');
  assert.equal(r.ownerId, 'j'); // « JEANNO » coupé : c'est bien Jeannot
  // Même document en photo compressée : les barres des dates ont disparu.
  const flou = 'LABORATOIRE\nD’ANALYSES MEDICALES\nDU PORT\n\nPrélèvement effectué le 14/0622 Mr DUPONT JEANNOT\nEdition du = 150622 Né (e) le: 06/12/1979\nHématologie\nHEMATIES 4,88\nLEUCOCYTES 6000';
  const f = analyzeTexts([flou], fam);
  assert.equal(f.issueDate, '2022-06-14');
  assert.equal(f.birthDate, '1979-12-06');
  // Un nom de 4 lettres ou moins coupé ne suffit pas.
  assert.equal(analyzeTexts(['ORDONNANCE\nPatient : M. DUP\nDOLIPRANE'], [{ id: 'x', name: 'Dupuis' }]).ownerId, null);
});
