#!/usr/bin/env python3
"""
Arma scripts/sql/251_pruebas.sql («Ubicar productos») para correrlo en STAGING con el conector (244, 247 y 249
aplicadas; todo termina en ROLLBACK). No conecta a nada: imprime el SQL.

  python3 scripts/sql/251_pruebas.py --armar [--min]              # batería + P2 + rollback: «251-OK» o «251-FALLAN»
  python3 scripts/sql/251_pruebas.py --mutaciones [X …] [--min]   # en la MISMA transacción: los casos sin mutar y, por
                                                                  # cada mutación, un SAVEPOINT con la función rota en la
                                                                  # base (pg_get_functiondef), los casos otra vez y vuelta
                                                                  # atrás; después la corrida normal. El mensaje final
                                                                  # trae «251-MUT TODAS MUERDEN» o cuál no muerde.
"""
from __future__ import annotations
import re, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/251_inv_ubicar_productos.sql'
ROLLBACK = RAIZ / 'scripts/sql/251_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/251_pruebas.sql'
N_CASOS = 11

# nombre → ([(texto de la 251, reemplazo)], casos que tienen que caer)
MUTACIONES: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    # pedidas por el coordinador
    'jefe_barra_ve_cocina': ([("  if not (public._inv_puede_configurar(p_local, p_area) or public._inv_conteo_gerencia(p_local)) then",
                               "  if not (public._inv_puede_configurar(p_local, 'barra') or public._inv_conteo_gerencia(p_local)) then")], {'02'}),
    'jefe_barra_decide_cocina': ([("  if not public._inv_puede_configurar(u.location_id, u.area) then",
                                   "  if not public._inv_puede_configurar(u.location_id, 'barra') then")], {'02'}),
    'va_aca_a_otro_lugar': ([("    v_log := public._inv_ubicar_poner(u.lugar_id, u.producto_id, v_log);\n    v_log := public._inv_ubicar_cerrar(u.id, 'confirmada'",
                              "    v_log := public._inv_ubicar_poner((select x.id from public.inv_lugares x where x.location_id = u.location_id and x.area = u.area and x.baja_en is null order by x.orden limit 1), u.producto_id, v_log);\n    v_log := public._inv_ubicar_cerrar(u.id, 'confirmada'")],
                            {'03'}),
    'deshacer_no_reactiva': ([("    update public.inv_producto_lugar set activo = true, baja_por = null, baja_en = null where id = v_id;",
                               "    null;")], {'06'}),
    'deshacer_no_devuelve_propuesta': ([("     where id = (x->>'id')::uuid;", "     where false;")], {'04', '06'}),
    'cocina_en_barra': ([("  if not public._inv_area_admite(v.area, p.area) then", "  if false then"),
                         ("  if not public._inv_area_admite(p_area, p.area) then", "  if false then")], {'05'}),
    'otro_lugar_de_otra_area': ([("d.location_id <> u.location_id or d.area <> u.area then", "d.location_id <> u.location_id then")], {'05'}),
    'respuesta_con_costo': ([("jsonb_build_object('producto_id', p.id, 'nombre', p.nombre, 'unidad', p.unidad) order by p.nombre, p.id)",
                              "jsonb_build_object('producto_id', p.id, 'nombre', p.nombre, 'unidad', p.unidad, 'costo', p.costo_manual) order by p.nombre, p.id)")],
                            {'10'}),
    # propias
    'deshacer_ajeno': ([("  if a.por is distinct from auth.uid() then", "  if false then")], {'09'}),
    'deshacer_pisa_lo_posterior': ([("              and b.deshecha_en is null and (b.en, b.id) > (a.en, a.id)) then", "              and false) then")], {'09'}),
    'fuera_no_marca': ([("    insert into public.inv_area_fuera (location_id, area, producto_id, por) values (p_local, p_area, p_producto, auth.uid())\n    returning id into v_id;",
                         "    v_id := null;")], {'07'}),
}


