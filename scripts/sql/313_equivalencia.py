#!/usr/bin/env python3
"""
313 · La función vieja contra la nueva sobre datos al azar. SOLO Postgres LOCAL: clona una base que tenga hasta la 300 o más (sin la 313), aplica la
313, guarda las dos funciones viejas en el esquema t313 (texto de la 264 y la 300) y compara. Borra el clon al terminar.

  PGHOST=/tmp PGPORT=5499 PGUSER=postgres python3 scripts/sql/313_equivalencia.py <base plantilla> [bases] [semilla] [--mutar NOMBRE | --mutaciones]

Por cada base de datos ficticia (313_siembra.sql: exactas, repetidas, NC y ND, ya unidas, otra empresa, otro local, dos posibles, fotos de otro, dos emisores…):
  A · el cruce: las facturas de cada proveedor, TODOS los campos, en la lectura completa y en la parcial (los dos locales y «todos»).
  B · confirmar: cada pago con cada rol; misma respuesta (o mismo código y texto de error) y misma fila escrita. Se deshace entre una y otra.
  C · unir sola: se llama hasta que deja de decir «releer»; mismas uniones, mismos motivos, misma lectura final, con owner, manager y «todos».
  D · al final de cada base, un pago tras otro, confirmados de verdad: mismo estado final.
Sale 0 solo si no hay ninguna diferencia. Con --mutar tiene que haberlas (se cuentan).
"""
from __future__ import annotations
import collections, os, subprocess, sys
from pathlib import Path

R = Path(__file__).resolve().parents[2]
if not (os.environ.get('PGHOST', '').startswith('/') or os.environ.get('PGHOST') in ('localhost', '127.0.0.1')):
    sys.exit('313_equivalencia: solo una base LOCAL')
PROV, CONF, UNIR, POS = ('public._fe_conciliacion_proveedores(text,uuid[])', 'public.fe_pago_exacta_confirmar(uuid)', 'public.fe_pago_exactas_unir(text)',
                         'public._fe_exactas_proveedores_posibles(text)')
