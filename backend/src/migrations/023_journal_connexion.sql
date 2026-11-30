-- Migration 023 — Journal des connexions (console Increase, contrat v1.2)
-- Une ligne par connexion RÉUSSIE à l'application (mot de passe ou Microsoft) :
-- le moyen et la famille d'appareil déduite du navigateur, jamais le navigateur
-- lui-même ni l'adresse IP. Détail gardé 30 jours, purgé au fil de l'eau par
-- l'application. Lu par la route signée /api/console/v1/activite.
--
-- RLS : aucune, comme users et audit_logs (pas de donnée métier, pas de tenant ;
-- la console lit tous les comptes). Idempotente : rejouable sans effet.

CREATE TABLE IF NOT EXISTS journal_connexion (
  id       BIGSERIAL PRIMARY KEY,
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  moyen    VARCHAR(20) NOT NULL CHECK (moyen IN ('mot_de_passe', 'microsoft', 'lien', 'autre')),
  appareil VARCHAR(20) CHECK (appareil IN ('ordinateur', 'telephone', 'tablette')),
  le       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_journal_connexion_user_le ON journal_connexion(user_id, le DESC);
CREATE INDEX IF NOT EXISTS idx_journal_connexion_le ON journal_connexion(le);

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'prop_admin') THEN
    GRANT SELECT, INSERT, DELETE ON journal_connexion TO prop_admin;
    GRANT USAGE, SELECT ON SEQUENCE journal_connexion_id_seq TO prop_admin;
  END IF;
END $$;
