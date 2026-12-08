// Biens d'une SCI proposés depuis le cadastre (fichier DGFiP des locaux des
// personnes morales, chargé dans cadastre_locaux). Un immeuble = une adresse
// (numéro + voie + commune) ; un lot = un local (bâtiment, entrée, niveau, porte).
// Le fichier ne donne ni surface ni nature du local : ils restent à compléter.

export interface LocalCadastre {
  millesime: number | null;
  code_insee: string;
  nom_commune: string | null;
  prefixe: string | null;
  section: string | null;
  numero_parcelle: number | null;
  batiment: string | null;
  entree: string | null;
  niveau: number | null;
  porte: number | null;
  numero_voirie: string | null;
  indice_de_repetition: string | null;
  code_voie_majic: number | null;
  nature_voie: string | null;
  nom_voie: string | null;
}

export interface LotPropose {
  ref: string;
  code: string;
  nom: string;
  etage: number | null;
  description: string;
}

export interface ImmeublePropose {
  ref: string;
  nom: string;
  adresse: string;
  ville: string | null;
  code_postal: string | null;
  insee: string;
  parcelles: string[];
  lots: LotPropose[];
}

const NATURES: Record<string, string> = {
  AV: 'avenue', BD: 'boulevard', CHE: 'chemin', CRS: 'cours', IMP: 'impasse', PL: 'place',
  QUA: 'quai', QU: 'quai', RTE: 'route', RUE: 'rue', VLA: 'villa', ALL: 'allée', PAS: 'passage',
  SQ: 'square', VC: '', RPT: 'rond-point', CHS: 'chaussée', FG: 'faubourg', HAM: 'hameau',
  LOT: 'lotissement', RES: 'résidence', CITE: 'cité', SEN: 'sentier', PRV: 'parvis', PROM: 'promenade',
};
const INDICES: Record<string, string> = { B: ' bis', T: ' ter', Q: ' quater', C: ' quinquies' };

const propre = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

