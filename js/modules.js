// Liste des modules prévus par le cahier des charges.
// Actifs : « Identité et papiers », « Santé », « Maison » et « Véhicules » ; les autres sont annoncés.

export const MODULES = [
  { id: 'identite', name: 'Identité et papiers', enabled: true },
  { id: 'sante', name: 'Santé', enabled: true },
  { id: 'maison', name: 'Maison', enabled: true },
  { id: 'vehicules', name: 'Véhicules', enabled: true },
  { id: 'assurances', name: 'Assurances et protection sociale', enabled: false },
  { id: 'contrats', name: 'Contrats et abonnements', enabled: false },
  { id: 'garanties', name: 'Achats et garanties', enabled: false },
  { id: 'contacts', name: 'Contacts utiles et adresses', enabled: false },
  { id: 'agenda', name: 'Agenda', enabled: false },
  { id: 'urgence', name: 'Urgence et succession', enabled: false },
  { id: 'finances', name: 'Finances et impôts', enabled: false },
  { id: 'travail', name: 'Travail et carrière', enabled: false },
  { id: 'scolarite', name: 'Scolarité et enfants', enabled: false },
  { id: 'photos', name: 'Photos et souvenirs', enabled: false },
  { id: 'motsdepasse', name: 'Identifiants et mots de passe', enabled: false },
  { id: 'animaux', name: 'Animaux', enabled: false },
  { id: 'voyages', name: 'Voyages', enabled: false },
  { id: 'loisirs', name: 'Loisirs et associations', enabled: false },
];

