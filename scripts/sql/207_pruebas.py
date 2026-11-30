#!/usr/bin/env python3
"""
Arma y corre scripts/sql/207_pruebas.sql (compras F2, cruce factura electrónica ↔ Bandeja ↔ pago): llena los marcadores
con la 207 (rota a propósito con --mutar), su vuelta atrás y la 207 como texto, todo en una transacción que termina en
ROLLBACK.

  python3 scripts/sql/207_pruebas.py --armar [--local] [--mutar X] [--compacto]  # imprime el SQL armado (psql)
  python3 scripts/sql/207_pruebas.py --armar --staging                      # UN bloque DO: el resultado sale como ERROR JSON
  python3 scripts/sql/207_pruebas.py --armar --staging-aplicada             # ídem, para una base que YA tiene la 207
  python3 scripts/sql/207_pruebas.py --psql "<conexión>" [--local] [--mutar todas | X]   # corre con psql y dice si muerde
  python3 scripts/sql/207_pruebas.py --lista                                # mutaciones y casos que tienen que caer

--local: suma scripts/sql/207_preludio_local.sql (privilegios por defecto como Supabase y el esquema REAL de staging/prod:
  cash_movements.status TEXT + CHECK, sin enum movement_status, moneda `currency`; R38) para un Postgres 16 armado con
  `PGHOST=/tmp PGPORT=5499 PGUSER=pgv bash scripts/sql/local_armar_base.sh <base>`.
--compacto: el SQL armado completo, compactado con sql_compacto (R37: respeta los cuerpos; lo cuida compacto.test.ts).
--staging: para pegar en el SQL Editor de staging o en el conector (que no confirma escrituras): sin begin/rollback; todo
  va en `do $bat207$ … $bat207$` y termina con `raise exception` cuyo texto es el JSON {"ok", "fallas", "fallaron"}. El
  error deshace TODO (no queda nada en staging). Compactado con sql_compacto (R37: respeta los cuerpos).
--staging-aplicada: igual, para una base que YA tiene la 207 (casos 00–37: el 00 compara los 9 cuerpos con el archivo; la
  vuelta atrás y la guarda, 90/91, se corren antes de aplicar, R15).
Necesita la 201 y NO la 207 (salvo --staging-aplicada). Corre en staging (ref hwiatgic…) o local. Nunca contra PROD (ref yiczgdti…).
"""
from __future__ import annotations
import hashlib, json, re, subprocess, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sql_compacto import compactar  # noqa: E402  (R37: respeta los cuerpos dollar-quoted)

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/207_fe_cruce_bandeja.sql'
ROLLBACK = RAIZ / 'scripts/sql/207_rollback.sql'
PRELUDIO = RAIZ / 'scripts/sql/207_preludio_local.sql'
BATERIA = RAIZ / 'scripts/sql/207_pruebas.sql'

