// Liste des modules prévus par le cahier des charges.
// « always » : affiché sur l'accueil même vide ; les autres espaces actifs apparaissent
// dès qu'ils contiennent un document.

export const MODULES = [
  { id: 'identite', name: 'Identité et papiers', enabled: true, always: true },
  { id: 'sante', name: 'Santé', enabled: true, always: true },
  { id: 'finances', name: 'Finances et impôts', enabled: true },
  { id: 'travail', name: 'Travail et carrière', enabled: true },
  { id: 'assurances', name: 'Assurances et protection sociale', enabled: true },
  { id: 'logement', name: 'Logement et propriété', enabled: true },
  { id: 'vehicules', name: 'Véhicules', enabled: true },
  { id: 'garanties', name: 'Achats et garanties', enabled: true },
  { id: 'contrats', name: 'Contrats et abonnements', enabled: true },
  { id: 'scolarite', name: 'Scolarité et enfants', enabled: true },
  { id: 'voyages', name: 'Voyages', enabled: true },
  { id: 'animaux', name: 'Animaux', enabled: true },
  { id: 'divers', name: 'Autres documents', enabled: true },
  { id: 'contacts', name: 'Contacts utiles et adresses', enabled: false },
  { id: 'agenda', name: 'Agenda', enabled: false },
  { id: 'urgence', name: 'Urgence et succession', enabled: false },
  { id: 'photos', name: 'Photos et souvenirs', enabled: false },
  { id: 'motsdepasse', name: 'Identifiants et mots de passe', enabled: false },
  { id: 'loisirs', name: 'Loisirs et associations', enabled: false },
];

// Types de documents : le type choisi décide de l'espace où le document est rangé.
export const ID_TYPES = [
  { id: 'cni', label: "Carte d'identité" },
  { id: 'passeport', label: 'Passeport' },
  { id: 'permis', label: 'Permis de conduire' },
  { id: 'sejour', label: 'Titre de séjour' },
  { id: 'visa', label: 'Visa' },
  { id: 'livret', label: 'Livret de famille' },
  { id: 'naissance', label: 'Acte de naissance' },
  { id: 'mariage', label: 'Acte de mariage' },
  { id: 'vitale', label: 'Carte CNSS (AMO)' },
  { id: 'electorale', label: 'Carte électorale' },
];

export const HEALTH_TYPES = [
  { id: 'ordonnance', label: 'Ordonnance' },
  { id: 'analyses', label: "Résultats d'analyses" },
  { id: 'imagerie', label: 'Imagerie (radio, scanner, IRM, écho)' },
  { id: 'hospitalisation', label: "Compte rendu d'hospitalisation" },
  { id: 'operatoire', label: 'Compte rendu opératoire' },
  { id: 'consultation', label: 'Compte rendu de consultation, courrier médical' },
  { id: 'certificat', label: 'Certificat médical' },
  { id: 'vaccination', label: 'Vaccination' },
  { id: 'arret', label: 'Arrêt de travail' },
  { id: 'mutuelle', label: 'Mutuelle, tiers payant' },
  { id: 'soins', label: 'Facture, feuille de soins' },
  { id: 'sante_autre', label: 'Autre document médical' },
];

// Spécialités médicales, pour classer les documents de santé.
export const SPECIALTIES = [
  { id: 'generale', label: 'Médecine générale' },
  { id: 'cardiologie', label: 'Cardiologie' },
  { id: 'orthopedie', label: 'Orthopédie, traumatologie' },
  { id: 'rhumatologie', label: 'Rhumatologie' },
  { id: 'kine', label: 'Kinésithérapie' },
  { id: 'dentaire', label: 'Dentaire' },
  { id: 'ophtalmologie', label: 'Ophtalmologie' },
  { id: 'orl', label: 'ORL' },
  { id: 'dermatologie', label: 'Dermatologie' },
  { id: 'pediatrie', label: 'Pédiatrie' },
  { id: 'gynecologie', label: 'Gynécologie, maternité' },
  { id: 'neurologie', label: 'Neurologie' },
  { id: 'pneumologie', label: 'Pneumologie' },
  { id: 'gastro', label: 'Gastro-entérologie' },
  { id: 'endocrinologie', label: 'Endocrinologie, diabète' },
  { id: 'urologie', label: 'Urologie' },
  { id: 'nephrologie', label: 'Néphrologie' },
  { id: 'oncologie', label: 'Oncologie' },
  { id: 'psy', label: 'Psychiatrie, psychologie' },
  { id: 'radiologie', label: 'Radiologie, imagerie' },
  { id: 'biologie', label: 'Analyses, biologie' },
  { id: 'urgences', label: 'Urgences' },
  { id: 'autre', label: 'Autre spécialité' },
];

