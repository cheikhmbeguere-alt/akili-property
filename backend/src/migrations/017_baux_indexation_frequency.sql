-- Migration 017 — Colonne baux.indexation_frequency, utilisée par le code
-- (création/modification de bail, écran Indexation) mais jamais créée par une
-- migration : sans elle, créer un bail échoue (erreur 42703).
ALTER TABLE baux ADD COLUMN IF NOT EXISTS indexation_frequency VARCHAR(20) DEFAULT 'annuelle';
UPDATE baux SET indexation_frequency = 'annuelle' WHERE indexation_frequency IS NULL;
