-- Migration 022 — État locatif complet : budget de charges et taxe foncière refacturables
-- Montants ANNUELS HT refacturés au locataire, portés par le bail. NULL = non
-- renseigné (et non pas zéro) : l'état locatif distingue « rien » de « inconnu ».
-- La date de dernière indexation existe déjà (baux.last_indexation_date) ; elle
-- devient saisissable dans la fiche du bail (reprise d'un bail déjà indexé).
ALTER TABLE baux ADD COLUMN IF NOT EXISTS budget_charges_annuel  NUMERIC(12,2);
ALTER TABLE baux ADD COLUMN IF NOT EXISTS taxe_fonciere_annuelle NUMERIC(12,2);
