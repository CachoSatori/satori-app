#!/usr/bin/env python3
"""
Arma scripts/sql/258_pruebas.sql (Mi Rendimiento sin la venta total del personal) para correrlo en STAGING con el conector
(ledger ≥ 257; todo termina en ROLLBACK). No conecta a nada: imprime el SQL.

  python3 scripts/sql/258_pruebas.py --armar          # batería + mutaciones + P2 + rollback; termina con «258-OK» o «258-FALLAN»
  python3 scripts/sql/258_pruebas.py --armar --sin-mutaciones   (--min: sin comentarios ni sangría fuera de los cuerpos)

Cada mutación rompe la 258 EN la base (pg_get_functiondef + reemplazo) dentro de un SAVEPOINT y tiene que hacer caer al
menos sus casos (R41); después se vuelve al savepoint (la batería base queda intacta).
"""
from __future__ import annotations
import re, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/258_mi_rendimiento_sin_total.sql'
ROLLBACK = RAIZ / 'scripts/sql/258_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/258_pruebas.sql'

# nombre → (firma, texto de la 258, reemplazo, casos que tienen que caer)
MUTACIONES: dict[str, tuple[str, str, str, set[str]]] = {
    'personal_lee_facturas': ('public.pos_ventas_tickets_rango(text,timestamptz,timestamptz,integer,integer)',
                              "or (yo.rol = 'manager' and t.local = any (yo.locs))",
                              "or (yo.rol = 'manager' and t.local = any (yo.locs)) or yo.rol = 'salonero'", {'01'}),
    'personal_lee_lineas': ('public.pos_ventas_lineas(uuid[],integer,integer)',
                            "or (yo.rol = 'manager' and t.local = any (yo.locs))",
                            "or (yo.rol = 'manager' and t.local = any (yo.locs)) or yo.rol = 'salonero'", {'01'}),
    'dias_manda_venta': ('public.pos_mi_dias(text,date,date,uuid)',
                         "case when d.icom + d.ibeb > 0 then round(d.total / (d.icom + d.ibeb), -2) end",
                         "d.total", {'02', '03'}),
    'dias_sin_redondeo': ('public.pos_mi_dias(text,date,date,uuid)',
                          "case when d.icom > 0 then round(d.com / d.icom, -2) end",
                          "case when d.icom > 0 then d.com / d.icom end", {'03'}),
    'salon_item_siempre': ('public.pos_mi_dias(text,date,date,uuid)',
                           "case when d.pax = 0 and d.icom + d.ibeb > 0 then round(d.salon",
                           "case when d.icom + d.ibeb > 0 then round(d.salon", {'02'}),
    'ver_como_cualquiera': ('public.pos_mi_dias(text,date,date,uuid)',
                            "if v_rol <> 'owner' then", "if false then", {'04'}),
    'dias_de_todos': ('public.pos_mi_dias(text,date,date,uuid)',
                      "and btrim(t.salonero_login) = any (v_logins)", "", {'02', '05'}),
    'ranking_sin_muestra': ('public.pos_mi_rendimiento_equipo(text,date,date,uuid)',
                            "from pers p where p.pax >= k_mues and p.prom_pax is not null",
                            "from pers p where p.prom_pax is not null", {'06'}),
    'ver_como_equipo_cualquiera': ('public.pos_mi_rendimiento_equipo(text,date,date,uuid)',
                                   "if public.get_my_role() is distinct from 'owner' then", "if false then", {'12'}),
    'ver_como_equipo_gerencia': ('public.pos_mi_rendimiento_equipo(text,date,date,uuid)',
                                 "v_gerencia := false;", "v_gerencia := true;", {'12'}),
    'ver_como_comp_cualquiera': ('public.pos_mi_competencia(text,text,uuid)',
                                 "if public.get_my_role() is distinct from 'owner' then", "if false then", {'12'}),
    'ventas_al_personal': ('public.pos_mi_rendimiento_equipo(text,date,date,uuid)',
                           "else to_jsonb(pos) - 'ventas' end", "else to_jsonb(pos) end", {'07'}),
}

# nombre → (SQL que deshace el arreglo en la base, casos que tienen que caer)
MUTACIONES_SQL: dict[str, tuple[str, set[str]]] = {
    'ventas_dias_abierta': ("drop policy ventas_dias_read on public.ventas_dias; create policy ventas_dias_read on public.ventas_dias "
                            "for select to authenticated using ((select public.get_my_role()) is not null)", {'11'}),
}


