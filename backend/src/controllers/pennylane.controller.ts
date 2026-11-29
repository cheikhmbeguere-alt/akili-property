import { Response } from 'express';
import pool from '../config/database';
import { AuthRequest } from '../middleware/auth.middleware';

const PENNYLANE_BASE = 'https://app.pennylane.com/api/external/v2';

// ─── Accès Pennylane d'une SCI ───────────────────────────────────────────────
// 1. Jeton propre à la SCI (ancien mode, saisi à la main) s'il existe ;
// 2. sinon jeton CABINET (PENNYLANE_FIRM_TOKEN) + en-tête X-Company-Id, pour
//    toute SCI liée à sa société Pennylane (import cabinet / akili-pilot).
// La lecture de la SCI passe par la RLS : pas d'accès à une SCI non autorisée.
interface AccesPennylane { token: string; companyId: string | null }

function accesDepuis(row: { pennylane_api_token?: string | null; pennylane_company_id?: string | null }): AccesPennylane | null {
  if (row.pennylane_api_token) return { token: row.pennylane_api_token, companyId: null };
  const cabinet = process.env.PENNYLANE_FIRM_TOKEN?.trim();
  if (cabinet && row.pennylane_company_id) return { token: cabinet, companyId: String(row.pennylane_company_id) };
  return null;
}

async function getToken(sciId: number): Promise<AccesPennylane | null> {
  const r = await pool.query(
    `SELECT pennylane_api_token, pennylane_company_id FROM sci WHERE id = $1`, [sciId]
  );
  return r.rows[0] ? accesDepuis(r.rows[0]) : null;
}

function pennylaneHeaders(acces: string | AccesPennylane): Record<string, string> {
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

    const cursor = req.query.cursor as string | undefined;
    const params = new URLSearchParams({ 'limit': '50' });
    if (cursor) params.append('cursor', cursor);

    const r = await fetch(`${PENNYLANE_BASE}/transactions?${params}`, {
      headers: pennylaneHeaders(token),
    });

    if (!r.ok) {
      const errText = await r.text();
      // Ne jamais retransmettre un 401 Pennylane → le frontend le confondrait avec une session expirée
      const httpStatus = r.status === 401 ? 400 : r.status;
      return res.status(httpStatus).json({ error: `Token Pennylane invalide ou expiré — reconnectez-le dans les paramètres` });
    }

    const data = await r.json() as any;
    const transactions = (data.items || data.bank_transactions || []) as any[];
    if (transactions.length > 0) console.log('[Pennylane] Champs transaction:', Object.keys(transactions[0]));

    // Marquer celles déjà importées
    const ids = transactions.map((t: any) => t.id).filter(Boolean);
    let importedIds = new Set<string>();
    if (ids.length) {
      const existing = await pool.query(
        `SELECT pennylane_transaction_id FROM encaissements
         WHERE pennylane_transaction_id = ANY($1::text[])`,
        [ids]
      );
      importedIds = new Set(existing.rows.map((r: any) => r.pennylane_transaction_id));
    }

    // Charger les baux actifs de cette SCI uniquement
    const bauxResult = await pool.query(`
      SELECT b.id AS bail_id, b.code AS bail_code,
        lo.code AS lot_code, lo.name AS lot_name,
        im.name AS immeuble_name,
        b.loyer_ht,
        b.locataire_id,
        CASE WHEN loc.type = 'entreprise' THEN loc.company_name
          ELSE TRIM(COALESCE(loc.first_name,'') || ' ' || COALESCE(loc.last_name,''))
        END AS locataire_nom
      FROM baux b
      JOIN lots lo          ON b.lot_id = lo.id
      JOIN immeubles im     ON lo.immeuble_id = im.id
      JOIN sci_immeuble si  ON si.immeuble_id = im.id
      JOIN locataires loc   ON b.locataire_id = loc.id
      WHERE b.status = 'actif' AND si.sci_id = $1
    `, [sciId]);
    const baux = bauxResult.rows;

    // Enrichir chaque transaction avec suggestion de matching
    const enriched = transactions.map((t: any) => {
      const amount = parseFloat(t.amount_eur || t.currency_amount || t.amount || 0);
      const rawDate = t.date || t.transaction_date || t.executed_at || t.execution_date || null;
      const label  = (t.label || t.description || t.title || '').toLowerCase();
      // V2 : tiers dans customer.name (encaissement) ou supplier.name (dépense)
      const thirdpartyRaw = t.customer?.name || t.supplier?.name || t.thirdparty_name || t.counterpart_name || t.third_party || '';
      const thirdparty = thirdpartyRaw.toLowerCase();

      let bestMatch: any = null;
      let bestScore = 0;

      for (const b of baux) {
        let score = 0;
        const nomLow = b.locataire_nom.toLowerCase();

        // Matching montant ±5%
        const loyer = parseFloat(b.loyer_ht);
        if (loyer > 0 && Math.abs(amount - loyer) / loyer < 0.05) score += 40;

        // Matching nom locataire dans le tiers (priorité) ou le libellé
        if (nomLow && (thirdparty.includes(nomLow) || label.includes(nomLow))) score += 50;
        else {
          const parts = nomLow.split(' ');
          const matchParts = parts.filter((p: string) => p.length > 2 && (thirdparty.includes(p) || label.includes(p)));
          score += matchParts.length * 15;
        }

        // Matching code lot
        if (b.lot_code && label.includes(b.lot_code.toLowerCase())) score += 30;

        if (score > bestScore) { bestScore = score; bestMatch = b; }
      }

      return {
        id: t.id,
        date: rawDate,
        label: t.label || t.description || t.title || '',
        amount: amount,
        thirdparty: thirdpartyRaw,
        currency: t.currency || 'EUR',
        already_imported: importedIds.has(String(t.id)),
        suggested_bail: bestScore >= 40 ? { ...bestMatch, score: bestScore } : null,
      };
    });

    res.json({
      transactions: enriched,
      meta: {
        has_more: data.has_more || false,
        next_cursor: data.next_cursor || null,
        total_pages: data.total_pages || null,
        current_page: data.current_page || null,
      },
    });
  } catch (err: any) {
    console.error('getTransactions error:', err);
    res.status(500).json({ error: err.message });
  }
};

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
// Retourne les soldes bancaires en direct pour toutes les SCI configurées
export const getTreasury = async (req: AuthRequest, res: Response) => {
  try {
    const scis = await pool.query(`
      SELECT id, name, pennylane_api_token, pennylane_company_id
      FROM sci
      WHERE pennylane_api_token IS NOT NULL
         OR (pennylane_company_id IS NOT NULL AND $1::boolean)
      ORDER BY name
    `, [Boolean(process.env.PENNYLANE_FIRM_TOKEN?.trim())]);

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
