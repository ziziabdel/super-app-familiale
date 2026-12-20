import * as C from './crypto.js';
import * as S from './store.js';
import { MODULES, ID_TYPES, HEALTH_TYPES, HOME_TYPES, HOME_SECTIONS, CODE_KINDS, ENERGIES, homeTypeOf, VEHICLE_TYPES, VEHICLE_SECTIONS, VEHICLE_KEY_PAPERS, vehicleTypeOf, ROLES, RELATIONS, BUILTIN_GROUPS, typeLabel, roleLabel, relationLabel, moduleOfType, SPECIALTIES, specialtyLabel } from './modules.js';
import { parseWifi, parseWifiLabel, wifiString, qrSvg, decodeQrFromImage, SECURITY_LABELS } from './home.js';
import { plateKey, plateText, cleanVin, FUELS, CATEGORIES, vehicleDefaultName, formatAmount, formatKm, parseAmount } from './vehicles.js';
import { expiryStatus, describeExpiry, formatDateFR, todayISO } from './dates.js';
import { openScanner } from './scanner.js';
import { analyzeTexts, vehicleFromText } from './recognize.js';
import { readImages, ocrSupported } from './ocr.js';
import { sha256, textSignature, findDuplicate } from './dupes.js';
import { readPdf, renderPdfPages } from './pdfread.js';

const app = document.getElementById('app');
const MAX_FILE_BYTES = 25 * 1024 * 1024;
// Photos, PDF et documents bureautiques courants.
const FILE_ACCEPT = 'image/*,application/pdf,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.ods,.txt,.rtf,.csv,.heic,.heif';
const isTouch = () => matchMedia('(pointer: coarse)').matches;
const canShareFiles = (files) => {
  try {
    return isTouch() && !!navigator.canShare && navigator.canShare({ files });
  } catch {
    return false;
  }
};
const GROUP_IDS = { self: 'g-self', parents: 'g-parents', all: 'g-all' };

const state = {
  header: undefined, // undefined = pas encore lu ; null = aucun coffre
  dek: null,
  settings: null,
  members: new Map(),
  groups: new Map(),
  docs: new Map(),
  homes: new Map(), // logements (espace Maison)
  homeId: '', // logement affiché dans l'espace Maison
  vehicles: new Map(), // véhicules (espace Véhicules)
  vehicleId: '', // véhicule affiché dans l'espace Véhicules
  viewAs: '',
  lastActivity: Date.now(),
  urls: [],
};

// ---------- Outils ----------

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const uid = () => globalThis.crypto.randomUUID();

const norm = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

function go(hash) {
  if (location.hash === hash) render();
  else location.hash = hash;
}

function toast(message, kind = 'info') {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.className = `toast show ${kind}`;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (el.className = 'toast'), 3500);
}

function download(filename, data, mime) {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function revokeUrls() {
  for (const u of state.urls) URL.revokeObjectURL(u);
  state.urls = [];
  state.fileObjs = new Map();
  document.querySelector('.viewer')?.remove();
}

// Feuille de partage du téléphone : « Enregistrer l'image » (Photos), « Enregistrer dans Fichiers », e-mail, WhatsApp…
async function shareFiles(files) {
  try {
    await navigator.share({ files });
  } catch (err) {
    if (err?.name !== 'AbortError') toast('Le partage a échoué sur ce téléphone.', 'error');
  }
}

async function encryptAndStore(prepared) {
  const fileId = uid();
  const { iv, ct } = await C.encryptBytes(state.dek, prepared.bytes);
  await S.putBlob({ id: fileId, iv, ct });
  // Empreinte du fichier d'origine : sert à repérer un doublon lors d'un import ultérieur.
  return { id: fileId, name: prepared.name, mime: prepared.mime, size: prepared.bytes.length, ...(prepared.sha && { sha256: prepared.sha }) };
}

function setBusy(button, busy, label) {
  if (!button) return;
  if (busy) {
    button.dataset.label = button.textContent;
    button.textContent = label;
    button.disabled = true;
  } else {
    button.textContent = button.dataset.label || button.textContent;
    button.disabled = false;
  }
}

const svg = (paths) =>
  `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

const ICON = {
  home: svg('<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>'),
  id: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="12" r="2.5"/><path d="M14 10h4M14 14h4"/>'),
  users: svg('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a5.5 5.5 0 0 1 3.5 6"/>'),
  settings: svg('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>'),
  lock: svg('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
  health: svg('<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/><path d="M8.5 12h2l1-2 1.5 4 1-2h1.5"/>'),
  trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
  eye: svg('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  eyeOff: svg('<path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6A17 17 0 0 0 2 12s3.6 7 10 7a9.6 9.6 0 0 0 4.4-1.1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  back: svg('<path d="M15 5l-7 7 7 7"/>'),
  folder: svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
  file: svg('<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>'),
  alert: svg('<path d="M12 3 22 21H2z"/><path d="M12 10v4M12 17.5v.5"/>'),
  camera: svg('<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>'),
  shield: svg('<path d="M12 2.8 4.5 5.7v5.6c0 4.6 3.1 8.4 7.5 9.7 4.4-1.3 7.5-5.1 7.5-9.7V5.7z"/><g fill="currentColor" stroke="none"><circle cx="9.5" cy="8.9" r="1.45"/><circle cx="14.5" cy="8.9" r="1.45"/><path d="M7.3 14.4c0-2.3 1-3.9 2.2-3.9s2.2 1.6 2.2 3.9zM12.3 14.4c0-2.3 1-3.9 2.2-3.9s2.2 1.6 2.2 3.9z"/><circle cx="12" cy="12.4" r="1.05"/><path d="M10.5 16.6c0-1.7.7-2.8 1.5-2.8s1.5 1.1 1.5 2.8z"/></g>'),
  upload: svg('<path d="M12 16V4M7 8.5l5-5 5 5M5 20h14"/>'),
  search: svg('<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>'),
  check: svg('<path d="M5 12.5 10 17l9-10"/>'),
  sparkle: svg('<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>'),
  chev: svg('<path d="m9 5 7 7-7 7"/>'),
  download: svg('<path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/>'),
  wifi: svg('<path d="M2.5 9a14 14 0 0 1 19 0M5.5 12.3a9.5 9.5 0 0 1 13 0M8.6 15.5a5 5 0 0 1 6.8 0"/><circle cx="12" cy="19" r="1.2" fill="currentColor"/>'),
  key: svg('<circle cx="8" cy="14" r="4"/><path d="M11 11l9-9M16.5 5.5l2.5 2.5M14 8l2 2"/>'),
  bolt: svg('<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>'),
  plug: svg('<rect x="4" y="3" width="16" height="12" rx="2"/><path d="M8 19h8M12 15v4M8 9h.01M12 9h4"/>'),
  phone: svg('<path d="M5 3h4l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2z"/>'),
  qr: svg('<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h4v-3"/>'),
  copy: svg('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>'),
  mail: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>'),
  car: svg('<path d="M5 17h14M3 13l2-5a2 2 0 0 1 2-1.4h10A2 2 0 0 1 19 8l2 5v4a1 1 0 0 1-1 1h-1.5M3 13v4a1 1 0 0 0 1 1h1.5M3 13h18"/><circle cx="7.5" cy="17" r="1.8"/><circle cx="16.5" cy="17" r="1.8"/>'),
  wrench: svg('<path d="M14.5 6.5a4 4 0 0 0 5 5L21 13l-8 8-3-3 8-8M14.5 6.5 13 5a4 4 0 0 0-5 5L3 15l3 3 5-5"/>'),
  gauge: svg('<path d="M4 18a9 9 0 1 1 16 0"/><path d="m12 14 4-5"/><circle cx="12" cy="14" r="1.3" fill="currentColor"/>'),
};

// ---------- Données ----------

function collection(kind) {
  return { member: state.members, group: state.groups, doc: state.docs, home: state.homes, vehicle: state.vehicles }[kind] ?? null;
}

async function save(obj) {
  obj.updatedAt = new Date().toISOString();
  const { iv, ct } = await C.encryptJSON(state.dek, obj);
  await S.putRecord({ id: obj.id, iv, ct });
  if (obj.kind === 'settings') state.settings = obj;
  else collection(obj.kind).set(obj.id, obj);
}

async function remove(obj) {
  await S.deleteRecord(obj.id);
  collection(obj.kind)?.delete(obj.id);
}

async function loadAll() {
  state.members.clear();
  state.groups.clear();
  state.docs.clear();
  state.homes.clear();
  state.vehicles.clear();
  state.settings = null;
  for (const rec of await S.allRecords()) {
    const obj = await C.decryptJSON(state.dek, rec.iv, rec.ct);
    if (obj.kind === 'settings') state.settings = obj;
    else collection(obj.kind)?.set(obj.id, obj);
  }
}

function lock(message) {
  state.dek = null;
  state.settings = null;
  state.members.clear();
  state.groups.clear();
  state.docs.clear();
  state.homes.clear();
  state.homeId = '';
  state.vehicles.clear();
  state.vehicleId = '';
  state.viewAs = '';
  revokeUrls();
  // replaceState ne déclenche pas « hashchange » : un seul affichage, rien n'est effacé.
  history.replaceState(null, '', '#/');
  render();
  if (message) toast(message);
}

const members = () => [...state.members.values()].sort((a, b) => (a.role === 'admin' ? -1 : b.role === 'admin' ? 1 : a.name.localeCompare(b.name, 'fr')));
const groups = () => {
  const order = [GROUP_IDS.self, GROUP_IDS.parents, GROUP_IDS.all];
  return [...state.groups.values()].sort((a, b) => {
    const ia = order.indexOf(a.id);
    const ib = order.indexOf(b.id);
    if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    return a.name.localeCompare(b.name, 'fr');
  });
};
const memberName = (id) => state.members.get(id)?.name ?? 'Inconnu';
const groupName = (id) => state.groups.get(id)?.name ?? 'Moi seul';
const moduleIcon = (id) => (id === 'sante' ? ICON.health : id === 'maison' ? ICON.home : id === 'vehicules' ? ICON.car : ICON.id);
const isHealth = (type) => moduleOfType(type) === 'sante';
const isHome = (type) => moduleOfType(type) === 'maison';
const isVehicle = (type) => moduleOfType(type) === 'vehicules';
const adminId = () => members().find((m) => m.role === 'admin')?.id ?? members()[0]?.id;
const homes = () => [...state.homes.values()].sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || a.name.localeCompare(b.name, 'fr'));
const homeName = (id) => state.homes.get(id)?.name ?? homes()[0]?.name ?? 'Logement';
// Logement d'un élément : celui choisi, ou le premier si le sien a été supprimé.
const homeOf = (doc) => (state.homes.has(doc.homeId) ? doc.homeId : homes()[0]?.id);

// Premier passage dans l'espace Maison : un logement « Résidence principale » est créé.
async function ensureHome() {
  if (state.homes.size) return homes()[0].id;
  const h = { id: uid(), kind: 'home', name: 'Résidence principale', address: '', createdAt: new Date().toISOString() };
  await save(h);
  return h.id;
}
const NEW_PERSON = '__new';

const vehicles = () => [...state.vehicles.values()].sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || a.name.localeCompare(b.name, 'fr'));
const vehicleName = (id) => state.vehicles.get(id)?.name ?? vehicles()[0]?.name ?? 'Véhicule';
// Véhicule d'un document : celui choisi, ou le premier si le sien a été supprimé.
const vehicleOf = (doc) => (state.vehicles.has(doc.vehicleId) ? doc.vehicleId : vehicles()[0]?.id);
const NEW_VEHICLE = '__newveh';

// Véhicule correspondant aux données lues (même immatriculation ou même n° de châssis).
function findVehicle(info = {}) {
  const key = plateKey(info.plate);
  const vin = cleanVin(info.vin ?? '');
  return vehicles().find((v) => (key && plateKey(v.plate) === key) || (vin && cleanVin(v.vin ?? '') === vin))?.id ?? null;
}

// Crée un véhicule à partir des données lues (ou « Ma voiture » s'il n'y en a aucune).
async function createVehicle(info = {}, name = '') {
  const v = { id: uid(), kind: 'vehicle', createdAt: new Date().toISOString(), category: 'voiture', driverId: '', ...vehicleData(info) };
  v.name = name.trim() || vehicleDefaultName(v);
  await save(v);
  return v.id;
}
async function ensureVehicle() {
  return vehicles()[0]?.id ?? createVehicle();
}

const VEHICLE_FIELDS = ['brand', 'model', 'plate', 'vin', 'fuel', 'fiscalPower', 'seats', 'category', 'firstReg', 'color', 'tyres', 'mileage', 'mileageDate'];
const vehicleData = (info) => Object.fromEntries(VEHICLE_FIELDS.filter((k) => info[k] !== undefined && info[k] !== '' && info[k] !== null).map((k) => [k, info[k]]));

// Complète la fiche avec ce qui manque (jamais d'écrasement de ce que l'utilisateur a saisi) ;
// le kilométrage n'avance que s'il est plus grand.
async function enrichVehicle(id, info = {}, km = null, kmDate = '') {
  const v = state.vehicles.get(id);
  if (!v) return;
  const next = { ...v };
  for (const [k, val] of Object.entries(vehicleData(info))) if (!next[k] || (k === 'plate' && /\?/.test(next[k]))) next[k] = val;
  if (km && km > Number(next.mileage || 0)) Object.assign(next, { mileage: km, mileageDate: kmDate || todayISO() });
  if (JSON.stringify(next) !== JSON.stringify(v)) await save(next);
}

// Liste des types, rangés par espace : le type choisi décide de l'espace du document.
function typeOptions(selected) {
  const opts = (list) => list.map((t) => `<option value="${esc(t.id)}" ${t.id === selected ? 'selected' : ''}>${esc(t.label)}</option>`).join('');
  return `<optgroup label="Identité et papiers">${opts(ID_TYPES)}</optgroup><optgroup label="Santé">${opts(HEALTH_TYPES)}</optgroup><optgroup label="Maison">${opts(HOME_TYPES.filter((t) => t.doc))}</optgroup><optgroup label="Véhicules">${opts(VEHICLE_TYPES)}</optgroup>`;
}

// Choix de la personne concernée, avec la possibilité d'en ajouter une nouvelle au foyer.
// attr : 'name' (formulaire) ou 'data-f' (carte d'import).
function personField(attr, { ownerId, newName = '', newRelation = '' }) {
  const hasAdmin = members().some((m) => m.role === 'admin');
  const isNew = ownerId === NEW_PERSON;
  const memberOpts = members()
    .map((m) => `<option value="${esc(m.id)}" ${m.id === ownerId ? 'selected' : ''}>${esc(m.name)}${m.relation && m.relation !== 'moi' ? ` (${esc(relationLabel(m.relation))})` : ''}</option>`)
    .join('');
  const relOpts = RELATIONS.filter((r) => !(r.id === 'moi' && hasAdmin))
    .map((r) => `<option value="${r.id}" ${r.id === newRelation ? 'selected' : ''}>${esc(r.label)}</option>`)
    .join('');
  return `<label>Personne concernée<select ${attr}="ownerId">${memberOpts}<option value="${NEW_PERSON}" ${isNew ? 'selected' : ''}>+ Nouvelle personne…</option></select></label>
    <div class="new-person" ${isNew ? '' : 'hidden'}>
      <label>Prénom et nom<input ${attr}="newName" value="${esc(newName)}" maxlength="60" autocomplete="off" placeholder="Ex. : Mohamed Zizi"></label>
      <label>Lien de parenté<select ${attr}="newRelation"><option value="">Choisir…</option>${relOpts}</select></label>
      <p class="hint">Cette personne sera ajoutée à votre foyer.</p>
    </div>`;
}

// Nom lu sur le document mais absent du foyer : on propose de l'ajouter, ou de l'ignorer.
function personProposal(name, attr) {
  return `<div class="person-suggest" role="group" aria-label="Personne absente du foyer">
    <p>${ICON.users}<span><strong>${esc(name)}</strong>, lu sur le document, n’est pas dans votre foyer.</span></p>
    <div class="person-suggest-actions"><button type="button" class="btn small primary" ${attr}="add">${ICON.plus}<span>Ajouter au foyer</span></button><button type="button" class="btn small" ${attr}="ignore">Ne pas en tenir compte</button></div>
  </div>`;
}

// Retrouve un membre portant ce nom, ou le crée (rôle et groupe déduits du lien de parenté).
async function ensureMember(name, relationId) {
  const wanted = norm(name).trim();
  const found = members().find((m) => norm(m.name).trim() === wanted);
  if (found) return found.id;
  const rel = RELATIONS.find((r) => r.id === relationId) ?? RELATIONS.find((r) => r.id === 'autre');
  const obj = { id: uid(), kind: 'member', name: name.trim(), role: rel.role === 'admin' ? 'adulte' : rel.role, relation: rel.id, color: state.members.size % 8 };
  await save(obj);
  if (rel.parents) {
    const parents = state.groups.get(GROUP_IDS.parents);
    if (parents) await save({ ...parents, memberIds: [...new Set([...(parents.memberIds ?? []), obj.id])] });
  }
  return obj.id;
}

function groupMemberIds(group) {
  if (!group) return [];
  if (group.builtin === 'all') return [...state.members.keys()];
  return group.memberIds ?? [];
}

// Un membre voit un document s'il en est le titulaire ou s'il fait partie du groupe choisi.
function canSee(doc, memberId) {
  if (!memberId) return true;
  if (doc.ownerId === memberId) return true;
  return groupMemberIds(state.groups.get(doc.visibility)).includes(memberId);
}

function docTitle(doc) {
  // Véhicules : intitulé court (« Assurance auto » plutôt que « Assurance auto (attestation, carte verte) »).
  return doc.title?.trim() || (doc.module === 'vehicules' ? typeLabel(doc.type).replace(/ \(.*\)$/, '') : typeLabel(doc.type));
}

function docStatus(doc) {
  if (isReplaced(doc)) return { level: 'replaced', days: null };
  return expiryStatus(doc.expiryDate, state.settings?.warnDays ?? 90);
}

// Papier de véhicule renouvelé (assurance, vignette, visite…) : l'ancien ne déclenche plus d'alerte.
function isReplaced(doc) {
  if (doc.module !== 'vehicules' || !doc.expiryDate || !['assurance_auto', 'vignette', 'visite_technique', 'carte_grise', 'procuration', 'assistance'].includes(doc.type)) return false;
  const v = vehicleOf(doc);
  return [...state.docs.values()].some((d) => d !== doc && d.module === 'vehicules' && d.type === doc.type && vehicleOf(d) === v && d.expiryDate > doc.expiryDate);
}

function alerts() {
  return [...state.docs.values()]
    .map((doc) => ({ doc, st: docStatus(doc) }))
    .filter(({ st }) => st.level === 'expired' || st.level === 'soon')
    .sort((a, b) => a.st.days - b.st.days);
}

function badge(st) {
  const cls = { expired: 'bad', soon: 'warn', ok: 'good', none: 'muted', replaced: 'muted' }[st.level];
  return `<span class="badge ${cls}">${esc(st.level === 'replaced' ? 'Renouvelé' : describeExpiry(st))}</span>`;
}

function avatar(member) {
  const initials = (member?.name ?? '?')
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
  return `<span class="avatar c${(member?.color ?? 0) % 8}" aria-hidden="true">${esc(initials)}</span>`;
}

function docCard(doc) {
  if (doc.module === 'maison') return homeCard(doc, { withHome: state.homes.size > 1 });
  if (doc.module === 'vehicules') return vehicleCard(doc, { withVehicle: true });
  return `<a class="card doc-card" href="#/doc/${esc(doc.id)}">
    <span class="doc-icon">${doc.module === 'sante' ? ICON.health : ICON.file}</span>
    <span class="doc-main"><strong>${esc(docTitle(doc))}</strong><small>${[memberName(doc.ownerId), doc.module === 'sante' ? specialtyLabel(doc.specialty) || formatDateFR(doc.issueDate) : groupName(doc.visibility)].filter(Boolean).map(esc).join(' · ')}</small></span>
    ${doc.module === 'sante' && !doc.expiryDate ? '' : badge(docStatus(doc))}
  </a>`;
}

function searchDocs(query) {
  const q = norm(query).trim();
  if (!q) return [];
  return [...state.docs.values()].filter((doc) =>
    norm([docTitle(doc), typeLabel(doc.type), specialtyLabel(doc.specialty), doc.number, doc.issuer, doc.notes, memberName(doc.ownerId), ...homeSearchText(doc), ...vehicleSearchText(doc)].join(' ')).includes(q),
  );
}

// ---------- Mise en page ----------

// Écran de l'espace Maison (pour ne pas allumer « Papiers » dans la barre du bas).
// (idem pour l'espace Véhicules).
const inMaison = (route) =>
  /^#\/(?:module\/maison|maison|module\/vehicules|vehicules)/.test(route) || ['maison', 'vehicules'].includes(state.docs.get(route.split('/')[2]?.split('?')[0])?.module);

function shell(title, content, { back } = {}) {
  const route = location.hash || '#/';
  const nav = [
    { href: '#/', label: 'Accueil', icon: ICON.home, active: route === '#/' || route === '#' },
    { href: '#/module/identite', label: 'Papiers', icon: ICON.id, active: (route.startsWith('#/module') || route.startsWith('#/doc')) && !inMaison(route) },
    { href: '#/foyer', label: 'Foyer', icon: ICON.users, active: route.startsWith('#/foyer') },
    { href: '#/reglages', label: 'Réglages', icon: ICON.settings, active: route.startsWith('#/reglages') },
  ];
  const links = nav
    .map((n) => `<a href="${n.href}" class="${n.active ? 'active' : ''}" ${n.active ? 'aria-current="page"' : ''}>${n.icon}<span>${n.label}</span></a>`)
    .join('');
  app.innerHTML = `
  <div class="layout">
    <nav class="sidenav" aria-label="Navigation principale">
      <div class="brand"><span class="brand-mark">${ICON.shield}</span><span class="brand-text"><strong>Coffre familial</strong><small>${esc(state.settings?.householdName || 'Mon foyer')}</small></span></div>
      ${links}
    </nav>
    <div class="main">
      <header class="topbar">
        ${back ? `<a class="icon-btn" href="${back}" aria-label="Retour">${ICON.back}</a>` : ''}
        <h1>${esc(title)}</h1>
        <button class="icon-btn" data-action="lock" aria-label="Verrouiller le coffre" title="Verrouiller">${ICON.lock}</button>
      </header>
      <div class="content">${content}</div>
    </div>
    <nav class="bottomnav" aria-label="Navigation">${links}</nav>
  </div>`;
  addPasswordToggles(app);
}

function bare(content) {
  app.innerHTML = `<div class="bare"><div class="bare-card">${content}</div></div>`;
  addPasswordToggles(app);
}

// Bouton « œil » dans chaque champ mot de passe, pour voir ce qu'on a tapé.
function addPasswordToggles(root) {
  for (const input of root.querySelectorAll('input[type="password"]')) {
    if (input.parentElement.classList.contains('pw-wrap')) continue;
    input.setAttribute('autocapitalize', 'off');
    input.setAttribute('autocorrect', 'off');
    input.setAttribute('spellcheck', 'false');
    const wrap = document.createElement('span');
    wrap.className = 'pw-wrap';
    input.replaceWith(wrap);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pw-toggle';
    const sync = () => {
      const shown = input.type === 'text';
      btn.innerHTML = shown ? ICON.eyeOff : ICON.eye;
      btn.setAttribute('aria-label', shown ? 'Masquer le mot de passe' : 'Afficher le mot de passe');
      btn.setAttribute('aria-pressed', String(shown));
    };
    btn.addEventListener('click', () => {
      input.type = input.type === 'password' ? 'text' : 'password';
      sync();
      input.focus();
    });
    sync();
    wrap.append(input, btn);
  }
}

// ---------- Écrans verrouillés ----------

function viewWelcome() {
  bare(`
    <div class="logo">${ICON.shield}</div>
    <h1>Bienvenue dans votre coffre familial</h1>
    <p class="muted">Papiers, échéances et documents de toute la famille, chiffrés et protégés.</p>
    <div class="welcome-choices">
      <a class="btn primary big" href="#/creer">Créer un nouveau coffre</a>
      <a class="btn big" href="#/existant">J'ai déjà un coffre</a>
    </div>
  `);
}

function viewExisting() {
  bare(`
    <a class="back-link" href="#/">${ICON.back}<span>Retour</span></a>
    <h1>Retrouver mon coffre</h1>
    <p class="muted">Pour l'instant, votre coffre est enregistré uniquement là où vous l'avez créé. Sur iPhone, <strong>Safari, Chrome et l'app installée sur l'écran d'accueil ne partagent pas leurs données</strong> : c'est pour cela que votre coffre n'apparaît pas ici.</p>
    <ol class="steps">
      <li>Ouvrez le coffre là où vous l'avez créé (par exemple dans Chrome) et déverrouillez-le.</li>
      <li>Allez dans <strong>Réglages</strong>, puis <strong>Télécharger une sauvegarde</strong>. Le fichier est enregistré dans l'app Fichiers.</li>
      <li>Revenez ici et importez ce fichier. Il vous faudra ensuite le mot de passe du coffre.</li>
    </ol>
    <label class="btn primary big file-btn">${ICON.plus}<span>Importer ma sauvegarde</span>
      <input type="file" id="restore-file" accept="application/json,.json"></label>
    <p class="soon-note">${ICON.sparkle}<span>Bientôt : un compte avec votre numéro de téléphone, pour retrouver vos documents sur tous vos appareils sans manipulation.</span></p>
  `);
  document.getElementById('restore-file').addEventListener('change', (e) => importBackup(e.target.files[0]));
}

function viewSetup() {
  bare(`
    <a class="back-link" href="#/">${ICON.back}<span>Retour</span></a>
    <div class="logo">${ICON.shield}</div>
    <h1>Créer le coffre de votre foyer</h1>
    <p class="muted">Vos documents sont chiffrés sur cet appareil : sans votre mot de passe, personne ne peut les lire.</p>
    <form id="setup-form" class="form">
      <label>Nom du foyer<input name="household" required maxlength="60" placeholder="Famille Martin" autocomplete="off"></label>
      <label>Votre prénom<input name="name" required maxlength="40" autocomplete="given-name"></label>
      <label>Mot de passe<input name="pw" type="password" required minlength="${C.MIN_PASSWORD_LENGTH}" autocomplete="new-password"></label>
      <label>Confirmez le mot de passe<input name="pw2" type="password" required autocomplete="new-password"></label>
      <p class="hint">Au moins ${C.MIN_PASSWORD_LENGTH} caractères. Une phrase facile à retenir est idéale : « Ma-fille-adore-les-crêpes-2026 ».</p>
      <p class="hint warn-hint">Retenez-le bien : pour l'instant, un mot de passe oublié oblige à effacer le coffre et à recommencer. La récupération par e-mail arrive avec les comptes en ligne.</p>
      <button class="btn primary" type="submit">Créer le coffre</button>
    </form>
  `);
  const form = document.getElementById('setup-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const pw = f.get('pw');
    if (pw !== f.get('pw2')) return toast('Les deux mots de passe sont différents.', 'error');
    const rule = C.checkPasswordRules(pw);
    if (rule) return toast(rule, 'error');
    const btn = form.querySelector('button[type=submit]');
    setBusy(btn, true, 'Création du coffre…');
    try {
      const { header, dek } = await C.createVault(pw);
      await S.setHeader(header);
      state.header = header;
      state.dek = dek;
      const adminId = uid();
      await save({ id: 'settings', kind: 'settings', householdName: f.get('household').trim(), autoLockMinutes: 5, warnDays: 90, lastBackupAt: null, lastNotifiedDay: null });
      await save({ id: adminId, kind: 'member', name: f.get('name').trim(), role: 'admin', relation: 'moi', color: 0 });
      await save({ id: GROUP_IDS.self, kind: 'group', builtin: 'self', name: BUILTIN_GROUPS.self, memberIds: [adminId] });
      await save({ id: GROUP_IDS.parents, kind: 'group', builtin: 'parents', name: BUILTIN_GROUPS.parents, memberIds: [adminId] });
      await save({ id: GROUP_IDS.all, kind: 'group', builtin: 'all', name: BUILTIN_GROUPS.all, memberIds: [] });
      if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
      go('#/');
    } catch (err) {
      setBusy(btn, false);
      toast(err.message || 'Impossible de créer le coffre.', 'error');
    }
  });
}

function viewUnlock() {
  bare(`
    <div class="logo">${ICON.lock}</div>
    <h1>Coffre verrouillé</h1>
    <form id="unlock-form" class="form">
      <label>Mot de passe<input name="pw" type="password" required autocomplete="current-password" autofocus></label>
      <button class="btn primary" type="submit">Déverrouiller</button>
    </form>
    <p class="reset-link"><a href="#/effacer">Mot de passe oublié ? Effacer ce coffre et recommencer</a></p>
  `);
  const form = document.getElementById('unlock-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button');
    setBusy(btn, true, 'Déverrouillage…');
    try {
      state.dek = await C.unlockWithPassword(state.header, new FormData(form).get('pw'));
      await afterUnlock();
    } catch {
      state.dek = null;
      setBusy(btn, false);
      toast('Mot de passe incorrect.', 'error');
    }
  });
}

// Effacer le coffre de cet appareil pour repartir de zéro (mot de passe perdu, essai…).
function viewWipe() {
  bare(`
    <a class="back-link" href="#/">${ICON.back}<span>Retour</span></a>
    <div class="logo danger-logo">${ICON.trash}</div>
    <h1>Effacer ce coffre ?</h1>
    <p>Tous les documents, photos et membres enregistrés dans ce coffre, sur cet appareil, seront <strong>supprimés définitivement</strong>. Personne ne pourra les récupérer.</p>
    <p class="muted">Une sauvegarde téléchargée auparavant reste utilisable, avec le mot de passe de l'époque.</p>
    <form id="wipe-form" class="form">
      <label class="check"><input type="checkbox" name="ok" required><span>J'ai compris : tout le contenu de ce coffre sera perdu.</span></label>
      <button class="btn danger" type="submit">Effacer définitivement</button>
    </form>
  `);
  const form = document.getElementById('wipe-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button');
    setBusy(btn, true, 'Effacement…');
    try {
      await S.clearAll();
      state.header = null;
      state.dek = null;
      toast('Coffre effacé. Vous pouvez en créer un nouveau.');
      go('#/');
    } catch (err) {
      setBusy(btn, false);
      toast(`Effacement impossible : ${err.message}`, 'error');
    }
  });
}

async function afterUnlock() {
  await loadAll();
  state.lastActivity = Date.now();
  render();
  maybeNotify();
}

// ---------- Écrans du coffre ----------

function viewHome() {
  const list = alerts();
  const s = state.settings;
  const backupDays = s.lastBackupAt ? Math.floor((Date.now() - Date.parse(s.lastBackupAt)) / 86400000) : null;
  const needBackup = state.docs.size > 0 && (backupDays === null || backupDays > 30);
  const admin = members().find((m) => m.role === 'admin');
  const firstName = (admin?.name || '').split(/\s+/)[0];
  const hour = new Date().getHours();
  const hello = hour >= 18 || hour < 5 ? 'Bonsoir' : 'Bonjour';
  const plural = (n, word) => `${word}${n > 1 ? 's' : ''}`;
  const active = MODULES.filter((m) => m.enabled);
  const upcoming = MODULES.filter((m) => !m.enabled);
  const moduleTiles = active
    .map((m) => {
      const count = [...state.docs.values()].filter((d) => d.module === m.id).length;
      return `<a class="tile" href="#/module/${m.id}"><span class="tile-icon">${moduleIcon(m.id)}</span><span class="tile-arrow">${ICON.chev}</span><strong>${esc(m.name)}</strong><small>${count} ${plural(count, 'document')}</small></a>`;
    })
    .join('');
  shell(
    'Accueil',
    `
    <section class="hero" aria-label="Résumé du coffre">
      <p class="hero-kicker">${ICON.shield}<span>${esc(s.householdName || 'Coffre familial')}</span></p>
      <h2 class="hero-title">${hello}${firstName ? `, ${esc(firstName)}` : ''}</h2>
      <p class="hero-sub">Vos papiers sont chiffrés et protégés sur cet appareil.</p>
      <div class="hero-stats">
        <div><strong>${state.docs.size}</strong><span>${plural(state.docs.size, 'document')}</span></div>
        <div class="${list.length ? 'alert' : ''}"><strong>${list.length}</strong><span>à surveiller</span></div>
        <div><strong>${state.members.size}</strong><span>${plural(state.members.size, 'membre')}</span></div>
      </div>
      <div class="hero-actions">
        <a class="btn gold" href="#/import?scan=1">${ICON.camera}<span>Scanner</span></a>
        <a class="btn glass" href="#/import">${ICON.upload}<span>Importer</span></a>
      </div>
    </section>
    <form class="search" role="search" id="search-form">
      <label class="sr-only" for="search">Rechercher un document</label>
      ${ICON.search}
      <input id="search" type="search" placeholder="Passeport, permis, un prénom…" autocomplete="off">
    </form>
    <div id="search-results"></div>
    ${needBackup ? `<div class="banner warn">${ICON.alert}<span>${backupDays === null ? 'Vous n’avez encore jamais sauvegardé votre coffre.' : `Dernière sauvegarde il y a ${backupDays} jours.`} Vos données ne sont que sur cet appareil.</span><a class="btn small" href="#/reglages">Sauvegarder</a></div>` : ''}
    <section>
      <h2>À surveiller</h2>
      ${list.length ? `<div class="list">${list.map(({ doc }) => docCard(doc)).join('')}</div>` : `<div class="all-good"><span class="ok-dot">${ICON.check}</span><span>Tout est à jour : aucune échéance dans les ${s.warnDays} prochains jours.</span></div>`}
    </section>
    <section>
      <h2>Mes espaces</h2>
      <div class="tiles">${moduleTiles}</div>
    </section>
    <section>
      <details class="upcoming">
        <summary><span class="sparkle">${ICON.sparkle}</span><span>Bientôt disponibles</span><span class="count">${upcoming.length}</span><span class="chev">${ICON.chev}</span></summary>
        <ul class="upcoming-list">${upcoming.map((m) => `<li>${esc(m.name)}</li>`).join('')}</ul>
        <p class="upcoming-note">Ces espaces arriveront au fil des prochaines versions.</p>
      </details>
    </section>
  `,
  );
  const input = document.getElementById('search');
  const out = document.getElementById('search-results');
  document.getElementById('search-form').addEventListener('submit', (e) => e.preventDefault());
  input.addEventListener('input', () => {
    const q = input.value;
    if (!q.trim()) return (out.innerHTML = '');
    const found = searchDocs(q);
    out.innerHTML = `<section><h2>Résultats</h2>${found.length ? `<div class="list">${found.map(docCard).join('')}</div>` : '<p class="empty">Aucun document trouvé.</p>'}</section>`;
  });
}

function viewModule(moduleId) {
  const mod = MODULES.find((m) => m.id === moduleId && m.enabled);
  if (!mod) return go('#/');
  const all = [...state.docs.values()].filter((d) => d.module === moduleId);
  // Santé : filtre par spécialité (cardiologie, orthopédie…).
  const specs = moduleId === 'sante' ? [...new Set(all.map((d) => d.specialty || ''))] : [];
  const filter = moduleId === 'sante' && specs.includes(state.healthFilter) ? state.healthFilter : null;
  const docs = filter === null ? all : all.filter((d) => (d.specialty || '') === filter);
  const chip = (value, label, n) => `<button type="button" class="chip ${value === filter ? 'on' : ''}" data-spec="${esc(value ?? '*')}" aria-pressed="${value === filter}">${esc(label)} <span>${n}</span></button>`;
  const chips =
    specs.length > 1 || (specs.length === 1 && specs[0])
      ? `<div class="chips" role="group" aria-label="Filtrer par spécialité">${chip(null, 'Toutes', all.length)}${specs
          .sort((a, b) => (specialtyLabel(a) || 'zz').localeCompare(specialtyLabel(b) || 'zz', 'fr'))
          .map((x) => chip(x, specialtyLabel(x) || 'Non précisée', all.filter((d) => (d.specialty || '') === x).length))
          .join('')}</div>`
      : '';
  const byOwner = members()
    .map((m) => ({ m, docs: docs.filter((d) => d.ownerId === m.id).sort((a, b) => docTitle(a).localeCompare(docTitle(b), 'fr')) }))
    .filter((g) => g.docs.length);
  shell(
    mod.name,
    `
    <div class="actions"><a class="btn primary" href="#/import">${ICON.upload}<span>Importer des documents</span></a><a class="btn" href="#/import?scan=1">${ICON.camera}<span>Scanner</span></a></div>
    <p class="manual-link left"><a href="#/doc/new?module=${mod.id}">Ou saisir un document à la main</a></p>
    ${chips}
    ${
      byOwner.length
        ? byOwner
            .map(
              ({ m, docs }) => `<section><h2 class="with-avatar">${avatar(m)}${esc(m.name)}</h2><div class="list">${docs.map(docCard).join('')}</div></section>`,
            )
            .join('')
        : mod.id === 'sante'
          ? `<div class="empty-state"><p>Aucun document de santé pour l'instant.</p><p class="muted">Importez ordonnances, résultats d’analyses, comptes rendus ou radios en photo ou en PDF : l’app reconnaît le type de document, le patient, le médecin et la date.</p></div>`
          : `<div class="empty-state"><p>Aucun document pour l'instant.</p><p class="muted">Importez vos cartes d’identité, passeports ou permis en photo ou en PDF : l’app les reconnaît, remplit les dates, et vous prévient avant leur expiration.</p></div>`
    }
    <a class="fab" href="#/import" aria-label="Importer des documents">${ICON.upload}</a>
  `,
    { back: '#/' },
  );
  document.querySelector('.chips')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-spec]');
    if (!b) return;
    state.healthFilter = b.dataset.spec === '*' ? null : b.dataset.spec;
    render();
  });
}

function viewDoc(id) {
  const doc = state.docs.get(id);
  if (!doc) return go('#/module/identite');
  const st = docStatus(doc);
  const row = (label, value) => (value ? `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>` : '');
  shell(
    docTitle(doc),
    `
    <div class="card detail">
      <div class="detail-head">${avatar(state.members.get(doc.ownerId))}<div><strong>${esc(memberName(doc.ownerId))}</strong><small>${esc(typeLabel(doc.type))}${state.members.get(doc.ownerId)?.relation && state.members.get(doc.ownerId).relation !== 'moi' ? ` · ${esc(relationLabel(state.members.get(doc.ownerId).relation))}` : ''}</small></div>${isHealth(doc.type) && !doc.expiryDate ? "" : badge(st)}</div>
      <dl>
        ${row('Spécialité', isHealth(doc.type) ? specialtyLabel(doc.specialty) : '')}
        ${row('Numéro', doc.number)}
        ${row(isHealth(doc.type) ? 'Médecin ou établissement' : 'Délivré par', doc.issuer)}
        ${row(isHealth(doc.type) ? 'Date du document' : 'Date de délivrance', formatDateFR(doc.issueDate))}
        ${row("Date d'expiration", formatDateFR(doc.expiryDate))}
        ${row('Visible par', groupName(doc.visibility))}
        ${row('Notes', doc.notes)}
      </dl>
    </div>
    <section>
      <div class="section-head">
        <h2>Fichiers${doc.files?.length ? ` <span class="count-pill">${doc.files.length}</span>` : ''}</h2>
        <label class="btn small file-btn">${ICON.plus}<span>Ajouter</span><input type="file" id="add-files" accept="${FILE_ACCEPT}" multiple aria-label="Ajouter des photos ou des fichiers"></label>
      </div>
      <div class="files" id="files">${doc.files?.length ? doc.files.map((f) => `<div class="file-slot" data-file="${esc(f.id)}"><span class="muted">Déchiffrement…</span></div>`).join('') : '<p class="empty">Aucun fichier. Touchez « Ajouter » pour importer des photos ou des documents depuis votre téléphone.</p>'}</div>
      <div id="all-files-action"></div>
    </section>
    <div class="actions">
      <a class="btn primary" href="#/doc/${esc(doc.id)}/edit">Modifier</a>
      <button class="btn danger" data-action="delete-doc" data-id="${esc(doc.id)}">Supprimer</button>
    </div>
  `,
    { back: `#/module/${doc.module}` },
  );
  document.getElementById('add-files').addEventListener('change', (e) => addFilesToDoc(doc, [...e.target.files]));
  renderFiles(doc);
}

