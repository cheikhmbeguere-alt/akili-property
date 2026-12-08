import { Response } from 'express';
import ExcelJS from 'exceljs';
import fs from 'fs';
import path from 'path';
import pool from '../config/database';
import { AuthRequest, resolveRequestSciIds } from '../middleware/auth.middleware';

const MOIS_FR = ['', 'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
                 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];

export const exportEtatLocatif = async (req: AuthRequest, res: Response) => {
  try {
    const { date } = req.query;
    const refDate = date ? String(date) : new Date().toISOString().split('T')[0];
    // Périmètre client / société : jamais les lots d'un autre client
    const sciIds = await resolveRequestSciIds(req);
    if (sciIds !== null && sciIds.length === 0) return res.status(403).json({ error: 'Aucune société accessible' });

    // ── Requête état locatif à la date de référence ──────────────────────────
    const result = await pool.query(`
      SELECT
        i.code          AS immeuble_code,
        i.name          AS immeuble_name,
        i.address       AS immeuble_address,
        i.city          AS immeuble_city,
        i.postal_code   AS immeuble_postal_code,
        lot.code        AS lot_code,
        lot.name        AS lot_name,
        lot.surface,
        lot.floor,
        lot.type        AS lot_type,
        b.code          AS bail_code,
        b.type_bail,
        b.start_date,
        b.end_date,
        b.status        AS bail_status,
        -- Montants ANNUELS : le loyer d'un bail est saisi par échéance (mois, trimestre, an)
        b.loyer_ht * (CASE b.quittancement_frequency WHEN 'trimestriel' THEN 4 WHEN 'annuel' THEN 1 ELSE 12 END) AS loyer_ht,
        COALESCE(b.charges_ht, 0) * (CASE b.quittancement_frequency WHEN 'trimestriel' THEN 4 WHEN 'annuel' THEN 1 ELSE 12 END) AS charges_ht,
        b.tva_applicable,
        b.tva_rate,
        b.tva_on_charges,
        b.depot_garantie,
        b.depot_garantie_received_date,
        COALESCE(b.last_indexation_date,
                 (SELECT MAX(ix.indexation_date) FROM indexations ix WHERE ix.bail_id = b.id)) AS last_indexation_date,
        b.budget_charges_annuel,
        b.taxe_fonciere_annuelle,
        ROUND((b.loyer_ht * (CASE WHEN b.tva_applicable THEN 1 + COALESCE(b.tva_rate, 0) / 100 ELSE 1 END)
             + COALESCE(b.charges_ht, 0) * (CASE WHEN b.tva_applicable AND b.tva_on_charges THEN 1 + COALESCE(b.tva_rate, 0) / 100 ELSE 1 END))
             * (CASE b.quittancement_frequency WHEN 'trimestriel' THEN 4 WHEN 'annuel' THEN 1 ELSE 12 END), 2) AS total_ttc,
        CASE
          WHEN loc.type = 'entreprise' THEN loc.company_name
          ELSE CONCAT(loc.first_name, ' ', loc.last_name)
        END             AS locataire_nom,
        loc.type        AS locataire_type,
        loc.email       AS locataire_email,
        loc.phone       AS locataire_phone,
        loc.siret       AS locataire_siret
      FROM lots lot
      JOIN immeubles i ON lot.immeuble_id = i.id
      LEFT JOIN baux b
        ON  b.lot_id    = lot.id
        AND b.start_date <= $1::date
        AND (b.end_date IS NULL OR b.end_date >= $1::date)
        AND b.status    = 'actif'
      LEFT JOIN locataires loc ON b.locataire_id = loc.id
      WHERE ($2::int[] IS NULL OR i.id IN (SELECT immeuble_id FROM sci_immeuble WHERE sci_id = ANY($2::int[])))
      ORDER BY i.name, lot.code
    `, [refDate, sciIds]);

    const rows = result.rows;

    // ── Classeur à la charte AKILI v1.0 ──────────────────────────────────────
    // Noir pour le titre et les en-têtes, or en accent (filets), ivoire pour les
    // sections, Poppins (titres) / Inter (données), couleurs fonctionnelles
    // réservées au statut, pied de page « AKILI — Expertise comptable ».
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'AKILI';
    workbook.created = new Date();

    const ws = workbook.addWorksheet('État locatif', {
      properties: { tabColor: { argb: 'FFAF9500' } },
      pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
      headerFooter: { oddFooter: '&L&"Inter"&8&K6B6B6BAKILI — Expertise comptable&R&"Inter"&8&K6B6B6BPage &P / &N' },
    });

    const NOIR = 'FF000000', OR = 'FFAF9500', OR_TEXTE = 'FF756400', IVOIRE = 'FFF8F5EC', OR_50 = 'FFFBF8EC';
    const ENCRE = 'FF111111', GRIS = 'FF6B6B6B', TRAIT = 'FFE5E5E5', BLANC = 'FFFFFFFF';
    const fond = (argb: string) => ({ type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb } });
    const fin = { style: 'thin' as const, color: { argb: TRAIT } };
    const bordures = { top: fin, left: fin, right: fin, bottom: fin };
    const NB_COLS = 24;
    const derniereCol = 'X';

    // ── Bandeau titre : noir, logo officiel à gauche, titre blanc ────────────
    const d = new Date(`${refDate}T00:00:00`);
    const titre = `État locatif au ${d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}`;
    ws.mergeCells('A1:B1');
    ws.mergeCells(`C1:${derniereCol}1`);
    ws.getRow(1).height = 36;
    for (let c = 1; c <= NB_COLS; c++) ws.getRow(1).getCell(c).fill = fond(NOIR);
    const titleCell = ws.getCell('C1');
    titleCell.value = titre;
    titleCell.font = { name: 'Poppins', bold: true, size: 14, color: { argb: BLANC } };
    titleCell.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };
    try {
      const logo = workbook.addImage({
        buffer: fs.readFileSync(path.join(__dirname, '../../assets/brand/akili-logo-couleur-fond-noir_400px.png')) as any,
        extension: 'png',
      });
      ws.addImage(logo, { tl: { col: 0.15, row: 0.2 }, ext: { width: 120, height: 28.5 } });
    } catch { /* logo absent : le bandeau reste lisible sans lui */ }

    ws.mergeCells(`A2:${derniereCol}2`);
    const subCell = ws.getCell('A2');
    subCell.value = `Généré le ${new Date().toLocaleDateString('fr-FR')}`;
    subCell.font = { name: 'Inter', size: 9, italic: true, color: { argb: GRIS } };
    subCell.alignment = { horizontal: 'left', vertical: 'middle' };
    ws.getRow(2).height = 18;

    ws.addRow([]); // ligne vide

    // ── En-têtes colonnes ────────────────────────────────────────────────────
    const headers = [
      { key: 'immeuble',        label: 'Immeuble',        width: 20 },
      { key: 'adresse',         label: 'Adresse',         width: 26 },
      { key: 'lot_code',        label: 'Lot',             width: 12 },
      { key: 'lot_nom',         label: 'Désignation',     width: 34 },
      { key: 'surface',         label: 'Surface (m²)',    width: 11 },
      { key: 'etage',           label: 'Étage',           width: 7  },
      { key: 'type_lot',        label: 'Type',            width: 12 },
      { key: 'statut',          label: 'Statut',          width: 10 },
      { key: 'locataire',       label: 'Locataire',       width: 24 },
      { key: 'siret',           label: 'SIRET',           width: 16 },
      { key: 'email',           label: 'E-mail',          width: 24 },
      { key: 'type_bail',       label: 'Type de bail',    width: 13 },
      { key: 'bail_code',       label: 'N° de bail',      width: 13 },
      { key: 'debut_bail',      label: 'Début du bail',   width: 12 },
      { key: 'fin_bail',        label: 'Fin du bail',     width: 12 },
      { key: 'loyer_ht',        label: 'Loyer HT / an (€)', width: 14 },
      { key: 'charges_ht',      label: 'Provisions sur charges HT / an (€)', width: 16 },
      { key: 'tva',             label: 'TVA',             width: 8  },
      { key: 'total_ttc',       label: 'Total TTC / an (€)', width: 14 },
      { key: 'depot_garantie',  label: 'Dépôt de garantie (€)', width: 14 },
      { key: 'dg_date',         label: 'Réception du dépôt',    width: 13 },
      { key: 'derniere_index',  label: 'Dernière indexation',   width: 13 },
      { key: 'budget_charges',  label: 'Budget charges refacturables / an HT (€)', width: 20 },
      { key: 'taxe_fonciere',   label: 'Taxe foncière refacturable / an (€)',     width: 19 },
    ];
    headers.forEach((h, i) => { ws.getColumn(i + 1).width = h.width; });

    const headerRow = ws.addRow(headers.map(h => h.label));
    headerRow.height = 46;
    headerRow.eachCell(cell => {
      cell.font = { name: 'Poppins', bold: true, size: 10, color: { argb: BLANC } };
      cell.fill = fond(NOIR);
      cell.border = { top: fin, left: fin, right: fin, bottom: { style: 'medium', color: { argb: OR } } };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    });

    // ── Données ──────────────────────────────────────────────────────────────
    const fmtDate = (v: any) => v ? new Date(v).toLocaleDateString('fr-FR') : '';
    const fmtNum  = (n: any) => n ? parseFloat(n) : 0;
    // Montant facultatif : vide si non renseigné (≠ 0 saisi)
    const fmtOpt = (n: any) => (n === null || n === undefined ? '' : parseFloat(n));
    const COLS_MONTANT = [16, 17, 19, 20, 23, 24];
    const COLS_DROITE = [5, 6, ...COLS_MONTANT];
    const typeBailLabels: Record<string, string> = {
      commercial: 'Commercial', habitation: 'Habitation', professionnel: 'Professionnel', mixte: 'Mixte',
    };

    let totalLots = 0, lotsVacants = 0, totalLoyer = 0, totalBudget = 0, totalTaxe = 0;
    let lastImmeuble = '';

    for (const r of rows) {
      totalLots++;
      const isVacant = !r.bail_code;
      if (isVacant) lotsVacants++;
      else {
        totalLoyer += fmtNum(r.total_ttc);
        totalBudget += fmtNum(r.budget_charges_annuel);
        totalTaxe += fmtNum(r.taxe_fonciere_annuelle);
      }

      // Ligne de section par immeuble : ivoire, Poppins, filet or en bas
      if (r.immeuble_name !== lastImmeuble) {
        const sec = ws.addRow([r.immeuble_name]);
        ws.mergeCells(`A${sec.number}:${derniereCol}${sec.number}`);
        sec.height = 20;
        const c = sec.getCell(1);
        c.font = { name: 'Poppins', bold: true, size: 10, color: { argb: NOIR } };
        c.fill = fond(IVOIRE);
        c.alignment = { vertical: 'middle' };
        c.border = { bottom: { style: 'thin', color: { argb: OR } } };
        lastImmeuble = r.immeuble_name;
      }

      const dataRow = ws.addRow([
        r.immeuble_name,
        [r.immeuble_address, r.immeuble_postal_code, r.immeuble_city].filter(Boolean).join(' '),
        r.lot_code,
        r.lot_name || '',
        fmtNum(r.surface) || '',
        r.floor ?? '',
        r.lot_type || '',
        isVacant ? 'Vacant' : 'Occupé',
        r.locataire_nom || '',
        r.locataire_siret || '',
        r.locataire_email || '',
        r.type_bail ? typeBailLabels[r.type_bail] || r.type_bail : '',
        r.bail_code || '',
        fmtDate(r.start_date),
        fmtDate(r.end_date),
        isVacant ? '' : fmtNum(r.loyer_ht),
        isVacant ? '' : fmtNum(r.charges_ht),
        isVacant ? '' : r.tva_applicable ? `${fmtNum(r.tva_rate)} %` : 'Non',
        isVacant ? '' : fmtNum(r.total_ttc),
        isVacant ? '' : fmtOpt(r.depot_garantie),
        fmtDate(r.depot_garantie_received_date),
        fmtDate(r.last_indexation_date),
        isVacant ? '' : fmtOpt(r.budget_charges_annuel),
        isVacant ? '' : fmtOpt(r.taxe_fonciere_annuelle),
      ]);
      dataRow.height = 18;

      for (let col = 1; col <= NB_COLS; col++) {
        const cell = dataRow.getCell(col);
        cell.font = { name: 'Inter', size: 10, color: { argb: ENCRE } };
        cell.border = bordures;
        cell.alignment = { vertical: 'middle', horizontal: COLS_DROITE.includes(col) ? 'right' : 'left' };
        if (COLS_MONTANT.includes(col) && typeof cell.value === 'number') cell.numFmt = '#,##0.00 €;-#,##0.00 €';
        if (col === 5 && typeof cell.value === 'number') cell.numFmt = '#,##0.00';
      }
      // Statut : seule cellule colorée, couleurs fonctionnelles de la charte
      const st = dataRow.getCell(8);
      st.font = { name: 'Inter', size: 10, bold: true, color: { argb: isVacant ? 'FF6B6B6B' : 'FF2E7D4F' } };
      st.fill = fond(isVacant ? 'FFF2F2F2' : 'FFE3F1E8');
      st.alignment = { horizontal: 'center', vertical: 'middle' };
    }

    // ── Ligne de total : fond or très clair, gras ────────────────────────────
    ws.addRow([]);
    const totaux: any[] = new Array(NB_COLS).fill('');
    totaux[0] = `Total : ${totalLots} lots, ${totalLots - lotsVacants} occupés, ${lotsVacants} vacants`;
    totaux[16] = 'Loyers TTC / an';
    totaux[18] = totalLoyer;
    totaux[22] = totalBudget;
    totaux[23] = totalTaxe;
    const totRow = ws.addRow(totaux);
    totRow.height = 22;
    for (let col = 1; col <= NB_COLS; col++) {
      const cell = totRow.getCell(col);
      cell.font = { name: 'Inter', bold: true, size: 10, color: { argb: ENCRE } };
      cell.fill = fond(OR_50);
      cell.border = { top: { style: 'thin', color: { argb: OR } }, bottom: { style: 'thin', color: { argb: OR } } };
      cell.alignment = { vertical: 'middle', horizontal: [17, 19, 23, 24].includes(col) ? 'right' : 'left' };
      if ([19, 23, 24].includes(col)) cell.numFmt = '#,##0.00 €';
    }
    totRow.getCell(17).font = { name: 'Inter', bold: true, size: 10, color: { argb: OR_TEXTE } };
    ws.mergeCells(`A${totRow.number}:P${totRow.number}`);

    ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: NB_COLS } };
    ws.views = [{ state: 'frozen', xSplit: 0, ySplit: 4 }];

    // ── Envoyer ──────────────────────────────────────────────────────────────
    const filename = `etat-locatif-${refDate}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (error) {
    console.error('exportEtatLocatif error:', error);
    if (!res.headersSent) res.status(500).json({ error: 'Erreur génération Excel' });
  }
};

// ─── Export FEC (Fichier d'Ecritures Comptables) ──────────────────────────────
export const exportFEC = async (req: AuthRequest, res: Response) => {
  try {
    const { annee, sci_id } = req.query;
    const y = annee ? parseInt(String(annee)) : new Date().getFullYear();

    // sci_id passe par resolveRequestSciIds : une société hors périmètre ne
    // renvoie rien, et sans société on s'en tient au client choisi
    const sciIds = await resolveRequestSciIds(req);
    if (sciIds !== null && sciIds.length === 0) return res.status(403).json({ error: 'Aucune société accessible' });
    const whereClause = `WHERE EXTRACT(YEAR FROM e.payment_date) = $1 AND ($2::int[] IS NULL OR si.sci_id = ANY($2::int[]))`;
    const params: any[] = [y, sciIds];

    const result = await pool.query(`
      SELECT
        e.id, e.payment_date, e.amount, e.reference,
        e.payment_method,
        b.code AS bail_code,
        CASE WHEN loc.type = 'entreprise' THEN loc.company_name
             ELSE CONCAT(loc.first_name, ' ', loc.last_name)
        END AS locataire_nom,
        loc.siret AS locataire_siret,
        lot.code AS lot_code,
        i.code AS immeuble_code,
        s.name AS sci_name, s.siret AS sci_siret
      FROM encaissements e
      JOIN baux b ON e.bail_id = b.id
      JOIN locataires loc ON b.locataire_id = loc.id
      JOIN lots lot ON b.lot_id = lot.id
      JOIN immeubles i ON lot.immeuble_id = i.id
      JOIN sci_immeuble si ON si.immeuble_id = i.id
      JOIN sci s ON s.id = si.sci_id
      ${whereClause}
      ORDER BY e.payment_date ASC, e.id ASC
    `, params);

    const rows = result.rows;

    // Format FEC (tab-separated, ISO format)
    const FEC_HEADER = [
      'JournalCode', 'JournalLib', 'EcritureNum', 'EcritureDate',
      'CompteNum', 'CompteLib', 'CompAuxNum', 'CompAuxLib',
      'PieceRef', 'PieceDate', 'EcritureLib',
      'Debit', 'Credit', 'EcritureLet', 'DateLet', 'ValidDate',
      'Montantdevise', 'Idevise'
    ].join('\t');

    const fmtFecDate = (d: any) => {
      if (!d) return '';
      const dt = d instanceof Date ? d : new Date(d);
      return `${dt.getFullYear()}${String(dt.getMonth()+1).padStart(2,'0')}${String(dt.getDate()).padStart(2,'0')}`;
    };

    const fmtMontant = (n: number) => Math.abs(n).toFixed(2).replace('.', ',');

    let ecritureNum = 1;
    const lines: string[] = [FEC_HEADER];

    for (const r of rows) {
      const dateStr = fmtFecDate(r.payment_date);
      const num = `BQ${String(ecritureNum).padStart(6, '0')}`;
      const libelle = `${r.bail_code} - ${r.locataire_nom}`.substring(0, 99);
      const montant = parseFloat(r.amount);

      // Écriture 1 : débit banque (512xxx)
      lines.push([
        'BQ', 'Banque', num, dateStr,
        '512000', 'Banque', '', '',
        r.reference || num, dateStr, libelle,
        fmtMontant(montant), '0,00', '', '', dateStr,
        fmtMontant(montant), 'EUR'
      ].join('\t'));

      // Écriture 2 : crédit loyer (706xxx)
      lines.push([
        'BQ', 'Banque', num, dateStr,
        '706100', 'Loyers et charges', r.locataire_siret || '', r.locataire_nom || '',
        r.reference || num, dateStr, libelle,
        '0,00', fmtMontant(montant), '', '', dateStr,
        fmtMontant(montant), 'EUR'
      ].join('\t'));

      ecritureNum++;
    }

    const csvContent = lines.join('\r\n');
    const filename = `FEC-${y}${sci_id ? `-sci${sci_id}` : ''}.txt`;

    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send('\uFEFF' + csvContent); // BOM UTF-8

  } catch (error) {
    console.error('exportFEC error:', error);
    res.status(500).json({ error: 'Erreur génération FEC' });
  }
};
