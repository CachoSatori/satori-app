#!/usr/bin/env python3
"""
Arma scripts/sql/252_pruebas.sql (varios logins del PoS por empleado): llena los marcadores con el cuerpo de la 252 y el de
su rollback (sin begin/commit). El SQL armado SIEMPRE aborta: «252-OK n casos» o «252-FALLAN: …» (nada queda en la base).
Se corre en STAGING por el conector (regla 14) o en un Postgres local con los datos de staging. Nunca prod.

  python3 scripts/sql/252_pruebas.py --armar [--mutar X] [--compacto]  # imprime el SQL armado (no conecta a nada)
  python3 scripts/sql/252_pruebas.py --armar --mutaciones [--compacto]  # 252_mutaciones_staging.sql armado: las 8
                                                          # mutaciones en UNA corrida (sin y con cada una, en subtransacciones)
  python3 scripts/sql/252_pruebas.py --listar               # mutaciones y los casos que tienen que caer

Con --mutar, el SQL armado tiene que abortar con «252-FALLAN: …» y traer al menos los casos esperados (R41).
"""
from __future__ import annotations
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/252_empleados_logins_pos_multiples.sql'
ROLLBACK = RAIZ / 'scripts/sql/252_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/252_pruebas.sql'
MUTACIONES_STAGING = RAIZ / 'scripts/sql/252_mutaciones_staging.sql'

# nombre → ([(texto de la 252, reemplazo, veces)], casos que tienen que caer)
MUTACIONES: dict[str, tuple] = {
    # sin el índice único de login vigente (y la función sin su chequeo): el mismo login queda en dos empleados
    'login_repetido': ([("create unique index employee_pos_logins_login_vigente on public.employee_pos_logins (login) where hasta is null;",
                         "create index employee_pos_logins_login_vigente on public.employee_pos_logins (login) where hasta is null;", 1),
                        ("  elsif v_otro is not null then\n", "  elsif false then\n", 1),
                        ("select l.employee_id into v_otro from public.employee_pos_logins l where l.login = v_login and l.hasta is null;",
                         "select l.employee_id into v_otro from public.employee_pos_logins l where l.login = v_login and l.hasta is null and l.employee_id = p_employee_id limit 1;", 1)],
                       {'02a', '02b', '02d'}),
    # pos_persona_clave sin el adicional: las ventas de los dos logins no suman
    'no_suma': ([("where a.login = c0.cod0 and not a.principal", "where false and a.login = c0.cod0 and not a.principal", 1)], {'01c', '01d'}),
    # el cajero puede asignar
    'cajero_asigna': ([("if v_rol is null or v_rol not in ('owner', 'manager') then\n    raise exception 'Solo el owner o un manager asignan",
                        "if v_rol is null or v_rol not in ('owner', 'manager', 'cajero', 'salonero', 'contador') then\n    raise exception 'Solo el owner o un manager asignan", 1)],
                      {'03'}),
    # pos_mis_logins suma logins de otros (rompe «solo lo suyo»): cae el oráculo del salonero
    'oraculo_mis_logins': ([("    where auth.uid() is not null\n      and e.profile_id = auth.uid()\n  ) x", "    where auth.uid() is not null\n  ) x", 1)],
                           {'OR', '07'}),
    # el manager se asigna logins a sí mismo
    'manager_a_si_mismo': ([("  if v_rol = 'manager' and v_emp.profile_id is not distinct from auth.uid() then\n",
                             "  if false then\n", 1)], {'04b'}),
    # pos_nombres_por_login pone el adicional por delante del principal y pisa el orden de antes: cae el oráculo
    'oraculo_nombres': ([("      and not v.principal\n      and nullif(btrim(e.full_name), '') is not null\n  ) x",
                          "      and nullif(btrim(e.full_name), '') is not null\n  ) x", 1),
                         ("select v.login, btrim(e.full_name), 1, e.is_active", "select v.login, 'X' || btrim(e.full_name), -1, e.is_active", 1)],
                        {'OR'}),
}


def cuerpo(p: Path) -> str:
    return '\n'.join(l for l in p.read_text().splitlines() if l.strip() not in ('begin;', 'commit;')) + '\n'


def armar(mutar: str | None, base: Path = BATERIA) -> str:
    mig = cuerpo(MIG)
    if mutar:
        for viejo, nuevo, veces in MUTACIONES[mutar][0]:
            if mig.count(viejo) != veces:
                raise SystemExit(f'mutación {mutar}: «{viejo[:60]}…» aparece {mig.count(viejo)} veces (se esperaban {veces})')
            mig = mig.replace(viejo, nuevo)
    bat = base.read_text()
    for marca, texto in (('-- @@252@@', mig), ('-- @@252R@@', cuerpo(ROLLBACK))):
        linea = '\n' + marca + ' '
        if base is MUTACIONES_STAGING and marca == '-- @@252R@@':
            continue
        if base is MUTACIONES_STAGING:
            linea = '\n' + marca + '\n'
        if bat.count(linea) != 1:
            raise SystemExit(f'marcador {marca} no está una vez (al principio de línea) en la batería')
        i = bat.index(linea) + 1; j = bat.index('\n', i)
        bat = bat[:i] + texto + bat[j + 1:]
    return bat


if __name__ == '__main__':
    a = sys.argv[1:]
    if '--listar' in a:
        for k, (_, casos) in MUTACIONES.items():
            print(k, '→', ', '.join(sorted(casos)))
    elif '--armar' in a:
        m = a[a.index('--mutar') + 1] if '--mutar' in a else None
        if m and m not in MUTACIONES:
            raise SystemExit(f'mutación desconocida: {m}')
        sql = armar(m, MUTACIONES_STAGING if '--mutaciones' in a else BATERIA)
        if '--compacto' in a:   # sin líneas de solo comentario ni en blanco (para pegar en el conector)
            sql = '\n'.join(l for l in sql.splitlines() if l.strip() and not l.lstrip().startswith('--'))
        print(sql)
    else:
        raise SystemExit(__doc__)
