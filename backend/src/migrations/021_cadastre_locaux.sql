-- Migration 021 — Biens proposés depuis le cadastre
-- Référentiel : fichier DGFiP « locaux des personnes morales » (open data,
-- data.gouv.fr), réduit aux SIREN des sociétés du cabinet par
-- scripts/cadastre/actualiser.sh. Donnée publique : pas de RLS sur la table,
-- l'API ne la lit que pour une SCI visible de l'utilisateur.
-- Immeubles et lots créés depuis le cadastre gardent leur référence cadastrale,
-- pour ne jamais les créer deux fois.

CREATE TABLE IF NOT EXISTS cadastre_locaux (
  id                   BIGSERIAL PRIMARY KEY,
  millesime            INTEGER,
  siren                VARCHAR(9)  NOT NULL,
  denomination         TEXT,
  code_droit           TEXT,
  departement          VARCHAR(3),
  code_commune         VARCHAR(3),
  nom_commune          TEXT,
  code_insee           VARCHAR(6),
  prefixe              VARCHAR(3),
  section              VARCHAR(2),
  numero_parcelle      INTEGER,
  batiment             VARCHAR(2),
  entree               VARCHAR(2),
  niveau               INTEGER,
  porte                INTEGER,
  numero_voirie        VARCHAR(4),
  indice_de_repetition VARCHAR(1),
  code_voie_majic      INTEGER,
  nature_voie          TEXT,
  nom_voie             TEXT
);
CREATE INDEX IF NOT EXISTS idx_cadastre_locaux_siren ON cadastre_locaux(siren);

ALTER TABLE immeubles ADD COLUMN IF NOT EXISTS cadastre_ref VARCHAR(64);
ALTER TABLE lots      ADD COLUMN IF NOT EXISTS cadastre_ref VARCHAR(96);
CREATE UNIQUE INDEX IF NOT EXISTS uq_immeubles_tenant_cadastre
  ON immeubles(tenant_id, cadastre_ref) WHERE cadastre_ref IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_lots_cadastre
  ON lots(immeuble_id, cadastre_ref) WHERE cadastre_ref IS NOT NULL;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'prop_admin') THEN
    GRANT SELECT ON cadastre_locaux TO prop_admin;
  END IF;
END $$;
