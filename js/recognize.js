// Reconnaissance de la nature d'un document à partir du texte lu (OCR).
// Fonctions pures, sans accès au navigateur : testables avec Node.
//
// 1. Bande MRZ (lignes de « < » en bas des passeports, cartes d'identité et titres
//    de séjour) : lue selon la norme OACI 9303, avec vérification des chiffres de
//    contrôle. Résultat « sûr » quand les contrôles passent.
// 2. Sinon, mots-clés imprimés sur le document (« PERMIS DE CONDUIRE »…) et dates
//    repérées près de leurs libellés. Résultat « probable ».

import { typeShort, typeExpires, moduleOfType } from './modules.js';

const norm = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();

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
const TO_DIGIT = { O: '0', Q: '0', D: '0', U: '0', I: '1', L: '1', T: '1', Z: '2', S: '5', B: '8', G: '6', '<': '0' };
const TO_ALPHA = { 0: 'O', 1: 'I', 2: 'Z', 5: 'S', 8: 'B', 6: 'G' };
const digits = (s) => [...s].map((c) => TO_DIGIT[c] ?? c).join('');
const alphas = (s) => [...s].map((c) => TO_ALPHA[c] ?? c).join('');

// Numéro de document alphanumérique : si le contrôle échoue, on essaie de corriger
// une ou deux confusions lettre/chiffre jusqu'à retrouver le bon chiffre de contrôle.
function fixAlnum(field, cd) {
  const want = digits(cd);
  if (checkDigit(field) === want) return { value: field, ok: true };
  const swap = { ...TO_DIGIT, ...TO_ALPHA };
  delete swap['<'];
  const spots = [...field].map((c, i) => (swap[c] ? i : -1)).filter((i) => i >= 0);
  for (const i of spots) {
    const v = field.slice(0, i) + swap[field[i]] + field.slice(i + 1);
    if (checkDigit(v) === want) return { value: v, ok: true };
  }
  for (let a = 0; a < spots.length; a++) {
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
  const [sur, given = ''] = field.replace(/<+$/, '').split('<<');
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

const mrzSex = (c) => (c === 'M' ? 'M' : c === 'F' ? 'F' : '');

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
  const num = fixAlnum(l2.slice(0, 9), l2[9]);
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
    sex: mrzSex(l2[20]),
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
  const num = fixAlnum(l1.slice(5, 14), l1[14]);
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
    sex: mrzSex(l2[7]),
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
  const surname = title(alphas(l1.slice(5, 30)).replace(/<+/g, ' ').trim());
  const givenNames = title(alphas(l2.slice(13, 27)).replace(/<+/g, ' ').trim());
  return { format: 'TD2-FR', type: 'cni', state: 'FRA', surname, givenNames, number: num, nationality: 'FRA', birthDate: mrzDate(birth, 'birth'), expiryDate: '', sex: mrzSex(l2[34]), checks };
}

function parseTD2(l1, l2) {
  l1 = fit(l1, 36);
  l2 = fit(l2, 36);
  const code = alphas(l1.slice(0, 2)).replace(/<$/, '');
  const state = alphas(l1.slice(2, 5));
  const num = fixAlnum(l2.slice(0, 9), l2[9]);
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
    sex: mrzSex(l2[20]),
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
    // Une vraie bande contient toujours des « << » (séparateurs, remplissage) : une ligne de
    // texte ordinaire collée sans espaces ne doit pas passer pour une bande MRZ.
    if (![a, b, c].some((l) => l?.includes('<<'))) continue;
    if (/^P[A-Z0-9<]/.test(a) && b && a.length >= 40 && b.length >= 40) results.push(parseTD3(a, b));
    // Visa (vignette MRV-A sur 44 caractères, MRV-B sur 36) : mêmes champs que le passeport.
    else if (/^V[A-Z0-9<]/.test(a) && b && a.length >= 40 && b.length >= 40) results.push({ ...parseTD3(a, b), type: 'visa', format: 'MRV-A' });
    else if (/^V[A-Z0-9<]/.test(a) && b && a.length >= 33 && a.length <= 38) results.push({ ...parseTD2(a, b), type: 'visa', format: 'MRV-B' });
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
  ['visa', /\bVISA\b(?! ?(?:ELECTRON|CARD|CLASSIC|PREMIER))|SCHENGEN/],
  ['passeport', /PASSEPORT|PASSPORT/],
  ['sejour', /TITRE DE SEJOUR|RESIDENCE PERMIT|CARTE DE RESIDENT|CARTE DE SEJOUR/],
  ['cni', /CARTE NATIONALE D.?IDENTITE|IDENTITY CARD|CARTE D.?IDENTITE/],
  ['permis', /PERMIS DE CONDUIRE|DRIVING LICEN|FUHRERSCHEIN/],
  ['livret', /LIVRET DE FAMILLE/],
  ['mariage', /ACTE DE MARIAGE/],
  ['naissance', /ACTE DE NAISSANCE|EXTRAIT D.?ACTE DE NAISSANCE/],
  ['vitale', /CARTE (?:D.?IMMATRICULATION |D.?AFFILIATION )?(?:A LA )?CNSS|CARTE AMO|CARTE D.?ASSURE AMO|CARTE VITALE/],
  ['electorale', /CARTE ELECTORALE|LISTE ELECTORALE/],
];

// Les mêmes, en expressions tolérantes aux fautes de lecture.
const TYPE_PHRASES = [
  ['visa', ['VISA SCHENGEN', 'TYPE DE VISA']],
  ['passeport', ['PASSEPORT', 'PASSPORT']],
  ['sejour', ['TITRE DE SEJOUR', 'CARTE DE RESIDENT', 'CARTE DE SEJOUR', 'RESIDENCE PERMIT']],
  ['cni', ['CARTE NATIONALE D IDENTITE', 'CARTE D IDENTITE', 'IDENTITY CARD']],
  ['permis', ['PERMIS DE CONDUIRE', 'DRIVING LICENCE']],
  ['livret', ['LIVRET DE FAMILLE']],
  ['mariage', ['ACTE DE MARIAGE']],
  ['naissance', ['ACTE DE NAISSANCE']],
  ['vitale', ['CARTE CNSS', 'CARTE AMO', 'CARTE D IMMATRICULATION CNSS', 'CARTE VITALE']],
  ['electorale', ['CARTE ELECTORALE']],
];

const DATE_RE = /(\d{1,2})\s?[./ -]\s?(\d{1,2})\s?[./ -]\s?((?:19|20)\d{2})/;

function toISO(m) {
  if (!m) return '';
  const d = Number(m[1]);
  const mo = Number(m[2]);
  if (d < 1 || d > 31 || mo < 1 || mo > 12) return '';
  return `${m[3]}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

// Date qui suit un libellé, dans les 50 caractères.
function dateAfter(text, labelRe) {
  const re = new RegExp(`(?:${labelRe.source})[^\\d]{0,50}?${DATE_RE.source}`, 'g');
  const m = re.exec(text);
  return m ? toISO([m[0], m[m.length - 3], m[m.length - 2], m[m.length - 1]]) : '';
}

function datesFromText(T, type) {
  let issueDate = '';
  let expiryDate = '';
  if (type === 'permis') {
    // Permis européen : 4a = délivrance, 4b = fin de validité.
    issueDate = dateAfter(T, /\b4\s?A\s?[.)]?/);
    expiryDate = dateAfter(T, /\b4\s?B\s?[.)]?/);
  }
  issueDate ||= dateAfter(T, /DATE DE DELIVRANCE|DELIVRE[E]? LE|DELIVRANCE|EMIS LE|DATE OF ISSUE|FAIT LE/);
  expiryDate ||= dateAfter(T, /DATE D.?EXPIRATION|EXPIRE LE|EXPIRATION|VALABLE JUSQU|FIN DE VALIDITE|DATE OF EXPIRY|VALID UNTIL/);
  return { issueDate, expiryDate };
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
      if (editDistance(cand, target, max) <= max) return true;
    }
  }
  return false;
}

// ---------- Documents de santé ----------

// [type, mots forts (3 points), mots d'appoint (1 point)]
const HEALTH_RULES = [
  ['ordonnance', ['ORDONNANCE', 'ORDONNANCE BIZONE', 'PRESCRIPTION MEDICALE'], ['QSP', 'POSOLOGIE', 'COMPRIME', 'COMPRIMES', 'GELULE', 'GELULES', 'PAR JOUR', 'MATIN MIDI SOIR', 'RENOUVELABLE', 'SACHET', 'AMPOULE', 'PHARMACIEN']],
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
  let best = null;
  for (const [id, re] of SPECIALTY_RULES) {
    const n = (T.match(re) ?? []).length;
    if (n && (!best || n > best.n)) best = { id, n };
  }
  if (best) return best.id;
  if (type === 'analyses') return 'biologie';
  if (type === 'imagerie') return 'radiologie';
  return '';
}

// ---------- Personnes, médecin, établissement ----------

const NAME_STOP = new Set(['MEDECINE', 'GENERALE', 'RADIOLOGUE', 'CARDIOLOGUE', 'PEDIATRE', 'GENERALISTE', 'SPECIALISTE', 'NE', 'NEE', 'LE', 'LA', 'AGE', 'AGEE', 'DATE', 'DOSSIER', 'IPP', 'SEXE', 'ANS', 'TEL', 'ADRESSE', 'DOCTEUR', 'DR', 'MONSIEUR', 'MADAME', 'MME', 'MR', 'M', 'MLLE', 'EST', 'A', 'AU', 'POUR', 'PATIENT', 'PATIENTE', 'NOM', 'PRENOM', 'PRENOMS', 'NUMERO', 'N', 'SECU', 'SS', 'INS', 'MEDECIN', 'SERVICE', 'ET', 'QUI', 'VU', 'EN', 'CONSULTATION', 'MERCI', 'CHER', 'CHERE', 'CONFRERE', 'TITULAIRE', 'ASSURE', 'ASSUREE', 'SOUSCRIPTEUR', 'ADHERENT', 'BENEFICIAIRE', 'SALARIE', 'EMPLOYE', 'CONTRIBUABLE', 'ELEVE', 'ETUDIANT', 'LOCATAIRE', 'PROPRIETAIRE', 'CLIENT', 'PASSAGER', 'FILS', 'FILLE', 'EPOUX', 'EPOUSE', 'PERE', 'MERE', 'RUE', 'AVENUE', 'BD', 'BOULEVARD', 'QUARTIER', 'APPT', 'IMMEUBLE', 'RESIDENCE', 'CIN', 'CNI', 'MATRICULE', 'CLASSE', 'NIVEAU', 'VILLE', 'CODE', 'CP', 'BP', 'ID']);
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
// Libellés qui précèdent le nom de la personne concernée, selon le document.
const ROLE_LABELS =
  'TITULAIRE(?: DU (?:COMPTE|CONTRAT))?|ASSUREE?|ASSURE\\(E\\)|SOUSCRIPTEUR|ADHERENTE?|BENEFICIAIRE|SALARIEE?|EMPLOYEE?|CONTRIBUABLE|ELEVE|ETUDIANTE?|LOCATAIRE|PROPRIETAIRE|CLIENTE?|PASSAGER|PASSENGER|NOM DU (?:CLIENT|SALARIE|TITULAIRE|BENEFICIAIRE|PASSAGER|SOUSCRIPTEUR)|NOM DE L.?(?:ELEVE|ASSURE|ADHERENT|ETUDIANT)|DESTINATAIRE|DELIVRE A|DECERNE A';

// Caractères que l'OCR confond avec des lettres à l'intérieur des mots : ZIZ| → ZIZI, C0LIN → COLIN.
export function fixLetters(T) {
  return T.replace(/([A-Z])[|!]{1,2}(?=[A-Z\s'-]|$)/gm, '$1I')
    .replace(/([A-Z]{2})1(?=[\s'-]|$)/gm, '$1I')
    .replace(/([A-Z])[|!1]([A-Z])/g, '$1I$2')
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
  let name = tryRe(new RegExp(`\\bPATIENT(?:E)?\\s*(?:NOM)?\\s*(?:[:\\-]\\s*(?:${CIVILITY}\\s+)?|${CIVILITY}\\s+)(${NAME_CHARS})`));
  // 1 bis. « Titulaire : », « Assuré : », « Salarié : », « Élève : »… (tous les documents)
  if (!name) name = tryRe(new RegExp(`\\b(?:${ROLE_LABELS})\\s*(?:NOM)?\\s*(?:[:\\-]\\s*(?:${CIVILITY}\\s+)?|${CIVILITY}\\s+)(${NAME_CHARS})`));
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

// Redonne aux mots d'un nom leurs accents, tels qu'ils figurent dans le texte d'origine.
export function withAccents(name, original) {
  if (!name) return '';
  const words = new Map();
  for (const w of String(original).split(/[^\p{L}'-]+/u)) if (w) words.set(norm(w), w);
  return name
    .split(' ')
    .map((part) => {
      const found = words.get(norm(part));
      return found && found !== found.toUpperCase() ? found[0].toUpperCase() + found.slice(1).toLowerCase() : found && /[^\x00-\x7F]/.test(found) ? titleCase(found) : part;
    })
    .join(' ');
}

export function doctorFromText(T) {
  T = fixLetters(T);
  const m = /\b(?:DR|DOCTEUR|PR|PROFESSEUR)[ .]*[ ]([A-Z][A-Z'\-]*\.?(?:[ ]+[A-Z][A-Z'\-]+){0,2})/.exec(T);
  if (!m) return '';
  const n = cleanName(m[1]);
  return n ? `Dr ${titleCase(n)}` : '';
}

export function facilityFromText(T) {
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
    if (iso) out.push({ iso, at: m.index });
  }
  const reTxt = new RegExp(MONTH_RE.source, 'g');
  while ((m = reTxt.exec(T))) {
    const iso = toISO([m[0], m[1], String(MONTHS.indexOf(m[2]) + 1), m[3]]);
    if (iso) out.push({ iso, at: m.index });
  }
  return out.sort((a, b) => a.at - b.at);
}

function birthDateFromText(T) {
  const re = new RegExp(`(?:NE\\(?E?\\)?|NEE)\\s+LE|DATE DE NAISSANCE|D\\.?\\s?N\\.?\\s*:`);
  const m = re.exec(T);
  if (!m) return '';
  return allDates(T.slice(m.index, m.index + 60))[0]?.iso ?? '';
}

// Date du document : après un libellé (« le », « fait le », « date de l'examen »…), sinon
// la première date plausible qui n'est pas la date de naissance.
function documentDate(T, birth, now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  const ok = (iso) => iso && iso !== birth && iso <= today && iso >= '1950-01-01';
  const labels = /DATE DE L.?EXAMEN|DATE DU PRELEVEMENT|PRELEVE LE|DATE DE SORTIE|DATE DE CONSULTATION|FAIT A [A-Z' -]{2,30}LE|FAIT LE|EDITE LE|\bLE\b/g;
  let m;
  while ((m = labels.exec(T))) {
    const d = allDates(T.slice(m.index, m.index + 45))[0];
    if (d && d.at <= 30 && ok(d.iso)) return d.iso;
  }
  return allDates(T).find((d) => ok(d.iso))?.iso ?? '';
}

// ---------- Titulaire ----------

const tokens = (s) => norm(s).split(/[^A-Z]+/).filter((t) => t.length >= 2);

// members : [{ id, name }]. Renvoie l'identifiant si un seul membre correspond.
// On compare tous les mots du nom ; un mot porté par plusieurs membres (le nom de
// famille commun) ne suffit pas à lui seul à désigner quelqu'un.
export function matchMember(members, { givenNames = '', surname = '', text = '' } = {}) {
  const wanted = new Set([...tokens(givenNames), ...tokens(surname)]);
  const pool = wanted.size ? wanted : new Set(tokens(text));
  const info = members.map((m) => ({ m, toks: [...new Set(tokens(m.name))] })).filter((x) => x.toks.length);
  const count = new Map();
  for (const { toks } of info) for (const t of toks) count.set(t, (count.get(t) ?? 0) + 1);
  const scored = info
    .map(({ m, toks }) => {
      const hits = toks.filter((t) => pool.has(t));
      return { m, full: hits.length === toks.length, hits: hits.length, distinctive: hits.some((t) => count.get(t) === 1) };
    })
    .filter((x) => x.hits);
  const full = scored.filter((x) => x.full && (x.distinctive || wanted.size));
  if (full.length === 1) return full[0].m.id;
  if (full.length > 1) {
    const top = Math.max(...full.map((x) => x.hits));
    const best = full.filter((x) => x.hits === top);
    return best.length === 1 ? best[0].m.id : null;
  }
  // Nom lu sur le document : tous ses mots doivent figurer dans le nom du membre (« Zizi Adam »
  // ne désigne pas « Abdelaziz Zizi » à cause du seul nom de famille commun).
  if (wanted.size) {
    const cover = scored.filter((x) => [...wanted].every((t) => x.m && tokens(x.m.name).includes(t)));
    return cover.length === 1 ? cover[0].m.id : null;
  }
  const dist = scored.filter((x) => x.distinctive);
  return dist.length === 1 ? dist[0].m.id : null;
}

// ---------- Sexe, autres personnes, organisme ----------

// Sexe de la personne concernée : « Sexe : F », « née le », « fille de », civilité.
export function sexFromText(T) {
  const m = /\bSEXE\s*(?:\/\s*SEX)?\s*[:.]?\s*(MASCULIN|FEMININ|M|F|H)\b/.exec(T);
  if (m) return m[1][0] === 'F' ? 'F' : 'M';
  if (/\bFILLE\s+DE\b|\bNEE\s+LE\b|\bNE\(E\)\s+LE\b(?=.*\bMME\b)/.test(T)) return 'F';
  if (/\bFILS\s+DE\b|\bNE\s+LE\b/.test(T)) return 'M';
  for (const line of T.split('\n')) {
    if (/MADAME\s*,?\s*MONSIEUR|MONSIEUR\s*,?\s*MADAME|\bCHERE?\b/.test(line)) continue;
    const c = /(?:^|[^A-Z])(MONSIEUR|MADAME|MADEMOISELLE|MLLE|MME|MR)\.?\s+(?!DR\b|DOCTEUR\b|LE DR)/.exec(line);
    if (c) return /^M(ONSIEUR|R)$/.test(c[1]) ? 'M' : 'F';
  }
  return '';
}

// Autres personnes citées avec leur rôle : parents (« fils de X et de Y », « Père : »),
// conjoint (« Époux : »). Sert à deviner le lien de parenté.
export function peopleFromText(T) {
  const out = [];
  const add = (raw, role) => {
    const n = cleanName(raw.trim());
    if (n && !out.some((p) => p.name === titleCase(n))) out.push({ name: titleCase(n), role });
  };
  const lines = fixLetters(T).split('\n');
  for (const line of lines) {
    const m = /\b(?:FILS|FILLE|NEE?|ENFANT)\s+DE\s+(?:FEU\s+)?([A-Z][A-Z' -]{2,45}?)\s+ET\s+DE\s+(?:FEUE?\s+)?([A-Z][A-Z' -]{2,45})/.exec(line);
    if (m) {
      add(m[1], 'pere');
      add(m[2], 'mere');
    }
  }
  const labelled = [
    [/\bPERE\s*[:\-]\s*(?:M\.?\s+|MONSIEUR\s+)?([A-Z][A-Z' -]{2,45})/, 'pere'],
    [/\bMERE\s*[:\-]\s*(?:MME\.?\s+|MADAME\s+)?([A-Z][A-Z' -]{2,45})/, 'mere'],
    [/\b(?:EPOUX|EPOUSE|CONJOINTE?|CONJOINT\(E\)|MARI)\s*[:\-]\s*(?:M\.?\s+|MME\.?\s+)?([A-Z][A-Z' -]{2,45})/, 'conjoint'],
  ];
  for (const line of lines) for (const [re, role] of labelled) {
    const m = re.exec(line);
    if (m) add(m[1], role);
  }
  return out;
}

// Organismes connus (Maroc et France), pour classer et intituler les documents.
const ORGS = [
  ['DGI', /DIRECTION GENERALE DES IMPOTS|\bDGI\b/], ['Impôts (DGFiP)', /\bDGFIP\b|IMPOTS\.GOUV/], ['CNSS', /\bCNSS\b|CAISSE NATIONALE DE SECURITE SOCIALE/], ['CNOPS', /\bCNOPS\b/], ['CAF', /\bCAF\b|ALLOCATIONS FAMILIALES/], ['CIMR', /\bCIMR\b/], ['CMR', /\bCMR\b|CAISSE MAROCAINE DES RETRAITES/], ['Assurance Maladie', /\bCPAM\b|AMELI/], ['URSSAF', /\bURSSAF\b/], ['France Travail', /POLE EMPLOI|FRANCE TRAVAIL/],
  ['Lydec', /\bLYDEC\b/], ['Redal', /\bREDAL\b/], ['Amendis', /\bAMENDIS\b/], ['ONEE', /\bONEE?\b/], ['Radeema', /\bRADEEMA\b/], ['EDF', /\bEDF\b/], ['Engie', /\bENGIE\b/], ['Veolia', /\bVEOLIA\b/],
  ['Maroc Telecom', /MAROC TELECOM|\bIAM\b/], ['Orange', /\bORANGE\b/], ['inwi', /\bINWI\b/], ['SFR', /\bSFR\b/], ['Bouygues Telecom', /BOUYGUES TELECOM/], ['Free', /\bFREE (?:MOBILE|TELECOM)\b/],
  ['Attijariwafa bank', /ATTIJARI/], ['Bank of Africa', /BANK OF AFRICA|\bBMCE\b/], ['Banque Populaire', /BANQUE POPULAIRE|\bBCP\b/], ['CIH Bank', /\bCIH\b/], ['Crédit du Maroc', /CREDIT DU MAROC/], ['Société Générale', /SOCIETE GENERALE/], ['BNP Paribas', /BNP PARIBAS/], ['Crédit Agricole', /CREDIT AGRICOLE/], ['CIC', /\bCIC\b/], ['LCL', /\bLCL\b/], ['La Banque Postale', /BANQUE POSTALE/], ['Al Barid Bank', /AL BARID BANK/],
  ['Wafa Assurance', /WAFA ASSURANCE/], ['AXA', /\bAXA\b/], ['RMA', /\bRMA\b/], ['Sanlam', /SANLAM|SAHAM/], ['AtlantaSanad', /ATLANTA|SANAD/], ['Allianz', /ALLIANZ/], ['MAIF', /\bMAIF\b/], ['MACIF', /\bMACIF\b/], ['MAAF', /\bMAAF\b/], ['Groupama', /GROUPAMA/], ['GMF', /\bGMF\b/],
  ['Royal Air Maroc', /ROYAL AIR MAROC/], ['ONCF', /\bONCF\b/], ['Air France', /AIR FRANCE/], ['SNCF', /\bSNCF\b/], ['Booking.com', /BOOKING\.COM/], ['Airbnb', /AIRBNB/],
  ['ANTAI', /\bANTAI\b/], ['NARSA', /\bNARSA\b/],
];

export function orgFromText(T) {
  return ORGS.find(([, re]) => re.test(T))?.[0] ?? '';
}

// ---------- Documents des autres espaces ----------

// [type, mots forts (3 points), mots d'appoint (1 point)] — du plus précis au plus général ;
// à score égal, le premier l'emporte.
const OTHER_RULES = [
  ['impot', ['AVIS D IMPOSITION', 'AVIS D IMPOT', 'IMPOT SUR LE REVENU', 'DECLARATION DE REVENUS', 'DIRECTION GENERALE DES IMPOTS', 'DGFIP'], ['REVENU FISCAL', 'QUOTIENT FAMILIAL', 'PRELEVEMENT A LA SOURCE', 'NUMERO FISCAL', 'CONTRIBUABLE', 'IDENTIFIANT FISCAL']],
  ['taxe', ['TAXE D HABITATION', 'TAXE FONCIERE', 'TAXE DE SERVICES COMMUNAUX', 'VIGNETTE AUTOMOBILE', 'TAXE SPECIALE ANNUELLE'], ['COMMUNE', 'MONTANT A PAYER', 'ARTICLE', 'ROLE']],
  ['rib', ['RELEVE D IDENTITE BANCAIRE', 'RIB', 'IBAN', 'ATTESTATION BANCAIRE', 'ATTESTATION DE SOLDE'], ['BIC', 'SWIFT', 'CODE BANQUE', 'CLE RIB', 'TITULAIRE DU COMPTE', 'DOMICILIATION']],
  ['releve', ['RELEVE DE COMPTE', 'RELEVE BANCAIRE', 'EXTRAIT DE COMPTE'], ['SOLDE', 'DEBIT', 'ANCIEN SOLDE', 'NOUVEAU SOLDE', 'VIREMENT', 'AGENCE', 'OPERATIONS']],
  ['credit', ['OFFRE DE PRET', 'CONTRAT DE CREDIT', 'TABLEAU D AMORTISSEMENT', 'ECHEANCIER', 'PRET IMMOBILIER', 'CREDIT A LA CONSOMMATION'], ['TAEG', 'MENSUALITE', 'CAPITAL RESTANT', 'TAUX', 'DUREE DU PRET']],
  ['epargne', ['PLAN D EPARGNE', 'LIVRET A', 'RELEVE DE SITUATION', 'RETRAITE COMPLEMENTAIRE', 'COMPTE TITRES'], ['VERSEMENTS', 'PLUS VALUES', 'ENCOURS', 'EPARGNE']],
  ['salaire', ['BULLETIN DE PAIE', 'BULLETIN DE SALAIRE', 'FICHE DE PAIE', 'SALAIRE DE BASE'], ['COTISATIONS', 'SALAIRE BRUT', 'NET IMPOSABLE', 'NET A PAYER', 'EMPLOYEUR', 'CONGES PAYES', 'MATRICULE', 'IGR', 'HEURES']],
  ['contrat_travail', ['CONTRAT DE TRAVAIL', 'CONTRAT A DUREE INDETERMINEE', 'CONTRAT A DUREE DETERMINEE', 'PROMESSE D EMBAUCHE'], ['PERIODE D ESSAI', 'REMUNERATION', 'EMPLOYEUR', 'SALARIE', 'FONCTIONS', 'CONVENTION COLLECTIVE', 'CDI', 'CDD']],
  ['attestation_travail', ['ATTESTATION DE TRAVAIL', 'ATTESTATION EMPLOYEUR', 'CERTIFICAT DE TRAVAIL', 'ATTESTATION DE SALAIRE'], ['EN QUALITE DE', 'DEPUIS LE', 'POUR SERVIR ET VALOIR', 'EMPLOYE', 'SOCIETE']],
  ['cv', ['CURRICULUM VITAE', 'LETTRE DE MOTIVATION'], ['EXPERIENCE PROFESSIONNELLE', 'EXPERIENCES PROFESSIONNELLES', 'FORMATION', 'COMPETENCES', 'LANGUES', 'CENTRES D INTERET']],
  ['chomage', ['POLE EMPLOI', 'FRANCE TRAVAIL', 'ALLOCATION CHOMAGE', 'RELEVE DE CARRIERE', 'PENSION DE RETRAITE', 'CAISSE DE RETRAITE', 'CIMR', 'RCAR'], ['ALLOCATION', 'PENSION', 'TRIMESTRES']],
  ['carte_grise', ['CERTIFICAT D IMMATRICULATION', 'CARTE GRISE'], ['MARQUE', 'NUMERO DE CHASSIS', 'PUISSANCE FISCALE', 'PREMIERE MISE EN CIRCULATION', 'PTAC', 'CARBURANT', 'GENRE', 'NUMERO D IMMATRICULATION']],
  ['controle_technique', ['CONTROLE TECHNIQUE', 'VISITE TECHNIQUE'], ['DEFAILLANCES', 'CONTRE VISITE', 'PROCHAIN CONTROLE', 'KILOMETRAGE', 'IMMATRICULATION']],
  ['amende', ['AVIS DE CONTRAVENTION', 'AMENDE FORFAITAIRE', 'PROCES VERBAL D INFRACTION', 'CONTRAVENTION'], ['INFRACTION', 'RADAR', 'EXCES DE VITESSE', 'MAJOREE', 'ANTAI']],
  ['entretien', ['ORDRE DE REPARATION', 'VIDANGE', 'REVISION DU VEHICULE'], ['PNEUS', 'PLAQUETTES', 'FILTRE', 'KILOMETRAGE', 'GARAGE', 'IMMATRICULATION']],
  ['assurance_auto', ['ATTESTATION D ASSURANCE AUTOMOBILE', 'ASSURANCE AUTOMOBILE', 'CARTE VERTE', 'ASSURANCE AUTO'], ['IMMATRICULATION', 'VEHICULE', 'CONDUCTEUR', 'BONUS', 'TOUS RISQUES', 'AU TIERS']],
  ['assurance_habitation', ['ASSURANCE HABITATION', 'MULTIRISQUE HABITATION'], ['RESPONSABILITE CIVILE', 'LOGEMENT ASSURE', 'DEGATS DES EAUX', 'INCENDIE', 'RISQUE ASSURE']],
  ['assurance_vie', ['ASSURANCE VIE', 'CONTRAT DE PREVOYANCE', 'ASSURANCE DECES'], ['BENEFICIAIRES', 'CAPITAL DECES', 'RENTE', 'SOUSCRIPTEUR', 'PREVOYANCE']],
  ['securite_sociale', ['ATTESTATION DE DROITS', 'CNSS', 'CAISSE NATIONALE DE SECURITE SOCIALE', 'CNOPS', 'CAISSE D ALLOCATIONS FAMILIALES', 'ATTESTATION D IMMATRICULATION', 'ALLOCATIONS FAMILIALES', 'ASSURANCE MALADIE OBLIGATOIRE'], ['IMMATRICULATION', 'AFFILIATION', 'AYANTS DROIT', 'AMO', 'CAF', 'ASSURE SOCIAL']],
  ['sinistre', ['CONSTAT AMIABLE', 'DECLARATION DE SINISTRE'], ['DOMMAGES', 'EXPERTISE', 'INDEMNISATION', 'ACCIDENT', 'SINISTRE']],
  ['assurance_autre', ['ATTESTATION D ASSURANCE', 'CONDITIONS PARTICULIERES', 'POLICE D ASSURANCE', 'AVIS D ECHEANCE'], ['ASSURE', 'ASSUREUR', 'PRIME', 'GARANTIES', 'ECHEANCE', 'COTISATION']],
  ['bail', ['CONTRAT DE BAIL', 'CONTRAT DE LOCATION', 'BAIL D HABITATION'], ['BAILLEUR', 'PRENEUR', 'LOCATAIRE', 'LOYER MENSUEL', 'DEPOT DE GARANTIE', 'ETAT DES LIEUX', 'BAIL']],
  ['quittance', ['QUITTANCE DE LOYER', 'RECU DE LOYER', 'QUITTANCE'], ['LOYER', 'CHARGES', 'BAILLEUR', 'LOCATAIRE']],
  ['titre_propriete', ['TITRE FONCIER', 'TITRE DE PROPRIETE', 'ACTE DE VENTE', 'ACTE NOTARIE', 'COMPROMIS DE VENTE', 'CONSERVATION FONCIERE'], ['ACQUEREUR', 'VENDEUR', 'PRIX DE VENTE', 'PARCELLE', 'NOTAIRE']],
  ['energie', ['FACTURE D ELECTRICITE', 'FACTURE D EAU', 'FACTURE DE GAZ', 'LYDEC', 'REDAL', 'AMENDIS', 'ONEE', 'RADEEMA', 'EDF', 'ENGIE', 'VEOLIA'], ['KWH', 'CONSOMMATION', 'INDEX', 'COMPTEUR', 'ELECTRICITE', 'EAU POTABLE', 'ASSAINISSEMENT']],
  ['syndic', ['SYNDIC', 'COPROPRIETE', 'APPEL DE FONDS', 'CHARGES DE COPROPRIETE'], ['COPROPRIETAIRE', 'TANTIEMES', 'RESIDENCE']],
  ['travaux', ['DEVIS', 'FACTURE DE TRAVAUX'], ['MAIN D OEUVRE', 'FOURNITURE', 'POSE', 'CHANTIER']],
  ['telephone', ['MAROC TELECOM', 'INWI', 'SFR', 'BOUYGUES TELECOM', 'FREE MOBILE', 'FORFAIT MOBILE', 'FIBRE OPTIQUE', 'BOX INTERNET', 'ADSL'], ['FORFAIT', 'APPELS', 'SMS', 'DATA', 'LIGNE', 'INTERNET', 'ORANGE', 'IAM']],
  ['certificat_scolarite', ['CERTIFICAT DE SCOLARITE', 'ATTESTATION DE SCOLARITE', 'ATTESTATION D INSCRIPTION', 'CERTIFICAT D INSCRIPTION', 'FICHE D INSCRIPTION'], ['ANNEE SCOLAIRE', 'ELEVE', 'CLASSE', 'ECOLE', 'COLLEGE', 'LYCEE', 'UNIVERSITE', 'NIVEAU']],
  ['bulletin', ['BULLETIN SCOLAIRE', 'BULLETIN DE NOTES', 'RELEVE DE NOTES', 'BULLETIN TRIMESTRIEL', 'BULLETIN SEMESTRIEL'], ['MOYENNE', 'APPRECIATION', 'TRIMESTRE', 'SEMESTRE', 'PROFESSEUR PRINCIPAL', 'MATIERES', 'RANG']],
  ['diplome', ['DIPLOME', 'BACCALAUREAT', 'ATTESTATION DE REUSSITE'], ['MENTION', 'SESSION', 'JURY', 'ADMIS', 'LICENCE', 'MASTER', 'BREVET']],
  ['scolarite_facture', ['FRAIS DE SCOLARITE', 'FRAIS D INSCRIPTION', 'CANTINE', 'TRANSPORT SCOLAIRE'], ['MENSUALITE', 'ELEVE', 'ECOLE', 'MONTANT']],
  ['billet', ['CARTE D EMBARQUEMENT', 'BOARDING PASS', 'E TICKET', 'RESERVATION DE VOL', 'BILLET'], ['VOL', 'FLIGHT', 'GATE', 'SIEGE', 'SEAT', 'DEPART', 'ARRIVEE', 'PASSAGER', 'PNR', 'TRAIN', 'VOITURE']],
  ['visa', ['VISA', 'SCHENGEN', 'ESTA', 'AUTORISATION DE VOYAGE'], ['DUREE DU SEJOUR', 'NOMBRE D ENTREES', 'CONSULAT', 'AMBASSADE']],
  ['reservation', ['CONFIRMATION DE RESERVATION', 'LOCATION DE VOITURE', 'AIRBNB', 'BOOKING'], ['NUITS', 'CHAMBRE', 'HOTEL', 'CHECK IN', 'CHECK OUT', 'ARRIVEE', 'DEPART']],
  ['veterinaire', ['VETERINAIRE', 'PASSEPORT POUR ANIMAL', 'CLINIQUE VETERINAIRE'], ['CHIEN', 'CHAT', 'RACE', 'PUCE', 'TATOUAGE', 'RAGE']],
  ['garantie', ['CERTIFICAT DE GARANTIE', 'BON DE GARANTIE', 'EXTENSION DE GARANTIE', 'GARANTIE CONSTRUCTEUR'], ['GARANTIE', 'NUMERO DE SERIE', 'DATE D ACHAT', 'DUREE DE GARANTIE']],
  ['notice', ['MODE D EMPLOI', 'NOTICE D UTILISATION', 'MANUEL D UTILISATION', 'GUIDE D INSTALLATION'], ['CONSIGNES DE SECURITE', 'INSTALLATION', 'CARACTERISTIQUES TECHNIQUES']],
  ['abonnement', ['ABONNEMENT', 'CARTE D ABONNEMENT'], ['MENSUEL', 'RESILIATION', 'RENOUVELLEMENT', 'TACITE RECONDUCTION', 'PRELEVEMENT']],
  ['facture', ['FACTURE', 'TICKET DE CAISSE', 'BON DE LIVRAISON'], ['TOTAL TTC', 'TVA', 'QUANTITE', 'PRIX UNITAIRE', 'MONTANT HT', 'NET A PAYER']],
  ['contrat', ['CONTRAT', 'CONDITIONS GENERALES', 'CONVENTION'], ['ENTRE LES SOUSSIGNES', 'DUREE', 'RESILIATION', 'SIGNATURE', 'OBJET DU CONTRAT']],
  ['attestation', ['ATTESTATION', 'JE SOUSSIGNE'], ['POUR SERVIR ET VALOIR', 'ATTESTE', 'CERTIFIE']],
  ['courrier', ['VEUILLEZ AGREER', 'MADAME MONSIEUR'], ['CORDIALEMENT', 'SALUTATIONS', 'OBJET']],
];

// Types généraux : retenus seulement si aucun type précis ne convient.
const GENERIC_TYPES = new Set(['facture', 'contrat', 'abonnement', 'attestation', 'courrier']);

// Meilleur type hors identité et santé : { type, score } ou null.
export function otherType(idx) {
  let best = null;
  let generic = null;
  for (const [type, strong, weak] of OTHER_RULES) {
    const score = strong.filter((w) => hasPhrase(idx, w)).length * 3 + Math.min(weak.filter((w) => hasPhrase(idx, w)).length, 4);
    if (score < 3) continue;
    if (GENERIC_TYPES.has(type)) {
      if (!generic || score > generic.score) generic = { type, score };
    } else if (!best || score > best.score) best = { type, score };
  }
  return best ?? generic;
}

// Date de fin : « valable du … au … », « échéance », « jusqu'au », « prochain contrôle »…
function endDate(T) {
  const range = new RegExp(`\\bDU\\s+${DATE_RE.source}\\s+AU\\s+${DATE_RE.source}`).exec(T);
  if (range) return toISO([range[0], range[4], range[5], range[6]]);
  return (
    datesFromText(T, 'autre').expiryDate ||
    dateAfter(T, /DATE D.?ECHEANCE|ECHEANCE|JUSQU.?AU|DATE DE FIN|FIN DE CONTRAT|PROCHAIN CONTROLE|PROCHAINE VISITE|VALIDE JUSQU|VALABLE AU|FIN DE GARANTIE/)
  );
}

// ---------- Lien de parenté ----------

const familyTokens = (name) => tokens(name).filter((t) => t.length >= 3);
const yearsBetween = (a, b) => (Date.parse(b) - Date.parse(a)) / (365.25 * 86400000);

// Devine le lien de parenté d'une personne lue sur un document avec l'administrateur du
// foyer (« Moi »). Une proposition, toujours à confirmer : { relation, reason } ou null.
// r : { holderName, sex, birthDate, people } ; members : [{ id, name, relation, birthDate, sex }].
export function inferRelation(r, members = [], now = new Date()) {
  if (!r?.holderName) return null;
  const sex = r.sex || '';
  const by = (m, f, n) => (sex === 'M' ? m : sex === 'F' ? f : n);
  const me = members.find((m) => m.relation === 'moi') ?? members.find((m) => m.role === 'admin');
  const isMember = (name, m) => !!m && matchMember([m], { givenNames: name }) === m.id;
  const withRel = (...rels) => members.filter((m) => rels.includes(m.relation));
  for (const p of r.people ?? []) {
    if (p.role === 'pere' || p.role === 'mere') {
      const parentWord = p.role === 'pere' ? 'père' : 'mère';
      if (isMember(p.name, me) || withRel('conjoint').some((m) => isMember(p.name, m)))
        return { relation: by('fils', 'fille', 'enfant'), reason: `${p.name} figure comme ${parentWord} sur le document` };
      if (withRel('pere', 'mere', 'parent').some((m) => isMember(p.name, m)))
        return { relation: by('frere', 'soeur', 'fratrie'), reason: `même ${parentWord} que vous (${p.name})` };
      if (withRel('fils', 'fille', 'enfant').some((m) => isMember(p.name, m)))
        return { relation: 'petitenfant', reason: `${p.name}, votre enfant, figure comme ${parentWord}` };
    }
    if (p.role === 'conjoint' && isMember(p.name, me)) return { relation: 'conjoint', reason: 'vous figurez comme conjoint(e) sur le document' };
  }
  if (!me) return null;
  // Nom de famille commun : un mot placé en tête ou en fin dans les deux noms
  // (les documents écrivent « NOM Prénom » ou « Prénom NOM »).
  const edges = (name) => {
    const t = familyTokens(name);
    return new Set([t[0], t[t.length - 1]].filter(Boolean));
  };
  const mine = edges(me.name);
  const shared = [...edges(r.holderName)].some((t) => mine.has(t));
  if (!shared) return null;
  if (r.birthDate && me.birthDate) {
    const diff = yearsBetween(me.birthDate, r.birthDate);
    const years = Math.round(Math.abs(diff));
    if (diff >= 15) return { relation: by('fils', 'fille', 'enfant'), reason: `même nom de famille, né(e) ${years} ans après vous` };
    if (diff <= -40) return { relation: 'grandparent', reason: `même nom de famille, né(e) ${years} ans avant vous` };
    if (diff <= -15) return { relation: by('pere', 'mere', 'parent'), reason: `même nom de famille, né(e) ${years} ans avant vous` };
    return { relation: by('frere', 'soeur', 'fratrie'), reason: `même nom de famille, ${years ? `${years} an${years > 1 ? 's' : ''} d’écart` : 'même âge'}` };
  }
  if (r.birthDate && yearsBetween(r.birthDate, now.toISOString()) < 18)
    return { relation: by('fils', 'fille', 'enfant'), reason: 'même nom de famille, mineur(e)' };
  return null;
}

// ---------- Synthèse ----------

// texts : textes lus sur chaque page (et éventuellement une seconde lecture de la bande MRZ).
// Chaque document reçoit un espace (module) et un type ; s'il n'est pas reconnu mais qu'il
// contient du texte, il est rangé dans « Autres documents » (confiance « faible »).
// Pour tous les documents : personne concernée, sexe, autres personnes citées, et lien de
// parenté proposé quand la personne n'est pas dans le foyer.
export function analyzeTexts(texts, members = []) {
  const r = classify(texts, members);
  if (!r) return null;
  r.module = moduleOfType(r.type);
  if (r.holderName && !r.ownerId) r.relationHint = inferRelation(r, members);
  return r;
}

function classify(texts, members) {
  const all = texts.filter(Boolean).join('\n');
  const T = norm(all);
  const mrz = parseMRZ(all);
  const kw = TYPE_KEYWORDS.find(([, re]) => re.test(T))?.[0] ?? null;
  const people = peopleFromText(T);

  if (mrz && mrz.passed >= 2) {
    // La bande MRZ fait foi ; les mots-clés aident à départager carte / titre de séjour.
    let type = mrz.type;
    if (type === 'cni' && kw === 'sejour') type = 'sejour';
    if (type === 'sejour' && kw === 'cni') type = 'cni';
    const { issueDate } = datesFromText(T, type);
    return {
      type,
      confidence: mrz.valid ? 'sure' : 'probable',
      source: 'mrz',
      number: mrz.number,
      surname: mrz.surname,
      givenNames: mrz.givenNames,
      holderName: [mrz.givenNames, mrz.surname].filter(Boolean).join(' '),
      birthDate: mrz.birthDate,
      sex: mrz.sex || sexFromText(T),
      people,
      expiryDate: mrz.expiryDate,
      issueDate,
      ownerId: matchMember(members, { givenNames: mrz.givenNames, surname: mrz.surname }),
    };
  }

  const idx = wordIndex(T);
  const health = healthType(idx);
  const other = otherType(idx);
  const kwFuzzy = kw ?? TYPE_PHRASES.find(([, list]) => list.some((p) => hasPhrase(idx, p)))?.[0] ?? null;
  const holder = withAccents(personFromText(T), all);
  // Un nom a été lu : on ne cherche que lui (pas un nom de famille croisé ailleurs dans le texte).
  const owner = () => (holder ? matchMember(members, { givenNames: holder }) : matchMember(members, { text: all }));
  const birthDate = birthDateFromText(T);
  const common = { holderName: holder, birthDate, sex: sexFromText(T), people };

  // Un document clairement médical l'emporte sur une simple mention (« carte CNSS »…).
  const healthWins = health && (!other || health.score >= other.score);
  if (healthWins && (!kwFuzzy || (health.score >= 3 && health.context >= 2))) {
    const doctor = withAccents(doctorFromText(T), all);
    const facility = facilityFromText(T);
    let label = HEALTH_LABELS[health.type];
    if (health.type === 'imagerie') label = IMAGING_NAMES.find(([w]) => hasPhrase(idx, w))?.[1] ?? label;
    const who = doctor || facility;
    return {
      ...common,
      type: health.type,
      confidence: 'probable',
      source: 'texte',
      titleHint: who ? `${label} – ${who}` : label,
      issuer: who,
      specialty: specialtyFromText(T, health.type),
      number: '',
      issueDate: documentDate(T, birthDate),
      expiryDate: '',
      ownerId: owner(),
    };
  }

  // Papier d'identité, sauf si le texte ressemble nettement à un autre document
  // (une attestation qui cite un numéro de carte d'identité, par exemple).
  if (kwFuzzy && (!other || other.score < 5 || (kwFuzzy === 'vitale' && other.type === 'securite_sociale'))) {
    const { issueDate, expiryDate: exp } = datesFromText(T, kwFuzzy);
    const expiryDate = exp || (kwFuzzy === 'visa' ? endDate(T) : '');
    return {
      ...common,
      type: kwFuzzy,
      confidence: 'probable',
      source: 'texte',
      number: numberFromText(T, kwFuzzy),
      issueDate,
      expiryDate,
      ownerId: owner(),
    };
  }

  if (other) {
    const org = orgFromText(T);
    const label = typeShort(other.type);
    return {
      ...common,
      type: other.type,
      confidence: 'probable',
      source: 'texte',
      titleHint: org ? `${label} – ${org}` : label,
      issuer: org,
      number: numberFromText(T, other.type),
      issueDate: documentDate(T, birthDate),
      expiryDate: typeExpires(other.type) ? endDate(T) : '',
      ownerId: owner(),
    };
  }

  // Rien de reconnu, mais du texte : rangé dans « Autres documents », à vérifier.
  if (T.replace(/[^A-Z0-9]/g, '').length < 25) return null;
  const org = orgFromText(T);
  return {
    ...common,
    type: 'autre',
    confidence: 'faible',
    source: 'texte',
    titleHint: org ? `Document – ${org}` : '',
    issuer: org,
    number: '',
    issueDate: documentDate(T, birthDate),
    expiryDate: '',
    ownerId: owner(),
  };
}
