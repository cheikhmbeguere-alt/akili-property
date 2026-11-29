-- ─────────────────────────────────────────────────────────────────────────────
-- Migration 015 — Lien SCI ↔ société du portefeuille Pennylane du cabinet
-- ─────────────────────────────────────────────────────────────────────────────
-- Le superadmin AKILI rattache les sociétés du cabinet (API Firm Pennylane) à
-- un client (tenant) : chaque société devient une SCI du tenant. On garde
-- l'identifiant Pennylane de la société pour que le rattachement soit
-- idempotent (re-rattacher ne duplique pas) et pour les synchronisations à
-- venir (API v2 avec X-Company-Id). Une société Pennylane = une SCI au plus.
--
-- RLS : rien à changer. La colonne vit sur `sci`, déjà couverte par
-- rls_sci_select / insert / update / delete (migration 014) ; seul le
-- superadmin écrit cette colonne via /api/pennylane-cabinet.
-- Ne touche pas à pennylane_api_token (jeton Company par SCI, intégration
-- existante).

ALTER TABLE sci ADD COLUMN IF NOT EXISTS pennylane_company_id VARCHAR(32);

CREATE UNIQUE INDEX IF NOT EXISTS uq_sci_pennylane_company_id
  ON sci (pennylane_company_id)
  WHERE pennylane_company_id IS NOT NULL;
