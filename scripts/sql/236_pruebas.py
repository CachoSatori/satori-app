#!/usr/bin/env python3
"""
Arma y corre scripts/sql/236_pruebas.sql («Sumar como socio» a un miembro del Club con otro rol). Todo termina en ROLLBACK.

  python3 scripts/sql/236_pruebas.py --armar [--local] [--mutar X]          # imprime la batería armada
  python3 scripts/sql/236_pruebas.py --psql "<conexión>" [--mutar todas | X]  # corre y dice si pasa / si muerde
  python3 scripts/sql/236_pruebas.py --lista                                 # mutaciones y casos que tienen que caer

Base: SIN la 236. Postgres 16 local armado con `PGHOST=… PGPORT=… PGUSER=… bash scripts/sql/local_armar_base.sh <base>`
(o staging por la sesión de CC del dueño). Nunca contra PROD (ref yiczgdti…). La batería crea sus propios usuarios y
locales ficticios: --local no agrega nada (se acepta por la convención del runner).
"""
from __future__ import annotations
import subprocess, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/236_club_socio_sumar_rol.sql'
ROLLBACK = RAIZ / 'scripts/sql/236_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/236_pruebas.sql'

PROVISIONAL = "  perform public.club_socio_provisional(p_miembro, v_cfg.socio_provisional_dias);\n"
COMPROBACION = "    raise exception '236: sumar como socio cambió otro rol o sus créditos: no se guardó nada' using errcode = 'P0001';\n"
SIN_COMPROBACION = (COMPROBACION, "    null;\n")

# nombre → ([(texto, reemplazo)] sobre la migración, casos que tienen que caer)
MUTACIONES: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    # quien la cargó queda sin registrar: la misma persona la puede confirmar
    'confirma_misma_persona': ([(PROVISIONAL, PROVISIONAL + "  update public.club_miembro_roles set registrado_por = null"
                                 " where miembro_id = p_miembro and rol = 'socio';\n")], {'03a', '04c'}),
    # sin el chequeo de la ficha: el manager de A suma a un anfitrión de B
    'manager_otro_local': ([("  perform public.club_exigir_local_de((select m.location_id from public.club_miembros m where m.id = p_miembro));\n", "")],
                           {'04a'}),
    # sin el chequeo del local de la caja
    'manager_otra_caja': ([("  perform public.club_exigir_local(p_location);\n", "")], {'05'}),
    # toca los créditos del otro rol (un movimiento de más) y la comprobación apagada: lo ve la prueba, no solo la guarda
    'toca_creditos_otro_rol': ([(PROVISIONAL, PROVISIONAL + "  insert into public.club_movimientos (location_id, miembro_id, tipo, personas,"
                                 " personas_por_credito, valor_credito_crc, nota) values (v_m.location_id, p_miembro, 'ajuste', 4, 4, 1000, 'mutación');\n"),
                                SIN_COMPROBACION], {'02', '09', '11', '12'}),
    # misma mutación con la comprobación puesta: la función se frena sola (no se guarda nada)
    'toca_creditos_con_guarda': ([(PROVISIONAL, PROVISIONAL + "  insert into public.club_movimientos (location_id, miembro_id, tipo, personas,"
                                   " personas_por_credito, valor_credito_crc, nota) values (v_m.location_id, p_miembro, 'ajuste', 4, 4, 1000, 'mutación');\n")],
                                 {'01', '04b', '09', '11', '12'}),
    # da de baja el rol de anfitrión al sumar el de socio (comprobación apagada)
    'toca_rol_anfitrion': ([(PROVISIONAL, PROVISIONAL + "  update public.club_miembro_roles set desde = now() - interval '1 day'"
                             " where miembro_id = p_miembro and rol <> 'socio';\n"), SIN_COMPROBACION], {'02', '09', '11', '12'}),
    # cambia el link del portal
    'regenera_portal': ([(PROVISIONAL, PROVISIONAL + "  update public.club_miembros set token_portal = encode(extensions.gen_random_bytes(32), 'hex')"
                          " where id = p_miembro;\n")], {'02', '09', '11', '12'}),
    # el cajero también puede
    'cajero_puede': ([("  if v_rol is null or v_rol not in ('owner','manager') then\n    raise exception 'Sin permiso: lo hace",
                       "  if v_rol is null or v_rol not in ('owner','manager','cajero') then\n    raise exception 'Sin permiso: lo hace")], {'06'}),
    # sin la casilla de residencia
    'sin_casilla_local': ([("  if coalesce(p_verifico_residencia, false) is not true then\n", "  if false then\n")], {'07'}),
    # sin exigir un rol de anfitrión activo
    'sin_exigir_anfitrion': ([("                  where miembro_id = p_miembro and rol in ('referente','concierge_pm','equipo') and estado = 'activo') then\n",
                               "                  where miembro_id = p_miembro) then\n")], {'08'}),
    # queda activo sin provisional (nadie tiene que confirmarla)
    'sin_provisional': ([(PROVISIONAL, PROVISIONAL + "  update public.club_miembro_roles set provisional_hasta = null"
                          " where miembro_id = p_miembro and rol = 'socio';\n")], {'01', '03a', '04c', '11', '12'}),
    # sin auditoría
    'sin_auditoria': ([("  perform public.club_auditar('socio_sumar_rol', ", "  perform jsonb_build_array('socio_sumar_rol', ")],
                      {'02', '10'}),
}