async function addFilesToDoc(doc, files) {
  const list = files.filter((x) => x && x.size > 0);
  if (!list.length) return;
  const tooBig = list.find((x) => x.size > MAX_FILE_BYTES);
  if (tooBig) return toast(`« ${tooBig.name} » dépasse 25 Mo.`, 'error');
  toast(`Chiffrement de ${list.length} fichier${list.length > 1 ? 's' : ''}…`);
  try {
    const added = [];
    for (const file of list) added.push(await encryptAndStore(await prepareFile(file)));
    const fresh = state.docs.get(doc.id) ?? doc;
    await save({ ...fresh, files: [...(fresh.files ?? []), ...added] });
    toast(`${added.length} fichier${added.length > 1 ? 's ajoutés' : ' ajouté'}.`, 'success');
    render();
  } catch (err) {
    console.error(err);
    toast("Impossible d'ajouter ces fichiers.", 'error');
  }
}

function openViewer(fileId) {
  const obj = state.fileObjs.get(fileId);
  if (!obj) return;
  showViewer({ name: obj.file.name, file: obj.file, pages: Promise.resolve([obj.url]) });
}

// Visionneuse plein écran : une ou plusieurs pages, zoom (pincer, double toucher, boutons),
// et, à l'import, un rappel des informations lues pour les comparer au document.
// pages : promesse d'une liste d'adresses d'images (vide : aperçu impossible).
function showViewer({ name, file, pages, summary = '', onClose }) {
  document.querySelector('.viewer')?.remove();
  const share = file && canShareFiles([file]);
  const fileUrl = file ? URL.createObjectURL(file) : '';
  const el = document.createElement('div');
  el.className = 'viewer';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', name);
  el.innerHTML = `
    <div class="viewer-top">
      <button class="viewer-btn" data-v="close" aria-label="Fermer">✕</button>
      <span class="viewer-name">${esc(name)}</span>
      ${!file ? '' : share
        ? `<button class="viewer-btn" data-v="share">${ICON.download}<span>Enregistrer</span></button>`
        : `<a class="viewer-btn" href="${fileUrl}" download="${esc(name)}">${ICON.download}<span>Télécharger</span></a>`}
    </div>
    <div class="viewer-body"><div class="viewer-pages"><p class="viewer-msg"><span class="spinner tiny" aria-hidden="true"></span> Préparation de l’aperçu…</p></div></div>
    <div class="viewer-zoom" hidden>
      <button class="viewer-btn" data-v="out" aria-label="Dézoomer">−</button>
      <button class="viewer-btn" data-v="fit" aria-label="Taille normale"><span data-zoom>100 %</span></button>
      <button class="viewer-btn" data-v="in" aria-label="Zoomer">+</button>
    </div>
    ${summary ? `<div class="viewer-summary"><strong>Informations lues</strong><div>${summary}</div><button class="btn small" data-v="close">Fermer et corriger</button></div>` : ''}`;
  const body = el.querySelector('.viewer-body');
  const wrap = el.querySelector('.viewer-pages');
  let zoom = 1;
  // Zoom autour d'un point (coordonnées dans la zone visible) : ce point reste sous le doigt.
  const setZoom = (z, cx = body.clientWidth / 2, cy = body.clientHeight / 2) => {
    const next = Math.min(5, Math.max(1, z));
    const k = next / zoom;
    const x = (body.scrollLeft + cx) * k - cx;
    const y = (body.scrollTop + cy) * k - cy;
    zoom = next;
    wrap.style.width = `${zoom * 100}%`;
    body.scrollLeft = x;
    body.scrollTop = y;
    el.querySelector('[data-zoom]').textContent = `${Math.round(zoom * 100)} %`;
  };
  let pinch = null;
  let lastTap = 0;
  body.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) {
      const [a, b] = e.touches;
      const r = body.getBoundingClientRect();
      pinch = { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), z: zoom, cx: (a.clientX + b.clientX) / 2 - r.left, cy: (a.clientY + b.clientY) / 2 - r.top };
    }
  }, { passive: true });
  body.addEventListener('touchmove', (e) => {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    const [a, b] = e.touches;
    setZoom((pinch.z * Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)) / pinch.d, pinch.cx, pinch.cy);
  }, { passive: false });
  body.addEventListener('touchend', (e) => {
    if (pinch && e.touches.length < 2) {
      pinch = null;
      return;
    }
    if (e.changedTouches.length !== 1 || e.touches.length) return;
    const now = Date.now();
    if (now - lastTap < 300) {
      const t = e.changedTouches[0];
      const r = body.getBoundingClientRect();
      setZoom(zoom > 1 ? 1 : 2.5, t.clientX - r.left, t.clientY - r.top);
      lastTap = 0;
    } else lastTap = now;
  });
  body.addEventListener('dblclick', (e) => {
    const r = body.getBoundingClientRect();
    setZoom(zoom > 1 ? 1 : 2.5, e.clientX - r.left, e.clientY - r.top);
  });
  const close = () => {
    el.remove();
    if (fileUrl) URL.revokeObjectURL(fileUrl);
    document.body.classList.remove('no-scroll');
    document.removeEventListener('keydown', onKey);
    onClose?.();
  };
  const onKey = (e) => e.key === 'Escape' && close();
  el.addEventListener('click', (e) => {
    const v = e.target.closest('[data-v]')?.dataset.v;
    if (v === 'close') close();
    if (v === 'share') shareFiles([file]);
    if (v === 'in') setZoom(zoom * 1.5);
    if (v === 'out') setZoom(zoom / 1.5);
    if (v === 'fit') setZoom(1);
  });
  document.addEventListener('keydown', onKey);
  document.body.classList.add('no-scroll');
  document.body.appendChild(el);
  el.querySelector('[data-v="close"]').focus();
  pages
    .then((urls) => {
      if (!el.isConnected) return;
      if (!urls.length) {
        const open = file && !isTouch() ? ` <a href="${fileUrl}" target="_blank" rel="noopener">Ouvrir le fichier</a>` : '';
        wrap.innerHTML = `<p class="viewer-msg">Pas d’aperçu pour ce type de fichier (Word, Excel…).${share ? ' Touchez « Enregistrer » pour l’ouvrir avec une autre application.' : open}</p>`;
        return;
      }
      wrap.innerHTML = urls.map((u, i) => `<img src="${u}" alt="${esc(name)}${urls.length > 1 ? ` – page ${i + 1}` : ''}">`).join('');
      el.querySelector('.viewer-zoom').hidden = false;
    })
    .catch(() => {
      if (el.isConnected) wrap.innerHTML = '<p class="viewer-msg">Impossible d’afficher ce fichier : il est peut-être abîmé ou protégé par un mot de passe.</p>';
    });
}

