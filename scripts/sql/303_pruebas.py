#!/usr/bin/env python3
"""Arma scripts/sql/303_pruebas.sql. No conecta a nada: imprime el SQL (Postgres 16 local o staging con la 300 y sin la 303; nunca prod).

  python3 scripts/sql/303_pruebas.py | psql …          # termina en «303-OK · pasaron N de N» (como error: descarta todo)
  python3 scripts/sql/303_pruebas.py --corta         # sin los casos X (todos los órdenes: ~4 min en local)
  python3 scripts/sql/303_pruebas.py --bateria-300     # los casos de 300_pruebas.sql con la 303 encima (base SIN la 300)
"""
import importlib.util
import sys
from pathlib import Path

R = Path(__file__).resolve().parents[2]
CON = 'public.fe_conciliacion(text,integer)'
VIVO = "(l.mov is null or l.pstatus is not distinct from 'rechazado')"
K = {'K1', 'K2', 'K3', 'K4', 'K5', 'E1', 'E2', 'E4', 'E6', 'N1', 'N2', 'O1', 'O2', 'F1', 'X1', 'X3'}
MUT = {   # nombre → (texto que aparece UNA vez, reemplazo, casos que tienen que caer)
    'solo_sin_pago': (VIVO, 'l.mov is null', K - {'K2', 'K4', 'O1'}),
    'solo_rechazado': (VIVO, "l.pstatus is not distinct from 'rechazado'", {'K2', 'K3', 'K4', 'O1'}),
    'cualquier_foto': (VIVO, 'true', {'V1', 'K5'}),
    'sin_orden': ('and l.created_at <= gv.confirmado_en', '', {'O1', 'X1', 'X3'}),
    'sin_exacta': ('and l.exacta', '', {'E3', 'E5'}),
    'sin_otra_factura': ('and l.n_facturas = 1', '', {'F1', 'X1', 'X3'}),
    'sin_otra_foto': ('and l.n_fotos = 1', '', {'X3'}),
    'tambien_las_de_la_app': ("gv.origen is distinct from 'exacta_auto' and ", '', {'A2'}),
    # la primera versión de este PR (e31d0006): respeta cualquier foto sin pago vivo
    'primera_version': ("and l.created_at <= gv.confirmado_en\n                                  and l.exacta and l.n_facturas = 1 and l.n_fotos = 1)", ')', {'E3', 'E5', 'F1', 'O1', 'X1', 'X3'}),
}

def leer(r):
    return (R / r).read_text(encoding='utf-8')


