#!/usr/bin/env python3
"""
Arma y corre scripts/sql/228_pruebas.sql (menores de la 224 · Grok 325 · Grok 326) y la medición P2 (la de la 224, ahora con
la 228 encima). Todo termina en ROLLBACK (en staging, en un ERROR con el resultado en JSON: no queda nada).

  python3 scripts/sql/228_pruebas.py --armar [--local] [--mutar X]            # imprime la batería armada (psql)
  python3 scripts/sql/228_pruebas.py --armar-staging [--mutar X]              # imprime el BLOQUE para staging (termina en
                                                                              # raise exception '228-RESULTADO {json}')
  python3 scripts/sql/228_pruebas.py --psql "<conexión>" [--local] [--mutar todas | X]   # corre y dice si muerde
  python3 scripts/sql/228_pruebas.py --staging [--mutar todas | X]            # STAGING por la Management API (ref FIJO)
  python3 scripts/sql/228_pruebas.py --staging-medir                          # P2 en STAGING (ídem)
  python3 scripts/sql/228_pruebas.py --medir [--local] [--psql "<conexión>"]  # P2: imprime el bloque o lo corre y compara
  python3 scripts/sql/228_pruebas.py --lista                                  # mutaciones y casos que tienen que caer

--local: suma scripts/sql/207_preludio_local.sql y 211_preludio_local.sql (esquema REAL de staging/prod, R38) para un
  Postgres 16 armado con `HASTA=224 PGHOST=… PGPORT=… PGUSER=… bash scripts/sql/local_armar_base.sh <base>`.
Necesita la 224 (y 217, 220, 222) y NO la 228. Staging (ref hwiatgic…) o local. Nunca contra PROD (ref yiczgdti…).
"""
from __future__ import annotations
import importlib.util, json, re, subprocess, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sql_compacto import compactar  # noqa: E402  (R37: respeta los cuerpos dollar-quoted)

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/228_inv_menores_224_aviso_asociar.sql'
ROLLBACK = RAIZ / 'scripts/sql/228_rollback.sql'
PRELUDIO = RAIZ / 'scripts/sql/207_preludio_local.sql'
PRELUDIO_211 = RAIZ / 'scripts/sql/211_preludio_local.sql'
BATERIA = RAIZ / 'scripts/sql/228_pruebas.sql'
TOPE_BLOQUE = 100_000   # bytes: un bloque más grande se parte (pedido del coordinador, 5-dic)

# la API de staging, la lectura del ERROR con JSON y la medición P2 son las de la 224 (mismo ref fijo, mismas metas)
_spec = importlib.util.spec_from_file_location('p224', RAIZ / 'scripts/sql/224_pruebas.py')
p224 = importlib.util.module_from_spec(_spec)
assert _spec.loader
_spec.loader.exec_module(p224)

_REASIGNAR_ROL = ("  if v_rol is null or v_rol not in ('owner', 'contador') then\n"
                  "    raise exception 'Pasar un artículo a otro lo hace el dueño o el contador' using errcode = '42501';\n")
_SYNC_REASIGNAR = ("    select p.location_id into v_loc from public.inv_productos p where p.id = p_origen;\n"
                   "    if v_loc is not null then\n"
                   "      perform pg_advisory_xact_lock(hashtextextended('inv-sync:' || v_loc, 208));\n"
                   "    end if;\n"
                   "    perform 1 from public.inv_productos p where p.id in (p_origen, p_destino) order by p.id for update;\n")
_SYNC_DESHACER = ("  perform pg_advisory_xact_lock(hashtextextended('inv-sync:' || g.location_id, 208));\n"
                  "  perform 1 from public.inv_productos p where p.id in (g.origen_id, g.destino_id) order by p.id for update;\n")