export function specialtyLabel(id) {
  return SPECIALTIES.find((x) => x.id === id)?.label ?? '';
}

// Types des autres espaces. « expires » : le document a une date de fin utile (échéance,
// fin de validité, fin de contrat) qui déclenche une alerte.
export const OTHER_TYPES = {
  finances: [
    { id: 'impot', label: 'Avis d’impôt, déclaration', short: 'Avis d’impôt' },
    { id: 'taxe', label: 'Taxe d’habitation, foncière, vignette', short: 'Taxe' },
    { id: 'releve', label: 'Relevé bancaire' },
    { id: 'rib', label: 'RIB, attestation bancaire', short: 'RIB' },
    { id: 'credit', label: 'Crédit, prêt, échéancier', short: 'Crédit', expires: true },
    { id: 'epargne', label: 'Épargne, placement, retraite', short: 'Épargne' },
    { id: 'finance_autre', label: 'Autre document financier' },
  ],
  travail: [
    { id: 'salaire', label: 'Bulletin de salaire' },
    { id: 'contrat_travail', label: 'Contrat de travail', expires: true },
    { id: 'attestation_travail', label: 'Attestation employeur, de travail', short: 'Attestation de travail' },
    { id: 'cv', label: 'CV, lettre de motivation' },
    { id: 'chomage', label: 'Chômage, retraite, caisse sociale', short: 'Retraite, chômage' },
    { id: 'travail_autre', label: 'Autre document professionnel' },
  ],
  assurances: [
    { id: 'assurance_habitation', label: 'Assurance habitation', expires: true },
    { id: 'assurance_auto', label: 'Assurance auto, moto', short: 'Assurance auto', expires: true },
    { id: 'assurance_vie', label: 'Assurance vie, prévoyance', short: 'Assurance vie' },
    { id: 'securite_sociale', label: 'Sécurité sociale, CNSS, AMO, CAF', short: 'Attestation sécurité sociale' },
    { id: 'sinistre', label: 'Sinistre, constat', short: 'Sinistre' },
    { id: 'assurance_autre', label: 'Autre attestation d’assurance', short: 'Assurance', expires: true },
  ],
  logement: [
    { id: 'bail', label: 'Bail, contrat de location', short: 'Bail', expires: true },
    { id: 'quittance', label: 'Quittance de loyer' },
    { id: 'titre_propriete', label: 'Titre de propriété, acte notarié', short: 'Titre de propriété' },
    { id: 'energie', label: 'Facture eau, électricité, gaz', short: 'Facture d’énergie' },
    { id: 'travaux', label: 'Devis, facture de travaux', short: 'Travaux' },
    { id: 'syndic', label: 'Syndic, copropriété', short: 'Syndic' },
    { id: 'logement_autre', label: 'Autre document logement' },
  ],
  vehicules: [
    { id: 'carte_grise', label: 'Carte grise' },
    { id: 'controle_technique', label: 'Contrôle technique, visite technique', short: 'Contrôle technique', expires: true },
    { id: 'entretien', label: 'Entretien, réparation', short: 'Entretien' },
    { id: 'amende', label: 'Amende, contravention', short: 'Amende' },
    { id: 'vehicule_autre', label: 'Autre document véhicule' },
  ],
  garanties: [
    { id: 'facture', label: 'Facture d’achat' },
    { id: 'garantie', label: 'Garantie, extension de garantie', short: 'Garantie', expires: true },
    { id: 'notice', label: 'Notice, mode d’emploi', short: 'Notice' },
    { id: 'garantie_autre', label: 'Autre justificatif d’achat' },
  ],
  contrats: [
    { id: 'telephone', label: 'Téléphone, internet', short: 'Facture téléphone' },
    { id: 'abonnement', label: 'Abonnement', expires: true },
    { id: 'contrat', label: 'Contrat', expires: true },
    { id: 'contrat_autre', label: 'Autre contrat' },
  ],
  scolarite: [
    { id: 'certificat_scolarite', label: 'Certificat de scolarité, inscription', short: 'Certificat de scolarité' },
    { id: 'bulletin', label: 'Bulletin scolaire, relevé de notes', short: 'Bulletin scolaire' },
    { id: 'diplome', label: 'Diplôme, attestation de réussite', short: 'Diplôme' },
    { id: 'scolarite_facture', label: 'Frais de scolarité, cantine', short: 'Frais de scolarité' },
    { id: 'scolarite_autre', label: 'Autre document scolaire' },
  ],
  voyages: [
    { id: 'billet', label: 'Billet, carte d’embarquement', short: 'Billet' },
    { id: 'reservation', label: 'Réservation hôtel, location', short: 'Réservation' },
    { id: 'voyage_autre', label: 'Autre document de voyage' },
  ],
  animaux: [
    { id: 'veterinaire', label: 'Carnet de santé, vétérinaire', short: 'Vétérinaire' },
    { id: 'animal_autre', label: 'Autre document animal' },
  ],
  divers: [
    { id: 'courrier', label: 'Courrier, lettre', short: 'Courrier' },
    { id: 'attestation', label: 'Attestation' },
    { id: 'autre', label: 'Autre document' },
  ],
};