function formatSize(bytes) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} Ko`;
  return `${(bytes / 1048576).toFixed(1).replace('.', ',')} Mo`;
}

async function renderFiles(doc) {
  for (const f of doc.files ?? []) {
    const slot = app.querySelector(`[data-file="${CSS.escape(f.id)}"]`);
    if (!slot) continue;
    try {
      const rec = await S.getBlob(f.id);
      const bytes = await C.decryptBytes(state.dek, rec.iv, rec.ct);
      const file = new File([bytes], f.name, { type: f.mime });
      const url = URL.createObjectURL(file);
      state.urls.push(url);
      state.fileObjs.set(f.id, { file, url });
      const isImage = f.mime.startsWith('image/');
      const save = canShareFiles([file])
        ? `<button type="button" class="btn small" data-share="${esc(f.id)}">${ICON.download}<span>Enregistrer</span></button>`
        : `<a class="btn small" href="${url}" download="${esc(f.name)}">${ICON.download}<span>Télécharger</span></a>`;
      const open = !isImage && !isTouch() ? `<a class="btn small" href="${url}" target="_blank" rel="noopener">Ouvrir</a>` : '';
      slot.innerHTML = isImage
        ? `<button type="button" class="file-thumb" data-view="${esc(f.id)}" aria-label="Agrandir ${esc(f.name)}"><img src="${url}" alt="${esc(f.name)}"></button><div class="file-actions">${save}</div>`
        : `<div class="file-generic">${ICON.file}<span>${esc(f.name)}</span><small>${formatSize(f.size)}</small></div><div class="file-actions">${open}${save}</div>`;
    } catch {
      slot.innerHTML = '<span class="badge bad">Fichier illisible</span>';
    }
  }
  const box = app.querySelector('#files');
  box?.addEventListener('click', (e) => {
    const view = e.target.closest('[data-view]');
    if (view) return openViewer(view.dataset.view);
    const sh = e.target.closest('[data-share]');
    if (sh) shareFiles([state.fileObjs.get(sh.dataset.share).file]);
  });
  const all = [...state.fileObjs.values()].map((o) => o.file);
  const allBox = app.querySelector('#all-files-action');
  if (allBox && all.length > 1 && canShareFiles(all)) {
    allBox.innerHTML = `<button type="button" class="btn all-files">${ICON.download}<span>Tout enregistrer (${all.length} fichiers)</span></button>`;
    allBox.querySelector('button').addEventListener('click', () => shareFiles(all));
  }
}

function viewDocForm(id, params) {
  const existing = id ? state.docs.get(id) : null;
  if (id && !existing) return go('#/');
  const moduleId = existing?.module ?? params.get('module') ?? 'identite';
  const admin = members().find((m) => m.role === 'admin');
  const doc = existing ?? { type: moduleId === 'sante' ? 'ordonnance' : 'cni', ownerId: params.get('owner') || admin?.id, visibility: GROUP_IDS.parents, files: [] };
  const opt = (value, label, selected) => `<option value="${esc(value)}" ${selected ? 'selected' : ''}>${esc(label)}</option>`;
  shell(
    existing ? 'Modifier le document' : 'Nouveau document',
    `
    <form id="doc-form" class="form card">
      <div class="scan-zone">
        <button type="button" class="btn primary" id="scan-btn">${ICON.camera}<span>Scanner le document</span></button>
        <p class="hint">Bords détectés, page redressée, ombres retirées.${state.settings.autoRecognize !== false ? ' Le type, la personne et les dates sont lus automatiquement, sur votre téléphone.' : ''}</p>
        <div id="scan-list" class="scan-list"></div>
        <label class="btn file-btn import-btn">${ICON.plus}<span>Importer photos ou fichiers</span><input name="files" type="file" accept="${FILE_ACCEPT}" multiple aria-label="Ou ajouter des photos ou des fichiers (PDF, Word, Excel…)"></label>
        <p class="hint picked" id="files-picked">PDF, Word, Excel, photos : jusqu’à 25 Mo par fichier.</p>
      </div>
      <div id="suggest" class="suggest" hidden aria-live="polite"></div>
      <label>Type de document<select name="type">${typeOptions(doc.type)}</select></label>
      <label data-health-only>Spécialité<select name="specialty"><option value="">Non précisée</option>${SPECIALTIES.map((x) => opt(x.id, x.label, x.id === doc.specialty)).join('')}</select></label>
      <div class="person-field">${personField('name', { ownerId: doc.ownerId })}</div>
      <label>Intitulé (facultatif)<input name="title" maxlength="80" value="${esc(doc.title)}" placeholder="Ex. : Passeport de Léa"></label>
      <label data-id-only>Numéro<input name="number" maxlength="60" value="${esc(doc.number)}" autocomplete="off"></label>
      <label><span data-lbl="issuer">Délivré par</span><input name="issuer" maxlength="80" value="${esc(doc.issuer)}" placeholder="Ex. : Préfecture du Rhône"></label>
      <div class="row">
        <label><span data-lbl="issueDate">Date de délivrance</span><input name="issueDate" type="date" value="${esc(doc.issueDate)}"></label>
        <label>Date d'expiration<input name="expiryDate" type="date" value="${esc(doc.expiryDate)}"></label>
      </div>
      <label>Visible par<select name="visibility">${groups().map((g) => opt(g.id, g.name, g.id === doc.visibility)).join('')}</select></label>
      <p class="hint">Le titulaire voit toujours ses propres documents. Gérez les groupes dans l'onglet Foyer.</p>
      <label>Notes<textarea name="notes" rows="3" maxlength="1000">${esc(doc.notes)}</textarea></label>
      ${
        doc.files?.length
          ? `<fieldset><legend>Fichiers enregistrés</legend>${doc.files
              .map((f) => `<label class="check"><input type="checkbox" name="removeFile" value="${esc(f.id)}"> Supprimer « ${esc(f.name)} »</label>`)
              .join('')}</fieldset>`
          : ''
      }
      <div class="actions">
        <button class="btn primary" type="submit">Enregistrer</button>
        <a class="btn" href="${existing ? `#/doc/${esc(existing.id)}` : `#/module/${esc(moduleId)}`}">Annuler</a>
      </div>
    </form>
  `,
    { back: existing ? `#/doc/${existing.id}` : `#/module/${moduleId}` },
  );
  const form = document.getElementById('doc-form');
  const adaptToType = () => {
    const health = isHealth(form.elements.type.value);
    form.querySelector('[data-lbl="issuer"]').textContent = health ? 'Médecin ou établissement' : 'Délivré par';
    form.querySelector('[data-lbl="issueDate"]').textContent = health ? 'Date du document' : 'Date de délivrance';
    form.elements.issuer.placeholder = health ? 'Ex. : Dr Martin, CHU de Lyon' : 'Ex. : Préfecture du Rhône';
    form.querySelector('[data-id-only]').hidden = health;
    form.querySelector('[data-health-only]').hidden = !health;
  };
  const togglePerson = () => (form.querySelector('.new-person').hidden = form.elements.ownerId.value !== NEW_PERSON);
  form.elements.type.addEventListener('change', adaptToType);
  form.elements.ownerId.addEventListener('change', togglePerson);
  adaptToType();
  const scans = [];
  const scanList = document.getElementById('scan-list');
  const renderScans = () => {
    scanList.innerHTML = scans
      .map(
        (s, i) => `<div class="scan-item">${ICON.file}<span><strong>${esc(s.file.name)}</strong><small>${s.pages} page${s.pages > 1 ? 's' : ''} · ${formatSize(s.file.size)} · sera chiffré à l'enregistrement</small></span><button type="button" class="icon-btn" data-scan-remove="${i}" aria-label="Retirer ce scan">×</button></div>`,
      )
      .join('');
  };
  scanList.addEventListener('click', (e) => {
    const b = e.target.closest('[data-scan-remove]');
    if (!b) return;
    scans.splice(Number(b.dataset.scanRemove), 1);
    renderScans();
  });
  // ---- Reconnaissance automatique ----
  const box = document.getElementById('suggest');
  let run = 0;
  const memberList = members();
  const setField = (name, value) => {
    const el = form.elements[name];
    if (!el || !value) return false;
    if (el.tagName === 'SELECT' && ![...el.options].some((o) => o.value === value)) return false;
    el.value = value;
    el.classList.add('autofilled');
    el.addEventListener('input', () => el.classList.remove('autofilled'), { once: true });
    return true;
  };
  const showSuggestion = (r) => {
    box.hidden = false;
    if (!r) {
      box.className = 'suggest none';
      box.innerHTML = `<p>${ICON.search}<span>Je n'ai pas reconnu ce document. Remplissez les informations vous-même.</span></p><button type="button" class="icon-btn" data-sg="close" aria-label="Fermer">×</button>`;
      return;
    }
    const owner = r.ownerId ? state.members.get(r.ownerId)?.name : '';
    const label = r.titleHint || typeLabel(r.type);
    const line = (k, v) => (v ? `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>` : '');
    box.className = 'suggest';
    box.innerHTML = `
      <div class="suggest-head"><span class="suggest-kicker">${ICON.sparkle}<span>Reconnaissance automatique</span></span>
        <span class="badge ${r.confidence === 'sure' ? 'good' : 'warn'}">${r.confidence === 'sure' ? 'Lecture sûre' : 'À vérifier'}</span></div>
      <p class="suggest-title">On dirait : <strong>${esc(label)}</strong></p>
      <dl>
        ${line('Personne', owner)}
        ${line('Numéro', r.number)}
        ${line(r.module === 'sante' ? 'Médecin' : 'Délivré par', r.issuer)}
        ${line(r.module === 'sante' ? 'Date' : 'Délivré le', formatDateFR(r.issueDate))}
        ${line('Expire le', formatDateFR(r.expiryDate))}
      </dl>
      ${r.futureModule ? `<p class="hint">L’espace « ${esc(r.futureModule)} » arrive bientôt : ce document sera rangé dans « Autre document » en attendant.</p>` : ''}
      ${r.holderName && !owner ? personProposal(r.holderName, 'data-sg-person') : ''}
      <div class="suggest-actions"><button type="button" class="btn primary" data-sg="apply">${ICON.check}<span>Valider et remplir</span></button><button type="button" class="btn" data-sg="close">Ignorer</button></div>`;
    box._addPerson = null;
    box._result = r;
  };
  box.addEventListener('click', (e) => {
    const choice = e.target.closest('[data-sg-person]')?.dataset.sgPerson;
    if (choice) {
      box._addPerson = choice === 'add';
      const p = box.querySelector('.person-suggest');
      p.className = 'person-suggest decided';
      p.innerHTML = `<p>${ICON.check}<span>${choice === 'add' ? `${esc(box._result.holderName)} sera ajouté(e) au foyer : choisissez le lien de parenté après « Valider et remplir ».` : 'Ce nom ne sera pas pris en compte.'}</span></p>`;
      return;
    }
    const a = e.target.closest('[data-sg]')?.dataset.sg;
    if (a === 'close') box.hidden = true;
    if (a === 'apply') {
      const r = box._result;
      setField('type', r.type);
      adaptToType();
      if (r.ownerId) setField('ownerId', r.ownerId);
      else if (r.holderName && box._addPerson) {
        setField('ownerId', NEW_PERSON);
        setField('newName', r.holderName);
        togglePerson();
      }
      setField('number', r.number);
      setField('issuer', r.issuer);
      setField('specialty', r.specialty);
      setField('issueDate', r.issueDate);
      setField('expiryDate', r.expiryDate);
      if (r.titleHint && !form.elements.title.value) setField('title', r.titleHint);
      box.className = 'suggest done';
      box.innerHTML = `<p>${ICON.check}<span>Informations pré-remplies (surlignées). Vérifiez-les${form.elements.ownerId.value === NEW_PERSON ? ', choisissez le lien de parenté' : ''}, puis touchez « Enregistrer ».</span></p>`;
    }
  });
  const analyze = async (blobs) => {
    if (state.settings.autoRecognize === false || !blobs.length || !ocrSupported()) return;
    const id = ++run;
    box.hidden = false;
    box.className = 'suggest loading';
    box.innerHTML = `<p><span class="spinner small" aria-hidden="true"></span><span>Lecture du document… Tout se fait sur votre téléphone, rien n’est envoyé.</span></p>`;
    box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    try {
      const texts = await readImages(blobs.slice(0, 3));
      if (id !== run || !box.isConnected) return;
      showSuggestion(analyzeTexts(texts, memberList));
    } catch (err) {
      console.warn('OCR', err);
      if (id !== run || !box.isConnected) return;
      box.className = 'suggest none';
      box.innerHTML = `<p>${ICON.alert}<span>La lecture automatique n’a pas fonctionné sur cet appareil. Remplissez les informations vous-même.</span></p><button type="button" class="icon-btn" data-sg="close" aria-label="Fermer">×</button>`;
    }
  };
  form.elements.files.addEventListener('change', (e) => {
    const picked = [...e.target.files];
    document.getElementById('files-picked').textContent = picked.length
      ? `${picked.length} fichier${picked.length > 1 ? 's' : ''} choisi${picked.length > 1 ? 's' : ''} : ${picked.map((f) => f.name).join(', ')}`
      : 'PDF, Word, Excel, photos : jusqu’à 25 Mo par fichier.';
    const images = [...e.target.files].filter((f) => f.type.startsWith('image/'));
    if (images.length) analyze(images);
  });

  if (params?.get('scan') === '1') {
    history.replaceState(null, '', `#/doc/new?module=${encodeURIComponent(moduleId)}`);
    setTimeout(() => document.getElementById('scan-btn')?.click(), 0);
  }
  document.getElementById('scan-btn').addEventListener('click', () =>
    openScanner({
      toast,
      onDone: (scan) => {
        scans.push(scan);
        renderScans();
        if (state.settings.autoRecognize === false || !ocrSupported()) toast(`Scan ajouté (${scan.pages} page${scan.pages > 1 ? 's' : ''}). Pensez à enregistrer.`, 'success');
        analyze(scan.images ?? []);
      },
    }),
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const btn = form.querySelector('button[type=submit]');
    const newFiles = f.getAll('files').filter((x) => x && x.size > 0);
    const tooBig = newFiles.find((x) => x.size > MAX_FILE_BYTES);
    if (tooBig) return toast(`« ${tooBig.name} » dépasse 25 Mo.`, 'error');
    const newPerson = f.get('ownerId') === NEW_PERSON;
    if (newPerson && !String(f.get('newName') ?? '').trim()) return toast('Indiquez le prénom et le nom de la personne concernée.', 'error');
    if (newPerson && !f.get('newRelation')) return toast('Choisissez le lien de parenté de la personne concernée.', 'error');
    setBusy(btn, true, 'Chiffrement…');
    try {
      const removeIds = new Set(f.getAll('removeFile'));
      const kept = (doc.files ?? []).filter((x) => !removeIds.has(x.id));
      for (const fid of removeIds) await S.deleteBlob(fid);
      const toStore = [];
      for (const s of scans) toStore.push({ bytes: new Uint8Array(await s.file.arrayBuffer()), mime: s.file.type, name: s.file.name, sha: await sha256(s.file).catch(() => '') });
      for (const file of newFiles) toStore.push(await prepareFile(file));
      for (const prepared of toStore) kept.push(await encryptAndStore(prepared));
      const ownerId = newPerson ? await ensureMember(String(f.get('newName')), f.get('newRelation')) : f.get('ownerId');
      const obj = {
        ...(existing ?? { id: uid(), kind: 'doc', createdAt: new Date().toISOString() }),
        module: moduleOfType(f.get('type')),
        type: f.get('type'),
        specialty: isHealth(f.get('type')) ? f.get('specialty') || '' : '',
        ownerId,
        title: f.get('title').trim(),
        number: f.get('number').trim(),
        issuer: f.get('issuer').trim(),
        issueDate: f.get('issueDate') || '',
        expiryDate: f.get('expiryDate') || '',
        visibility: f.get('visibility'),
        notes: f.get('notes').trim(),
        files: kept,
      };
      // Document de véhicule saisi ici : rattaché au véhicule affiché (créé s'il n'y en a aucun).
      if (isVehicle(obj.type) && !state.vehicles.has(obj.vehicleId)) obj.vehicleId = state.vehicles.has(state.vehicleId) ? state.vehicleId : await ensureVehicle();
      await save(obj);
      toast('Document enregistré.', 'success');
      go(`#/doc/${obj.id}`);
    } catch (err) {
      console.error(err);
      setBusy(btn, false);
      toast("Impossible d'enregistrer le document.", 'error');
    }
  });
}

async function prepareFile(file) {
  const sha = await sha256(file).catch(() => '');
  return { ...(await prepareBytes(file)), sha };
}

async function prepareBytes(file) {
  if (file.type.startsWith('image/') && file.type !== 'image/gif' && typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file);
      const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bmp.width * scale);
      canvas.height = Math.round(bmp.height * scale);
      canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
      bmp.close?.();
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
      if (blob) {
        return {
          bytes: new Uint8Array(await blob.arrayBuffer()),
          mime: 'image/jpeg',
          name: `${file.name.replace(/\.[^.]+$/, '') || 'photo'}.jpg`,
        };
      }
    } catch {
      // image non décodable : on garde le fichier d'origine
    }
  }
  return { bytes: new Uint8Array(await file.arrayBuffer()), mime: file.type || 'application/octet-stream', name: file.name || 'fichier' };
}

function viewFoyer() {
  const ms = members();
  const viewAs = state.viewAs && state.members.has(state.viewAs) ? state.viewAs : '';
  const visible = viewAs ? [...state.docs.values()].filter((d) => canSee(d, viewAs)) : [];
  shell(
    'Foyer',
    `
    <section>
      <div class="section-head"><h2>Membres</h2><a class="btn small" href="#/foyer/membre/new">${ICON.plus}<span>Ajouter</span></a></div>
      <div class="list">${ms
        .map(
          (m) => `<a class="card member-card" href="#/foyer/membre/${esc(m.id)}">${avatar(m)}<span class="doc-main"><strong>${esc(m.name)}</strong><small>${[m.relation && m.relation !== 'moi' ? relationLabel(m.relation) : '', roleLabel(m.role)].filter(Boolean).map(esc).join(' · ')}</small></span><small class="muted">${[...state.docs.values()].filter((d) => d.ownerId === m.id).length} doc.</small></a>`,
        )
        .join('')}</div>
    </section>
    <section>
      <div class="section-head"><h2>Groupes de partage</h2><a class="btn small" href="#/foyer/groupe/new">${ICON.plus}<span>Créer</span></a></div>
      <p class="muted">Chaque document est visible par un groupe. Exemple : les titres de propriété pour « Parents », pas pour les enfants.</p>
      <div class="list">${groups()
        .map(
          (g) => `<a class="card" href="#/foyer/groupe/${esc(g.id)}"><span class="doc-main"><strong>${esc(g.name)}</strong><small>${g.builtin === 'all' ? 'Tous les membres, automatiquement' : groupMemberIds(g).map(memberName).map(esc).join(', ') || 'Personne'}</small></span></a>`,
        )
        .join('')}</div>
    </section>
    <section>
      <h2>Aperçu : que voit chaque membre ?</h2>
      <label>Voir en tant que<select id="view-as"><option value="">Choisir un membre…</option>${ms
        .map((m) => `<option value="${esc(m.id)}" ${m.id === viewAs ? 'selected' : ''}>${esc(m.name)}</option>`)
        .join('')}</select></label>
      ${
        viewAs
          ? `<p class="muted">${esc(memberName(viewAs))} verra ${visible.length} document${visible.length > 1 ? 's' : ''} sur ${state.docs.size} quand le partage entre appareils sera disponible.</p><div class="list">${visible.map(docCard).join('')}</div>`
          : ''
      }
    </section>
  `,
  );
  document.getElementById('view-as').addEventListener('change', (e) => {
    state.viewAs = e.target.value;
    render();
  });
}

function viewMemberForm(id) {
  const existing = id ? state.members.get(id) : null;
  if (id && !existing) return go('#/foyer');
  const parents = state.groups.get(GROUP_IDS.parents);
  const inParents = existing ? groupMemberIds(parents).includes(existing.id) : false;
  const isAdmin = existing?.role === 'admin';
  const roleOptions = ROLES.filter((r) => (isAdmin ? r.id === 'admin' : r.id !== 'admin'))
    .map((r) => `<option value="${r.id}" ${r.id === (existing?.role ?? 'adulte') ? 'selected' : ''}>${esc(r.label)}</option>`)
    .join('');
  shell(
    existing ? existing.name : 'Nouveau membre',
    `
    <form id="member-form" class="form card">
      <label>Prénom et nom<input name="name" required maxlength="60" value="${esc(existing?.name)}"></label>
      ${isAdmin ? '' : `<label>Lien de parenté<select name="relation"><option value="">Choisir…</option>${RELATIONS.filter((r) => r.id !== 'moi')
        .map((r) => `<option value="${r.id}" ${r.id === existing?.relation ? 'selected' : ''}>${esc(r.label)}</option>`)
        .join('')}</select></label>`}
      <label>Rôle<select name="role" ${isAdmin ? 'disabled' : ''}>${roleOptions}</select></label>
      ${isAdmin ? '' : `<label class="check"><input type="checkbox" name="parents" ${inParents || !existing ? 'checked' : ''}> Fait partie du groupe « Parents »</label><p class="hint">Décochez pour un enfant : il ne verra pas les documents réservés aux parents.</p>`}
      <div class="actions">
        <button class="btn primary" type="submit">Enregistrer</button>
        ${existing && !isAdmin ? `<button class="btn danger" type="button" data-action="delete-member" data-id="${esc(existing.id)}">Retirer du foyer</button>` : ''}
      </div>
    </form>
  `,
    { back: '#/foyer' },
  );
  const form = document.getElementById('member-form');
  const roleSel = form.querySelector('select[name=role]');
  const parentsBox = form.querySelector('input[name=parents]');
  roleSel.addEventListener('change', () => {
    if (parentsBox) parentsBox.checked = roleSel.value === 'adulte';
  });
  // Le lien de parenté propose un rôle et l'appartenance au groupe « Parents ».
  form.querySelector('select[name=relation]')?.addEventListener('change', (e) => {
    const rel = RELATIONS.find((r) => r.id === e.target.value);
    if (!rel) return;
    roleSel.value = rel.role;
    if (parentsBox) parentsBox.checked = !!rel.parents;
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const relation = isAdmin ? 'moi' : f.get('relation') || '';
    const obj = existing
      ? { ...existing, name: f.get('name').trim(), role: isAdmin ? 'admin' : f.get('role'), relation }
      : { id: uid(), kind: 'member', name: f.get('name').trim(), role: f.get('role'), relation, color: state.members.size % 8 };
    await save(obj);
    if (!isAdmin) {
      const ids = new Set(parents.memberIds);
      if (f.get('parents')) ids.add(obj.id);
      else ids.delete(obj.id);
      await save({ ...parents, memberIds: [...ids] });
    }
    toast('Membre enregistré.', 'success');
    go('#/foyer');
  });
}

function viewGroupForm(id) {
  const existing = id ? state.groups.get(id) : null;
  if (id && !existing) return go('#/foyer');
  if (existing?.builtin === 'all') {
    shell(
      existing.name,
      `<div class="card"><p>Ce groupe contient automatiquement tous les membres du foyer, y compris ceux ajoutés plus tard.</p></div>`,
      { back: '#/foyer' },
    );
    return;
  }
  const ids = new Set(existing ? groupMemberIds(existing) : []);
  const used = existing ? [...state.docs.values()].filter((d) => d.visibility === existing.id).length : 0;
  shell(
    existing ? existing.name : 'Nouveau groupe',
    `
    <form id="group-form" class="form card">
      <label>Nom du groupe<input name="name" required maxlength="40" value="${esc(existing?.name)}" ${existing?.builtin ? 'readonly' : ''} placeholder="Ex. : Parents et fils aîné"></label>
      <fieldset><legend>Membres</legend>${members()
        .map((m) => `<label class="check"><input type="checkbox" name="member" value="${esc(m.id)}" ${ids.has(m.id) ? 'checked' : ''}> ${esc(m.name)}</label>`)
        .join('')}</fieldset>
      <div class="actions">
        <button class="btn primary" type="submit">Enregistrer</button>
        ${existing && !existing.builtin ? `<button class="btn danger" type="button" data-action="delete-group" data-id="${esc(existing.id)}" ${used ? 'disabled title="Utilisé par des documents"' : ''}>Supprimer</button>` : ''}
      </div>
      ${used ? `<p class="hint">${used} document${used > 1 ? 's' : ''} utilise${used > 1 ? 'nt' : ''} ce groupe.</p>` : ''}
    </form>
  `,
    { back: '#/foyer' },
  );
  const form = document.getElementById('group-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const memberIds = f.getAll('member');
    if (!memberIds.length) return toast('Choisissez au moins un membre.', 'error');
    const obj = existing ? { ...existing, memberIds, name: existing.builtin ? existing.name : f.get('name').trim() } : { id: uid(), kind: 'group', builtin: null, name: f.get('name').trim(), memberIds };
    await save(obj);
    toast('Groupe enregistré.', 'success');
    go('#/foyer');
  });
}