# nombre → ([(texto, reemplazo)] sobre la migración, ids de casos que tienen que caer)
MUTACIONES: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    # ── 224-1 ──
    # sin el freno: el inactivo sin reglas pasa y el deshacer de la 217 deja una regla vigente en un inactivo
    'sin_freno_inactivo': ([("  if not o.activo and cardinality(v_vie) = 0 then\n", "  if false then\n")], {'1a', '1b', '1c'}),
    # el freno mira solo «inactivo» (frena también al que tiene reglas)
    'freno_todo_inactivo': ([("  if not o.activo and cardinality(v_vie) = 0 then\n", "  if not o.activo then\n")], {'1d'}),
    # el freno mira solo «sin reglas» (frena también al activo sin reglas)
    'freno_todo_sin_reglas': ([("  if not o.activo and cardinality(v_vie) = 0 then\n", "  if cardinality(v_vie) = 0 then\n")], {'1e'}),
    # ── 224-2 ──
    # el trigger S4 no toma inv-sync (el resolver vuelve a tomar la fila del artículo antes)
    'trigger_sin_sync': ([("  perform pg_advisory_xact_lock(hashtextextended('inv-sync:' || new.location_id, 208));\n  -- FOR SHARE",
                           "  -- FOR SHARE")], {'2a'}),
    # ── 224-3 ──
    # el rol se mira solo al aplicar: el manager ve la vista previa
    'vista_sin_rol': ([(_REASIGNAR_ROL, _REASIGNAR_ROL.replace("  if v_rol is null or", "  if p_aplicar and (v_rol is null or")
                                                            .replace("'contador') then", "'contador')) then"))], {'3a'}),
    # ── 325 ──
    # sin acotar p_hasta a now()
    'visto_sin_acotar': ([("  values (auth.uid(), p_aviso, least(p_hasta, now()))\n", "  values (auth.uid(), p_aviso, p_hasta)\n"),
                          ("    set visto_hasta = greatest(least(v.visto_hasta, now()), excluded.visto_hasta),\n",
                           "    set visto_hasta = greatest(v.visto_hasta, excluded.visto_hasta),\n")], {'4a', '4b', '4c', '4d'}),
    # acota lo nuevo pero no baja una marca vieja en el futuro
    'visto_no_baja_futuro': ([("    set visto_hasta = greatest(least(v.visto_hasta, now()), excluded.visto_hasta),\n",
                               "    set visto_hasta = greatest(v.visto_hasta, excluded.visto_hasta),\n")], {'4d'}),
    # ── 326 ──
    # no mira la asociación
    'igual_sin_asociacion': ([("  if not exists (select 1 from public.inv_linea_producto r\n                  where r.vigente and r.location_id = v_loc",
                               "  if false and not exists (select 1 from public.inv_linea_producto r\n                  where r.vigente and r.location_id = v_loc")],
                             {'5c', '5d'}),
    # no es idempotente
    'igual_sin_idempotencia': ([("  if v_id is not null then\n    return jsonb_build_object('resultado', 'ya_estaba', 'id', v_id);\n",
                                 "  if false then\n    return jsonb_build_object('resultado', 'ya_estaba', 'id', v_id);\n")], {'5b'}),
    # 326 · ronda 2 (verificador): cada condición de la regla y el permiso del local
    'igual_sin_vigente': ([("                  where r.vigente and r.location_id = v_loc and r.proveedor = v_prov and r.llave = v_llave\n",
                            "                  where r.location_id = v_loc and r.proveedor = v_prov and r.llave = v_llave\n")], {'5i'}),
    'igual_sin_proveedor': ([("                  where r.vigente and r.location_id = v_loc and r.proveedor = v_prov and r.llave = v_llave\n",
                              "                  where r.vigente and r.location_id = v_loc and r.llave = v_llave\n")], {'5j'}),
    'igual_sin_local_regla': ([("                  where r.vigente and r.location_id = v_loc and r.proveedor = v_prov and r.llave = v_llave\n",
                                "                  where r.vigente and r.proveedor = v_prov and r.llave = v_llave\n")], {'5k'}),
    'igual_sin_puede_local': ([("  if not public._fe_puede_local(v_loc) then\n", "  if false then\n")], {'5l'}),
    'igual_sin_candado': ([("  perform pg_advisory_xact_lock(hashtextextended('inv-asociar-igual:' || p_linea || '|' || p_producto, 228));\n", "")], {'5m'}),
    # 325 · ronda 2: null marca todo hasta ahora
    'visto_null_pasa': ([("  if p_hasta is null then\n", "  if false then\n")], {'4h'}),
    # 224-2 · ronda 2: el orden viejo en el cuerpo (la carrera de verdad, 228_carrera.py)
    'deshacer_orden_viejo': ([None], {'2b'}),
    'reasignar_orden_viejo': ([None], {'2c'}),
    # ── guarda ──
    'sin_guarda_md5': ([("      raise exception '228: public.% no es la versión esperada (md5 %; ¿la 228 ya corrió?): se para sin tocar nada', v_k, coalesce(v_md5, 'no existe');\n",
                         "      null;\n")], {'90', '93'}),
    'sin_guarda_sync': ([("    raise exception '228: public.inv_compras_sincronizar ya no toma el candado inv-sync: (el orden de candados cambia): se para sin tocar nada';\n",
                          "    null;\n")], {'94'}),
}
# las del orden de candados entre sesiones (deadlock con la 217) están en 228_carrera.py; acá se exportan para que usen
# exactamente el mismo texto
MUT_ORDEN = {
    'reasignar_orden_viejo': (_SYNC_REASIGNAR,
                              "    select p.location_id into v_loc from public.inv_productos p where p.id = p_origen;\n"
                              "    perform 1 from public.inv_productos p where p.id in (p_origen, p_destino) order by p.id for update;\n"
                              "    if v_loc is not null then\n"
                              "      perform pg_advisory_xact_lock(hashtextextended('inv-sync:' || v_loc, 208));\n"
                              "    end if;\n"),
    'deshacer_orden_viejo': (_SYNC_DESHACER,
                             "  perform 1 from public.inv_productos p where p.id in (g.origen_id, g.destino_id) order by p.id for update;\n"
                             "  perform pg_advisory_xact_lock(hashtextextended('inv-sync:' || g.location_id, 208));\n"),
}


