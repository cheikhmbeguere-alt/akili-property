-- Migration 025 — Rapprochement automatique des encaissements Pennylane
-- 1. Chaque bail peut être relié au client Pennylane du locataire (dans le
--    dossier Pennylane de la SCI). Une transaction affectée à ce client, ou dont
--    le libellé nomme ce client, est rattachée au bail sans saisie.
-- 2. Règles apprises : quand un encaissement est rattaché à la main, le payeur
--    lu dans le libellé (« /FRM GEODIS D E OISE ») est retenu pour la suite.
ALTER TABLE baux ADD COLUMN IF NOT EXISTS pennylane_customer_id  VARCHAR(32);
ALTER TABLE baux ADD COLUMN IF NOT EXISTS pennylane_customer_nom TEXT;

CREATE TABLE IF NOT EXISTS pennylane_regles (
  id         SERIAL PRIMARY KEY,
  sci_id     INTEGER NOT NULL REFERENCES sci(id) ON DELETE CASCADE,
  cle        VARCHAR(120) NOT NULL,
  bail_id    INTEGER NOT NULL REFERENCES baux(id) ON DELETE CASCADE,
  created_by INTEGER,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  UNIQUE (sci_id, cle)
);

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'prop_admin') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON pennylane_regles TO prop_admin;
    GRANT USAGE, SELECT ON SEQUENCE pennylane_regles_id_seq TO prop_admin;
  END IF;
END $$;