# nombre → (función, texto que aparece UNA vez, reemplazo)
MUT = {
    'sin_facturas_de_otros': (PROV, 'select x.comprobante_id from public.fe_cruces x where x.vigente and', 'select x.comprobante_id from public.fe_cruces x where false and'),
    'sin_fotos_a_mano': (PROV, 'where x.vigente and x.document_id is not null and', 'where false and'),
    'sin_fotos_por_cedula': (PROV, "where regexp_replace(coalesce(x.v ->> 'proveedor_cedula', ''), '\\D', '', 'g') = any (v_ceds) or", 'where'),
    'sin_fotos_de_sus_pagos': (PROV, 'where m.supplier_id = any (v_provs)', 'where false'),
    'sin_fotos_por_clave': (PROV, " or btrim(x.v ->> 'clave_fe') = any (v_claves)", ''),
    'sin_clave_del_documento': (PROV, 'where btrim(d.clave_fe) = any (v_claves)', 'where false'),
    'cedula_sin_normalizar': (PROV, "from public.fe_comprobantes c where regexp_replace(coalesce(c.emisor_cedula, ''), '\\D', '', 'g') = any (v_ceds)", 'from public.fe_comprobantes c where c.emisor_cedula = any (v_ceds)'),
    'otro_proveedor_misma_cedula': (PROV, "or regexp_replace(coalesce(s.cedula, ''), '\\D', '', 'g') = any (v_ceds)", ''),
    'salen_las_de_otros': (PROV, "where (e ->> 'supplier_id')::uuid = any (p_proveedores)", 'where true'),
    'confirmar_otro_proveedor': (CONF, 'array[v_m.supplier_id]', 'array[]::uuid[]'),
    'confirmar_todos_los_locales': (CONF, '_fe_conciliacion_proveedores(v_m.location_id,', '_fe_conciliacion_proveedores(null,'),
    'confirmar_empates': (CONF, "and x.tipo = 'exacta'", ''),
    'soltar_ajenas': (UNIR, "where s.motivo <> 'factura_con_foto'", 'where true'),
    'unir_antes_de_soltar': (UNIR, 'if v_soltar is null then\n        select jsonb_agg(x) into v_unir from (select * from public._fe_exactas_por_unir(p_local, v_parte)', 'v_soltar := null; if true then\n        select jsonb_agg(x) into v_unir from (select * from public._fe_exactas_por_unir(p_local, v_parte)'),
}
FUNCIONES = r"""
create function t313.probar_confirmar(p_fn text, p_mov uuid) returns text language plpgsql as $$
declare r text; a bigint;
begin
  select coalesce(max(id), 0) into a from public.fe_pago_grupos;
  begin
    begin execute format('select %s($1)::text', p_fn) into r using p_mov; exception when others then r := sqlstate || ' ' || sqlerrm; end;
    r := r || coalesce((select string_agg((to_jsonb(g) - 'id' - 'confirmado_en')::text, '|' order by g.id) from public.fe_pago_grupos g where g.id > a), ' nada')
           || (select count(*) from public.fe_pago_grupos where vigente);
    raise exception 'DESHACER';
  exception when others then if sqlerrm <> 'DESHACER' then raise; end if; end;
  return r;
end $$;
create function t313.estado() returns text language sql as $$
  select coalesce((select string_agg(x, E'\n' order by x) from (select (to_jsonb(g) - 'id' - 'confirmado_en' - 'deshecho_en')::text as x from public.fe_pago_grupos g) z), '')
      || coalesce((select string_agg(comprobante_id::text, ',' order by comprobante_id) from public.fe_exacta_no_sola), '') $$;
create function t313.orden(j jsonb) returns text language sql as $$
  -- grupos_app y soltadas salen por id de fila: en otro orden es lo mismo. Y una foto tomada por dos facturas sale dos veces en
  -- «recepciones» sin orden fijo entre ellas (así es fe_conciliacion: también cambia entre dos llamadas de la vieja)
  select (j - 'grupos_app' - 'soltadas' #- '{cruce,recepciones}')::text || coalesce((select string_agg(e::text, ',' order by e::text) from jsonb_array_elements(j -> 'cruce' -> 'recepciones') e), '') || coalesce((select string_agg(e::text, ',' order by e::text) from jsonb_array_elements(j -> 'grupos_app') e), '')
      || coalesce((select string_agg(e::text, ',' order by e::text) from jsonb_array_elements(j -> 'soltadas') e), '') $$;
create function t313.probar_unir(p_fn text, p_local text, out r text, out vueltas integer, out hizo integer) language plpgsql as $$
declare j jsonb;
begin
  begin
    vueltas := 0; hizo := 0;
    loop
      begin execute format('select %s($1)', p_fn) into j using p_local; exception when others then r := sqlstate || ' ' || sqlerrm; exit; end;
      vueltas := vueltas + 1; hizo := hizo + (j ->> 'unidas')::integer + (j ->> 'soltadas_ahora')::integer;
      exit when not coalesce((j ->> 'releer')::boolean, false) or vueltas > 40;
    end loop;
    r := case when vueltas > 40 then 'CICLO: une y suelta lo mismo sin fin' else coalesce(r, t313.orden(j)) || t313.estado() end;
    raise exception 'DESHACER';
  exception when others then if sqlerrm <> 'DESHACER' then raise; end if; end;
end $$;
create table t313.dif (parte text, caso text, vieja text, nueva text);
create table t313.cuenta (parte text, k text, n bigint default 1);

create function t313.una_base(p jsonb, semilla double precision, partes text default 'ABCD') returns void language plpgsql as $$
declare c jsonb; z record; r record; m record; a text; b text; v_loc text; u text; ua record; ub record; e1 text; e2 text; v_ids uuid[];
begin
  perform t313.limpiar(); perform t313.sembrar(p, semilla); analyze public.fe_comprobantes, public.documents, public.cash_movements;
  if partes ~ 'A' then
  foreach u in array array['owner', 'manager'] loop
    perform t313.como(u);
    foreach v_loc in array case when u = 'owner' then array['e15-a', 'e15-b', null] else array['e15-a', null] end loop
      c := public.fe_conciliacion(v_loc, 120);
      for z in select s.id from public.suppliers s loop
        select string_agg(e::text, E'\n') into a from jsonb_array_elements(c -> 'comprobantes') e where e ->> 'supplier_id' = z.id::text;
        b := null; e1 := null; e2 := null;
        with q as (select public._fe_conciliacion_proveedores(v_loc, array[z.id]) as q)
        select (select string_agg(e::text, E'\n') from jsonb_array_elements(q -> 'comprobantes') e),
               (select string_agg(distinct e ->> 'movimiento', ',' order by e ->> 'movimiento') from jsonb_array_elements(q -> 'recepciones') e join public.cash_movements mv on mv.id = (e ->> 'movimiento')::uuid and mv.supplier_id = z.id)
          into b, e2 from q;
        select string_agg(distinct e ->> 'movimiento', ',' order by e ->> 'movimiento') into e1 from jsonb_array_elements(c -> 'recepciones') e join public.cash_movements mv on mv.id = (e ->> 'movimiento')::uuid and mv.supplier_id = z.id;
        if a is distinct from b or e1 is distinct from e2 then insert into t313.dif values ('A', u || ' ' || coalesce(v_loc, 'todos'), a || coalesce(e1, ''), b || coalesce(e2, '')); end if;
        insert into t313.cuenta values ('A', case when a is null then 'proveedor sin facturas' else 'proveedor con facturas' end);
      end loop;
      insert into t313.cuenta select 'A', 'factura ' || (e ->> 'estado'), count(*) from jsonb_array_elements(c -> 'comprobantes') e group by 2;
    end loop;
  end loop;
  end if;
  if partes ~ 'B' then
  for m in select id, row_number() over (order by id) as n from public.cash_movements loop
    foreach u in array case when m.n % 6 = 0 then array['owner', 'contador', 'manager', 'manager_sin_local', 'cajero', 'owner_inactivo', 'anon'] else array['owner'] end loop
      perform t313.como(u);
      a := t313.probar_confirmar('t313.confirmar_vieja', m.id); b := t313.probar_confirmar('public.fe_pago_exacta_confirmar', m.id);
      if a <> b then insert into t313.dif values ('B', u || ' ' || m.id, a, b); end if;
      insert into t313.cuenta values ('B', case when a like '{%' then 'confirmado' else left(a, 45) end);
    end loop;
  end loop;
  end if;
  if partes ~ 'C' then
  foreach u in array array['owner', 'manager'] loop
    perform t313.como(u);
    foreach v_loc in array array['e15-a', null] loop
      select * into ua from t313.probar_unir('t313.unir_vieja', v_loc); select * into ub from t313.probar_unir('public.fe_pago_exactas_unir', v_loc);
      if ua.r <> ub.r then insert into t313.dif values ('C', u || ' ' || coalesce(v_loc, 'todos') || ' semilla ' || semilla, ua.r, ub.r); end if;
      insert into t313.cuenta values ('C', case when ua.hizo > 0 then 'con algo por hacer' else 'nada por hacer' end, 1), ('C vueltas vieja', ua.vueltas::text, 1), ('C vueltas nueva', ub.vueltas::text, 1), ('C uniones y sueltas', '', ua.hizo);
    end loop;
  end loop;
  end if;
  if partes !~ 'D' then return; end if;
  perform t313.como('owner'); v_ids := array(select id from public.cash_movements order by md5(id::text));
  begin foreach z.id in array v_ids loop begin perform t313.confirmar_vieja(z.id); exception when others then null; end; end loop; a := t313.estado(); raise exception 'DESHACER';
  exception when others then if sqlerrm <> 'DESHACER' then raise; end if; end;
  begin foreach z.id in array v_ids loop begin perform public.fe_pago_exacta_confirmar(z.id); exception when others then null; end; end loop; b := t313.estado(); raise exception 'DESHACER';
  exception when others then if sqlerrm <> 'DESHACER' then raise; end if; end;
  if a <> b then insert into t313.dif values ('D', 'semilla ' || semilla, a, b); end if;
  insert into t313.cuenta values ('D', 'todos los pagos en fila');
end $$;
"""


