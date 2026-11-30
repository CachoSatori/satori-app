#!/usr/bin/env python3
"""
Arma y corre scripts/sql/209_pruebas.sql (facturas electrónicas históricas solo para costos): llena los marcadores con
la 209 (rota a propósito con --mutar), su vuelta atrás, la 209 como texto y las huellas de la 207, todo en una
transacción que termina en ROLLBACK.

  python3 scripts/sql/209_pruebas.py --armar [--local] [--mutar X] [--compacto]  # imprime el SQL armado (psql)
  python3 scripts/sql/209_pruebas.py --armar --staging                      # UN bloque DO: el resultado sale como ERROR JSON
  python3 scripts/sql/209_pruebas.py --armar --staging-aplicada             # ídem, para una base que YA tiene la 209 (00–53)
  python3 scripts/sql/209_pruebas.py --psql "<conexión>" [--local] [--mutar todas | X]   # corre con psql y dice si muerde
  python3 scripts/sql/209_pruebas.py --lista                                # mutaciones y casos que tienen que caer

--local: suma scripts/sql/207_preludio_local.sql (esquema REAL de staging/prod, R38) para un Postgres 16 armado con
  `HASTA=208 PGHOST=/tmp PGPORT=5499 PGUSER=pgv bash scripts/sql/local_armar_base.sh <base>` (con la 208 y SIN la 209).
--staging: para pegar en el SQL Editor de staging o en el conector: sin begin/rollback; todo va en `do $bat209$ … $bat209$`
  y termina con `raise exception` cuyo texto es el JSON {"ok", "fallas", "fallaron"}. El error deshace TODO.
--staging-aplicada: igual, para staging que YA tiene la 209 (casos 00–53: el 00 compara los 5 cuerpos con el archivo;
  la guarda y la vuelta atrás, 90/91, se corren ANTES de aplicar, R15).
Necesita la 208 y NO la 209 (salvo --staging-aplicada). Staging (ref hwiatgic…) o local. Nunca contra PROD (ref yiczgdti…).
"""
from __future__ import annotations
import hashlib, json, re, subprocess, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sql_compacto import compactar  # noqa: E402  (R37: respeta los cuerpos dollar-quoted)

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/209_fe_historico_costos.sql'
MIG207 = RAIZ / 'supabase/migrations/207_fe_cruce_bandeja.sql'
MIG208 = RAIZ / 'supabase/migrations/208_compras_f3_lineas_costos.sql'
ROLLBACK = RAIZ / 'scripts/sql/209_rollback.sql'
PRELUDIO = RAIZ / 'scripts/sql/207_preludio_local.sql'
BATERIA = RAIZ / 'scripts/sql/209_pruebas.sql'
REEMPLAZADAS = ('fe_conciliacion', 'fe_cruce_resolver', 'fe_pago_grupo_confirmar', 'inv_cola', 'inv_foto_confirmar')

