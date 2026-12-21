#!/usr/bin/env python3
"""Arma scripts/sql/300_pruebas.sql (siembra de la 264 + la 300 + mutaciones + vuelta atrás). No conecta a nada: imprime el SQL.

  python3 scripts/sql/300_pruebas.py | psql …      # termina en «300-OK · pasaron N de N» (como error: descarta todo)
  python3 scripts/sql/300_pruebas.py --lista        # mutaciones y casos que tienen que caer
"""
import sys
from pathlib import Path

R = Path(__file__).resolve().parents[2]
SOL, UNE, JS, TOP = ('public._fe_exactas_por_soltar(text,jsonb)', 'public._fe_exactas_por_unir(text,jsonb)',
                     'public._fe_pago_exactas_json(text,jsonb)', 'public.fe_pago_exactas_unir(text)')
# nombre → (función, texto que aparece UNA vez, reemplazo, casos que tienen que caer)
MUT = {
    'une_empates': (UNE, "x.tipo = 'exacta'", 'true', {'U3'}),
    'reune_deshechas': (UNE, 'and not g.vigente and g.motivo_suelta is null', 'and false', {'D1'}),   # la otra copia (TOP) también frena
    'sin_descarte_211': (UNE, 'and not exists (select 1 from public.fe_servicio_pago_descartes d', 'and not exists (select 1 from public.fe_servicio_pago_descartes d join pg_class on false', {'D3'}),
    'sin_interruptor': (UNE, 'where a.location_id = x.location_id), true)', 'where false), true)', {'L2', 'L5'}),
    'local_no_estricto': (UNE, 'puede_ver_local_estricto', 'puede_ver_local', {'L3'}),
    'sin_aviso_repetido': (JS, 'from b join rb on rb.mov = b.mov join a', 'from b join rb on false join a', {'R9'}),
    'sin_aviso_monto': (JS, 'where case when', 'where false and case when', {'R1', 'R2', 'R3', 'R4', 'R8', 'R10'}),
    'aviso_solo_al_segundo': (JS, 'from ua u\n', 'from ua u where false\n', {'R2', 'R4', 'R10'}),
    'ignora_266': (JS, 'where o.mov_a = least(b.mov, a.mov)', 'where false and o.mov_a = least(b.mov, a.mov)', {'R5'}),
    'aviso_otro_proveedor': (JS, 'and a.sup = b.sup and', 'and', {'R7'}),
    'no_mira_rechazo': (SOL, "when m.status = 'rechazado' then 'pago_rechazado'", "when false then 'pago_rechazado'", {'S1', 'L2'}),
    'no_mira_monto': (SOL, 'when f.id is not null and (', 'when false and (', {'S2', 'S6', 'S8', 'S9'}),
    'no_mira_proveedor': (SOL, 'ep.supplier_id is distinct from m.supplier_id', 'false', {'S4'}),
    'no_mira_local': (SOL, 'm.location_id is distinct from g.location_id or', '', {'S5'}),
    'no_mira_descartada': (SOL, "or f.estado in ('descartada', 'excluida', 'rechazada_hacienda')", '', {'S9'}),
    'nota_posterior_suelta': (SOL, "where m.status = 'aprobado'", 'where false', {'S7'}),
    'nota_previa_no_suelta': (SOL, "coalesce(m.approved_at, g.confirmado_en))", "g.confirmado_en)", {'S8'}),
    # el check fe_pago_grupos_motivo_chk no deja soltar lo de una persona: la corrida entera falla y nada más se une
    'suelta_lo_de_personas': (SOL, "and g.origen = 'exacta_auto'", '', {'L4', 'L5'}),
    'sin_red_de_escritura': (TOP, "v_error := sqlstate;", 'raise;', {'E1'}),
    'candado_mudo': (TOP, "if v_soltadas > 0 then", 'if false then', {'S1'}),
}


def leer(r):
    return (R / r).read_text(encoding='utf-8')