def psql(sql: str, db: str) -> str:
    r = subprocess.run(['psql', '-X', '-At', '-q', '-v', 'ON_ERROR_STOP=1', '-d', db], input=sql, capture_output=True, text=True)
    if r.returncode:
        raise SystemExit(r.stderr[:3000])
    return r.stdout.strip()


def funcion(archivo: str, nombre: str, nueva: str) -> str:
    s = (R / archivo).read_text()
    i = s.index(f'create function public.{nombre}(')
    return s[i:s.index('$function$;', i) + 11].replace(f'public.{nombre}(', f't313.{nueva}(', 1)


def preparar(plantilla: str, db: str) -> None:
    psql(f'drop database if exists {db};', 'postgres'); psql(f'create database {db} template {plantilla};', 'postgres')
    psql((R / 'scripts/sql/313_siembra.sql').read_text() + FUNCIONES + funcion('supabase/migrations/264_fe_pago_exacta_1a1.sql', 'fe_pago_exacta_confirmar', 'confirmar_vieja')
         + funcion('supabase/migrations/300_fe_exactas_solas.sql', 'fe_pago_exactas_unir', 'unir_vieja'), db)
    psql((R / 'supabase/migrations/313_fe_confirmar_rapido.sql').read_text(), db)


def correr(db: str, bases: int, semilla: int, mutar: str | None) -> int:
    if mutar:
        fn, viejo, nuevo = MUT[mutar]
        d = psql(f"select pg_get_functiondef('{fn}'::regprocedure)", db)
        if d.count(viejo) != 1:
            raise SystemExit(f'mutación {mutar}: el texto aparece {d.count(viejo)} veces')
        psql(d.replace(viejo, nuevo), db)
    hechas, partes = 0, 'ABCD' if not mutar else {PROV: 'A', CONF: 'B', UNIR: 'C'}[MUT[mutar][0]]
    for k in range(bases):
        chica = k % 3 != 2
        p = f'''{{"prov":{4 if chica else 9},"fe":{26 if chica else 60},"hist":12,"notas":{5 if chica else 10},"pagos":{24 if chica else 60},"dias":{9 if chica else 30},"montos":{3 if chica else 8},"raro":{[0.4, 1.0, 0.7][k % 3]}}}'''
        psql(f"set client_min_messages = error; select t313.una_base('{p}', {((semilla * 7919 + k * 104729) % 999983) / 999983:.6f}, '{partes}');", db); hechas += 1
        if mutar and psql('select count(*) from t313.dif', db) != '0':
            break
    n = int(psql('select count(*) from t313.dif', db))
    if mutar:
        print(f"mutación {mutar}: {'cae' if n else 'SOBREVIVE'} ({n} diferencias en {hechas} bases · partes {psql('''select coalesce(string_agg(distinct parte, ', '), '-') from t313.dif''', db)})", flush=True)
        psql(d + ';truncate t313.dif, t313.cuenta', db)
        return 0 if n else 1
    print(psql("select parte || ' · ' || k || ' · ' || sum(n) from t313.cuenta group by parte, k order by parte, sum(n) desc", db))
    print(psql("select '  DIFERENCIA ' || parte || ' ' || caso || E'\n   vieja: ' || left(coalesce(vieja, '-'), 300) || E'\n   nueva: ' || left(coalesce(nueva, '-'), 300) from t313.dif limit 5", db))
    print(f'313-EQUIVALENCIA · {hechas} bases · diferencias: {n}')
    return 1 if n else 0


def main() -> int:
    a = [x for x in sys.argv[1:] if not x.startswith('--')]
    if '--mutar' in sys.argv:
        a.remove(sys.argv[sys.argv.index('--mutar') + 1])
    plantilla, bases, semilla = a[0], int(a[1]) if len(a) > 1 else 30, int(a[2]) if len(a) > 2 else 1
    db = f'e313_{os.getpid()}'
    preparar(plantilla, db)
    try:
        if '--mutaciones' in sys.argv:
            return max([correr(db, bases, semilla, m) for m in MUT])
        return correr(db, bases, semilla, sys.argv[sys.argv.index('--mutar') + 1] if '--mutar' in sys.argv else None)
    finally:
        psql(f'drop database if exists {db};', 'postgres')


if __name__ == '__main__':
    sys.exit(main())
