import { Response } from 'express';
import pool from '../config/database';
import { BailRapprochable, clePayeur, clientPropose, rapprocher } from '../services/rapprochement.service';
import { AuthRequest, getAuthorizedSciIds, resolveRequestSciIds } from '../middleware/auth.middleware';

export const PENNYLANE_BASE = 'https://app.pennylane.com/api/external/v2';

// ─── Accès Pennylane d'une SCI ───────────────────────────────────────────────
// 1. Jeton propre à la SCI (ancien mode, saisi à la main) s'il existe ;
// 2. sinon jeton CABINET (PENNYLANE_FIRM_TOKEN) + en-tête X-Company-Id, pour
//    toute SCI liée à sa société Pennylane (import cabinet / akili-pilot).
// La lecture de la SCI passe par la RLS : pas d'accès à une SCI non autorisée.
export interface AccesPennylane { token: string; companyId: string | null }

export function accesDepuis(row: { pennylane_api_token?: string | null; pennylane_company_id?: string | null }): AccesPennylane | null {
  // Clé cabinet d'abord dès que la SCI est reliée à son dossier Pennylane : les
  // anciennes clés propres (par SCI) ne servent plus qu'aux SCI non reliées.
  const cabinet = process.env.PENNYLANE_FIRM_TOKEN?.trim();
  if (cabinet && row.pennylane_company_id) return { token: cabinet, companyId: String(row.pennylane_company_id) };
  if (row.pennylane_api_token) return { token: row.pennylane_api_token, companyId: null };
  return null;
}

async function getToken(sciId: number): Promise<AccesPennylane | null> {
  const r = await pool.query(
    `SELECT pennylane_api_token, pennylane_company_id FROM sci WHERE id = $1`, [sciId]
  );
  return r.rows[0] ? accesDepuis(r.rows[0]) : null;
}

export function pennylaneHeaders(acces: string | AccesPennylane): Record<string, string> {
  const a = typeof acces === 'string' ? { token: acces, companyId: null } : acces;
  return {
    'Authorization': `Bearer ${a.token}`,
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    ...(a.companyId ? { 'X-Company-Id': a.companyId } : {}),
  };
}

// Filtre de date au format Pennylane v2 (JSON) ; l'ancien filter[date][gte] est refusé (400).
const filtreDepuis = (date: string) =>
  encodeURIComponent(JSON.stringify([{ field: 'date', operator: 'gteq', value: date }]));

// ─── Helper : tester le token ─────────────────────────────────────────────────
async function testToken(token: string | AccesPennylane): Promise<{ ok: boolean; status?: number }> {
  const r = await fetch(`${PENNYLANE_BASE}/transactions?limit=1`, {
    headers: pennylaneHeaders(token),
  });
  return { ok: r.ok, status: r.status };
}

// ─── Helper : extraire sci_id depuis la query ou le body ─────────────────────
function parseSciId(req: AuthRequest): number | null {
  const raw = req.query.sci_id || req.body?.sci_id;
  const parsed = parseInt(String(raw));
  return isNaN(parsed) ? null : parsed;
}

