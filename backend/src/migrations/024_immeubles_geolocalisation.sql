-- Migration 023 — Position des immeubles (carte 3D de l'accueil)
-- Coordonnées obtenues une fois par géocodage de l'adresse (Base Adresse
-- Nationale, service public de l'IGN) ; geocode_at évite de redemander une
-- adresse introuvable à chaque affichage. Remis à NULL si l'adresse change.
ALTER TABLE immeubles ADD COLUMN IF NOT EXISTS latitude   NUMERIC(9,6);
ALTER TABLE immeubles ADD COLUMN IF NOT EXISTS longitude  NUMERIC(9,6);
ALTER TABLE immeubles ADD COLUMN IF NOT EXISTS geocode_at TIMESTAMP;
