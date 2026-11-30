#!/usr/bin/env bash
# Actualise le référentiel cadastre d'akiliproperty (table cadastre_locaux) :
#  1. télécharge la dernière version du fichier DGFiP des locaux des personnes
#     morales (data.gouv.fr, ~200 Mo, une fois par millésime) ;
#  2. lit les SIREN de toutes les sociétés d'akili-pilot et des SCI d'akiliproperty ;
#  3. extrait leurs locaux en local (duckdb) : aucun SIREN n'est envoyé dehors ;
#  4. remplace le contenu de cadastre_locaux en production, en une transaction.
# À relancer à chaque nouveau client ou nouveau millésime.
set -euo pipefail
HOTE=root@46.62.160.11
CLE=~/.ssh/akili_hetzner
DOSSIER=${CADASTRE_DIR:-$HOME/Documents/Projets_Dev/akili-property-data/cadastre}
ICI=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$DOSSIER"
VENV="$DOSSIER/.venv"
[ -x "$VENV/bin/python" ] || { python3 -m venv "$VENV" && "$VENV/bin/pip" -q install duckdb; }

URL=$(curl -sf "https://www.data.gouv.fr/api/1/datasets/fichiers-des-locaux-et-des-parcelles-des-personnes-morales-version-unifiee/" \
  | "$VENV/bin/python" -I -c "import json,sys; d=json.load(sys.stdin); print(next(r['url'] for r in d['resources'] if r['title']=='locaux_personnes_morales_latest.parquet'))")
FICHIER="$DOSSIER/$(basename "$URL")"
if [ ! -s "$FICHIER" ]; then
  echo "Téléchargement $URL"
  curl -sfL -o "$FICHIER.part" "$URL" && mv "$FICHIER.part" "$FICHIER"
fi

ssh -i $CLE $HOTE bash -s > "$DOSSIER/sirens.txt" <<'SQL'
set -euo pipefail
docker exec akili-db psql -U akili -d akili_pilot -Atc "select left(regexp_replace(siret,'\D','','g'),9) from societes where siret is not null" < /dev/null
docker exec akili-db psql -U akili -d property_management -Atc "select left(regexp_replace(siret,'\D','','g'),9) from sci where siret is not null" < /dev/null
SQL
"$VENV/bin/python" -I "$ICI/extraire.py" "$FICHIER" "$DOSSIER/sirens.txt" "$DOSSIER/cadastre_locaux.csv"

scp -q -i $CLE "$DOSSIER/cadastre_locaux.csv" $HOTE:/tmp/cadastre_locaux.csv
ssh -i $CLE $HOTE bash -s <<'SQL'
set -euo pipefail
docker cp /tmp/cadastre_locaux.csv akili-db:/tmp/cadastre_locaux.csv
docker exec akili-db psql -U akili -d property_management -v ON_ERROR_STOP=1 -c "
BEGIN;
TRUNCATE cadastre_locaux;
COPY cadastre_locaux (millesime, siren, denomination, code_droit, departement, code_commune, nom_commune, code_insee, prefixe,
  section, numero_parcelle, batiment, entree, niveau, porte, numero_voirie, indice_de_repetition, code_voie_majic, nature_voie, nom_voie)
  FROM '/tmp/cadastre_locaux.csv' WITH (FORMAT csv, HEADER true);
COMMIT;" -c "select millesime, count(*) locaux, count(distinct siren) sirens from cadastre_locaux group by 1" < /dev/null
docker exec akili-db rm -f /tmp/cadastre_locaux.csv
rm -f /tmp/cadastre_locaux.csv
SQL
