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
  return { format: 'TD2-FR', type: 'cni', state: 'FRA', surname, givenNames, number: num, nationality: 'FRA', birthDate: mrzDate(birth, 'birth'), expiryDate: '', checks };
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

// Documents prévus dans d'autres espaces (pas encore disponibles) : on donne un intitulé.
const OTHER_KEYWORDS = [
  ['Avis d’impôt', 'Finances et impôts', /AVIS D.?IMPOT|IMPOT SUR LE REVENU|AVIS DE TAXE/],
  ['Bulletin de salaire', 'Travail et carrière', /BULLETIN DE (PAIE|SALAIRE)/],
  ['Facture', 'Achats et garanties', /\bFACTURE\b/],
  ['Contrat', 'Contrats et abonnements', /\bCONTRAT\b/],
  ['Attestation d’assurance', 'Assurances et protection sociale', /ATTESTATION D.?ASSURANCE|ASSURANCE HABITATION|RESPONSABILITE CIVILE/],
  ['Carte grise', 'Véhicules', /CERTIFICAT D.?IMMATRICULATION|CARTE GRISE/],
  ['Ordonnance', 'Santé', /\bORDONNANCE\b/],
  ['Quittance de loyer', 'Logement et propriété', /QUITTANCE DE LOYER|\bBAIL\b/],
  ['Attestation de droits', 'Assurances et protection sociale', /ASSURANCE MALADIE|ATTESTATION DE DROITS/],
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

// ---------- Titulaire ----------

const tokens = (s) => norm(s).split(/[^A-Z]+/).filter((t) => t.length >= 2);

// members : [{ id, name }]. Renvoie l'identifiant si un seul membre correspond.
export function matchMember(members, { givenNames = '', surname = '', text = '' } = {}) {
  const wanted = new Set([...tokens(givenNames), ...tokens(surname)]);
  const textTokens = new Set(tokens(text));
  const hits = members.filter((m) => {
    const first = tokens(m.name)[0];
    if (!first) return false;
    return wanted.size ? wanted.has(first) : textTokens.has(first);
  });
  return hits.length === 1 ? hits[0].id : null;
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
      expiryDate: mrz.expiryDate,
      issueDate,
      ownerId: matchMember(members, { givenNames: mrz.givenNames, surname: mrz.surname }),
    };
  }

  if (kw) {
    const { issueDate, expiryDate } = datesFromText(T, kw);
    return {
      type: kw,
      confidence: 'probable',
      source: 'texte',
      number: numberFromText(T, kw),
      holderName: '',
      issueDate,
      expiryDate,
      ownerId: matchMember(members, { text: all }),
    };
  }

  const other = OTHER_KEYWORDS.find(([, , re]) => re.test(T));
  if (other) {
    const { issueDate, expiryDate } = datesFromText(T, 'autre');
    return {
      type: 'autre',
      confidence: 'probable',
      source: 'texte',
      titleHint: other[0],
      futureModule: other[1],
      number: '',
      holderName: '',
      issueDate,
      expiryDate,
      ownerId: matchMember(members, { text: all }),
    };
  }
  return null;
}