// Types de documents : le type choisi décide de l'espace où le document est rangé.
export const ID_TYPES = [
  { id: 'cni', label: "Carte d'identité" },
  { id: 'passeport', label: 'Passeport' },
  { id: 'permis', label: 'Permis de conduire' },
  { id: 'sejour', label: 'Titre de séjour' },
  { id: 'livret', label: 'Livret de famille' },
  { id: 'naissance', label: 'Acte de naissance' },
  { id: 'mariage', label: 'Acte de mariage' },
  { id: 'vitale', label: 'Carte Vitale' },
  { id: 'electorale', label: 'Carte électorale' },
  { id: 'autre', label: 'Autre document' },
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

// Maison : éléments pratiques (Wi-Fi, codes…) et documents du logement.
// section : rubrique de l'espace Maison ; doc : proposé aussi à l'import de documents.
export const HOME_TYPES = [
  { id: 'wifi', label: 'Wi-Fi', section: 'wifi' },
  { id: 'code', label: 'Code d’accès (digicode, portail, alarme…)', section: 'codes' },
  { id: 'compteur', label: 'Compteur et fournisseur (électricité, gaz, eau)', section: 'compteurs', doc: true },
  { id: 'abonnement', label: 'Abonnement (box internet, téléphone…)', section: 'compteurs', doc: true },
  { id: 'appareil', label: 'Appareil et garantie', section: 'appareils', doc: true },
  { id: 'artisan', label: 'Contact (artisan, syndic, gardien…)', section: 'contacts' },
  { id: 'propriete', label: 'Titre de propriété, acte de vente', section: 'documents', doc: true },
  { id: 'bail', label: 'Bail de location', section: 'documents', doc: true },
  { id: 'quittance', label: 'Quittance de loyer', section: 'documents', doc: true },
  { id: 'assurance_hab', label: 'Assurance habitation', section: 'documents', doc: true },
  { id: 'taxe', label: 'Taxe foncière, taxe d’habitation', section: 'documents', doc: true },
  { id: 'maison_autre', label: 'Autre document du logement', section: 'documents', doc: true },
];

export const HOME_SECTIONS = [
  { id: 'wifi', label: 'Wi-Fi' },
  { id: 'codes', label: 'Codes d’accès' },
  { id: 'compteurs', label: 'Compteurs et abonnements' },
  { id: 'appareils', label: 'Appareils et garanties' },
  { id: 'contacts', label: 'Contacts' },
  { id: 'documents', label: 'Documents du logement' },
];

export const CODE_KINDS = [
  { id: 'digicode', label: 'Digicode' },
  { id: 'portail', label: 'Portail' },
  { id: 'alarme', label: 'Alarme' },
  { id: 'garage', label: 'Garage, parking' },
  { id: 'boite', label: 'Boîte aux lettres' },
  { id: 'cadenas', label: 'Cadenas, casier, coffre' },
  { id: 'code_autre', label: 'Autre code' },
];

export const ENERGIES = [
  { id: 'electricite', label: 'Électricité', meter: 'N° PDL (point de livraison, 14 chiffres)' },
  { id: 'gaz', label: 'Gaz', meter: 'N° PCE (point de comptage, 14 caractères)' },
  { id: 'eau', label: 'Eau', meter: 'N° de compteur d’eau' },
  { id: 'chauffage', label: 'Chauffage (fioul, bois, réseau)', meter: 'N° de compteur ou de contrat' },
];

export const homeTypeOf = (id) => HOME_TYPES.find((t) => t.id === id);

// Véhicules : papiers (avec échéances), entretien et réparations, achat, crédit et sinistres.
// Chaque document est rattaché à un véhicule (fiche : marque, modèle, immatriculation…).
export const VEHICLE_TYPES = [
  { id: 'carte_grise', label: 'Carte grise', section: 'papiers' },
  { id: 'assurance_auto', label: 'Assurance auto (attestation, carte verte)', section: 'papiers' },
  { id: 'vignette', label: 'Vignette (taxe annuelle)', section: 'papiers' },
  { id: 'visite_technique', label: 'Visite technique', section: 'papiers' },
  { id: 'procuration', label: 'Procuration, autorisation de conduire', section: 'papiers' },
  { id: 'entretien', label: 'Entretien (vidange, révision, pneus…)', section: 'entretien' },
  { id: 'reparation', label: 'Réparation, facture de garage', section: 'entretien' },
  { id: 'achat', label: 'Achat du véhicule (facture, acte de vente)', section: 'contrats' },
  { id: 'credit', label: 'Crédit auto, leasing', section: 'contrats' },
  { id: 'assistance', label: 'Contrat d’assistance, extension de garantie', section: 'contrats' },
  { id: 'constat', label: 'Constat d’accident, sinistre', section: 'contrats' },
  { id: 'vehicule_autre', label: 'Autre document du véhicule', section: 'contrats' },
];

export const VEHICLE_SECTIONS = [
  { id: 'papiers', label: 'Papiers du véhicule' },
  { id: 'entretien', label: 'Entretien et réparations' },
  { id: 'contrats', label: 'Achat, crédit, assistance et sinistres' },
];

// Papiers suivis sur la fiche du véhicule, avec leur échéance.
export const VEHICLE_KEY_PAPERS = ['assurance_auto', 'vignette', 'visite_technique', 'carte_grise'];

export const vehicleTypeOf = (id) => VEHICLE_TYPES.find((t) => t.id === id);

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

export const TYPES_BY_MODULE = { identite: ID_TYPES, sante: HEALTH_TYPES, maison: HOME_TYPES, vehicules: VEHICLE_TYPES };

export function moduleOfType(type) {
  if (HEALTH_TYPES.some((t) => t.id === type)) return 'sante';
  if (HOME_TYPES.some((t) => t.id === type)) return 'maison';
  if (VEHICLE_TYPES.some((t) => t.id === type)) return 'vehicules';
  return 'identite';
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

export function typeLabel(id) {
  return [...ID_TYPES, ...HEALTH_TYPES, ...HOME_TYPES, ...VEHICLE_TYPES].find((t) => t.id === id)?.label ?? 'Document';
}

export function roleLabel(id) {
  return ROLES.find((r) => r.id === id)?.label ?? '';
}
