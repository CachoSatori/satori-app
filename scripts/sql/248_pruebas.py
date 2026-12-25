#!/usr/bin/env python3
"""
Corre scripts/sql/248_pruebas.sql (Recetario R3: importador de fichas — permisos, repetible, solo lo completo, dudas, no pisa lo hecho a mano, P2):
llena los marcadores con el cuerpo de la 248 y el de su rollback, todo dentro de una transacción que termina en ROLLBACK,
y sale 1 si algún caso falla o no hay resultado. Corre ANTES de aplicar (R15): Postgres 16 local armado con
local_armar_base.sh (HASTA=246), o staging con --armar (el conector corre el SQL armado, que termina en ROLLBACK).

  python3 scripts/sql/248_pruebas.py --local "host=<socket> port=5499 user=pgv dbname=X" --semilla-local
  python3 scripts/sql/248_pruebas.py ... --mutar todas   # cada mutación tiene que hacer caer sus casos (R41)
  python3 scripts/sql/248_pruebas.py --armar [--mutar X] # solo imprime el SQL armado (no conecta a nada)
  python3 scripts/sql/248_pruebas.py --armar --conector --ya-aplicada  # base que YA tiene la 248 (staging después de
                                                          # aplicarla): no la vuelve a correr; el resto igual
  python3 scripts/sql/248_pruebas.py --armar --conector  # igual, pero termina SIEMPRE en error con el resumen y la P2
                                                          # (el conector de staging solo muestra la última sentencia; el
                                                          # error descarta la transacción entera, como el ROLLBACK)

--semilla-local: crea, DENTRO de la transacción descartada, un owner ficticio (la base local no trae usuarios).
"""
from __future__ import annotations
import json, re, subprocess, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/248_recetario_importador.sql'
ROLLBACK = RAIZ / 'scripts/sql/248_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/248_pruebas.sql'
SEMILLA = """
insert into auth.users (id, raw_user_meta_data) values ('00000000-0000-4000-8248-0000000000aa', '{"full_name":"Owner Ficticio"}');
update public.profiles set role = 'owner', is_active = true where id = '00000000-0000-4000-8248-0000000000aa';
"""

# nombre → ([(texto de la 248, reemplazo, veces)], casos que tienen que caer)
MUTACIONES: dict[str, tuple] = {
    # unidad desconocida tomada como «ud» (el «1» de siempre) en vez de duda
    'unidad_como_1': ([("      if v_u is null or not exists (select 1 from public._recetario_unidad(v_u)) then\n",
                        "      if v_u is null or not exists (select 1 from public._recetario_unidad(v_u)) then v_u := 'ud'; end if;\n      if false then\n", 1)],
                      {'05'}),
    # duplicado al re-importar: no busca la receta por id_origen
    'duplica': ([("    select * into v_rec from public.inv_recetas where id_origen = f->>'id_origen';",
                  "    select * into v_rec from public.inv_recetas where false;", 1)], {'09'}),
    # una incompleta se publica (la base se cree el estado del lote y no mira carpeta ni estado de la ficha)
    'incompleta_publica': ([("    v_ok := v_ok and f->>'estado' = 'completa' and f->>'carpeta' = 'completas' and lower(coalesce(f->>'estado_fuente', '')) = 'completa'\n            and coalesce((f->>'alergenos_revisados')::boolean, false)",
                             "    v_ok := v_ok and true", 1)], {'04'}),
    # sin control de ciclos dentro del lote
    'sin_ciclo': ([("   where i.receta_id in (select origen from camino where ciclo and nodo = origen);",
                    "   where false;", 1)], {'07'}),
    # pisa lo publicado a mano
    'pisa_publicada': ([("      if v_pub.id is not null and v_pub.id is distinct from v_prev.version_id then",
                         "      if false then", 1)], {'11'}),
    # pisa el borrador editado a mano
    'pisa_borrador': ([("      elsif v_borr.id is not null and public._recetario_huella(v_borr.id) is distinct from v_prev.version_huella then",
                        "      elsif false then", 1)], {'11'}),
    # ronda 2 (verificador): pisa la identidad editada a mano en la app (nombre de Drive encima del de la app)
    'pisa_identidad': ([("        if v_prev.receta_id is not null and v_prev.identidad is not null\n",
                         "        if false and v_prev.receta_id is not null and v_prev.identidad is not null\n", 1)], {'16'}),
    # ronda 2: no detecta el borrador abierto a mano sobre una publicada por el importador
    'sin_borrador_a_mano': ([("      elsif v_borr.id is not null and v_borr.id is distinct from v_prev.version_id then",
                              "      elsif false then", 1)], {'17'}),
    # ronda 2: sin el punto fijo de sub-recetas (una completa publica con una sub-receta de la cadena incompleta)
    'sin_punto_fijo': ([("    update _imp248 i set ok = false\n     where i.ok and exists (",
                         "    update _imp248 i set ok = false\n     where false and i.ok and exists (", 1)], {'18'}),
    # ronda 2: una sola pasada del punto fijo (la cadena de 2 niveles no se propaga)
    'una_pasada': ([("    get diagnostics v_cambio = row_count;\n    exit when v_cambio = 0;",
                     "    exit;", 1)], {'18'}),
    # (el manager que importa NO está: la 246 lo frena igual al crear la categoría y el borrador de la base; defensa doble)
    # el insumo con otra base se acepta igual
    'glosario_pisa': ([("        if v_ins.id is null or v_ins.conflicto then", "        if v_ins.id is null then", 1)], {'08'}),
}