function viewSettings() {
  const s = state.settings;
  const notif = 'Notification' in window ? Notification.permission : 'unsupported';
  const sel = (name, values, current, fmt) =>
    `<select name="${name}">${values.map((v) => `<option value="${v}" ${v === current ? 'selected' : ''}>${fmt(v)}</option>`).join('')}</select>`;
  shell(
    'Réglages',
    `
    <form id="settings-form" class="form card">
      <h2>Général</h2>
      <label>Nom du foyer<input name="householdName" required maxlength="60" value="${esc(s.householdName)}"></label>
      <label>Verrouillage automatique après${sel('autoLockMinutes', [1, 5, 15, 30], s.autoLockMinutes, (v) => `${v} minute${v > 1 ? 's' : ''} sans activité`)}</label>
      <label>Prévenir avant une expiration${sel('warnDays', [30, 60, 90, 180], s.warnDays, (v) => `${v} jours avant`)}</label>
      <h2 class="sub-h">Reconnaissance des documents</h2>
      <label class="check"><input type="checkbox" name="autoRecognize" ${s.autoRecognize !== false ? 'checked' : ''}> Lire automatiquement les documents scannés (type, numéro, dates)</label>
      <p class="hint">La lecture se fait sur votre téléphone : rien n'est envoyé. Une option d’intelligence artificielle en ligne, plus précise, sera proposée avec le compte et la synchronisation ; elle ne sera jamais activée sans votre accord.</p>
      <button class="btn primary" type="submit">Enregistrer</button>
    </form>

    <section class="card">
      <h2>Rappels</h2>
      <p class="muted">Les alertes d'expiration apparaissent sur l'accueil. Avec les notifications, l'app vous prévient aussi à l'ouverture, une fois par jour. Les rappels app fermée arriveront avec la version synchronisée.</p>
      ${
        notif === 'granted'
          ? '<p><span class="badge good">Notifications activées</span></p>'
          : notif === 'unsupported'
            ? '<p class="hint">Ce navigateur ne gère pas les notifications. Sur iPhone, installez d’abord l’app sur l’écran d’accueil.</p>'
            : `<button class="btn" data-action="enable-notifications" ${notif === 'denied' ? 'disabled' : ''}>${notif === 'denied' ? 'Notifications refusées dans le navigateur' : 'Activer les notifications'}</button>`
      }
    </section>

    <section class="card">
      <h2>Sauvegarde</h2>
      <p class="muted">Vos données ne sont que sur cet appareil. Téléchargez une sauvegarde régulièrement et gardez-la ailleurs (clé USB, Google Drive). Elle reste chiffrée : il faut votre mot de passe pour la restaurer.</p>
      <p>Dernière sauvegarde : <strong>${s.lastBackupAt ? esc(new Date(s.lastBackupAt).toLocaleDateString('fr-FR')) : 'jamais'}</strong></p>
      <div class="actions">
        <button class="btn primary" data-action="export">Télécharger une sauvegarde</button>
        <label class="btn file-btn">Restaurer une sauvegarde<input type="file" id="import-file" accept="application/json,.json"></label>
      </div>
    </section>

    <form id="password-form" class="form card">
      <h2>Changer le mot de passe</h2>
      <label>Mot de passe actuel<input name="old" type="password" required autocomplete="current-password"></label>
      <label>Nouveau mot de passe<input name="pw" type="password" required minlength="${C.MIN_PASSWORD_LENGTH}" autocomplete="new-password"></label>
      <label>Confirmez<input name="pw2" type="password" required autocomplete="new-password"></label>
      <button class="btn" type="submit">Changer le mot de passe</button>
    </form>

    <section class="card">
      <h2>À propos de cette version</h2>
      <ul class="muted">
        <li>Étape 1 du projet : coffre chiffré, foyer et module « Identité et papiers ».</li>
        <li>Les données restent sur cet appareil ; la synchronisation entre téléphone et PC viendra plus tard.</li>
        <li>Sur iPhone, ajoutez l’app à l’écran d’accueil : sinon Safari peut effacer les données d’un site non visité pendant 7 jours.</li>
      </ul>
    </section>

    <section class="card danger-zone">
      <h2>Zone dangereuse</h2>
      <p class="muted">Efface définitivement le coffre de cet appareil. Sans sauvegarde, rien ne pourra être récupéré.</p>
      <button class="btn danger" data-action="wipe">Effacer le coffre de cet appareil</button>
    </section>
  `,
  );
  const form = document.getElementById('settings-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    await save({ ...s, householdName: f.get('householdName').trim(), autoLockMinutes: Number(f.get('autoLockMinutes')), warnDays: Number(f.get('warnDays')), autoRecognize: f.get('autoRecognize') === 'on' });
    toast('Réglages enregistrés.', 'success');
    render();
  });
  const pwForm = document.getElementById('password-form');
  pwForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(pwForm);
    if (f.get('pw') !== f.get('pw2')) return toast('Les deux mots de passe sont différents.', 'error');
    const btn = pwForm.querySelector('button');
    setBusy(btn, true, 'Modification…');
    try {
      const header = await C.changePassword(state.header, f.get('old'), f.get('pw'));
      await S.setHeader(header);
      state.header = header;
      pwForm.reset();
      toast('Mot de passe modifié.', 'success');
    } catch (err) {
      toast(err.message === 'BAD_SECRET' ? 'Mot de passe actuel incorrect.' : err.message, 'error');
    }
    setBusy(btn, false);
  });
  document.getElementById('import-file').addEventListener('change', (e) => importBackup(e.target.files[0]));
}


// ---------- Import groupé avec analyse automatique ----------

// File d'attente gardée en mémoire tant que l'écran d'import est ouvert.
const importer = { items: [], running: false, visibility: null, decisions: new Map(), step: false, cursor: 0, saved: 0, modules: new Set(), newVehicles: new Map() };

// Véhicule proposé pour un document importé : celui de même immatriculation (ou châssis) ;
// une immatriculation inconnue = un nouveau véhicule ; sinon le véhicule affiché.
function guessVehicle(info = {}) {
  const found = findVehicle(info);
  if (found) return found;
  const list = vehicles();
  if (!list.length) return NEW_VEHICLE;
  if (plateKey(info.plate) || cleanVin(info.vin ?? '')) return list.find((v) => !plateKey(v.plate) && !cleanVin(v.vin ?? ''))?.id ?? NEW_VEHICLE;
  return state.vehicles.has(state.vehicleId) ? state.vehicleId : list[0].id;
}

// Nom lu sur le document (clé commune aux documents d'une même personne).
const readNameKey = (item) => (item.result?.holderName ? norm(item.result.holderName).trim() : '');

function importDefaults(item) {
  const admin = members().find((m) => m.role === 'admin');
  const base = item.file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  const r = item.result;
  // Nom lu mais absent du foyer : document attribué par défaut à l'administrateur, et
  // proposition « Ajouter au foyer » / « Ne pas en tenir compte ».
  const unknown = !r?.ownerId && r?.holderName;
  item.fields = {
    // Doublon : décoché par défaut (on peut l'importer quand même).
    include: item.fields?.include ?? !item.dup,
    keepTouched: item.fields?.keepTouched ?? false,
    type: r?.type ?? 'autre',
    specialty: r?.specialty ?? '',
    ownerId: r?.ownerId ?? admin?.id,
    newName: unknown ? r.holderName : '',
    newRelation: '',
    proposal: unknown ? 'ask' : '',
    number: r?.number ?? '',
    issuer: r?.issuer ?? '',
    issueDate: r?.issueDate ?? '',
    expiryDate: r?.expiryDate ?? '',
    title: r?.titleHint ?? (r ? '' : base.slice(0, 80)),
    homeId: state.homes.has(state.homeId) ? state.homeId : (homes()[0]?.id ?? ''),
    vehicleId: guessVehicle(r?.vehicle),
    vehicleInfo: r?.vehicle ?? {},
    newVehicleName: r?.vehicle ? vehicleDefaultName(r.vehicle) : '',
    newPlate: r?.vehicle?.plate ?? '',
    km: r?.extra?.km ?? '',
    amount: r?.extra?.amount ?? '',
    extra: r?.extra ?? {},
    driverId: r?.driverId ?? '',
  };
  // Choix déjà fait pour ce nom sur un autre document de l'import : on l'applique.
  const d = importer.decisions.get(readNameKey(item));
  if (d) Object.assign(item.fields, { ownerId: d.ownerId, newName: d.newName, newRelation: d.newRelation, proposal: '' });
}

// Le choix de la personne fait sur un document vaut pour les autres documents au même nom.
function propagatePerson(source) {
  const key = readNameKey(source);
  if (!key) return [];
  const f = source.fields;
  f.personTouched = true;
  const d = { ownerId: f.ownerId, newName: f.newName, newRelation: f.newRelation };
  importer.decisions.set(key, d);
  const changed = [];
  for (const other of importer.items) {
    if (other === source || other.status !== 'done' || other.fields?.personTouched || readNameKey(other) !== key) continue;
    Object.assign(other.fields, { ownerId: d.ownerId, newName: d.newName, newRelation: d.newRelation, proposal: '' });
    changed.push(other);
  }
  return changed;
}

function importStatus(item) {
  if (item.status === 'wait') return '<span class="badge muted">En attente</span>';
  if (item.status === 'busy') return '<span class="badge muted"><span class="spinner tiny" aria-hidden="true"></span> Analyse…</span>';
  if (item.status === 'error') return `<span class="badge bad">${esc(item.error)}</span>`;
  if (item.dup && !item.fields.include) return '<span class="badge warn">Doublon · non importé</span>';
  if (!item.fields.include) return '<span class="badge muted">Ne sera pas importé</span>';
  if (item.diag?.error) return '<span class="badge bad">Lecture échouée</span>';
  if (!item.result) return item.kind === 'other' ? '<span class="badge muted">À compléter</span>' : '<span class="badge bad">Non reconnu</span>';
  return item.result.confidence === 'sure' ? '<span class="badge good">Lecture sûre</span>' : '<span class="badge warn">À vérifier</span>';
}

// Document déjà présent (dans le coffre ou plus haut dans la liste) : on le dit, avec le document en question.
function duplicateNotice(item) {
  const { match, reason } = item.dup;
  const keep = item.fields?.include;
  const what = match.doc
    ? `« ${esc(docTitle(match.doc))} » (${[memberName(match.doc.ownerId), formatDateFR(match.doc.issueDate) || formatDateFR(match.doc.createdAt?.slice(0, 10))].filter(Boolean).map(esc).join(', ')})`
    : `« ${esc(match.label)} », plus haut dans la liste`;
  const where = match.doc ? 'déjà dans le coffre' : 'en double dans cet import';
  const why = {
    file: `Ce fichier est ${where} : ${what}.`,
    number: `Cette pièce est ${where} (même numéro) : ${what}.`,
    text: `Ce document semble ${where} (même texte, même date) : ${what}.`,
    meta: `Un document semblable est ${where} (même type, même date, même médecin) : ${what}.`,
  }[reason];
  const then = keep ? ' Vous avez choisi de l’importer quand même.' : ' Il ne sera pas importé, sauf si vous cochez « Importer ».';
  const view = match.doc ? `<div class="imp-reason-actions"><a class="btn small" href="#/doc/${esc(match.doc.id)}">${ICON.file}<span>Voir le document existant</span></a></div>` : '';
  return `<div class="imp-reason ${keep ? 'info' : 'warn'} imp-dup"><p>${ICON.alert}<span>${why}${then}</span></p>${view}</div>`;
}

// Ce que l'import a retenu, rappelé dans la visionneuse pour le comparer au document.
function importSummary(item) {
  const f = item.fields;
  if (item.status !== 'done' || !f) return '';
  const health = isHealth(f.type);
  if (isVehicle(f.type)) {
    const svc = vehicleTypeOf(f.type)?.section === 'entretien';
    return [
      ['Type', typeLabel(f.type)],
      ['Véhicule', f.vehicleId === NEW_VEHICLE ? `${f.newVehicleName || 'Nouveau véhicule'} (à créer)` : vehicleName(f.vehicleId)],
      ['Immatriculation', plateText(f.vehicleInfo?.plate)],
      [svc ? 'Date' : 'Début, délivré le', formatDateFR(f.issueDate)],
      ...(svc ? [['Kilométrage', formatKm(f.km)], ['Montant', formatAmount(parseAmount(f.amount))]] : [['Échéance', formatDateFR(f.expiryDate)]]),
      [svc ? 'Garage' : 'Organisme', f.issuer],
    ]
      .map(([k, v]) => `<span class="viewer-fact${v ? '' : ' empty'}"><small>${esc(k)}</small>${esc(v || 'non trouvé')}</span>`)
      .join('');
  }
  if (isHome(f.type)) {
    return [
      ['Type', typeLabel(f.type)],
      ['Logement', f.homeId ? homeName(f.homeId) : 'Résidence principale'],
      ['Date', formatDateFR(f.issueDate)],
      ['Organisme', f.issuer],
    ]
      .map(([k, v]) => `<span class="viewer-fact${v ? '' : ' empty'}"><small>${esc(k)}</small>${esc(v || 'non trouvé')}</span>`)
      .join('');
  }
  const person =
    f.ownerId === NEW_PERSON
      ? `${f.newName || 'Nouvelle personne'} (à ajouter au foyer)`
      : f.proposal === 'ask'
        ? `${f.newName} : lu, pas dans votre foyer (pour l’instant : ${memberName(f.ownerId)})`
        : memberName(f.ownerId);
  const rows = [
    ['Type', typeLabel(f.type)],
    ...(health ? [['Spécialité', specialtyLabel(f.specialty)]] : []),
    ['Personne', person],
    ...(health
      ? [['Date', formatDateFR(f.issueDate)], ['Médecin', f.issuer]]
      : [['Numéro', f.number], ['Expire le', formatDateFR(f.expiryDate)], ['Délivré le', formatDateFR(f.issueDate)]]),
  ];
  return rows.map(([k, v]) => `<span class="viewer-fact${v ? '' : ' empty'}"><small>${esc(k)}</small>${esc(v || 'non trouvé')}</span>`).join('');
}

// Ouvre le fichier d'un import : photo, pages d'un scan ou d'un PDF.
function openImportViewer(item) {
  const temp = [];
  const urlsOf = (blobs) => blobs.filter(Boolean).map((b) => {
    const u = URL.createObjectURL(b);
    temp.push(u);
    return u;
  });
  let pages;
  if (item.images?.length) pages = Promise.resolve(urlsOf(item.images));
  else if (item.kind === 'image') pages = Promise.resolve(item.thumbUrl ? [item.thumbUrl] : urlsOf([item.file]));
  else if (item.kind === 'pdf' || /\.pdf$/i.test(item.file.name)) pages = renderPdfPages(item.file).then((r) => urlsOf(r.images));
  else pages = Promise.resolve([]);
  showViewer({ name: item.file.name, file: item.file, pages, summary: importSummary(item), onClose: () => temp.forEach((u) => URL.revokeObjectURL(u)) });
}

// Doublon : même fichier, même pièce (numéro), même texte, ou même document de santé.
function detectDuplicate(item) {
  const f = item.fields ?? {};
  const r = item.result ?? {};
  const candidate = { sha: item.sha, sig: item.sig, type: f.type ?? r.type, number: f.number ?? r.number, issueDate: f.issueDate ?? r.issueDate, issuer: f.issuer ?? r.issuer };
  const vault = [...state.docs.values()].map((doc) => ({
    doc,
    shas: (doc.files ?? []).map((x) => x.sha256).filter(Boolean),
    sig: doc.sig,
    type: doc.type,
    number: doc.number,
    issueDate: doc.issueDate,
    issuer: doc.issuer,
  }));
  const before = importer.items.slice(0, importer.items.indexOf(item)).filter((x) => x.status === 'done');
  const batch = before.map((x) => ({ label: x.file.name, sha: x.sha, sig: x.sig, type: x.fields?.type, number: x.fields?.number, issueDate: x.fields?.issueDate, issuer: x.fields?.issuer }));
  return findDuplicate(candidate, [...vault, ...batch]);
}

// Ce qui n'a pas pu être lu, pourquoi, et comment y remédier.
function importReason(item) {
  const btn = (act, icon, label) => `<button type="button" class="btn small" data-imp-act="${act}">${icon}<span>${label}</span></button>`;
  const replace = `<label class="btn small file-btn">${ICON.upload}<span>Remplacer le fichier</span><input type="file" data-imp-replace accept="${FILE_ACCEPT}" aria-label="Remplacer ${esc(item.file.name)}"></label>`;
  const rescan = btn('rescan', ICON.camera, 'Reprendre au scanner');
  const retry = btn('retry', ICON.sparkle, 'Relancer l’analyse');
  const box = (cls, text, actions = '') => `<div class="imp-reason ${cls}"><p>${cls === 'info' ? ICON.check : ICON.alert}<span>${text}</span></p>${actions ? `<div class="imp-reason-actions">${actions}</div>` : ''}</div>`;
  const d = item.diag ?? {};
  if (item.status === 'error') return box('bad', 'Ce fichier dépasse 25 Mo : il ne peut pas être importé. Réduisez-le ou choisissez-en un autre.', replace + rescan);
  if (item.status !== 'done') return '';
  if (item.kind === 'other') return box('info', 'Fichier Word, Excel… : pas de lecture automatique. Complétez les informations ci-dessous.', replace);
  if (d.error) return box('bad', `La lecture a échoué sur ce fichier (${esc(d.error)}). Relancez l’analyse ou reprenez le document.`, retry + rescan + replace);
  if (!d.auto) return box('info', 'Lecture automatique désactivée dans les Réglages : complétez les informations vous-même.');
  if (!d.ocr) return box('info', 'Cet appareil ne permet pas la lecture automatique des photos : complétez les informations vous-même.');
  if (!item.result && d.textChars < 25)
    return box('bad', 'Aucun texte lisible : la photo est peut-être floue, trop sombre, coupée ou prise de trop loin. Reprenez-la bien à plat, avec de la lumière et le document en entier.', rescan + replace + retry);
  if (!item.result) return box('warn', 'Du texte a été lu, mais je n’ai pas reconnu le type de document. Choisissez-le dans la liste « Type » et complétez les informations.', retry + rescan);
  const r = item.result;
  const missing = [];
  if (!r.ownerId && !r.holderName && r.module !== 'maison' && r.module !== 'vehicules') missing.push('la personne concernée');
  if (['assurance_auto', 'vignette', 'visite_technique'].includes(r.type) && !r.expiryDate) missing.push('la date d’échéance');
  if (r.module === 'sante' && !r.issueDate) missing.push('la date du document');
  if (r.module === 'sante' && !r.issuer) missing.push('le médecin ou l’établissement');
  if (r.module !== 'sante' && ['cni', 'passeport', 'permis', 'sejour'].includes(r.type) && !r.expiryDate) missing.push('la date d’expiration');
  if (missing.length) return box('warn', `Lu en partie : je n’ai pas trouvé ${missing.join(', ')}. Complétez ci-dessous, ou relancez l’analyse avec une meilleure photo.`, rescan + replace);
  return '';
}

// Logement d'un document de la maison importé (créé à l'enregistrement s'il n'y en a pas).
function homeSelect(f) {
  const list = homes();
  const opts = list.length
    ? list.map((h) => `<option value="${esc(h.id)}" ${h.id === f.homeId ? 'selected' : ''}>${esc(h.name)}</option>`).join('')
    : '<option value="">Résidence principale</option>';
  return `<label>Logement<select data-f="homeId">${opts}</select></label>`;
}

// Véhicule d'un document importé, ou nouveau véhicule (avec les données lues sur le document).
function vehicleSelect(f) {
  const isNew = f.vehicleId === NEW_VEHICLE;
  const opts = vehicles()
    .map((v) => `<option value="${esc(v.id)}" ${v.id === f.vehicleId ? 'selected' : ''}>${esc(v.name)}${v.plate ? ` (${esc(plateText(v.plate))})` : ''}</option>`)
    .join('');
  const info = f.vehicleInfo ?? {};
  const read = [info.fuel && FUELS.find((x) => x.id === info.fuel)?.label, info.fiscalPower && `${info.fiscalPower} CV`, info.vin && `châssis ${info.vin}`, info.firstReg && `mise en circulation ${formatDateFR(info.firstReg)}`].filter(Boolean);
  return `<label>Véhicule<select data-f="vehicleId">${opts}<option value="${NEW_VEHICLE}" ${isNew ? 'selected' : ''}>+ Nouveau véhicule…</option></select></label>
    <div class="new-person" ${isNew ? '' : 'hidden'}>
      <label>Nom du véhicule<input data-f="newVehicleName" value="${esc(f.newVehicleName)}" maxlength="50" placeholder="Ex. : Dacia Logan"></label>
      <label>Immatriculation<input data-f="newPlate" value="${esc(plateText(f.newPlate))}" maxlength="24" autocomplete="off" dir="ltr" placeholder="Ex. : 12345-أ-6"></label>
      <p class="hint">${read.length ? `Lu sur le document : ${esc(read.join(' · '))}. ` : ''}La fiche du véhicule sera créée avec ces données.${/\?/.test(f.newPlate) ? ' Remplacez le « ? » par la lettre de la plaque.' : ''}</p>
    </div>`;
}

function vehicleImportFields(f) {
  const svc = vehicleTypeOf(f.type)?.section === 'entretien';
  const input = (name, label, type = 'text', extra = '') => `<label>${label}<input data-f="${name}" type="${type}" value="${esc(f[name])}" ${extra}></label>`;
  return svc
    ? `${input('issueDate', 'Date', 'date')}
      ${input('issuer', 'Garage', 'text', 'maxlength="80" placeholder="Facultatif"')}
      ${input('km', 'Kilométrage', 'text', 'inputmode="numeric" maxlength="9" placeholder="Ex. : 98 450"')}
      ${input('amount', 'Montant (DH)', 'text', 'inputmode="decimal" maxlength="12" placeholder="Ex. : 1 250"')}`
    : `${input('issueDate', f.type === 'vignette' ? 'Payée le' : f.type === 'visite_technique' ? 'Date de la visite' : 'Début, délivré le', 'date')}
      ${input('expiryDate', f.type === 'visite_technique' ? 'Prochaine visite avant le' : 'Échéance, fin de validité', 'date')}
      ${input('issuer', f.type === 'assurance_auto' ? 'Assureur' : 'Organisme', 'text', 'maxlength="80" placeholder="Facultatif"')}
      ${input('number', f.type === 'assurance_auto' ? 'N° de police' : 'Numéro, référence', 'text', 'maxlength="60" autocomplete="off"')}`;
}