def _sin_beg_com(t: str) -> str:
    return '\n'.join(l for l in t.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def migracion(mutar: str | None) -> str:
    t = MIG.read_text(encoding='utf-8')
    if mutar:
        for a, b in MUTACIONES[mutar][0]:
            if t.count(a) != 1:
                sys.exit(f'mutación {mutar}: el texto no aparece una sola vez en la 236')
            t = t.replace(a, b)
    return _sin_beg_com(t)


def rollback() -> str:
    return _sin_beg_com(ROLLBACK.read_text(encoding='utf-8')).replace(
        "delete from supabase_migrations.schema_migrations where version = '236';", '-- (batería: sin fila 236 que borrar)')


def armar(mutar: str | None = None) -> str:
    b = BATERIA.read_text(encoding='utf-8')
    for marca, txt in (('-- @@236@@', migracion(mutar)), ('-- @@236R@@', rollback())):
        lineas = [l for l in b.splitlines() if l.startswith(marca + ' ') or l == marca]
        if len(lineas) != 1:
            sys.exit(f'236_pruebas.sql: falta el marcador «{marca}» (o está repetido)')
        b = b.replace(lineas[0], txt)
    return b


def correr(conn: str, mutar: str | None) -> tuple[bool, set[str], str]:
    p = subprocess.run(['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', conn], input=armar(mutar), capture_output=True, text=True)
    fallan = set()
    for linea in p.stdout.splitlines():
        partes = linea.split('|')
        if len(partes) >= 3 and partes[1] == 'FALLA':
            fallan.add(partes[2].split(' ')[0])
    pasa = p.returncode == 0 and 'TODO OK' in p.stdout
    return pasa, fallan, p.stdout + p.stderr


def main(a: list[str]) -> int:
    mutar = a[a.index('--mutar') + 1] if '--mutar' in a else None
    if mutar and mutar not in ('todas', 'ninguna') and mutar not in MUTACIONES:
        sys.exit(f'mutación desconocida: {mutar} (hay: {", ".join(MUTACIONES)})')
    if '--lista' in a:
        for k, (_, casos) in MUTACIONES.items():
            print(f'{k}: caen {", ".join(sorted(casos))}')
        return 0
    if '--armar' in a:
        print(armar(None if mutar in (None, 'todas', 'ninguna') else mutar))
        return 0
    if '--psql' in a:
        conn = a[a.index('--psql') + 1]
        if 'yiczgdti' in conn:
            print('NUNCA contra PROD')
            return 2
        if mutar in (None, 'ninguna'):
            pasa, _, salida = correr(conn, None)
            print(salida)
            return 0 if pasa else 1
        malas = 0
        for k in (MUTACIONES if mutar == 'todas' else [mutar]):
            pasa, fallan, salida = correr(conn, k)
            esperadas = MUTACIONES[k][1]
            muerde = not pasa and esperadas <= fallan
            print(f'mutación {k}: caen {sorted(fallan)} (se esperaban {sorted(esperadas)}) → {"MUERDE" if muerde else "NO MUERDE"}')
            if not muerde:
                malas += 1
                print(salida[-1500:])
        return 1 if malas else 0
    print(__doc__)
    return 2


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
