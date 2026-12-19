// Liste des modules prévus par le cahier des charges.
// Étape 1 : seul « Identité et papiers » est actif ; les autres sont annoncés.

export const MODULES = [
  { id: 'identite', name: 'Identité et papiers', enabled: true },
  { id: 'sante', name: 'Santé', enabled: false },
  { id: 'assurances', name: 'Assurances et protection sociale', enabled: false },
  { id: 'contrats', name: 'Contrats et abonnements', enabled: false },
  { id: 'logement', name: 'Logement et propriété', enabled: false },
  { id: 'vehicules', name: 'Véhicules', enabled: false },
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
  return ID_TYPES.find((t) => t.id === id)?.label ?? 'Document';
}

export function roleLabel(id) {
  return ROLES.find((r) => r.id === id)?.label ?? '';
}