# nombre → ([(archivo 'mig'|'rb', texto, reemplazo)], casos que tienen que caer)
MUTACIONES: dict[str, tuple[list[tuple[str, str, str]], set[str]]] = {
    'sin_corte_conciliacion': ([('mig', "       and coalesce(c.fecha_emision, c.recibido_en) >= v_corte\n", "")], {'10', '11', '12', '22'}),
    'corte_exclusivo': ([('mig', "       and coalesce(c.fecha_emision, c.recibido_en) >= v_corte\n",
                          "       and coalesce(c.fecha_emision, c.recibido_en) > v_corte\n")], {'12', '15'}),
    'corte_fijo': ([('mig', "  v_corte timestamptz := public.fe_corte_historico();   -- 209: el corte se lee UNA vez",
                     "  v_corte timestamptz := timestamptz '2026-11-29 00:00:00-06';   -- 209: el corte se lee UNA vez")], {'40'}),
    'resolver_borde_inclusivo': ([('mig', "  if coalesce(v_c.fecha_emision, v_c.recibido_en) < public.fe_corte_historico() then\n",
                                   "  if coalesce(v_c.fecha_emision, v_c.recibido_en) <= public.fe_corte_historico() then\n")], {'23'}),
    'grupo_borde_exclusivo': ([('mig', "       and coalesce(c.fecha_emision, c.recibido_en) >= public.fe_corte_historico()   -- 209: un histórico",
                                "       and coalesce(c.fecha_emision, c.recibido_en) > public.fe_corte_historico()   -- 209: un histórico")], {'24'}),
    'resolver_sin_guarda': ([('mig', "  if coalesce(v_c.fecha_emision, v_c.recibido_en) < public.fe_corte_historico() then\n",
                              "  if false then\n")], {'20'}),
    'grupo_sin_corte': ([('mig', "       and coalesce(c.fecha_emision, c.recibido_en) >= public.fe_corte_historico()   -- 209: un histórico no se agrupa en un pago\n",
                          "")], {'21'}),
    'nc_historica_a_revisar': ([('mig', "                when hr.hist then c1.tipo   -- 209: nota de una factura histórica: no se manda a revisar\n", "")],
                               {'14'}),
    'es_historico_inclusivo': ([('mig', "  select coalesce(p_fecha_emision, p_recibido_en) < public.fe_corte_historico();",
                                 "  select coalesce(p_fecha_emision, p_recibido_en) <= public.fe_corte_historico();")], {'31'}),
    'es_historico_sin_recepcion': ([('mig', "  select coalesce(p_fecha_emision, p_recibido_en) < public.fe_corte_historico();",
                                     "  select p_fecha_emision < public.fe_corte_historico();")], {'31'}),
    'corte_otro_valor': ([('mig', "values (true, timestamptz '2026-11-29 00:00:00-06');", "values (true, timestamptz '2026-11-30 00:00:00-06');")],
                         {'01'}),
    'ajustes_escribible': ([('mig', "grant select on table public.fe_ajustes to authenticated;",
                             "grant select, update on table public.fe_ajustes to authenticated;\n"
                             "create policy fe_ajustes_cambio on public.fe_ajustes for update to authenticated using (true) with check (true);")],
                           {'02'}),
    'sin_guarda': ([('mig', "  if to_regclass('public.fe_ajustes') is not null or to_regprocedure('public.fe_corte_historico()') is not null\n"
                            "     or to_regprocedure('public.fe_es_historico(timestamptz,timestamptz)') is not null then",
                     "  if false then")], {'91'}),
    'cola_sin_corte': ([('mig', "       and (r ->> 'estado' = 'recibo_sin_fe' or d.created_at >= v_corte)\n", "")], {'51'}),
    'cola_corte_exclusivo': ([('mig', "       and (r ->> 'estado' = 'recibo_sin_fe' or d.created_at >= v_corte)\n",
                               "       and (r ->> 'estado' = 'recibo_sin_fe' or d.created_at > v_corte)\n")], {'51'}),
    'cola_sin_excepcion': ([('mig', "       and (r ->> 'estado' = 'recibo_sin_fe' or d.created_at >= v_corte)\n",
                             "       and d.created_at >= v_corte\n")], {'51'}),
    # ronda 3 (dueño): la condición de estado invertida → el «recibo sin FE» viejo queda afuera y la «falta FE» vieja entra
    'cola_estado_invertido': ([('mig', "       and (r ->> 'estado' = 'recibo_sin_fe' or d.created_at >= v_corte)\n",
                                "       and (r ->> 'estado' <> 'recibo_sin_fe' or d.created_at >= v_corte)\n")], {'51'}),
    'foto_estado_invertido': ([('mig', "  if v_rec ->> 'estado' <> 'recibo_sin_fe'\n     and (select d.created_at",
                                "  if v_rec ->> 'estado' = 'recibo_sin_fe'\n     and (select d.created_at")], {'52', '53'}),
    'foto_sin_guarda': ([('mig', "  if v_rec ->> 'estado' <> 'recibo_sin_fe'\n     and (select d.created_at",
                          "  if false\n     and (select d.created_at")], {'52'}),
    'foto_sin_excepcion': ([('mig', "  if v_rec ->> 'estado' <> 'recibo_sin_fe'\n     and (select d.created_at",
                             "  if true\n     and (select d.created_at")], {'53'}),
    'foto_guarda_inclusiva': ([('mig', "     and (select d.created_at from public.documents d where d.id = p_document_id) < public.fe_corte_historico() then\n",
                                "     and (select d.created_at from public.documents d where d.id = p_document_id) <= public.fe_corte_historico() then\n")],
                              {'53'}),
    'rollback_deja_tabla': ([('rb', "drop table if exists public.fe_ajustes;\n", "")], {'90'}),
    'rollback_sin_cola': ([('rb', "\n-- 208 tal cual (inv_cola)\ncreate or replace function public.inv_cola(",
                            "\n-- 208 tal cual (inv_cola)\ncreate or replace function public._no_es_inv_cola(")], {'90'}),
    'rollback_sin_conciliacion': ([('rb', "\n-- 207 tal cual (fe_conciliacion)\ncreate or replace function public.fe_conciliacion(",
                                    "\n-- 207 tal cual (fe_conciliacion)\ncreate or replace function public._no_es_fe_conciliacion(")], {'90'}),
}


def huellas(cuerpo: str, nombres: tuple[str, ...] = REEMPLAZADAS) -> dict[str, str]:
    """md5 de cada cuerpo de función sin espacios: igual que md5(regexp_replace(prosrc, '\\s', '', 'g'))."""
    out: dict[str, str] = {}
    for m in re.finditer(r'create (?:or replace )?function public\.(\w+)\([\s\S]*?as \$function\$([\s\S]*?)\$function\$;', cuerpo):
        if m.group(1) in nombres:
            out[m.group(1)] = hashlib.md5(re.sub(r'\s', '', m.group(2)).encode()).hexdigest()
    if set(out) != set(nombres):
        raise SystemExit(f'faltan funciones: {sorted(set(nombres) - set(out))}')
    return out


