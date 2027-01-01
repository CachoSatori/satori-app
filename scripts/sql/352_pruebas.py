#!/usr/bin/env python3
"""
Batería de la 352 (códigos por vigencia y tasting). Mismo contrato que scripts/ci/bateria_pr.py:
  352_pruebas.py --armar [--local] [--mutar X]   imprime el SQL (una transacción que termina en ROLLBACK)
  352_pruebas.py --armar --staging               lo mismo para el conector: más corto, sin la vuelta atrás (misma huella que en local)
  352_pruebas.py --paridad                       nov y dic de 2024/2025 antes y después, y tiempos (staging; ROLLBACK)
  352_pruebas.py --lista                         mutación y casos que tienen que caer
  352_pruebas.py --psql "<conexión>" [--mutar todas | X]   la corre con psql y dice si muerde
La base tiene que estar SIN la 352 y con la 284 y la 306 (local: LEDGER=1 HASTA=307 bash scripts/sql/local_armar_base.sh <base>).
Nunca prod.
"""
import json
import re
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sql_compacto import compactar  # noqa: E402

R = Path(__file__).resolve().parents[2]
MIG, RB = 'supabase/migrations/352_tasting_codigos_por_vigencia.sql', 'scripts/sql/352_rollback.sql'
# nombre → ([(texto que aparece UNA vez, reemplazo)], casos que tienen que caer)
MUT = {
    'suma_en_vez_de_mayor': ([("greatest(d.guardadas, d.tasting) as personas", "d.guardadas + d.tasting as personas")], ['B01']),
    'personas_solo_guardadas': ([("greatest(d.guardadas, d.tasting) as personas", "d.guardadas as personas")], ['B07']),
    'por_dia_y_no_por_lote': ([("else public._pos_jornada(min(w.fecha_registra) over (partition by w.caja, w.fecha_cierra)) end as jornada", "else (w.fecha_registra at time zone 'America/Costa_Rica')::date end as jornada")], ['B01', 'B05']),
    'abierto_por_dia': ([("case when w.fecha_cierra is null then w.jor", "case when w.fecha_cierra is null then (w.fecha_registra at time zone 'America/Costa_Rica')::date")], ['B06']),
    'solo_salon': ([("tk.local = p_local and tk.estado = 'C'\n       and", "tk.local = p_local and tk.estado = 'C' and tk.canal = 'salon'\n       and")], ['B01']),
    'anuladas_adentro': ([("tk.local = p_local and tk.estado = 'C'\n       and", "tk.local = p_local\n       and")], ['B01']),
    'sin_678': ([("when '677' then 1 when '678' then 2 end", "when '677' then 1 end")], ['B04']),
    'impar_no_avisa': ([("case when d.tasting % 2 = 1 then 'impar' end", "case when false then 'impar' end")], ['B04']),
    'mas_no_avisa': ([("case when d.cargado > 0 and d.tasting > d.cargado then", "case when false then")], ['B04']),
    'dividida_no_avisa': ([("case when d.dividida then", "case when false then")], ['B04']),
    'dividida_sin_hora': ([("range between interval '29 minutes 59.999999 seconds' preceding", "range between interval '9 hours' preceding")], ['B04']),
    'dividida_sin_area': ([("partition by t.jornada, t.ar, t.me", "partition by t.jornada, t.me")], ['B04']),
    'sin_pax_siempre': ([("case when d.cargado = 0 and d.carta then", "case when d.cargado = 0 then")], ['B04']),
    'manager_todo': ([("  if v_rol = 'manager' and not public.puede_ver_local(p_local) then\n    raise exception 'No autorizado para este local' using errcode = '42501';\n  end if;\n\n  -- Sin tasting", "\n  -- Sin tasting")], ['S02']),
    'tabla_abierta': ([("revoke all on table public.pos_producto_vigencias from public, anon, authenticated;", "grant select on table public.pos_producto_vigencias to authenticated;")], ['S03']),
    'categoria_sin_fecha': ([("and t.jor >= v.desde and (v.hasta is null or t.jor <= v.hasta)", "and v.hasta is null")], ['C01', 'C03', 'C05']),
    'nombre_no_vuelve': ([("v.hasta is not null\n     and public._pos_jornada(t.fecha_registra) between", "false\n     and public._pos_jornada(t.fecha_registra) between")], ['N02']),
    'nombre_pisa_todo': ([("     and (exists (select 1 from public.pos_producto_vigencias s", "     and (true or exists (select 1 from public.pos_producto_vigencias s")], ['N04']),
    'cero_es_regalia': ([("then case when coalesce(lt.incluido, false) then 'menu' else 'regalia' end", "then 'regalia'")], ['M01']),
    'cero_es_cortesia': ([("('santa-teresa', '691', '2026-12-31', 'SAKE TASTING x2',     'bebida',        'incluido')", "('santa-teresa', '691', '2026-12-31', 'SAKE TASTING x2',     'bebida',        null)")], ['E01', 'B03']),
    'cero_sin_fecha': ([("date '2000-01-01', date '2026-12-30', btrim(l.nombre)\n", "date '2000-01-01', date '2026-12-30', btrim(l.nombre), 'incluido'\n"), ("(local, codigo, desde, hasta, nombre)", "(local, codigo, desde, hasta, nombre, tipo)")], ['E01']),
    'guardar_pisa_lo_viejo': ([("p_rinde, v_cat_aj, p_clase_mix, auth.uid()", "p_rinde, p_categoria, p_clase_mix, auth.uid()")], ['G02']),
}


