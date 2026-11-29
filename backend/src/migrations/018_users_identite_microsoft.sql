-- Migration 018 — Lier un compte à son identité Microsoft immuable (tid + oid)
-- Au premier passage SSO, on mémorise l'annuaire (tid) et l'objet (oid) ; ensuite
-- une autre identité Microsoft portant le même e-mail est refusée.
ALTER TABLE users ADD COLUMN IF NOT EXISTS ms_tid VARCHAR(64);
ALTER TABLE users ADD COLUMN IF NOT EXISTS ms_oid VARCHAR(64);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_ms_identite ON users(ms_tid, ms_oid) WHERE ms_oid IS NOT NULL;
