#!/usr/bin/env python3
"""
Corre scripts/sql/221_pruebas.sql (DESCUENTO_SIN_RESPALDO con el descuento del PoS como fuente): llena los marcadores
con el cuerpo de la 221 y el de su rollback, todo dentro de una transacción que termina en ROLLBACK, y sale 1 si algún
caso falla o no hay resultado.

  python3 scripts/sql/221_pruebas.py --local "host=/tmp port=5499 user=pgv dbname=X" [--semilla-local]
                                                         # Postgres 16 local armado con local_armar_base.sh (con la 184, sin la 221)
  python3 scripts/sql/221_pruebas.py ... --mutar todas   # cada mutación tiene que hacer caer sus casos
  python3 scripts/sql/221_pruebas.py --armar [--mutar X] # solo imprime el SQL armado (no conecta a nada)
  python3 scripts/sql/221_pruebas.py --armar-p2          # P2 local: volumen ficticio, antes/después (221_p2_local.sql)
  python3 scripts/sql/221_pruebas.py --staging [--mutar todas]   # la batería en STAGING por la Management API (ROLLBACK)
  python3 scripts/sql/221_pruebas.py --staging-p2                # P2 en STAGING con datos reales (221_p2_staging.sql)

--semilla-local: crea, DENTRO de la transacción descartada, un owner ficticio (la base local no trae usuarios).
La batería escribe datos ficticios en tablas: en staging la herramienta de SQL lo cancela, así que corre en local o en la
sesión de CC del dueño (Management API, ref de staging fijo, ROLLBACK; PASE-221 §4).
"""
from __future__ import annotations
import json, os, re, subprocess, sys, urllib.error, urllib.request
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
REF_STAGING = 'hwiatgicyyqyezqwldia'   # SOLO staging (regla 7): el ref está fijo, no se pasa por argumento
MIG = RAIZ / 'supabase/migrations/221_club_descuento_pos.sql'
ROLLBACK = RAIZ / 'scripts/sql/221_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/221_pruebas.sql'
SEMILLA = """
insert into auth.users (id, raw_user_meta_data) values ('00000000-0000-4000-8221-0000000000aa', '{"full_name":"Owner Ficticio"}');
update public.profiles set role = 'owner', is_active = true where id = '00000000-0000-4000-8221-0000000000aa';
"""

# Una mutación cambia el md5 final: se apagan las guardas de md5 de la migración (las del final de cada bloque y la de la
# verificación) y el rollback se saltea (su propia guarda lo frenaría), así que además de los casos propios caen el 01 y el 16.
SIN_GUARDAS = (("  if md5(pg_get_functiondef(v_fn)) <> 'd0ba453f07456802acfb77ab77f1d806' then", "  if false then"),
               ("  if md5(pg_get_functiondef('public.club_excepciones__nucleo(date,date,text,text)'::regprocedure)) <> 'd0ba453f07456802acfb77ab77f1d806'\n"
                "     or md5(pg_get_functiondef('public.club_reporte_descuentos__nucleo(date,date,text)'::regprocedure)) <> '6e7a0f244c9d6d7ea6aed4247073c540' then",
                "  if false then"))

