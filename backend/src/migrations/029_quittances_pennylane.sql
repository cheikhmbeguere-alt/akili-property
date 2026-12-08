-- Migration 029 — Factures de loyer en brouillon dans Pennylane
-- AkiliProperty prépare la facture en brouillon dans le dossier Pennylane de la
-- SCI ; elle est corrigée puis validée dans Pennylane, qui la numérote société
-- par société. AkiliProperty garde le lien, le numéro définitif et les montants.
-- Statut 'brouillon' : ne compte ni dans les impayés ni dans les encaissements.

ALTER TABLE quittances ADD COLUMN IF NOT EXISTS pennylane_invoice_id     BIGINT;
ALTER TABLE quittances ADD COLUMN IF NOT EXISTS pennylane_invoice_number VARCHAR(50);
ALTER TABLE quittances ADD COLUMN IF NOT EXISTS pennylane_synced_at      TIMESTAMP;
-- Société émettrice : un immeuble peut appartenir à plusieurs SCI
ALTER TABLE quittances ADD COLUMN IF NOT EXISTS sci_id INTEGER REFERENCES sci(id);

CREATE UNIQUE INDEX IF NOT EXISTS quittances_pennylane_invoice_uk
  ON quittances (pennylane_invoice_id) WHERE pennylane_invoice_id IS NOT NULL;

-- Les numéros Pennylane se suivent par société : deux SCI peuvent avoir le même
-- numéro. L'unicité globale du code n'a plus de sens.
ALTER TABLE quittances DROP CONSTRAINT IF EXISTS quittances_code_key;