// ─── GET /pennylane/token?sci_id=X ───────────────────────────────────────────
export const getTokenStatus = async (req: AuthRequest, res: Response) => {
  try {
    const sciId = parseSciId(req);
    if (!sciId) return res.status(400).json({ error: 'sci_id requis' });

    const sciRow = await pool.query(`SELECT name, pennylane_api_token, pennylane_company_id FROM sci WHERE id = $1`, [sciId]);
    if (!sciRow.rows.length) return res.status(404).json({ error: 'SCI introuvable' });

    const { name: sciName } = sciRow.rows[0];
    const token = accesDepuis(sciRow.rows[0]);
    if (!token) return res.json({ configured: false, sci_name: sciName });

    const { ok, status } = await testToken(token);
    // mode 'cabinet' : aucun jeton à saisir, la connexion du cabinet suffit
    if (ok) return res.json({ configured: true, sci_name: sciName, mode: token.companyId ? 'cabinet' : 'sci' });
    return res.json({ configured: true, error: `Token expiré ou invalide (HTTP ${status})` });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
};

// ─── POST /pennylane/token ────────────────────────────────────────────────────
export const saveToken = async (req: AuthRequest, res: Response) => {
  try {
    const { token, sci_id } = req.body;
    if (!token) return res.status(400).json({ error: 'token requis' });
    if (!sci_id) return res.status(400).json({ error: 'sci_id requis' });

    const { ok, status } = await testToken(token);
    if (!ok) return res.status(400).json({ error: `Token invalide (HTTP ${status}) — vérifiez le scope "transactions:readonly"` });

    await pool.query(`UPDATE sci SET pennylane_api_token = $1 WHERE id = $2`, [token, sci_id]);

    const sciRow = await pool.query(`SELECT name FROM sci WHERE id = $1`, [sci_id]);
    res.json({ success: true, sci_name: sciRow.rows[0]?.name });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
};

// ─── DELETE /pennylane/token?sci_id=X ────────────────────────────────────────
export const deleteToken = async (req: AuthRequest, res: Response) => {
  try {
    const sciId = parseSciId(req);
    if (!sciId) return res.status(400).json({ error: 'sci_id requis' });

    await pool.query(`UPDATE sci SET pennylane_api_token = NULL WHERE id = $1`, [sciId]);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
};

// ─── GET /pennylane/transactions?sci_id=X ────────────────────────────────────
export const getTransactions = async (req: AuthRequest, res: Response) => {
  try {
    const sciId = parseSciId(req);
    if (!sciId) return res.status(400).json({ error: 'sci_id requis' });

    const token = await getToken(sciId);
    if (!token) return res.status(400).json({ error: 'Token Pennylane non configuré pour cette SCI' });

    // Encaissements seulement (montants positifs) : l'API ne filtre pas sur le
    // montant, on parcourt donc jusqu'à 8 pages de 100 pour en réunir 50.
    let cursor = (req.query.cursor as string | undefined) || null;
    const credits: any[] = [];
    let hasMore = false;
    for (let page = 0; page < 8 && credits.length < 50; page++) {
      const params = new URLSearchParams({ limit: '100' });
      if (cursor) params.append('cursor', cursor);
      const r = await fetch(`${PENNYLANE_BASE}/transactions?${params}`, { headers: pennylaneHeaders(token) });
      if (!r.ok) {
        const httpStatus = r.status === 401 ? 400 : r.status;
        return res.status(httpStatus).json({ error: 'Accès Pennylane refusé pour cette SCI' });
      }
      const data = await r.json() as any;
      credits.push(...(data.items || []).filter((t: any) => parseFloat(t.amount ?? 0) > 0));
      hasMore = !!data.has_more;
      cursor = data.next_cursor || null;
      if (!hasMore) break;
    }

    const ids = credits.map((t: any) => String(t.id));
    const existing = ids.length
      ? await pool.query('SELECT pennylane_transaction_id FROM encaissements WHERE pennylane_transaction_id = ANY($1::text[])', [ids])
      : { rows: [] as any[] };
    const importedIds = new Set(existing.rows.map((r: any) => r.pennylane_transaction_id));
    const { baux, regles } = await contexteRapprochement(sciId);

    const enriched = credits.map((t: any) => {
      const amount = parseFloat(t.amount ?? t.currency_amount ?? 0);
      const label = t.label || '';
      const m = rapprocher({ amount, label, customer_id: t.customer?.id ? String(t.customer.id) : null }, baux, regles);
      return {
        id: t.id,
        date: t.date || null,
        label,
        amount,
        thirdparty: t.customer?.name || clePayeur(label).toUpperCase(),
        currency: t.currency || 'EUR',
        already_imported: importedIds.has(String(t.id)),
        suggested_bail: m ? { ...m.bail, score: m.score, raison: m.raison, sur: m.sur } : null,
      };
    });

    res.json({ transactions: enriched, meta: { has_more: hasMore, next_cursor: hasMore ? cursor : null } });
  } catch (err: any) {
    console.error('getTransactions error:', err);
    res.status(500).json({ error: 'Lecture des transactions Pennylane impossible' });
  }
};

// Baux actifs de la SCI (avec client Pennylane et échéance TTC attendue) et règles apprises.
async function contexteRapprochement(sciId: number): Promise<{ baux: BailRapprochable[]; regles: Map<string, number> }> {
  const r = await pool.query(`
    SELECT b.id AS bail_id, b.code AS bail_code, lo.code AS lot_code,
           CASE WHEN loc.type = 'entreprise' THEN loc.company_name
                ELSE TRIM(COALESCE(loc.first_name,'') || ' ' || COALESCE(loc.last_name,'')) END AS locataire_nom,
           b.pennylane_customer_id, b.pennylane_customer_nom,
           ROUND(b.loyer_ht * (CASE WHEN b.tva_applicable THEN 1 + COALESCE(b.tva_rate,0)/100 ELSE 1 END)
               + COALESCE(b.charges_ht,0) * (CASE WHEN b.tva_applicable AND b.tva_on_charges THEN 1 + COALESCE(b.tva_rate,0)/100 ELSE 1 END), 2)::float AS echeance_ttc
      FROM baux b
      JOIN lots lo ON b.lot_id = lo.id
      JOIN sci_immeuble si ON si.immeuble_id = lo.immeuble_id
      JOIN locataires loc ON b.locataire_id = loc.id
     WHERE b.status = 'actif' AND si.sci_id = $1`, [sciId]);
  const g = await pool.query('SELECT cle, bail_id FROM pennylane_regles WHERE sci_id = $1', [sciId]);
  return { baux: r.rows, regles: new Map(g.rows.map((x: any) => [x.cle, x.bail_id])) };
}

// Après un rattachement manuel : retenir « ce payeur = ce bail » pour la SCI du bail.
async function apprendre(db: { query: typeof pool.query }, bailId: number, label: string | null, userId: number) {
  const cle = clePayeur(label || '');
  if (cle.length < 3) return;
  await db.query(
    `INSERT INTO pennylane_regles (sci_id, cle, bail_id, created_by)
     SELECT si.sci_id, $2, b.id, $3 FROM baux b JOIN lots l ON l.id = b.lot_id
       JOIN sci_immeuble si ON si.immeuble_id = l.immeuble_id WHERE b.id = $1
     ORDER BY si.sci_id LIMIT 1
     ON CONFLICT (sci_id, cle) DO UPDATE SET bail_id = EXCLUDED.bail_id, created_by = EXCLUDED.created_by, created_at = NOW()`,
    [bailId, cle, userId]);
}

// ─── POST /pennylane/import ───────────────────────────────────────────────────
export const importTransaction = async (req: AuthRequest, res: Response) => {
  try {
    const { transaction_id, bail_id, date, amount, label, periode_mois, periode_annee } = req.body;

    if (!transaction_id || !bail_id || !date || !amount) {
      return res.status(400).json({ error: 'transaction_id, bail_id, date, amount requis' });
    }

    const exists = await pool.query(
      'SELECT id FROM encaissements WHERE pennylane_transaction_id = $1',
      [String(transaction_id)]
    );
    if (exists.rows.length) {
      return res.status(409).json({ error: 'Transaction déjà importée' });
    }

    const bail = await pool.query('SELECT locataire_id FROM baux WHERE id = $1', [bail_id]);
    if (!bail.rows.length) return res.status(404).json({ error: 'Bail introuvable' });
    const { locataire_id } = bail.rows[0];

    const count = await pool.query('SELECT COUNT(*) FROM encaissements');
    const newCode = `ENC-${String(parseInt(count.rows[0].count) + 1).padStart(5, '0')}`;

    const result = await pool.query(
      `INSERT INTO encaissements
        (code, bail_id, locataire_id, payment_date, amount, reference, source,
         pennylane_transaction_id, pennylane_import_date, periode_mois, periode_annee)
       VALUES ($1,$2,$3,$4,$5,$6,'pennylane',$7,NOW(),$8,$9)
       RETURNING *`,
      [
        newCode, bail_id, locataire_id, date, parseFloat(amount),
        label || null, String(transaction_id),
        periode_mois || null, periode_annee || null,
      ]
    );

    await apprendre(pool, Number(bail_id), label || null, req.user!.id).catch(e => console.error('[pennylane] règle :', e.message));
    res.status(201).json(result.rows[0]);
  } catch (err: any) {
    console.error('importTransaction error:', err);
    res.status(500).json({ error: err.message });
  }
};

// ─── POST /pennylane/import-batch ─────────────────────────────────────────────
export const importBatch = async (req: AuthRequest, res: Response) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const items: any[] = req.body.items || [];
    let imported = 0;
    const errors: string[] = [];

    const count = await client.query('SELECT COUNT(*) FROM encaissements');
    let counter = parseInt(count.rows[0].count);

    for (const item of items) {
      const { transaction_id, bail_id, date, amount, label, periode_mois, periode_annee } = item;
      if (!transaction_id || !bail_id || !date || !amount) {
        errors.push(`Transaction ${transaction_id}: données incomplètes`); continue;
      }

      const exists = await client.query(
        'SELECT id FROM encaissements WHERE pennylane_transaction_id = $1', [String(transaction_id)]
      );
      if (exists.rows.length) { errors.push(`Transaction ${transaction_id}: déjà importée`); continue; }

      const bail = await client.query('SELECT locataire_id FROM baux WHERE id = $1', [bail_id]);
      if (!bail.rows.length) { errors.push(`Bail #${bail_id}: introuvable`); continue; }

      counter++;
      const code = `ENC-${String(counter).padStart(5, '0')}`;

      await client.query(
        `INSERT INTO encaissements
          (code, bail_id, locataire_id, payment_date, amount, reference, source,
           pennylane_transaction_id, pennylane_import_date, periode_mois, periode_annee)
         VALUES ($1,$2,$3,$4,$5,$6,'pennylane',$7,NOW(),$8,$9)`,
        [code, bail_id, bail.rows[0].locataire_id, date, parseFloat(amount),
         label || null, String(transaction_id), periode_mois || null, periode_annee || null]
      );
      await apprendre(client as any, Number(bail_id), label || null, req.user!.id);
      imported++;
    }

    await client.query('COMMIT');
    res.json({ imported, errors });
  } catch (err: any) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
};

// ─── GET /pennylane/treasury ──────────────────────────────────────────────────
// Retourne les soldes bancaires en direct des SCI du périmètre demandé :
// la société choisie (sci_id), sinon le client choisi (tenant_id, superadmin),
// sinon toutes les SCI autorisées. Ne jamais se reposer sur la seule RLS :
// pour un superadmin elle laisse tout passer, tous clients confondus.
export const getTreasury = async (req: AuthRequest, res: Response) => {
  try {
    const { id: userId, role, tenantId } = req.user!;
    const demandees = await resolveRequestSciIds(req);
    const autorisees = await getAuthorizedSciIds(userId, role, tenantId ?? null);
    const perimetre = demandees === null ? autorisees : demandees.filter(id => autorisees.includes(id));
    if (perimetre.length === 0) return res.json({ scis: [], grand_total: 0 });

    const scis = await pool.query(`
      SELECT id, name, pennylane_api_token, pennylane_company_id
      FROM sci
      WHERE id = ANY($2::int[])
        AND (pennylane_api_token IS NOT NULL
             OR (pennylane_company_id IS NOT NULL AND $1::boolean))
      ORDER BY name
    `, [Boolean(process.env.PENNYLANE_FIRM_TOKEN?.trim()), perimetre]);

    const results = await Promise.all(scis.rows.map(async (sci: any) => {
      const acces = accesDepuis(sci)!;
      try {
        // 1. Récupérer les comptes bancaires
        const accountsRes = await fetch(`${PENNYLANE_BASE}/bank_accounts`, {
          headers: pennylaneHeaders(acces),
        });

        if (!accountsRes.ok) {
          return { sci_id: sci.id, sci_name: sci.name, error: `Scope manquant (HTTP ${accountsRes.status})`, accounts: [] };
        }

        const accountsData = await accountsRes.json() as any;
        const accounts = (accountsData.items || accountsData.bank_accounts || []) as any[];

        // 2. Récupérer les transactions récentes pour le flux de tréso (30 derniers jours)
        const dateFrom = new Date();
        dateFrom.setDate(dateFrom.getDate() - 90);
        const dateFromStr = dateFrom.toISOString().split('T')[0];

        // Pagination par curseur (100 par page, 20 pages au plus)
        const transactions: any[] = [];
        let curseur: string | null = null;
        for (let page = 0; page < 20; page++) {
          const txRes = await fetch(
            `${PENNYLANE_BASE}/transactions?limit=100&filter=${filtreDepuis(dateFromStr)}${curseur ? `&cursor=${encodeURIComponent(curseur)}` : ''}`,
            { headers: pennylaneHeaders(acces) }
          );
          if (!txRes.ok) break;
          const txData = await txRes.json() as any;
          transactions.push(...(txData.items || []));
          if (!txData.has_more || !txData.next_cursor) break;
          curseur = txData.next_cursor;
        }

        let monthlyFlow: Record<string, { income: number; expenses: number }> = {};
        {

          for (const tx of transactions) {
            const month = (tx.date || '').substring(0, 7); // YYYY-MM
            if (!month) continue;
            if (!monthlyFlow[month]) monthlyFlow[month] = { income: 0, expenses: 0 };
            const amount = parseFloat(tx.amount || 0);
            if (amount > 0) monthlyFlow[month].income   += amount;
            else             monthlyFlow[month].expenses += Math.abs(amount);
          }
        }

        const totalBalance = accounts.reduce((sum: number, acc: any) =>
          sum + parseFloat(acc.balance || acc.current_balance || 0), 0
        );

        return {
          sci_id:       sci.id,
          sci_name:     sci.name,
          total_balance: totalBalance,
          accounts:     accounts.map((acc: any) => ({
            id:      acc.id,
            name:    acc.name || acc.label || `Compte ${acc.id}`,
            balance: parseFloat(acc.balance || acc.current_balance || 0),
            iban:    acc.iban || null,
            currency: acc.currency || 'EUR',
          })),
          monthly_flow: Object.entries(monthlyFlow)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([month, flow]) => ({ month, ...flow })),
        };
      } catch (err: any) {
        return { sci_id: sci.id, sci_name: sci.name, error: err.message, accounts: [] };
      }
    }));

    const grandTotal = results.reduce((sum, r: any) => sum + (r.total_balance || 0), 0);

    res.json({ scis: results, grand_total: grandTotal });
  } catch (err: any) {
    console.error('getTreasury error:', err);
    res.status(500).json({ error: err.message });
  }
};