function importCard(item, i) {
  const f = item.fields;
  const ready = item.status === 'done';
  const skipped = ready && !f.include;
  const thumb = item.thumbUrl ? `<img src="${item.thumbUrl}" alt="">` : ICON.file;
  const specialtyOpts = `<option value="">Non précisée</option>${SPECIALTIES.map((x) => `<option value="${x.id}" ${x.id === f?.specialty ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}`;
  return `<article class="imp-card ${item.status}${skipped ? ' skipped' : ''}" id="imp-${item.id}" data-i="${i}">
    <div class="imp-head">
      <button type="button" class="imp-thumb" data-imp-view aria-label="Voir ${esc(item.file.name)}">${thumb}</button>
      <span class="imp-name"><strong>${esc(item.file.name)}</strong><small>${formatSize(item.file.size)}${item.pages > 1 ? ` · ${item.pages} pages` : ''}</small>${importStatus(item)}</span>
      ${ready ? `<label class="imp-keep"><input type="checkbox" data-imp-keep ${f.include ? 'checked' : ''}><span>Importer</span></label>` : ''}
      <button type="button" class="icon-btn" data-imp-remove="${item.id}" aria-label="Retirer ${esc(item.file.name)}">×</button>
    </div>
    <button type="button" class="imp-view" data-imp-view>${ICON.eye}<span>${ready && !skipped ? 'Voir le fichier pour vérifier' : 'Voir le fichier'}</span></button>
    ${item.dup && ready ? duplicateNotice(item) : ''}
    ${skipped ? '' : importReason(item)}
    ${
      ready && !skipped
        ? `<div class="imp-fields">
      <label>Type<select data-f="type">${typeOptions(f.type)}</select></label>
      ${isHealth(f.type) ? `<label>Spécialité<select data-f="specialty">${specialtyOpts}</select></label>` : ''}
      ${f.proposal === 'ask' && !isHome(f.type) && !isVehicle(f.type) ? personProposal(f.newName, 'data-imp-person') : ''}
      <div class="imp-person">${isHome(f.type) ? homeSelect(f) : isVehicle(f.type) ? vehicleSelect(f) : personField('data-f', f)}</div>
      ${
        isVehicle(f.type)
          ? vehicleImportFields(f)
          : isHome(f.type)
          ? `<label>Date du document<input data-f="issueDate" type="date" value="${esc(f.issueDate)}"></label>
      <label>Organisme, notaire, bailleur…<input data-f="issuer" value="${esc(f.issuer)}" maxlength="80" placeholder="Facultatif"></label>`
          : isHealth(f.type)
          ? `<label>Date du document<input data-f="issueDate" type="date" value="${esc(f.issueDate)}"></label>
      <label>Médecin ou établissement<input data-f="issuer" value="${esc(f.issuer)}" maxlength="80" placeholder="Facultatif"></label>`
          : `<label>Numéro<input data-f="number" value="${esc(f.number)}" maxlength="60" autocomplete="off"></label>
      <label>Expire le<input data-f="expiryDate" type="date" value="${esc(f.expiryDate)}"></label>
      <label>Délivré le<input data-f="issueDate" type="date" value="${esc(f.issueDate)}"></label>`
      }
      <label class="imp-wide">Intitulé<input data-f="title" value="${esc(f.title)}" maxlength="80" placeholder="Facultatif"></label>
    </div>
    ${item.result?.futureModule ? `<p class="hint">Ressemble à : ${esc(item.result.titleHint)}. L’espace « ${esc(item.result.futureModule)} » arrive bientôt ; rangé dans « Autre document » en attendant.</p>` : ''}
    ${importer.step ? '' : `<div class="imp-one"><button type="button" class="btn small primary" data-imp-one>${ICON.check}<span>Enregistrer ce document</span></button></div>`}`
        : ''
    }
  </article>`;
}

function viewImport(params) {
  const autoOn = state.settings.autoRecognize !== false;
  importer.visibility ??= GROUP_IDS.parents;
  shell(
    'Importer des documents',
    `
    <section class="drop" id="drop">
      <span class="drop-icon">${ICON.upload}</span>
      <h2>Ajoutez vos documents</h2>
      <p class="muted">Photos ou PDF, plusieurs à la fois. ${autoOn ? 'Chacun est analysé automatiquement, sur votre appareil : vous n’avez plus qu’à valider.' : 'La lecture automatique est désactivée dans les Réglages.'}</p>
      <div class="drop-actions">
        <label class="btn primary big file-btn">${ICON.upload}<span>Choisir des photos ou des PDF</span><input type="file" id="imp-files" accept="${FILE_ACCEPT}" multiple aria-label="Choisir des photos ou des PDF"></label>
        <button type="button" class="btn big" id="imp-scan">${ICON.camera}<span>Scanner un document</span></button>
      </div>
      <p class="drop-pc">Sur ordinateur, vous pouvez aussi glisser les fichiers ici.</p>
    </section>
    <section id="imp-list-wrap" hidden>
      <div class="section-head"><h2>À valider <span class="count-pill" id="imp-count"></span></h2>
        <label class="imp-vis">Visible par<select id="imp-vis">${groups().map((g) => `<option value="${esc(g.id)}" ${g.id === importer.visibility ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select></label></div>
      <div class="imp-mode" role="group" aria-label="Façon de valider">
        <button type="button" class="chip" data-imp-mode="list">Tout voir</button>
        <button type="button" class="chip" data-imp-mode="step">Un par un</button>
      </div>
      <p class="hint imp-help" id="imp-help"></p>
      <div id="imp-list" class="imp-list"></div>
      <p class="imp-cancel"><button type="button" class="btn small danger" id="imp-cancel">Annuler l’import</button></p>
    </section>
    <div class="imp-bar" id="imp-bar" hidden>
      <div class="imp-step-actions" id="imp-step-actions" hidden>
        <button type="button" class="btn" id="imp-drop">Ne pas importer</button>
        <button type="button" class="btn primary" id="imp-next"></button>
      </div>
      <button type="button" class="btn primary big" id="imp-save"></button>
    </div>
    <p class="manual-link">Pas de fichier ? <a href="#/doc/new">Saisir un document à la main</a></p>
  `,
    { back: '#/' },
  );
  const list = document.getElementById('imp-list');
  const itemOf = (el) => importer.items[Number(el.closest('.imp-card')?.dataset.i)];
  const current = () => importer.items[importer.cursor];
  const stepNav = () => {
    const n = importer.items.length;
    const i = importer.cursor;
    return `<div class="imp-stepnav">
      <button type="button" class="icon-btn" data-imp-go="-1" ${i <= 0 ? 'disabled' : ''} aria-label="Document précédent">‹</button>
      <strong>Document ${i + 1} sur ${n}</strong>
      <button type="button" class="icon-btn" data-imp-go="1" ${i >= n - 1 ? 'disabled' : ''} aria-label="Document suivant">›</button>
    </div>`;
  };
  const renderAll = () => {
    document.getElementById('imp-list-wrap').hidden = !importer.items.length;
    document.getElementById('imp-count').textContent = importer.items.length;
    importer.cursor = Math.max(0, Math.min(importer.cursor, importer.items.length - 1));
    const step = importer.step && importer.items.length > 0;
    for (const b of document.querySelectorAll('[data-imp-mode]')) {
      const on = (b.dataset.impMode === 'step') === importer.step;
      b.setAttribute('aria-pressed', String(on));
      b.classList.toggle('on', on);
    }
    document.getElementById('imp-help').textContent = importer.step
      ? 'Vérifiez ce document, puis « Enregistrer et suivant ». Les flèches permettent d’y revenir plus tard.'
      : 'Enregistrez chaque document avec son bouton, ou tous d’un coup en bas. Décochez « Importer » pour en laisser un de côté. Le choix de la personne vaut pour les autres documents au même nom.';
    const ok = importer.items.filter((x) => x.status === 'done' && x.fields.include).length;
    const all = ok > 1 ? `<p class="imp-all"><button type="button" class="btn small" data-imp-all>Tout enregistrer d’un coup (${ok})</button></p>` : '';
    list.innerHTML = step ? stepNav() + importCard(current(), importer.cursor) + all : importer.items.map(importCard).join('');
    updateBar();
  };
  const updateCard = (item) => {
    const el = document.getElementById(`imp-${item.id}`);
    if (el) el.outerHTML = importCard(item, importer.items.indexOf(item));
    updateBar();
  };
  const updateBar = () => {
    const bar = document.getElementById('imp-bar');
    if (!bar) return;
    const ok = importer.items.filter((x) => x.status === 'done' && x.fields.include);
    const pending = importer.items.filter((x) => x.status === 'wait' || x.status === 'busy').length;
    bar.hidden = !importer.items.length;
    const stepBox = document.getElementById('imp-step-actions');
    const cur = importer.step ? current() : null;
    stepBox.hidden = !cur;
    if (cur) {
      const ready = cur.status === 'done';
      const keep = ready && cur.fields.include;
      const last = importer.cursor >= importer.items.length - 1;
      const next = document.getElementById('imp-next');
      next.disabled = !ready;
      next.innerHTML = !ready
        ? '<span class="spinner tiny" aria-hidden="true"></span><span>Analyse en cours…</span>'
        : keep
          ? `${ICON.check}<span>${importer.items.length > 1 ? 'Enregistrer et suivant' : 'Enregistrer'}</span>`
          : `<span>${last ? 'Terminer' : 'Suivant'}</span>`;
    }
    const btn = document.getElementById('imp-save');
    btn.disabled = pending > 0 || !ok.length;
    btn.hidden = !!cur;
    btn.innerHTML = pending
      ? `<span class="spinner tiny" aria-hidden="true"></span><span>Analyse en cours (${importer.items.length - pending}/${importer.items.length})…</span>`
      : ok.length
        ? `${ICON.check}<span>Valider et enregistrer ${ok.length} document${ok.length > 1 ? 's' : ''}</span>`
        : '<span>Aucun document à enregistrer</span>';
  };

  const process = async () => {
    if (importer.running) return;
    importer.running = true;
    try {
      for (const item of importer.items) {
        if (item.status !== 'wait') continue;
        item.status = 'busy';
        updateCard(item);
        item.diag = { auto: autoOn, ocr: ocrSupported(), textChars: 0, error: '' };
        item.sha ??= await sha256(item.file).catch(() => '');
        try {
          let texts = [];
          if (item.kind === 'pdf') {
            const pdf = await readPdf(item.file);
            item.pages = pdf.pageCount;
            if (pdf.thumb) item.thumbUrl = URL.createObjectURL(pdf.thumb);
            if (pdf.text) item.diag.ocr = true;
            if (autoOn) texts = pdf.text ? [pdf.text] : ocrSupported() ? await readImages(pdf.images) : [];
          } else if (item.kind === 'image' && autoOn && ocrSupported()) {
            texts = await readImages(item.images ?? [item.file]);
          }
          item.diag.textChars = texts.join('').replace(/\s/g, '').length;
          item.result = texts.length ? analyzeTexts(texts, members()) : null;
          item.sig = item.diag.textChars >= 25 ? textSignature(texts) : null;
        } catch (err) {
          console.warn('Analyse', err);
          item.result = null;
          item.diag.error = /password|mot de passe/i.test(String(err?.message)) ? 'PDF protégé par un mot de passe' : 'fichier illisible ou abîmé';
        }
        item.dup = detectDuplicate(item);
        importDefaults(item);
        item.status = 'done';
        if (!importer.items.includes(item)) continue;
        updateCard(item);
      }
    } finally {
      importer.running = false;
    }
    if (importer.items.some((x) => x.status === 'wait')) process();
  };

  // Prépare (ou prépare à nouveau, après « Remplacer ») un élément d'import à partir d'un fichier.
  const setupItem = (item, file, extra = {}) => {
    if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl);
    const kind = file.type === 'application/pdf' || /\.pdf$/i.test(file.name) ? 'pdf' : file.type.startsWith('image/') ? 'image' : 'other';
    Object.assign(item, { file, kind, pages: extra.pages ?? 1, images: extra.images, fromScan: !!extra.fromScan, status: 'wait', result: null, diag: null, error: '', thumbUrl: '', sha: undefined, sig: null, dup: null });
    // Nouveau fichier : la case « Importer » n'est conservée que si vous l'aviez changée vous-même.
    item.fields = item.fields?.keepTouched ? { include: item.fields.include, keepTouched: true } : null;
    if (kind === 'image') item.thumbUrl = URL.createObjectURL(file);
    else if (extra.images?.[0]) item.thumbUrl = URL.createObjectURL(extra.images[0]);
    if (file.size > MAX_FILE_BYTES) {
      item.status = 'error';
      item.error = 'Plus de 25 Mo';
      item.fields = { include: false };
    } else if (kind === 'other' || (extra.fromScan && kind === 'pdf')) {
      // Word, Excel… : pas d'analyse. Scan multipage : on analyse ses images.
      if (kind === 'pdf') item.kind = 'image';
      else {
        // Word, Excel… : pas de lecture, mais le même fichier est quand même repéré.
        item.kind = 'other';
      }
    }
    return item;
  };

  const addFiles = (files, extra = {}) => {
    for (const file of files) {
      if (!file || !file.size) continue;
      importer.items.push(setupItem({ id: uid(), fields: null }, file, extra));
    }
    renderAll();
    process();
  };

  const replaceFile = (item, file, extra = {}) => {
    if (!file || !importer.items.includes(item)) return;
    setupItem(item, file, extra);
    updateCard(item);
    process();
  };

  document.getElementById('imp-files').addEventListener('change', (e) => {
    addFiles([...e.target.files]);
    e.target.value = '';
  });
  const drop = document.getElementById('drop');
  drop.addEventListener('dragover', (e) => {
    e.preventDefault();
    drop.classList.add('over');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    addFiles([...(e.dataTransfer?.files ?? [])]);
  });
  const scan = () =>
    openScanner({ toast, onDone: (r) => addFiles([r.file], { images: r.images, pages: r.pages, fromScan: true }) });
  document.getElementById('imp-scan').addEventListener('click', scan);
  document.getElementById('imp-vis').addEventListener('change', (e) => (importer.visibility = e.target.value));
  document.getElementById('imp-cancel').addEventListener('click', () => {
    const done = importer.saved;
    if (!confirm(`Annuler l’import ? Les documents de la liste ne seront pas enregistrés.${done ? ` Les ${done > 1 ? `${done} déjà enregistrés restent` : 'document déjà enregistré reste'} dans le coffre.` : ''}`)) return;
    for (const x of importer.items) if (x.thumbUrl) URL.revokeObjectURL(x.thumbUrl);
    importer.items = [];
    importer.decisions.clear();
    importer.newVehicles.clear();
    resetSession();
    renderAll();
    toast(done ? `Import arrêté : ${done} document${done > 1 ? 's' : ''} enregistré${done > 1 ? 's' : ''}, le reste abandonné.` : 'Import annulé : rien n’a été enregistré.');
  });

  const refresh = (items) => items.forEach(updateCard);

  list.addEventListener('click', (e) => {
    const go1 = e.target.closest('[data-imp-go]');
    if (go1) {
      importer.cursor += Number(go1.dataset.impGo);
      renderAll();
      document.getElementById('imp-list-wrap').scrollIntoView({ block: 'start' });
      return;
    }
    if (e.target.closest('[data-imp-all]')) return document.getElementById('imp-save').click();
    const one = e.target.closest('[data-imp-one]');
    if (one) {
      const item = itemOf(one);
      if (item) saveOne(item, one);
      return;
    }
    const viewBtn = e.target.closest('[data-imp-view]');
    if (viewBtn) {
      const item = itemOf(viewBtn);
      if (item) openImportViewer(item);
      return;
    }
    const person = e.target.closest('[data-imp-person]');
    if (person) {
      const item = itemOf(person);
      if (!item?.fields) return;
      item.fields.proposal = '';
      if (person.dataset.impPerson === 'add') item.fields.ownerId = NEW_PERSON;
      refresh([item, ...propagatePerson(item)]);
      if (person.dataset.impPerson === 'add') document.querySelector(`#imp-${item.id} [data-f="newRelation"]`)?.focus();
      return;
    }
    const act = e.target.closest('[data-imp-act]');
    if (act) {
      const item = itemOf(act);
      if (!item) return;
      if (act.dataset.impAct === 'retry') replaceFile(item, item.file, { images: item.fromScan ? item.images : undefined, pages: item.pages, fromScan: item.fromScan });
      if (act.dataset.impAct === 'rescan') openScanner({ toast, onDone: (r) => replaceFile(item, r.file, { images: r.images, pages: r.pages, fromScan: true }) });
      return;
    }
    const rm = e.target.closest('[data-imp-remove]');
    if (!rm) return;
    importer.items = importer.items.filter((x) => x.id !== rm.dataset.impRemove);
    renderAll();
  });
  list.addEventListener('change', (e) => {
    const item = itemOf(e.target);
    if (!item) return;
    if (e.target.matches('[data-imp-replace]')) return replaceFile(item, e.target.files?.[0]);
    if (e.target.matches('[data-imp-keep]')) {
      item.fields.include = e.target.checked;
      item.fields.keepTouched = true;
      return updateCard(item);
    }
    const field = e.target.dataset.f;
    if (!field || !item.fields) return;
    item.fields[field] = e.target.value;
    if (field === 'ownerId') item.fields.proposal = '';
    // Personne : le choix vaut pour les autres documents au même nom.
    const others = ['ownerId', 'newName', 'newRelation'].includes(field) ? propagatePerson(item) : [];
    // Le type peut changer d'espace (champs différents) ; « Nouvelle personne » affiche ses champs.
    if (field === 'type' || field === 'ownerId' || field === 'vehicleId') updateCard(item);
    refresh(others);
  });
  list.addEventListener('input', (e) => {
    const field = e.target.dataset.f;
    const item = itemOf(e.target);
    if (field && item?.fields) item.fields[field] = e.target.value;
  });

  function resetSession() {
    importer.saved = 0;
    importer.modules = new Set();
    importer.cursor = 0;
  }
  // Fin de l'import : vers l'espace des documents enregistrés.
  const finish = (extra = '') => {
    const n = importer.saved;
    const mods = importer.modules;
    importer.items = [];
    importer.decisions.clear();
    importer.newVehicles.clear();
    resetSession();
    toast(`${n} document${n > 1 ? 's enregistrés' : ' enregistré'}${extra}.`, 'success');
    go(mods.size === 1 ? `#/module/${[...mods][0]}` : '#/');
  };
  const missingPerson = (x) => !isHome(x.fields.type) && !isVehicle(x.fields.type) && x.fields.ownerId === NEW_PERSON && (!x.fields.newName.trim() || !x.fields.newRelation);
  const askPerson = (x) => {
    document.getElementById(`imp-${x.id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    toast(`« ${x.file.name} » : indiquez le nom et le lien de parenté de la personne concernée.`, 'error');
  };
  const saveItem = async (item) => {
    const prepared = item.fromScan
      ? { bytes: new Uint8Array(await item.file.arrayBuffer()), mime: item.file.type, name: item.file.name, sha: item.sha }
      : { ...(await prepareBytes(item.file)), sha: item.sha };
    const meta = await encryptAndStore(prepared);
    const f = item.fields;
    const home = isHome(f.type);
    const veh = isVehicle(f.type);
    const ownerId = home || veh ? adminId() : f.ownerId === NEW_PERSON ? await ensureMember(f.newName, f.newRelation) : f.ownerId;
    const km = veh ? Number(String(f.km ?? '').replace(/\D/g, '')) || null : null;
    const amount = veh ? parseAmount(f.amount) : null;
    let vehicleId = '';
    if (veh) {
      const info = { ...f.vehicleInfo, plate: (f.newPlate || f.vehicleInfo?.plate || '').replace(/\u200E/g, '').trim() };
      const sessionKey = norm(f.newVehicleName || '').trim() || '*';
      vehicleId =
        f.vehicleId !== NEW_VEHICLE && state.vehicles.has(f.vehicleId)
          ? f.vehicleId
          : findVehicle(info) ?? (state.vehicles.has(importer.newVehicles.get(sessionKey)) ? importer.newVehicles.get(sessionKey) : await createVehicle(info, f.newVehicleName));
      if (f.vehicleId === NEW_VEHICLE) {
        importer.newVehicles.set(sessionKey, vehicleId);
        if (f.driverId && !state.vehicles.get(vehicleId)?.driverId) await save({ ...state.vehicles.get(vehicleId), driverId: f.driverId });
      }
    }
    const health = isHealth(f.type);
    importer.modules.add(moduleOfType(f.type));
    await save({
      id: uid(),
      kind: 'doc',
      module: moduleOfType(f.type),
      createdAt: new Date().toISOString(),
      type: f.type,
      specialty: health ? f.specialty : '',
      ownerId,
      title: f.title.trim(),
      number: health ? '' : f.number.trim(),
      issuer: f.issuer.trim(),
      issueDate: f.issueDate,
      expiryDate: health ? '' : f.expiryDate,
      visibility: importer.visibility,
      notes: '',
      files: [meta],
      ...(item.sig && { sig: item.sig }),
      ...(home && { homeId: state.homes.has(f.homeId) ? f.homeId : await ensureHome() }),
      ...(veh && { vehicleId, extra: { ...(f.extra?.phone && { phone: f.extra.phone }), ...(km && { km }), ...(amount !== null && { amount }) } }),
    });
    if (veh) {
      await enrichVehicle(vehicleId, f.vehicleInfo, vehicleTypeOf(f.type)?.section === 'entretien' || f.type === 'visite_technique' ? km : null, f.issueDate);
      state.vehicleId = vehicleId;
    }
    importer.items = importer.items.filter((x) => x !== item);
    if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl);
    importer.saved++;
  };

  // Un seul document : il quitte la liste, les autres attendent.
  async function saveOne(item, btn) {
    if (item.status !== 'done' || !item.fields.include) return;
    if (missingPerson(item)) return askPerson(item);
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner tiny" aria-hidden="true"></span><span>Enregistrement…</span>';
    try {
      await saveItem(item);
    } catch (err) {
      console.error(err);
      toast(`Impossible d’enregistrer « ${item.file.name} ».`, 'error');
      return renderAll();
    }
    if (!importer.items.length) return finish();
    const left = importer.items.length;
    toast(`« ${item.file.name} » enregistré. Encore ${left} à valider.`, 'success');
    renderAll();
    if (!importer.step) document.getElementById('imp-list-wrap')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  document.getElementById('imp-save').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const ready = importer.items.filter((x) => x.status === 'done' && x.fields.include);
    if (!ready.length) return;
    const skipped = importer.items.length - ready.length;
    const missing = ready.find(missingPerson);
    if (missing) {
      if (importer.step) {
        importer.cursor = importer.items.indexOf(missing);
        renderAll();
      }
      return askPerson(missing);
    }
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner tiny" aria-hidden="true"></span><span>Chiffrement et enregistrement…</span>';
    try {
      for (const item of ready) await saveItem(item);
      // Les documents décochés sont abandonnés : l'import est terminé.
      finish(skipped ? ` · ${skipped} non importé${skipped > 1 ? 's' : ''}` : '');
    } catch (err) {
      console.error(err);
      toast("Impossible d'enregistrer ces documents.", 'error');
      renderAll();
    }
  });

  // Mode « un par un »
  for (const b of document.querySelectorAll('[data-imp-mode]'))
    b.addEventListener('click', () => {
      importer.step = b.dataset.impMode === 'step';
      renderAll();
      document.getElementById('imp-list-wrap').scrollIntoView({ block: 'start' });
    });
  document.getElementById('imp-next').addEventListener('click', async (e) => {
    const item = current();
    if (!item || item.status !== 'done') return;
    if (item.fields.include) return saveOne(item, e.currentTarget);
    // Laissé de côté : on passe au suivant ; au dernier, l'import se termine.
    if (importer.cursor < importer.items.length - 1) {
      importer.cursor++;
      return renderAll();
    }
    const kept = importer.items.filter((x) => x.status === 'done' && x.fields.include);
    if (kept.length) {
      importer.cursor = importer.items.indexOf(kept[0]);
      renderAll();
      return toast(`Il reste ${kept.length} document${kept.length > 1 ? 's' : ''} à enregistrer.`);
    }
    if (importer.saved) return finish(` · ${importer.items.length} non importé${importer.items.length > 1 ? 's' : ''}`);
    toast('Aucun document à enregistrer.');
  });
  document.getElementById('imp-drop').addEventListener('click', () => {
    const item = current();
    if (!item) return;
    if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl);
    importer.items = importer.items.filter((x) => x !== item);
    if (!importer.items.length && importer.saved) return finish();
    renderAll();
  });

  renderAll();
  if (params?.get('scan') === '1') {
    history.replaceState(null, '', '#/import');
    setTimeout(scan, 0);
  }
}

// ---------- Espace Maison ----------
// Wi-Fi (code QR), codes d'accès, compteurs et abonnements, appareils et garanties,
// contacts et documents du logement. Chaque élément est un document chiffré comme les
// autres (module « maison »), rattaché à un logement ; ses informations propres sont dans « extra ».

const HOME_ICONS = { wifi: 'wifi', codes: 'key', compteurs: 'bolt', appareils: 'plug', contacts: 'phone', documents: 'file' };
const homeIcon = (type) => ICON[HOME_ICONS[homeTypeOf(type)?.section] ?? 'home'];
const codeKindLabel = (id) => CODE_KINDS.find((k) => k.id === id)?.label ?? '';
const energyOf = (id) => ENERGIES.find((e) => e.id === id);
const MASK = '•••••••';

// Textes cherchables (jamais les mots de passe ni les codes).
function homeSearchText(doc) {
  if (doc.module !== 'maison') return [];
  const x = doc.extra ?? {};
  return [x.ssid, x.model, x.trade, x.phone, x.email, x.meter, codeKindLabel(x.codeKind), energyOf(x.energy)?.label, homeName(homeOf(doc))];
}

// Ligne de détail d'une carte Maison.
function homeLine(doc) {
  const x = doc.extra ?? {};
  switch (doc.type) {
    case 'wifi':
      return [x.security === 'nopass' ? 'Sans mot de passe' : 'Wi-Fi', groupName(doc.visibility)];
    case 'code':
      return [codeKindLabel(x.codeKind), MASK];
    case 'compteur':
      return [energyOf(x.energy)?.label, doc.issuer];
    case 'abonnement':
      return [doc.issuer, x.phone];
    case 'appareil':
      return [x.model, doc.expiryDate ? '' : formatDateFR(doc.issueDate) && `Acheté le ${formatDateFR(doc.issueDate)}`];
    case 'artisan':
      return [x.trade, x.phone];
    default:
      return [typeLabel(doc.type), formatDateFR(doc.issueDate)];
  }
}

function homeCard(doc, { withHome = false } = {}) {
  const line = [...homeLine(doc), withHome ? homeName(homeOf(doc)) : ''].filter(Boolean);
  const qr = doc.type === 'wifi' && doc.extra?.ssid ? `<button type="button" class="btn small home-qr-btn" data-qr="${esc(doc.id)}">${ICON.qr}<span>Code QR</span></button>` : '';
  const badgeHtml = doc.expiryDate ? badge(docStatus(doc)) : '';
  return `<div class="card doc-card home-card">
    <a class="home-link" href="#/doc/${esc(doc.id)}"><span class="doc-icon">${homeIcon(doc.type)}</span>
      <span class="doc-main"><strong>${esc(docTitle(doc))}</strong><small>${line.map(esc).join(' · ')}</small></span></a>
    ${badgeHtml}${qr}
  </div>`;
}

function homeTitle(type, x, title) {
  if (title) return title;
  if (type === 'wifi') return x.ssid || 'Wi-Fi';
  if (type === 'code') return codeKindLabel(x.codeKind) || 'Code';
  if (type === 'compteur') return energyOf(x.energy)?.label ?? 'Compteur';
  return '';
}

// Code QR du Wi-Fi en plein écran : un invité le scanne avec l'appareil photo de son téléphone.
async function showWifiQr(doc) {
  const x = doc.extra ?? {};
  const svgCode = await qrSvg(wifiString(x), { label: `Code QR du Wi-Fi ${x.ssid}` });
  const box = document.createElement('div');
  box.className = 'qr-view';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', 'Code QR du Wi-Fi');
  box.innerHTML = `<div class="qr-card">
      <p class="qr-kicker">${ICON.wifi}<span>Wi-Fi</span></p>
      <div class="qr-code">${svgCode}</div>
      <p class="qr-help">Scannez avec l’appareil photo du téléphone pour vous connecter.</p>
      <dl class="qr-facts"><dt>Réseau</dt><dd>${esc(x.ssid)}</dd>${x.password ? `<dt>Mot de passe</dt><dd class="qr-pw">${esc(x.password)}</dd>` : ''}</dl>
      <button type="button" class="btn primary big" data-qr-close>Fermer</button>
    </div>`;
  document.body.append(box);
  document.body.classList.add('no-scroll');
  const close = () => {
    box.remove();
    document.body.classList.remove('no-scroll');
    removeEventListener('hashchange', close);
  };
  box.addEventListener('click', (e) => {
    if (e.target === box || e.target.closest('[data-qr-close]')) close();
  });
  addEventListener('hashchange', close);
  box.querySelector('[data-qr-close]').focus();
}

async function copyText(text, what) {
  try {
    await navigator.clipboard.writeText(text);
    toast(`${what} copié.`, 'success');
  } catch {
    toast('Copie impossible sur ce navigateur : affichez-le et recopiez-le.', 'error');
  }
}

function viewMaison() {
  if (!state.homes.size) {
    ensureHome().then(render);
    return;
  }
  const list = homes();
  const home = list.find((h) => h.id === state.homeId) ?? list[0];
  state.homeId = home.id;
  const items = [...state.docs.values()].filter((d) => d.module === 'maison' && homeOf(d) === home.id);
  const add = (type, icon, label) => `<a class="home-add" href="#/maison/new?type=${type}&home=${esc(home.id)}">${ICON[icon]}<span>${label}</span></a>`;
  const chips =
    list.length > 1
      ? `<div class="chips" role="group" aria-label="Logement">${list
          .map((h) => `<button type="button" class="chip ${h.id === home.id ? 'on' : ''}" data-home="${esc(h.id)}" aria-pressed="${h.id === home.id}">${esc(h.name)}</button>`)
          .join('')}</div>`
      : '';
  const sections = HOME_SECTIONS.map((sec) => {
    const docs = items
      .filter((d) => homeTypeOf(d.type)?.section === sec.id)
      .sort((a, b) => docTitle(a).localeCompare(docTitle(b), 'fr'));
    return docs.length ? `<section><h2>${esc(sec.label)} <span class="count-pill">${docs.length}</span></h2><div class="list">${docs.map((d) => homeCard(d)).join('')}</div></section>` : '';
  }).join('');
  shell(
    'Maison',
    `
    ${chips}
    <div class="home-head">
      <div><strong>${esc(home.name)}</strong>${home.address ? `<small>${esc(home.address)}</small>` : ''}</div>
      <a class="btn small" href="#/maison/logements">${list.length > 1 ? 'Gérer les logements' : 'Renommer, ajouter un logement'}</a>
    </div>
    <section>
      <h2>Ajouter</h2>
      <div class="home-adds">
        ${add('wifi', 'wifi', 'Wi-Fi')}
        ${add('code', 'key', 'Code d’accès')}
        ${add('compteur', 'bolt', 'Compteur')}
        ${add('abonnement', 'phone', 'Abonnement')}
        ${add('appareil', 'plug', 'Appareil')}
        ${add('artisan', 'users', 'Contact')}
      </div>
      <p class="manual-link left"><a href="#/import">Importer un document du logement</a> (bail, titre de propriété, assurance, taxe foncière…) · <a href="#/maison/new?type=maison_autre&home=${esc(home.id)}">le saisir à la main</a></p>
    </section>
    ${sections || `<div class="empty-state"><p>Rien d’enregistré pour « ${esc(home.name)} ».</p><p class="muted">Commencez par le Wi-Fi : scannez l’étiquette de la box, puis montrez le code QR à vos invités. Les codes d’accès sont réservés aux parents.</p></div>`}
  `,
    { back: '#/' },
  );
  app.querySelector('.chips')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-home]');
    if (!b) return;
    state.homeId = b.dataset.home;
    render();
  });
  // .content est recréé à chaque affichage : pas d'écouteurs en double.
  app.querySelector('.content').addEventListener('click', (e) => {
    const b = e.target.closest('[data-qr]');
    if (b) showWifiQr(state.docs.get(b.dataset.qr));
  });
}

function viewHomes() {
  const list = homes();
  const count = (id) => [...state.docs.values()].filter((d) => d.module === 'maison' && homeOf(d) === id).length;
  shell(
    'Logements',
    `
    <p class="muted">Résidence principale, maison de vacances, logement loué… Chaque élément de l’espace Maison est rattaché à un logement.</p>
    ${list
      .map(
        (h) => `<form class="form card home-form" data-id="${esc(h.id)}">
      <label>Nom<input name="name" required maxlength="50" value="${esc(h.name)}"></label>
      <label>Adresse (facultatif)<input name="address" maxlength="120" value="${esc(h.address)}" autocomplete="street-address"></label>
      <p class="hint">${count(h.id)} élément${count(h.id) > 1 ? 's' : ''}</p>
      <div class="actions"><button class="btn primary small" type="submit">Enregistrer</button>${list.length > 1 ? `<button class="btn danger small" type="button" data-del-home="${esc(h.id)}">Supprimer</button>` : ''}</div>
    </form>`,
      )
      .join('')}
    <form class="form card home-form" data-id="">
      <h2>Ajouter un logement</h2>
      <label>Nom<input name="name" required maxlength="50" placeholder="Ex. : Maison de vacances"></label>
      <label>Adresse (facultatif)<input name="address" maxlength="120" autocomplete="street-address"></label>
      <div class="actions"><button class="btn primary" type="submit">${ICON.plus}<span>Ajouter le logement</span></button></div>
    </form>
  `,
    { back: '#/module/maison' },
  );
  const content = app.querySelector('.content');
  content.addEventListener('submit', async (e) => {
    const form = e.target.closest('.home-form');
    if (!form) return;
    e.preventDefault();
    const f = new FormData(form);
    const old = state.homes.get(form.dataset.id);
    const h = old ? { ...old } : { id: uid(), kind: 'home', createdAt: new Date().toISOString() };
    h.name = f.get('name').trim();
    h.address = f.get('address').trim();
    await save(h);
    if (!old) state.homeId = h.id;
    toast(old ? 'Logement enregistré.' : `« ${h.name} » ajouté.`, 'success');
    go(old ? '#/maison/logements' : '#/module/maison');
  });
  content.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-del-home]');
    if (!b) return;
    const h = state.homes.get(b.dataset.delHome);
    const n = count(h.id);
    if (n) return toast(`« ${h.name} » contient ${n} élément${n > 1 ? 's' : ''} : supprimez-les ou rattachez-les à un autre logement d’abord.`, 'error');
    if (!confirm(`Supprimer le logement « ${h.name} » ?`)) return;
    await remove(h);
    if (state.homeId === h.id) state.homeId = '';
    toast('Logement supprimé.');
    render();
  });
}

// Champs propres à chaque type d'élément.
function homeFields(d) {
  const x = d.extra;
  const v = (k) => esc(x[k] ?? '');
  const opt = (list, sel) => list.map((o) => `<option value="${esc(o.id)}" ${o.id === sel ? 'selected' : ''}>${esc(o.label)}</option>`).join('');
  const titleField = (label, ph, req = false) => `<label>${label}<input name="title" maxlength="80" value="${esc(d.title)}" placeholder="${esc(ph)}" ${req ? 'required' : ''}></label>`;
  const date = (name, label) => `<label>${label}<input name="${name}" type="date" value="${esc(d[name])}"></label>`;
  const text = (name, label, ph = '', extra = '') => `<label>${label}<input name="${name}" value="${esc(d[name])}" maxlength="80" placeholder="${esc(ph)}" ${extra}></label>`;
  const xtext = (name, label, ph = '', extra = '') => `<label>${label}<input name="x-${name}" value="${v(name)}" maxlength="80" placeholder="${esc(ph)}" ${extra}></label>`;
  switch (d.type) {
    case 'wifi':
      return `<div class="wifi-scan">
          <p>${ICON.qr}<span>Le plus simple : photographiez le code QR collé sous la box (ou sur sa carte). Le nom du réseau et le mot de passe seront remplis tout seuls.</span></p>
          <div class="wifi-scan-actions">
            <label class="btn primary file-btn">${ICON.camera}<span>Scanner l’étiquette de la box</span><input type="file" accept="image/*" capture="environment" data-wifi-scan aria-label="Scanner l’étiquette de la box"></label>
            <label class="btn small file-btn">Choisir une photo<input type="file" accept="image/*" data-wifi-scan aria-label="Choisir une photo de l’étiquette"></label>
          </div>
          <p class="wifi-scan-msg" role="status" hidden></p>
        </div>
        ${xtext('ssid', 'Nom du réseau (SSID)', 'Ex. : Livebox-1A2B', 'required autocapitalize="off" autocorrect="off" spellcheck="false"')}
        <label>Mot de passe Wi-Fi<input name="x-password" type="password" value="${v('password')}" maxlength="63" autocomplete="off"></label>
        <label>Sécurité<select name="x-security">${opt(Object.entries(SECURITY_LABELS).map(([id, label]) => ({ id, label })), x.security ?? 'WPA')}</select></label>
        <label class="check"><input type="checkbox" name="x-hidden" ${x.hidden ? 'checked' : ''}> Réseau masqué (n’apparaît pas dans la liste)</label>
        ${titleField('Nom affiché (facultatif)', 'Ex. : Wi-Fi invités')}`;
    case 'code':
      return `<label>Type de code<select name="x-codeKind">${opt(CODE_KINDS, x.codeKind ?? 'digicode')}</select></label>
        <label>Code<input name="x-code" type="password" value="${v('code')}" maxlength="40" autocomplete="off" required></label>
        ${titleField('Où ? (facultatif)', 'Ex. : Porte du hall B')}`;
    case 'compteur': {
      const en = energyOf(x.energy ?? 'electricite');
      return `<label>Énergie<select name="x-energy">${opt(ENERGIES, en.id)}</select></label>
        ${text('issuer', 'Fournisseur', 'Ex. : EDF, Engie, Veolia')}
        ${text('number', 'N° de contrat ou de client', '', 'autocomplete="off"')}
        ${xtext('meter', en.meter, '', 'autocomplete="off" inputmode="text"')}
        ${xtext('phone', 'Service client (téléphone)', '', 'type="tel" autocomplete="off"')}
        ${titleField('Intitulé (facultatif)', `Ex. : ${en.label} – ${homeName(d.homeId)}`)}`;
    }
    case 'abonnement':
      return `${titleField('Abonnement', 'Ex. : Box internet, forfait mobile', true)}
        ${text('issuer', 'Opérateur ou fournisseur', 'Ex. : Orange, Free, SFR')}
        ${text('number', 'N° client ou de ligne', '', 'autocomplete="off"')}
        ${xtext('phone', 'Service client (téléphone)', '', 'type="tel" autocomplete="off"')}
        ${date('expiryDate', 'Fin d’engagement (facultatif)')}`;
    case 'appareil':
      return `${titleField('Appareil', 'Ex. : Lave-linge, réfrigérateur, chaudière', true)}
        ${xtext('model', 'Marque et modèle', 'Ex. : Bosch WAN28')}
        ${text('number', 'N° de série (facultatif)', '', 'autocomplete="off"')}
        ${text('issuer', 'Acheté chez (facultatif)', 'Ex. : Darty')}
        ${date('issueDate', 'Date d’achat')}
        <div class="warranty">${date('expiryDate', 'Fin de garantie')}<button type="button" class="btn small" data-warranty="2">+2 ans après l’achat</button></div>
        <p class="hint">Gardez la facture : ajoutez-en la photo après l’enregistrement. L’app vous préviendra avant la fin de la garantie.</p>`;
    case 'artisan':
      return `${titleField('Nom', 'Ex. : Plomberie Martin, syndic Foncia', true)}
        ${xtext('trade', 'Métier ou rôle', 'Ex. : Plombier, électricien, gardien')}
        ${xtext('phone', 'Téléphone', '', 'type="tel" autocomplete="off"')}
        ${xtext('email', 'E-mail (facultatif)', '', 'type="email" autocomplete="off"')}`;
    default:
      return `${titleField('Intitulé (facultatif)', typeLabel(d.type))}
        ${text('issuer', 'Organisme, notaire, bailleur… (facultatif)')}
        ${text('number', 'Référence (facultatif)', '', 'autocomplete="off"')}
        ${date('issueDate', 'Date du document')}
        ${date('expiryDate', 'Échéance (facultatif)')}
        <p class="hint">Ajoutez la photo ou le PDF après l’enregistrement, ou passez par « Importer ».</p>`;
  }
}

function viewHomeForm(id, params) {
  const existing = id ? state.docs.get(id) : null;
  if (id && (!existing || existing.module !== 'maison')) return go('#/module/maison');
  if (!state.homes.size) {
    ensureHome().then(render);
    return;
  }
  const type0 = existing?.type ?? (homeTypeOf(params.get('type')) ? params.get('type') : 'wifi');
  const d = existing
    ? { ...existing, extra: { ...(existing.extra ?? {}) } }
    : {
        type: type0,
        homeId: state.homes.has(params.get('home')) ? params.get('home') : state.homeId || homes()[0].id,
        title: '',
        number: '',
        issuer: '',
        issueDate: '',
        expiryDate: '',
        notes: '',
        visibility: type0 === 'wifi' ? GROUP_IDS.all : GROUP_IDS.parents,
        extra: type0 === 'wifi' ? { security: 'WPA' } : {},
      };
  let visTouched = !!existing;
  shell(
    existing ? `Modifier « ${docTitle(existing)} »` : `Ajouter : ${homeTypeOf(d.type).label.replace(/ \(.*\)$/, '')}`,
    `
    <form id="home-item-form" class="form card" novalidate>
      <label>Type<select name="type">${HOME_TYPES.map((t) => `<option value="${t.id}" ${t.id === d.type ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}</select></label>
      ${state.homes.size > 1 ? `<label>Logement<select name="homeId">${homes().map((h) => `<option value="${esc(h.id)}" ${h.id === d.homeId ? 'selected' : ''}>${esc(h.name)}</option>`).join('')}</select></label>` : ''}
      <div id="home-fields" class="form-group"></div>
      <label>Visible par<select name="visibility">${groups().map((g) => `<option value="${esc(g.id)}" ${g.id === d.visibility ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select></label>
      <p class="hint" id="vis-hint"></p>
      <label>Notes<textarea name="notes" rows="3" maxlength="1000">${esc(d.notes)}</textarea></label>
      <div class="actions"><button class="btn primary" type="submit">Enregistrer</button></div>
    </form>
  `,
    { back: existing ? `#/doc/${esc(existing.id)}` : '#/module/maison' },
  );
  const form = document.getElementById('home-item-form');
  const box = document.getElementById('home-fields');
  const visHint = () => {
    document.getElementById('vis-hint').textContent =
      d.type === 'wifi' ? 'Le Wi-Fi est en général partagé avec tout le foyer.' : d.type === 'code' ? 'Conseil : réservez les codes aux parents.' : '';
  };
  // Les valeurs saisies sont gardées quand on change de type.
  const collect = () => {
    for (const el of box.querySelectorAll('input, select, textarea')) {
      if (!el.name || el.type === 'file') continue;
      const val = el.type === 'checkbox' ? el.checked : el.value;
      if (el.name.startsWith('x-')) d.extra[el.name.slice(2)] = val;
      else d[el.name] = val;
    }
  };
  const draw = () => {
    box.innerHTML = homeFields(d);
    addPasswordToggles(box);
    visHint();
  };
  draw();
  form.elements.type.addEventListener('change', (e) => {
    collect();
    d.type = e.target.value;
    if (!visTouched) {
      d.visibility = d.type === 'wifi' ? GROUP_IDS.all : GROUP_IDS.parents;
      form.elements.visibility.value = d.visibility;
    }
    draw();
  });
  form.elements.homeId?.addEventListener('change', (e) => (d.homeId = e.target.value));
  form.elements.visibility.addEventListener('change', (e) => {
    visTouched = true;
    d.visibility = e.target.value;
  });
  box.addEventListener('change', (e) => {
    if (e.target.name === 'x-energy') {
      collect();
      draw();
    }
    if (e.target.matches('[data-wifi-scan]')) readWifiLabel(e.target.files?.[0], e.target);
  });
  box.addEventListener('click', (e) => {
    const w = e.target.closest('[data-warranty]');
    if (!w) return;
    const buy = form.elements.issueDate.value;
    if (!buy) return toast('Indiquez d’abord la date d’achat.', 'error');
    const t = new Date(`${buy}T12:00:00`);
    t.setFullYear(t.getFullYear() + Number(w.dataset.warranty));
    form.elements.expiryDate.value = t.toISOString().slice(0, 10);
  });

  // Étiquette de la box : code QR, sinon lecture du texte (« SSID : … », « Clé : … »).
  async function readWifiLabel(file, input) {
    if (!file) return;
    // Le message est recherché à chaque fois : les champs sont redessinés après la lecture.
    const say = (text, cls) => {
      const msg = box.querySelector('.wifi-scan-msg');
      msg.hidden = false;
      msg.className = `wifi-scan-msg ${cls}`;
      msg.innerHTML = text;
    };
    say('<span class="spinner tiny" aria-hidden="true"></span> Lecture de l’étiquette…', '');
    let net = null;
    let other = '';
    let viaText = false;
    try {
      const raw = await decodeQrFromImage(file);
      net = parseWifi(raw);
      if (raw && !net) other = raw;
      if (!net && !other && ocrSupported()) {
        const texts = await readImages([file]);
        net = parseWifiLabel(texts.join('\n'));
        viaText = !!net;
      }
    } catch (err) {
      console.warn('Étiquette Wi-Fi', err);
    }
    input.value = '';
    if (!net) {
      return say(
        other
          ? `Ce code QR n’est pas un code Wi-Fi (${esc(other.slice(0, 60))}). Cherchez celui de l’étiquette « Wi-Fi », ou saisissez les informations.`
          : 'Aucun code QR lisible sur cette photo. Rapprochez-vous de l’étiquette (bien nette, sans reflet), ou recopiez le nom du réseau et la clé notés à côté.',
        'bad',
      );
    }
    collect();
    Object.assign(d.extra, net);
    if (!d.title && !existing) d.title = '';
    draw();
    say(
      viaText
        ? `Lu dans le texte de l’étiquette : réseau « ${esc(net.ssid)} ». <strong>Vérifiez chaque caractère du mot de passe</strong> (0 et O, 1 et l se ressemblent).`
        : `Réseau « ${esc(net.ssid)} » lu sur le code QR${net.password ? ', mot de passe compris' : ''}. Vérifiez, puis enregistrez.`,
      viaText ? 'warn' : 'ok',
    );
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    collect();
    const x = d.extra;
    for (const k of Object.keys(x)) if (typeof x[k] === 'string') x[k] = x[k].trim();
    const problem =
      d.type === 'wifi' && !x.ssid
        ? 'Indiquez le nom du réseau Wi-Fi, ou scannez l’étiquette de la box.'
        : d.type === 'code' && !x.code
          ? 'Indiquez le code.'
          : ['appareil', 'abonnement'].includes(d.type) && !d.title.trim()
            ? 'Indiquez de quoi il s’agit (ex. : Lave-linge).'
            : d.type === 'artisan' && !d.title.trim() && !x.phone
              ? 'Indiquez au moins un nom ou un téléphone.'
              : '';
    if (problem) return toast(problem, 'error');
    if (d.type === 'wifi' && x.security !== 'nopass' && !x.password) x.security = 'nopass';
    // On ne garde que les informations du type choisi.
    const KEEP = { wifi: ['ssid', 'password', 'security', 'hidden'], code: ['codeKind', 'code'], compteur: ['energy', 'meter', 'phone'], abonnement: ['phone'], appareil: ['model'], artisan: ['trade', 'phone', 'email'] };
    const extra = Object.fromEntries((KEEP[d.type] ?? []).filter((k) => x[k] !== undefined && x[k] !== '').map((k) => [k, x[k]]));
    if (d.type === 'compteur') extra.energy ??= 'electricite';
    if (d.type === 'code') extra.codeKind ??= 'digicode';
    const doc = {
      ...(existing ?? { id: uid(), kind: 'doc', createdAt: new Date().toISOString(), files: [] }),
      module: 'maison',
      type: d.type,
      homeId: d.homeId,
      ownerId: existing?.ownerId ?? adminId(),
      specialty: '',
      title: homeTitle(d.type, extra, (d.title ?? '').trim()),
      number: (d.number ?? '').trim(),
      issuer: (d.issuer ?? '').trim(),
      issueDate: d.issueDate ?? '',
      expiryDate: d.expiryDate ?? '',
      visibility: d.visibility,
      notes: form.elements.notes.value.trim(),
      extra,
    };
    await save(doc);
    state.homeId = doc.homeId;
    toast('Enregistré.', 'success');
    go(`#/doc/${doc.id}`);
  });
}

function viewHomeItem(id) {
  const doc = state.docs.get(id);
  const x = doc.extra ?? {};
  const row = (label, value) => (value ? `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>` : '');
  const secret = (label, key, value) =>
    value
      ? `<dt>${esc(label)}</dt><dd class="secret"><span class="secret-value" data-secret="${key}">${MASK}</span>
        <button type="button" class="icon-btn" data-reveal="${key}" aria-label="Afficher ${esc(label.toLowerCase())}" aria-pressed="false">${ICON.eye}</button>
        <button type="button" class="icon-btn" data-copy="${key}" aria-label="Copier ${esc(label.toLowerCase())}">${ICON.copy}</button></dd>`
      : '';
  const tel = (label, n) => (n ? `<dt>${esc(label)}</dt><dd><a href="tel:${esc(n.replace(/[^\d+]/g, ''))}">${ICON.phone}<span>${esc(n)}</span></a></dd>` : '');
  const secrets = { password: x.password, code: x.code };
  const isDocType = homeTypeOf(doc.type)?.section === 'documents';
  let rows = '';
  switch (doc.type) {
    case 'wifi':
      rows = `${row('Nom du réseau', x.ssid)}${secret('Mot de passe', 'password', x.password)}${row('Sécurité', SECURITY_LABELS[x.security ?? 'WPA'])}${row('Réseau masqué', x.hidden ? 'Oui' : '')}`;
      break;
    case 'code':
      rows = `${row('Type de code', codeKindLabel(x.codeKind))}${secret('Code', 'code', x.code)}`;
      break;
    case 'compteur':
      rows = `${row('Énergie', energyOf(x.energy)?.label)}${row('Fournisseur', doc.issuer)}${row('N° de contrat ou de client', doc.number)}${row(energyOf(x.energy)?.meter ?? 'N° de compteur', x.meter)}${tel('Service client', x.phone)}`;
      break;
    case 'abonnement':
      rows = `${row('Opérateur ou fournisseur', doc.issuer)}${row('N° client ou de ligne', doc.number)}${tel('Service client', x.phone)}${row('Fin d’engagement', formatDateFR(doc.expiryDate))}`;
      break;
    case 'appareil':
      rows = `${row('Marque et modèle', x.model)}${row('N° de série', doc.number)}${row('Acheté chez', doc.issuer)}${row('Date d’achat', formatDateFR(doc.issueDate))}${row('Fin de garantie', formatDateFR(doc.expiryDate))}`;
      break;
    case 'artisan':
      rows = `${row('Métier ou rôle', x.trade)}${tel('Téléphone', x.phone)}${x.email ? `<dt>E-mail</dt><dd><a href="mailto:${esc(x.email)}">${ICON.mail}<span>${esc(x.email)}</span></a></dd>` : ''}`;
      break;
    default:
      rows = `${row('Organisme', doc.issuer)}${row('Référence', doc.number)}${row('Date du document', formatDateFR(doc.issueDate))}${row('Échéance', formatDateFR(doc.expiryDate))}`;
  }
  shell(
    docTitle(doc),
    `
    <div class="card detail">
      <div class="detail-head"><span class="doc-icon">${homeIcon(doc.type)}</span><div><strong>${esc(homeName(homeOf(doc)))}</strong><small>${esc(typeLabel(doc.type))}</small></div>${doc.expiryDate ? badge(docStatus(doc)) : ''}</div>
      ${doc.type === 'wifi' && x.ssid ? `<button type="button" class="btn primary big" data-qr="${esc(doc.id)}">${ICON.qr}<span>Afficher le code QR</span></button><p class="hint center">Vos invités le scannent avec l’appareil photo pour se connecter, sans rien recopier.</p>` : ''}
      <dl>
        ${rows}
        ${row('Visible par', groupName(doc.visibility))}
        ${row('Notes', doc.notes)}
      </dl>
    </div>
    <section>
      <div class="section-head">
        <h2>${isDocType ? 'Fichiers' : 'Photos et fichiers'}${doc.files?.length ? ` <span class="count-pill">${doc.files.length}</span>` : ''}</h2>
        <label class="btn small file-btn">${ICON.plus}<span>Ajouter</span><input type="file" id="add-files" accept="${FILE_ACCEPT}" multiple aria-label="Ajouter des photos ou des fichiers"></label>
      </div>
      <div class="files" id="files">${doc.files?.length ? doc.files.map((f) => `<div class="file-slot" data-file="${esc(f.id)}"><span class="muted">Déchiffrement…</span></div>`).join('') : `<p class="empty">${doc.type === 'appareil' ? 'Ajoutez la photo de la facture et de la plaque signalétique (modèle, n° de série).' : doc.type === 'compteur' ? 'Ajoutez une photo du compteur ou de la dernière facture.' : 'Aucun fichier.'}</p>`}</div>
      <div id="all-files-action"></div>
    </section>
    <div class="actions">
      <a class="btn primary" href="#/maison/${esc(doc.id)}/edit">Modifier</a>
      <button class="btn danger" data-action="delete-doc" data-id="${esc(doc.id)}">Supprimer</button>
    </div>
  `,
    { back: '#/module/maison' },
  );
  app.querySelector('.detail').addEventListener('click', (e) => {
    const q = e.target.closest('[data-qr]');
    if (q) return showWifiQr(doc);
    const r = e.target.closest('[data-reveal]');
    if (r) {
      const span = app.querySelector(`[data-secret="${r.dataset.reveal}"]`);
      const shown = r.getAttribute('aria-pressed') === 'true';
      span.textContent = shown ? MASK : secrets[r.dataset.reveal];
      r.setAttribute('aria-pressed', String(!shown));
      r.innerHTML = shown ? ICON.eye : ICON.eyeOff;
      return;
    }
    const c = e.target.closest('[data-copy]');
    if (c) copyText(secrets[c.dataset.copy], c.dataset.copy === 'code' ? 'Code' : 'Mot de passe');
  });
  document.getElementById('add-files').addEventListener('change', (e) => addFilesToDoc(doc, [...e.target.files]));
  renderFiles(doc);
}

// ---------- Espace Véhicules ----------
// Plusieurs véhicules (fiche : marque, modèle, immatriculation, châssis…). Chaque document
// (carte grise, assurance, vignette, visite technique, entretien…) est rattaché à un véhicule ;
// ses informations propres (kilométrage, montant…) sont dans « extra ».

const fuelLabel = (id) => FUELS.find((x) => x.id === id)?.label ?? '';
const categoryLabel = (id) => CATEGORIES.find((x) => x.id === id)?.label ?? '';
const vehicleDocs = (vid) => [...state.docs.values()].filter((d) => d.module === 'vehicules' && vehicleOf(d) === vid);
const isService = (type) => vehicleTypeOf(type)?.section === 'entretien';
const VEH_ICONS = { papiers: 'file', entretien: 'wrench', contrats: 'file' };
const vehicleIcon = (type) => ICON[VEH_ICONS[vehicleTypeOf(type)?.section] ?? 'car'];
const PAPER_SHORT = { assurance_auto: 'Assurance', vignette: 'Vignette', visite_technique: 'Visite technique', carte_grise: 'Carte grise' };

function vehicleSearchText(doc) {
  if (doc.module !== 'vehicules') return [];
  const v = state.vehicles.get(vehicleOf(doc)) ?? {};
  return [v.name, v.plate, v.brand, v.model, 'vehicule voiture auto'];
}

function vehicleLine(doc) {
  const x = doc.extra ?? {};
  if (isService(doc.type)) return [formatDateFR(doc.issueDate), formatKm(x.km), formatAmount(x.amount)];
  if (doc.type === 'vignette' && x.amount) return [formatAmount(x.amount)];
  return [doc.issuer, doc.expiryDate ? `Jusqu’au ${formatDateFR(doc.expiryDate)}` : formatDateFR(doc.issueDate)];
}

function vehicleCard(doc, { withVehicle = false } = {}) {
  const line = [...vehicleLine(doc), withVehicle ? vehicleName(vehicleOf(doc)) : ''].filter(Boolean);
  const nextKm = doc.extra?.nextKm ? `<small class="veh-next">Prochain entretien à ${esc(formatKm(doc.extra.nextKm))}</small>` : '';
  return `<a class="card doc-card" href="#/doc/${esc(doc.id)}">
    <span class="doc-icon">${vehicleIcon(doc.type)}</span>
    <span class="doc-main"><strong>${esc(docTitle(doc))}</strong><small>${line.map(esc).join(' · ')}</small>${nextKm}</span>
    ${doc.expiryDate ? badge(docStatus(doc)) : ''}
  </a>`;
}

// Le plus récent de chaque papier (échéance la plus lointaine, sinon date la plus récente).
function latestPaper(vid, type) {
  return vehicleDocs(vid)
    .filter((d) => d.type === type)
    .sort((a, b) => (b.expiryDate || '').localeCompare(a.expiryDate || '') || (b.issueDate || '').localeCompare(a.issueDate || ''))[0];
}

function vehicleFacts(v) {
  const row = (label, value) => (value ? `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>` : '');
  const driver = state.members.has(v.driverId) ? memberName(v.driverId) : '';
  return `${row('Catégorie', categoryLabel(v.category))}${row('Marque', v.brand)}${row('Modèle', v.model)}${row('Immatriculation', plateText(v.plate))}${row('N° de châssis (VIN)', v.vin)}${row('Carburant', fuelLabel(v.fuel))}${row('Puissance fiscale', v.fiscalPower ? `${v.fiscalPower} CV` : '')}${row('Nombre de places', v.seats)}${row('Première mise en circulation', formatDateFR(v.firstReg))}${row('Couleur', v.color)}${row('Dimension des pneus', v.tyres)}${row('Kilométrage', v.mileage ? `${formatKm(v.mileage)}${v.mileageDate ? ` (au ${formatDateFR(v.mileageDate)})` : ''}` : '')}${row('Conducteur principal', driver)}${row('Notes', v.notes)}`;
}

function viewVehicules() {
  const list = vehicles();
  if (!list.length) {
    shell(
      'Véhicules',
      `<div class="empty-state veh-empty">
        <span class="veh-empty-icon">${ICON.car}</span>
        <p>Ajoutez votre premier véhicule.</p>
        <p class="muted">Photographiez la carte grise : marque, modèle, immatriculation, n° de châssis, carburant et puissance sont remplis tout seuls. Ensuite, l’app vous prévient avant la fin de l’assurance, de la vignette et de la visite technique.</p>
        <div class="actions center"><a class="btn primary" href="#/vehicules/new?scan=1">${ICON.camera}<span>Scanner la carte grise</span></a><a class="btn" href="#/vehicules/new">Saisir à la main</a></div>
      </div>`,
      { back: '#/' },
    );
    return;
  }
  const v = list.find((x) => x.id === state.vehicleId) ?? list[0];
  state.vehicleId = v.id;
  const docs = vehicleDocs(v.id);
  const chips =
    list.length > 1
      ? `<div class="chips" role="group" aria-label="Véhicule">${list
          .map((x) => `<button type="button" class="chip ${x.id === v.id ? 'on' : ''}" data-veh="${esc(x.id)}" aria-pressed="${x.id === v.id}">${esc(x.name)}</button>`)
          .join('')}</div>`
      : '';
  const add = (type) => `#/vehicules/doc/new?type=${type}&veh=${esc(v.id)}`;
  const papers = VEHICLE_KEY_PAPERS.map((type) => {
    const d = latestPaper(v.id, type);
    if (!d) return `<a class="veh-paper missing" href="${add(type)}"><strong>${esc(PAPER_SHORT[type])}</strong><small>${ICON.plus}<span>Ajouter</span></small></a>`;
    const st = docStatus(d);
    const when = d.expiryDate ? `Jusqu’au ${formatDateFR(d.expiryDate)}` : type === 'carte_grise' ? 'Enregistrée' : formatDateFR(d.issueDate) || 'Enregistrée';
    return `<a class="veh-paper ${st.level}" href="#/doc/${esc(d.id)}"><strong>${esc(PAPER_SHORT[type])}</strong><small>${esc(when)}</small>${d.expiryDate ? badge(st) : ''}</a>`;
  }).join('');
  const permis = state.members.has(v.driverId) ? [...state.docs.values()].filter((d) => d.type === 'permis' && d.ownerId === v.driverId).sort((a, b) => (b.expiryDate || '').localeCompare(a.expiryDate || ''))[0] : null;
  const year = new Date().getFullYear();
  const spent = (filter) => docs.filter((d) => isService(d.type) && filter(d)).reduce((t, d) => t + (Number(d.extra?.amount) || 0), 0);
  const sections = VEHICLE_SECTIONS.map((sec) => {
    const items = docs
      .filter((d) => vehicleTypeOf(d.type)?.section === sec.id)
      .sort((a, b) => (b.issueDate || b.createdAt || '').localeCompare(a.issueDate || a.createdAt || ''));
    if (!items.length) return '';
    const total = sec.id === 'entretien' ? spent(() => true) : 0;
    const thisYear = sec.id === 'entretien' ? spent((d) => (d.issueDate || '').startsWith(String(year))) : 0;
    const sum = total ? `<p class="veh-spent">Dépenses ${year} : <strong>${esc(formatAmount(thisYear) || '0 DH')}</strong> · depuis le début : ${esc(formatAmount(total))}</p>` : '';
    return `<section><h2>${esc(sec.label)} <span class="count-pill">${items.length}</span></h2>${sum}<div class="list">${items.map((d) => vehicleCard(d)).join('')}</div></section>`;
  }).join('');
  const bm = [v.brand, v.model].filter(Boolean).join(' ');
  const sub = [plateText(v.plate), bm !== v.name ? bm : '', fuelLabel(v.fuel), v.mileage ? formatKm(v.mileage) : ''].filter(Boolean);
  shell(
    'Véhicules',
    `
    ${chips}
    <div class="home-head veh-head">
      <span class="doc-icon">${ICON.car}</span>
      <div><strong>${esc(v.name)}</strong>${sub.length ? `<small>${sub.map(esc).join(' · ')}</small>` : ''}</div>
      <a class="btn small" href="#/vehicules/${esc(v.id)}/edit">Modifier la fiche</a>
    </div>
    <details class="card veh-facts">
      <summary>Données du véhicule</summary>
      <dl>${vehicleFacts(v) || '<dt>Fiche</dt><dd>Rien de renseigné : scannez la carte grise depuis « Modifier la fiche ».</dd>'}</dl>
    </details>
    <section>
      <h2>Échéances</h2>
      <div class="veh-papers">${papers}</div>
      ${permis ? `<p class="veh-permis">${ICON.id}<a href="#/doc/${esc(permis.id)}">Permis de conduire de ${esc(memberName(v.driverId))}</a>${badge(docStatus(permis))}</p>` : ''}
    </section>
    <section>
      <h2>Ajouter</h2>
      <div class="actions"><a class="btn primary" href="#/import?scan=1">${ICON.camera}<span>Scanner un document</span></a><a class="btn" href="#/import">${ICON.upload}<span>Importer</span></a></div>
      <p class="hint">Carte grise, assurance, vignette, visite technique, facture de garage : le type, le véhicule, les dates, le kilométrage et le montant sont lus automatiquement.</p>
      <div class="home-adds">
        <a class="home-add" href="${add('entretien')}">${ICON.wrench}<span>Entretien</span></a>
        <a class="home-add" href="${add('reparation')}">${ICON.wrench}<span>Réparation</span></a>
        <a class="home-add" href="${add('assurance_auto')}">${ICON.file}<span>Assurance</span></a>
        <a class="home-add" href="${add('vehicule_autre')}">${ICON.plus}<span>Autre</span></a>
      </div>
      <p class="manual-link left"><a href="#/vehicules/new">Ajouter un autre véhicule</a></p>
    </section>
    ${sections || `<div class="empty-state"><p>Aucun document pour « ${esc(v.name)} ».</p><p class="muted">Commencez par l’assurance, la vignette et la visite technique : l’app vous préviendra avant leur échéance.</p></div>`}
  `,
    { back: '#/' },
  );
  app.querySelector('.chips')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-veh]');
    if (!b) return;
    state.vehicleId = b.dataset.veh;
    render();
  });
}

