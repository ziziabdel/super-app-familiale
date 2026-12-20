// Reconnaissance de la nature d'un document à partir du texte lu (OCR).
// Fonctions pures, sans accès au navigateur : testables avec Node.
//
// 1. Bande MRZ (lignes de « < » en bas des passeports, cartes d'identité et titres
//    de séjour) : lue selon la norme OACI 9303, avec vérification des chiffres de
//    contrôle. Résultat « sûr » quand les contrôles passent.
// 2. Sinon, mots-clés imprimés sur le document (« PERMIS DE CONDUIRE »…) et dates
//    repérées près de leurs libellés. Résultat « probable ».

const norm = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();

import { BRANDS, brandLabel, cleanVin, parseAmount } from './vehicles.js';

// ---------- MRZ ----------

const CHAR_VALUE = (c) => {
  if (c >= '0' && c <= '9') return c.charCodeAt(0) - 48;
  if (c >= 'A' && c <= 'Z') return c.charCodeAt(0) - 55;
  return 0; // « < »
};

export function checkDigit(field) {
  const w = [7, 3, 1];
  let sum = 0;
  for (let i = 0; i < field.length; i++) sum += CHAR_VALUE(field[i]) * w[i % 3];
  return String(sum % 10);
}

// Confusions fréquentes de l'OCR entre lettres et chiffres.
const TO_DIGIT = { O: '0', Q: '0', D: '0', U: '0', I: '1', L: '1', T: '1', Z: '2', S: '5', B: '8', G: '6', A: '4', '<': '0' };
const TO_ALPHA = { 0: 'O', 1: 'I', 2: 'Z', 5: 'S', 8: 'B', 6: 'G', 4: 'A' };
const digits = (s) => [...s].map((c) => TO_DIGIT[c] ?? c).join('');
const alphas = (s) => [...s].map((c) => TO_ALPHA[c] ?? c).join('');

// Numéro de document alphanumérique : si le contrôle échoue, on essaie de corriger
// une ou deux confusions lettre/chiffre jusqu'à retrouver le bon chiffre de contrôle.
function fixAlnum(field, cd, maxSwaps = 2) {
  const want = digits(cd);
  if (checkDigit(field) === want) return { value: field, ok: true };
  if (!maxSwaps) return { value: field, ok: false };
  const swap = { ...TO_DIGIT, ...TO_ALPHA };
  delete swap['<'];
  const spots = [...field].map((c, i) => (swap[c] ? i : -1)).filter((i) => i >= 0);
  for (const i of spots) {
    const v = field.slice(0, i) + swap[field[i]] + field.slice(i + 1);
    if (checkDigit(v) === want) return { value: v, ok: true };
  }
  for (let a = 0; a < spots.length && maxSwaps > 1; a++) {
    for (let b = a + 1; b < spots.length; b++) {
      const arr = [...field];
      arr[spots[a]] = swap[arr[spots[a]]];
      arr[spots[b]] = swap[arr[spots[b]]];
      const v = arr.join('');
      if (checkDigit(v) === want) return { value: v, ok: true };
    }
  }
  return { value: field, ok: false };
}

// Numéro dans une ligne MRZ : si l'OCR a ajouté un caractère parasite (X4ARTBPFW au lieu
// de X4RTBPFW), on essaie de le retirer pour retrouver le bon chiffre de contrôle.
// On essaie d'abord les corrections les plus simples : un chiffre de contrôle qui tombe
// juste par hasard après deux substitutions est moins probable qu'un caractère en trop.
function fixNumber(line, start, len) {
  const field = line.slice(start, start + len);
  const wide = line.slice(start, start + len + 1);
  const dropped = (swaps) => {
    // Seulement si un vrai chiffre suit : c'est alors le chiffre de contrôle, décalé d'un cran.
    if (!/\d/.test(line[start + len + 1] ?? '')) return null;
    for (let k = 0; k <= len; k++) {
      const v = fixAlnum(wide.slice(0, k) + wide.slice(k + 1), line[start + len + 1] ?? '', swaps);
      if (v.ok && /\d/.test(v.value)) return v;
    }
    return null;
  };
  for (const swaps of [0, 1, 2]) {
    const direct = fixAlnum(field, line[start + len], swaps);
    if (direct.ok) return direct;
    const v = swaps < 2 && dropped(swaps);
    if (v) return v;
  }
  return { value: field, ok: false };
}

function mrzDate(yymmdd, kind, now = new Date()) {
  if (!/^\d{6}$/.test(yymmdd)) return '';
  const yy = Number(yymmdd.slice(0, 2));
  const mm = yymmdd.slice(2, 4);
  const dd = yymmdd.slice(4, 6);
  if (Number(mm) < 1 || Number(mm) > 12 || Number(dd) < 1 || Number(dd) > 31) return '';
  const cur = now.getUTCFullYear() % 100;
  const century = kind === 'birth' ? (yy > cur ? 1900 : 2000) : yy >= 70 ? 1900 : 2000;
  return `${century + yy}-${mm}-${dd}`;
}

const title = (s) =>
  s
    .toLowerCase()
    .split(/([ -])/)
    .map((p) => (p.length > 1 ? p[0].toUpperCase() + p.slice(1) : p))
    .join('');

function names(field) {
  // Nom et prénoms séparés par « << » ; au-delà, que du remplissage (et parfois du bruit d'OCR).
  const [sur, given = ''] = field.replace(/<+$/, '').split(/<<+/);
  const clean = (s) => title(alphas(s).replace(/</g, ' ').replace(/\s+/g, ' ').trim());
  return { surname: clean(sur), givenNames: clean(given) };
}

// Isole les lignes qui ressemblent à une MRZ dans un texte OCR.
export function mrzLines(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((l) =>
      norm(l)
        .replace(/[«‹＜]/g, '<')
        .replace(/\s+/g, '')
        .replace(/[^A-Z0-9<]/g, ''),
    )
    .filter((l) => l.length >= 28 && (l.includes('<<') || /^[A-Z0-9<]{30,44}$/.test(l)));
}

const fit = (l, n) => (l.length >= n ? l.slice(0, n) : l.padEnd(n, '<'));

function typeFromCode(code, state) {
  if (code[0] === 'P') return 'passeport';
  if (code === 'ID') return 'cni';
  if (code[0] === 'I' || code[0] === 'A' || code[0] === 'C') return state === 'FRA' && code !== 'ID' ? 'sejour' : 'cni';
  return 'autre';
}

function parseTD3(l1, l2) {
  // Passeport : 2 lignes de 44 caractères.
  l1 = fit(l1, 44);
  l2 = fit(l2, 44);
  const num = fixNumber(l2, 0, 9);
  const birth = digits(l2.slice(13, 19));
  const expiry = digits(l2.slice(21, 27));
  const checks = [num.ok, checkDigit(birth) === digits(l2[19]), checkDigit(expiry) === digits(l2[27])];
  return {
    format: 'TD3',
    type: 'passeport',
    state: alphas(l1.slice(2, 5)),
    ...names(l1.slice(5)),
    number: num.value.replace(/<+$/, ''),
    nationality: alphas(l2.slice(10, 13)),
    birthDate: mrzDate(birth, 'birth'),
    expiryDate: mrzDate(expiry, 'expiry'),
    checks,
  };
}

function parseTD1(l1, l2, l3) {
  // Nouvelle carte d'identité, titre de séjour : 3 lignes de 30 caractères.
  l1 = fit(l1, 30);
  l2 = fit(l2, 30);
  l3 = fit(l3, 30);
  const code = alphas(l1.slice(0, 2)).replace(/<$/, '');
  const state = alphas(l1.slice(2, 5));
  const num = fixNumber(l1, 5, 9);
  const birth = digits(l2.slice(0, 6));
  const expiry = digits(l2.slice(8, 14));
  const checks = [num.ok, checkDigit(birth) === digits(l2[6]), checkDigit(expiry) === digits(l2[14])];
  return {
    format: 'TD1',
    type: typeFromCode(code, state),
    state,
    ...names(l3),
    number: num.value.replace(/<+$/, ''),
    nationality: alphas(l2.slice(15, 18)),
    birthDate: mrzDate(birth, 'birth'),
    expiryDate: mrzDate(expiry, 'expiry'),
    checks,
  };
}

function parseFrenchOldId(l1, l2) {
  // Ancienne carte d'identité française (avant 2021) : 2 lignes de 36 caractères,
  // sans date d'expiration dans la bande.
  l1 = fit(l1, 36);
  l2 = fit(l2, 36);
  const num = digits(l2.slice(0, 12));
  const birth = digits(l2.slice(27, 33));
  const checks = [checkDigit(num) === digits(l2[12]), checkDigit(birth) === digits(l2[33])];
  // Au-delà de « << », seulement du remplissage : un caractère isolé y est du bruit d'OCR.
  const part = (s) => title(alphas(s.split(/<<+/)[0]).replace(/<+/g, ' ').trim());
  const surname = part(l1.slice(5, 30));
  // Ancien format : prénoms séparés par « << » (JEAN<<PIERRE) ; on écarte les caractères isolés.
  const givenNames = title(
    alphas(l2.slice(13, 27))
      .split(/<<+/)
      .map((p) => p.replace(/<+/g, ' ').trim())
      .filter((p) => p.length >= 2)
      .join(' '),
  );
  return { format: 'TD2-FR', type: 'cni', state: 'FRA', surname, givenNames, number: num, nationality: 'FRA', birthDate: mrzDate(birth, 'birth'), expiryDate: '', checks };
}

