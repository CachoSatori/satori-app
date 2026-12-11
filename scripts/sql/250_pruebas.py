#!/usr/bin/env python3
"""
Corre scripts/sql/250_pruebas.sql (hora por plato): llena los marcadores con el cuerpo de la 250 y el de su rollback, todo
dentro de una transacción que termina en ROLLBACK (con todo verde aborta con «250-OK: …»; con algo mal, «250-FALLAN: …»).
Corre ANTES de aplicar (R15): staging con --armar (el conector de staging corre el SQL armado). Nunca prod.

  python3 scripts/sql/250_pruebas.py --armar [--mutar X] [--compacto]   # imprime el SQL armado (no conecta a nada)
      --compacto: sin líneas de comentario y sin el bloque 09 (rollback): 8 casos. Para las mutaciones de la migración
      (el conector tiene tope de tamaño); la corrida verde y la mutación del rollback van completas.
  python3 scripts/sql/250_pruebas.py --listar              # mutaciones y los casos que tienen que caer

Con --mutar, el SQL armado tiene que abortar con «250-FALLAN: …» y traer al menos los casos esperados (R41).
"""
from __future__ import annotations
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/250_pos_lineas_hora_por_plato.sql'
ROLLBACK = RAIZ / 'scripts/sql/250_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/250_pruebas.sql'

# nombre → (archivo 'mig' | 'rb', [(texto, reemplazo, veces)], casos que tienen que caer)
MUTACIONES: dict[str, tuple] = {
    # la ingesta no guarda una de las horas
    'no_guarda_envia': ('mig', [("public._pos_ndf_instante(x ->> 'pedido_envia_en')", 'null::timestamptz', 1)], {'03'}),
    # el ayudante castea sin red: un 31 de febrero tira error (y tumbaría el lote)
    # (también cae 09a: sin ninguna hora guardada el rollback no tiene nada que frenar)
    'cast_sin_red': ('mig', [("\n               and pg_catalog.pg_input_is_valid(p, 'timestamptz')", '', 1)], {'02', '05'}),
    # el ayudante acepta una hora sin zona (la leería en la zona de la sesión: el desfase de BioTime)
    'acepta_naive': ('mig', [(r"p ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$'", 'true', 1)], {'02', '05'}),
    # una columna con default: inventa una hora en toda línea que no la nombre (el 04 no cae: la ingesta nueva siempre la nombra)
    'default_now': ('mig', [('  add column pedido_envia_en      timestamptz,', '  add column pedido_envia_en      timestamptz default now(),', 1)], {'01'}),
    # el ayudante queda ejecutable por la API
    'abre_ayudante': ('mig', [('revoke all on function public._pos_ndf_instante(text) from public, anon, authenticated;',
                               'grant execute on function public._pos_ndf_instante(text) to anon, authenticated;', 1)], {'07'}),
    # el rollback borra las horas sin frenar
    'rollback_sin_freno': ('rb', [("     and coalesce(current_setting('satori.rollback_250', true), '') <> 'forzar' then",
                                   "     and false then", 1)], {'09a'}),
}


def cuerpo(texto: str) -> str:
    lineas = texto.splitlines()
    i = next(k for k, l in enumerate(lineas) if l.strip() == 'begin;')
    j = max(k for k, l in enumerate(lineas) if l.strip() == 'commit;')
    return '\n'.join(lineas[i + 1:j])


def sin_comentarios(sql: str) -> str:
    return '\n'.join(l for l in sql.splitlines() if not l.lstrip().startswith('--') and l.strip())


def armar(mutar: str | None, compacto: bool = False) -> str:
    mig, rb = MIG.read_text(), ROLLBACK.read_text()
    if mutar:
        destino, cambios, _ = MUTACIONES[mutar]
        for viejo, nuevo, veces in cambios:
            fuente = mig if destino == 'mig' else rb
            n = fuente.count(viejo)
            if n != veces:
                raise SystemExit(f'mutación {mutar}: el ancla aparece {n} veces (se esperaban {veces}): {viejo[:60]!r}')
            if destino == 'mig':
                mig = mig.replace(viejo, nuevo)
            else:
                rb = rb.replace(viejo, nuevo)
    sql = BATERIA.read_text()
    assert sql.count('-- @@250@@') == 1 and sql.count('-- @@250R@@') == 2
    if compacto:
        if mutar and MUTACIONES[mutar][0] == 'rb':
            raise SystemExit('la mutación del rollback va sin --compacto')
        i, j = sql.index('-- 09 rollback'), sql.index('-- casos esperados')
        sql = sql[:i] + sql[j:]
        sql = sql.replace('v_esp constant int := 10;', 'v_esp constant int := 8;')
        return sin_comentarios(sql.replace('-- @@250@@   (aquí va el cuerpo de la 250 sin begin/commit)',
                                           sin_comentarios(cuerpo(mig))))
    sql = sql.replace('-- @@250@@   (aquí va el cuerpo de la 250 sin begin/commit)', cuerpo(mig))
    return sql.replace('-- @@250R@@', cuerpo(rb))


def main(argv: list[str]) -> int:
    if '--listar' in argv:
        for k, (_, _, casos) in MUTACIONES.items():
            print(f'{k}: caen {",".join(sorted(casos))}')
        return 0
    mutar = argv[argv.index('--mutar') + 1] if '--mutar' in argv else None
    if '--armar' in argv:
        print(armar(mutar, '--compacto' in argv))
        return 0
    print(__doc__)
    return 2


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
