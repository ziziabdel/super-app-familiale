// Doublons : node --test tests/dupes.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { textSignature, similarity, sameText, findDuplicate, textDates } from '../js/dupes.js';

const ORDO = `Docteur Pierre DURAND
Médecin généraliste
8 avenue Jean Jaurès 69007 LYON
Tél. 04 78 61 22 30 N° RPPS 10101234567
Lyon, le 7 octobre 2025
Mme BENALI Fatima
AMOXICILLINE 1 g 1 comprimé matin et soir pendant 7 jours
PARACETAMOL 1 g 1 comprimé toutes les 6 heures si douleur
ESOMEPRAZOLE 20 mg 1 gélule le matin à jeun QSP 1 mois`;

// Seconde photo du même papier : quelques mots mal lus ou perdus.
const ORDO_PHOTO2 = ORDO.replace('Jaurès', 'Jaures').replace('toutes les 6 heures', 'toutes les 6 heurcs').replace('QSP 1 mois', '');
// Autre ordonnance du même médecin, pour la même patiente.
const ORDO_AUTRE = ORDO.replace('7 octobre 2025', '2 décembre 2025')
  .replace('AMOXICILLINE 1 g 1 comprimé matin et soir pendant 7 jours', 'VENTOLINE 100 µg 2 bouffées en cas de gêne respiratoire')
  .replace('PARACETAMOL 1 g 1 comprimé toutes les 6 heures si douleur', 'PREDNISOLONE 20 mg 2 comprimés le matin pendant 5 jours')
  .replace('ESOMEPRAZOLE 20 mg 1 gélule le matin à jeun QSP 1 mois', 'SERUM PHYSIOLOGIQUE lavage de nez 3 fois par jour');

test('dates du texte, en chiffres et en lettres', () => {
  assert.deepEqual(textDates('NE LE 03/04/1950 — LYON, LE 12 SEPTEMBRE 2025'), ['1950-04-03', '2025-09-12']);
});

test('même papier photographié deux fois : même texte', () => {
  assert.ok(sameText(textSignature([ORDO]), textSignature([ORDO_PHOTO2])));
});

test('autre ordonnance du même médecin : pas un doublon', () => {
  const a = textSignature([ORDO]);
  const b = textSignature([ORDO_AUTRE]);
  assert.ok(similarity(a, b) > 0.2, 'en-tête commun');
  assert.equal(sameText(a, b), false);
});

test('même fichier : repéré par son empreinte, y compris parmi plusieurs fichiers', () => {
  const r = findDuplicate({ sha: 'abc' }, [{ shas: ['zzz', 'abc'], label: 'x' }]);
  assert.equal(r.reason, 'file');
});

test('même pièce d’identité : même type et même numéro', () => {
  assert.equal(findDuplicate({ type: 'cni', number: 'x4rt bpfw4' }, [{ type: 'cni', number: 'X4RTBPFW4' }]).reason, 'number');
  assert.equal(findDuplicate({ type: 'passeport', number: 'X4RTBPFW4' }, [{ type: 'cni', number: 'X4RTBPFW4' }]), null);
});

test('même document de santé : type, date et médecin identiques', () => {
  const doc = { type: 'ordonnance', issueDate: '2025-10-07', issuer: 'Dr Pierre Durand' };
  assert.equal(findDuplicate({ ...doc, issuer: 'DR PIERRE DURAND' }, [doc]).reason, 'meta');
  assert.equal(findDuplicate({ ...doc, issueDate: '2025-12-02' }, [doc]), null);
});

test('rien en commun : pas de doublon', () => {
  assert.equal(findDuplicate({ sha: 'a', sig: textSignature([ORDO]), type: 'ordonnance' }, [{ sha: 'b', sig: textSignature(['LABORATOIRE HEMOGRAMME GLYCEMIE 12/09/2025 PLAQUETTES LEUCOCYTES HEMATIES CHOLESTEROL CREATININE']), type: 'analyses' }]), null);
});