def _sin_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def _marcar(sql: str, marca: str, cuerpo: str) -> str:
    sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: cuerpo, sql)
    if n != 1:
        sys.exit(f'251_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    return sql


def _firma(src: str, viejo: str) -> str:
    i = src.index(viejo)
    a = src.rfind('\ncreate function public.', 0, i) + 1
    m = re.match(r'create function (public\.\w+)\(([^)]*)\)', src[a:], re.S)
    tipos = []
    for arg in m.group(2).split(','):
        partes = arg.strip().split()
        if partes:
            tipos.append(partes[1])
    return f"{m.group(1)}({','.join(tipos)})"


def mutar_en_base(nombre: str) -> str:
    src = MIG.read_text(encoding='utf-8')
    out = []
    q = lambda t: "'" + t.replace("'", "''") + "'"
    for viejo, nuevo in MUTACIONES[nombre][0]:
        if src.count(viejo) != 1:
            sys.exit(f'mutación {nombre}: el ancla no está (o está repetida) en la 251')
        patron = r'\s+'.join(re.escape(t) for t in viejo.split())
        out.append(f"""do $mut$ declare d text := pg_get_functiondef({q(_firma(src, viejo))}::regprocedure); n text;
begin n := regexp_replace(d, {q(patron)}, {q(nuevo.replace(chr(92), chr(92) * 2))});
if n = d then raise exception '251 mutación {nombre}: el ancla no está en la base'; end if; execute n; end $mut$;""")
    return '\n'.join(out)


def armar(nombres: list[str] | None = None) -> str:
    sql = BATERIA.read_text(encoding='utf-8')
    sql = _marcar(sql, '@@251@@', _sin_beg_com(MIG.read_text(encoding='utf-8')))
    sql = _marcar(sql, '@@251R@@', _sin_beg_com(ROLLBACK.read_text(encoding='utf-8')))
    if not nombres:
        return _marcar(sql, '@@251MUT@@', '')
    corridas = ['base'] + nombres
    partes = [f"""create function pg_temp.mascara() returns bigint language sql as $m$
  select coalesce(sum(1::bigint << split_part(caso, ' ', 1)::int) filter (where ok is not true), 0)
       + case when count(*) <> {N_CASOS} then 1 else 0 end from _r251 $m$;"""]
    for i, _ in enumerate(corridas):
        partes.append(f'create temp sequence _m251_{i} minvalue 0 start 0;')
    for i, n in enumerate(corridas):
        mut = '' if n == 'base' else mutar_en_base(n)
        partes.append(f"""savepoint m251;
{mut}
do $c$ begin
  perform pg_temp.casos();
  perform setval('_m251_{i}', pg_temp.mascara());
exception when others then
  perform setval('_m251_{i}', 1::bigint << 40);
  raise warning '251 mutación {n}: error % %', sqlstate, sqlerrm;
end $c$;
rollback to savepoint m251;""")
    filas = ',\n'.join(f"    ('{n}', '{','.join(sorted(MUTACIONES[n][1])) if n != 'base' else ''}', (select last_value from _m251_{i}))"
                       for i, n in enumerate(corridas))
    partes.append(f"""do $fin$
declare r record; v text := ''; v_mal int := 0; caen text;
begin
  for r in select * from (values
{filas}) x(nombre, esperadas, mascara) loop
    select coalesce(string_agg(lpad(b::text, 2, '0'), ',' order by b), '') into caen
      from generate_series(0, 40) b where (r.mascara >> b) & 1 = 1;
    if r.nombre = 'base' then
      if r.mascara <> 0 then v_mal := v_mal + 1; end if;
      v := v || format('base: caen [%s] %s · ', caen, case when r.mascara = 0 then 'OK' else 'MAL' end);
    else
      if not (string_to_array(r.esperadas, ',') <@ string_to_array(caen, ',')) or (r.mascara >> 40) & 1 = 1 then v_mal := v_mal + 1; end if;
      v := v || format('%s: caen [%s] %s · ', r.nombre, caen,
        case when string_to_array(r.esperadas, ',') <@ string_to_array(caen, ',') and (r.mascara >> 40) & 1 = 0 then 'MUERDE' else 'NO MUERDE' end);
    end if;
  end loop;
  perform set_config('t251.mut', format('251-MUT %s · %s', case when v_mal = 0 then 'TODAS MUERDEN' else v_mal || ' MAL' end, v), true);
end $fin$;""")
    sql = _marcar(sql, '@@251MUT@@', '\n'.join(partes))
    # una mutación que no muerde hace fallar la corrida
    return sql.replace("  if v_tot <> v_esp or v_ok <> v_tot then",
                       "  if v_tot <> v_esp or v_ok <> v_tot or coalesce(current_setting('t251.mut', true), '') ~ '(NO MUERDE|MAL)' then")


def minimo(sql: str) -> str:
    """Para el conector: sin sangría ni comentarios FUERA de los cuerpos $$."""
    out, dentro = [], False
    for l in sql.splitlines():
        t = l.strip()
        if t and (dentro or not t.startswith('--')):
            out.append(t)
        if t.count('$$') % 2 == 1:
            dentro = not dentro
    return '\n'.join(out)


def main() -> None:
    args = sys.argv[1:]
    if '--armar' in args:
        sql = armar()
    elif '--mutaciones' in args:
        pedidas = [a for a in args if not a.startswith('--')] or list(MUTACIONES)
        for n in pedidas:
            if n not in MUTACIONES:
                sys.exit(f'mutación desconocida: {n} (hay: {", ".join(MUTACIONES)})')
        sql = armar(pedidas)
    else:
        sys.exit(__doc__)
    print(minimo(sql) if '--min' in args else sql)


if __name__ == '__main__':
    main()
