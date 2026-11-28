#!/usr/bin/env python3
"""Arma la prueba de restaurar_dia_borrado (SOLO STAGING, termina en ROLLBACK).

  python3 -I scripts/sql/datos/restaurar_dia_borrado_prueba.py --armar            > /tmp/rd.sql
  python3 -I scripts/sql/datos/restaurar_dia_borrado_prueba.py --armar --mutar sin_reenlace > /tmp/rd_mut.sql
  python3 -I scripts/sql/datos/restaurar_dia_borrado_prueba.py --listar

El SQL armado se corre en staging (conector o Management API con el ref de staging). Sin mutación: «RD-OK: N casos».
Con mutación: tiene que terminar en «RD-FALLAN: …» con los casos que dice MUTACIONES.
"""
import pathlib
import sys

AQUI = pathlib.Path(__file__).resolve().parent
CUERPO = AQUI / 'restaurar_dia_borrado.sql'
PRUEBA = AQUI / 'restaurar_dia_borrado_prueba.sql'
MARCADOR = '-- @@RD@@'

# nombre: (texto original, texto roto, casos que tienen que caer)
MUTACIONES = {
    'sin_reenlace': (
        '       where t.id = v_irt\n      returning t.id)',
        '       where false\n      returning t.id)',
        ['10', '13', '31'],
    ),
    'sin_guarda_mov': (
        "      if v_actual <> v_esperado then\n        raise exception 'RD-MOV-DISTINTO",
        "      if false then\n        raise exception 'RD-MOV-DISTINTO",
        ['21'],
    ),
    'sin_guarda_otro_turno': (
        '        if exists (select 1 from public.cash_sessions s\n                    where s.session_date = p_fecha',
        '        if false and exists (select 1 from public.cash_sessions s\n                    where s.session_date = p_fecha',
        ['04'],
    ),
    'deshacer_sin_guarda_turno': (
        "  if p_turno_id is not null and exists (\n       select 1 from public.cash_movements m\n        where m.session_id = p_turno_id",
        "  if false and exists (\n       select 1 from public.cash_movements m\n        where m.session_id = p_turno_id",
        ['23'],
    ),
}


def armar(mutar: str | None) -> str:
    cuerpo = CUERPO.read_text(encoding='utf-8')
    if mutar:
        viejo, nuevo, _ = MUTACIONES[mutar]
        if cuerpo.count(viejo) != 1:
            sys.exit(f'mutación {mutar}: el texto original no aparece exactamente una vez')
        cuerpo = cuerpo.replace(viejo, nuevo)
    prueba = PRUEBA.read_text(encoding='utf-8')
    if prueba.count(MARCADOR) != 1:
        sys.exit('la prueba tiene que tener el marcador exactamente una vez')
    return prueba.replace(MARCADOR, cuerpo)


def main(argv: list[str]) -> None:
    if '--listar' in argv:
        for k, (_, _, casos) in MUTACIONES.items():
            print(f'{k}: caen {", ".join(casos)}')
        return
    if '--armar' not in argv:
        sys.exit(__doc__)
    mutar = argv[argv.index('--mutar') + 1] if '--mutar' in argv else None
    if mutar and mutar not in MUTACIONES:
        sys.exit(f'mutación desconocida: {mutar}')
    sys.stdout.write(armar(mutar))


if __name__ == '__main__':
    main(sys.argv[1:])
