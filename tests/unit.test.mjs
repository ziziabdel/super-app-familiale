import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../js/crypto.js';
import { expiryStatus, describeExpiry, daysUntil, parseISODate, formatDateFR } from '../js/dates.js';

const NOW = new Date(2026, 11, 19, 10, 0); // 19 décembre 2026

test('dates : jours restants et statut', () => {
  assert.equal(daysUntil('2026-12-19', NOW), 0);
  assert.equal(daysUntil('2026-12-29', NOW), 10);
  assert.equal(daysUntil('2026-12-01', NOW), -18);
  assert.equal(parseISODate('2026-02-30'), null);
  assert.deepEqual(expiryStatus('', 90, NOW), { level: 'none', days: null });
  assert.equal(expiryStatus('2026-12-01', 90, NOW).level, 'expired');
  assert.equal(expiryStatus('2027-02-01', 90, NOW).level, 'soon');
  assert.equal(expiryStatus('2028-01-01', 90, NOW).level, 'ok');
  assert.equal(describeExpiry({ level: 'soon', days: 1 }), 'Expire dans 1 jour');
  assert.equal(describeExpiry({ level: 'expired', days: -3 }), 'Expiré depuis 3 jours');
  assert.equal(formatDateFR('2027-03-05'), '5 mars 2027');
});

test('clé de secours : format', () => {
  const key = C.generateRecoveryKey();
  assert.match(key, /^([A-HJ-NP-Z2-9]{4}-){7}[A-HJ-NP-Z2-9]{4}$/);
  assert.ok(C.isValidRecoveryKeyFormat(key.toLowerCase().replaceAll('-', ' ')));
  assert.ok(!C.isValidRecoveryKeyFormat('ABCD-1234'));
});

test('coffre : création, déverrouillage, mauvais mot de passe', async () => {
  const { header, dek, recoveryKey } = await C.createVault('mot-de-passe-solide');
  assert.ok(!JSON.stringify(header).includes('mot-de-passe-solide'));
  const { iv, ct } = await C.encryptJSON(dek, { secret: 'passeport 12AB34567' });
  assert.ok(!new TextDecoder().decode(ct).includes('12AB34567'));

  const dek2 = await C.unlockWithPassword(header, 'mot-de-passe-solide');
  assert.deepEqual(await C.decryptJSON(dek2, iv, ct), { secret: 'passeport 12AB34567' });

  await assert.rejects(C.unlockWithPassword(header, 'mauvais-mot-de-passe'), /BAD_SECRET/);

  // Mot de passe oublié : la clé de secours permet d'en définir un nouveau.
  const reset = await C.resetPasswordWithRecovery(header, recoveryKey, 'nouveau-mot-de-passe');
  assert.deepEqual(await C.decryptJSON(reset.dek, iv, ct), { secret: 'passeport 12AB34567' });
  const dek3 = await C.unlockWithPassword(reset.header, 'nouveau-mot-de-passe');
  assert.deepEqual(await C.decryptJSON(dek3, iv, ct), { secret: 'passeport 12AB34567' });
  await assert.rejects(C.resetPasswordWithRecovery(header, C.generateRecoveryKey(), 'autre-mot-de-passe'), /BAD_SECRET/);

  // Changement de mot de passe.
  const changed = await C.changePassword(header, 'mot-de-passe-solide', 'encore-un-autre-mdp');
  await assert.rejects(C.unlockWithPassword(changed, 'mot-de-passe-solide'), /BAD_SECRET/);
  await C.unlockWithPassword(changed, 'encore-un-autre-mdp');
});

test('coffre : mot de passe trop court refusé', async () => {
  await assert.rejects(C.createVault('court'), /au moins/);
});

test('fichiers : chiffrement binaire', async () => {
  const { dek } = await C.createVault('mot-de-passe-solide');
  const bytes = new Uint8Array([1, 2, 3, 250, 255]);
  const { iv, ct } = await C.encryptBytes(dek, bytes);
  assert.deepEqual(await C.decryptBytes(dek, iv, ct), bytes);
  assert.deepEqual(C.fromB64(C.toB64(bytes)), bytes);
});
