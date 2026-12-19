// Chiffrement du coffre, entièrement sur l'appareil (Web Crypto).
//
// Principe :
// - Une clé de données aléatoire (DEK, AES-GCM 256 bits) chiffre tous les éléments.
// - Cette clé est elle-même chiffrée deux fois :
//   1) avec une clé dérivée du mot de passe maître (PBKDF2-SHA256),
//   2) avec une clé dérivée de la clé de secours (affichée une seule fois).
// - Seules les versions chiffrées sont enregistrées. Sans mot de passe ni clé de
//   secours, personne ne peut lire les données, pas même l'éditeur de l'app.

const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();
const dec = new TextDecoder();

export const PBKDF2_ITERATIONS = 600000;
export const RECOVERY_ITERATIONS = 100000;
export const MIN_PASSWORD_LENGTH = 10;

// Alphabet sans caractères ambigus (pas de I, O, 0, 1).
const B32 = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function randomBytes(n) {
  return globalThis.crypto.getRandomValues(new Uint8Array(n));
}

export function toB64(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) {
    s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

export function fromB64(b64) {
  const s = atob(b64);
  const u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  return u8;
}

export function generateRecoveryKey() {
  const bytes = randomBytes(20); // 160 bits -> 32 caractères
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return out.match(/.{4}/g).join('-');
}

export function normalizeRecoveryKey(key) {
  return String(key || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function isValidRecoveryKeyFormat(key) {
  const k = normalizeRecoveryKey(key);
  return k.length === 32 && [...k].every((c) => B32.includes(c));
}

async function deriveKey(secret, salt, iterations) {
  const base = await subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function aesEncrypt(key, data) {
  const iv = randomBytes(12);
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, key, data));
  return { iv, ct };
}

async function aesDecrypt(key, iv, ct) {
  return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv }, key, ct));
}

function importDek(raw) {
  return subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function wrapWithPassword(dekRaw, password) {
  const salt = randomBytes(16);
  const kek = await deriveKey(password, salt, PBKDF2_ITERATIONS);
  const { iv, ct } = await aesEncrypt(kek, dekRaw);
  return { kdf: 'PBKDF2-SHA256', iterations: PBKDF2_ITERATIONS, salt: toB64(salt), iv: toB64(iv), ct: toB64(ct) };
}

async function wrapWithRecovery(dekRaw, recoveryKey) {
  const salt = randomBytes(16);
  const kek = await deriveKey(normalizeRecoveryKey(recoveryKey), salt, RECOVERY_ITERATIONS);
  const { iv, ct } = await aesEncrypt(kek, dekRaw);
  return { kdf: 'PBKDF2-SHA256', iterations: RECOVERY_ITERATIONS, salt: toB64(salt), iv: toB64(iv), ct: toB64(ct) };
}

async function unwrap(wrapped, secret) {
  const kek = await deriveKey(secret, fromB64(wrapped.salt), wrapped.iterations);
  try {
    return await aesDecrypt(kek, fromB64(wrapped.iv), fromB64(wrapped.ct));
  } catch {
    throw new Error('BAD_SECRET');
  }
}

export function checkPasswordRules(password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    return `Le mot de passe doit contenir au moins ${MIN_PASSWORD_LENGTH} caractères.`;
  }
  return null;
}

// Crée un nouveau coffre. Renvoie l'en-tête à enregistrer, la clé de données
// (en mémoire seulement) et la clé de secours à montrer une seule fois.
export async function createVault(password) {
  const rule = checkPasswordRules(password);
  if (rule) throw new Error(rule);
  const dekRaw = randomBytes(32);
  const recoveryKey = generateRecoveryKey();
  const header = {
    format: 'super-app-familiale/vault',
    version: 1,
    createdAt: new Date().toISOString(),
    password: await wrapWithPassword(dekRaw, password),
    recovery: await wrapWithRecovery(dekRaw, recoveryKey),
  };
  const dek = await importDek(dekRaw);
  dekRaw.fill(0);
  return { header, dek, recoveryKey };
}

export async function unlockWithPassword(header, password) {
  const raw = await unwrap(header.password, password);
  const dek = await importDek(raw);
  raw.fill(0);
  return dek;
}

// Mot de passe oublié : la clé de secours permet de définir un nouveau mot de passe.
export async function resetPasswordWithRecovery(header, recoveryKey, newPassword) {
  const rule = checkPasswordRules(newPassword);
  if (rule) throw new Error(rule);
  const raw = await unwrap(header.recovery, normalizeRecoveryKey(recoveryKey));
  const newHeader = { ...header, password: await wrapWithPassword(raw, newPassword) };
  const dek = await importDek(raw);
  raw.fill(0);
  return { header: newHeader, dek };
}

export async function changePassword(header, oldPassword, newPassword) {
  const rule = checkPasswordRules(newPassword);
  if (rule) throw new Error(rule);
  const raw = await unwrap(header.password, oldPassword);
  const newHeader = { ...header, password: await wrapWithPassword(raw, newPassword) };
  raw.fill(0);
  return newHeader;
}

export async function encryptJSON(dek, obj) {
  return aesEncrypt(dek, enc.encode(JSON.stringify(obj)));
}

export async function decryptJSON(dek, iv, ct) {
  return JSON.parse(dec.decode(await aesDecrypt(dek, iv, ct)));
}

export async function encryptBytes(dek, bytes) {
  return aesEncrypt(dek, bytes);
}

export async function decryptBytes(dek, iv, ct) {
  return aesDecrypt(dek, iv, ct);
}