# nombre → ([(archivo 'mig'|'rb', texto, reemplazo)], casos que tienen que caer)
MUTACIONES: dict[str, tuple[list[tuple[str, str, str]], set[str]]] = {
    'sin_margen': ([('mig', "             and abs(d2.total - f.esperado) <= f.margen\n", "")], {'06'}),
    'sin_ventana': ([('mig', "             and d2.f_rec between f.f_em - f.v_antes and f.f_em + f.v_despues\n", "")], {'07'}),
    'sin_moneda': ([('mig', "             and d2.moneda = f.moneda and d2.total is not null\n", "             and d2.total is not null\n")], {'08'}),
    'sin_fallback_proveedor': ([('mig', "           coalesce(d1.ced_foto,\n                    (select min(ep.cedula) from public.fe_emisor_proveedor ep\n"
                                          "                      where ep.supplier_id = d1.dsup and ep.activo having count(*) = 1)) as cedula,\n",
                                 "           d1.ced_foto as cedula,\n")], {'09'}),
    'elige_entre_varios': ([('mig', "      join ccn on ccn.cid = cand.cid and ccn.n = 1\n", "      join ccn on ccn.cid = cand.cid and ccn.n >= 1\n")], {'10'}),
    'sin_mutuo': ([('mig', "      join dcn on dcn.document_id = cand.document_id and dcn.idx = cand.idx and dcn.n = 1\n",
                    "      join dcn on dcn.document_id = cand.document_id and dcn.idx = cand.idx and dcn.n >= 1\n")], {'11'}),
    'ignora_manual': ([('mig', "               when j.m_cid is not null then case when abs(j.m_d_total - f.esperado) <= f.margen then 'conciliada' else 'montos_distintos' end\n",
                        "               when false then null\n")], {'22'}),
    'descartar_sin_nota': ([('mig', "    if v_nota is null then\n      raise exception 'Para descartar", "    if false then\n      raise exception 'Para descartar")], {'24'}),
    'cajero_resuelve': ([('mig', "  select case when auth.uid() is not null and (select public.get_my_role())::text in ('owner', 'contador', 'manager')",
                          "  select case when auth.uid() is not null and (select public.get_my_role())::text in ('owner', 'contador', 'manager', 'cajero')")],
                        {'01'}),   # el 22 no cae: _fe_puede_local también frena al cajero (defensa doble)
    'manager_otro_local': ([('mig', "           when 'manager' then p_local is not null and public.puede_ver_local(p_local)",
                             "           when 'manager' then true")], {'22'}),   # en las funciones que escriben
    'manager_ve_todo': ([('mig', "  v_todos := v_rol in ('owner', 'contador');", "  v_todos := v_rol in ('owner', 'contador', 'manager');")], {'02', '35'}),
    'otro_local_elegible': ([('mig', "       and (select m.location_id from public.cash_movements m where m.id = v_doc.linked_movement_id) is distinct from v_el then",
                              "       and false then")], {'38'}),
    'clave_doble_espera': ([('mig', "               when j.kn_n > 1 then 'para_revisar'\n", "               when j.kn_n > 1 then 'espera_recepcion'\n")], {'39'}),
    'grupo_otro_local': ([('mig', "       and coalesce(case when k.clase = 'otro_local' then k.location_destino end, c.location_id) = v_m.location_id\n", "")], {'40'}),
    'grupo_ya_pagada': ([('mig', "              where (c ->> 'id')::uuid = any (v_ids) and c ->> 'pago_via' = 'recepcion') then",
                          "              where false) then")], {'41'}),
    'sin_nc': ([('mig', "           coalesce(c1.total, 0) + coalesce(aj.ajuste, 0) as esperado,", "           coalesce(c1.total, 0) as esperado,")], {'14'}),
    'sin_anulada': ([('mig', "                when coalesce(aj.n_nc, 0) > 0\n", "                when false\n")], {'15'}),
    'nc_posterior_siempre_no': ([('mig', "             'pagada_con_nc_posterior', coalesce(fe2.nc_ultima is not null\n",
                                  "             'pagada_con_nc_posterior', coalesce(false and fe2.nc_ultima is not null\n")], {'16'}),
    'sin_refacturacion': ([('mig', "               when j.rf_hay then 'para_revisar'\n", "               when false then 'para_revisar'\n")], {'17'}),
    'un_documento_por_foto': ([('mig', "             case when jsonb_typeof(d.raw_json -> 'documentos') = 'array' then d.raw_json -> 'documentos'\n",
                                "             case when false then d.raw_json -> 'documentos'\n")], {'18'}),
    'huerfano_vigente': ([('mig', "     where (d.estado = 'nuevo' or (d.estado = 'procesado' and d.linked_movement_id is not null))\n       and d.created_at",
                           "     where d.estado <> 'descartado'\n       and d.created_at")], {'19'}),
    'rechazada_cruza': ([('mig', "                when c1.hacienda = 'rechazado' then 'rechazada_hacienda'\n                when c1.estado_parseo <> 'ok' then 'para_revisar'\n                when coalesce(aj.n_nc",
                          "                when false then 'rechazada_hacienda'\n                when c1.estado_parseo <> 'ok' then 'para_revisar'\n                when coalesce(aj.n_nc")], {'20'}),
    'revisar_cruza': ([('mig', "                when c1.estado_parseo <> 'ok' then 'para_revisar'\n                when coalesce(aj.n_nc",
                        "                when false then 'para_revisar'\n                when coalesce(aj.n_nc")], {'21'}),
    'personal_en_pl': ([('mig', "   and coalesce(k.clase, 'normal') in ('normal', 'otro_local');", "   and true;")], {'26'}),
    'manager_reclasifica': ([('mig', "  if v_rol is null or v_rol not in ('owner', 'contador') then\n    raise exception 'Solo el owner y el contador reclasifican",
                              "  if v_rol is null then\n    raise exception 'Solo el owner y el contador reclasifican")], {'26'}),
    'otro_local_no_mueve': ([('mig', "           coalesce(case when k.clase = 'otro_local' then k.location_destino end, c.location_id) as el,",
                              "           c.location_id as el,")], {'27'}),
    'grupo_sin_suma': ([('mig', "  if v_pago is null or abs(abs(v_pago) - v_suma) > v_marg then", "  if v_pago is null then")], {'30'}),
    'grupo_otro_proveedor': ([('mig', " and ep.activo and ep.supplier_id = v_m.supplier_id\n", " and ep.activo\n")], {'30'}),
    'grupo_toca_pago': ([('mig', "  return jsonb_build_object('resultado', 'confirmado',",
                          "  update public.cash_movements set status = 'aprobado' where id = p_movimiento;\n  return jsonb_build_object('resultado', 'confirmado',")],
                        {'31', '32'}),
    'manager_avisos_siempre': ([('mig', "           'avisos_locales', case when v_todos then to_jsonb(array['*'])",
                                 "           'avisos_locales', case when true then to_jsonb(array['*'])")], {'35'}),
    'sin_revoke_tablas': ([('mig', "revoke all on table public.fe_emisor_proveedor, public.proveedor_compras_config, public.compras_avisos_local,\n                    public.fe_cruces, public.fe_clasificaciones, public.fe_pago_grupos from public, anon, authenticated;\n", "")],
                          {'01', '33'}),
    'hoy_utc': ([('mig', "  v_hoy   date := (now() at time zone 'America/Costa_Rica')::date;", "  v_hoy   date := (now() at time zone 'UTC')::date + 1;")],
                {'36'}),
    'cruce_traba_borrado': ([('mig', "  constraint fe_cruces_descartar_chk check",
                              "  constraint fe_cruces_elegir_chk check ((decision = 'elegir') = (document_id is not null) or not vigente),\n  constraint fe_cruces_descartar_chk check")],
                            {'37'}),
    'rechazado_cuenta_como_pago': ([('mig', "    select fe.*, case when dd.pstatus is distinct from 'rechazado' then dd.mov end as d_mov,",
                                     "    select fe.*, dd.mov as d_mov,")], {'42'}),
    'rollback_deja_tabla': ([('rb', "drop table if exists public.fe_cruces;\n", "")], {'90'}),
    'rollback_deja_funcion': ([('rb', "drop function if exists public.fe_conciliacion(text, integer);\n", "")], {'90'}),
    'sin_guarda': ([('mig', "    if to_regclass(o) is not null then\n      raise exception '207: % ya existe: se para sin tocar nada', o;",
                     "    if false then\n      raise exception '207: % ya existe: se para sin tocar nada', o;"),
                    ('mig', "    if to_regprocedure(o) is not null then\n      raise exception '207: % ya existe: se para sin tocar nada', o;",
                     "    if false then\n      raise exception '207: % ya existe: se para sin tocar nada', o;")], {'91'}),
}