# nombre → (texto de la 221, reemplazo, casos que tienen que caer[, veces que está el ancla])
MUTACIONES: dict[str, tuple] = {
    # el cupón deja de respaldar: F7 sale
    'sin_cupon': ("       and not exists (select 1 from mv m where m.cupon_id is not null and t.id = any(m.ticket_ids))    -- cupón\n",
                  "", {'02', '07', '11'}),
    # el marcador con % deja de respaldar: F5 sale
    'sin_marcador_pct': ("       and (k.pcts is null or not exists (select 1 from unnest(k.pcts) z(p)                            -- marcador con %\n"
                         "                                            where abs(100 * x.descuento_crc / (n.neto + x.descuento_crc) - z.p) <= 1.5))),",
                         "       and true),", {'02', '07', '11'}),
    # el marcador sin % deja de respaldar: F4 sale
    'sin_marcador_total': ("       and not coalesce(k.total, false)                                                                -- marcador sin %\n",
                           "", {'02', '07', '11'}),
    # el % de la factura sobre el neto (sin sumar el descuento): F5 (15 %) deja de coincidir con su marcador
    'pct_sobre_neto': ("where abs(100 * x.descuento_crc / (n.neto + x.descuento_crc) - z.p) <= 1.5",
                       "where abs(100 * x.descuento_crc / n.neto - z.p) <= 1.5", {'02', '07', '11'}),
    # el monto vuelve a ser la estimación por línea, no el del PoS
    'monto_estimado': ("'descuento_crc', round(k.d, 2), 'descuento_fuente'", "'descuento_crc', coalesce(e.est, 0), 'descuento_fuente'",
                       {'06', '11'}),
    # vuelve a hacer falta el descuento registrado... al revés: sin exigir descuento_crc > 0, F9 (d = 0) sale
    'sin_exigir_descuento': ("     where t.estado = 'C' and x.descuento_crc > 0 and n.neto + x.descuento_crc > 0",
                             "     where t.estado = 'C' and n.neto + x.descuento_crc > 0", {'02'}),
    # las anuladas también
    'con_anuladas': ("     where t.estado = 'C' and x.descuento_crc > 0", "     where t.estado in ('C', 'X') and x.descuento_crc > 0", {'02'}),
    # «a la cuenta» sin tolerancia: nada es parejo
    'parejo_sin_tolerancia': ("bool_and(abs(c.lpct - d.pct) <= 1) as parejo", "bool_and(abs(c.lpct - d.pct) < 0) as parejo",
                              {'03', '04', '08'}),
    # el reparto de una factura no pareja deja de escalar al monto del PoS (queda en lo estimado)
    'reparto_sin_escalar': ("round(d.d * sum(c.est) / nullif(sum(sum(c.est)) over (partition by c.tid), 0), 2) as m",
                            "sum(c.est) as m", {'06', '10', '11'}),
    # sin líneas estimables, la factura no sale (join en vez de left join al lateral)
    'solo_con_lineas': ("                  group by g.tid) rp on rp.tid = k.tid\n",
                        "                  group by g.tid) rp on rp.tid = k.tid\n     where e.est is not null\n",
                        {'02', '09', '10', '11'}),
    # el reporte vuelve a sumar las líneas estimadas, no el reparto del PoS
    'reporte_lineas': ("cross join lateral jsonb_array_elements(e.detalle->'reparto') l(v)",
                       "cross join lateral jsonb_array_elements(e.detalle->'lineas_sin_respaldo') l(v)", {'10', '11', '15'}),
    # el mes en UTC, no en hora de Costa Rica
    'mes_en_utc': ("    select to_char(e.fecha at time zone 'America/Costa_Rica', 'YYYY-MM'),\n           coalesce(l.v",
                   "    select to_char(e.fecha, 'YYYY-MM'),\n           coalesce(l.v", {'10', '13'}),
    # sin el corte lc_excepciones_desde: K3 y K5 (antes del corte) salen
    'sin_corte_lc': ("       and (v_cfg.lc_excepciones_desde is null or t.f >= v_cfg.lc_excepciones_desde::timestamp at time zone 'America/Costa_Rica')\n",
                     "", {'17'}),
    # la tolerancia del marcador con % pasa de ±1,5 a ±5: K1 (18 % con MK15) queda respaldada
    'tolerancia_5': ("where abs(100 * x.descuento_crc / (n.neto + x.descuento_crc) - z.p) <= 1.5",
                     "where abs(100 * x.descuento_crc / (n.neto + x.descuento_crc) - z.p) <= 5", {'18'}),
    # el pax vuelve al neto: K6 baja a 7,5 % y sale sin clasificar
    'pax_en_neto': ("                           where l.ticket_id = t.id and not coalesce(l.es_pax, false)) n",
                    "                           where l.ticket_id = t.id) n", {'19'}),
    # las cortesías cuentan como línea
    'con_cortesias': ("     where l.cantidad > 0 and l.monto >= 0 and not l.es_cortesia and not l.es_pax and l.codigo_producto is not null),",
                      "     where l.cantidad > 0 and l.monto >= 0 and not l.es_pax and l.codigo_producto is not null),", {'08'}),
}


def _sacar_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def cuerpo(mutar: str | None) -> str:
    mig = MIG.read_text(encoding='utf-8')
    if mutar:
        viejo, nuevo = MUTACIONES[mutar][:2]
        veces = MUTACIONES[mutar][3] if len(MUTACIONES[mutar]) > 3 else 1
        if mig.count(viejo) != veces:
            sys.exit(f'mutación {mutar}: el ancla no está (o está repetida) en la 221')
        mig = mig.replace(viejo, nuevo)
        for v, n in SIN_GUARDAS:
            if mig.count(v) != 1:
                sys.exit('una guarda de md5 no está en la 221')
            mig = mig.replace(v, n)
    return _sacar_beg_com(mig)


def cuerpo_rollback(mutar: str | None) -> str:
    if mutar:
        return '-- (rollback salteado: la función mutada no es la de la 221)'
    return _sacar_beg_com(ROLLBACK.read_text(encoding='utf-8')).replace(
        "delete from supabase_migrations.schema_migrations where version = '221';",
        "-- (batería: sin fila 221 que borrar)")