def _sacar_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def cuerpo(mutar: str | None) -> str:
    mig = MIG.read_text(encoding='utf-8')
    if mutar:
        for viejo, nuevo, veces in MUTACIONES[mutar][0]:
            if mig.count(viejo) != veces:
                sys.exit(f'mutación {mutar}: el ancla no está (o está repetida) en la 248')
            mig = mig.replace(viejo, nuevo)
    return _sacar_beg_com(mig)


def cuerpo_rollback(_mutar: str | None) -> str:
    return _sacar_beg_com(ROLLBACK.read_text(encoding='utf-8'))


CONECTOR = """
do $con$
begin
  raise exception '248-CONECTOR: %', (select json_build_object('ok', count(*) filter (where ok), 'total', count(*),
    'fallan', string_agg(split_part(caso, ' ', 1), ',') filter (where ok is not true),
    'p2', max(detalle) filter (where caso like '14 %'),
    'detalle_fallas', json_agg(json_build_object(split_part(caso, ' ', 1), left(detalle, 600))) filter (where ok is not true))::text from _r248);
end $con$;"""


def armar(mutar: str | None, semilla: bool = False, conector: bool = False) -> str:
    sql = BATERIA.read_text(encoding='utf-8')
    ya = '--ya-aplicada' in sys.argv
    for marca, fn in (('@@248@@', (lambda _m: '') if ya else cuerpo), ('@@248R@@', cuerpo_rollback)):
        sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: fn(mutar), sql)
        if n != 1:
            sys.exit(f'248_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    if semilla:
        sql = sql.replace('\nbegin;\n', '\nbegin;\n' + SEMILLA, 1)
    if conector:
        fin = sql.rindex('\ndo $$\ndeclare\n  r record;')   # el resumen que corta con la lista (sin detalle)
        sql = sql[:fin] + CONECTOR + '\nrollback;\n'
    return sql


def correr(sql: str, local: str) -> list[dict]:
    p = subprocess.run(['psql', local, '-X', '-Atq', '-v', 'ON_ERROR_STOP=1'], input=sql, capture_output=True, text=True)
    for l in p.stderr.splitlines():
        if '248 FALLA' in l or '248 RESUMEN' in l:
            print('   ', l.split('WARNING:  ')[-1].split('NOTICE:  ')[-1][:300])
    if p.returncode != 0:
        m = re.search(r'248-FALLAN: ([0-9a-z,]+)', p.stderr)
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
