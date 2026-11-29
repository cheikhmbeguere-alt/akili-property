-- Migration 019 — Lien client akiliproperty (tenant) ↔ client akili-pilot
-- La base clients du cabinet vit dans akili-pilot (clients → sociétés, avec leur
-- identifiant Pennylane). Le superadmin importe un client d'akili-pilot : le
-- tenant garde l'identifiant du client d'origine pour ne jamais le dupliquer.
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS pilot_client_id VARCHAR(64);
CREATE UNIQUE INDEX IF NOT EXISTS uq_tenants_pilot_client_id
  ON tenants (pilot_client_id) WHERE pilot_client_id IS NOT NULL;