// ─── Liens bail ↔ client Pennylane ────────────────────────────────────────────
async function clientsPennylane(acces: AccesPennylane | string): Promise<{ id: string; name: string }[]> {
  const out: { id: string; name: string }[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 20; page++) {
    const params = new URLSearchParams({ limit: '100' });
    if (cursor) params.append('cursor', cursor);
    const r = await fetch(`${PENNYLANE_BASE}/customers?${params}`, { headers: pennylaneHeaders(acces) });
    if (!r.ok) throw new Error(`Clients Pennylane : HTTP ${r.status}`);
    const d = await r.json() as any;
    out.push(...(d.items || []).map((c: any) => ({ id: String(c.id), name: c.name || '' })));
    if (!d.has_more) break;
    cursor = d.next_cursor;
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}

// GET /pennylane/liens?sci_id= : baux actifs, client relié, client proposé
export const getLiens = async (req: AuthRequest, res: Response) => {
  try {
    const sciId = parseSciId(req);
    if (!sciId) return res.status(400).json({ error: 'sci_id requis' });
    const acces = await getToken(sciId);
    if (!acces) return res.status(400).json({ error: 'Cette SCI n\'est pas reliée à Pennylane' });
    const clients = await clientsPennylane(acces);
    const { baux } = await contexteRapprochement(sciId);
    res.json({
      clients,
      baux: baux.map(b => ({
        bail_id: b.bail_id, bail_code: b.bail_code, lot_code: b.lot_code, locataire_nom: b.locataire_nom,
        pennylane_customer_id: b.pennylane_customer_id, pennylane_customer_nom: b.pennylane_customer_nom,
        propose: b.pennylane_customer_id ? null : clientPropose(b.locataire_nom, clients),
      })),
    });
  } catch (err: any) {
    console.error('getLiens error:', err);
    res.status(500).json({ error: 'Lecture des clients Pennylane impossible' });
  }
};

// PUT /pennylane/liens { sci_id, liens: [{ bail_id, customer_id|null }] }
export const saveLiens = async (req: AuthRequest, res: Response) => {
  try {
    const sciId = Number(req.body?.sci_id);
    const liens: any[] = Array.isArray(req.body?.liens) ? req.body.liens : [];
    if (!sciId || liens.length === 0) return res.status(400).json({ error: 'sci_id et liens requis' });
    const acces = await getToken(sciId);
    if (!acces) return res.status(400).json({ error: 'Cette SCI n\'est pas reliée à Pennylane' });
    const clients = new Map((await clientsPennylane(acces)).map(c => [c.id, c.name]));
    const { baux } = await contexteRapprochement(sciId);
    const bauxSci = new Set(baux.map(b => b.bail_id));
    let maj = 0;
    for (const l of liens) {
      const bailId = Number(l.bail_id);
      if (!bauxSci.has(bailId)) continue; // bail hors de cette SCI ou non visible
      const cid = l.customer_id ? String(l.customer_id) : null;
      if (cid && !clients.has(cid)) continue; // client inconnu dans ce dossier Pennylane
      await pool.query('UPDATE baux SET pennylane_customer_id = $1, pennylane_customer_nom = $2 WHERE id = $3',
        [cid, cid ? clients.get(cid) : null, bailId]);
      maj++;
    }
    await pool.query(`INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details) VALUES ($1, 'update', 'pennylane_liens', $2, $3)`,
      [req.user!.id, sciId, JSON.stringify({ liens: liens.length, maj })]);
    res.json({ maj });
  } catch (err: any) {
    console.error('saveLiens error:', err);
    res.status(500).json({ error: 'Enregistrement des liens impossible' });
  }
};

// POST /pennylane/synchroniser { sci_id, depuis? } : importe les encaissements
// rattachés avec certitude (client Pennylane, règle apprise, nom du client).
export const synchroniserEncaissements = async (req: AuthRequest, res: Response) => {
  try {
    const sciId = Number(req.body?.sci_id);
    if (!sciId) return res.status(400).json({ error: 'sci_id requis' });
    const acces = await getToken(sciId);
    if (!acces) return res.status(400).json({ error: 'Cette SCI n\'est pas reliée à Pennylane' });
    const depuis = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.depuis || '')) ? String(req.body.depuis)
      : new Date(Date.now() - 183 * 86400000).toISOString().slice(0, 10);
    const { baux, regles } = await contexteRapprochement(sciId);

    const transactions: any[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 20; page++) {
      const params = new URLSearchParams({ limit: '100', filter: JSON.stringify([{ field: 'date', operator: 'gteq', value: depuis }]) });
      if (cursor) params.append('cursor', cursor);
      const r = await fetch(`${PENNYLANE_BASE}/transactions?${params}`, { headers: pennylaneHeaders(acces) });
      if (!r.ok) return res.status(r.status === 401 ? 400 : r.status).json({ error: 'Accès Pennylane refusé pour cette SCI' });
      const d = await r.json() as any;
      transactions.push(...(d.items || []).filter((t: any) => parseFloat(t.amount ?? 0) > 0));
      if (!d.has_more) break;
      cursor = d.next_cursor;
    }
    const deja = transactions.length
      ? new Set((await pool.query('SELECT pennylane_transaction_id FROM encaissements WHERE pennylane_transaction_id = ANY($1::text[])',
          [transactions.map(t => String(t.id))])).rows.map((r: any) => r.pennylane_transaction_id))
      : new Set<string>();

    const client = await pool.connect();
    let importes = 0, montant = 0, aVerifier = 0;
    try {
      await client.query('BEGIN');
      // Numérotation à partir du plus grand code ENC-n existant (le nombre de lignes peut déjà être pris)
      let compteur = parseInt((await client.query(
        `SELECT COALESCE(MAX((regexp_match(code, '^ENC-(\\d+)$'))[1]::int), 0) AS n FROM encaissements`)).rows[0].n, 10);
      for (const t of transactions) {
        if (deja.has(String(t.id))) continue;
        const amount = parseFloat(t.amount);
        const m = rapprocher({ amount, label: t.label || '', customer_id: t.customer?.id ? String(t.customer.id) : null }, baux, regles);
        if (!m || !m.sur) { aVerifier++; continue; }
        const loc = await client.query('SELECT locataire_id FROM baux WHERE id = $1', [m.bail.bail_id]);
        if (!loc.rows.length) continue;
        compteur++;
        const d = new Date(t.date);
        await client.query(
          `INSERT INTO encaissements (code, bail_id, locataire_id, payment_date, amount, reference, source,
             pennylane_transaction_id, pennylane_import_date, periode_mois, periode_annee)
           VALUES ($1,$2,$3,$4,$5,$6,'pennylane',$7,NOW(),$8,$9)`,
          // doublons écartés plus haut (deja) ; pas de contrainte d'unicité en prod
          [`ENC-${String(compteur).padStart(5, '0')}`, m.bail.bail_id, loc.rows[0].locataire_id, t.date, amount,
           (t.label || '').slice(0, 500), String(t.id), d.getMonth() + 1, d.getFullYear()]);
        importes++; montant += amount;
      }
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
    if (importes) await pool.query(`INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details) VALUES ($1, 'create', 'encaissements_pennylane', $2, $3)`,
      [req.user!.id, sciId, JSON.stringify({ depuis, importes, montant: Math.round(montant * 100) / 100 })]);
    res.json({ depuis, importes, montant: Math.round(montant * 100) / 100, a_verifier: aVerifier });
  } catch (err: any) {
    console.error('synchroniserEncaissements error:', err);
    res.status(500).json({ error: 'Synchronisation Pennylane impossible' });
  }
};
