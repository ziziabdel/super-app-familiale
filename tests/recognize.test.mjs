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
