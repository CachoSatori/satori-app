#!/usr/bin/env python3
"""
Corre scripts/sql/246_pruebas.sql (Recetario R2: esquema, permisos, inmutabilidad, huella, sub-recetas, alérgenos, fotos y P2):
llena los marcadores con el cuerpo de la 246 y el de su rollback, todo dentro de una transacción que termina en ROLLBACK,
y sale 1 si algún caso falla o no hay resultado. Corre ANTES de aplicar (R15): Postgres 16 local armado con
local_armar_base.sh (HASTA=243), o staging con --armar (el conector corre el SQL armado, que termina en ROLLBACK).

  python3 scripts/sql/246_pruebas.py --local "host=<socket> port=5499 user=pgv dbname=X" --semilla-local
  python3 scripts/sql/246_pruebas.py ... --mutar todas   # cada mutación tiene que hacer caer sus casos (R41)
  python3 scripts/sql/246_pruebas.py --armar [--mutar X] # solo imprime el SQL armado (no conecta a nada)
  python3 scripts/sql/246_pruebas.py --armar --conector --ya-aplicada  # base que YA tiene la 246 (staging después de
                                                          # aplicarla): no la vuelve a correr; el resto igual
  python3 scripts/sql/246_pruebas.py --armar --conector  # igual, pero termina SIEMPRE en error con el resumen y la P2
                                                          # (el conector de staging solo muestra la última sentencia; el
                                                          # error descarta la transacción entera, como el ROLLBACK)

--semilla-local: crea, DENTRO de la transacción descartada, un owner ficticio (la base local no trae usuarios).
"""
from __future__ import annotations
import json, re, subprocess, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/246_recetario_esquema.sql'
ROLLBACK = RAIZ / 'scripts/sql/246_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/246_pruebas.sql'
SEMILLA = """
insert into auth.users (id, raw_user_meta_data) values ('00000000-0000-4000-8246-0000000000aa', '{"full_name":"Owner Ficticio"}');
update public.profiles set role = 'owner', is_active = true where id = '00000000-0000-4000-8246-0000000000aa';
"""

# nombre → ([(texto de la 246, reemplazo, veces)], casos que tienen que caer)
MUTACIONES: dict[str, tuple] = {
    # la versión publicada se puede editar y borrar (sin el disparador)
    'publicada_editable': ([("  if old.estado = 'publicada' then\n    raise exception 'inv_receta_versiones",
                             "  if false then\n    raise exception 'inv_receta_versiones", 1)], {'08'}),
    # las líneas de una publicada se pueden cambiar
    'lineas_editables': ([("              where v.estado = 'publicada'\n                and v.id in", "              where false\n                and v.id in", 1)], {'08'}),
    # anon lee las tablas
    'anon_lee': ([("execute format('grant select on table public.%I to authenticated', t);",
                   "execute format('grant select on table public.%I to anon, authenticated', t);", 1)], {'01'}),
    # una línea con insumo y sub-receta a la vez
    'linea_doble': ([("check (num_nonnulls(insumo_id, subreceta_id) = 1)", "check (num_nonnulls(insumo_id, subreceta_id) >= 0)", 1)], {'05'}),
    # el personal escribe directo en las tablas (privilegio + política abierta)
    'personal_escribe': ([("execute format('grant select on table public.%I to authenticated', t);",
                           "execute format('grant select, insert, update, delete on table public.%I to authenticated', t); "
                           "execute format('create policy %I on public.%I for all to authenticated using (true) with check (true)', t || '_mut', t);", 1)],
                         {'03', '04'}),
    # el manager publica la base
    'manager_base': ([("when 'manager' then p_local is not null and p_local = any (public._recetario_mis_locales())",
                       "when 'manager' then (p_local is null or p_local = any (public._recetario_mis_locales()))", 1)], {'10'}),
    # cocina ve barra
    'cocina_ve_barra': ([("when 'cocina' then array['cocina', 'sushi']", "when 'cocina' then array['cocina', 'sushi', 'barra']", 1)], {'12'}),
    # el personal ve borradores
    'personal_ve_borrador': ([("              or (estado = 'publicada'\n", "              or (true\n", 1)], {'12'}),
    # el personal ve la variante de otro local
    'otro_local': ([("              or (estado = 'publicada'\n                  and (location_id is null or array[location_id] <@",
                     "              or (estado = 'publicada'\n                  and (true or array[location_id] <@", 1)], {'12'}),
    # el personal ve recetas no activas en su local
    'sin_filtro_local_receta': ([("or public._recetario_activa_en(id, (select public._recetario_mis_locales()))));", "or true));", 1)], {'12'}),
    # publicar el mismo contenido crea otra versión
    'sin_dedupe': ([("  if v_ult.id is not null and v_ult.huella = v_huella then", "  if false then", 1)], {'07'}),
    # oz de compras (29,57) en vez de la de receta (30)
    'oz_compras': ([("('oz', 'ml', 30)", "('oz', 'ml', 29.57)", 1)], {'16'}),
    # sin control de ciclos
    'sin_ciclo': ([("select case when bool_or(ciclo) then 'ciclo'", "select case when false then 'ciclo'", 1)], {'17'}),
    # sin control de alérgenos derivados
    'sin_alergeno': ([("    if cardinality(v_falta) > 0 then", "    if false then", 1)], {'19'}),
    # cualquiera con sesión lee cualquier foto del bucket
    'foto_abierta': ([("and (exists (select 1 from public.inv_receta_versiones v where v.foto_path = name)   -- RLS de las versiones",
                       "and (true", 1)], {'21'}),
    # salonero, proveedor y otros roles leen todas las áreas
    # sin local asignado igual lee el glosario y las categorías
    'sin_local_lee': ([("  select case when cardinality(public._recetario_mis_locales()) = 0 then array[]::text[] else case",
                        "  select case when false then array[]::text[] else case", 1)], {'15'}),
    # ronda 2: una línea en ml de un insumo en g pasa
    'unidad_incompatible': ([("  if v_ins is not null and v_ins <> v_base then", "  if false then", 1)], {'24'}),
    # ronda 2: el owner cambia la unidad base de un insumo que usa una ficha publicada
    'insumo_cambia_base': ([("  if new.unidad_base is distinct from old.unidad_base and v_uso then", "  if false then", 1)], {'25'}),
    # ronda 2: el cambio de alérgenos no queda registrado
    'sin_registro': ([("   where c.antes is distinct from c.despues;", "   where false;", 1)], {'25'}),
    'salonero_lee': ([("    else array[]::text[]\n  end end\n$$;", "    else array['cocina', 'sushi', 'barra']\n  end end\n$$;", 1)], {'15'}),
}