// Fiche du véhicule : saisie à la main ou lecture de la carte grise.
function viewVehicleForm(id, params) {
  const existing = id ? state.vehicles.get(id) : null;
  if (id && !existing) return go('#/module/vehicules');
  const v = existing ? { ...existing } : { category: 'voiture', driverId: adminId() ?? '' };
  let scanned = null; // { file, result } : la photo de la carte grise, rangée dans les papiers
  const opt = (list, sel, empty = '') => `${empty ? `<option value="">${esc(empty)}</option>` : ''}${list.map((o) => `<option value="${esc(o.id)}" ${o.id === sel ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}`;
  const field = (name, label, attrs = '', ph = '') => `<label>${label}<input name="${name}" value="${esc(name === 'plate' ? plateText(v.plate) : v[name] ?? '')}" placeholder="${esc(ph)}" ${attrs}></label>`;
  const count = existing ? vehicleDocs(existing.id).length : 0;
  shell(
    existing ? `Fiche : ${existing.name}` : 'Nouveau véhicule',
    `
    <form id="veh-form" class="form card" novalidate>
      <div class="wifi-scan">
        <p>${ICON.camera}<span>Photographiez la carte grise (le côté avec la marque et le n° de châssis, puis l’autre côté si besoin) : les données de la voiture sont remplies toutes seules.</span></p>
        <div class="wifi-scan-actions">
          <label class="btn primary file-btn">${ICON.camera}<span>Scanner la carte grise</span><input type="file" accept="image/*" capture="environment" data-cg-scan aria-label="Scanner la carte grise"></label>
          <label class="btn small file-btn">Choisir une photo<input type="file" accept="image/*,application/pdf" data-cg-scan aria-label="Choisir une photo de la carte grise"></label>
        </div>
        <p class="wifi-scan-msg" role="status" hidden></p>
      </div>
      <label>Catégorie<select name="category">${opt(CATEGORIES, v.category)}</select></label>
      ${field('brand', 'Marque', 'maxlength="40" autocomplete="off"', 'Ex. : Dacia')}
      ${field('model', 'Modèle', 'maxlength="40" autocomplete="off"', 'Ex. : Logan')}
      ${field('plate', 'Immatriculation', 'maxlength="24" autocomplete="off" autocapitalize="characters" dir="ltr"', 'Ex. : 12345-أ-6 ou WW 123456')}
      <p class="hint">Recopiez la lettre arabe de la plaque (ou son équivalent : A, B, D, H, W…).</p>
      ${field('name', 'Nom affiché (facultatif)', 'maxlength="50"', 'Ex. : Voiture de Sara')}
      ${field('vin', 'N° de châssis (VIN, 17 caractères)', 'maxlength="20" autocomplete="off" autocapitalize="characters" spellcheck="false"')}
      <label>Carburant<select name="fuel">${opt(FUELS, v.fuel, 'Non précisé')}</select></label>
      ${field('fiscalPower', 'Puissance fiscale (CV)', 'inputmode="numeric" maxlength="3"')}
      ${field('seats', 'Nombre de places', 'inputmode="numeric" maxlength="2"')}
      <label>Première mise en circulation<input name="firstReg" type="date" value="${esc(v.firstReg ?? '')}"></label>
      ${field('color', 'Couleur (facultatif)', 'maxlength="30"')}
      ${field('tyres', 'Dimension des pneus (facultatif)', 'maxlength="30" autocomplete="off"', 'Ex. : 185/65 R15 (écrite sur le pneu)')}
      ${field('mileage', 'Kilométrage actuel', 'inputmode="numeric" maxlength="9"', 'Ex. : 98 450')}
      <label>Conducteur principal<select name="driverId"><option value="">Personne en particulier</option>${members().map((m) => `<option value="${esc(m.id)}" ${m.id === v.driverId ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>
      <label>Notes<textarea name="notes" rows="2" maxlength="1000">${esc(v.notes ?? '')}</textarea></label>
      <label class="check" id="cg-keep" hidden><input type="checkbox" name="keepScan" checked> Ranger aussi la photo dans les papiers (carte grise)</label>
      <div class="actions"><button class="btn primary" type="submit">Enregistrer</button>${existing ? `<button class="btn danger" type="button" data-del-veh>Supprimer ce véhicule</button>` : ''}</div>
      ${existing ? `<p class="hint">${count} document${count > 1 ? 's' : ''} rattaché${count > 1 ? 's' : ''} à ce véhicule.</p>` : ''}
    </form>
  `,
    { back: '#/module/vehicules' },
  );
  const form = document.getElementById('veh-form');
  const say = (text, cls) => {
    const msg = form.querySelector('.wifi-scan-msg');
    msg.hidden = false;
    msg.className = `wifi-scan-msg ${cls}`;
    msg.innerHTML = text;
  };
  form.addEventListener('change', async (e) => {
    if (!e.target.matches('[data-cg-scan]')) return;
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!ocrSupported()) return say('Cet appareil ne permet pas la lecture automatique : remplissez la fiche vous-même.', 'bad');
    say('<span class="spinner tiny" aria-hidden="true"></span> Lecture de la carte grise…', '');
    let info = {};
    let result = null;
    try {
      const texts = /pdf/i.test(file.type) ? await readPdf(file).then((p) => (p.text ? [p.text] : readImages(p.images))) : await readImages([file]);
      const all = texts.join('\n');
      // Texte en majuscules sans accents, comme pour la reconnaissance des documents.
      info = vehicleFromText(norm(all).toUpperCase());
      result = analyzeTexts(texts, members());
    } catch (err) {
      console.warn('Carte grise', err);
    }
    const filled = [];
    const labels = { brand: 'marque', model: 'modèle', plate: 'immatriculation', vin: 'châssis', fuel: 'carburant', fiscalPower: 'puissance', seats: 'places', firstReg: 'mise en circulation', category: 'catégorie' };
    for (const [k, label] of Object.entries(labels)) {
      const el = form.elements[k];
      if (!info[k] || !el) continue;
      if (el.value && k !== 'category') continue;
      el.value = k === 'plate' ? plateText(info[k]) : info[k];
      filled.push(label);
    }
    if (info.ownerName && !existing) {
      const m = members().find((x) => norm(x.name).split(/\s+/).some((t) => t.length > 2 && norm(info.ownerName).includes(t)));
      if (m) form.elements.driverId.value = m.id;
    }
    if (!filled.length) return say('Je n’ai rien pu lire sur cette photo. Prenez la carte grise bien à plat, de près, sans reflet (le côté avec « Marque » et « N° du châssis »), ou remplissez la fiche vous-même.', 'bad');
    scanned = { file, result: result?.module === 'vehicules' ? result : null };
    document.getElementById('cg-keep').hidden = false;
    say(`Lu sur la carte grise : ${esc(filled.join(', '))}. <strong>Vérifiez chaque champ</strong>${/\?/.test(form.elements.plate.value) ? ' et remplacez le « ? » de l’immatriculation par la lettre de la plaque' : ''}.${filled.length < 5 ? ' Photographiez l’autre côté pour compléter.' : ''}`, filled.length < 5 ? 'warn' : 'ok');
  });
  form.addEventListener('click', async (e) => {
    if (!e.target.closest('[data-del-veh]')) return;
    if (count) return toast(`« ${existing.name} » a ${count} document${count > 1 ? 's' : ''} : supprimez-les ou rattachez-les à un autre véhicule d’abord.`, 'error');
    if (!confirm(`Supprimer le véhicule « ${existing.name} » ?`)) return;
    await remove(existing);
    if (state.vehicleId === existing.id) state.vehicleId = '';
    toast('Véhicule supprimé.');
    go('#/module/vehicules');
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const get = (k) => String(f.get(k) ?? '').trim();
    const vin = get('vin').toUpperCase().replace(/\s/g, '');
    if (vin && vin.length !== 17) return toast('Le n° de châssis compte 17 caractères (lettres et chiffres) : vérifiez-le, ou laissez-le vide.', 'error');
    const obj = {
      ...(existing ?? { id: uid(), kind: 'vehicle', createdAt: new Date().toISOString() }),
      category: get('category') || 'voiture',
      brand: get('brand'),
      model: get('model'),
      plate: get('plate').replace(/\u200E/g, ''),
      vin,
      fuel: get('fuel'),
      fiscalPower: get('fiscalPower').replace(/\D/g, ''),
      seats: get('seats').replace(/\D/g, ''),
      firstReg: get('firstReg'),
      color: get('color'),
      tyres: get('tyres'),
      driverId: get('driverId'),
      notes: get('notes'),
    };
    const km = Number(get('mileage').replace(/\D/g, '')) || '';
    if (km !== Number(existing?.mileage || '')) Object.assign(obj, { mileage: km, mileageDate: km ? todayISO() : '' });
    obj.name = get('name') || (existing && existing.name !== vehicleDefaultName(existing) ? existing.name : vehicleDefaultName(obj));
    if (!obj.brand && !obj.model && !obj.plate && !get('name')) return toast('Indiquez au moins la marque, le modèle, l’immatriculation ou un nom.', 'error');
    const btn = form.querySelector('[type=submit]');
    setBusy(btn, true, 'Enregistrement…');
    try {
      await save(obj);
      if (scanned && f.get('keepScan')) {
        const meta = await encryptAndStore(await prepareFile(scanned.file));
        const r = scanned.result ?? {};
        await save({
          id: uid(), kind: 'doc', module: 'vehicules', type: 'carte_grise', createdAt: new Date().toISOString(),
          vehicleId: obj.id, ownerId: adminId(), specialty: '', title: '', number: r.type === 'carte_grise' ? r.number ?? '' : '', issuer: '',
          issueDate: r.type === 'carte_grise' ? r.issueDate ?? '' : '', expiryDate: r.type === 'carte_grise' ? r.expiryDate ?? '' : '',
          visibility: GROUP_IDS.parents, notes: '', files: [meta], extra: {},
        });
      }
    } catch (err) {
      console.error(err);
      setBusy(btn, false);
      return toast('Impossible d’enregistrer le véhicule.', 'error');
    }
    state.vehicleId = obj.id;
    toast(existing ? 'Fiche enregistrée.' : `« ${obj.name} » ajouté.`, 'success');
    go('#/module/vehicules');
  });
  if (params?.get('scan') === '1') {
    history.replaceState(null, '', '#/vehicules/new');
    form.querySelector('[data-cg-scan][capture]')?.click();
  }
}

