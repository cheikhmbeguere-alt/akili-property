// Calculs des factures de loyer, sans accès à la base ni à Pennylane :
// période facturée selon la périodicité du bail, prorata, lignes et TVA.

export type Frequence = 'mensuel' | 'trimestriel' | 'annuel';

export interface BailFacturable {
  id: number;
  code: string;
  loyer_ht: number | string;          // montant par échéance (mois, trimestre ou an)
  charges_ht: number | string | null; // provisions par échéance
  tva_applicable: boolean;
  tva_rate: number | string | null;
  tva_on_charges: boolean | null;
  quittancement_frequency: string | null;
  start_date: string;                 // AAAA-MM-JJ
  end_date: string | null;
}

export interface Periode {
  debut: string;       // AAAA-MM-JJ
  fin: string;
  libelle: string;     // « décembre 2026 », « 1er trimestre 2027 », « année 2027 »
  jours: number;       // jours facturés (prorata)
  joursPeriode: number;
}

const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août',
  'septembre', 'octobre', 'novembre', 'décembre'];

const iso = (y: number, m: number, d: number) =>
  `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const finDeMois = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const jourNum = (s: string) => Math.round(Date.parse(`${s}T00:00:00Z`) / 86_400_000);

export function frequence(f: string | null): Frequence {
  return f === 'trimestriel' || f === 'annuel' ? f : 'mensuel';
}

/**
 * Période facturée au mois (y, m), terme à échoir, trimestres et années civils :
 * mensuel → chaque mois ; trimestriel → janvier, avril, juillet, octobre ;
 * annuel → janvier. Hors de ces mois, ou si le bail ne court pas sur la
 * période, renvoie null. Début ou fin de bail en cours de période : prorata.
 */
export function periodeFacturee(bail: BailFacturable, y: number, m: number): Periode | null {
  const f = frequence(bail.quittancement_frequency);
  let debut: string, fin: string, libelle: string;
  if (f === 'mensuel') {
    debut = iso(y, m, 1); fin = iso(y, m, finDeMois(y, m)); libelle = `${MOIS[m - 1]} ${y}`;
  } else if (f === 'trimestriel') {
    if ((m - 1) % 3 !== 0) return null;
    const t = (m - 1) / 3 + 1;
    debut = iso(y, m, 1); fin = iso(y, m + 2, finDeMois(y, m + 2));
    libelle = `${t === 1 ? '1er' : `${t}e`} trimestre ${y}`;
  } else {
    if (m !== 1) return null;
    debut = iso(y, 1, 1); fin = iso(y, 12, 31); libelle = `année ${y}`;
  }
  const bDebut = bail.start_date.slice(0, 10);
  const bFin = bail.end_date ? bail.end_date.slice(0, 10) : null;
  if (bDebut > fin || (bFin && bFin < debut)) return null;
  const d = bDebut > debut ? bDebut : debut;
  const e = bFin && bFin < fin ? bFin : fin;
  return { debut, fin, libelle, jours: jourNum(e) - jourNum(d) + 1, joursPeriode: jourNum(fin) - jourNum(debut) + 1 };
}

const arrondi = (n: number) => Math.round(n * 100) / 100;

/** Taux de TVA au format Pennylane (« FR_200 ») ; null si le taux n'existe pas en France. */
export function tauxPennylane(taux: number): string | null {
  const t = arrondi(taux);
  if (t === 0) return 'exempt';
  const codes: Record<string, string> = { '20': 'FR_200', '10': 'FR_100', '8.5': 'FR_85', '5.5': 'FR_55', '2.1': 'FR_21' };
  return codes[String(t)] ?? null;
}

export interface LigneFacture { libelle: string; ht: number; taux: number }

/** Lignes de la facture : loyer et provisions sur charges, au prorata s'il y a lieu. */
export function lignesFacture(bail: BailFacturable, p: Periode, loyerEffectif?: number | string): LigneFacture[] {
  const ratio = p.jours < p.joursPeriode ? p.jours / p.joursPeriode : 1;
  const loyer = arrondi(Number(loyerEffectif ?? bail.loyer_ht) * ratio);
  const charges = arrondi(Number(bail.charges_ht ?? 0) * ratio);
  const taux = bail.tva_applicable ? Number(bail.tva_rate ?? 0) : 0;
  const prorata = ratio < 1 ? ` (prorata ${p.jours} / ${p.joursPeriode} jours)` : '';
  const lignes: LigneFacture[] = [{ libelle: `Loyer ${p.libelle}${prorata}`, ht: loyer, taux }];
  if (charges > 0) {
    lignes.push({ libelle: `Provisions sur charges ${p.libelle}${prorata}`, ht: charges, taux: bail.tva_on_charges ? taux : 0 });
  }
  return lignes;
}

export function totaux(lignes: LigneFacture[]) {
  const tva = lignes.map(l => arrondi(l.ht * l.taux / 100));
  const ht = arrondi(lignes.reduce((s, l) => s + l.ht, 0));
  const tvaTotal = arrondi(tva.reduce((s, x) => s + x, 0));
  return { ht, tva: tvaTotal, ttc: arrondi(ht + tvaTotal), tvaParLigne: tva };
}

const frDate = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`;

/** Corps de création d'un brouillon de facture client Pennylane (API v2). */
export function corpsBrouillon(args: {
  bail: BailFacturable; periode: Periode; lignes: LigneFacture[];
  customerId: number; date: string; echeance: string; bien: string;
}) {
  const { bail, periode, lignes } = args;
  return {
    draft: true,
    customer_id: args.customerId,
    date: args.date,
    deadline: args.echeance,
    pdf_invoice_subject: `Loyer ${periode.libelle}`,
    pdf_description: `${args.bien}\nPériode du ${frDate(periode.debut)} au ${frDate(periode.fin)}`,
    label: `Loyer ${bail.code} ${periode.libelle}`.slice(0, 2000),
    // Repère AkiliProperty : permet de retrouver le brouillon et de ne jamais le créer deux fois
    external_reference: `AKP-${bail.id}-${periode.debut}`,
    invoice_lines: lignes.map(l => ({
      label: l.libelle,
      quantity: 1,
      unit: 'forfait',
      raw_currency_unit_price: l.ht.toFixed(2),
      vat_rate: tauxPennylane(l.taux),
    })),
  };
}

/** Échéance : le 5 du premier mois de la période, sans être avant la date de facture. */
export function echeance(p: Periode, dateFacture: string): string {
  const cinq = `${p.debut.slice(0, 8)}05`;
  return cinq < dateFacture ? dateFacture : cinq;
}