def huellas(cuerpo: str) -> dict[str, str]:
    """md5 de cada cuerpo de función de la 207 sin espacios: igual que md5(regexp_replace(prosrc, '\\s', '', 'g'))."""
    out: dict[str, str] = {}
    for m in re.finditer(r'create function public\.(\w+)\([\s\S]*?as \$function\$([\s\S]*?)\$function\$;', cuerpo):
        out[m.group(1)] = hashlib.md5(re.sub(r'\s', '', m.group(2)).encode()).hexdigest()
    if len(out) != 9:
        raise SystemExit(f'la 207 tiene que tener 9 funciones (encontré {len(out)})')
    return out


def reemplazar(cuerpo: str, viejo: str, nuevo: str, nombre: str) -> str:
    if cuerpo.count(viejo) != 1:
        raise SystemExit(f'mutación {nombre}: el texto aparece {cuerpo.count(viejo)} veces (tiene que ser 1)')
    return cuerpo.replace(viejo, nuevo)


def textos(mutar: str | None) -> tuple[str, str]:
    cuerpo, rb = MIG.read_text(), ROLLBACK.read_text()
    if mutar:
        for donde, viejo, nuevo in MUTACIONES[mutar][0]:
            if donde == 'mig':
                cuerpo = reemplazar(cuerpo, viejo, nuevo, mutar)
            else:
                rb = reemplazar(rb, viejo, nuevo, mutar)
    return cuerpo, rb


