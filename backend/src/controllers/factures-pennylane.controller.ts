import { Response } from 'express';
import pool from '../config/database';
import { AuthRequest, getAuthorizedSciIds } from '../middleware/auth.middleware';
import { PENNYLANE_BASE, accesDepuis, pennylaneHeaders, AccesPennylane } from './pennylane.controller';
import {
  BailFacturable, periodeFacturee, lignesFacture, totaux, tauxPennylane, corpsBrouillon, echeance,
} from '../services/factures-loyer.service';

// Factures de loyer en brouillon dans Pennylane, société par société.
//  POST /quittances/pennylane/preparer      { sci_id, mois, annee, envoyer }
//       envoyer=false : aperçu, rien n'est écrit ; envoyer=true : brouillons créés
//  POST /quittances/pennylane/synchroniser  { sci_id }
// Le brouillon se corrige et se valide dans Pennylane, qui le numérote.

interface SciEmettrice { id: number; code: string; name: string; pennylane_company_id: string | null; pennylane_api_token: string | null }

async function sciDuPerimetre(req: AuthRequest, sciId: number): Promise<SciEmettrice | null> {
  if (!Number.isInteger(sciId) || sciId <= 0) return null;
  const { id, role, tenantId } = req.user!;
  if (!(await getAuthorizedSciIds(id, role, tenantId ?? null)).includes(sciId)) return null;
  const r = await pool.query(
    'SELECT id, code, name, pennylane_company_id, pennylane_api_token FROM sci WHERE id = $1', [sciId]);
  return r.rows[0] ?? null;
}

const aujourdhui = () => new Date().toISOString().slice(0, 10);

async function erreurPennylane(r: globalThis.Response): Promise<string> {
  const t = (await r.text().catch(() => '')).slice(0, 300);
  if (r.status === 401) return 'Pennylane refuse le jeton (401).';
  if (r.status === 403) return "Pennylane refuse l'écriture des factures : le jeton n'a pas le droit customer_invoices:all (403).";
  return `Pennylane a répondu ${r.status}${t ? ` : ${t}` : ''}`;
}

