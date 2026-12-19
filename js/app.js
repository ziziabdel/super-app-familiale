import * as C from './crypto.js';
import * as S from './store.js';
import { MODULES, TYPES_BY_MODULE, ROLES, RELATIONS, BUILTIN_GROUPS, typeLabel, roleLabel, relationLabel, moduleOfType, moduleName, typeExpires, SPECIALTIES, specialtyLabel } from './modules.js';
import { expiryStatus, describeExpiry, formatDateFR, todayISO } from './dates.js';
import { openScanner } from './scanner.js';
import { analyzeTexts } from './recognize.js';
import { readImages, ocrSupported } from './ocr.js';
import { readPdf } from './pdfread.js';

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
  return { id: fileId, name: prepared.name, mime: prepared.mime, size: prepared.bytes.length };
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
  money: svg('<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6.5 9.5v.01M17.5 14.5v.01"/>'),
  work: svg('<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5h6v2M3 12h18"/>'),
  umbrella: svg('<path d="M3 12a9 9 0 0 1 18 0z"/><path d="M12 12v6a2 2 0 0 0 4 0"/>'),
  house: svg('<path d="M4 11 12 4l8 7"/><path d="M6 10v10h12V10M10 20v-5h4v5"/>'),
  car: svg('<path d="M5 16V12l2-5h10l2 5v4"/><path d="M3 16h18v2H3z"/><circle cx="7.5" cy="16" r="1.5"/><circle cx="16.5" cy="16" r="1.5"/>'),
  bag: svg('<path d="M5 8h14l-1 12H6z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>'),
  pen: svg('<path d="M4 20l4-1L19 8l-3-3L5 16z"/><path d="M14 7l3 3"/>'),
  school: svg('<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c3 2 9 2 12 0v-5"/>'),
  plane: svg('<path d="M10 14 3 11l1-2 7 1 5-6h2l-2 7 5 2-1 2-6-1-3 6H9l1-6z"/>'),
  paw: svg('<circle cx="7" cy="10" r="1.8"/><circle cx="17" cy="10" r="1.8"/><circle cx="10" cy="6" r="1.8"/><circle cx="14" cy="6" r="1.8"/><path d="M8 17c0-3 2-5 4-5s4 2 4 5c0 2-2 2-4 1.5C10 19 8 19 8 17z"/>'),
};

// ---------- Données ----------

function collection(kind) {
  return { member: state.members, group: state.groups, doc: state.docs }[kind] ?? null;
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
  state.settings = null;
  for (const rec of await S.allRecords()) {
    const obj = await C.decryptJSON(state.dek, rec.iv, rec.ct);
    if (obj.kind === 'settings') state.settings = obj;
    else {
      // Documents des versions précédentes (« Autre document » rangé dans Identité) : l'espace
      // suit toujours le type.
      if (obj.kind === 'doc' && obj.type) obj.module = moduleOfType(obj.type);
      collection(obj.kind)?.set(obj.id, obj);
    }
  }
}

