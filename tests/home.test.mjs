import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWifi, wifiString, parseWifiLabel } from '../js/home.js';

test('Wi-Fi : lecture du code QR d’une box', () => {
  assert.deepEqual(parseWifi('WIFI:T:WPA2;S:Livebox-1A2B;P:x7Kq9pLm2wTz;;'), { ssid: 'Livebox-1A2B', password: 'x7Kq9pLm2wTz', security: 'WPA', hidden: false });
  assert.deepEqual(parseWifi('WIFI:S:Invités;T:nopass;;'), { ssid: 'Invités', password: '', security: 'nopass', hidden: false });
  assert.equal(parseWifi('https://exemple.fr'), null);
  assert.equal(parseWifi('WIFI:T:WPA;P:abc;;'), null); // pas de nom de réseau
});

test('Wi-Fi : caractères spéciaux protégés, réseau masqué', () => {
  const net = { ssid: 'Maison; "Zizi"', password: 'a\\b:c,d;e', security: 'WPA', hidden: true };
  const s = wifiString(net);
  assert.equal(s, 'WIFI:T:WPA;S:Maison\\; \\"Zizi\\";P:a\\\\b\\:c\\,d\\;e;H:true;;');
  assert.deepEqual(parseWifi(s), net);
  assert.equal(wifiString({ ssid: 'Ouvert', password: '', security: 'WPA' }), 'WIFI:T:nopass;S:Ouvert;;');
  assert.equal(wifiString({ ssid: 'Vieux', password: '1234567890', security: 'WEP' }), 'WIFI:T:WEP;S:Vieux;P:1234567890;;');
});

test('Wi-Fi : étiquette sans code QR, lue en texte', () => {
  const r = parseWifiLabel('Livebox 6\nSSID : Livebox-1A2B\nClé de sécurité : x7Kq 9pLm 2wTz\nS/N : 123');
  assert.deepEqual(r, { ssid: 'Livebox-1A2B', password: 'x7Kq9pLm2wTz', security: 'WPA', hidden: false });
  const r2 = parseWifiLabel('Nom du réseau\nFreebox-AB12CD\nMot de passe Wi-Fi\nfrb-4xk9-22mm');
  assert.equal(r2.ssid, 'Freebox-AB12CD');
  assert.equal(r2.password, 'frb-4xk9-22mm');
  assert.equal(parseWifiLabel('Facture EDF\nMontant 84,20'), null);
});