export const preparerBrouillons = async (req: AuthRequest, res: Response) => {
  try {
    const sciId = Number(req.body?.sci_id);
    const mois = Number(req.body?.mois);
    const annee = Number(req.body?.annee);
    const envoyer = req.body?.envoyer === true;
    if (!(mois >= 1 && mois <= 12) || !(annee >= 2020 && annee <= 2100)) return res.status(400).json({ error: 'mois et annee requis' });
    const sci = await sciDuPerimetre(req, sciId);
    if (!sci) return res.status(403).json({ error: 'Choisissez une société de votre périmètre.' });
    const acces = accesDepuis(sci);
    if (!acces || !acces.companyId) {
      return res.status(400).json({ error: `${sci.name} n'est pas reliée à son dossier Pennylane.` });
    }

    const baux = await pool.query(
      `SELECT b.id, b.code, b.type_bail, b.loyer_ht, b.charges_ht, b.tva_applicable, b.tva_rate, b.tva_on_charges,
              b.quittancement_frequency, to_char(b.start_date, 'YYYY-MM-DD') AS start_date,
              to_char(b.end_date, 'YYYY-MM-DD') AS end_date,
              b.pennylane_customer_id, b.pennylane_customer_nom,
              CASE WHEN loc.type = 'entreprise' THEN loc.company_name
                   ELSE TRIM(COALESCE(loc.first_name, '') || ' ' || COALESCE(loc.last_name, '')) END AS locataire,
              lot.code AS lot_code, i.name AS immeuble, i.address, i.postal_code, i.city
         FROM baux b
         JOIN lots lot ON lot.id = b.lot_id
         JOIN immeubles i ON i.id = lot.immeuble_id
         JOIN sci_immeuble si ON si.immeuble_id = i.id AND si.sci_id = $1
         JOIN locataires loc ON loc.id = b.locataire_id
        WHERE b.status = 'actif'
        ORDER BY i.name, lot.code`, [sci.id]);

    const date = aujourdhui();
    const lignes: any[] = [];
    let bloque: string | null = null;

    for (const b of baux.rows) {
      const bail: BailFacturable = b;
      const base = { bail_id: b.id, bail_code: b.code, locataire: b.locataire, lot: `${b.immeuble} · ${b.lot_code}` };
      const periode = periodeFacturee(bail, annee, mois);
      if (!periode) { lignes.push({ ...base, etat: 'ignore', raison: "Pas d'échéance ce mois-ci" }); continue; }
      if (b.type_bail === 'habitation') { lignes.push({ ...base, etat: 'ignore', raison: 'Habitation : quittance PDF (à venir)' }); continue; }
      if (!b.tva_applicable) { lignes.push({ ...base, etat: 'ignore', raison: 'Sans TVA : appel de loyer (à venir)' }); continue; }
      if (!b.pennylane_customer_id) { lignes.push({ ...base, etat: 'ignore', raison: 'Locataire non relié à un client Pennylane' }); continue; }

      const deja = await pool.query(
        `SELECT code, status FROM quittances WHERE bail_id = $1 AND period_start = $2 AND status <> 'annule' LIMIT 1`,
        [b.id, periode.debut]);
      if (deja.rows[0]) { lignes.push({ ...base, periode: periode.libelle, etat: 'ignore', raison: `Déjà préparée (${deja.rows[0].code})` }); continue; }

      const ix = await pool.query(
        `SELECT nouveau_loyer_ht FROM indexations WHERE bail_id = $1 AND indexation_date <= $2
          ORDER BY indexation_date DESC LIMIT 1`, [b.id, periode.fin]);
      const ls = lignesFacture(bail, periode, ix.rows[0]?.nouveau_loyer_ht);
      if (ls.some(l => tauxPennylane(l.taux) === null)) {
        lignes.push({ ...base, etat: 'ignore', raison: `Taux de TVA ${b.tva_rate} % inconnu de Pennylane` }); continue;
      }
      const t = totaux(ls);
      const ech = echeance(periode, date);
      const apercu = { ...base, periode: periode.libelle, client_pennylane: b.pennylane_customer_nom,
        lignes: ls, ht: t.ht, tva: t.tva, ttc: t.ttc, echeance: ech };

      if (!envoyer) { lignes.push({ ...apercu, etat: 'a_envoyer' }); continue; }
      if (bloque) { lignes.push({ ...apercu, etat: 'erreur', raison: bloque }); continue; }

      const bien = [b.immeuble, `lot ${b.lot_code}`, [b.address, b.postal_code, b.city].filter(Boolean).join(' ')].filter(Boolean).join(', ');
      const corps = corpsBrouillon({ bail, periode, lignes: ls, customerId: Number(b.pennylane_customer_id), date, echeance: ech, bien });
      const r = await fetch(`${PENNYLANE_BASE}/customer_invoices`, {
        method: 'POST', headers: pennylaneHeaders(acces), body: JSON.stringify(corps),
      });
      if (!r.ok) {
        const msg = await erreurPennylane(r);
        if (r.status === 401 || r.status === 403) bloque = msg; // inutile d'insister sur les suivants
        lignes.push({ ...apercu, etat: 'erreur', raison: msg });
        continue;
      }
      const inv: any = await r.json();
      const loyer = ls[0], charges = ls[1];
      const tvaLoyer = t.tvaParLigne[0] ?? 0, tvaCharges = t.tvaParLigne[1] ?? 0;
      await pool.query(
        `INSERT INTO quittances (
           bail_id, sci_id, code, type_document, period_start, period_end, due_date, emission_date,
           loyer_ht, charges_ht, tva_loyer, tva_charges, tva_rate, tva_on_charges, tva_amount, total_ttc,
           is_prorata, prorata_jours, prorata_total, status, created_by, pennylane_invoice_id, pennylane_synced_at)
         VALUES ($1,$2,$3,'facture',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,'brouillon',$19,$20,NOW())`,
        [b.id, sci.id, `BROUILLON-${inv.id}`, periode.debut, periode.fin, ech, date,
         loyer.ht, charges?.ht ?? 0, tvaLoyer, tvaCharges, Number(b.tva_rate) || 0, !!b.tva_on_charges, t.tva, t.ttc,
         periode.jours < periode.joursPeriode, periode.jours, periode.joursPeriode, req.user!.id, inv.id]);
      lignes.push({ ...apercu, etat: 'envoye', pennylane_invoice_id: inv.id });
    }

    const envoyes = lignes.filter(l => l.etat === 'envoye').length;
    if (envoyes) {
      await pool.query(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details) VALUES ($1, 'create', 'factures_pennylane', $2, $3)`,
        [req.user!.id, sci.id, JSON.stringify({ mois, annee, envoyes })]);
    }
    res.json({ sci: { id: sci.id, nom: sci.name }, mois, annee, envoye: envoyer, lignes });
  } catch (err: any) {
    console.error('preparerBrouillons error:', err);
    res.status(500).json({ error: 'Erreur lors de la préparation des factures' });
  }
};

async function lireFacture(acces: AccesPennylane, id: number | string): Promise<{ statut: number; facture: any | null }> {
  const r = await fetch(`${PENNYLANE_BASE}/customer_invoices/${id}`, { headers: pennylaneHeaders(acces) });
  return { statut: r.status, facture: r.ok ? await r.json() : null };
}

export const synchroniser = async (req: AuthRequest, res: Response) => {
  try {
    const sci = await sciDuPerimetre(req, Number(req.body?.sci_id));
    if (!sci) return res.status(403).json({ error: 'Choisissez une société de votre périmètre.' });
    const acces = accesDepuis(sci);
    if (!acces) return res.status(400).json({ error: `${sci.name} n'est pas reliée à Pennylane.` });

    const qs = await pool.query(
      `SELECT id, status, charges_ht, pennylane_invoice_id FROM quittances
        WHERE sci_id = $1 AND pennylane_invoice_id IS NOT NULL AND status IN ('brouillon', 'emis')`, [sci.id]);
    const bilan = { valides: 0, brouillons: 0, supprimes: 0, payes: 0, erreurs: [] as string[] };

    for (const q of qs.rows) {
      const { statut, facture: f } = await lireFacture(acces, q.pennylane_invoice_id);
      if (statut === 404) {
        if (q.status === 'brouillon') {
          await pool.query('DELETE FROM quittances WHERE id = $1', [q.id]);
          bilan.supprimes++;
        }
        continue;
      }
      if (!f) { bilan.erreurs.push(`Facture ${q.pennylane_invoice_id} : Pennylane a répondu ${statut}`); continue; }

      // Montants tels que validés dans Pennylane ; les provisions gardent leur
      // montant, l'écart éventuel est porté sur le loyer.
      const ht = Number(f.currency_amount_before_tax ?? 0);
      const tva = Number(f.currency_tax ?? 0);
      const ttc = Number(f.currency_amount ?? ht + tva);
      let charges = Number(q.charges_ht) || 0;
      if (charges > ht) charges = 0;
      const loyer = Math.round((ht - charges) * 100) / 100;
      const tvaLoyer = ht ? Math.round(tva * loyer / ht * 100) / 100 : 0;
      const brouillon = f.draft === true || f.status === 'draft';
      const statutAkili = brouillon ? 'brouillon'
        : f.status === 'cancelled' ? 'annule'
        : f.paid ? 'paye'
        : 'emis';

      await pool.query(
        `UPDATE quittances SET
           status = CASE WHEN status = 'paye' THEN 'paye' ELSE $2 END,
           code = COALESCE($3, code), pennylane_invoice_number = $3,
           loyer_ht = $4, charges_ht = $5, tva_loyer = $6, tva_charges = $7, tva_amount = $8, total_ttc = $9,
           emission_date = COALESCE($10::date, emission_date), due_date = COALESCE($11::date, due_date),
           pennylane_synced_at = NOW()
         WHERE id = $1`,
        [q.id, statutAkili, brouillon ? null : (f.invoice_number || null), loyer, charges, tvaLoyer,
         Math.round((tva - tvaLoyer) * 100) / 100, tva, ttc, f.date ?? null, f.deadline ?? null]);
      if (brouillon) bilan.brouillons++;
      else if (statutAkili === 'paye') bilan.payes++;
      else bilan.valides++;
    }
    res.json(bilan);
  } catch (err: any) {
    console.error('synchroniser error:', err);
    res.status(500).json({ error: 'Erreur lors de la synchronisation Pennylane' });
  }
};

/** PDF d'une facture Pennylane, relayé (le lien public de Pennylane expire en 30 min). */
export async function envoyerPdfPennylane(q: any, res: Response): Promise<boolean> {
  if (!q.pennylane_invoice_id || !q.sci_id) return false;
  const s = await pool.query('SELECT pennylane_company_id, pennylane_api_token FROM sci WHERE id = $1', [q.sci_id]);
  const acces = s.rows[0] ? accesDepuis(s.rows[0]) : null;
  if (!acces) return false;
  const { facture } = await lireFacture(acces, q.pennylane_invoice_id);
  if (!facture?.public_file_url) {
    res.status(409).json({ error: "Pennylane n'a pas encore produit le PDF de cette facture : réessayez dans un instant." });
    return true;
  }
  const pdf = await fetch(facture.public_file_url);
  if (!pdf.ok) { res.status(502).json({ error: 'PDF Pennylane indisponible' }); return true; }
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${(facture.invoice_number || q.code).replace(/[^\w.-]/g, '_')}.pdf"`);
  res.send(Buffer.from(await pdf.arrayBuffer()));
  return true;
}