def armar(mutar: str | None, semilla: bool = False) -> str:
    sql = BATERIA.read_text(encoding='utf-8')
    for marca, fn in (('@@221@@', cuerpo), ('@@221R@@', cuerpo_rollback)):
        sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: fn(mutar), sql)
        if n != 1:
            sys.exit(f'221_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    if semilla:
        sql = sql.replace('\nbegin;\n', '\nbegin;\n' + SEMILLA, 1)
    return sql


def api_staging(sql: str) -> tuple[int, str]:
    """Management API sobre el ref FIJO de staging. Token: el proxy de la sesión o SUPABASE_ACCESS_TOKEN (nunca se imprime)."""
    req = urllib.request.Request(f'https://api.supabase.com/v1/projects/{REF_STAGING}/database/query', method='POST',
                                 data=json.dumps({'query': sql}).encode(),
                                 headers={'Authorization': f"Bearer {os.environ.get('SUPABASE_ACCESS_TOKEN', 'x')}",
                                          'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            return r.status, r.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()


def correr_staging(sql: str) -> list[dict]:
    cod, txt = api_staging(sql)
    if cod >= 300:
        m = re.search(r'221-FALLAN: ([0-9a-z,]+)', txt)
        if m:
            return [{'caso': c, 'ok': False} for c in m.group(1).split(',')]
        sys.exit(f'ERROR {cod}: {txt[:800]}')
    res = json.loads(txt)
    casos = res[0].get('json_agg') if isinstance(res, list) and res else None
    if isinstance(casos, str):
        casos = json.loads(casos)
    if not isinstance(casos, list) or not casos:
        sys.exit(f'SIN RESULTADO: {txt[:400]}')
    return casos


def correr(sql: str, local: str) -> list[dict]:
    p = subprocess.run(['psql', local, '-X', '-Atq', '-v', 'ON_ERROR_STOP=1'], input=sql, capture_output=True, text=True)
    for l in p.stderr.splitlines():
        if '221 FALLA' in l or '221 RESUMEN' in l:
            print('   ', l.split('WARNING:  ')[-1].split('NOTICE:  ')[-1][:300])
    if p.returncode != 0:
        m = re.search(r'221-FALLAN: ([0-9a-z,]+)', p.stderr)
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
    if '--staging-p2' in args:   # P2 en staging con datos reales, en una transacción descartada
        sql, n = re.subn(r'(?m)^-- @@221@@$', lambda _: cuerpo(None), (RAIZ / 'scripts/sql/221_p2_staging.sql').read_text(encoding='utf-8'))
        if n != 1:
            sys.exit('221_p2_staging.sql: falta el marcador «-- @@221@@»')
        cod, txt = api_staging(sql)
        print(txt if cod < 300 else f'ERROR {cod}: {txt[:800]}')
        sys.exit(0 if cod < 300 else 1)
    if '--armar-p2' in args:   # P2 local: el SQL de volumen con la 221 pegada (scripts/sql/221_p2_local.sql)
        sql, n = re.subn(r'(?m)^-- @@221@@$', lambda _: cuerpo(None), (RAIZ / 'scripts/sql/221_p2_local.sql').read_text(encoding='utf-8'))
        if n != 1:
            sys.exit('221_p2_local.sql: falta el marcador «-- @@221@@»')
        print(sql)
        return
    if '--armar' in args:
        print(armar(None if mutar == 'todas' else mutar, semilla))
        return
    staging = '--staging' in args
    if not staging and '--local' not in args:
        sys.exit('falta --local "<conexión>" o --staging (la batería escribe datos ficticios y termina en ROLLBACK)')
    local = args[args.index('--local') + 1] if not staging else ''
    ejecutar = (lambda sql: correr_staging(sql)) if staging else (lambda sql: correr(sql, local))
    if mutar:
        malas = []
        for nombre in (MUTACIONES if mutar == 'todas' else [mutar]):
            caen = {c['caso'].split(' ')[0] for c in ejecutar(armar(nombre, semilla)) if not c['ok']}
            esperadas = MUTACIONES[nombre][2]
            print(f"{'muerde' if esperadas <= caen else 'NO MUERDE'} {nombre}: caen {sorted(caen)} (esperadas {sorted(esperadas)})")
            if not esperadas <= caen:
                malas.append(nombre)
        sys.exit(1 if malas else 0)
    casos = ejecutar(armar(None, semilla))
    for c in casos:
        print(('ok   ' if c['ok'] else 'FALLA ') + c['caso'] + (f" · {c['detalle']}" if c.get('detalle') else ''))
    caen = [c for c in casos if not c['ok']]
    print(f'── {len(casos)} casos · {len(casos) - len(caen)} ok')
    sys.exit(1 if caen else 0)


if __name__ == '__main__':
    main()