def cuerpo(r):
    return '\n'.join(l for l in leer(r).splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def lit(x):
    return "'" + x.replace("'", "''") + "'"


def mutacion(nombre, m300):
    fn, viejo, nuevo, casos = MUT[nombre]
    ini = m300.index('create function ' + fn.split('(')[0] + '(')
    n = m300[ini:m300.index('$function$;', ini)].count(viejo)
    if n != 1:
        sys.exit(f'mutación {nombre}: el texto aparece {n} veces en {fn}')
    otra = ''
    if nombre == 'reune_deshechas':   # la segunda copia, dentro de fe_pago_exactas_unir
        otra = (f"d := pg_get_functiondef({lit(TOP)}::regprocedure); execute replace(d, 'and not g.vigente and g.motivo_suelta is null', 'and false');")
    return f"""do $mut$
declare d text; r jsonb; v text;
begin
  begin
    d := pg_get_functiondef({lit(fn)}::regprocedure);
    if position({lit(viejo)} in d) = 0 then raise exception 'NOCALZA'; end if;
    execute replace(d, {lit(viejo)}, {lit(nuevo)}); {otra}
    r := pg_temp.correr();
    raise exception 'DESHACER';
  exception when others then if sqlerrm <> 'DESHACER' then r := jsonb_build_array(jsonb_build_object('caso', sqlerrm, 'ok', false)); end if;
  end;
  select string_agg(x ->> 'caso', ',') into v from jsonb_array_elements(r) x where not (x ->> 'ok')::boolean;
  insert into _r300 (caso, ok, det) values ({lit('M ' + nombre + ' → ' + ', '.join(sorted(casos)))},
    string_to_array(coalesce(v, ''), ',') @> array[{', '.join(lit(c) for c in sorted(casos))}] and v !~ 'REVIENTA', 'cayeron: ' || coalesce(v, 'ninguno'));
end $mut$;"""


def txt(s, tag):
    assert f'${tag}$' not in s
    return f'${tag}${s}${tag}$'


def main():
    if sys.argv[1:] == ['--lista']:
        for k, v in MUT.items():
            print(k, '→', ', '.join(sorted(v[3])))
        return
    s264, m300, r300 = leer('scripts/sql/264_pruebas.sql'), cuerpo('supabase/migrations/300_fe_exactas_solas.sql'), cuerpo('scripts/sql/300_rollback.sql')
    corte = '\n-- ── Datos ──'
    assert s264.count(corte) == 1
    guarda = f"""insert into _txt300 values ('mig', {txt(m300, 'm300')}), ('atras', {txt(r300, 'r300')});
do $g$ declare v text; w text; d text; begin
  foreach w in array array['public.fe_conciliacion(text,integer)', 'public._fe_pago_exactas(text,jsonb)', 'public.fe_pago_exactas(text,boolean)', 'ledger'] loop
    begin
      if w = 'ledger' then insert into supabase_migrations.schema_migrations (version, name) values ('300', 'x');
      else d := pg_get_functiondef(w::regprocedure); execute regexp_replace(d, 'begin', 'begin perform 1;'); end if;
      begin execute (select t.v from _txt300 t where t.k = 'mig'); v := 'corrió'; exception when others then v := sqlerrm; end;
      raise exception 'DESHACER';
    exception when others then if sqlerrm <> 'DESHACER' then v := 'mal: ' || sqlerrm; end if;
    end;
    insert into _r300 (caso, ok, det) values ('G guarda: ' || w, v like '300: %se para sin tocar nada', v);
  end loop;
end $g$;
create temp table _antes300 on commit drop as select (select prosrc from pg_proc where oid = 'public.fe_pago_exactas(text,boolean)'::regprocedure) as src,
  (select proacl::text from pg_proc where oid = 'public.fe_pago_exactas(text,boolean)'::regprocedure) as acl,
  (select string_agg(conname || pg_get_constraintdef(oid), '|' order by conname) from pg_constraint where conrelid = 'public.fe_pago_grupos'::regclass) as chk,
  (select string_agg(attname || attnotnull::text, '|' order by attnum) from pg_attribute where attrelid in ('public.fe_pago_grupos'::regclass, 'public.compras_avisos_local'::regclass) and attnum > 0 and not attisdropped) as cols;"""
    atras = """do $r$ declare v text; a text; begin
  -- con uniones de la app: se quedan, con su rastro
  begin
    perform pg_temp.pago('ra', 's1', 5, 3300), pg_temp.fe('rfa', 91, 1, 5, 3300); perform pg_temp.unir();
    execute (select t.v from _txt300 t where t.k = 'atras');
    v := pg_temp.g('ra') || ' ' || coalesce(to_regprocedure('public.fe_pago_exactas_unir(text)')::text, 'sin unir') || ' '
         || pg_temp.ver(pg_temp.ow(), format('select public.fe_pago_grupo_deshacer(%L)::text', pg_temp.id('ra')));
    raise exception 'DESHACER';
  exception when others then if sqlerrm <> 'DESHACER' then v := sqlerrm; end if; end;
  insert into _r300 (caso, ok, det) values ('V1 vuelta atrás con uniones de la app: siguen y se pueden deshacer', v like 'rfa/exacta_auto sin unir %deshecho%', v);
  execute (select t.v from _txt300 t where t.k = 'atras');
  insert into _r300 (caso, ok, det) select 'V2 vuelta atrás sin uniones: funciones, permisos, checks y columnas de antes',
    x.src = (select prosrc from pg_proc where oid = 'public.fe_pago_exactas(text,boolean)'::regprocedure)
    and x.acl = (select proacl::text from pg_proc where oid = 'public.fe_pago_exactas(text,boolean)'::regprocedure)
    and x.chk = (select string_agg(conname || pg_get_constraintdef(oid), '|' order by conname) from pg_constraint where conrelid = 'public.fe_pago_grupos'::regclass)
    and x.cols = (select string_agg(attname || attnotnull::text, '|' order by attnum) from pg_attribute where attrelid in ('public.fe_pago_grupos'::regclass, 'public.compras_avisos_local'::regclass) and attnum > 0 and not attisdropped)
    and not exists (select 1 from pg_proc where proname in ('fe_pago_exactas_unir', '_fe_exactas_por_unir', '_fe_exactas_por_soltar', '_fe_pago_exactas_json')), null from _antes300 x;
end $r$;"""
    s = leer('scripts/sql/300_pruebas.sql')
    for marca, t in (('\n-- @@SIEMBRA@@\n', s264[:s264.index(corte)]), ('\n-- @@GUARDA@@\n', guarda),
                     ('\n-- @@300@@\n', "do $a$ begin execute (select t.v from _txt300 t where t.k = 'mig'); end $a$;"),
                     ('\n-- @@MUTACIONES@@\n', '\n'.join(mutacion(n, m300) for n in MUT)), ('\n-- @@ROLLBACK@@\n', atras)):
        assert s.count(marca) == 1, marca
        s = s.replace(marca, '\n' + t + '\n')
    print(s)


if __name__ == '__main__':
    main()