def valores(h: dict[str, str]) -> str:
    return ', '.join(f"('{k}', '{v}')" for k, v in sorted(h.items()))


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
    if '$mig209$' in cuerpo or '$bat209$' in cuerpo:
        raise SystemExit('la 209 no puede contener $mig209$ ni $bat209$')
    sql = BATERIA.read_text()
    for marcador, n in (('-- @@preludio@@\n', 1), ('-- @@209@@\n', 1), ('-- @@209_rollback@@\n', 1), ('-- @@209_texto@@\n', 1),
                        ('@@H207@@', 1), ('-- @@fin@@\n', 1)):
        if sql.count(marcador) != n:
            raise SystemExit(f'el marcador {marcador.strip()} aparece {sql.count(marcador)} veces (tienen que ser {n})')
    sql = sql.replace('-- @@preludio@@\n', (PRELUDIO.read_text() + '\n') if local else '')
    sql = sql.replace('-- @@209_rollback@@\n', rb + '\n')
    sql = sql.replace('@@H207@@', valores(huellas(MIG207.read_text() + MIG208.read_text())))
    if not staging:
        sql = sql.replace('-- @@209@@\n', cuerpo + '\n')
        return sql.replace('-- @@209_texto@@\n', '$mig209$' + cuerpo + '$mig209$\n')
    if local or mutar:
        raise SystemExit('--staging va sin --local ni --mutar')
    # staging: la 209 va UNA vez, como texto en una tabla temporal, y se ejecuta desde ahí (mismo texto, mismas pruebas)
    carga = ("create temp table _t209 (k text primary key, v text) on commit drop;\n"
             "insert into _t209 values ('m209', $mig209$" + cuerpo + "$mig209$);\n")
    sql = sql.replace('-- @@209@@\n', carga + "do $x209$ begin execute (select v from _t209 where k = 'm209'); end $x209$;\n")
    sql = sql.replace('-- @@209_texto@@\n', "(select v from _t209 where k = 'm209')\n")
    cabeza, _cola = sql.split('-- @@fin@@\n')
    return envolver(cabeza)


def envolver(cabeza: str) -> str:
    """UN bloque DO: el EXECUTE corre las sentencias en orden y el raise final (el JSON) deshace todo."""
    if 'begin;\n' not in cabeza:
        raise SystemExit('falta el begin; de la batería')
    cabeza = cabeza.replace('begin;\n', '', 1)
    if '$bat209$' in cabeza or '$cuerpo209$' in cabeza:
        raise SystemExit('la batería no puede contener $bat209$ ni $cuerpo209$')
    fin = ("do $fin209$ begin raise exception '%', (select json_build_object(\n"
           "  'bateria', '209', 'ok', (select count(*) from _r209 where ok), 'fallas', (select count(*) from _r209 where ok is not true),\n"
           "  'fallaron', (select json_agg(json_build_array(left(caso, 2), left(coalesce(detalle, ''), 200)) order by n) from _r209 where ok is not true))::text);\n"
           "end $fin209$;\n")
    return 'do $bat209$ begin execute $cuerpo209$' + compactar(cabeza + fin) + '$cuerpo209$; end $bat209$;\n'


def armar_aplicada(cuerpo: str) -> str:
    """Staging CON la 209 ya aplicada: casos 01–53, sin la guarda ni la vuelta atrás (91/90, ya corridas antes de aplicar,
    R15), y con el caso 00: los 5 cuerpos en la base son los del archivo de la 209 (md5 sin espacios)."""
    sql = BATERIA.read_text()
    caso00 = ("insert into _r209 (caso, ok, detalle)\n"
              "select '00 staging tiene la 209 tal cual: los 5 cuerpos reemplazados = los del archivo (md5 sin espacios)',\n"
              "       count(*) = 5 and bool_and(md5(regexp_replace(p.prosrc, '\\s', '', 'g')) = x.h),\n"
              "       string_agg(x.f || case when md5(regexp_replace(p.prosrc, '\\s', '', 'g')) = x.h then '' else ' DISTINTA' end, ', ' order by x.f)\n"
              f"  from (values {valores(huellas(cuerpo))}) x(f, h)\n"
              "  left join pg_proc p on p.proname = x.f and p.pronamespace = 'public'::regnamespace;\n")
    if sql.count('-- @@209@@\n') != 1 or sql.count('-- ═══ I. Guarda') != 1:
        raise SystemExit('faltan marcadores para --staging-aplicada')
    sql = sql.replace('-- @@preludio@@\n', '').replace('-- @@209@@\n', caso00)
    cabeza = sql[:sql.index('-- ═══ I. Guarda')]
    return envolver(cabeza)


def resultado(salida: str) -> dict | None:
    m = re.search(r'\{"bateria".*\}', salida) or re.search(r'\{"ok".*\}', salida)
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