// Champs propres à chaque type de document de véhicule.
function vehicleDocFields(d) {
  const x = d.extra;
  const date = (name, label, after = '') => `<div class="warranty"><label>${label}<input name="${name}" type="date" value="${esc(d[name] ?? '')}"></label>${after}</div>`;
  const text = (name, label, ph = '', attrs = '') => `<label>${label}<input name="${name}" value="${esc(d[name] ?? '')}" maxlength="80" placeholder="${esc(ph)}" ${attrs}></label>`;
  const xtext = (name, label, ph = '', attrs = '') => `<label>${label}<input name="x-${name}" value="${esc(x[name] ?? '')}" maxlength="20" placeholder="${esc(ph)}" ${attrs}></label>`;
  const title = (label, ph, req = false) => `<label>${label}<input name="title" maxlength="80" value="${esc(d.title ?? '')}" placeholder="${esc(ph)}" ${req ? 'required' : ''}></label>`;
  const plus = (months, label) => `<button type="button" class="btn small" data-add-months="${months}">${label}</button>`;
  const km = xtext('km', 'Kilométrage', 'Ex. : 98 450', 'inputmode="numeric"');
  const amount = (label = 'Montant (DH)') => xtext('amount', label, 'Ex. : 1 250', 'inputmode="decimal"');
  const phone = xtext('phone', 'Assistance, dépannage (téléphone)', '', 'type="tel" autocomplete="off"');
  switch (d.type) {
    case 'carte_grise':
      return `${text('number', 'N° de la carte grise (facultatif)', '', 'autocomplete="off"')}
        ${date('issueDate', 'Délivrée le (ou date de mutation)')}
        ${date('expiryDate', 'Fin de validité (si indiquée)')}`;
    case 'assurance_auto':
      return `${text('issuer', 'Assureur', 'Ex. : Wafa Assurance, AXA, RMA')}
        ${text('number', 'N° de police', '', 'autocomplete="off"')}
        ${date('issueDate', 'Début')}
        ${date('expiryDate', 'Fin de validité', `<span class="veh-plus">${plus(3, '+3 mois')}${plus(6, '+6 mois')}${plus(12, '+1 an')}</span>`)}
        ${phone}`;
    case 'vignette':
      return `${date('issueDate', 'Payée le')}
        ${date('expiryDate', 'Valable jusqu’au', '<button type="button" class="btn small" data-dec31>31 décembre</button>')}
        ${amount()}
        ${text('number', 'Référence de paiement (facultatif)', '', 'autocomplete="off"')}`;
    case 'visite_technique':
      return `${text('issuer', 'Centre de visite', 'Ex. : Centre Salama, Dekra')}
        ${date('issueDate', 'Date de la visite')}
        ${date('expiryDate', 'Prochaine visite avant le', plus(12, '+1 an'))}
        ${km}`;
    case 'procuration':
      return `${title('Au profit de (facultatif)', 'Ex. : Sara Dupont')}
        ${text('issuer', 'Établie par, légalisée à (facultatif)')}
        ${date('issueDate', 'Date')}
        ${date('expiryDate', 'Valable jusqu’au (facultatif)')}`;
    case 'entretien':
      return `${title('Intervention', 'Ex. : Vidange, révision, pneus', true)}
        ${text('issuer', 'Garage (facultatif)')}
        ${date('issueDate', 'Date')}
        ${km}
        ${amount()}
        ${xtext('nextKm', 'Prochain entretien à (km, facultatif)', 'Ex. : 108 000', 'inputmode="numeric"')}
        ${date('expiryDate', 'Prochain entretien avant le (facultatif)', plus(12, '+1 an'))}`;
    case 'reparation':
      return `${title('Réparation', 'Ex. : Freins, embrayage, carrosserie', true)}
        ${text('issuer', 'Garage (facultatif)')}
        ${date('issueDate', 'Date')}
        ${km}
        ${amount()}`;
    case 'achat':
      return `${text('issuer', 'Vendeur (concession, particulier)')}
        ${date('issueDate', 'Date d’achat')}
        ${amount('Prix (DH)')}
        ${km}`;
    case 'credit':
      return `${text('issuer', 'Organisme', 'Ex. : Wafasalaf, Sofac')}
        ${text('number', 'N° de contrat', '', 'autocomplete="off"')}
        ${date('issueDate', 'Début')}
        ${date('expiryDate', 'Dernière échéance')}
        ${amount('Mensualité (DH)')}`;
    case 'assistance':
      return `${text('issuer', 'Organisme')}
        ${text('number', 'N° de contrat', '', 'autocomplete="off"')}
        ${date('issueDate', 'Début')}
        ${date('expiryDate', 'Fin', plus(12, '+1 an'))}
        ${phone}`;
    case 'constat':
      return `${date('issueDate', 'Date de l’accident')}
        ${text('issuer', 'Assureur')}
        ${text('number', 'N° de sinistre (facultatif)', '', 'autocomplete="off"')}
        <p class="hint">Décrivez ce qui s’est passé dans les notes, et ajoutez les photos et le constat après l’enregistrement.</p>`;
    default:
      return `${title('Intitulé', typeLabel(d.type))}
        ${text('issuer', 'Organisme (facultatif)')}
        ${text('number', 'Référence (facultatif)', '', 'autocomplete="off"')}
        ${date('issueDate', 'Date du document')}
        ${date('expiryDate', 'Échéance (facultatif)')}`;
  }
}

