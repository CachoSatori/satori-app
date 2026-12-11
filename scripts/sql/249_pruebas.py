#!/usr/bin/env python3
"""
Corre scripts/sql/249_pruebas.sql (Inventario C4: carga de lugares y conteos importados): llena los marcadores con el
cuerpo de la 249 y el de su rollback, todo dentro de una transacción que termina en ROLLBACK, y sale 1 si algún caso
falla o no hay resultado. Corre ANTES de aplicar (R15): Postgres 16 local armado con local_armar_base.sh hasta la 246
(+ la 244 con su perilla y la 247, que la 249 exige desde la ronda 2), o staging con --armar (el conector corre el SQL armado).

  python3 scripts/sql/249_pruebas.py --local "host=<socket> port=5499 user=pgv dbname=X"
  python3 scripts/sql/249_pruebas.py --local ... --mutar todas   # cada mutación tiene que hacer caer sus casos (R41)
  python3 scripts/sql/249_pruebas.py --armar [--mutar X]          # solo imprime el SQL armado (no conecta a nada)
"""
from __future__ import annotations
import json, re, subprocess, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/249_inv_conteo_importado.sql'
ROLLBACK = RAIZ / 'scripts/sql/249_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/249_pruebas.sql'
ANCLA = "(e.aprobado_en is not null or e.origen = 'importado')"

# nombre → ([(texto de la 249, reemplazo, veces)], casos que tienen que caer)
MUTACIONES: dict[str, tuple] = {
    # un conteo importado se cuenta como aprobado por una persona (sin disparador ni check)
    'importado_aprobable': ([
        ("  if old.origen = 'importado' and (new.aprobado_por is not null or new.aprobado_en is not null) then", '  if false then', 1),
        ('\n      and aprobado_por is null and aprobado_en is null and tipo', '\n      and tipo', 1)], {'07', '08'}),
    # duplicado al repetir: el envío no se busca por su origen (la segunda corrida choca o duplica)
    'duplica_al_repetir': ([("    if exists (select 1 from public.inv_conteo_envios where origen_id = v_origen) then\n      n_env_ya",
                             "    if false then\n      n_env_ya", 1)], {'02'}),
    # el lugar no se busca por su origen: la segunda corrida lo quiere crear de nuevo
    'lugar_al_repetir': ([("    select id into v_id from public.inv_lugares where origen_id = v_origen;\n    if found then",
                           "    v_id := null;\n    if false then", 1)], {'02', '17'}),
    # se acepta un producto de otra área (se «adivina» que va)
    'adivina_area': ([('                  and public._inv_importado_admite(p_area, p.area))) then', '                  )) then', 1)], {'10'}),
    # un parcial entra (vacío como si no importara)
    'parcial_entra': ([('    if cardinality(v_esperados) = 0 or v_esperados is distinct from v_vinieron then', '    if false then', 1)], {'12'}),
    # el «completo» compara las listas en el orden en que vienen (ronda 1 en staging: así se rechazaba un completo real)
    'completo_por_orden': ([('array_agg(u order by u)', 'array_agg(u)', 2)], {'01'}),
    # ronda 2: la revisión vuelve a listar los importados (la pantalla ofrecería «Aprobar» y daría P0001)
    'revision_con_importados': ([("\n       and e.origen = 'app'), '[]'::jsonb);", "), '[]'::jsonb);", 1)], {'23'}),
    # ronda 2: se aceptan cantidades negativas / de un millón o más
    'acepta_negativos': ([("or (x ->> 1)::numeric < 0 or", "or", 1)], {'24'}),
    'acepta_millon': ([(" or (x ->> 1)::numeric >= 1000000)", ")", 1)], {'25'}),
    # ronda 2: service_role conserva EXECUTE sobre la carga
    'service_role_ejecuta': ([("from public, anon, authenticated, service_role;", "from public, anon, authenticated;", 1)], {'26'}),
    # el importado no ancla (se queda con «aprobado» solamente)
    'importado_no_ancla': ([(ANCLA, 'e.aprobado_en is not null', 4)], {'04', '05'}),
    # el lugar importado se mide por creado_en (hoy): las fechas viejas no anclan
    'sin_vigente_desde': ([('coalesce(lg.vigente_desde, lg.creado_en)', 'lg.creado_en', 2)], {'04'}),
    # el arranque se puede poner antes de lo importado
    'arranque_libre': ([('  if v_max is not null and new.arranque <= v_max then', '  if false then', 1)], {'15'}),
    # la app no manda: el importado pisa (falla por el índice) o se cuenta igual
    'pisa_la_app': ([("    if exists (select 1 from public.inv_conteo_envios where lugar_id = v_lugar and fecha_conteo = v_fecha\n                 and estado = 'vigente' and tipo <> 'prueba') then",
                      '    if false then', 1)], {'14'}),
}


def _sacar_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def cuerpo(mutar: str | None) -> str:
    mig = MIG.read_text(encoding='utf-8')
    if mutar:
        for viejo, nuevo, veces in MUTACIONES[mutar][0]:
            if mig.count(viejo) != veces:
                sys.exit(f'mutación {mutar}: el ancla no está {veces} vez/veces en la 249 (hay {mig.count(viejo)})')
            mig = mig.replace(viejo, nuevo)
    return _sacar_beg_com(mig)


def armar(mutar: str | None) -> str:
    sql = BATERIA.read_text(encoding='utf-8')
    for marca, txt in (('@@249@@', cuerpo(mutar)), ('@@249R@@', _sacar_beg_com(ROLLBACK.read_text(encoding='utf-8')))):
        sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: txt, sql)
        if n != 1:
            sys.exit(f'249_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    return sql


def correr(sql: str, local: str) -> list[dict]:
    p = subprocess.run(['psql', local, '-X', '-Atq', '-v', 'ON_ERROR_STOP=1'], input=sql, capture_output=True, text=True)
    for l in p.stderr.splitlines():
        if '249 FALLA' in l or '249 RESUMEN' in l:
            print('   ', l.split('WARNING:  ')[-1].split('NOTICE:  ')[-1][:300])
    if p.returncode != 0:
        m = re.search(r'249-FALLAN: ([0-9a-z,]+)', p.stderr)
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
    if mutar and mutar != 'todas' and mutar not in MUTACIONES:
        sys.exit(f'mutación desconocida: {mutar} (hay: {", ".join(MUTACIONES)})')
    if '--armar' in args:
        print(armar(None if mutar == 'todas' else mutar))
        return
    if '--local' not in args:
        sys.exit('falta --local "<conexión>" (la batería escribe datos ficticios: solo Postgres local)')
    local = args[args.index('--local') + 1]
    if mutar:
        malas = []
        for nombre in (MUTACIONES if mutar == 'todas' else [mutar]):
            caen = {c['caso'].split(' ')[0] for c in correr(armar(nombre), local) if not c['ok']}
            esperadas = MUTACIONES[nombre][1]
            print(f"{'muerde' if esperadas <= caen else 'NO MUERDE'} {nombre}: caen {sorted(caen)} (esperadas {sorted(esperadas)})")
            if not esperadas <= caen:
                malas.append(nombre)
        sys.exit(1 if malas else 0)
    casos = correr(armar(None), local)
    for c in casos:
        print(('ok   ' if c['ok'] else 'FALLA ') + c['caso'] + (f" · {c['detalle']}" if c.get('detalle') else ''))
    caen = [c for c in casos if not c['ok']]
    print(f'── {len(casos)} casos · {len(casos) - len(caen)} ok')
    sys.exit(1 if caen else 0)


if __name__ == '__main__':
    main()
