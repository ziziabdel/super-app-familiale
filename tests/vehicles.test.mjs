import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeTexts, vehicleFromText } from '../js/recognize.js';
import { plateKey, cleanVin, parseAmount, plateText } from '../js/vehicles.js';

// Documents fictifs, au format marocain.
const CARTE_GRISE = `ROYAUME DU MAROC
CERTIFICAT D'IMMATRICULATION
Numéro d'immatriculation : 12345 | i | 6
Immatriculation antérieure : WW 456789
Première mise en circulation : 15/03/2019
Mutation le : 02/11/2022
Propriétaire : DUPONT JEAN
Fin de validité : 01/11/2032
Marque : DACIA
Genre : VP
Modèle : LOGAN
Type carburant : Diesel
N° du châssis : UU1LSDAEH61234567
Puissance fiscale : 6
Nombre de places : 5`;

test('carte grise : données de la voiture lues', () => {
  const r = analyzeTexts([CARTE_GRISE], [{ id: 'm1', name: 'Jean Dupont' }]);
  assert.equal(r.module, 'vehicules');
  assert.equal(r.type, 'carte_grise');
  assert.equal(r.issueDate, '2022-11-02');
  assert.equal(r.expiryDate, '2032-11-01');
  assert.equal(r.driverId, 'm1');
  assert.deepEqual(
    { ...r.vehicle, ownerName: undefined },
    { brand: 'Dacia', model: 'Logan', plate: '12345-?-6', vin: 'UU1LSDAEH61234567', fuel: 'diesel', fiscalPower: '6', seats: '5', category: 'voiture', firstReg: '2019-03-15', ownerName: undefined },
  );
});

test('carte grise : lecture de droite à gauche et caractère de trop dans le châssis', () => {
  const v = vehicleFromText("NUMERO D'IMMATRICULATION : 12345 | 6 | I\nN° DU CHASSIS : UU1ILSDAEH61234567");
  assert.equal(v.plate, '12345-?-6');
  assert.equal(v.vin, 'UU1LSDAEH61234567');
});

test('assurance auto : période, assureur, police, assistance', () => {
  const r = analyzeTexts([`WAFA ASSURANCE\nATTESTATION D'ASSURANCE AUTOMOBILE\nPolice N° 2024/AU/556677\nVéhicule : DACIA LOGAN Immatriculation 12345-A-6\nPériode de validité du 01/01/2026 au 31/12/2026\nAssistance 24h/24 : 05 22 11 22 33`]);
  assert.equal(r.type, 'assurance_auto');
  assert.equal(r.issuer, 'Wafa Assurance');
  assert.equal(r.number, '2024/AU/556677');
  assert.equal(r.issueDate, '2026-01-01');
  assert.equal(r.expiryDate, '2026-12-31');
  assert.equal(r.vehicle.plate, '12345-أ-6');
  assert.equal(r.extra.phone, '05 22 11 22 33');
});

test('vignette : année → valable jusqu’au 31 décembre, montant', () => {
  const r = analyzeTexts([`Vignette automobile - Taxe spéciale annuelle sur les véhicules\nAnnée : 2026\nImmatriculation : 12345-6\nMontant payé : 700,00 DH\nDate de paiement : 12/01/2026`]);
  assert.equal(r.type, 'vignette');
  assert.equal(r.issueDate, '2026-01-12');
  assert.equal(r.expiryDate, '2026-12-31');
  assert.equal(r.extra.amount, 700);
  assert.equal(plateKey(r.vehicle.plate), plateKey('12345-أ-6'));
});

test('visite technique : date, prochaine visite, centre, kilométrage', () => {
  const r = analyzeTexts([`CENTRE DE VISITE TECHNIQUE SALAMA\nPROCES-VERBAL DE VISITE TECHNIQUE\nImmatriculation : 12345 | A | 6\nDate de la visite : 20/05/2026\nKilométrage : 98 450 km\nProchaine visite avant le : 20/05/2027`]);
  assert.equal(r.type, 'visite_technique');
  assert.equal(r.issueDate, '2026-05-20');
  assert.equal(r.expiryDate, '2027-05-20');
  assert.equal(r.issuer, 'Centre de Visite Technique Salama');
  assert.equal(r.extra.km, 98450);
});

test('garage : vidange (entretien) ou réparation, kilométrage, montant, garage', () => {
  const e = analyzeTexts([`GARAGE AL AMAL\nFACTURE N° 1452 du 03/04/2026\nVéhicule : Dacia Logan 12345-A-6   Kilométrage : 97 800\nVidange huile moteur\nFiltre à huile\nMain d'oeuvre\nMontant HT : 1 041,67\nTOTAL TTC : 1 250,00 DH`]);
  assert.equal(e.type, 'entretien');
  assert.equal(e.titleHint, 'Vidange');
  assert.equal(e.issuer, 'Garage Al Amal');
  assert.deepEqual(e.extra, { km: 97800, amount: 1250 });
  assert.equal(e.issueDate, '2026-04-03');
  const r = analyzeTexts([`GARAGE MODERNE\nFacture du 10/06/2026\nImmatriculation 12345 | A | 6\nRemplacement plaquettes de frein\nDisques de frein\nNet à payer : 2.180,50 DH`]);
  assert.equal(r.type, 'reparation');
  assert.equal(r.extra.amount, 2180.5);
});

test('pas de faux véhicule : assurance habitation, ordonnance, facture quelconque', () => {
  assert.equal(analyzeTexts(['ATTESTATION D\'ASSURANCE HABITATION\nMultirisque habitation\nDu 01/01/2026 au 31/12/2026'])?.module, 'maison');
  assert.notEqual(analyzeTexts(['Dr Martin\nOrdonnance\nPatient : M. Durand\nDoliprane 1000 mg'])?.module, 'vehicules');
  assert.notEqual(analyzeTexts(['FACTURE\nLibrairie du centre\nTotal TTC 45,00'])?.module, 'vehicules');
});

test('immatriculation : comparaison sans la lettre arabe, affichage dans le bon ordre', () => {
  assert.equal(plateKey('12345-أ-6'), plateKey('12345 | A | 6'));
  assert.equal(plateKey('12345-?-6'), '12345-6');
  assert.notEqual(plateKey('12345-أ-6'), plateKey('12345-أ-26'));
  assert.equal(plateKey('WW 123456'), 'WW123456');
  assert.equal(plateText('12345-أ-6'), '12345-\u200Eأ\u200E-6');
  assert.equal(plateText(plateText('12345-أ-6')), plateText('12345-أ-6'));
  assert.equal(cleanVin('VF1RFB000123'), '');
  assert.equal(cleanVin('VF1RFBOO012345678'), 'VF1RFB00012345678');
  assert.equal(parseAmount('1 234,50'), 1234.5);
  assert.equal(parseAmount('1.234'), 1234);
  assert.equal(parseAmount('850.00'), 850);
});