function lock(message) {
  state.dek = null;
  state.settings = null;
  state.members.clear();
  state.groups.clear();
  state.docs.clear();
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
const MODULE_ICONS = { identite: 'id', sante: 'health', finances: 'money', travail: 'work', assurances: 'umbrella', logement: 'house', vehicules: 'car', garanties: 'bag', contrats: 'pen', scolarite: 'school', voyages: 'plane', animaux: 'paw', divers: 'folder' };
const moduleIcon = (id) => ICON[MODULE_ICONS[id]] ?? ICON.file;
const isHealth = (type) => moduleOfType(type) === 'sante';
const NEW_PERSON = '__new';

// Liste des types, rangés par espace : le type choisi décide de l'espace du document.
function typeOptions(selected) {
  const opts = (list) => list.map((t) => `<option value="${esc(t.id)}" ${t.id === selected ? 'selected' : ''}>${esc(t.label)}</option>`).join('');
  return MODULES.filter((m) => m.enabled && TYPES_BY_MODULE[m.id])
    .map((m) => `<optgroup label="${esc(m.name)}">${opts(TYPES_BY_MODULE[m.id])}</optgroup>`)
    .join('');
}

// Champs du document selon son espace : santé (médecin, date), identité (numéro, délivrance,
// expiration), autres (organisme, date du document, échéance si le type en a une).
function fieldKind(type) {
  const mod = moduleOfType(type);
  return mod === 'sante' ? 'sante' : mod === 'identite' ? 'identite' : 'autre';
}
const ISSUER_LABEL = { sante: 'Médecin ou établissement', identite: 'Délivré par', autre: 'Organisme, entreprise' };
const DATE_LABEL = { sante: 'Date du document', identite: 'Date de délivrance', autre: 'Date du document' };
const showExpiry = (type) => fieldKind(type) !== 'sante' && (fieldKind(type) === 'identite' || typeExpires(type));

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
function personProposal(name, attr, hint) {
  return `<div class="person-suggest" role="group" aria-label="Personne absente du foyer">
    <p>${ICON.users}<span><strong>${esc(name)}</strong>, lu sur le document, n’est pas dans votre foyer.${hint ? ` Lien probable : <strong>${esc(relationLabel(hint.relation))}</strong> (${esc(hint.reason)}).` : ''}</span></p>
    <div class="person-suggest-actions"><button type="button" class="btn small primary" ${attr}="add">${ICON.plus}<span>Ajouter au foyer</span></button><button type="button" class="btn small" ${attr}="ignore">Ne pas en tenir compte</button></div>
  </div>`;
}

// Retrouve un membre portant ce nom, ou le crée (rôle et groupe déduits du lien de parenté).
async function ensureMember(name, relationId, extra = {}) {
  const wanted = norm(name).trim();
  const found = members().find((m) => norm(m.name).trim() === wanted);
  if (found) return found.id;
  const rel = RELATIONS.find((r) => r.id === relationId) ?? RELATIONS.find((r) => r.id === 'autre');
  const obj = { id: uid(), kind: 'member', name: name.trim(), role: rel.role === 'admin' ? 'adulte' : rel.role, relation: rel.id, color: state.members.size % 8, birthDate: extra.birthDate || '', sex: extra.sex || '' };
  await save(obj);
  if (rel.parents) {
    const parents = state.groups.get(GROUP_IDS.parents);
    if (parents) await save({ ...parents, memberIds: [...new Set([...(parents.memberIds ?? []), obj.id])] });
  }
  return obj.id;
}

// Complète la fiche d'un membre avec ce que le document a appris (date de naissance, sexe,
// lien de parenté manquant) : seulement si le nom lu correspond bien à ce membre.
async function enrichMember(memberId, r) {
  const m = state.members.get(memberId);
  if (!m || !r || r.ownerId !== memberId) return;
  const add = {};
  if (r.birthDate && !m.birthDate) add.birthDate = r.birthDate;
  if (r.sex && !m.sex) add.sex = r.sex;
  if (Object.keys(add).length) await save({ ...m, ...add });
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
  return doc.title?.trim() || typeLabel(doc.type);
}

function docStatus(doc) {
  return expiryStatus(doc.expiryDate, state.settings?.warnDays ?? 90);
}

function alerts() {
  return [...state.docs.values()]
    .map((doc) => ({ doc, st: docStatus(doc) }))
    .filter(({ st }) => st.level === 'expired' || st.level === 'soon')
    .sort((a, b) => a.st.days - b.st.days);
}

function badge(st) {
  const cls = { expired: 'bad', soon: 'warn', ok: 'good', none: 'muted' }[st.level];
  return `<span class="badge ${cls}">${esc(describeExpiry(st))}</span>`;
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

// Badge d'échéance : pour les papiers qui expirent, ou dès qu'une date de fin est saisie.
const hasBadge = (doc) => !!doc.expiryDate || showExpiry(doc.type);

function docCard(doc) {
  const kind = fieldKind(doc.type);
  const detail = kind === 'sante' ? specialtyLabel(doc.specialty) || formatDateFR(doc.issueDate) : kind === 'identite' ? groupName(doc.visibility) : doc.issuer || formatDateFR(doc.issueDate);
  return `<a class="card doc-card" href="#/doc/${esc(doc.id)}">
    <span class="doc-icon">${kind === 'identite' ? ICON.file : moduleIcon(doc.module)}</span>
    <span class="doc-main"><strong>${esc(docTitle(doc))}</strong><small>${[memberName(doc.ownerId), detail].filter(Boolean).map(esc).join(' · ')}</small></span>
    ${hasBadge(doc) ? badge(docStatus(doc)) : ''}
  </a>`;
}

function searchDocs(query) {
  const q = norm(query).trim();
  if (!q) return [];
  return [...state.docs.values()].filter((doc) =>
    norm([docTitle(doc), typeLabel(doc.type), moduleName(doc.module), specialtyLabel(doc.specialty), doc.number, doc.issuer, doc.notes, memberName(doc.ownerId)].join(' ')).includes(q),
  );
}

// ---------- Mise en page ----------

function shell(title, content, { back } = {}) {
  const route = location.hash || '#/';
  const nav = [
    { href: '#/', label: 'Accueil', icon: ICON.home, active: route === '#/' || route === '#' },
    { href: '#/module/identite', label: 'Papiers', icon: ICON.id, active: route.startsWith('#/module') || route.startsWith('#/doc') },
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
  // Identité et Santé toujours ; les autres espaces dès qu'ils contiennent un document.
  const docCount = (id) => [...state.docs.values()].filter((d) => d.module === id).length;
  const active = MODULES.filter((m) => m.enabled && (m.always || docCount(m.id)));
  const upcoming = MODULES.filter((m) => !m.enabled);
  const moduleTiles = active
    .map((m) => {
      const count = docCount(m.id);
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
      <p class="hint spaces-hint">Chaque document importé est rangé automatiquement : finances, travail, assurances, logement, véhicules, achats, contrats, scolarité, voyages… Un espace apparaît ici dès qu’il contient un document.</p>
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
  // Classement dans l'espace : par spécialité en Santé (cardiologie, orthopédie…), par type ailleurs.
  const health = moduleId === 'sante';
  const keyOf = (d) => (health ? d.specialty || '' : d.type || '');
  const labelOf = (k) => (health ? specialtyLabel(k) || 'Non précisée' : typeLabel(k));
  const specs = [...new Set(all.map(keyOf))];
  state.moduleFilter ??= {};
  const filter = specs.includes(state.moduleFilter[moduleId]) ? state.moduleFilter[moduleId] : null;
  const docs = filter === null ? all : all.filter((d) => keyOf(d) === filter);
  const chip = (value, label, n) => `<button type="button" class="chip ${value === filter ? 'on' : ''}" data-spec="${esc(value ?? '*')}" aria-pressed="${value === filter}">${esc(label)} <span>${n}</span></button>`;
  const chips =
    specs.length > 1 || (health && specs.length === 1 && specs[0])
      ? `<div class="chips" role="group" aria-label="${health ? 'Filtrer par spécialité' : 'Filtrer par type'}">${chip(null, 'Tous', all.length)}${specs
          .sort((a, b) => labelOf(a).localeCompare(labelOf(b), 'fr'))
          .map((x) => chip(x, labelOf(x), all.filter((d) => keyOf(d) === x).length))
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
          : mod.id === 'identite'
            ? `<div class="empty-state"><p>Aucun document pour l'instant.</p><p class="muted">Importez vos cartes d’identité, passeports ou permis en photo ou en PDF : l’app les reconnaît, remplit les dates, et vous prévient avant leur expiration.</p></div>`
            : `<div class="empty-state"><p>Aucun document pour l'instant.</p><p class="muted">Importez vos documents en photo ou en PDF : l’app reconnaît leur type, la personne concernée, l’organisme et les dates, et les range ici.</p></div>`
    }
    <a class="fab" href="#/import" aria-label="Importer des documents">${ICON.upload}</a>
  `,
    { back: '#/' },
  );
  document.querySelector('.chips')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-spec]');
    if (!b) return;
    state.moduleFilter[moduleId] = b.dataset.spec === '*' ? null : b.dataset.spec;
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
      <div class="detail-head">${avatar(state.members.get(doc.ownerId))}<div><strong>${esc(memberName(doc.ownerId))}</strong><small>${esc(typeLabel(doc.type))}${state.members.get(doc.ownerId)?.relation && state.members.get(doc.ownerId).relation !== 'moi' ? ` · ${esc(relationLabel(state.members.get(doc.ownerId).relation))}` : ''}</small></div>${hasBadge(doc) ? badge(st) : ''}</div>
      <dl>
        ${row('Espace', moduleName(doc.module))}
        ${row('Spécialité', isHealth(doc.type) ? specialtyLabel(doc.specialty) : '')}
        ${row('Numéro', doc.number)}
        ${row(ISSUER_LABEL[fieldKind(doc.type)], doc.issuer)}
        ${row(DATE_LABEL[fieldKind(doc.type)], formatDateFR(doc.issueDate))}
        ${row(fieldKind(doc.type) === 'identite' ? "Date d'expiration" : 'Échéance, fin de validité', formatDateFR(doc.expiryDate))}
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
  document.querySelector('.viewer')?.remove();
  const share = canShareFiles([obj.file]);
  const el = document.createElement('div');
  el.className = 'viewer';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', obj.file.name);
  el.innerHTML = `
    <div class="viewer-top">
      <button class="viewer-btn" data-v="close" aria-label="Fermer">✕</button>
      <span class="viewer-name">${esc(obj.file.name)}</span>
      ${share
        ? `<button class="viewer-btn" data-v="share">${ICON.download}<span>Enregistrer</span></button>`
        : `<a class="viewer-btn" href="${obj.url}" download="${esc(obj.file.name)}">${ICON.download}<span>Télécharger</span></a>`}
    </div>
    <div class="viewer-body"><img src="${obj.url}" alt="${esc(obj.file.name)}"></div>`;
  const close = () => {
    el.remove();
    document.body.classList.remove('no-scroll');
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e) => e.key === 'Escape' && close();
  el.addEventListener('click', (e) => {
    const v = e.target.closest('[data-v]')?.dataset.v;
    if (v === 'close' || e.target.classList.contains('viewer-body')) close();
    if (v === 'share') shareFiles([obj.file]);
  });
  document.addEventListener('keydown', onKey);
  document.body.classList.add('no-scroll');
  document.body.appendChild(el);
  el.querySelector('[data-v="close"]').focus();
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
  const doc = existing ?? { type: (TYPES_BY_MODULE[moduleId] ?? TYPES_BY_MODULE.identite)[0].id, ownerId: params.get('owner') || admin?.id, visibility: GROUP_IDS.parents, files: [] };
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
        <label data-expiry><span data-lbl="expiryDate">Date d'expiration</span><input name="expiryDate" type="date" value="${esc(doc.expiryDate)}"></label>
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
    const type = form.elements.type.value;
    const kind = fieldKind(type);
    form.querySelector('[data-lbl="issuer"]').textContent = ISSUER_LABEL[kind];
    form.querySelector('[data-lbl="issueDate"]').textContent = DATE_LABEL[kind];
    form.querySelector('[data-lbl="expiryDate"]').textContent = kind === 'identite' ? "Date d'expiration" : 'Échéance, fin de validité';
    form.elements.issuer.placeholder = { sante: 'Ex. : Dr Martin, CHU de Lyon', identite: 'Ex. : Préfecture du Rhône', autre: 'Ex. : Lydec, Wafa Assurance, école…' }[kind];
    form.querySelector('[data-id-only]').hidden = kind === 'sante';
    form.querySelector('[data-health-only]').hidden = kind !== 'sante';
    form.querySelector('[data-expiry]').hidden = !showExpiry(type) && !form.elements.expiryDate.value;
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
  let formResult = null;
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
        ${line('Rangé dans', moduleName(r.module))}
        ${line(ISSUER_LABEL[fieldKind(r.type)], r.issuer)}
        ${line(DATE_LABEL[fieldKind(r.type)], formatDateFR(r.issueDate))}
        ${line(fieldKind(r.type) === 'identite' ? 'Expire le' : 'Échéance', formatDateFR(r.expiryDate))}
      </dl>
      ${r.holderName && !owner ? personProposal(r.holderName, 'data-sg-person', r.relationHint) : ''}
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
      const hint = box._result.relationHint;
      p.innerHTML = `<p>${ICON.check}<span>${choice === 'add' ? `${esc(box._result.holderName)} sera ajouté(e) au foyer${hint ? ` comme ${esc(relationLabel(hint.relation).toLowerCase())} : vérifiez le lien` : ' : choisissez le lien de parenté'} après « Valider et remplir ».` : 'Ce nom ne sera pas pris en compte.'}</span></p>`;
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
        if (r.relationHint) setField('newRelation', r.relationHint.relation);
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
      formResult = analyzeTexts(texts, memberList);
      showSuggestion(formResult);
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
      for (const s of scans) toStore.push({ bytes: new Uint8Array(await s.file.arrayBuffer()), mime: s.file.type, name: s.file.name });
      for (const file of newFiles) toStore.push(await prepareFile(file));
      for (const prepared of toStore) kept.push(await encryptAndStore(prepared));
      const ownerId = newPerson
        ? await ensureMember(String(f.get('newName')), f.get('newRelation'), norm(f.get('newName')).trim() === norm(formResult?.holderName).trim() ? formResult : {})
        : f.get('ownerId');
      if (!newPerson) await enrichMember(ownerId, formResult);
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
      <label>Date de naissance (facultatif)<input name="birthDate" type="date" value="${esc(existing?.birthDate)}"></label>
      <p class="hint">Sert à deviner le lien de parenté des personnes lues sur les documents. Elle est remplie toute seule quand vous importez une pièce d’identité.</p>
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
      ? { ...existing, name: f.get('name').trim(), role: isAdmin ? 'admin' : f.get('role'), relation, birthDate: f.get('birthDate') || '' }
      : { id: uid(), kind: 'member', name: f.get('name').trim(), role: f.get('role'), relation, birthDate: f.get('birthDate') || '', color: state.members.size % 8 };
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
const importer = { items: [], running: false, visibility: null, decisions: new Map() };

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
    include: item.fields?.include ?? true,
    type: r?.type ?? 'autre',
    specialty: r?.specialty ?? '',
    ownerId: r?.ownerId ?? admin?.id,
    newName: unknown ? r.holderName : '',
    // Lien de parenté deviné (nom de famille, âge, « fils de… ») : proposé, à confirmer.
    newRelation: unknown ? (r.relationHint?.relation ?? '') : '',
    proposal: unknown ? 'ask' : '',
    number: r?.number ?? '',
    issuer: r?.issuer ?? '',
    issueDate: r?.issueDate ?? '',
    expiryDate: r?.expiryDate ?? '',
    title: r?.titleHint ?? (r ? '' : base.slice(0, 80)),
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
  if (!item.fields.include) return '<span class="badge muted">Ne sera pas importé</span>';
  if (item.diag?.error) return '<span class="badge bad">Lecture échouée</span>';
  if (!item.result) return item.kind === 'other' ? '<span class="badge muted">À compléter</span>' : '<span class="badge bad">Non reconnu</span>';
  if (item.result.confidence === 'faible') return '<span class="badge warn">À classer</span>';
  return item.result.confidence === 'sure' ? '<span class="badge good">Lecture sûre</span>' : '<span class="badge warn">À vérifier</span>';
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
  if (r.confidence === 'faible')
    return box('warn', 'Texte lu, mais type de document non reconnu : il sera rangé dans « Autres documents ». Choisissez un type plus précis dans la liste si vous le connaissez.', retry + rescan);
  const missing = [];
  if (!r.ownerId && !r.holderName) missing.push('la personne concernée');
  if (r.module === 'sante' && !r.issueDate) missing.push('la date du document');
  if (r.module === 'sante' && !r.issuer) missing.push('le médecin ou l’établissement');
  if (r.module !== 'sante' && ['cni', 'passeport', 'permis', 'sejour'].includes(r.type) && !r.expiryDate) missing.push('la date d’expiration');
  if (missing.length) return box('warn', `Lu en partie : je n’ai pas trouvé ${missing.join(', ')}. Complétez ci-dessous, ou relancez l’analyse avec une meilleure photo.`, rescan + replace);
  return '';
}

function importCard(item, i) {
  const f = item.fields;
  const thumb = item.thumbUrl ? `<img src="${item.thumbUrl}" alt="">` : ICON.file;
  // Déjà enregistré (validation document par document) : on peut encore l'annuler.
  if (item.saved) {
    const doc = state.docs.get(item.saved.docId);
    return `<article class="imp-card saved" id="imp-${item.id}" data-i="${i}">
      <div class="imp-head">
        <span class="imp-thumb">${thumb}</span>
        <span class="imp-name"><strong>${esc(doc ? docTitle(doc) : item.file.name)}</strong><small>${esc([item.file.name, doc ? memberName(doc.ownerId) : '', doc ? moduleName(doc.module) : ''].filter(Boolean).join(' · '))}</small><span class="badge good">${ICON.check} Enregistré</span></span>
        <button type="button" class="btn small" data-imp-act="undo">Annuler l’import</button>
      </div>
    </article>`;
  }
  const ready = item.status === 'done';
  const skipped = ready && !f.include;
  const kind = ready ? fieldKind(f.type) : '';
  const specialtyOpts = `<option value="">Non précisée</option>${SPECIALTIES.map((x) => `<option value="${x.id}" ${x.id === f?.specialty ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}`;
  const fields = !ready
    ? ''
    : kind === 'sante'
      ? `<label>Date du document<input data-f="issueDate" type="date" value="${esc(f.issueDate)}"></label>
      <label>Médecin ou établissement<input data-f="issuer" value="${esc(f.issuer)}" maxlength="80" placeholder="Facultatif"></label>`
      : kind === 'identite'
        ? `<label>Numéro<input data-f="number" value="${esc(f.number)}" maxlength="60" autocomplete="off"></label>
      <label>Expire le<input data-f="expiryDate" type="date" value="${esc(f.expiryDate)}"></label>
      <label>Délivré le<input data-f="issueDate" type="date" value="${esc(f.issueDate)}"></label>`
        : `<label>Organisme, entreprise<input data-f="issuer" value="${esc(f.issuer)}" maxlength="80" placeholder="Facultatif"></label>
      <label>Date du document<input data-f="issueDate" type="date" value="${esc(f.issueDate)}"></label>
      ${showExpiry(f.type) ? `<label>Échéance, fin de validité<input data-f="expiryDate" type="date" value="${esc(f.expiryDate)}"></label>` : ''}
      <label>Numéro, référence<input data-f="number" value="${esc(f.number)}" maxlength="60" autocomplete="off" placeholder="Facultatif"></label>`;
  return `<article class="imp-card ${item.status}${skipped ? ' skipped' : ''}" id="imp-${item.id}" data-i="${i}">
    <div class="imp-head">
      <span class="imp-thumb">${thumb}</span>
      <span class="imp-name"><strong>${esc(item.file.name)}</strong><small>${formatSize(item.file.size)}${item.pages > 1 ? ` · ${item.pages} pages` : ''}</small>${importStatus(item)}</span>
      ${ready ? `<label class="imp-keep"><input type="checkbox" data-imp-keep ${f.include ? 'checked' : ''}><span>Importer</span></label>` : ''}
      <button type="button" class="icon-btn" data-imp-remove="${item.id}" aria-label="Retirer ${esc(item.file.name)}">×</button>
    </div>
    ${skipped ? '' : importReason(item)}
    ${
      ready && !skipped
        ? `<p class="imp-class">${moduleIcon(moduleOfType(f.type))}<span>Rangé dans <strong>${esc(moduleName(moduleOfType(f.type)))}</strong></span></p>
    <div class="imp-fields">
      <label>Type<select data-f="type">${typeOptions(f.type)}</select></label>
      ${kind === 'sante' ? `<label>Spécialité<select data-f="specialty">${specialtyOpts}</select></label>` : ''}
      ${f.proposal === 'ask' ? personProposal(f.newName, 'data-imp-person', item.result?.relationHint) : ''}
      <div class="imp-person">${personField('data-f', f)}${f.ownerId === NEW_PERSON && item.result?.relationHint && f.newRelation === item.result.relationHint.relation ? `<p class="hint rel-hint">Lien proposé d’après le document : ${esc(item.result.relationHint.reason)}. Modifiez-le s’il est faux.</p>` : ''}</div>
      ${fields}
      <label class="imp-wide">Intitulé<input data-f="title" value="${esc(f.title)}" maxlength="80" placeholder="Facultatif"></label>
    </div>
    <div class="imp-card-actions"><button type="button" class="btn small" data-imp-act="skip">Ne pas importer</button><button type="button" class="btn small primary" data-imp-act="save">${ICON.check}<span>Enregistrer ce document</span></button></div>`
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
        <label class="btn primary big file-btn">${ICON.camera}<span>Choisir plusieurs photos</span><input type="file" id="imp-photos" accept="image/*" multiple aria-label="Choisir plusieurs photos dans la photothèque"></label>
        <label class="btn big file-btn">${ICON.upload}<span>PDF et autres fichiers</span><input type="file" id="imp-files" accept="${FILE_ACCEPT}" multiple aria-label="Choisir des PDF ou d’autres fichiers"></label>
        <button type="button" class="btn big" id="imp-scan">${ICON.camera}<span>Scanner un document</span></button>
      </div>
      <p class="hint">Dans la photothèque, touchez les photos une à une pour en sélectionner plusieurs, puis « Ajouter ». Chaque photo devient un document.</p>
      <p class="drop-pc">Sur ordinateur, vous pouvez aussi glisser les fichiers ici.</p>
    </section>
    <section id="imp-list-wrap" hidden>
      <div class="section-head"><h2>À valider <span class="count-pill" id="imp-count"></span></h2>
        <label class="imp-vis">Visible par<select id="imp-vis">${groups().map((g) => `<option value="${esc(g.id)}" ${g.id === importer.visibility ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select></label></div>
      <p class="hint imp-help">Validez chaque document avec « Enregistrer ce document » (vous pourrez encore l’annuler), ou tous d’un coup en bas. Le choix de la personne vaut pour les autres documents au même nom.</p>
      <div id="imp-list" class="imp-list"></div>
      <p class="imp-cancel"><button type="button" class="btn small danger" id="imp-cancel">Annuler l’import</button></p>
    </section>
    <div class="imp-bar" id="imp-bar" hidden><button type="button" class="btn primary big" id="imp-save"></button></div>
    <p class="manual-link">Pas de fichier ? <a href="#/doc/new">Saisir un document à la main</a></p>
  `,
    { back: '#/' },
  );
  const list = document.getElementById('imp-list');
  const itemOf = (el) => importer.items[Number(el.closest('.imp-card')?.dataset.i)];
  const renderAll = () => {
    document.getElementById('imp-list-wrap').hidden = !importer.items.length;
    document.getElementById('imp-count').textContent = importer.items.length;
    list.innerHTML = importer.items.map(importCard).join('');
    updateBar();
  };
  const updateCard = (item) => {
    const el = document.getElementById(`imp-${item.id}`);
    if (!el) return;
    el.outerHTML = importCard(item, importer.items.indexOf(item));
    updateBar();
  };
  const updateBar = () => {
    const bar = document.getElementById('imp-bar');
    if (!bar) return;
    const ok = importer.items.filter((x) => !x.saved && x.status === 'done' && x.fields.include);
    const saved = importer.items.filter((x) => x.saved).length;
    const pending = importer.items.filter((x) => x.status === 'wait' || x.status === 'busy').length;
    bar.hidden = !importer.items.length;
    const btn = document.getElementById('imp-save');
    btn.disabled = pending > 0 || (!ok.length && !saved);
    btn.innerHTML = pending
      ? `<span class="spinner tiny" aria-hidden="true"></span><span>Analyse en cours (${importer.items.length - pending}/${importer.items.length})…</span>`
      : ok.length
        ? `${ICON.check}<span>Enregistrer ${ok.length} document${ok.length > 1 ? 's' : ''}${saved ? ` restant${ok.length > 1 ? 's' : ''}` : ''}</span>`
        : saved
          ? `${ICON.check}<span>Terminer (${saved} enregistré${saved > 1 ? 's' : ''})</span>`
          : '<span>Aucun document à enregistrer</span>';
  };

  // Enregistre un document de la liste. Renvoie ce qu'il faut pour l'annuler.
  const saveItem = async (item) => {
    const prepared = item.fromScan
      ? { bytes: new Uint8Array(await item.file.arrayBuffer()), mime: item.file.type, name: item.file.name }
      : await prepareFile(item.file);
    const meta = await encryptAndStore(prepared);
    const f = item.fields;
    const r = item.result;
    let memberId = '';
    let ownerId = f.ownerId;
    if (f.ownerId === NEW_PERSON) {
      const before = state.members.size;
      const fromDoc = r?.holderName && norm(r.holderName).trim() === norm(f.newName).trim();
      ownerId = await ensureMember(f.newName, f.newRelation, fromDoc ? r : {});
      if (state.members.size > before) memberId = ownerId;
      // Les autres documents de cette personne la retrouvent dans le foyer.
      const key = readNameKey(item) || norm(f.newName).trim();
      importer.decisions.set(key, { ownerId, newName: '', newRelation: '' });
      for (const other of importer.items) {
        if (other === item || other.saved || !other.fields) continue;
        const same = readNameKey(other) === key || (other.fields.ownerId === NEW_PERSON && norm(other.fields.newName).trim() === norm(f.newName).trim());
        if (same) Object.assign(other.fields, { ownerId, newName: '', newRelation: '', proposal: '' });
      }
    } else await enrichMember(ownerId, r);
    const health = isHealth(f.type);
    const doc = {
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
      expiryDate: showExpiry(f.type) ? f.expiryDate : '',
      visibility: importer.visibility,
      notes: '',
      files: [meta],
    };
    await save(doc);
    item.saved = { docId: doc.id, fileId: meta.id, memberId };
    return doc;
  };

  // Annule l'import d'un document déjà enregistré (et la personne ajoutée pour lui seul).
  const undoItem = async (item) => {
    const { docId, fileId, memberId } = item.saved;
    const doc = state.docs.get(docId);
    if (fileId) await S.deleteBlob(fileId);
    if (doc) await remove(doc);
    if (memberId && ![...state.docs.values()].some((d) => d.ownerId === memberId)) {
      const m = state.members.get(memberId);
      if (m) {
        for (const g of state.groups.values()) if (g.memberIds?.includes(memberId)) await save({ ...g, memberIds: g.memberIds.filter((x) => x !== memberId) });
        await remove(m);
        for (const other of importer.items) if (other.fields?.ownerId === memberId && !other.saved) importDefaults(other);
        importer.decisions.clear();
      }
    }
    item.saved = null;
  };

  const missingPerson = (x) => x.fields.ownerId === NEW_PERSON && (!x.fields.newName.trim() || !x.fields.newRelation);

  const process = async () => {
    if (importer.running) return;
    importer.running = true;
    try {
      for (const item of importer.items) {
        if (item.status !== 'wait' || item.saved) continue;
        item.status = 'busy';
        updateCard(item);
        item.diag = { auto: autoOn, ocr: ocrSupported(), textChars: 0, error: '' };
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
        } catch (err) {
          console.warn('Analyse', err);
          item.result = null;
          item.diag.error = /password|mot de passe/i.test(String(err?.message)) ? 'PDF protégé par un mot de passe' : 'fichier illisible ou abîmé';
        }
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
    Object.assign(item, { file, kind, pages: extra.pages ?? 1, images: extra.images, fromScan: !!extra.fromScan, status: 'wait', result: null, diag: null, error: '', thumbUrl: '' });
    if (item.fields) item.fields = { include: item.fields.include };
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
        item.status = 'done';
        item.diag = { auto: autoOn, ocr: true, textChars: 0, error: '' };
        importDefaults(item);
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

  for (const input of ['imp-files', 'imp-photos'])
    document.getElementById(input).addEventListener('change', (e) => {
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
    const saved = importer.items.filter((x) => x.saved).length;
    if (!confirm(`Annuler l’import ? Les documents encore dans la liste ne seront pas enregistrés.${saved ? ` Les ${saved} déjà enregistrés un par un sont conservés (touchez « Annuler l’import » sur leur carte pour les retirer).` : ''}`)) return;
    for (const x of importer.items) if (x.thumbUrl) URL.revokeObjectURL(x.thumbUrl);
    importer.items = [];
    importer.decisions.clear();
    renderAll();
    toast(saved ? `Import arrêté : ${saved} document${saved > 1 ? 's' : ''} déjà enregistré${saved > 1 ? 's' : ''} conservé${saved > 1 ? 's' : ''}.` : 'Import annulé : rien n’a été enregistré.');
  });

  const refresh = (items) => items.forEach(updateCard);

  list.addEventListener('click', (e) => {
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
      if (act.dataset.impAct === 'skip') {
        item.fields.include = false;
        return updateCard(item);
      }
      if (act.dataset.impAct === 'save' || act.dataset.impAct === 'undo') {
        if (act.dataset.impAct === 'save' && missingPerson(item)) return toast('Indiquez le nom et le lien de parenté de la personne concernée.', 'error');
        act.disabled = true;
        (async () => {
          try {
            if (act.dataset.impAct === 'save') {
              const doc = await saveItem(item);
              toast(`Enregistré dans « ${moduleName(doc.module)} ».`, 'success');
            } else {
              await undoItem(item);
              toast('Import annulé pour ce document : il a été retiré du coffre.');
            }
          } catch (err) {
            console.error(err);
            toast(act.dataset.impAct === 'save' ? "Impossible d'enregistrer ce document." : "Impossible d'annuler cet import.", 'error');
          }
          renderAll();
        })();
        return;
      }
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
      return updateCard(item);
    }
    const field = e.target.dataset.f;
    if (!field || !item.fields) return;
    item.fields[field] = e.target.value;
    if (field === 'ownerId') item.fields.proposal = '';
    // Personne : le choix vaut pour les autres documents au même nom.
    const others = ['ownerId', 'newName', 'newRelation'].includes(field) ? propagatePerson(item) : [];
    // Le type peut changer d'espace (champs différents) ; « Nouvelle personne » affiche ses champs.
    if (field === 'type' || field === 'ownerId') updateCard(item);
    refresh(others);
  });
  list.addEventListener('input', (e) => {
    const field = e.target.dataset.f;
    const item = itemOf(e.target);
    if (field && item?.fields) item.fields[field] = e.target.value;
  });

  document.getElementById('imp-save').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const ready = importer.items.filter((x) => !x.saved && x.status === 'done' && x.fields.include);
    const savedBefore = importer.items.filter((x) => x.saved);
    if (!ready.length && !savedBefore.length) return;
    const skipped = importer.items.filter((x) => !x.saved).length - ready.length;
    const missing = ready.find(missingPerson);
    if (missing) {
      document.getElementById(`imp-${missing.id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return toast(`« ${missing.file.name} » : indiquez le nom et le lien de parenté de la personne concernée.`, 'error');
    }
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner tiny" aria-hidden="true"></span><span>Chiffrement et enregistrement…</span>';
    const modulesSaved = new Set(savedBefore.map((x) => state.docs.get(x.saved.docId)?.module).filter(Boolean));
    try {
      for (const item of ready) modulesSaved.add((await saveItem(item)).module);
      const total = ready.length + savedBefore.length;
      // Les documents décochés sont abandonnés : l'import est terminé.
      for (const x of importer.items) if (x.thumbUrl) URL.revokeObjectURL(x.thumbUrl);
      importer.items = [];
      importer.decisions.clear();
      toast(`${total} document${total > 1 ? 's enregistrés' : ' enregistré'}${skipped ? ` · ${skipped} non importé${skipped > 1 ? 's' : ''}` : ''}.`, 'success');
      go(modulesSaved.size === 1 ? `#/module/${[...modulesSaved][0]}` : '#/');
    } catch (err) {
      console.error(err);
      toast("Impossible d'enregistrer ces documents.", 'error');
      renderAll();
    }
  });

  renderAll();
  if (params?.get('scan') === '1') {
    history.replaceState(null, '', '#/import');
    setTimeout(scan, 0);
  }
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
  if (p[0] === 'module') return viewModule(p[1]);
  if (p[0] === 'import') return viewImport(params);
  if (p[0] === 'doc' && p[1] === 'new') return viewDocForm(null, params);
  if (p[0] === 'doc' && p[2] === 'edit') return viewDocForm(p[1], params);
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