def armar(mutar: str | None = None, local: bool = False, staging: bool = False, aplicada: bool = False) -> str:
    cuerpo, rb = textos(mutar)
    if aplicada:
        return armar_aplicada(cuerpo)
    if '$mig207$' in cuerpo or '$bat207$' in cuerpo:
        raise SystemExit('la 207 no puede contener $mig207$ ni $bat207$')
    sql = BATERIA.read_text()
    for marcador, n in (('-- @@preludio@@\n', 1), ('-- @@207@@\n', 1), ('-- @@207_rollback@@\n', 1), ('-- @@207_texto@@\n', 2), ('-- @@fin@@\n', 1)):
        if sql.count(marcador) != n:
            raise SystemExit(f'el marcador {marcador.strip()} aparece {sql.count(marcador)} veces (tienen que ser {n})')
    sql = sql.replace('-- @@preludio@@\n', (PRELUDIO.read_text() + '\n') if local else '')
    sql = sql.replace('-- @@207_rollback@@\n', rb + '\n')
    if not staging:
        sql = sql.replace('-- @@207@@\n', cuerpo + '\n')
        return sql.replace('-- @@207_texto@@\n', '$mig207$' + cuerpo + '$mig207$\n')
    # staging: la 207 va UNA vez, como texto en una tabla temporal, y se ejecuta desde ahí (mismo texto, mismas pruebas)
    carga = ("create temp table _t207 (k text primary key, v text) on commit drop;\n"
             "insert into _t207 values ('m207', $mig207$" + cuerpo + "$mig207$);\n")
    sql = sql.replace('-- @@207@@\n', carga + "do $x207$ begin execute (select v from _t207 where k = 'm207'); end $x207$;\n")
    sql = sql.replace('-- @@207_texto@@\n', "(select v from _t207 where k = 'm207')\n")
    if local or mutar:
        raise SystemExit('--staging va sin --local ni --mutar')
    cabeza, _cola = sql.split('-- @@fin@@\n')
    return envolver(cabeza)


def envolver(cabeza: str) -> str:
    """UN bloque DO: el EXECUTE corre las sentencias en orden y el raise final (el JSON) deshace todo."""
    if 'begin;\n' not in cabeza:
        raise SystemExit('falta el begin; de la batería')
    cabeza = cabeza.replace('begin;\n', '', 1)
    if '$bat207$' in cabeza or '$cuerpo207$' in cabeza:
        raise SystemExit('la batería no puede contener $bat207$ ni $cuerpo207$')
    fin = ("do $fin207$ begin raise exception '%', (select json_build_object(\n"
           "  'bateria', '207', 'ok', (select count(*) from _r207 where ok), 'fallas', (select count(*) from _r207 where ok is not true),\n"
           "  'fallaron', (select json_agg(json_build_array(left(caso, 2), left(coalesce(detalle, ''), 200)) order by n) from _r207 where ok is not true))::text);\n"
           "end $fin207$;\n")
    return 'do $bat207$ begin execute $cuerpo207$' + compactar(cabeza + fin) + '$cuerpo207$; end $bat207$;\n'


