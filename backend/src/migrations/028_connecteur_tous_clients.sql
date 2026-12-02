-- Migration 028 : option « Tous les clients » du connecteur Claude (spec § 14).
-- Un superadmin peut autoriser Claude sur tous les clients d'un coup : le code
-- et les jetons portent alors tenant_id = NULL. Le contexte MCP exige, a chaque
-- appel, que la personne soit toujours superadmin et active.
-- Les coupures par client (revoquerTenant : WHERE tenant_id = $1) ne touchent
-- pas ces lignes : elles se coupent dans « Applications connectees ».
-- Idempotente : DROP NOT NULL sur une colonne deja nullable ne fait rien.

ALTER TABLE oauth_codes  ALTER COLUMN tenant_id DROP NOT NULL;
ALTER TABLE oauth_jetons ALTER COLUMN tenant_id DROP NOT NULL;
