import test from 'node:test';
import assert from 'node:assert/strict';
import { checkDigit, parseMRZ, analyzeTexts, matchMember, inferRelation } from '../js/recognize.js';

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

test('avis d’impôt : rangé dans « Finances et impôts »', () => {
  const r = analyzeTexts(['DIRECTION GÉNÉRALE DES FINANCES PUBLIQUES\nAVIS D’IMPÔT 2025 SUR LES REVENUS'], members);
  assert.equal(r.type, 'impot');
  assert.equal(r.module, 'finances');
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
  assert.equal(r.module, 'garanties');
  assert.equal(r.type, 'facture');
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

// ---------- Tous les documents : classement, personnes, lien de parenté ----------

const foyer = [
  { id: 'me', name: 'Abdelaziz Zizi', relation: 'moi', role: 'admin', birthDate: '1978-05-02' },
  { id: 'sp', name: 'Fatima Zahra Alaoui', relation: 'conjoint', role: 'adulte' },
];

test('bulletin de salaire : espace Travail, salarié lu, organisme', () => {
  const r = analyzeTexts(['BULLETIN DE PAIE\nPériode du 01/11/2026 au 30/11/2026\nSalarié : M. ZIZI Abdelaziz\nMatricule 1204\nSalaire de base 30 000,00\nCotisations CNSS AMO\nNet à payer 24 310,00'], foyer);
  assert.equal(r.module, 'travail');
  assert.equal(r.type, 'salaire');
  assert.equal(r.ownerId, 'me');
});

test('facture Lydec : Logement, intitulé avec l’organisme', () => {
  const r = analyzeTexts(['LYDEC\nFacture d’électricité\nClient : Mme ALAOUI Fatima Zahra\nConsommation 312 kWh\nIndex compteur'], foyer);
  assert.equal(r.module, 'logement');
  assert.equal(r.type, 'energie');
  assert.equal(r.issuer, 'Lydec');
  assert.equal(r.titleHint, 'Facture d’énergie – Lydec');
  assert.equal(r.ownerId, 'sp');
});

test('attestation d’assurance auto : échéance lue (valable du … au …)', () => {
  const r = analyzeTexts(['WAFA ASSURANCE\nATTESTATION D’ASSURANCE AUTOMOBILE\nAssuré : ZIZI Abdelaziz\nVéhicule immatriculé 12345-A-6\nValable du 01/01/2026 au 31/12/2026'], foyer);
  assert.equal(r.module, 'assurances');
  assert.equal(r.type, 'assurance_auto');
  assert.equal(r.expiryDate, '2026-12-31');
  assert.equal(r.issuer, 'Wafa Assurance');
});

test('certificat de scolarité : enfant absent du foyer, lien proposé par le nom et l’âge', () => {
  const r = analyzeTexts(['GROUPE SCOLAIRE LES IRIS\nCERTIFICAT DE SCOLARITÉ\nJe soussigné certifie que l’élève : ZIZI Yasmine\nNée le 14/09/2012\nest inscrite en classe de 3e pour l’année scolaire 2026-2027'], foyer);
  assert.equal(r.module, 'scolarite');
  assert.equal(r.ownerId, null);
  assert.equal(r.holderName, 'Zizi Yasmine');
  assert.equal(r.sex, 'F');
  assert.equal(r.relationHint.relation, 'fille');
});

test('acte de naissance : parents lus, lien déduit du père', () => {
  const r = analyzeTexts(['ROYAUME DU MAROC\nEXTRAIT D’ACTE DE NAISSANCE\nNom : ZIZI\nPrénom : Adam\nNé le 03/02/2015 à Casablanca\nFils de ZIZI ABDELAZIZ et de ALAOUI FATIMA ZAHRA'], foyer);
  assert.equal(r.module, 'identite');
  assert.equal(r.type, 'naissance');
  assert.deepEqual(r.people.map((p) => p.role), ['pere', 'mere']);
  assert.equal(r.relationHint.relation, 'fils');
});

test('lien de parenté : même nom, né bien avant → parent', () => {
  const hint = inferRelation({ holderName: 'Mohamed Zizi', sex: 'M', birthDate: '1950-01-01', people: [] }, foyer);
  assert.equal(hint.relation, 'pere');
});

test('lien de parenté : pas de nom commun ni d’indice → aucune proposition', () => {
  assert.equal(inferRelation({ holderName: 'Karim Benali', birthDate: '1980-01-01', people: [] }, foyer), null);
});

test('texte non reconnu mais lisible : rangé dans « Autres documents »', () => {
  const r = analyzeTexts(['Compte rendu de la réunion des parents du 12 novembre, salle polyvalente, ordre du jour'], foyer);
  assert.equal(r.module, 'divers');
  assert.equal(r.confidence, 'faible');
});

test('attestation de travail qui cite une CIN : pas prise pour une carte d’identité', () => {
  const r = analyzeTexts(['MADEC HPC SA\nATTESTATION DE TRAVAIL\nNous attestons que M. ZIZI Abdelaziz, titulaire de la carte nationale d’identité n° BE123456, est employé en qualité de Directeur depuis le 01/08/2024.\nPour servir et valoir ce que de droit.'], foyer);
  assert.equal(r.module, 'travail');
  assert.equal(r.type, 'attestation_travail');
});

test('carte CNSS : rangée dans Identité et papiers (et non comme simple attestation)', () => {
  const r = analyzeTexts(['ROYAUME DU MAROC\nCAISSE NATIONALE DE SÉCURITÉ SOCIALE\nCARTE D’IMMATRICULATION CNSS\nAMO\nNom : ZIZI Abdelaziz\nN° d’immatriculation 123456789'], foyer);
  assert.equal(r.type, 'vitale');
  assert.equal(r.module, 'identite');
  assert.equal(r.ownerId, 'me');
});

test('visa : type de document des papiers d’identité, lu sur la bande MRV-A', () => {
  const l1 = 'VCFRAZIZI<<ABDELAZIZ'.padEnd(44, '<');
  const num = 'FRA123456';
  const birth = '780502';
  const exp = '270315';
  const l2 = `${num}${checkDigit(num)}MAR${birth}${checkDigit(birth)}M${exp}${checkDigit(exp)}`.padEnd(44, '<');
  const r = analyzeTexts([`VISA\nTYPE C\n${l1}\n${l2}`], foyer);
  assert.equal(r.type, 'visa');
  assert.equal(r.module, 'identite');
  assert.equal(r.expiryDate, '2027-03-15');
  assert.equal(r.ownerId, 'me');
});

test('visa sans bande lisible : reconnu par les mots-clés', () => {
  const r = analyzeTexts(['RÉPUBLIQUE FRANÇAISE\nVISA SCHENGEN\nType de visa : C\nValable du 01/03/2027 au 15/03/2027\nNom : ZIZI Abdelaziz'], foyer);
  assert.equal(r.type, 'visa');
  assert.equal(r.module, 'identite');
  assert.equal(r.expiryDate, '2027-03-15');
});

test('nom mal lu « ZIZ!| » : lu « Zizi »', () => {
  const r = analyzeTexts(['Docteur Claire MARTIN\nMédecine générale\nMonsieur ZIZ!| Mohamed\nORDONNANCE\n1 comprimé matin, midi et soir'], []);
  assert.equal(r.holderName, 'Zizi Mohamed');
});