def cuerpo(ruta: str) -> str:
    return '\n'.join(l for l in (R / ruta).read_text().splitlines() if l.strip().lower() not in ('begin;', 'commit;')) + '\n'


def sin_final(sql: str, marca: str) -> str:
    """Con una mutación la huella final no puede coincidir: se saca ese control para que hable la batería."""
    i = sql.index(f'do ${marca}$')
    return sql[:i] + sql[sql.index(f'end ${marca}$;', i) + len(f'end ${marca}$;'):]


def lote_corto() -> str:
    """El mismo lote sin repetir: por lista, lo común va una vez. Devuelve una expresión SQL jsonb igual al original."""
    partes = []
    for k, v in json.loads((R / 'scripts/sql/352_lote.json').read_text()).items():
        if k == 'abiertas':
            continue
        listas = []
        for campo in ('p_tickets', 'p_lineas'):
            filas = [{c: x for c, x in f.items() if x is not None} for f in v[campo]]
            comun = {}
            for c in {c for f in filas for c in f}:
                vals = [json.dumps(f[c]) for f in filas if c in f]
                if len(vals) == len(filas):
                    comun[c] = json.loads(max(set(vals), key=vals.count))
            dif = [{c: x for c, x in f.items() if comun.get(c) != x or c not in comun} for f in filas]
            t = lambda o: json.dumps(o, separators=(',', ':'), ensure_ascii=False, sort_keys=True)
            listas.append(f"'{campo}',(select jsonb_agg('{t(comun)}'::jsonb||x order by o) from jsonb_array_elements('{t(dif)}') with ordinality q(x,o))")
        partes.append(f"'{k}',jsonb_build_object('p_local','{v['p_local']}',{','.join(listas)})")
    return 'jsonb_build_object(' + ',\n'.join(partes) + ')'


def armar(mutar: str | None = None, staging: bool = False) -> str:
    mig, rb = cuerpo(MIG), cuerpo(RB)
    if mutar:
        for viejo, nuevo in MUT[mutar][0]:
            if mig.count(viejo) != 1:
                raise SystemExit(f'mutación {mutar}: el texto aparece {mig.count(viejo)} veces (tiene que ser 1)')
            mig = mig.replace(viejo, nuevo)
        mig, rb = sin_final(mig, 'despues352'), ''
    else:
        rb = 'drop function pg_temp.editar352(text, text[]);\n' + rb
    sql = (R / 'scripts/sql/352_pruebas.sql').read_text()
    for marca, texto in (('@@LOTE@@', (R / 'scripts/sql/352_lote.json').read_text()), ('-- @@352@@\n', mig), ('-- @@352R@@\n', '' if staging else rb)):
        if sql.count(marca) != 1:
            raise SystemExit(f'falta el marcador {marca.strip()}')
        sql = sql.replace(marca, texto if marca != '@@LOTE@@' or not staging else '@@CORTO@@')
    if staging:
        sql = sql.replace('$lote$@@CORTO@@$lote$', lote_corto())
        sql = compactar(re.sub(r"(?m)^select pg_temp\.r\('R01.*\n(  .*\n)+", '', sql))
    return sql


def paridad() -> str:
    return compactar((R / 'scripts/sql/352_paridad.sql').read_text().replace('-- @@352@@\n', cuerpo(MIG)))


def correr(conn: str, sql: str) -> tuple[dict[str, bool], str]:
    p = subprocess.run(['psql', conn, '-X', '-v', 'ON_ERROR_STOP=1', '-At', '-F', '|'], input=sql, text=True, capture_output=True)
    casos = {m[2]: m[1] == 'ok' for m in re.finditer(r'^\d+\|(ok|FALLA)\|(\w+) .*$', p.stdout, re.M)}
    return casos, p.stderr.strip()[-600:] if p.returncode else '\n'.join(l for l in p.stdout.splitlines() if '|FALLA|' in l)


def main() -> int:
    a = sys.argv[1:]
    mutar = a[a.index('--mutar') + 1] if '--mutar' in a else None
    if '--lista' in a:
        print('\n'.join(f'{k}: caen {", ".join(v[1])}' for k, v in MUT.items()))
        return 0
    if '--armar' in a:
        print(armar(mutar, '--staging' in a))
        return 0
    if '--paridad' in a:
        print(paridad())
        return 0
    if '--psql' not in a:
        print(__doc__)
        return 2
    conn = a[a.index('--psql') + 1]
    casos, nota = correr(conn, armar())
    mal = [k for k, ok in casos.items() if not ok]
    print(f'352: {len(casos) - len(mal)} de {len(casos)} casos ok', nota)
    if not casos or mal:
        return 1
    flojas = 0
    for n in (MUT if mutar == 'todas' else [mutar] if mutar else []):
        c, nota = correr(conn, armar(n))
        caen = {k for k, ok in c.items() if not ok} - {'R01'}
        muerde = bool(c) and bool(caen) and set(MUT[n][1]) <= caen
        flojas += not muerde
        print(f'{"MUERDE" if muerde else "NO MUERDE"} {n}: caen {sorted(caen)}', '' if muerde else f'(esperaba {MUT[n][1]}) {nota}')
    if mutar:
        print(f'mutaciones que no muerden: {flojas}')
    return 1 if flojas else 0


if __name__ == '__main__':
    sys.exit(main())