def _sacar_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def cuerpo(mutar: str | None) -> str:
    mig = MIG.read_text(encoding='utf-8')
    if mutar:
        for viejo, nuevo, veces in MUTACIONES[mutar][0]:
            if mig.count(viejo) != veces:
                sys.exit(f'mutación {mutar}: el ancla no está (o está repetida) en la 246')
            mig = mig.replace(viejo, nuevo)
    return _sacar_beg_com(mig)


def cuerpo_rollback(_mutar: str | None) -> str:
    return _sacar_beg_com(ROLLBACK.read_text(encoding='utf-8'))


CONECTOR = """
do $con$
begin
  raise exception '246-CONECTOR: %', (select json_build_object('ok', count(*) filter (where ok), 'total', count(*),
    'fallan', string_agg(split_part(caso, ' ', 1), ',') filter (where ok is not true),
    'p2', max(detalle) filter (where caso like '22 %'),
    'detalle_fallas', json_agg(json_build_object(split_part(caso, ' ', 1), left(detalle, 600))) filter (where ok is not true))::text from _r246);
end $con$;"""


def armar(mutar: str | None, semilla: bool = False, conector: bool = False) -> str:
    sql = BATERIA.read_text(encoding='utf-8')
    ya = '--ya-aplicada' in sys.argv
    for marca, fn in (('@@246@@', (lambda _m: '') if ya else cuerpo), ('@@246R@@', cuerpo_rollback)):
        sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: fn(mutar), sql)
        if n != 1:
            sys.exit(f'246_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    if semilla:
        sql = sql.replace('\nbegin;\n', '\nbegin;\n' + SEMILLA, 1)
    if conector:
        fin = sql.rindex('\ndo $$\ndeclare\n  r record;')   # el resumen que corta con la lista (sin detalle)
        sql = sql[:fin] + CONECTOR + '\nrollback;\n'
    return sql


def correr(sql: str, local: str) -> list[dict]:
    p = subprocess.run(['psql', local, '-X', '-Atq', '-v', 'ON_ERROR_STOP=1'], input=sql, capture_output=True, text=True)
    for l in p.stderr.splitlines():
        if '246 FALLA' in l or '246 RESUMEN' in l:
            print('   ', l.split('WARNING:  ')[-1].split('NOTICE:  ')[-1][:300])
    if p.returncode != 0:
        m = re.search(r'246-FALLAN: ([0-9a-z,]+)', p.stderr)
        if m:
            return [{'caso': c, 'ok': False} for c in m.group(1).split(',')]
        sys.exit(f'ERROR: {p.stderr[:800]}')
    linea = next((l for l in p.stdout.splitlines() if l.startswith('[{')), None)
    if not linea:
        sys.exit(f'SIN RESULTADO: {p.stdout[:400]}')
    return json.loads(linea)


def main() -> None:
    args = sys.argv[1:]
    mutar = args[args.index('--mutar') + 1] if '--mutar' in args else None
    semilla = '--semilla-local' in args
    if mutar and mutar != 'todas' and mutar not in MUTACIONES:
        sys.exit(f'mutación desconocida: {mutar} (hay: {", ".join(MUTACIONES)})')
    if '--armar' in args:
        print(armar(None if mutar == 'todas' else mutar, semilla, '--conector' in args))
        return
    if '--local' not in args:
        sys.exit('falta --local "<conexión>" (la batería escribe datos ficticios: solo Postgres local)')
    local = args[args.index('--local') + 1]
    if mutar:
        malas = []
        for nombre in (MUTACIONES if mutar == 'todas' else [mutar]):
            caen = {c['caso'].split(' ')[0] for c in correr(armar(nombre, semilla), local) if not c['ok']}
            esperadas = MUTACIONES[nombre][1]
            print(f"{'muerde' if esperadas <= caen else 'NO MUERDE'} {nombre}: caen {sorted(caen)} (esperadas {sorted(esperadas)})")
            if not esperadas <= caen:
                malas.append(nombre)
        sys.exit(1 if malas else 0)
    casos = correr(armar(None, semilla), local)
    for c in casos:
        print(('ok   ' if c['ok'] else 'FALLA ') + c['caso'] + (f" · {c['detalle']}" if c.get('detalle') else ''))
    caen = [c for c in casos if not c['ok']]
    print(f'── {len(casos)} casos · {len(casos) - len(caen)} ok')
    sys.exit(1 if caen else 0)


if __name__ == '__main__':
    main()
