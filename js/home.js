// Espace « Maison » : Wi-Fi (code QR), codes d'accès, compteurs, appareils, contacts.
// Lecture et fabrication des codes QR sur l'appareil (jsQR et qrcode-generator, dans vendor/qr).

// ---------- Format des codes QR Wi-Fi ----------
// WIFI:T:WPA;S:MonReseau;P:motdepasse;H:false;;
// Les caractères \ ; , : " sont précédés d'une barre oblique inverse.

const unescapeWifi = (s) => s.replace(/\\(.)/g, '$1');
const escapeWifi = (s) => String(s ?? '').replace(/([\\;,:"])/g, '\\$1');

// Renvoie { ssid, password, security, hidden } ou null si ce n'est pas un code Wi-Fi.
export function parseWifi(text) {
  const s = String(text ?? '').trim();
  if (!/^WIFI:/i.test(s)) return null;
  const out = { ssid: '', password: '', security: 'WPA', hidden: false };
  // Découpe sur les « ; » qui ne sont pas protégés par « \ ».
  const parts = s.slice(5).match(/(?:\\.|[^;])+/g) ?? [];
  for (const part of parts) {
    const m = /^([A-Za-z]+):([\s\S]*)$/.exec(part);
    if (!m) continue;
    const value = unescapeWifi(m[2]);
    const key = m[1].toUpperCase();
    if (key === 'S') out.ssid = value;
    else if (key === 'P') out.password = value;
    else if (key === 'T') out.security = normSecurity(value);
    else if (key === 'H') out.hidden = /^true$/i.test(value);
  }
  if (!out.ssid) return null;
  if (!out.password) out.security = 'nopass';
  return out;
}

function normSecurity(v) {
  const u = String(v).toUpperCase();
  if (!u || u === 'NOPASS' || u === 'NONE') return 'nopass';
  if (u === 'WEP') return 'WEP';
  return 'WPA'; // WPA, WPA2, WPA3, SAE : « WPA » est compris par tous les téléphones
}

export function wifiString({ ssid, password = '', security = 'WPA', hidden = false }) {
  const t = security === 'nopass' || !password ? 'nopass' : security === 'WEP' ? 'WEP' : 'WPA';
  return `WIFI:T:${t};S:${escapeWifi(ssid)};${t === 'nopass' ? '' : `P:${escapeWifi(password)};`}${hidden ? 'H:true;' : ''};`;
}

export const SECURITY_LABELS = { WPA: 'WPA / WPA2 / WPA3', WEP: 'WEP (ancien)', nopass: 'Aucun mot de passe' };

// ---------- Fabriquer un code QR (image SVG) ----------

function utf8(str) {
  return [...new TextEncoder().encode(str)];
}

export async function qrSvg(text, { label = 'Code QR' } = {}) {
  const { default: qrcode } = await import('../vendor/qr/qrcode.js');
  qrcode.stringToBytes = utf8; // accents et caractères spéciaux du nom du réseau
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  const n = qr.getModuleCount();
  const q = 4; // marge blanche autour du code, nécessaire à la lecture
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + q} ${r + q}h1v1h-1z`;
  const size = n + 2 * q;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="${label.replace(/"/g, '')}"><rect width="${size}" height="${size}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}

// ---------- Lire un code QR sur une photo ----------

// Essaie plusieurs tailles : une étiquette photographiée de près ou de loin, nette ou non.
export async function decodeQrFromImage(blob) {
  const { default: jsQR } = await import('../vendor/qr/jsqr.js');
  const bmp = await createImageBitmap(blob);
  try {
    for (const side of [1200, 1800, 800, 2600]) {
      const s = Math.min(1, side / Math.max(bmp.width, bmp.height));
      const w = Math.round(bmp.width * s);
      const h = Math.round(bmp.height * s);
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bmp, 0, 0, w, h);
      const img = ctx.getImageData(0, 0, w, h);
      const found = jsQR(img.data, w, h, { inversionAttempts: 'attemptBoth' });
      if (found?.data) return found.data;
      if (s === 1) break;
    }
    return null;
  } finally {
    bmp.close?.();
  }
}

// ---------- Étiquette sans code QR : nom du réseau et clé lus dans le texte ----------
// « SSID : Livebox-1A2B », « Clé de sécurité : xxxx », « Wi-Fi key / Mot de passe : … ».
// Lecture par OCR : à vérifier caractère par caractère (O / 0, l / 1…).
export function parseWifiLabel(text) {
  const lines = String(text ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
  const value = (re) => {
    for (let i = 0; i < lines.length; i++) {
      const m = re.exec(lines[i]);
      if (!m) continue;
      const rest = lines[i].slice(m.index + m[0].length).replace(/^[\s:=.\-–]+/, '').trim();
      const v = rest || lines[i + 1] || '';
      const word = v.split(/\s{2,}|\s+(?=(?:cl[ée]|key|mot de passe|password|ssid)(?![\p{L}\d]))/iu)[0].trim();
      if (word) return word;
    }
    return '';
  };
  // Fin de mot qui tient compte des accents (« clé », « sécurité »).
  const ssid = value(/\b(?:SSID|nom du r[ée]seau|r[ée]seau wi-?fi|wi-?fi name|network name|nom wi-?fi)(?![\p{L}\d])/iu);
  const password = value(/\b(?:cl[ée](?:\s+de\s+s[ée]curit[ée]|\s+wi-?fi|\s+wpa2?|\s+wep)?|mot de passe(?:\s+wi-?fi)?|wi-?fi key|wpa2?\s*key|password|key)(?![\p{L}\d])/iu).replace(/\s+/g, '');
  if (!ssid) return null;
  return { ssid, password, security: password ? 'WPA' : 'nopass', hidden: false };
}
