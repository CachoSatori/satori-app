#!/usr/bin/env python3
"""Arma scripts/sql/299_pruebas.sql: la siembra ficticia de 292_pruebas.sql + el cuerpo de la 299 y el de su rollback.
No conecta a nada: imprime el SQL."""
from pathlib import Path

R = Path(__file__).resolve().parents[2]


def cuerpo(ruta: str) -> str:
    return '\n'.join(l for l in (R / ruta).read_text().splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


siembra = (R / 'scripts/sql/292_pruebas.sql').read_text()
fin = "\n-- ── el aparato: lista blanca"
if siembra.count(fin) != 1:
    raise SystemExit('292_pruebas.sql: cambió el final de la siembra')
sql = (R / 'scripts/sql/299_pruebas.sql').read_text()
for marca, texto in (('\n-- @@SIEMBRA@@\n', siembra[:siembra.index(fin)]),
                     ('\n-- @@299@@\n', cuerpo('supabase/migrations/299_recetario_owner_publica.sql')),
                     ('\n-- @@299R@@\n', cuerpo('scripts/sql/299_rollback.sql'))):
    if sql.count(marca) != 1:
        raise SystemExit(f'falta el marcador {marca.strip()}')
    sql = sql.replace(marca, '\n' + texto + '\n')
print(sql)
