// Outils de dates. Toutes les dates sont des chaînes ISO "AAAA-MM-JJ",
// comparées en UTC pour éviter les décalages de fuseau horaire.

export const DAY_MS = 86400000;

export function parseISODate(iso) {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [y, m, d] = iso.split('-').map(Number);
  const t = Date.UTC(y, m - 1, d);
  const check = new Date(t);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
  return t;
}

export function todayUTC(now = new Date()) {
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
}

export function todayISO(now = new Date()) {
  return new Date(todayUTC(now)).toISOString().slice(0, 10);
}

export function daysUntil(iso, now = new Date()) {
  const t = parseISODate(iso);
  if (t === null) return null;
  return Math.round((t - todayUTC(now)) / DAY_MS);
}

// level : 'none' (pas de date), 'expired', 'soon' (dans le délai d'alerte), 'ok'
export function expiryStatus(iso, warnDays = 90, now = new Date()) {
  const days = daysUntil(iso, now);
  if (days === null) return { level: 'none', days: null };
  if (days < 0) return { level: 'expired', days };
  if (days <= warnDays) return { level: 'soon', days };
  return { level: 'ok', days };
}

function plural(n, word) {
  return `${n} ${word}${n > 1 ? 's' : ''}`;
}

export function describeExpiry(status) {
  switch (status.level) {
    case 'expired':
      return `Expiré depuis ${plural(-status.days, 'jour')}`;
    case 'soon':
      if (status.days === 0) return "Expire aujourd'hui";
      return `Expire dans ${plural(status.days, 'jour')}`;
    case 'ok':
      return 'Valide';
    default:
      return 'Sans date d’expiration';
  }
}

export function formatDateFR(iso) {
  const t = parseISODate(iso);
  if (t === null) return '';
  return new Date(t).toLocaleDateString('fr-FR', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}
