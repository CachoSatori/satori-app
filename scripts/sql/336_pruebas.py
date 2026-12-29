#!/usr/bin/env python3
"""Arma scripts/sql/336_pruebas.sql con el cuerpo de la 336 y de su rollback. No conecta a nada: imprime el SQL.
Uso: python3 scripts/sql/336_pruebas.py | psql -X -q -d <base local con los cuerpos de prod, ledger 307>
     --siembra: solo los datos, para dejarlos puestos en una base local (336_medir.sh).
     --sin-volumen: sin el local de volumen ni los tiempos (staging, transacción descartada)."""
import re
import sys
from pathlib import Path

R = Path(__file__).resolve().parents[2]


def cuerpo(ruta: str) -> str:
    return '\n'.join(l for l in (R / ruta).read_text().splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


sql = (R / 'scripts/sql/336_pruebas.sql').read_text()
if '--sin-volumen' in sys.argv:
    sql = re.sub(r'-- @@VOL@@.*?-- @@/VOL@@\n', '', sql, flags=re.S)
if '--siembra' in sys.argv:
    print(sql.split('-- @@FIN SIEMBRA@@')[0].replace('begin;\n', '', 1).replace(' on commit drop', '') + "create table public._ow336 as select pg_temp.k('OW') as id;")
    raise SystemExit
for marca, ruta in (('\n-- @@336@@\n', 'supabase/migrations/336_compras_hora_llegada.sql'), ('\n-- @@336R@@\n', 'scripts/sql/336_rollback.sql')):
    if sql.count(marca) != 1:
        raise SystemExit(f'falta el marcador {marca.strip()}')
    sql = sql.replace(marca, '\n' + cuerpo(ruta) + '\n')
print(sql)