def _sin_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def _marcar(sql: str, marca: str, cuerpo: str) -> str:
    sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: cuerpo, sql)
    if n != 1:
        sys.exit(f'258_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    return sql


def q(t: str) -> str:
    return "'" + t.replace("'", "''") + "'"


def mutaciones() -> str:
    src = MIG.read_text(encoding='utf-8')
    partes = [f"create temp sequence _m258_{i} minvalue 0 start 0;" for i in range(len(MUTACIONES) + len(MUTACIONES_SQL))]
    partes.append("""create function pg_temp.mascara() returns bigint language sql as $m$
  select coalesce(sum(1::bigint << split_part(caso, ' ', 1)::int) filter (where ok is not true), 0)
       + case when count(*) <> 9 then 1 else 0 end from _r258 $m$;
-- Rompe la función EN la base (definición viva + reemplazo), corre los casos y guarda qué cayó en la secuencia (setval no
-- se deshace con el savepoint). Ancla que no está o error = bit 40 (no muerde).
create function pg_temp.mut(p_fn text, p_viejo text, p_nuevo text, p_seq text) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(p_fn::regprocedure); n text;
begin
  n := regexp_replace(d, p_viejo, p_nuevo);
  if n = d then perform setval(p_seq, 1::bigint << 40); return; end if;
  execute n;
  begin
    perform pg_temp.casos();
    perform setval(p_seq, pg_temp.mascara());
  exception when others then perform setval(p_seq, 1::bigint << 40);
  end;
end $f$;
create function pg_temp.mut_sql(p_sql text, p_seq text) returns void language plpgsql as $f$
begin
  execute p_sql;
  begin
    perform pg_temp.casos();
    perform setval(p_seq, pg_temp.mascara());
  exception when others then perform setval(p_seq, 1::bigint << 40);
  end;
end $f$;""")
    filas = []
    for i, (nombre, (firma, viejo, nuevo, caen)) in enumerate(MUTACIONES.items()):
        if src.count(viejo) < 1:
            sys.exit(f'mutación {nombre}: el ancla no está en la 258')
        patron = r'\s+'.join(re.escape(t) for t in viejo.split())
        partes.append(f"savepoint m258; select pg_temp.mut({q(firma)}, {q(patron)}, {q(nuevo)}, '_m258_{i}'); rollback to savepoint m258;")
        filas.append(f"('{nombre}', '{','.join(sorted(caen))}', (select last_value from _m258_{i}))")
    for k, (nombre, (sql, caen)) in enumerate(MUTACIONES_SQL.items(), start=len(MUTACIONES)):
        partes.append(f"savepoint m258; select pg_temp.mut_sql({q(sql)}, '_m258_{k}'); rollback to savepoint m258;")
        filas.append(f"('{nombre}', '{','.join(sorted(caen))}', (select last_value from _m258_{k}))")
    partes.append(f"""do $fin$
declare r record; v text := ''; v_mal int := 0; caen text;
begin
  for r in select * from (values {', '.join(filas)}) x(nombre, esperadas, mascara) loop
    select coalesce(string_agg(lpad(b::text, 2, '0'), ',' order by b), '') into caen
      from generate_series(0, 40) b where (r.mascara >> b) & 1 = 1;
    if not (string_to_array(r.esperadas, ',') <@ string_to_array(caen, ',')) or (r.mascara >> 40) & 1 = 1 then v_mal := v_mal + 1; end if;
    v := v || format('%s: caen [%s] %s · ', r.nombre, caen,
      case when string_to_array(r.esperadas, ',') <@ string_to_array(caen, ',') and (r.mascara >> 40) & 1 = 0 then 'MUERDE' else 'NO MUERDE' end);
  end loop;
  perform set_config('t258.mut', format('MUT %s · %s', case when v_mal = 0 then 'TODAS MUERDEN' else v_mal || ' MAL' end, v), true);
end $fin$;""")
    return '\n'.join(partes)


def minimo(sql: str) -> str:
    """Para el conector: sin sangría ni líneas de comentario FUERA de los cuerpos $$ (los de adentro cuentan en el md5)."""
    out, dentro = [], False
    for l in sql.splitlines():
        t = l.strip()
        if dentro:
            out.append(l)   # dentro de un cuerpo $$ va tal cual (líneas vacías incluidas: cuentan en el md5)
        elif t and not t.startswith('--'):
            out.append(t)
        if t.count('$$') % 2 == 1:
            dentro = not dentro
    return '\n'.join(out)


def armar(con_mut: bool = True) -> str:
    sql = BATERIA.read_text(encoding='utf-8')
    sql = _marcar(sql, '@@258@@', _sin_beg_com(MIG.read_text(encoding='utf-8')))
    sql = _marcar(sql, '@@258MUT@@', mutaciones() if con_mut else '')
    return _marcar(sql, '@@258R@@', _sin_beg_com(ROLLBACK.read_text(encoding='utf-8')))


if __name__ == '__main__':
    if '--armar' not in sys.argv:
        sys.exit(__doc__)
    sql = armar('--sin-mutaciones' not in sys.argv)
    print(minimo(sql) if '--min' in sys.argv else sql)