const VEH_KEEP = { assurance_auto: ['phone'], assistance: ['phone'], vignette: ['amount'], visite_technique: ['km'], entretien: ['km', 'amount', 'nextKm'], reparation: ['km', 'amount'], achat: ['amount', 'km'], credit: ['amount'] };

function viewVehicleDocForm(id, params) {
  const existing = id ? state.docs.get(id) : null;
  if (id && (!existing || existing.module !== 'vehicules')) return go('#/module/vehicules');
  if (!state.vehicles.size) {
    ensureVehicle().then(render);
    return;
  }
  const type0 = existing?.type ?? (vehicleTypeOf(params.get('type')) ? params.get('type') : 'entretien');
  const d = existing
    ? { ...existing, vehicleId: vehicleOf(existing), extra: { ...(existing.extra ?? {}) } }
    : { type: type0, vehicleId: state.vehicles.has(params.get('veh')) ? params.get('veh') : state.vehicles.has(state.vehicleId) ? state.vehicleId : vehicles()[0].id, title: '', number: '', issuer: '', issueDate: type0 === 'entretien' || type0 === 'reparation' ? todayISO() : '', expiryDate: '', notes: '', visibility: GROUP_IDS.parents, extra: {} };
  shell(
    existing ? `Modifier « ${docTitle(existing)} »` : `Ajouter : ${vehicleTypeOf(d.type).label.replace(/ \(.*\)$/, '')}`,
    `
    <form id="veh-doc-form" class="form card" novalidate>
      <label>Type<select name="type">${VEHICLE_TYPES.map((t) => `<option value="${t.id}" ${t.id === d.type ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}</select></label>
      ${state.vehicles.size > 1 ? `<label>Véhicule<select name="vehicleId">${vehicles().map((v) => `<option value="${esc(v.id)}" ${v.id === d.vehicleId ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select></label>` : ''}
      <div id="veh-fields" class="form-group"></div>
      <label>Visible par<select name="visibility">${groups().map((g) => `<option value="${esc(g.id)}" ${g.id === d.visibility ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select></label>
      <label>Notes<textarea name="notes" rows="3" maxlength="1000">${esc(d.notes ?? '')}</textarea></label>
      ${existing ? '' : '<p class="hint">Ajoutez la photo ou le PDF après l’enregistrement, ou passez par « Importer » : les informations sont alors lues automatiquement.</p>'}
      <div class="actions"><button class="btn primary" type="submit">Enregistrer</button></div>
    </form>
  `,
    { back: existing ? `#/doc/${esc(existing.id)}` : '#/module/vehicules' },
  );
  const form = document.getElementById('veh-doc-form');
  const box = document.getElementById('veh-fields');
  const collect = () => {
    for (const el of box.querySelectorAll('input, select, textarea')) {
      if (!el.name) continue;
      if (el.name.startsWith('x-')) d.extra[el.name.slice(2)] = el.value;
      else d[el.name] = el.value;
    }
  };
  const draw = () => (box.innerHTML = vehicleDocFields(d));
  draw();
  form.elements.type.addEventListener('change', (e) => {
    collect();
    d.type = e.target.value;
    draw();
  });
  form.elements.vehicleId?.addEventListener('change', (e) => (d.vehicleId = e.target.value));
  box.addEventListener('click', (e) => {
    const m = e.target.closest('[data-add-months]');
    if (m) {
      const from = form.elements.issueDate?.value || todayISO();
      const t = new Date(`${from}T12:00:00`);
      t.setMonth(t.getMonth() + Number(m.dataset.addMonths));
      // Une assurance du 1er janvier au 31 décembre : la veille du même jour.
      if (d.type === 'assurance_auto' || d.type === 'assistance') t.setDate(t.getDate() - 1);
      form.elements.expiryDate.value = t.toISOString().slice(0, 10);
      return;
    }
    if (e.target.closest('[data-dec31]')) {
      const y = (form.elements.issueDate.value || todayISO()).slice(0, 4);
      form.elements.expiryDate.value = `${y}-12-31`;
    }
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    collect();
    const num = (s) => Number(String(s ?? '').replace(/\D/g, '')) || null;
    if (['entretien', 'reparation'].includes(d.type) && !String(d.title ?? '').trim()) return toast('Indiquez l’intervention (ex. : Vidange).', 'error');
    const x = d.extra;
    const clean = { phone: String(x.phone ?? '').trim(), km: num(x.km), nextKm: num(x.nextKm), amount: parseAmount(x.amount) };
    const extra = Object.fromEntries((VEH_KEEP[d.type] ?? []).filter((k) => clean[k] !== null && clean[k] !== '').map((k) => [k, clean[k]]));
    const doc = {
      ...(existing ?? { id: uid(), kind: 'doc', createdAt: new Date().toISOString(), files: [] }),
      module: 'vehicules',
      type: d.type,
      vehicleId: d.vehicleId,
      ownerId: existing?.ownerId ?? adminId(),
      specialty: '',
      title: String(d.title ?? '').trim(),
      number: String(d.number ?? '').trim(),
      issuer: String(d.issuer ?? '').trim(),
      issueDate: d.issueDate ?? '',
      expiryDate: d.expiryDate ?? '',
      visibility: form.elements.visibility.value,
      notes: form.elements.notes.value.trim(),
      extra,
    };
    await save(doc);
    if (extra.km) await enrichVehicle(doc.vehicleId, {}, extra.km, doc.issueDate);
    state.vehicleId = doc.vehicleId;
    toast('Enregistré.', 'success');
    go(`#/doc/${doc.id}`);
  });
}

function viewVehicleDoc(id) {
  const doc = state.docs.get(id);
  const x = doc.extra ?? {};
  const row = (label, value) => (value ? `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>` : '');
  const tel = (label, n) => (n ? `<dt>${esc(label)}</dt><dd><a href="tel:${esc(n.replace(/[^\d+]/g, ''))}">${ICON.phone}<span>${esc(n)}</span></a></dd>` : '');
  const L = {
    carte_grise: ['Délivrée le', 'Fin de validité', 'N° de la carte grise', ''],
    assurance_auto: ['Début', 'Fin de validité', 'N° de police', 'Assureur'],
    vignette: ['Payée le', 'Valable jusqu’au', 'Référence de paiement', ''],
    visite_technique: ['Date de la visite', 'Prochaine visite avant le', 'Référence', 'Centre de visite'],
    procuration: ['Date', 'Valable jusqu’au', 'Référence', 'Établie par'],
    entretien: ['Date', 'Prochain entretien avant le', 'Référence', 'Garage'],
    reparation: ['Date', 'Échéance', 'Référence', 'Garage'],
    achat: ['Date d’achat', 'Échéance', 'Référence', 'Vendeur'],
    credit: ['Début', 'Dernière échéance', 'N° de contrat', 'Organisme'],
    assistance: ['Début', 'Fin', 'N° de contrat', 'Organisme'],
    constat: ['Date de l’accident', 'Échéance', 'N° de sinistre', 'Assureur'],
  }[doc.type] ?? ['Date du document', 'Échéance', 'Référence', 'Organisme'];
  const v = state.vehicles.get(vehicleOf(doc));
  shell(
    docTitle(doc),
    `
    <div class="card detail">
      <div class="detail-head"><span class="doc-icon">${vehicleIcon(doc.type)}</span><div><strong>${esc(v?.name ?? 'Véhicule')}${v?.plate ? ` · ${esc(plateText(v.plate))}` : ''}</strong><small>${esc(typeLabel(doc.type))}</small></div>${doc.expiryDate ? badge(docStatus(doc)) : ''}</div>
      ${isReplaced(doc) ? '<p class="hint">Un document plus récent du même type a été enregistré : celui-ci ne déclenche plus d’alerte.</p>' : ''}
      <dl>
        ${row(L[3] || 'Organisme', doc.issuer)}
        ${row(L[2], doc.number)}
        ${row(L[0], formatDateFR(doc.issueDate))}
        ${row(L[1], formatDateFR(doc.expiryDate))}
        ${row('Kilométrage', formatKm(x.km))}
        ${row(doc.type === 'credit' ? 'Mensualité' : doc.type === 'achat' ? 'Prix' : 'Montant', formatAmount(x.amount))}
        ${row('Prochain entretien à', formatKm(x.nextKm))}
        ${tel('Assistance, dépannage', x.phone)}
        ${row('Visible par', groupName(doc.visibility))}
        ${row('Notes', doc.notes)}
      </dl>
    </div>
    <section>
      <div class="section-head">
        <h2>Fichiers${doc.files?.length ? ` <span class="count-pill">${doc.files.length}</span>` : ''}</h2>
        <label class="btn small file-btn">${ICON.plus}<span>Ajouter</span><input type="file" id="add-files" accept="${FILE_ACCEPT}" multiple aria-label="Ajouter des photos ou des fichiers"></label>
      </div>
      <div class="files" id="files">${doc.files?.length ? doc.files.map((f) => `<div class="file-slot" data-file="${esc(f.id)}"><span class="muted">Déchiffrement…</span></div>`).join('') : `<p class="empty">${isService(doc.type) ? 'Ajoutez la photo de la facture du garage.' : doc.type === 'constat' ? 'Ajoutez le constat et les photos de l’accident.' : 'Ajoutez la photo ou le PDF du document.'}</p>`}</div>
      <div id="all-files-action"></div>
    </section>
    <div class="actions">
      <a class="btn primary" href="#/vehicules/doc/${esc(doc.id)}/edit">Modifier</a>
      <button class="btn danger" data-action="delete-doc" data-id="${esc(doc.id)}">Supprimer</button>
    </div>
  `,
    { back: '#/module/vehicules' },
  );
  document.getElementById('add-files').addEventListener('change', (e) => addFilesToDoc(doc, [...e.target.files]));
  renderFiles(doc);
}

// ---------- Sauvegarde ----------

async function exportBackup() {
  const records = await S.allRecords();
  const blobs = await S.allBlobs();
  const backup = {
    format: 'super-app-familiale/backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    header: state.header,
    records: records.map((r) => ({ id: r.id, iv: C.toB64(r.iv), ct: C.toB64(r.ct) })),
    blobs: blobs.map((b) => ({ id: b.id, iv: C.toB64(b.iv), ct: C.toB64(b.ct) })),
  };
  download(`sauvegarde-coffre-${todayISO()}.json`, JSON.stringify(backup), 'application/json');
  await save({ ...state.settings, lastBackupAt: new Date().toISOString() });
  toast('Sauvegarde téléchargée. Rangez-la en lieu sûr.', 'success');
  render();
}

async function importBackup(file) {
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (data.format !== 'super-app-familiale/backup' || !data.header?.password) throw new Error('format');
    const msg = state.header
      ? 'Restaurer cette sauvegarde remplacera tout le contenu actuel du coffre sur cet appareil. Continuer ?'
      : 'Restaurer cette sauvegarde sur cet appareil ?';
    if (!confirm(msg)) return;
    await S.replaceAll({
      header: data.header,
      records: data.records.map((r) => ({ id: r.id, iv: C.fromB64(r.iv), ct: C.fromB64(r.ct) })),
      blobs: data.blobs.map((b) => ({ id: b.id, iv: C.fromB64(b.iv), ct: C.fromB64(b.ct) })),
    });
    state.header = data.header;
    lock('Sauvegarde restaurée. Saisissez le mot de passe de ce coffre.');
  } catch {
    toast("Ce fichier n'est pas une sauvegarde valide.", 'error');
  }
}

// ---------- Notifications ----------

async function maybeNotify() {
  if (!('Notification' in window) || Notification.permission !== 'granted' || !state.settings) return;
  const today = todayISO();
  if (state.settings.lastNotifiedDay === today) return;
  const list = alerts();
  if (!list.length) return;
  const expired = list.filter((a) => a.st.level === 'expired').length;
  const body = list
    .slice(0, 3)
    .map(({ doc, st }) => `${docTitle(doc)} (${memberName(doc.ownerId)}) : ${describeExpiry(st).toLowerCase()}`)
    .join('\n');
  const title = expired ? `${expired} document${expired > 1 ? 's' : ''} expiré${expired > 1 ? 's' : ''}` : `${list.length} document${list.length > 1 ? 's' : ''} bientôt expiré${list.length > 1 ? 's' : ''}`;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) await reg.showNotification(title, { body, icon: 'icons/icon-192.png', tag: 'expirations' });
    else new Notification(title, { body, icon: 'icons/icon-192.png' });
    await save({ ...state.settings, lastNotifiedDay: today });
  } catch {
    // notifications indisponibles : l'accueil affiche déjà les alertes
  }
}

// ---------- Actions globales ----------

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const { action, id } = el.dataset;
  if (action === 'lock') return lock('Coffre verrouillé.');
  if (action === 'export') return exportBackup();
  if (action === 'enable-notifications') {
    const res = await Notification.requestPermission();
    if (res === 'granted') toast('Notifications activées.', 'success');
    render();
    return maybeNotify();
  }
  if (action === 'delete-doc') {
    const doc = state.docs.get(id);
    if (!doc || !confirm(`Supprimer « ${docTitle(doc)} » et ses fichiers ?`)) return;
    for (const f of doc.files ?? []) await S.deleteBlob(f.id);
    await remove(doc);
    toast('Document supprimé.');
    return go(`#/module/${doc.module}`);
  }
  if (action === 'delete-member') {
    const m = state.members.get(id);
    if (!m) return;
    const owned = [...state.docs.values()].filter((d) => d.ownerId === id).length;
    if (owned) return toast(`${m.name} est titulaire de ${owned} document(s). Supprimez-les ou changez leur titulaire d'abord.`, 'error');
    if (!confirm(`Retirer ${m.name} du foyer ?`)) return;
    for (const g of state.groups.values()) {
      if (g.memberIds?.includes(id)) await save({ ...g, memberIds: g.memberIds.filter((x) => x !== id) });
    }
    await remove(m);
    toast('Membre retiré.');
    return go('#/foyer');
  }
  if (action === 'delete-group') {
    const g = state.groups.get(id);
    if (!g || g.builtin || !confirm(`Supprimer le groupe « ${g.name} » ?`)) return;
    await remove(g);
    toast('Groupe supprimé.');
    return go('#/foyer');
  }
  if (action === 'wipe') {
    if (!confirm('Effacer définitivement le coffre de cet appareil ?')) return;
    if (prompt('Pour confirmer, tapez EFFACER') !== 'EFFACER') return toast('Effacement annulé.');
    await S.clearAll();
    state.header = null;
    lock('Coffre effacé de cet appareil.');
  }
});

// ---------- Verrouillage automatique ----------

for (const ev of ['pointerdown', 'keydown', 'touchstart', 'scroll']) {
  document.addEventListener(ev, () => (state.lastActivity = Date.now()), { passive: true, capture: true });
}

function checkAutoLock() {
  if (!state.dek || !state.settings) return;
  if (Date.now() - state.lastActivity > state.settings.autoLockMinutes * 60000) lock('Coffre verrouillé après inactivité.');
}
setInterval(checkAutoLock, 15000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') checkAutoLock();
});

// ---------- Routeur ----------

async function render() {
  revokeUrls();
  if (state.header === undefined) state.header = (await S.getHeader()) ?? null;
  window.scrollTo(0, 0);
  const hash = location.hash || '#/';
  if (!state.header) return hash === '#/creer' ? viewSetup() : hash === '#/existant' ? viewExisting() : viewWelcome();
  if (!state.dek) return hash === '#/effacer' ? viewWipe() : viewUnlock();
  if (!state.settings) {
    // Coffre déverrouillé mais données encore en cours de déchiffrement.
    app.innerHTML = '<p class="loading">Ouverture du coffre…</p>';
    return;
  }
  const [path, query] = hash.slice(1).split('?');
  const params = new URLSearchParams(query || '');
  const p = path.split('/').filter(Boolean);
  if (p.length === 0) return viewHome();
  if (p[0] === 'module' && p[1] === 'maison') return viewMaison();
  if (p[0] === 'module' && p[1] === 'vehicules') return viewVehicules();
  if (p[0] === 'vehicules' && p[1] === 'new') return viewVehicleForm(null, params);
  if (p[0] === 'vehicules' && p[1] === 'doc' && p[2] === 'new') return viewVehicleDocForm(null, params);
  if (p[0] === 'vehicules' && p[1] === 'doc' && p[3] === 'edit') return viewVehicleDocForm(p[2], params);
  if (p[0] === 'vehicules' && p[2] === 'edit') return viewVehicleForm(p[1], params);
  if (p[0] === 'module') return viewModule(p[1]);
  if (p[0] === 'maison' && p[1] === 'logements') return viewHomes();
  if (p[0] === 'maison' && p[1] === 'new') return viewHomeForm(null, params);
  if (p[0] === 'maison' && p[2] === 'edit') return viewHomeForm(p[1], params);
  if (p[0] === 'import') return viewImport(params);
  if (p[0] === 'doc' && p[1] === 'new') return viewDocForm(null, params);
  if (p[0] === 'doc' && p[2] === 'edit') return viewDocForm(p[1], params);
  if (p[0] === 'doc' && state.docs.get(p[1])?.module === 'maison') return viewHomeItem(p[1]);
  if (p[0] === 'doc' && state.docs.get(p[1])?.module === 'vehicules') return viewVehicleDoc(p[1]);
  if (p[0] === 'doc') return viewDoc(p[1]);
  if (p[0] === 'foyer' && p[1] === 'membre') return viewMemberForm(p[2] === 'new' ? null : p[2]);
  if (p[0] === 'foyer' && p[1] === 'groupe') return viewGroupForm(p[2] === 'new' ? null : p[2]);
  if (p[0] === 'foyer') return viewFoyer();
  if (p[0] === 'reglages') return viewSettings();
  return go('#/');
}

window.addEventListener('hashchange', render);
render().catch((err) => {
  console.error(err);
  app.innerHTML = '<p class="fatal">Impossible de démarrer l’application sur ce navigateur.</p>';
});

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then((reg) => reg.update()).catch(() => {});
  // Nouvelle version installée pendant que l'app est ouverte : on recharge tout de suite,
  // mais seulement si le coffre est verrouillé (rien en cours de saisie).
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && !state.dek) location.reload();
  });
  // Au retour dans l'app (iPhone : elle reste souvent ouverte en arrière-plan), chercher une mise à jour.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') navigator.serviceWorker.getRegistration().then((r) => r?.update()).catch(() => {});
  });
}
