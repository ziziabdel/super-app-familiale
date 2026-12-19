// Banc d'essai de la lecture des photos : documents photographiés dans de mauvaises
// conditions (de biais, ombre, flou, faible lumière, de loin, à l'envers, compression).
// Mesure la part des mots attendus retrouvés et si le document est bien classé.
// Lancer : node tests/bench-ocr.cjs   (variable BENCH_ONLY=nom pour un seul document)
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');

const PORT = 8781;
const BASE = `http://127.0.0.1:${PORT}/`;
const OUT = path.join(__dirname, 'screenshots', 'bench');

const A4 = (body) => `<div style="width:794px;min-height:1123px;background:#fbfaf6;padding:56px 60px;box-sizing:border-box;font-family:Arial,Helvetica,sans-serif;color:#1a1a1a;font-size:15px;line-height:1.55">${body}</div>`;

const DOCS = [
  {
    name: 'salaire',
    type: 'salaire',
    words: ['BULLETIN', 'PAIE', 'MADEC', 'SALAIRE', 'BASE', 'COTISATIONS', 'CNSS', 'NET', 'PAYER', 'ZIZI', 'ABDELAZIZ', 'NOVEMBRE', 'MATRICULE', 'ANCIENNETE'],
    html: A4(`<div style="display:flex;justify-content:space-between"><div><b style="font-size:20px">MADEC HPC S.A.</b><br>Zone industrielle Ouled Saleh<br>Casablanca</div><div style="text-align:right"><b style="font-size:22px">BULLETIN DE PAIE</b><br>Période : novembre 2026<br>Du 01/11/2026 au 30/11/2026</div></div>
      <div style="margin-top:28px;border:1px solid #999;padding:10px">Salarié : M. ZIZI Abdelaziz<br>Matricule : 1204 &nbsp;&nbsp; N° CNSS : 123456789<br>Fonction : Directeur Général Adjoint<br>Date d'entrée : 01/08/2024 &nbsp; Ancienneté : 2 ans</div>
      <table style="width:100%;margin-top:24px;border-collapse:collapse;font-size:14px">${[['Salaire de base', '30 000,00'], ['Prime d’ancienneté', '1 500,00'], ['Indemnité de transport', '500,00'], ['Cotisation CNSS', '-268,80'], ['Cotisation AMO', '-678,00'], ['IGR', '-6 742,20']].map(([a, b]) => `<tr><td style="border-bottom:1px solid #ccc;padding:6px">${a}</td><td style="border-bottom:1px solid #ccc;padding:6px;text-align:right">${b}</td></tr>`).join('')}</table>
      <div style="margin-top:24px;text-align:right;font-size:18px"><b>Net à payer : 24 311,00 MAD</b></div>`),
  },
  {
    name: 'lydec',
    type: 'energie',
    words: ['LYDEC', 'FACTURE', 'ELECTRICITE', 'CLIENT', 'ALAOUI', 'FATIMA', 'CONSOMMATION', 'KWH', 'INDEX', 'COMPTEUR', 'MONTANT', 'TOTAL'],
    html: A4(`<b style="font-size:30px;color:#0b4f8a">LYDEC</b><div style="font-size:22px;margin-top:10px"><b>Facture d'électricité et d'eau</b></div>
      <div style="margin-top:20px">Client : Mme ALAOUI Fatima Zahra<br>Adresse : 12 rue des Iris, Casablanca<br>N° de contrat : 4500123987<br>Date de facture : 05/12/2026</div>
      <table style="width:100%;margin-top:24px;border-collapse:collapse">${[['Ancien index', '18 220'], ['Nouvel index', '18 532'], ['Consommation', '312 kWh'], ['Redevance compteur', '12,50'], ['TVA', '38,40'], ['Montant total TTC', '421,30 MAD']].map(([a, b]) => `<tr><td style="border-bottom:1px solid #ccc;padding:6px">${a}</td><td style="text-align:right;border-bottom:1px solid #ccc">${b}</td></tr>`).join('')}</table>`),
  },
  {
    name: 'scolarite',
    type: 'certificat_scolarite',
    words: ['CERTIFICAT', 'SCOLARITE', 'GROUPE', 'SCOLAIRE', 'IRIS', 'SOUSSIGNE', 'ELEVE', 'ZIZI', 'YASMINE', 'INSCRITE', 'CLASSE', 'ANNEE'],
    html: A4(`<div style="text-align:center"><b style="font-size:20px">GROUPE SCOLAIRE LES IRIS</b><br>Enseignement privé – Casablanca</div>
      <div style="text-align:center;margin:60px 0 40px;font-size:26px"><b>CERTIFICAT DE SCOLARITÉ</b></div>
      <p style="font-size:17px">Je soussigné, directeur du Groupe Scolaire Les Iris, certifie que l'élève :</p>
      <p style="font-size:17px">Nom : ZIZI<br>Prénom : Yasmine<br>Née le 14/09/2012 à Casablanca</p>
      <p style="font-size:17px">est régulièrement inscrite dans notre établissement en classe de troisième pour l'année scolaire 2026-2027.</p>
      <p style="font-size:17px">Ce certificat est délivré pour servir et valoir ce que de droit.</p><p style="text-align:right;margin-top:60px">Fait à Casablanca, le 02/10/2026</p>`),
  },
  {
    name: 'ordonnance',
    type: 'ordonnance',
    words: ['DOCTEUR', 'BENNANI', 'CARDIOLOGIE', 'ORDONNANCE', 'ZIZI', 'MOHAMED', 'COMPRIME', 'MATIN', 'SOIR', 'JOURS', 'BISOPROLOL', 'KARDEGIC'],
    html: A4(`<div><b style="font-size:20px">Docteur Karim BENNANI</b><br>Cardiologie – Maladies cardio-vasculaires<br>Cabinet médical Anfa, Casablanca<br>Tél. 05 22 00 00 00</div>
      <div style="text-align:right;margin-top:20px">Casablanca, le 10/12/2026</div>
      <div style="text-align:center;margin:40px 0;font-size:24px"><b>ORDONNANCE</b></div>
      <p style="font-size:17px">Patient : M. ZIZI Mohamed</p>
      <p style="font-size:17px">1. BISOPROLOL 5 mg : 1 comprimé le matin pendant 90 jours</p>
      <p style="font-size:17px">2. KARDEGIC 75 mg : 1 sachet le soir pendant 90 jours</p>
      <p style="font-size:17px">3. Bilan lipidique dans 3 mois</p>`),
  },
  {
    name: 'carte-cnss',
    type: 'vitale',
    words: ['ROYAUME', 'MAROC', 'CAISSE', 'NATIONALE', 'SECURITE', 'SOCIALE', 'CARTE', 'IMMATRICULATION', 'CNSS', 'ZIZI', 'ABDELAZIZ', 'AMO'],
    card: true,
    html: `<div style="width:640px;height:404px;border-radius:24px;background:linear-gradient(135deg,#e8f1f7,#c9dceb);padding:26px 30px;box-sizing:border-box;font-family:Arial,sans-serif;color:#10283d">
      <div style="font-size:15px">ROYAUME DU MAROC</div><div style="font-size:18px;font-weight:bold">CAISSE NATIONALE DE SÉCURITÉ SOCIALE</div>
      <div style="margin-top:14px;font-size:22px;font-weight:bold">CARTE D'IMMATRICULATION CNSS</div>
      <div style="margin-top:22px;font-size:20px;line-height:1.6">Nom : ZIZI<br>Prénom : ABDELAZIZ<br>N° d'immatriculation : 123 456 789<br>Régime : AMO</div></div>`,
  },
];