export const TYPES_BY_MODULE = { identite: ID_TYPES, sante: HEALTH_TYPES, ...OTHER_TYPES };

const ALL_TYPES = Object.entries(TYPES_BY_MODULE).flatMap(([module, list]) => list.map((t) => ({ ...t, module })));

export function moduleOfType(type) {
  return ALL_TYPES.find((t) => t.id === type)?.module ?? 'divers';
}

export function moduleName(id) {
  return MODULES.find((m) => m.id === id)?.name ?? '';
}

// Le type a-t-il une date de fin utile ? (papiers d'identité, contrats, garanties…)
export function typeExpires(type) {
  const t = ALL_TYPES.find((x) => x.id === type);
  return !!t && (t.module === 'identite' ? !['livret', 'naissance', 'mariage'].includes(type) : !!t.expires);
}

// Liens de parenté, vus depuis l'administrateur du foyer, avec le rôle proposé par défaut.
export const RELATIONS = [
  { id: 'moi', label: 'Moi', role: 'admin' },
  { id: 'conjoint', label: 'Conjoint(e)', role: 'adulte', parents: true },
  { id: 'fils', label: 'Fils', role: 'enfant' },
  { id: 'fille', label: 'Fille', role: 'enfant' },
  { id: 'pere', label: 'Père', role: 'geree' },
  { id: 'mere', label: 'Mère', role: 'geree' },
  { id: 'frere', label: 'Frère', role: 'adulte' },
  { id: 'soeur', label: 'Sœur', role: 'adulte' },
  { id: 'grandparent', label: 'Grand-parent', role: 'geree' },
  { id: 'petitenfant', label: 'Petit-enfant', role: 'enfant' },
  { id: 'beauparent', label: 'Beau-père, belle-mère', role: 'geree' },
  { id: 'oncletante', label: 'Oncle, tante', role: 'geree' },
  { id: 'neveu', label: 'Neveu, nièce', role: 'geree' },
  { id: 'cousin', label: 'Cousin, cousine', role: 'geree' },
  { id: 'enfant', label: 'Enfant', role: 'enfant' },
  { id: 'parent', label: 'Parent', role: 'geree' },
  { id: 'fratrie', label: 'Frère ou sœur', role: 'adulte' },
  { id: 'autre', label: 'Autre proche', role: 'geree' },
];

export function relationLabel(id) {
  return RELATIONS.find((r) => r.id === id)?.label ?? '';
}

export const ROLES = [
  { id: 'admin', label: 'Administrateur du foyer' },
  { id: 'adulte', label: 'Adulte' },
  { id: 'enfant', label: 'Enfant ou ado' },
  { id: 'geree', label: 'Personne gérée (sans compte)' },
];

export const BUILTIN_GROUPS = {
  self: 'Moi seul',
  parents: 'Parents',
  all: 'Tout le foyer',
};

// Intitulé court, pour proposer un titre (« Facture d’énergie – Lydec »).
export function typeShort(id) {
  const t = ALL_TYPES.find((x) => x.id === id);
  return t ? (t.short ?? t.label.split(',')[0]) : 'Document';
}

export function typeLabel(id) {
  return ALL_TYPES.find((t) => t.id === id)?.label ?? 'Document';
}

export function roleLabel(id) {
  return ROLES.find((r) => r.id === id)?.label ?? '';
}