MUTACIONES['deshacer_orden_viejo'] = ([MUT_ORDEN['deshacer_orden_viejo']], {'2b'})
MUTACIONES['reasignar_orden_viejo'] = ([MUT_ORDEN['reasignar_orden_viejo']], {'2c'})


def migracion(mutar: str | None, cambios: list[tuple[str, str]] | None = None) -> str:
    mig = MIG.read_text()
    for viejo, nuevo in (cambios if cambios is not None else (MUTACIONES[mutar][0] if mutar else [])):
        if mig.count(viejo) != 1:
            sys.exit(f'mutación {mutar}: el texto calza {mig.count(viejo)} veces:\n{viejo}')
        mig = mig.replace(viejo, nuevo)
    return mig


def rollback_texto() -> str:
    rb = ROLLBACK.read_text()
    rb = re.sub(r'^begin;\n', '', rb, flags=re.M)
    rb = re.sub(r'^commit;\n', '', rb, flags=re.M)
    assert '$rb228t$' not in rb
    return '$rb228t$' + rb + '$rb228t$'


def armar(local: bool, mutar: str | None = None) -> str:
    s = BATERIA.read_text()
    mig = migracion(mutar)
    assert '$mig228$' not in mig
    s = s.replace('-- @@preludio@@', PRELUDIO.read_text() + '\n' + PRELUDIO_211.read_text() if local else '-- (sin preludio: staging)')
    s = s.replace('@@228_texto@@', '$mig228$' + mig + '$mig228$')
    s = s.replace('@@228_rollback_texto@@', rollback_texto())
    assert not re.search(r'@@(preludio|228\w*)@@', s)
    return s


_COLA = re.compile(r"\nselect n, case when ok[\s\S]*\nrollback;\n?$")
_FIN = ("\ndo $fin228$ begin raise exception '228-RESULTADO %', (select jsonb_build_object('total', count(*), 'ok', count(*) filter (where ok),"
        " 'fallan', coalesce(jsonb_agg(split_part(caso, ' ', 1)) filter (where ok is not true), '[]'::jsonb),"
        " 'detalle', coalesce(jsonb_agg(jsonb_build_object('caso', split_part(caso, ' ', 1), 'detalle', left(detalle, 300))) filter (where ok is not true), '[]'::jsonb))"
        " from _r228)::text; end $fin228$;\n")


def para_staging(sql: str) -> str:
    out, n = _COLA.subn(lambda _: _FIN, sql)
    assert n == 1, 'no encontré la cola de la batería'
    if len(out.encode()) > TOPE_BLOQUE:
        sys.exit(f'228_pruebas: el bloque pesa {len(out.encode())} bytes (> {TOPE_BLOQUE}): partilo')
    return out