function parseTD2(l1, l2) {
  l1 = fit(l1, 36);
  l2 = fit(l2, 36);
  const code = alphas(l1.slice(0, 2)).replace(/<$/, '');
  const state = alphas(l1.slice(2, 5));
  const num = fixNumber(l2, 0, 9);
  const birth = digits(l2.slice(13, 19));
  const expiry = digits(l2.slice(21, 27));
  const checks = [num.ok, checkDigit(birth) === digits(l2[19]), checkDigit(expiry) === digits(l2[27])];
  return {
    format: 'TD2',
    type: typeFromCode(code, state),
    state,
    ...names(l1.slice(5)),
    number: num.value.replace(/<+$/, ''),
    nationality: alphas(l2.slice(10, 13)),
    birthDate: mrzDate(birth, 'birth'),
    expiryDate: mrzDate(expiry, 'expiry'),
    checks,
  };
}

export function parseMRZ(text) {
  const lines = mrzLines(text);
  const results = [];
  for (let i = 0; i < lines.length; i++) {
    const a = lines[i];
    const b = lines[i + 1];
    const c = lines[i + 2];
    if (/^P[A-Z0-9<]/.test(a) && b && a.length >= 40 && b.length >= 40) results.push(parseTD3(a, b));
    else if (/^IDFRA/.test(alphas(a.slice(0, 5))) && b && /^\d{4}/.test(digits(b.slice(0, 4))) && a.length >= 33 && a.length <= 38)
      results.push(parseFrenchOldId(a, b));
    else if (/^[IAC]/.test(a) && b && c && a.length <= 32 && b.length <= 32 && c.length <= 32) results.push(parseTD1(a, b, c));
    else if (/^[IAC]/.test(a) && b && a.length >= 33 && a.length <= 38) results.push(parseTD2(a, b));
  }
  if (!results.length) return null;
  // On garde la lecture qui passe le plus de contrôles.
  results.sort((x, y) => y.checks.filter(Boolean).length - x.checks.filter(Boolean).length);
  const best = results[0];
  const passed = best.checks.filter(Boolean).length;
  return { ...best, valid: passed === best.checks.length, passed };
}

// ---------- Mots-clés et dates ----------

const TYPE_KEYWORDS = [
  ['passeport', /PASSEPORT|PASSPORT/],
  ['sejour', /TITRE DE SEJOUR|RESIDENCE PERMIT|CARTE DE RESIDENT|CARTE DE SEJOUR/],
  ['cni', /CARTE NATIONALE D.?IDENTITE|IDENTITY CARD|CARTE D.?IDENTITE/],
  ['permis', /PERMIS DE CONDUIRE|DRIVING LICEN|FUHRERSCHEIN/],
  ['livret', /LIVRET DE FAMILLE/],
  ['mariage', /ACTE DE MARIAGE/],
  ['naissance', /ACTE DE NAISSANCE|EXTRAIT D.?ACTE DE NAISSANCE/],
  ['vitale', /CARTE VITALE/],
  ['electorale', /CARTE ELECTORALE|LISTE ELECTORALE/],
];

// Les mêmes, en expressions tolérantes aux fautes de lecture.
const TYPE_PHRASES = [
  ['passeport', ['PASSEPORT', 'PASSPORT']],
  ['sejour', ['TITRE DE SEJOUR', 'CARTE DE RESIDENT', 'CARTE DE SEJOUR', 'RESIDENCE PERMIT']],
  ['cni', ['CARTE NATIONALE D IDENTITE', 'CARTE D IDENTITE', 'IDENTITY CARD']],
  ['permis', ['PERMIS DE CONDUIRE', 'DRIVING LICENCE']],
  ['livret', ['LIVRET DE FAMILLE']],
  ['mariage', ['ACTE DE MARIAGE']],
  ['naissance', ['ACTE DE NAISSANCE']],
  ['vitale', ['CARTE VITALE']],
  ['electorale', ['CARTE ELECTORALE']],
];

// Documents prévus dans d'autres espaces (pas encore disponibles) : on donne un intitulé.
const OTHER_KEYWORDS = [
  ['Avis d’impôt', 'Finances et impôts', /AVIS D.?IMPOT|IMPOT SUR LE REVENU|AVIS DE TAXE/],
  ['Bulletin de salaire', 'Travail et carrière', /BULLETIN DE (PAIE|SALAIRE)/],
  ['Facture', 'Achats et garanties', /\bFACTURE\b/],
  ['Contrat', 'Contrats et abonnements', /\bCONTRAT\b/],
  ['Attestation d’assurance', 'Assurances et protection sociale', /ATTESTATION D.?ASSURANCE|RESPONSABILITE CIVILE/],
  ['Attestation de droits', 'Assurances et protection sociale', /ASSURANCE MALADIE|ATTESTATION DE DROITS/],
];

// Documents du logement : rangés dans l'espace « Maison ». La quittance passe avant le bail
// (elle le cite), l'assurance habitation avant les autres attestations.
const HOME_KEYWORDS = [
  ['quittance', 'Quittance de loyer', /QUITTANCE DE LOYER|QUITTANCE\b.{0,40}\bLOYER/],
  ['propriete', 'Titre de propriété', /TITRE DE PROPRIETE|ACTE DE VENTE|ATTESTATION DE PROPRIETE|ATTESTATION NOTARIEE|ACTE AUTHENTIQUE DE VENTE/],
  ['bail', 'Bail de location', /CONTRAT DE LOCATION|BAIL D.?HABITATION|\bBAIL\b.{0,60}\b(?:LOCATAIRE|BAILLEUR|LOGEMENT)|\b(?:LOCATAIRE|BAILLEUR)\b.{0,200}\bBAIL\b/s],
  ['assurance_hab', 'Assurance habitation', /ASSURANCE HABITATION|MULTIRISQUE HABITATION|MULTI.RISQUES? HABITATION|ASSURANCE DE L.?HABITATION/],
  ['taxe', 'Taxe foncière', /TAXE FONCIERE|TAXES? FONCIERES|TAXE D.?HABITATION/],
];

// Documents de véhicule : rangés dans l'espace « Véhicules ». Ordre : du plus précis au plus général.
// ctx : il faut aussi une mention d'un véhicule (pour ne pas prendre une assurance habitation ou
// une facture quelconque pour un document de la voiture).
const VEH_CTX = /\bVEHICULE|\bAUTOMOBILE|IMMATRICUL|\bMATRICULE|\bVOITURE|\bCHASSIS|KILOMETRAGE|\bKMS?\b|\bMOTO\b/;
const VEHICLE_RULES = [
  ['vignette', 'Vignette', /\bVIGNETTE\b|TAXE SPECIALE ANNUELLE SUR LES VEHICULES|\bT\.?S\.?A\.?V\b/],
  ['visite_technique', 'Visite technique', /VISITE TECHNIQUE|CONTROLE TECHNIQUE|CENTRE DE VISITE|PROCES.VERBAL DE VISITE/],
  ['constat', 'Constat d’accident', /CONSTAT AMIABLE|CONSTAT D.?ACCIDENT|DECLARATION DE SINISTRE|DECLARATION D.?ACCIDENT/],
  ['assurance_auto', 'Assurance auto', /ATTESTATION D.?ASSURANCE|CARTE VERTE|CARTE INTERNATIONALE D.?ASSURANCE|ASSURANCE AUTOMOBILE|POLICE D.?ASSURANCE|CONTRAT D.?ASSURANCE|RESPONSABILITE CIVILE/, true],
  ['carte_grise', 'Carte grise', /CERTIFICAT D.?IMMATRICULATION|CARTE GRISE|MISE EN CIRCULATION|M\.\s?C\.? AU MAROC/],
  ['credit', 'Crédit auto', /CREDIT AUTO|CREDIT.BAIL|LEASING|LOCATION AVEC OPTION D.?ACHAT|\bLOA\b|LOCATION LONGUE DUREE/, true],
  ['achat', 'Achat du véhicule', /CERTIFICAT DE CESSION|DECLARATION DE CESSION|VENTE D.?UN VEHICULE|VEHICULE NEUF|BON DE COMMANDE/, true],
];
const SERVICE_WORDS = /VIDANGE|REVISION|ENTRETIEN|FILTRE A (?:HUILE|AIR|GASOIL|CARBURANT)|FILTRE HABITACLE|PNEUS?\b|PNEUMATIQUES?|GEOMETRIE|PARALLELISME|EQUILIBRAGE/g;
const REPAIR_WORDS = /\bGARAGE\b|MAIN D.?OEUVRE|CARROSSERIE|\bMECANIQUE\b|PLAQUETTES|DISQUES? DE FREIN|EMBRAYAGE|AMORTISSEURS?|COURROIE|DIAGNOSTIC (?:AUTO|ELECTRONIQUE)|PIECES? DE RECHANGE|BATTERIE|ALTERNATEUR|DEMARREUR|RADIATEUR|PARE.BRISE|ECHAPPEMENT/g;
const INSURERS = ['WAFA ASSURANCE', 'AXA', 'SANLAM', 'SAHAM', 'RMA', 'ATLANTASANAD', 'ATLANTA', 'SANAD', 'ALLIANZ', 'MAMDA', 'MCMA', 'WATANIYA', 'ZURICH', 'LA MAROCAINE VIE', 'MATU', 'AMANA', 'MAROCAINE DES ASSURANCES'];

const DATE_RE = /(\d{1,2})\s?[./ -]\s?(\d{1,2})\s?[./ -]\s?((?:19|20)\d{2})/;

