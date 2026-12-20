// Repérage des doublons, avant l'enregistrement d'un document importé.
// Fonctions pures (sauf l'empreinte du fichier), testables avec Node.
//
// Un document est un doublon s'il s'agit :
// 1. du même fichier (même empreinte SHA-256) ;
// 2. de la même pièce d'identité (même type, même numéro) ;
// 3. du même papier photographié une seconde fois (texte lu presque identique) ;
// 4. du même document de santé (même type, même date, même médecin ou établissement).
// L'empreinte et la signature du texte sont enregistrées dans la fiche, donc chiffrées.

const norm = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();

export async function sha256(blob) {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Empreinte courte d'un mot (FNV-1a, 32 bits).
function hash32(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

const MAX_SIG = 800;
const MONTHS = ['JANVIER', 'FEVRIER', 'MARS', 'AVRIL', 'MAI', 'JUIN', 'JUILLET', 'AOUT', 'SEPTEMBRE', 'OCTOBRE', 'NOVEMBRE', 'DECEMBRE'];

// Dates écrites dans le texte (12/03/2025, 12.03.2025, 12 mars 2025), au format AAAA-MM-JJ.
export function textDates(T) {
  const out = new Set();
  const add = (d, m, y) => {
    if (d >= 1 && d <= 31 && m >= 1 && m <= 12) out.add(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  };
  for (const m of T.matchAll(/\b(\d{1,2})\s?[./-]\s?(\d{1,2})\s?[./-]\s?((?:19|20)\d{2})\b/g)) add(+m[1], +m[2], m[3]);
  for (const m of T.matchAll(new RegExp(`\\b(\\d{1,2})(?:ER)?\\s+(${MONTHS.join('|')})\\s+((?:19|20)\\d{2})\\b`, 'g'))) add(+m[1], MONTHS.indexOf(m[2]) + 1, m[3]);
  return [...out].sort();
}

// Signature du texte : les paires de mots qui se suivent, et les dates. Deux photos du même
// papier partagent la plupart des paires et les mêmes dates ; deux ordonnances du même
// médecin partagent l'en-tête, mais pas la date.
export function textSignature(texts) {
  const T = norm([].concat(texts).filter(Boolean).join('\n'));
  const words = T.split(/[^A-Z0-9]+/).filter((w) => w.length >= 3);
  const set = new Set();
  for (let i = 0; i + 1 < words.length && set.size < MAX_SIG; i++) set.add(hash32(`${words[i]} ${words[i + 1]}`));
  return { b: [...set].sort((a, b) => a - b), d: textDates(T) };
}

// Part de paires communes (indice de Dice), de 0 à 1.
export function similarity(a, b) {
  const x = a?.b ?? [];
  const y = b?.b ?? [];
  if (x.length < 8 || y.length < 8) return 0;
  const B = new Set(y);
  let common = 0;
  for (const v of x) if (B.has(v)) common++;
  return (2 * common) / (x.length + y.length);
}

// Même papier ? Avec des dates des deux côtés, la plus récente (date du document) doit être
// la même, et un texte proche suffit ; sans dates, il faut un texte presque identique.
export function sameText(a, b) {
  const s = similarity(a, b);
  const da = a?.d ?? [];
  const db = b?.d ?? [];
  if (da.length && db.length) return da[da.length - 1] === db[db.length - 1] && s >= 0.45;
  return s >= 0.7;
}

const key = (s) => norm(s).replace(/[^A-Z0-9]/g, '');

// candidate et chaque élément de pool : { sha, sig, type, number, issueDate, issuer }.
// Renvoie { match, reason } pour le premier doublon trouvé, sinon null.
export function findDuplicate(candidate, pool) {
  const c = candidate;
  for (const p of pool) {
    if (c.sha && (p.shas ?? [p.sha]).includes(c.sha)) return { match: p, reason: 'file' };
  }
  for (const p of pool) {
    if (c.type && c.type === p.type && key(c.number).length >= 5 && key(c.number) === key(p.number)) return { match: p, reason: 'number' };
  }
  let best = null;
  for (const p of pool) {
    if (!sameText(c.sig, p.sig)) continue;
    const s = similarity(c.sig, p.sig);
    if (!best || s > best.s) best = { p, s };
  }
  if (best) return { match: best.p, reason: 'text' };
  for (const p of pool) {
    if (c.type && c.type === p.type && c.issueDate && c.issueDate === p.issueDate && key(c.issuer) && key(c.issuer) === key(p.issuer))
      return { match: p, reason: 'meta' };
  }
  return null;
}