// Majuscules du fichier → casse lisible (« SAINT MAUR » → « Saint Maur »)
// enTete : le premier mot prend une majuscule même s'il est court (« La Canebière »).
function casse(s: string, enTete = true): string {
  const petits = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'l', 'd', 'et', 'a', 'au', 'aux', 'sur', 'en']);
  return s.toLowerCase().split(' ').map((m, i) =>
    (i > 0 || !enTete) && petits.has(m) ? m : m.replace(/(^|[-'])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()),
  ).join(' ')
    // Le fichier perd les apostrophes : « DE L ORILLON » → « de l'Orillon »
    .replace(/(^|\s)([ld]) (?=\p{L})/gu, "$1$2'");
}

function numero(l: LocalCadastre): string {
  const n = propre(l.numero_voirie).replace(/^0+/, '');
  if (!n) return '';
  return n + (INDICES[propre(l.indice_de_repetition).toUpperCase()] ?? propre(l.indice_de_repetition).toLowerCase());
}

export function libelleVoie(l: LocalCadastre): string {
  const nature = propre(l.nature_voie).toUpperCase();
  const mot = nature in NATURES ? NATURES[nature] : casse(nature);
  return propre(`${numero(l)} ${mot} ${casse(propre(l.nom_voie), !mot)}`);
}

// Paris, Marseille et Lyon : le code INSEE d'arrondissement donne le code postal.
export function codePostal(insee: string): string | null {
  const m = /^(75|13|69)(\d{3})$/.exec(insee);
  if (!m) return null;
  const n = Number(m[2]);
  // Paris 16e : deux codes postaux (75016 au sud, 75116 au nord, villa Saïd par
  // exemple) ; on laisse le géocodage le trouver plutôt que de se tromper.
  if (m[1] === '75' && n === 116) return null;
  if (m[1] === '75' && n >= 101 && n <= 120) return `750${String(n - 100).padStart(2, '0')}`;
  if (m[1] === '13' && n >= 201 && n <= 216) return `130${String(n - 200).padStart(2, '0')}`;
  if (m[1] === '69' && n >= 381 && n <= 389) return `6900${n - 380}`;
  return null;
}

function villeLisible(l: LocalCadastre): string | null {
  const v = propre(l.nom_commune);
  return v ? casse(v) : null;
}

// Niveau MAJIC : 00 = rez-de-chaussée, 01-79 = étages. Au-delà de 80, codes de
// sous-sol dont la numérotation n'est pas documentée : on garde le code brut,
// sans en déduire d'étage.
export function etage(niveau: number | null): number | null {
  if (niveau == null || niveau >= 80) return null;
  return niveau;
}

function libelleNiveau(niveau: number | null): string {
  if (niveau == null) return '';
  if (niveau === 0) return 'rez-de-chaussée';
  if (niveau >= 80) return `sous-sol probable (niveau ${niveau})`;
  return niveau === 1 ? '1er étage' : `${niveau}e étage`;
}

const refImmeuble = (l: LocalCadastre) =>
  [l.code_insee, propre(l.numero_voirie).replace(/^0+/, '') || '0', propre(l.indice_de_repetition) || '-', l.code_voie_majic ?? propre(l.nom_voie)].join(':');

const refLot = (l: LocalCadastre) =>
  [refImmeuble(l), propre(l.prefixe) || '-', propre(l.section), l.numero_parcelle ?? '', propre(l.batiment) || '-', propre(l.entree) || '-', l.niveau ?? '', l.porte ?? ''].join(':');

export function proposer(locaux: LocalCadastre[]): ImmeublePropose[] {
  const parAdresse = new Map<string, ImmeublePropose>();
  for (const l of locaux) {
    const ref = refImmeuble(l);
    let imm = parAdresse.get(ref);
    if (!imm) {
      const voie = libelleVoie(l);
      const ville = villeLisible(l);
      imm = {
        ref,
        nom: voie || `Parcelle ${propre(l.section)}${l.numero_parcelle ?? ''}`,
        adresse: [voie, ville].filter(Boolean).join(', '),
        ville,
        code_postal: codePostal(l.code_insee),
        insee: l.code_insee,
        parcelles: [],
        lots: [],
      };
      parAdresse.set(ref, imm);
    }
    const parcelle = `${propre(l.section)} ${l.numero_parcelle ?? ''}`.trim();
    if (parcelle && !imm.parcelles.includes(parcelle)) imm.parcelles.push(parcelle);

    const lref = refLot(l);
    if (imm.lots.some(x => x.ref === lref)) continue; // même local listé deux fois (droits multiples)
    const bat = propre(l.batiment);
    const ent = propre(l.entree);
    const morceaux = [
      bat && `bât. ${bat}`,
      ent && ent !== '01' && `entrée ${ent.replace(/^0+/, '')}`,
      libelleNiveau(l.niveau),
      l.porte != null && `porte ${l.porte}`,
    ].filter(Boolean);
    imm.lots.push({
      ref: lref,
      // Code stable et lisible : bâtiment-niveau-porte (« A-3-1001 », « A-87-12001 »)
      code: [bat || 'X', l.niveau == null ? '?' : String(l.niveau), l.porte ?? '?'].join('-'),
      nom: morceaux.join(', ').replace(/^./, c => c.toUpperCase()),
      etage: etage(l.niveau),
      description: `Issu du cadastre (DGFiP ${l.millesime ?? ''}, parcelle ${parcelle}) : surface et type à compléter.`.replace('  ', ' '),
    });
  }
  const liste = [...parAdresse.values()];
  for (const imm of liste) {
    imm.lots.sort((a, b) => (a.etage ?? 0) - (b.etage ?? 0) || a.nom.localeCompare(b.nom, 'fr'));
    const pris = new Set<string>();
    for (const lot of imm.lots) {
      let code = lot.code;
      for (let n = 2; pris.has(code); n++) code = `${lot.code}-${n}`;
      pris.add(code);
      lot.code = code;
    }
  }
  return liste.sort((a, b) => a.adresse.localeCompare(b.adresse, 'fr', { numeric: true }));
}
