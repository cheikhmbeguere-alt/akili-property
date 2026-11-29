-- Migration 020 — Comptes clients gérés depuis akili-pilot
-- Les accès des clients viennent des contacts d'akili-pilot : contact du client
-- = toutes ses SCI, contact d'une société = cette SCI seulement. La
-- synchronisation ne touche QUE les comptes marqués pilot_gere (créés ou adoptés
-- par elle) : un compte créé à la main n'est jamais désactivé par elle.
ALTER TABLE users ADD COLUMN IF NOT EXISTS pilot_gere BOOLEAN NOT NULL DEFAULT false;
