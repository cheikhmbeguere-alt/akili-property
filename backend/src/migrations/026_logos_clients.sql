-- Migration 026 — Logo par client (tenant)
-- Octets en base, comme InAccountant (Client.photo) : pas de stockage de
-- fichiers à part, sauvegardé avec la base. PNG, JPEG ou WebP uniquement.
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS logo      BYTEA;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS logo_mime VARCHAR(30);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS logo_maj  TIMESTAMP;
