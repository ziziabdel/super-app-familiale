// Espace Véhicules : fonctions pures (sans navigateur), testables avec Node.
// Immatriculation marocaine : « 12345 | أ | 6 » (numéro, lettre arabe, région),
// « WW 123456 » pour un véhicule neuf pas encore immatriculé, ou format européen « AB-123-CD ».

const norm = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();

// Lettres des plaques marocaines, avec leur équivalent latin le plus courant.
export const PLATE_LETTERS = [
  ['أ', 'A'], ['ب', 'B'], ['د', 'D'], ['ه', 'H'], ['و', 'W'], ['ط', 'T'], ['ي', 'Y'], ['ج', 'J'], ['ش', 'CH'], ['ق', 'Q'], ['ل', 'L'], ['م', 'M'], ['ن', 'N'], ['ف', 'F'], ['ر', 'R'],
];

// Clé de comparaison d'une immatriculation : on ignore la lettre arabe (souvent mal lue
// ou tapée en latin), on garde le numéro et la région.
export function plateKey(plate) {
  const s = norm(plate).replace(/\s+/g, ' ').trim();
  if (!s) return '';
  const ww = /\bW\s?W\s*[- ]?\s*(\d{3,6})\b/.exec(s);
  if (ww) return `WW${ww[1]}`;
  const eu = /\b([A-Z]{2})\s*-?\s*(\d{3})\s*-?\s*([A-Z]{2})\b/.exec(s);
  if (eu) return `${eu[1]}${eu[2]}${eu[3]}`;
  const ma = /(\d{1,5})\D+?(\d{1,2})\s*$/.exec(s);
  if (ma) return `${Number(ma[1])}-${Number(ma[2])}`;
  const only = s.replace(/[^A-Z0-9]/g, '');
  return only.length >= 4 ? only : '';
}

// Affichage : la lettre arabe est entourée de marques « gauche à droite » (invisibles), sinon le
// navigateur inverse l'ordre (« 12345-6-أ » au lieu de « 12345-أ-6 »).
export const plateText = (p) => String(p ?? '').replace(/\u200E/g, '').replace(/([\u0600-\u06FF]+)/g, '\u200E$1\u200E');

export const sameVehiclePlate = (a, b) => !!plateKey(a) && plateKey(a) === plateKey(b);

// Numéro de châssis (VIN) : 17 caractères, jamais I, O ni Q (l'OCR les confond avec 1 et 0).
// Un caractère de trop (« 1L » lu « 1IL ») : on retire d'abord les I, O, Q, impossibles dans un VIN.
export function cleanVin(s) {
  let t = norm(s).replace(/[^A-Z0-9]/g, '');
  if (t.length > 17 && t.replace(/[IOQ]/g, '').length === 17) t = t.replace(/[IOQ]/g, '');
  t = t.replace(/[OQ]/g, '0').replace(/I/g, '1');
  return /^[A-HJ-NPR-Z0-9]{17}$/.test(t) && /\d/.test(t) && /[A-Z]/.test(t) ? t : '';
}

export const FUELS = [
  { id: 'essence', label: 'Essence' },
  { id: 'diesel', label: 'Diesel (gasoil)' },
  { id: 'hybride', label: 'Hybride' },
  { id: 'electrique', label: 'Électrique' },
  { id: 'gpl', label: 'GPL' },
];

export const CATEGORIES = [
  { id: 'voiture', label: 'Voiture' },
  { id: 'utilitaire', label: 'Utilitaire' },
  { id: 'moto', label: 'Moto, scooter' },
  { id: 'autre', label: 'Autre (camping-car, remorque…)' },
];

export const BRANDS = [
  'DACIA', 'RENAULT', 'PEUGEOT', 'CITROEN', 'HYUNDAI', 'KIA', 'TOYOTA', 'VOLKSWAGEN', 'FIAT', 'FORD', 'SKODA', 'SEAT', 'CUPRA',
  'MERCEDES-BENZ', 'MERCEDES', 'BMW', 'AUDI', 'NISSAN', 'OPEL', 'SUZUKI', 'MITSUBISHI', 'HONDA', 'MAZDA', 'CHEVROLET', 'JEEP',
  'LAND ROVER', 'RANGE ROVER', 'VOLVO', 'CHERY', 'GEELY', 'BYD', 'JAC', 'ISUZU', 'ALFA ROMEO', 'PORSCHE', 'LEXUS', 'TESLA',
  'MINI', 'SSANGYONG', 'IVECO', 'MG', 'DS', 'YAMAHA', 'PIAGGIO', 'SYM', 'KYMCO', 'VESPA', 'HAOJUE',
];

const BRAND_LABELS = { 'MERCEDES-BENZ': 'Mercedes-Benz', MERCEDES: 'Mercedes', BMW: 'BMW', BYD: 'BYD', JAC: 'JAC', MG: 'MG', DS: 'DS', SYM: 'SYM', KIA: 'Kia', CITROEN: 'Citroën', SKODA: 'Škoda', SSANGYONG: 'SsangYong' };
export const brandLabel = (b) => BRAND_LABELS[b] ?? b.toLowerCase().replace(/(^|[\s-])\p{L}/gu, (c) => c.toUpperCase());

// Nom affiché par défaut : « Dacia Logan ».
export function vehicleDefaultName(v) {
  return [v.brand, v.model].filter(Boolean).join(' ').trim() || (v.category === 'moto' ? 'Ma moto' : 'Ma voiture');
}

// Montant lu sur une facture : « 1 234,50 », « 1.234,50 », « 850.00 » → nombre.
export function parseAmount(s) {
  let t = String(s ?? '').replace(/\s/g, '');
  if (!/\d/.test(t)) return null;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/\.\d{3}(?:\.|$)/.test(t)) t = t.replace(/\./g, '');
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export function formatAmount(n) {
  if (n === null || n === undefined || n === '' || !Number.isFinite(Number(n))) return '';
  return `${Number(n).toLocaleString('fr-FR', { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 })} DH`;
}

export function formatKm(n) {
  return n === null || n === undefined || n === '' ? '' : `${Number(n).toLocaleString('fr-FR')} km`;
}