def armar_aplicada(cuerpo: str) -> str:
    """Staging CON la 207 ya aplicada: mismos casos 01–37, sin la vuelta atrás ni la guarda (90/91, ya corridas antes de
    aplicar, R15), y con el caso 00: los 9 cuerpos en la base son los del archivo (md5 sin espacios)."""
    sql = BATERIA.read_text()
    h = huellas(cuerpo)
    valores = ', '.join(f"('{k}', '{v}')" for k, v in sorted(h.items()))
    caso00 = ("insert into _r207 (caso, ok, detalle)\n"
              "select '00 staging tiene la 207 tal cual: los 9 cuerpos de función = los del archivo (md5 sin espacios)',\n"
              "       count(*) = 9 and bool_and(md5(regexp_replace(p.prosrc, '\\s', '', 'g')) = x.h),\n"
              "       string_agg(x.f || case when md5(regexp_replace(p.prosrc, '\\s', '', 'g')) = x.h then '' else ' DISTINTA' end, ', ' order by x.f)\n"
              f"  from (values {valores}) x(f, h)\n"
              "  left join pg_proc p on p.proname = x.f and p.pronamespace = 'public'::regnamespace;\n")
    if sql.count('-- @@207@@\n') != 1 or sql.count('-- ═══ J. Vuelta atrás') != 1:
        raise SystemExit('faltan marcadores para --staging-aplicada')
    sql = sql.replace('-- @@preludio@@\n', '').replace('-- @@207@@\n', caso00)
    cabeza = sql[:sql.index('-- ═══ J. Vuelta atrás')]
    return envolver(cabeza)


def resultado(salida: str) -> dict | None:
    m = re.search(r'\{"ok".*\}', salida) or re.search(r'\{"bateria".*\}', salida)
    return json.loads(m.group(0)) if m else None


def main(argv: list[str]) -> int:
    mutar = argv[argv.index('--mutar') + 1] if '--mutar' in argv else None
    local = '--local' in argv
    if '--lista' in argv:
        for k, (_, caen) in MUTACIONES.items():
            print(k, '→', ', '.join(sorted(caen)))
        return 0
    if '--armar' in argv:
        sql = armar(None if mutar == 'todas' else mutar, local, '--staging' in argv, '--staging-aplicada' in argv)
        print(compactar(sql) if '--compacto' in argv and '--staging' not in argv and '--staging-aplicada' not in argv else sql)
        return 0
    if '--psql' not in argv:
        print(__doc__)
        return 2
    con = argv[argv.index('--psql') + 1]
    if 'yiczgdti' in con:
        sys.exit('NUNCA contra PROD')
    nombres: list[str | None] = [None, *MUTACIONES] if mutar == 'todas' else ([mutar] if mutar else [None])
    malo = 0
    for n in nombres:
        out = subprocess.run(['psql', con, '-X', '-At', '-v', 'ON_ERROR_STOP=1'], input=armar(n, local), text=True, capture_output=True)
        r = resultado(out.stdout + out.stderr)
        if r is None:
            err = [l for l in (out.stdout + out.stderr).splitlines() if 'ERROR' in l][:2]
            print(f"{n or 'sin mutar'}: ERROR, la batería no terminó ({' | '.join(e[:240] for e in err) if err else 'sin salida'})")
            malo = 1
            continue
        caidos = {f[0] for f in (r.get('fallaron') or [])}
        if n is None:
            print(f"sin mutar: ok={r['ok']} fallas={r['fallas']}" + (f" {r['fallaron']}" if r['fallas'] else ''))
            malo |= r['fallas'] != 0
        else:
            esperados = MUTACIONES[n][1]
            muerde = bool(esperados) and esperados <= caidos
            print(f"{n}: caen {sorted(caidos)} (esperados {sorted(esperados)}) → {'MUERDE' if muerde else 'NO MUERDE'}")
            malo |= not muerde
    return 1 if malo else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
