"""Extrait du fichier DGFiP des locaux des personnes morales les locaux des SIREN donnés.

Usage : python3 extraire.py <locaux.parquet> <sirens.txt> <sortie.csv>
Les colonnes de sortie suivent la table cadastre_locaux (migration 021).
"""
import sys
import duckdb

parquet, sirens, sortie = sys.argv[1:4]
c = duckdb.connect()
c.execute("create table s as select distinct trim(column0) siren from read_csv(?, header=false, columns={'column0':'VARCHAR'}) where length(trim(column0)) = 9", [sirens])
c.execute(f"""
copy (
  select millesime, numero_siren siren, denomination, code_droit_libelle code_droit, departement, code_commune,
         nom_commune, code_insee, prefixe, section, numero_parcelle, batiment, entree, niveau, porte,
         numero_voirie, indice_de_repetition, code_voie_majic, nature_voie, nom_voie
    from read_parquet('{parquet.replace("'", "''")}') l
   where l.numero_siren in (select siren from s)
) to '{sortie.replace("'", "''")}' (header, delimiter ',')
""")
n = c.execute(f"select count(*), count(distinct siren) from read_csv('{sortie}', header=true)").fetchone()
print(f"{n[0]} locaux pour {n[1]} SIREN")