// Conditions de prise de vue : chacune reproduit une difficulté réelle.
const SHOTS = [
  { name: 'biais-ombre', css: 'perspective(1400px) rotateX(14deg) rotateY(-8deg) rotateZ(-5deg)', shadow: 0.55, blur: 0.7, scale: 0.78, bright: 1, q: 0.72 },
  { name: 'flou-sombre', css: 'rotateZ(3deg)', shadow: 0.3, blur: 1.4, scale: 0.8, bright: 0.55, q: 0.65 },
  { name: 'de-loin', css: 'rotateZ(-2deg)', shadow: 0.2, blur: 0.6, scale: 0.5, bright: 0.9, q: 0.7 },
  { name: 'a-l-envers', css: 'rotateZ(181deg)', shadow: 0.35, blur: 0.6, scale: 0.78, bright: 0.95, q: 0.72 },
  { name: 'de-cote', css: 'rotateZ(88deg)', shadow: 0.3, blur: 0.6, scale: 0.72, bright: 0.95, q: 0.72 },
];

const normWord = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();

(async () => {
  const { serve } = await import('./serve.mjs');
  const server = await serve(PORT);
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(BASE);
  const only = process.env.BENCH_ONLY;
  const rows = [];
  for (const doc of DOCS.filter((d) => !only || d.name === only)) {
    for (const shot of SHOTS) {
      const W = 1600;
      const H = 1200;
      // Échelle 2 : 3200 × 2400 px, proche d'une photo de téléphone.
      const snap = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 2 });
      await snap.setContent(`<body style="margin:0;width:${W}px;height:${H}px;overflow:hidden;background:#5b4a3a url('data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%2240%22 height=%2240%22><rect width=%2240%22 height=%2240%22 fill=%22%235b4a3a%22/><path d=%22M0 20h40M0 5h40%22 stroke=%22%23675442%22 stroke-width=%223%22/></svg>');display:grid;place-items:center">
        <div style="transform:${shot.css} scale(${shot.scale * (doc.card ? 1.25 : 0.95)});filter:blur(${shot.blur}px) brightness(${shot.bright});box-shadow:0 20px 40px rgba(0,0,0,.5);position:relative">${doc.html}
          <div style="position:absolute;inset:0;background:linear-gradient(115deg,rgba(0,0,0,${shot.shadow}) 0%,rgba(0,0,0,${shot.shadow * 0.5}) 35%,rgba(0,0,0,0) 60%)"></div></div></body>`);
      const file = path.join(OUT, `${doc.name}-${shot.name}.jpg`);
      await snap.screenshot({ path: file, type: 'jpeg', quality: Math.round(shot.q * 100) });
      await snap.close();
      const dataUrl = fs.readFileSync(file).toString('base64');
      const t0 = Date.now();
      const res = await page.evaluate(async (url) => {
        const { readImages } = await import('/js/ocr.js');
        const { analyzeTexts } = await import('/js/recognize.js');
        const bin = atob(url);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const blob = new Blob([bytes], { type: 'image/jpeg' });
        const texts = await readImages([blob]);
        const r = analyzeTexts(texts, [{ id: 'me', name: 'Abdelaziz Zizi', relation: 'moi', role: 'admin' }]);
        return { text: texts.join('\n'), type: r?.type ?? null };
      }, dataUrl);
      const ms = Date.now() - t0;
      const found = new Set(normWord(res.text).split(/[^A-Z0-9]+/));
      const hits = doc.words.filter((w) => found.has(w)).length;
      rows.push({ doc: doc.name, shot: shot.name, recall: hits / doc.words.length, ok: res.type === doc.type, got: res.type, ms });
      console.log(`${doc.name.padEnd(11)} ${shot.name.padEnd(12)} mots ${String(hits).padStart(2)}/${doc.words.length}  ${res.type === doc.type ? 'classé ✓' : `classé ✗ (${res.type})`}  ${(ms / 1000).toFixed(1)} s`);
    }
  }
  const avg = rows.reduce((s, r) => s + r.recall, 0) / rows.length;
  const ok = rows.filter((r) => r.ok).length;
  const time = rows.reduce((s, r) => s + r.ms, 0) / rows.length;
  console.log(`\nMots retrouvés : ${(avg * 100).toFixed(0)} %  ·  Bien classés : ${ok}/${rows.length}  ·  Temps moyen : ${(time / 1000).toFixed(1)} s`);
  await browser.close();
  server.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