function toISO(m) {
  if (!m) return '';
  const d = Number(m[1]);
  const mo = Number(m[2]);
  if (d < 1 || d > 31 || mo < 1 || mo > 12) return '';
  return `${m[3]}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

// Dates d'identité : délivrance et fin de validité, jamais la date de naissance.
function datesFromText(T, type, birth = '') {
  const L = labelledDates(T, type);
  birth ||= L.birth[0] ?? '';
  const notBirth = (list) => list.filter((d) => d !== birth);
  let issueDate = notBirth(L.issue)[0] ?? '';
  let expiryDate = notBirth(L.expiry)[0] ?? '';
  // Délivré avant la naissance : impossible, la lecture s'est trompée de colonne.
  if (birth && issueDate && issueDate < birth) issueDate = '';
  if (issueDate && expiryDate && expiryDate < issueDate) [issueDate, expiryDate] = [expiryDate, issueDate];
  return { issueDate, expiryDate, birthDate: birth };
}

function numberFromText(T, type) {
  if (type === 'permis') {
    const m = /\b5\s?[.)]\s*([A-Z0-9]{6,15})\b/.exec(T);
    if (m) return m[1];
  }
  const m = /\b(?:N[O°º]|NUMERO|NUMBER)\s*[.:]?\s*([A-Z0-9]{6,15})\b/.exec(T);
  return m && /\d/.test(m[1]) ? m[1] : '';
}

// ---------- Recherche tolérante aux fautes de lecture ----------

// Distance d'édition (Levenshtein), arrêtée dès qu'elle dépasse max.
function editDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < best) best = cur[j];
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

const allowedErrors = (len) => (len <= 4 ? 0 : len <= 8 ? 1 : len <= 14 ? 2 : 3);

// Index des mots du texte (lettres et chiffres), pour chercher des expressions.
export function wordIndex(T) {
  const words = T.split(/[^A-Z0-9]+/).filter(Boolean).slice(0, 2500);
  return { words, joined: ` ${words.join(' ')} `, set: new Set(words) };
}

// L'expression est-elle présente, à quelques fautes d'OCR près ?
// Les mots peuvent aussi avoir été collés ou coupés par la lecture.
export function hasPhrase(idx, phrase) {
  const pw = norm(phrase).split(/[^A-Z0-9]+/).filter(Boolean);
  if (!pw.length) return false;
  if (idx.joined.includes(` ${pw.join(' ')} `)) return true;
  const target = pw.join('');
  const max = allowedErrors(target.length);
  if (max === 0) return pw.length === 1 ? idx.set.has(target) : false;
  const { words } = idx;
  for (let n = Math.max(1, pw.length - 1); n <= pw.length + 1; n++) {
    for (let i = 0; i + n <= words.length; i++) {
      let cand = words[i];
      for (let k = 1; k < n; k++) cand += words[i + k];
      if (Math.abs(cand.length - target.length) > max) continue;
      // Une seule faute : acceptée partout. Deux ou plus : la première lettre doit être juste,
      // sinon CARDIOLOGIE passerait pour RADIOLOGIE, EJECTION pour INJECTION.
      const d = editDistance(cand, target, max);
      if (d <= 1 || (d <= max && cand[0] === target[0])) return true;
    }
  }
  return false;
}

// ---------- Documents de santé ----------

// [type, mots forts (3 points), mots d'appoint (1 point)]
const HEALTH_RULES = [
  ['ordonnance', ['ORDONNANCE', 'ORDONNANCE BIZONE', 'PRESCRIPTION MEDICALE', 'FAIRE PRATIQUER', 'FAIRE REALISER'], ['SEANCES', 'REEDUCATION', 'KINESITHERAPEUTE', 'INFIRMIER', 'INFIRMIERE', 'A DOMICILE', 'QSP', 'POSOLOGIE', 'COMPRIME', 'COMPRIMES', 'GELULE', 'GELULES', 'PAR JOUR', 'MATIN MIDI SOIR', 'RENOUVELABLE', 'SACHET', 'AMPOULE', 'PHARMACIEN']],
  ['analyses', ['LABORATOIRE D ANALYSES', 'BIOLOGIE MEDICALE', 'COMPTE RENDU D ANALYSES', 'RESULTATS D ANALYSES', 'HEMOGRAMME', 'NUMERATION FORMULE SANGUINE', 'BIOCHIMIE'], ['GLYCEMIE', 'CHOLESTEROL', 'CREATININE', 'HEMOGLOBINE', 'LEUCOCYTES', 'PLAQUETTES', 'TRIGLYCERIDES', 'VALEURS DE REFERENCE', 'ANTERIORITES', 'PRELEVEMENT', 'HBA1C', 'TSH', 'FERRITINE', 'CRP', 'BIOLOGISTE', 'HEMATIES']],
  ['imagerie', ['RADIOLOGIE', 'IMAGERIE MEDICALE', 'ECHOGRAPHIE', 'RADIOGRAPHIE', 'IRM', 'TOMODENSITOMETRIE', 'MAMMOGRAPHIE', 'SCINTIGRAPHIE', 'DOPPLER', 'RADIOLOGUE', 'SCANNER THORACIQUE', 'SCANNER ABDOMINAL'], ['INCIDENCE', 'CLICHE', 'CLICHES', 'COUPES', 'INJECTION', 'PRODUIT DE CONTRASTE', 'SCANNER']],
  ['hospitalisation', ['COMPTE RENDU D HOSPITALISATION', 'LETTRE DE SORTIE', 'COMPTE RENDU DE SORTIE', 'BULLETIN DE SITUATION', 'BULLETIN D HOSPITALISATION'], ['HOSPITALISE', 'HOSPITALISEE', 'HOSPITALISATION', 'MOTIF D HOSPITALISATION', 'DATE D ENTREE', 'DATE DE SORTIE', 'TRAITEMENT DE SORTIE', 'HISTOIRE DE LA MALADIE', 'SERVICE DE']],
  ['operatoire', ['COMPTE RENDU OPERATOIRE', 'PROTOCOLE OPERATOIRE'], ['INTERVENTION', 'ANESTHESIE', 'CHIRURGIEN', 'BLOC OPERATOIRE', 'INCISION']],
  ['consultation', ['COMPTE RENDU DE CONSULTATION', 'CHER CONFRERE', 'CHERE CONSOEUR', 'CHER AMI', 'CONFRATERNELLEMENT'], ['CONSULTATION', 'EXAMEN CLINIQUE', 'CONDUITE A TENIR', 'ANTECEDENTS', 'JE VOIS', 'J AI VU']],
  ['certificat', ['CERTIFICAT MEDICAL', 'CERTIFIE AVOIR EXAMINE'], ['APTITUDE', 'CONTRE INDICATION', 'POUR SERVIR ET VALOIR', 'CERTIFIE']],
  ['vaccination', ['CARNET DE VACCINATION', 'CERTIFICAT DE VACCINATION', 'VACCINATION'], ['VACCIN', 'RAPPEL', 'DOSE']],
  ['arret', ['ARRET DE TRAVAIL', 'AVIS D ARRET DE TRAVAIL'], ['PROLONGATION', 'SORTIES AUTORISEES', 'EMPLOYEUR']],
  ['mutuelle', ['MUTUELLE', 'COMPLEMENTAIRE SANTE', 'TIERS PAYANT', 'ORGANISME COMPLEMENTAIRE'], ['ADHERENT', 'BENEFICIAIRES', 'AMC', 'GARANTIES']],
  ['soins', ['FEUILLE DE SOINS', 'NOTE D HONORAIRES', 'FACTURE'], ['HONORAIRES', 'MONTANT', 'TOTAL', 'TTC', 'PART OBLIGATOIRE', 'RESTE A CHARGE', 'REGLE']],
];

// Mots qui signalent un document médical, quel qu'il soit.
const HEALTH_CONTEXT = ['DOCTEUR', 'MEDECIN', 'PATIENT', 'PATIENTE', 'HOPITAL', 'CENTRE HOSPITALIER', 'CHU', 'CLINIQUE', 'CABINET MEDICAL', 'RPPS', 'ADELI', 'FINESS', 'SECURITE SOCIALE', 'ASSURANCE MALADIE', 'PHARMACIE', 'MEDICAL', 'MEDICALE', 'DIAGNOSTIC', 'TRAITEMENT', 'PRESCRIPTION', 'MALADIE', 'SANTE', 'SPECIALISTE', 'CARDIOLOGIE', 'PNEUMOLOGIE', 'GASTRO', 'NEUROLOGIE', 'ONCOLOGIE', 'URGENCES'];

// Intitulés plus précis quand l'examen est nommé.
const IMAGING_NAMES = [['ECHOGRAPHIE', 'Échographie'], ['IRM', 'IRM'], ['MAMMOGRAPHIE', 'Mammographie'], ['SCINTIGRAPHIE', 'Scintigraphie'], ['DOPPLER', 'Doppler'], ['TOMODENSITOMETRIE', 'Scanner'], ['SCANNER', 'Scanner'], ['RADIOGRAPHIE', 'Radiographie'], ['RADIOLOGIE', 'Radiographie']];

const HEALTH_LABELS = {
  ordonnance: 'Ordonnance',
  analyses: "Résultats d'analyses",
  imagerie: 'Imagerie',
  hospitalisation: "Compte rendu d'hospitalisation",
  operatoire: 'Compte rendu opératoire',
  consultation: 'Compte rendu de consultation',
  certificat: 'Certificat médical',
  vaccination: 'Vaccination',
  arret: 'Arrêt de travail',
  mutuelle: 'Mutuelle',
  soins: 'Feuille de soins',
  sante_autre: 'Document médical',
};

// Renvoie { type, score, context } ou null si le texte n'a rien de médical.
export function healthType(idx) {
  const context = HEALTH_CONTEXT.filter((w) => hasPhrase(idx, w)).length + (/\bDR\b/.test(idx.joined) ? 1 : 0);
  let best = null;
  for (const [type, strong, weak] of HEALTH_RULES) {
    const strongHits = strong.filter((w) => hasPhrase(idx, w)).length;
    const weakHits = weak.filter((w) => hasPhrase(idx, w)).length;
    let score = strongHits * 3 + Math.min(weakHits, 4);
    if (type === 'soins' && context === 0) score = 0; // une facture n'est médicale qu'en contexte médical
    if (!best || score > best.score) best = { type, score };
  }
  if (best && best.score >= 3 && (best.score >= 4 || context >= 1)) return { ...best, context };
  if (context >= 3) return { type: best && best.score >= 2 ? best.type : 'sante_autre', score: best?.score ?? 0, context };
  return null;
}

// Spécialité : mots du texte (« cardiologue », « service d'orthopédie »…), sinon d'après le type.
const SPECIALTY_RULES = [
  ['cardiologie', /CARDIO/g],
  ['orthopedie', /ORTHOPED|TRAUMATOLOG/g],
  ['rhumatologie', /RHUMATO/g],
  ['kine', /KINESITHERAP|MASSEUR/g],
  ['dentaire', /DENTAIRE|DENTISTE|STOMATOLOG|ORTHODONT/g],
  ['ophtalmologie', /OPHTALMO/g],
  ['orl', /\bORL\b|OTO.?RHINO/g],
  ['dermatologie', /DERMATO/g],
  ['pediatrie', /PEDIATR/g],
  ['gynecologie', /GYNECO|OBSTETRI|MATERNITE|SAGE.?FEMME/g],
  ['neurologie', /NEUROLOG/g],
  ['pneumologie', /PNEUMO/g],
  ['gastro', /GASTRO|HEPATO|ENTEROLOG/g],
  ['endocrinologie', /ENDOCRINO|DIABETO/g],
  ['urologie', /UROLOG/g],
  ['nephrologie', /NEPHROLOG|DIALYSE/g],
  ['oncologie', /ONCOLOG|CANCERO|CHIMIOTHERAP/g],
  ['psy', /PSYCHIATR|PSYCHOLOG/g],
  ['urgences', /\bURGENCES\b/g],
  ['generale', /MEDECINE GENERALE|GENERALISTE/g],
];

export function specialtyFromText(T, type) {
  // 1. La spécialité écrite avec le nom du médecin (« Docteur X / Chirurgien orthopédiste »).
  const lines = T.split('\n').filter((l) => l.trim());
  for (let i = 0; i < lines.length; i++) {
    if (!/\b(?:DR|DOCTEUR|PR|PROFESSEUR)\b/.test(lines[i])) continue;
    const near = `${lines[i]}\n${lines[i + 1] ?? ''}`;
    const hit = SPECIALTY_RULES.find(([, re]) => new RegExp(re.source).test(near));
    if (hit) return hit[0];
  }
  // 2. Sinon, les mots du texte ; l'en-tête (spécialité du médecin ou du service) compte plus que le corps du texte.
  const head = T.split('\n').filter((l) => l.trim()).slice(0, 6).join('\n');
  let best = null;
  for (const [id, re] of SPECIALTY_RULES) {
    const n = (T.match(re) ?? []).length + 2 * (head.match(re) ?? []).length;
    if (n && (!best || n > best.n)) best = { id, n };
  }
  if (best) return best.id;
  if (type === 'analyses') return 'biologie';
  if (type === 'imagerie') return 'radiologie';
  return '';
}

// ---------- Personnes, médecin, établissement ----------

const NAME_STOP = new Set(['MEDECINE', 'GENERALE', 'RADIOLOGUE', 'CARDIOLOGUE', 'PEDIATRE', 'GENERALISTE', 'SPECIALISTE', 'NE', 'NEE', 'DDN', 'DN', 'NAISSANCE', 'NAISS', 'DOB', 'LE', 'LA', 'AGE', 'AGEE', 'DATE', 'DOSSIER', 'IPP', 'SEXE', 'ANS', 'TEL', 'ADRESSE', 'DOCTEUR', 'DR', 'MONSIEUR', 'MADAME', 'MME', 'MR', 'M', 'MLLE', 'EST', 'A', 'AU', 'POUR', 'PATIENT', 'PATIENTE', 'NOM', 'PRENOM', 'PRENOMS', 'NUMERO', 'N', 'SECU', 'SS', 'INS', 'MEDECIN', 'SERVICE', 'ET', 'QUI', 'VU', 'EN', 'CONSULTATION', 'MERCI', 'CHER', 'CHERE', 'CONFRERE']);
const PARTICLES = new Set(['DE', 'DU', 'DES', 'D', 'EL', 'AL', 'BEN', 'BENT', 'VAN', 'VON', 'LE']);

const titleCase = (s) =>
  s
    .toLowerCase()
    .replace(/(^|[\s'-])(\p{L})/gu, (_, sep, ch) => sep + ch.toUpperCase())
    .replace(/\b(De|Du|Des|D)\b(?=\s)/g, (w) => w.toLowerCase());

// Nettoie un nom capté après un libellé : s'arrête aux mots qui n'en font pas partie.
function cleanName(raw) {
  const out = [];
  for (const w of raw.split(/\s+/).filter(Boolean)) {
    const word = w.replace(/^[-']+|[-']+$/g, '');
    if (!word) continue;
    if (NAME_STOP.has(word) && !(PARTICLES.has(word) && out.length)) {
      if (out.length) break;
      continue;
    }
    if (word.length < 2 && !PARTICLES.has(word)) break;
    out.push(word);
    if (out.length >= 4) break;
  }
  while (out.length && PARTICLES.has(out[out.length - 1])) out.pop();
  const name = out.join(' ');
  return name.replace(/[^A-Z]/g, '').length >= 3 ? name : '';
}

const NAME_CHARS = "[A-Z][A-Z'\\- ]{1,45}";
const CIVILITY = '(?:MONSIEUR|MADAME|MADEMOISELLE|MLLE|MME|MR|M)\\.?';

// Caractères que l'OCR confond avec des lettres à l'intérieur des mots : ZIZ| → ZIZI, C0LIN → COLIN.
export function fixLetters(T) {
  // Milieu de mot d'abord (Z1Z1 → ZIZ1), puis fin de mot (ZIZ1 → ZIZI).
  return T.replace(/([A-Z])[|!1]([A-Z])/g, '$1I$2')
    .replace(/([A-Z])[|!1]([A-Z])/g, '$1I$2')
    .replace(/([A-Z])[|!](?=[A-Z\s'-]|$)/gm, '$1I')
    .replace(/([A-Z]{2})1(?=[\s'-]|$)/gm, '$1I')
    .replace(/([A-Z])0([A-Z])/g, '$1O$2');
}

// Personne concernée par le document (patient, titulaire).
export function personFromText(T) {
  const lines = fixLetters(T).split('\n');
  const tryRe = (re) => {
    for (const line of lines) {
      const m = re.exec(line);
      if (m) {
        const n = cleanName(m[1]);
        if (n) return n;
      }
    }
    return '';
  };
  // 1. « Patient : Mme DUPONT Marie »
  let name = tryRe(new RegExp(`\\b(?:PATIENT(?:E)?|ENFANT|BENEFICIAIRE)\\s*(?:NOM)?\\s*(?:[:\\-]\\s*(?:${CIVILITY}\\s+)?|${CIVILITY}\\s+)(${NAME_CHARS})`));
  // 2. « Nom : DUPONT » + « Prénom : Marie »
  if (!name) {
    const nom = tryRe(new RegExp(`\\bNOM(?:\\s+(?:DE NAISSANCE|D.?USAGE|DE FAMILLE|PATIENT))?\\s*(?:\\/\\s*SURNAME)?\\s*[:\\-]\\s*(${NAME_CHARS})`));
    const prenom = tryRe(new RegExp(`\\bPRENOMS?\\s*(?:\\/\\s*GIVEN NAMES?)?\\s*[:\\-]\\s*(${NAME_CHARS})`));
    name = [nom, prenom].filter(Boolean).join(' ');
  }
  // 3. Civilité suivie d'un nom, hors formules de politesse et hors médecin.
  if (!name) {
    const re = new RegExp(`(?:^|[^A-Z])${CIVILITY}\\s+(${NAME_CHARS})`);
    for (const line of lines) {
      if (/MADAME\s*,?\s*MONSIEUR|MONSIEUR\s*,?\s*MADAME|\bCHERE?\b/.test(line)) continue;
      const m = re.exec(line);
      if (!m || /^(?:LE |LA )?(?:DR|DOCTEUR|PR|PROFESSEUR)\b/.test(m[1])) continue;
      const n = cleanName(m[1]);
      if (n) {
        name = n;
        break;
      }
    }
  }
  return name ? titleCase(name) : '';
}

// Permis de conduire : rubriques numérotées « 1. NOM » et « 2. PRÉNOMS ».
export function permisHolder(T) {
  const F = fixLetters(T);
  const field = (n) => cleanName(new RegExp(`^[ \\t]*${n}[ \\t]*[.,][ \\t]*([A-Z][A-Z' \\-]{1,40})$`, 'm').exec(F)?.[1] ?? '');
  const nom = field(1);
  const prenoms = field(2);
  return nom && prenoms ? titleCase(`${nom} ${prenoms}`) : '';
}

// Redonne aux mots d'un nom leurs accents, tels qu'ils figurent dans le texte d'origine.
export function withAccents(name, original) {
  if (!name) return '';
  const words = new Map();
  for (const w of String(original).split(/[^\p{L}'-]+/u)) if (w) words.set(norm(w), w);
  return name
    .split(' ')
    .map((part) => {
      if (/^(?:de|du|des|la|le)$/.test(part)) return part; // particules : « Laboratoire du Port »
      const found = words.get(norm(part));
      return found && found !== found.toUpperCase() ? found[0].toUpperCase() + found.slice(1).toLowerCase() : found && /[^\x00-\x7F]/.test(found) ? titleCase(found) : part;
    })
    .join(' ');
}

const DOCTOR_RE = /\b(DR|DOCTEUR|PR|PROFESSEUR)[ .]*[ ]([A-Z][A-Z'\-]*\.?(?:[ ]+[A-Z][A-Z'\-]+){0,2})/g;
const ROLE_RE = /\b(?:MEDECIN|CHIRURGIEN|PEDIATRE|PSYCHIATRE|[A-Z]+LOGUE|[A-Z]+ISTE|KINESITHERAPEUTE)\b/;

// Médecin auteur du document. Plusieurs noms peuvent figurer (chef de service, biologiste,
// confrère destinataire) : on préfère celui qui revient le plus (en-tête et signature),
// suivi de sa spécialité, plutôt qu'un « Pr X, chef de service ».
export function doctorFromText(T) {
  const lines = fixLetters(T).split('\n');
  const found = [];
  lines.forEach((line, i) => {
    for (const m of line.matchAll(DOCTOR_RE)) {
      const n = cleanName(m[2]);
      if (!n) continue;
      const toks = n.split(' ').filter((t) => t.length >= 3);
      let score = 1;
      if (m[1][0] === 'P') score -= 0.5;
      if (/CHEF DE (?:SERVICE|POLE|CLINIQUE)/.test(line)) score -= 1;
      if (ROLE_RE.test(line.slice(m.index + m[0].length)) || ROLE_RE.test(lines[i + 1] ?? '')) score += 1;
      // Nom « propre » : en fin de ligne (pas suivi d'une autre colonne, comme « Lyon, le … »).
      const clean = /^\s*$/.test(line.slice(m.index + m[0].length));
      // Même médecin vu plusieurs fois (en-tête, signature) : au moins un mot du nom en commun.
      const prev = found.find((f) => f.toks.some((t) => toks.includes(t)));
      const letters = (x) => x.replace(/[^A-Z]/g, '').length;
      const better = !prev || (clean && !prev.clean) || (clean === prev.clean && letters(n) > letters(prev.name));
      const entry = {
        name: better ? n : prev.name,
        clean: better ? clean : prev.clean,
        score: (prev?.score ?? 0) + score,
        first: prev?.first ?? i,
        toks: [...new Set([...(prev?.toks ?? []), ...toks])],
      };
      if (prev) Object.assign(prev, entry);
      else found.push(entry);
    }
  });
  const best = found.sort((a, b) => b.score - a.score || a.first - b.first)[0];
  return best ? `Dr ${titleCase(best.name)}` : '';
}

export function facilityFromText(T) {
  // « LABORATOIRE / D'ANALYSES MEDICALES / DU PHARE » : nom souvent réparti sur plusieurs lignes,
  // entouré d'autres textes (logo, traduction).
  const lab = /\bLABORATOIRE(\s+D.?ANALYSES?(?:\s+(?:DE\s+BIOLOGIE\s+)?MEDICALES?)?|\s+DE\s+BIOLOGIE(?:\s+MEDICALE)?)([^\n]*)\n?([^\n]*)/.exec(T);
  if (lab) {
    const own = (s) => /^\s*((?:DU|DE LA|DES|DE L.?)\s+[A-Z][A-Z'\-]{2,}(?:\s+[A-Z][A-Z'\-]{2,})?)/.exec(s)?.[1];
    const tail = own(lab[2]) ?? own(lab[3]) ?? '';
    return titleCase(`LABORATOIRE${lab[1].replace(/\s+/g, ' ')}${tail ? ` ${tail}` : ''}`.trim()).replace(/\bD(['’])(?=\p{L})/gu, 'd$1').replace(/ (Du|Des|De La|De) /g, (x) => x.toLowerCase());
  }
  const m = /\b((?:CENTRE HOSPITALIER(?: UNIVERSITAIRE)?|HOPITAL|CHU|CHR|POLYCLINIQUE|CLINIQUE|LABORATOIRE|CABINET(?: MEDICAL| DE RADIOLOGIE)?|CENTRE D.?IMAGERIE(?: MEDICALE)?|CENTRE MEDICAL|MAISON DE SANTE)(?:[ \-'][A-Z][A-Z'\-]*){0,4})/.exec(T);
  if (!m) return '';
  return titleCase(m[1].trim()).replace(/\bChu\b/, 'CHU').replace(/\bChr\b/, 'CHR');
}

const MONTHS = ['JANVIER', 'FEVRIER', 'MARS', 'AVRIL', 'MAI', 'JUIN', 'JUILLET', 'AOUT', 'SEPTEMBRE', 'OCTOBRE', 'NOVEMBRE', 'DECEMBRE'];
const MONTH_RE = new RegExp(`\\b(\\d{1,2})(?:ER)?\\s+(${MONTHS.join('|')})\\s+((?:19|20)\\d{2})\\b`);

// Toutes les dates du texte, dans l'ordre : chiffres (12/03/2024) ou en toutes lettres (12 mars 2024).
function allDates(T) {
  const out = [];
  const reNum = new RegExp(DATE_RE.source, 'g');
  let m;
  while ((m = reNum.exec(T))) {
    const iso = toISO(m);
    if (iso) out.push({ iso, at: m.index, len: m[0].length });
  }
  // Année sur 2 chiffres (« 14/06/22 », fréquent sur les comptes rendus de laboratoire) :
  // seulement avec / ou . et sans chiffre autour, pour ne pas lire un résultat comme une date.
  const re2 = /(?<![\d.,/])(\d{1,2})[./](\d{1,2})[./](\d{2})(?![\d.,/])/g;
  const cur = new Date().getFullYear() % 100;
  while ((m = re2.exec(T))) {
    const yy = Number(m[3]);
    const iso = toISO([m[0], m[1], m[2], String(yy <= cur + 1 ? 2000 + yy : 1900 + yy)]);
    if (iso) out.push({ iso, at: m.index, len: m[0].length });
  }
  const reTxt = new RegExp(MONTH_RE.source, 'g');
  while ((m = reTxt.exec(T))) {
    const iso = toISO([m[0], m[1], String(MONTHS.indexOf(m[2]) + 1), m[3]]);
    if (iso) out.push({ iso, at: m.index, len: m[0].length });
  }
  return out.sort((a, b) => a.at - b.at);
}

// ---------- Dates repérées par leur libellé ----------
// On lit ligne par ligne : un libellé prend la date qui le suit sur la même ligne ;
// des libellés sans date (« Date de naissance   Date de prélèvement ») prennent, dans
// l'ordre, les dates de la ligne suivante (mise en page en colonnes).

const NAISS = 'NA[IL1|]SS[A-Z0]*\\.?';
const DATE_LABELS = [
  ['birth', new RegExp(`\\bNEE?(?:[ \\t]?\\(E\\))?[ \\t]*(?:LE|L[1I|]|[1I|]E)\\b|\\bNEE?[ \\t]?\\(E\\)|\\bDATE[ \\t]+(?:DE[ \\t]+)?${NAISS}|(?<!LIEU[ \\t]{1,3}DE[ \\t]{1,3})\\b${NAISS}|\\bDDN\\b|\\bD\\.[ \\t]?N\\.|\\bDN[ \\t]*:|\\bDATE OF BIRTH\\b|\\bBIRTH ?DATE\\b|\\bDOB\\b`)],
  ['issue', /\bDATE DE DELIVRANCE|\bDELIVRE[E]?(?:[ \t]+LE)?\b|\bDELIVRANCE|\bEMIS LE\b|\bDATE OF ISSUE\b|\bISSUE DATE\b/],
  ['expiry', /\bDATE D.?EXPIR[A-Z]*\.?|\bEXPIRE[ \t]+LE\b|\bEXPIRATION\b|\bVALABLE JUSQU[A-Z']*|\bFIN DE VALIDITE\b|\bDATE OF EXPIRY\b|\bEXPIRY DATE\b|\bVALID UNTIL\b/],
  ['doc', /\bDATE (?:DE L.?|D.?|DU |DE )?EXAMEN\b|\bDATE (?:DU|DE) PRELEVEMENT\b|\bPRELEVE(?:MENT)?(?: EFFECTUE| REALISE)?(?: DU| LE)?\b|\bDATE DE SORTIE\b|\bDATE DE (?:LA )?CONSULTATION\b|\bFAIT A [A-Z' -]{2,30}?LE\b|\bFAIT LE\b|\bEDITE(?:E)? LE\b|\bDATE D.?EDITION\b|\bEDITION DU\b|\bDATE DU RESULTAT\b|\bDATE DU COMPTE.RENDU\b|\bDATE DE L.?ORDONNANCE\b|\bDATE DE PRESCRIPTION\b|\bDATE DE (?:LA )?VISITE\b|\bDATE DES SOINS\b|\bDATE\b[ \t]*:/],
  // Dates qui ne sont pas celle du document : entrée à l'hôpital, rendez-vous, antériorités…
  ['other', /\bDATE D.?ENTREE\b|\bENTRE(?:E)? LE\b|\bRENDEZ.VOUS\b|\bPROCHAIN\b|\bANTERIORITE[S]?\b|\bPRECEDENT[ES]*\b|\bRESULTATS? DU\b|\bJUSQU.?AU\b|\bCONTROLE LE\b|\bA REVOIR\b/],
  ['weak', /\bLE\b/],
];
// Permis de conduire européen : 3 = naissance, 4a = délivrance, 4b = fin de validité.
const PERMIS_LABELS = [
  ['birth', /(?:^|[ \t])3[ \t]?[.)]/],
  ['issue', /\b4[ \t]?A[ \t]?[.)]?/],
  ['expiry', /\b4[ \t]?B[ \t]?[.)]?/],
  ['other', /\b4[ \t]?C[ \t]?[.)]?|(?:^|[ \t])[5-9][ \t]?[.)]/],
];
// Ligne qui présente une personne : une date seule y est sa date de naissance.
const PERSON_LINE = /\b(?:MME|MADAME|MONSIEUR|MR|MLLE|MADEMOISELLE|PATIENTE?|ENFANT|BENEFICIAIRE|ASSURE[E]?|NOM)\b|\bM\.[ \t]+[A-Z]|\b\d{1,3}[ \t]?ANS\b|\bAGE\b/;

function looseDate(s) {
  const m = /^[\s:=.\-]*(\d{2})\s?[./]?\s?(\d{2})\s?[./]?\s?((?:19|20)\d{2}|\d{2})(?!\d)/.exec(s);
  if (!m) return '';
  const cur = new Date().getFullYear() % 100;
  const y = m[3].length === 4 ? m[3] : String(Number(m[3]) <= cur + 1 ? 2000 + Number(m[3]) : 1900 + Number(m[3]));
  return toISO([m[0], m[1], m[2], y]);
}

function labelledDates(T, type = '') {
  const labels = type === 'permis' ? [...PERMIS_LABELS, ...DATE_LABELS] : DATE_LABELS;
  const out = { birth: [], issue: [], expiry: [], doc: [], other: [], weak: [], free: [] };
  const lines = T.split('\n');
  let pending = []; // libellés restés sans date sur la ligne précédente
  for (const line of lines) {
    const dates = allDates(line).map((d) => ({ ...d, end: d.at + d.len, used: false }));
    // Libellés de la ligne, sans chevauchement (le premier de la liste l'emporte).
    const found = [];
    for (const [kind, re] of labels) {
      const g = new RegExp(re.source, 'g');
      let m;
      while ((m = g.exec(line))) {
        if (!m[0].length) { g.lastIndex++; continue; }
        const a = m.index;
        const b = a + m[0].length;
        const inDate = dates.some((d) => a < d.end && b > d.at);
        if (!inDate && !found.some((f) => a < f.end && b > f.at)) found.push({ kind, at: a, end: b });
      }
    }
    found.sort((x, y) => x.at - y.at);
    if (!line.trim()) continue;
    // Dates en tête de ligne (avant tout libellé) : elles répondent aux libellés de la ligne d'avant.
    const lead = dates.filter((d) => !found.length || d.end <= found[0].at);
    // « Date de délivrance / Date of issue » : deux libellés pour une seule colonne.
    const strong = pending.filter((p, i) => p.kind !== 'weak' && p.kind !== pending[i - 1]?.kind);
    if (strong.length && lead.length && (strong.length === 1 || strong.length === lead.length)) {
      strong.forEach((p, i) => { if (lead[i]) { out[p.kind].push(lead[i].iso); lead[i].used = true; } });
    }
    pending = [];
    found.forEach((f, i) => {
      const next = found[i + 1]?.at ?? Infinity;
      const d = dates.find((x) => !x.used && x.at >= f.end && x.at < next && x.at - f.end <= 50);
      if (d) { d.used = true; out[f.kind].push(d.iso); return; }
      // Juste après un libellé de date, séparateurs perdus par l'OCR : « 14/0622 », « 150672 ».
      const loose = f.kind !== 'weak' && f.kind !== 'other' && looseDate(line.slice(f.end, Math.min(next, f.end + 24)));
      if (loose) out[f.kind].push(loose);
      else if (!dates.some((x) => x.at >= f.end)) pending.push(f);
    });
    const person = PERSON_LINE.test(line);
    for (const d of dates) if (!d.used) (person ? out.birth : out.free).push(d.iso);
  }
  return out;
}

function birthDateFromText(T) {
  return labelledDates(T).birth[0] ?? '';
}

// Date du document (santé) : après un libellé (« fait le », « prélevé le »…), puis après
// « le », sinon la plus récente des dates restantes. Jamais la date de naissance.
function documentDate(T, birth, now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  const L = labelledDates(T);
  const ok = (iso) => iso && iso !== birth && iso <= today && iso >= '1950-01-01';
  const pick = L.doc.find(ok) || L.weak.find(ok);
  if (pick) return pick;
  return L.free.filter(ok).sort().pop() ?? '';
}

// ---------- Véhicules ----------

// Valeur écrite après un libellé, sur la même ligne (ou la suivante si la ligne s'arrête là).
function fieldAfter(T, re) {
  const g = new RegExp(re.source, 'g');
  let m;
  while ((m = g.exec(T))) {
    const rest = T.slice(m.index + m[0].length);
    const nl = rest.indexOf('\n');
    let v = (nl === -1 ? rest : rest.slice(0, nl)).replace(/^[\s:.=\-|]+/, '');
    if (!v.trim()) {
      const next = rest.slice(nl + 1).split('\n').find((l) => l.trim());
      v = (next ?? '').replace(/^[\s:.=\-|]+/, '');
    }
    if (v.trim()) return v.trim();
  }
  return '';
}

// Première date après un libellé (même ligne ou suivante), séparateurs perdus compris.
function dateNear(T, re, span = 40) {
  const g = new RegExp(re.source, 'g');
  let m;
  while ((m = g.exec(T))) {
    const chunk = T.slice(m.index + m[0].length, m.index + m[0].length + span);
    const d = allDates(chunk)[0]?.iso || looseDate(chunk);
    if (d) return d;
  }
  return '';
}

const D_PAT = '\\d{1,2}\\s?[./-]\\s?\\d{1,2}\\s?[./-]\\s?(?:\\d{4}|\\d{2})';
const PERIOD_RE = new RegExp(`(${D_PAT})\\s*(?:AU|A|JUSQU.?AU|-|/|→|>)\\s*(${D_PAT})`);
const VEH_ISSUE = /DATE D.?EFFET|EFFET LE|PRISE D.?EFFET|DATE DE (?:LA )?VISITE|DATE DU CONTROLE|DATE DE CONTROLE|CONTROLE EFFECTUE LE|DATE DE PAIEMENT|PAYEE? LE|DATE DE DELIVRANCE|DELIVREE? LE|MUTATION LE|DATE DE MUTATION|FACTURE (?:N[O°º]?\s*\S+\s*)?DU|DATE DE (?:LA )?FACTURE|DATE D.?INTERVENTION|DATE D.?ENTREE|DATE DU SINISTRE|DATE DE L.?ACCIDENT|DATE D.?ACHAT|DATE\s*:/;
const VEH_EXPIRY = /DATE D.?ECHEANCE|ECHEANCE|FIN DE VALIDITE|VALABLE JUSQU.?AU|VALIDE JUSQU.?AU|EXPIR[A-Z]*|PROCHAINE VISITE|PROCHAIN CONTROLE|A REPRESENTER AVANT(?: LE)?|DATE LIMITE|FIN DE CONTRAT|DERNIERE ECHEANCE/;

const MA_PLATE = /(?<!\d)(\d{1,5})\s*[|\-/]\s*([^\s|\-/\d]{1,2})?\s*[|\-/]\s*(\d{1,2})(?!\d)/;
const LATIN_PLATE = { A: 'أ', B: 'ب', D: 'د', H: 'ه', E: 'ه', W: 'و', T: 'ط' };

function plateFromText(T) {
  const lab = fieldAfter(T, /\b(?:N[O°º]?\s*D.?IMMATRICULATION|NUMERO D.?IMMATRICULATION|IMMATRICULATION(?!\s*ANTERIEURE)|IMMATRICULEE?|MATRICULE)\b/);
  for (const src of [lab, T]) {
    const ww = /\bW\s?W\s*[- ]?\s*(\d{3,6})\b/.exec(src);
    const ma = MA_PLATE.exec(src);
    if (ma && (src === lab || /\|/.test(ma[0]) || (ma[2] && LATIN_PLATE[ma[2]]))) {
      const letter = ma[2] && (/^[\u0621-\u064A]$/.test(ma[2]) ? ma[2] : LATIN_PLATE[ma[2]]);
      return `${ma[1]}-${letter || '?'}-${ma[3]}`;
    }
    if (ww) return `WW ${ww[1]}`;
    // Lettre arabe déplacée en fin par la lecture de droite à gauche : « 12345 | 6 | Î ».
    const rtl = /(?<!\d)(\d{1,5})\s*\|\s*(\d{1,2})\s*\|\s*[^\s|\d]{1,2}(?!\S)/.exec(src);
    if (rtl) return `${rtl[1]}-?-${rtl[2]}`;
    const short = src === lab && /^(\d{1,5})\s*[|\-/]\s*(\d{1,2})(?!\d)/.exec(src);
    if (short) return `${short[1]}-?-${short[2]}`;
    const eu = src === lab && /\b([A-Z]{2})[ -]?(\d{3})[ -]?([A-Z]{2})\b/.exec(src);
    if (eu) return `${eu[1]}-${eu[2]}-${eu[3]}`;
  }
  return '';
}

const VALUE_STOP = /^(?:TYPE|GENRE|MODELE|MARQUE|CARBURANT|ENERGIE|N[O°º]?|NUMERO|PUISSANCE|USAGE|COULEUR|PLACES|CHASSIS|DATE|NOMBRE|CYLINDREE|P\.?T\.?A\.?C|POIDS)$/;
function valueWords(v, max = 3) {
  const out = [];
  for (const w of v.split(/\s+/)) {
    if (!/^[A-Z0-9][A-Z0-9.+\-]*$/.test(w) || VALUE_STOP.test(w)) break;
    out.push(w);
    if (out.length >= max) break;
  }
  return out.join(' ');
}

const pretty = (s) => s.toLowerCase().replace(/(^|[\s-])\p{L}/gu, (c) => c.toUpperCase());

// Données de la voiture lues sur la carte grise (ou une attestation d'assurance) :
// marque, modèle, immatriculation, n° de châssis, carburant, puissance fiscale, places, mise en circulation.
export function vehicleFromText(T) {
  const v = {};
  const brandField = fieldAfter(T, /\b(?:MARQUE|D\.1)\b/);
  const brand = BRANDS.find((b) => new RegExp(`(?:^|[^A-Z])${b}(?![A-Z])`).test(brandField)) ?? BRANDS.find((b) => b.length > 2 && new RegExp(`(?:^|[^A-Z])${b}(?![A-Z])`).test(T));
  if (brand) v.brand = brandLabel(brand);
  let model = valueWords(fieldAfter(T, /\b(?:MODELE|DENOMINATION COMMERCIALE|TYPE COMMERCIAL|D\.3)\b/));
  if (brand && model.startsWith(brand)) model = model.slice(brand.length).trim();
  if (model && !/^\d+$/.test(model)) v.model = pretty(model);
  v.plate = plateFromText(T);
  const vinField = fieldAfter(T, /\b(?:N[O°º]?\s*(?:DU\s*|DE\s*)?CHASSIS|NUMERO DE CHASSIS|CHASSIS|V\.?I\.?N\.?|IDENTIFICATION DU VEHICULE|E\s?\.)(?=[\s:.]|$)/);
  v.vin = cleanVin(vinField.split(/\s{2,}/)[0]) || cleanVin(vinField.replace(/\s/g, '').slice(0, 17)) || '';
  if (!v.vin) {
    const any = T.match(/\b[A-HJ-NPR-Z0-9]{17}\b/g)?.map(cleanVin).find(Boolean);
    if (any) v.vin = any;
  }
  const fuelField = fieldAfter(T, /\b(?:TYPE (?:DE )?CARBURANT|CARBURANT|ENERGIE|SOURCE D.?ENERGIE|P\.3)\b/) || T;
  const fuel = /\bHYBRID/.test(fuelField) ? 'hybride' : /\bELECTRIQUE\b|^EL\b/.test(fuelField) ? 'electrique' : /\bDIESEL\b|\bGASOIL\b|\bGAZOLE\b|^GO\b/.test(fuelField) ? 'diesel' : /\bESSENCE\b|^ES\b|\bSUPER\b/.test(fuelField) ? 'essence' : /\bGPL\b/.test(fuelField) ? 'gpl' : '';
  if (fuel) v.fuel = fuel;
  const cv = /PUISSANCE FISCALE\s*(?:\(?CV\)?)?\s*[:.]?\s*(\d{1,2})\b/.exec(T) ?? /\bP\.6\s*[:.]?\s*(\d{1,2})\b/.exec(T) ?? /\b(\d{1,2})\s*C\.?V\.?\b/.exec(T);
  if (cv && Number(cv[1]) > 0) v.fiscalPower = cv[1];
  const seats = /(?:NOMBRE DE PLACES|PLACES ASSISES|NB\.? DE PLACES|\bS\.1)\s*[:.]?\s*(\d{1,2})\b/.exec(T);
  if (seats) v.seats = seats[1];
  const genre = fieldAfter(T, /\bGENRE\b/);
  if (/^(?:MOTO|MTL|MTT|CYCLO|SCOOT)/.test(genre)) v.category = 'moto';
  else if (/^(?:VU|CTTE|CAMION|UTILITAIRE|TRR)/.test(genre)) v.category = 'utilitaire';
  else if (/^(?:VP|VOITURE|VEHICULE PARTICULIER|TOURISME)/.test(genre)) v.category = 'voiture';
  const owner = valueWords(fieldAfter(T, /\b(?:PROPRIETAIRE|TITULAIRE|NOM DU PROPRIETAIRE|C\.1)\b/), 4).replace(/\d.*$/, '').trim();
  if (owner.length >= 3) v.ownerName = owner;
  v.firstReg = dateNear(T, /(?:PREMIERE|1ERE|1 ERE|1RE)\s*MISE EN CIRCULATION|MISE EN CIRCULATION|DATE DE (?:1(?:ERE|RE)? |PREMIERE )IMMATRICULATION|\bB\s?\.(?=\s)/);
  return Object.fromEntries(Object.entries(v).filter(([, x]) => x));
}

function mileageFromText(T) {
  const m = /(?:KILOMETRAGE|KM COMPTEUR|COMPTEUR|KMS?)\s*[:.]?\s*(\d{1,3}(?:[ .]\d{3})+|\d{2,7})(?!\d)/.exec(T) ?? /(?<![\d,.])(\d{1,3}(?:[ .]\d{3})+|\d{3,7})\s*KMS?\b/.exec(T);
  const n = m ? Number(m[1].replace(/[ .]/g, '')) : 0;
  return n >= 10 && n < 2000000 ? n : null;
}

// Montant payé : « Net à payer », « Total TTC »… avant les libellés plus vagues (« Montant »).
function amountFromText(T) {
  const NUM = '\\s*(?:\\(?(?:DH|MAD|DHS)\\)?)?\\s*[:.]?\\s*(?:DH|MAD)?\\s*(\\d{1,3}(?:[ .]\\d{3})+(?:,\\d{1,2})?|\\d+(?:[,.]\\d{1,2})?)';
  for (const lab of ['NET A PAYER|TOTAL\\s*T\\.?T\\.?C\\.?|MONTANT\\s*T\\.?T\\.?C\\.?|TOTAL A PAYER|MONTANT TOTAL|MONTANT PAYE|TOTAL GENERAL', 'MONTANT(?!\\s*H\\.?T)|TOTAL(?!\\s*H\\.?T)']) {
    const m = new RegExp(`(?:${lab})${NUM}`).exec(T);
    if (m) return parseAmount(m[1]);
  }
  return null;
}

function serviceIssuer(T, re) {
  const line = T.split('\n').find((l) => re.test(l) && l.trim().length <= 60);
  return line ? pretty(line.replace(/[^A-Z0-9' &-]/g, ' ').replace(/\s+/g, ' ').trim()).replace(/(?<=\S )(De|Du|Des|La|Le)(?= )/g, (w) => w.toLowerCase()).slice(0, 60) : '';
}

export function vehicleDocType(T) {
  const rule = VEHICLE_RULES.find(([, , re, ctx]) => re.test(T) && (!ctx || VEH_CTX.test(T)));
  if (rule) return { type: rule[0], label: rule[1] };
  const service = new Set(T.match(SERVICE_WORDS) ?? []).size;
  const repair = new Set(T.match(REPAIR_WORDS) ?? []).size;
  const ctx = VEH_CTX.test(T);
  if (service && (ctx || repair) && /VIDANGE|REVISION|ENTRETIEN|PNEU/.test(T)) return { type: 'entretien', label: /VIDANGE/.test(T) ? 'Vidange' : /PNEU/.test(T) ? 'Pneus' : /REVISION/.test(T) ? 'Révision' : 'Entretien' };
  if (repair + service >= 2 || (repair && ctx)) return { type: 'reparation', label: 'Réparation' };
  return null;
}

function analyzeVehicle(T, kind, members) {
  const { type, label } = kind;
  const today = new Date().toISOString().slice(0, 10);
  let issueDate = '';
  let expiryDate = '';
  const period = PERIOD_RE.exec(T);
  if (period && ['assurance_auto', 'credit', 'assistance', 'vignette'].includes(type)) {
    const a = allDates(period[1])[0]?.iso || looseDate(period[1]);
    const b = allDates(period[2])[0]?.iso || looseDate(period[2]);
    if (a && b && b > a) [issueDate, expiryDate] = [a, b];
  }
  issueDate ||= dateNear(T, VEH_ISSUE);
  expiryDate ||= dateNear(T, VEH_EXPIRY);
  if (type === 'vignette') {
    const y = /\b(?:ANNEE|EXERCICE|PERIODE|VIGNETTE|TSAV)\s*:?\s*(20\d{2})\b/.exec(T)?.[1] ?? issueDate.slice(0, 4);
    if (y && !expiryDate) expiryDate = `${y}-12-31`;
  }
  if (['entretien', 'reparation', 'constat', 'achat'].includes(type)) {
    issueDate ||= documentDate(T, '');
    if (type !== 'entretien') expiryDate = '';
  }
  if (issueDate > today && type !== 'credit') issueDate = '';
  if (issueDate && expiryDate && expiryDate < issueDate) [issueDate, expiryDate] = [expiryDate, issueDate];
  const vehicle = vehicleFromText(T);
  let issuer = '';
  let number = '';
  const extra = {};
  if (['assurance_auto', 'constat', 'assistance'].includes(type)) {
    issuer = INSURERS.find((n) => new RegExp(`\\b${n}\\b`).test(T)) ?? '';
    issuer = issuer ? (issuer.length <= 4 ? issuer : pretty(issuer)) : '';
    number = /(?:N[O°º]?\s*(?:DE\s*)?POLICE|POLICE\s*N[O°º]?|N[O°º]?\s*(?:DE\s*)?CONTRAT|CONTRAT\s*N[O°º]?|ATTESTATION\s*N[O°º]|N[O°º]?\s*(?:DE\s*)?SINISTRE)\s*[:.]?\s*([A-Z0-9][A-Z0-9/-]{3,20})/.exec(T)?.[1] ?? '';
    const tel = /ASSISTANCE[^\n]{0,60}?((?:\+212|00212|0)[\s.]?[5-8](?:[\s.]?\d{2}){4})/.exec(T);
    if (tel) extra.phone = tel[1].replace(/\s+/g, ' ');
  }
  if (type === 'visite_technique') issuer = serviceIssuer(T, /CENTRE|DEKRA|SGS|SALAMA|AUTOBILAN|VISITE TECHNIQUE/);
  if (type === 'visite_technique') {
    const km = mileageFromText(T);
    if (km) extra.km = km;
  }
  if (['entretien', 'reparation'].includes(type)) {
    issuer = serviceIssuer(T, /\bGARAGE\b|\bAUTO\b|CENTRE|MECANIQUE|CARROSSERIE|NORAUTO|SPEEDY|MIDAS|PNEU/);
    const km = mileageFromText(T);
    if (km) extra.km = km;
  }
  if (['entretien', 'reparation', 'vignette', 'achat'].includes(type)) {
    const amount = amountFromText(T);
    if (amount) extra.amount = amount;
  }
  if (type === 'carte_grise') {
    const cg = /\bN[O°º]?\s*(?:DE LA CARTE|D.?ORDRE|DE SERIE)\s*[:.]?\s*([A-Z0-9]{5,15})\b/.exec(T);
    if (cg) number = cg[1];
  }
  if (type === 'vignette') number = /\b(?:REFERENCE|REF|QUITTANCE|RECU)\s*(?:N[O°º]?|DE PAIEMENT)?\s*[:.]?\s*([A-Z0-9-]{5,24})/.exec(T)?.[1] ?? '';
  let titleHint = label;
  if (type === 'assurance_auto' && issuer) titleHint = `Assurance – ${issuer}`;
  if (type === 'vignette' && expiryDate) titleHint = `Vignette ${expiryDate.slice(0, 4)}`;
  if (type === 'visite_technique' && issueDate) titleHint = `Visite technique ${issueDate.slice(0, 4)}`;
  return {
    type,
    module: 'vehicules',
    confidence: 'probable',
    source: 'texte',
    titleHint,
    number,
    issuer,
    holderName: '',
    issueDate,
    expiryDate,
    ownerId: null,
    vehicle,
    // Propriétaire lu sur la carte grise : proposé comme conducteur principal s'il est du foyer.
    driverId: vehicle.ownerName ? matchMember(members, { givenNames: pretty(vehicle.ownerName) }) : null,
    extra,
  };
}

// ---------- Titulaire ----------

const tokens = (s) => norm(s).split(/[^A-Z]+/).filter((t) => t.length >= 2);

// members : [{ id, name }]. Renvoie l'identifiant si un seul membre correspond.
// On compare tous les mots du nom ; un mot porté par plusieurs membres (le nom de
// famille commun) ne suffit pas à lui seul à désigner quelqu'un.
export function matchMember(members, { givenNames = '', surname = '', text = '' } = {}) {
  const wanted = new Set([...tokens(givenNames), ...tokens(surname)]);
  const pool = wanted.size ? wanted : new Set(tokens(text));
  // Nom lu en entier ou coupé par la mise en page (5 lettres au moins : « ABDERRA » pour « ABDERRAHIM »).
  const near = (a, b) => a === b || (a.length >= 5 && b.length >= 5 && (a.startsWith(b) || b.startsWith(a)));
  const inPool = (t) => pool.has(t) || (wanted.size > 0 && [...wanted].some((w) => near(w, t)));
  const info = members.map((m) => ({ m, toks: [...new Set(tokens(m.name))] })).filter((x) => x.toks.length);
  const count = new Map();
  for (const { toks } of info) for (const t of toks) count.set(t, (count.get(t) ?? 0) + 1);
  const scored = info
    .map(({ m, toks }) => {
      const hits = toks.filter(inPool);
      return { m, full: hits.length === toks.length, hits: hits.length, distinctive: hits.some((t) => count.get(t) === 1) };
    })
    .filter((x) => x.hits);
  if (wanted.size) {
    // Nom lu sur le document : il doit vraiment correspondre (deux mots communs, ou l'un des
    // deux noms contenu dans l'autre). « Zizi Mohamed » ne désigne pas « Karim Zizi ».
    const ok = scored
      .map((x) => ({ ...x, toks: info.find((i) => i.m === x.m).toks }))
      .filter((x) => x.hits >= 2 || x.full || [...wanted].every((t) => x.toks.some((u) => near(t, u))));
    if (!ok.length) return null;
    const top = Math.max(...ok.map((x) => x.hits));
    const best = ok.filter((x) => x.hits === top);
    return best.length === 1 ? best[0].m.id : null;
  }
  const full = scored.filter((x) => x.full && x.distinctive);
  if (full.length === 1) return full[0].m.id;
  if (full.length > 1) {
    const top = Math.max(...full.map((x) => x.hits));
    const best = full.filter((x) => x.hits === top);
    return best.length === 1 ? best[0].m.id : null;
  }
  const dist = scored.filter((x) => x.distinctive);
  return dist.length === 1 ? dist[0].m.id : null;
}

// ---------- Synthèse ----------

// texts : textes lus sur chaque page (et éventuellement une seconde lecture de la bande MRZ).
export function analyzeTexts(texts, members = []) {
  const all = texts.filter(Boolean).join('\n');
  const T = norm(all);
  const mrz = parseMRZ(all);
  const kw = TYPE_KEYWORDS.find(([, re]) => re.test(T))?.[0] ?? null;

  if (mrz && mrz.passed >= 2) {
    // La bande MRZ fait foi ; les mots-clés aident à départager carte / titre de séjour.
    let type = mrz.type;
    if (type === 'cni' && kw === 'sejour') type = 'sejour';
    if (type === 'sejour' && kw === 'cni') type = 'cni';
    const { issueDate } = datesFromText(T, type, mrz.birthDate);
    return {
      type,
      module: 'identite',
      confidence: mrz.valid ? 'sure' : 'probable',
      source: 'mrz',
      number: mrz.number,
      surname: mrz.surname,
      givenNames: mrz.givenNames,
      holderName: [mrz.givenNames, mrz.surname].filter(Boolean).join(' '),
      birthDate: mrz.birthDate,
      expiryDate: mrz.expiryDate,
      issueDate,
      ownerId: matchMember(members, { givenNames: mrz.givenNames, surname: mrz.surname }),
    };
  }

  // Documents de véhicule (carte grise, assurance, vignette, visite technique, garage…).
  const veh = vehicleDocType(T);
  const homeHit = HOME_KEYWORDS.some(([, , re]) => re.test(T));
  if (veh && !homeHit) return analyzeVehicle(T, veh, members);

  // Documents du logement (bail, quittance, titre de propriété, assurance, taxe foncière).
  const home = HOME_KEYWORDS.find(([, , re]) => re.test(T));
  if (home) {
    const L = labelledDates(T);
    const birth = L.birth[0] ?? '';
    return {
      type: home[0],
      module: 'maison',
      confidence: 'probable',
      source: 'texte',
      titleHint: home[0] === 'taxe' && /TAXE D.?HABITATION/.test(T) && !/TAXE FONCIERE/.test(T) ? 'Taxe d’habitation' : home[1],
      number: '',
      issuer: '',
      holderName: '',
      issueDate: documentDate(T, birth),
      expiryDate: '',
      ownerId: null,
    };
  }

  const idx = wordIndex(T);
  const health = healthType(idx);
  const kwFuzzy = kw ?? TYPE_PHRASES.find(([, list]) => list.some((p) => hasPhrase(idx, p)))?.[0] ?? null;
  const holder = withAccents((kwFuzzy === 'permis' && permisHolder(T)) || personFromText(T), all);
  // Nom lu : il décide seul. Sinon, on cherche un membre cité dans le texte.
  const owner = () => (holder ? matchMember(members, { givenNames: holder }) : matchMember(members, { text: all }));

  // Un document clairement médical l'emporte sur une simple mention (« carte Vitale »…).
  if (health && (!kwFuzzy || (health.score >= 3 && health.context >= 2))) {
    let birthDate = birthDateFromText(T);
    let issueDate = documentDate(T, birthDate);
    // Naissance « après » le document : les deux ont été inversés (colonnes mal lues).
    if (birthDate && issueDate && birthDate > issueDate) [birthDate, issueDate] = [issueDate, birthDate];
    const doctor = withAccents(doctorFromText(T), all);
    const facility = facilityFromText(T);
    let label = HEALTH_LABELS[health.type];
    if (health.type === 'imagerie') label = IMAGING_NAMES.find(([w]) => hasPhrase(idx, w))?.[1] ?? label;
    const who = health.type === 'analyses' ? withAccents(facility, all) || doctor : doctor || withAccents(facility, all);
    return {
      type: health.type,
      module: 'sante',
      confidence: 'probable',
      source: 'texte',
      titleHint: who ? `${label} – ${who}` : label,
      issuer: who,
      specialty: specialtyFromText(T, health.type),
      number: '',
      holderName: holder,
      birthDate,
      issueDate,
      expiryDate: '',
      ownerId: owner(),
    };
  }

  if (kwFuzzy) {
    const { issueDate, expiryDate, birthDate } = datesFromText(T, kwFuzzy);
    return {
      type: kwFuzzy,
      module: 'identite',
      confidence: 'probable',
      source: 'texte',
      number: numberFromText(T, kwFuzzy),
      holderName: holder,
      birthDate,
      issueDate,
      expiryDate,
      ownerId: owner(),
    };
  }

  const other = OTHER_KEYWORDS.find(([, , re]) => re.test(T));
  if (other) {
    const { issueDate, expiryDate } = datesFromText(T, 'autre');
    return {
      type: 'autre',
      module: 'identite',
      confidence: 'probable',
      source: 'texte',
      titleHint: other[0],
      futureModule: other[1],
      number: '',
      holderName: holder,
      issueDate,
      expiryDate,
      ownerId: owner(),
    };
  }
  return null;
}
