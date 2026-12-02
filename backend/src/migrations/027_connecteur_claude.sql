-- Migration 027 — Connecteur Claude (serveur MCP + OAuth 2.1)
-- Interrupteur par client (tenants.connecteur_claude) et tables du protocole :
-- clients enregistres, codes d'autorisation, jetons, confirmations d'ecriture.
-- Seules les empreintes SHA-256 des secrets sont stockees, jamais les secrets.
--
-- RLS : aucune sur les 4 tables, comme journal_connexion (le tenant_id est porte
-- par chaque ligne et verifie par le service). Idempotente : rejouable sans effet.

ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS connecteur_claude TEXT NOT NULL DEFAULT 'eteint';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tenants_connecteur_claude_check') THEN
    ALTER TABLE tenants ADD CONSTRAINT tenants_connecteur_claude_check
      CHECK (connecteur_claude IN ('eteint', 'cabinet', 'client'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS oauth_clients (
  client_id     TEXT PRIMARY KEY,
  nom           TEXT,
  redirect_uris TEXT[] NOT NULL,
  cree_le       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS oauth_codes (
  empreinte      TEXT PRIMARY KEY,
  client_id      TEXT NOT NULL,
  user_id        INTEGER NOT NULL,
  tenant_id      INTEGER NOT NULL,
  redirect_uri   TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  resource       TEXT NOT NULL,
  expire_le      TIMESTAMPTZ NOT NULL,
  utilise_le     TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS oauth_jetons (
  empreinte     TEXT PRIMARY KEY,
  type          TEXT NOT NULL CHECK (type IN ('acces', 'renouvellement')),
  famille       UUID NOT NULL,
  client_id     TEXT NOT NULL,
  user_id       INTEGER NOT NULL,
  tenant_id     INTEGER NOT NULL,
  expire_le     TIMESTAMPTZ NOT NULL,
  dernier_usage TIMESTAMPTZ,
  revoque_le    TIMESTAMPTZ,
  cree_le       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_oauth_jetons_famille ON oauth_jetons(famille);
CREATE INDEX IF NOT EXISTS idx_oauth_jetons_user ON oauth_jetons(user_id);
CREATE INDEX IF NOT EXISTS idx_oauth_jetons_tenant ON oauth_jetons(tenant_id);

CREATE TABLE IF NOT EXISTS mcp_confirmations (
  empreinte      TEXT PRIMARY KEY,
  user_id        INTEGER NOT NULL,
  outil          TEXT NOT NULL,
  empreinte_args TEXT NOT NULL,
  expire_le      TIMESTAMPTZ NOT NULL,
  utilisee_le    TIMESTAMPTZ
);

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'prop_admin') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON oauth_clients, oauth_codes, oauth_jetons, mcp_confirmations TO prop_admin;
  END IF;
END $$;