def cuerpo(r):
    return '\n'.join(l for l in leer(r).splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def lit(x):
    return "'" + x.replace("'", "''") + "'"


def corrida(nombre, antes, caen):
    """Corre casos() con la función cambiada en un subbloque; tienen que caer exactamente `caen`."""
    return f"""do $m$ declare d text; r jsonb; v text; begin
  begin
    {antes}
    r := pg_temp.correr(); raise exception 'DESHACER';
  exception when others then if sqlerrm <> 'DESHACER' then r := jsonb_build_array(jsonb_build_object('caso', sqlerrm, 'ok', false)); end if; end;
  select string_agg(x ->> 'caso', ',' order by x ->> 'caso') into v from jsonb_array_elements(r) x where not (x ->> 'ok')::boolean;
  insert into _r303 (caso, ok, det) values ({lit(nombre + ' → caen ' + ','.join(sorted(caen)))}, v is not distinct from {lit(','.join(sorted(caen)))}, 'cayeron: ' || coalesce(v, 'ninguno'));
end $m$;"""


def bateria_300():
    spec = importlib.util.spec_from_file_location('p300', R / 'scripts/sql/300_pruebas.py')
    m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
    m.MUT.clear()
    import contextlib, io
    b = io.StringIO(); argv, sys.argv = sys.argv, ['x']
    with contextlib.redirect_stdout(b):
        m.main()
    sys.argv = argv
    s = b.getvalue(); marca = "do $a$ begin execute (select t.v from _txt300 t where t.k = 'mig'); end $a$;"
    assert s.count(marca) == 1
    i = s.index('do $r$ declare v text; a text; begin'); j = s.index('end $r$;', i) + len('end $r$;')   # la vuelta atrás de la 300 no es de acá
    print(s[:i].replace(marca, marca + '\n' + cuerpo('supabase/migrations/303_fe_grupo_conserva_foto.sql')) + s[j:])


def main():
    if sys.argv[1:] == ['--bateria-300']:
        return bateria_300()
    corta = sys.argv[1:] == ['--corta']
    if corta:
        for n, (y, x, c) in MUT.items():
            MUT[n] = (y, x, {i for i in c if i[0] != 'X'} or c)
        MUT.pop('sin_otra_foto')   # solo la ven los casos X
        K.difference_update({'X1', 'X3'})
    s264, s300 = leer('scripts/sql/264_pruebas.sql'), leer('scripts/sql/300_pruebas.sql')
    siembra = s264[:s264.index('\n-- ── Datos ──')] + '\n' + s300[s300.index('create temp table _u300'):s300.index('create function pg_temp.casos()')]
    m303, r303 = cuerpo('supabase/migrations/303_fe_grupo_conserva_foto.sql'), cuerpo('scripts/sql/303_rollback.sql')
    for n, (y, _, _) in MUT.items():
        assert m303.count(y) == 1, n
    huella = "(select md5(prosrc) || proacl::text || obj_description(oid) from pg_proc where oid = " + lit(CON) + "::regprocedure)"
    t = f"""create temp table _t303 on commit drop as select $m303${m303}$m303$::text as mig, $r303${r303}$r303$::text as atras, {huella} as antes;
{corrida('ANTES: con la 273 la compra se cuenta dos veces', '', K)}
do $g$ declare v text; w text; begin
  foreach w in array array['cuerpo', 'ledger'] loop
    begin
      if w = 'ledger' then insert into supabase_migrations.schema_migrations (version, name) values ('303', 'x');
      else execute replace(pg_get_functiondef({lit(CON)}::regprocedure), 'ven el cruce de compras', 'ven el cruce'); end if;
      begin execute (select mig from _t303); v := 'corrió'; exception when others then v := sqlerrm; end;
      raise exception 'DESHACER';
    exception when others then if sqlerrm <> 'DESHACER' then v := sqlerrm; end if; end;
    insert into _r303 (caso, ok, det) values ('G guarda: ' || w, v like '303: %se para sin tocar nada', v);
  end loop;
end $g$;
do $a$ begin execute (select mig from _t303); end $a$;
insert into _r303 (caso, ok, det) select x ->> 'caso', (x ->> 'ok')::boolean, x ->> 'd' from jsonb_array_elements(pg_temp.correr() || pg_temp.fijos('X2 X4 X5')) x;
""" + '\n'.join(corrida('M ' + n, f"d := pg_get_functiondef({lit(CON)}::regprocedure); if length(d) - length(replace(d, {lit(y)}, '')) <> length({lit(y)}) then raise exception 'NOCALZA'; end if; "
                               f"execute replace(d, {lit(y)}, {lit(x)});", c) for n, (y, x, c) in MUT.items()) + f"""
do $v$ begin execute (select atras from _t303); end $v$;
insert into _r303 (caso, ok) select 'R vuelta atrás: cuerpo, permisos y comentario de la 273', antes = {huella} from _t303;"""
    s = leer('scripts/sql/303_pruebas.sql')
    for marca, x in (('\n-- @@SIEMBRA@@\n', siembra), ('\n-- @@CUERPO@@\n', t)):
        assert s.count(marca) == 1, marca
        s = s.replace(marca, '\n' + x + '\n')
    if corta:
        s = s.replace(" || pg_temp.fijos('X1 X3')", '').replace(" || pg_temp.fijos('X2 X4 X5')", '')
    print(s)


main()
