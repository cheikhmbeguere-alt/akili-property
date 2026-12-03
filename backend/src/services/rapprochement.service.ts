// Rapprochement d'une transaction bancaire Pennylane avec un bail.
// Ordre de confiance : client Pennylane de la transaction > règle apprise >
// nom du client Pennylane du bail dans le libellé > estimation (montant, nom).
// Seuls les trois premiers sont « sûrs » et importables sans contrôle.

export interface BailRapprochable {
  bail_id: number;
  bail_code: string;
  lot_code: string;
  locataire_nom: string;
  pennylane_customer_id: string | null;
  pennylane_customer_nom: string | null;
  echeance_ttc: number; // montant attendu par échéance, TTC, loyer + provisions
}

export type Raison = 'client_pennylane' | 'regle' | 'nom_client' | 'estimation';
export interface Rapprochement { bail: BailRapprochable; raison: Raison; score: number; sur: boolean }

export const normaliser = (s: string | null | undefined) =>
  (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const MOTS_VIDES = new Set(['vir', 'virt', 'virement', 'sepa', 'recu', 'recus', 'prlv', 'prelevement', 'europeen', 'de', 'du', 'la', 'le', 'les', 'sas', 'sarl', 'sa', 'sci', 'eurl', 'loyer', 'loyers', 'ref', 'fc', 'cpte', 'a', 'societe', 'ste', 'groupe', 'france', 'international', 'internati', 'services', 'compagnie', 'cie', 'inst', 're', 'recu', 'motif', 'mouvement']);

// Payeur lu dans le libellé : « VIR SEPA RECU /FRM GEODIS D E OISE /EID … » →
// « geodis d e oise » ; « KALIBOX\nVIRT KALIBOX… » → « kalibox » ;
// « VIR SEPA RECU MAST INDUSTRIE - LOYER JUIN » → « mast industrie ».
export function clePayeur(libelle: string): string {
  const brut = libelle ?? '';
  // Formats bancaires : « /FRM NOM /EID … » ou « … DE: NOM MOTIF … »
  const frm = /\/FRM\s+([^/\n]+)/i.exec(brut) || /\bDE:\s*(.+?)(?:\s+(?:MOTIF|REF|DATE|ID)\b|\n|$)/i.exec(brut);
  let base = frm ? frm[1] : brut.split('\n')[0].split(' - ')[0];
  const mots = normaliser(base).split(' ').filter(m => m && !MOTS_VIDES.has(m) && !/^\d+$/.test(m));
  return mots.slice(0, 5).join(' ').slice(0, 120);
}

// Le nom du client Pennylane (ou un mot distinctif de 4 lettres et plus) figure-t-il dans le libellé ?
function nomPresent(nomClient: string, libelleNorm: string): boolean {
  const n = normaliser(nomClient);
  if (!n) return false;
  if (libelleNorm.includes(n)) return true;
  const distinctifs = n.split(' ').filter(m => m.length >= 4 && !MOTS_VIDES.has(m));
  return distinctifs.length > 0 && libelleNorm.includes(distinctifs[0]);
}

export function rapprocher(
  t: { amount: number; label: string; customer_id: string | null },
  baux: BailRapprochable[],
  regles: Map<string, number>,
): Rapprochement | null {
  if (!(t.amount > 0) || baux.length === 0) return null;
  const parMontant = (liste: BailRapprochable[]) =>
    [...liste].sort((a, b) => Math.abs(a.echeance_ttc - t.amount) - Math.abs(b.echeance_ttc - t.amount))[0];

  if (t.customer_id) {
    const l = baux.filter(b => b.pennylane_customer_id === String(t.customer_id));
    if (l.length) return { bail: parMontant(l), raison: 'client_pennylane', score: 100, sur: true };
  }
  const cle = clePayeur(t.label);
  const regle = cle ? regles.get(cle) : undefined;
  if (regle) {
    const b = baux.find(x => x.bail_id === regle);
    if (b) return { bail: b, raison: 'regle', score: 100, sur: true };
  }
  const libelleNorm = normaliser(t.label);
  const parNom = baux.filter(b => b.pennylane_customer_nom && nomPresent(b.pennylane_customer_nom, libelleNorm));
  if (parNom.length) return { bail: parMontant(parNom), raison: 'nom_client', score: 95, sur: true };

  // Estimation : montant proche de l'échéance TTC et/ou nom du locataire
  let meilleur: BailRapprochable | null = null, best = 0;
  for (const b of baux) {
    let score = 0;
    if (b.echeance_ttc > 0 && Math.abs(t.amount - b.echeance_ttc) / b.echeance_ttc < 0.05) score += 40;
    const nom = normaliser(b.locataire_nom);
    if (nom && libelleNorm.includes(nom)) score += 50;
    else score += nom.split(' ').filter(p => p.length > 3 && !MOTS_VIDES.has(p) && libelleNorm.includes(p)).length * 15;
    if (b.lot_code && libelleNorm.includes(normaliser(b.lot_code))) score += 30;
    if (score > best) { best = score; meilleur = b; }
  }
  return meilleur && best >= 40 ? { bail: meilleur, raison: 'estimation', score: Math.min(best, 90), sur: false } : null;
}

// Proposition de client Pennylane pour un locataire : mots en commun.
export function clientPropose(locataireNom: string, clients: { id: string; name: string }[]): { id: string; name: string } | null {
  const mots = normaliser(locataireNom).split(' ').filter(m => m.length >= 3 && !MOTS_VIDES.has(m));
  let best: { id: string; name: string } | null = null, bestScore = 0;
  for (const c of clients) {
    const cm = new Set(normaliser(c.name).split(' ').filter(m => m.length >= 3 && !MOTS_VIDES.has(m)));
    // préfixes : « CHR CATERING INTERNATI » doit valoir « international »
    const commun = mots.filter(m => [...cm].some(x => x === m || (x.length >= 5 && m.startsWith(x)) || (m.length >= 5 && x.startsWith(m)))).length;
    const score = commun / Math.max(1, Math.min(mots.length, cm.size));
    if (commun > 0 && score > bestScore) { bestScore = score; best = c; }
  }
  return bestScore >= 0.5 ? best : null;
}