def correr_staging(sql: str) -> tuple[dict[str, bool], str]:
    _, txt = p224.api_staging(para_staging(sql))
    m = re.search(r'228-RESULTADO (\{.*?\})(?:"|\\n|$)', txt.replace('\\"', '"'))
    if not m:
        return {}, txt[:1500]
    r = json.loads(m.group(1))
    res = {f'caso{i}': True for i in range(r['ok'])}
    for c in r['fallan']:
        res[c] = False
    return res, json.dumps(r, ensure_ascii=False)


def correr(conn: str, sql: str) -> tuple[dict[str, bool], str]:
    if 'yiczgdti' in conn:
        sys.exit('228_pruebas: nunca contra PROD')
    r = subprocess.run(['psql', conn, '-X', '-q', '-At', '-F', '\t', '-v', 'ON_ERROR_STOP=1'], input=sql, text=True, capture_output=True)
    res: dict[str, bool] = {}
    for linea in r.stdout.splitlines():
        p = linea.split('\t')
        if len(p) >= 3 and p[0].isdigit() and p[1].strip() in ('ok', 'FALLA'):
            clave = p[2].split(' ')[0]
            res[clave] = res.get(clave, True) and p[1].strip() == 'ok'
    return res, r.stdout + r.stderr


def medir(local: bool = False) -> str:
    """P2: la medición de la 224 (semilla ×3 de prod, 5 rondas) con la 228 aplicada encima. Termina en ERROR con el JSON."""
    pre = 'begin;\n' + (PRELUDIO.read_text() + '\n' + PRELUDIO_211.read_text() + '\n' if local else '') + MIG.read_text() + '\n'
    return pre + compactar(p224.MEDIR.replace('224m', '228m')) + '\nrollback;\n'


if __name__ == '__main__':
    a = sys.argv[1:]
    local = '--local' in a
    conn = a[a.index('--psql') + 1] if '--psql' in a else None
    if conn and 'yiczgdti' in conn:
        sys.exit('228_pruebas: nunca contra PROD')
    mutar = a[a.index('--mutar') + 1] if '--mutar' in a else None
    if '--lista' in a:
        for k, (_, caen) in MUTACIONES.items():
            print(f'{k}: caen {", ".join(sorted(caen))}')
        print('METAS (P2, las de la 224): ' + json.dumps(p224.METAS, ensure_ascii=False))
        sys.exit(0)
    if '--armar-staging' in a:
        print(para_staging(armar(False, None if mutar in (None, 'todas') else mutar)))
        sys.exit(0)
    if '--staging-medir' in a or '--medir' in a:
        sql = medir(local)
        if '--staging-medir' in a:
            _, txt = p224.api_staging(sql)
            res = p224.json_del_error(txt)
        elif not conn:
            print(sql)
            sys.exit(0)
        else:
            r = subprocess.run(['psql', conn, '-X', '-q'], input=sql, text=True, capture_output=True)
            m = re.search(r'ERROR:\s+(\{.*\})', r.stderr)
            res = json.loads(m.group(1)) if m else None
            txt = r.stderr + r.stdout
        if res is None:
            sys.exit(txt[:1500])
        print(json.dumps(res, indent=1, ensure_ascii=False))
        lineas = p224.contra_metas(res)
        print('\n'.join(lineas))
        sys.exit(1 if any(x.startswith('✗') for x in lineas) else 0)
    if '--armar' in a:
        print(armar(local, None if mutar == 'todas' else mutar))
        sys.exit(0)
    staging = '--staging' in a
    if not conn and not staging:
        sys.exit(__doc__)
    ejecutar = (lambda sql: correr_staging(sql)) if staging else (lambda sql: correr(conn, sql))
    if mutar is None:
        res, salida = ejecutar(armar(local))
        print(salida)
        sys.exit(0 if res and all(res.values()) else 1)
    malas = 0
    for nombre in (list(MUTACIONES) if mutar == 'todas' else [mutar]):
        res, salida = ejecutar(armar(local, nombre))
        caen = {k for k, v in res.items() if not v}
        faltan = MUTACIONES[nombre][1] - caen
        if not res:
            print(f'✗ {nombre}: la batería no corrió\n{salida[-1500:]}')
            malas += 1
        elif faltan:
            print(f'✗ {nombre}: NO cayeron {sorted(faltan)} (cayeron {sorted(caen)})')
            malas += 1
        else:
            print(f'✓ {nombre}: caen {len(caen)} ({", ".join(sorted(caen))})')
    sys.exit(1 if malas else 0)
