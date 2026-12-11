#!/usr/bin/env python3
"""
Arma scripts/sql/247_pruebas.sql (conteo v2: catálogo del jefe, área del producto, banda en el servidor) para correrlo en
STAGING con el conector (la 244 tiene que estar aplicada; todo termina en ROLLBACK). No conecta a nada: imprime el SQL.

  python3 scripts/sql/247_pruebas.py --armar             # batería entera + P2 + rollback; termina con «247-OK» o «247-FALLAN»
  python3 scripts/sql/247_pruebas.py --mutaciones --todo --en-base --min   # TODO en una llamada al conector (lo que se corrió):
                                                          # las mutaciones se hacen en la base sobre pg_get_functiondef
  python3 scripts/sql/247_pruebas.py --mutaciones [X …]  # UNA transacción: la 247, los casos 01–15 sin mutar (tienen que
                                                          # pasar) y, por cada mutación, un SAVEPOINT con la función rota,
                                                          # los casos otra vez y vuelta atrás. Termina con «247-MUT …».

Cada mutación rompe la 247 a propósito; tiene que hacer caer al menos sus casos (R41). Resultado de cada corrida: el
error final del bloque, que el conector muestra (la transacción se descarta igual).
"""
from __future__ import annotations
import re, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/247_inv_conteo_v2.sql'
ROLLBACK = RAIZ / 'scripts/sql/247_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/247_pruebas.sql'

# nombre → ([(texto de la 247, reemplazo)], casos que tienen que caer)
MUTACIONES: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    # pedidas por el coordinador
    'catalogo_jefe_trae_costo': ([("'id', p.id, 'nombre', p.nombre, 'unidad', p.unidad, 'area', p.area,",
                                   "'id', p.id, 'nombre', p.nombre, 'unidad', p.unidad, 'area', p.area, 'costo_manual', p.costo_manual,")], {'02'}),
    'aparato_recibe_banda': ([("jsonb_build_object('id', p.id, 'nombre', p.nombre, 'unidad', p.unidad, 'orden', pl.orden)",
                               "jsonb_build_object('id', p.id, 'nombre', p.nombre, 'unidad', p.unidad, 'orden', pl.orden, "
                               "'banda_min', (select b.minimo from public._inv_banda(lg.id, p.id) b), "
                               "'banda_max', (select b.maximo from public._inv_banda(lg.id, p.id) b))")], {'07'}),
    'barra_en_cocina_pasa': ([("   where not public._inv_area_admite(v.area, p.area) order by p.nombre limit 1;",
                               "   where false order by p.nombre limit 1;")], {'05'}),
    'jefe_barra_lee_cocina': ([("  if not public._inv_puede_configurar(p_local, p_area) then",
                                "  if not (public._inv_puede_configurar(p_local, 'barra') or public._inv_puede_configurar(p_local, 'cocina')) then")],
                              {'03'}),
    # propias
    'fuera_sin_confirmar_ancla': ([("  if e.aprobado_en is null and v_n > 0 then", "  if false then")], {'10'}),
    'confirma_otro_origen': ([("    if v_previo.dispositivo_id is not distinct from p_dispositivo and v_previo.perfil_id is not distinct from p_perfil then",
                               "    if true then")], {'11'}),
    'confirma_otra_cantidad': ([("\n           and l.cantidad = (x->>'cantidad')::numeric;", ";")], {'11'}),
    'sin_a_confirmar': ([("'reemplazo_a', v_prev, 'a_confirmar', public._inv_conteo_a_confirmar(v_id, v_revela));",
                          "'reemplazo_a', v_prev, 'a_confirmar', '[]'::jsonb);")], {'09'}),
    'confirmar_sin_i16': ([("  if e.perfil_id = auth.uid()\n     or exists (select 1 from public.employees x where x.id = e.empleado_id and x.profile_id = auth.uid()) then\n"
                            "    raise exception 'quien contó no confirma",
                            "  if false then\n    raise exception 'quien contó no confirma")], {'13'}),
    'vez_pasada_otro_local': ([("  if not found or lg.location_id <> p_local then", "  if not found then")], {'08'}),
    # ronda 2 del verificador: la vez pasada solo de un área que la sesión cuenta o configura
    'vez_pasada_cualquier_area': ([("  if not public._inv_ve_vez_pasada(p_local, lg.area) then", "  if false then")], {'08'}),
    'a_confirmar_revela_a_todos': ([("  v_revela := p_dispositivo is not null or public._inv_ve_vez_pasada(p_local, v_lugar.area);",
                                     "  v_revela := true;")], {'08'}),
}


def _sin_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def _marcar(sql: str, marca: str, cuerpo: str) -> str:
    sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: cuerpo, sql)
    if n != 1:
        sys.exit(f'247_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    return sql


def mig() -> str:
    return _sin_beg_com(MIG.read_text(encoding='utf-8'))


def funcion_mutada(nombre: str) -> str:
    """La(s) función(es) de la 247 que contienen el ancla, con el reemplazo, como «create or replace»."""
    src = MIG.read_text(encoding='utf-8')
    salida = []
    for viejo, nuevo in MUTACIONES[nombre][0]:
        if src.count(viejo) != 1:
            sys.exit(f'mutación {nombre}: el ancla no está (o está repetida) en la 247')
        i = src.index(viejo)
        a = max(src.rfind('\ncreate function ', 0, i), src.rfind('\ncreate or replace function ', 0, i)) + 1
        b = src.index('end $$;', i) + len('end $$;') if 'language plpgsql' in src[a:i] else src.index('$$;', i) + 3
        f = src[a:b].replace(viejo, nuevo)
        salida.append(re.sub(r'^create function ', 'create or replace function ', f))
    return '\n'.join(salida)


def _funcion_del_ancla(src: str, viejo: str) -> str:
    i = src.index(viejo)
    a = max(src.rfind('\ncreate function public.', 0, i), src.rfind('\ncreate or replace function public.', 0, i)) + 1
    return re.match(r'create (?:or replace )?function (public\.\w+\([^)]*\))', src[a:]).group(1)


def mutar_en_base(nombre: str, i: int) -> str:
    """La mutación hecha EN la base: toma la definición viva (pg_get_functiondef), cambia el ancla (sin importar la
    sangría) y la vuelve a crear. Así el SQL para el conector no repite cuerpos enteros. Si el ancla no está, la corrida
    queda marcada como error (no muerde = falla)."""
    src = MIG.read_text(encoding='utf-8')
    out = []
    for viejo, nuevo in MUTACIONES[nombre][0]:
        if src.count(viejo) != 1:
            sys.exit(f'mutación {nombre}: el ancla no está (o está repetida) en la 247')
        firma = _funcion_del_ancla(src, viejo)
        tipos = ','.join(x.strip().split()[1] for x in firma[firma.index('(') + 1:-1].split(',') if x.strip())
        patron = r'\s+'.join(re.escape(t) for t in viejo.split())
        q = lambda t: "'" + t.replace("'", "''") + "'"
        out.append(f"""do $mut$ declare d text := pg_get_functiondef({q(firma.split('(')[0] + '(' + tipos + ')')}::regprocedure); n text;
begin n := regexp_replace(d, {q(patron)}, {q(nuevo.replace(chr(92), chr(92) * 2))});
if n = d then raise exception '247 mutación {nombre}: el ancla no está en la base'; end if; execute n; end $mut$;""")
    return '\n'.join(out)


def armar() -> str:
    sql = BATERIA.read_text(encoding='utf-8')
    sql = _marcar(sql, '@@247@@', mig())
    sql = _marcar(sql, '@@247R@@', _sin_beg_com(ROLLBACK.read_text(encoding='utf-8')))
    return _marcar(sql, '@@247MUT@@', '')


def armar_mutaciones(nombres: list[str], todo: bool = False, en_base: bool = False) -> str:
    sql = BATERIA.read_text(encoding='utf-8')
    sql = _marcar(sql, '@@247@@', mig())
    corte = sql.index('-- @@247MUT@@')
    sql = sql[:corte]
    corridas = ['base'] + nombres
    partes = [sql, '-- ── mutaciones: cada una en un SAVEPOINT (setval no se deshace: guarda qué casos cayeron) ──']
    partes.append("""create function pg_temp.mascara() returns bigint language sql as $m$
  select coalesce(sum(1::bigint << split_part(caso, ' ', 1)::int) filter (where ok is not true), 0)
       + case when count(*) <> 15 then 1 else 0 end from _r247 $m$;""")
    for i, n in enumerate(corridas):
        partes.append(f'create temp sequence _m247_{i} minvalue 0 start 0;')
    for i, n in enumerate(corridas):
        mut = '' if n == 'base' else (funcion_mutada(n) if not en_base else mutar_en_base(n, i))
        partes.append(f"""savepoint m247;
{mut}
do $c$ begin
  perform pg_temp.casos();
  perform setval('_m247_{i}', pg_temp.mascara());
exception when others then
  perform setval('_m247_{i}', 1::bigint << 40);
  raise warning '247 mutación {n}: error % %', sqlstate, sqlerrm;
end $c$;
rollback to savepoint m247;""")
    esperadas = {n: sorted(MUTACIONES[n][1]) for n in nombres}
    filas = ',\n'.join(f"    ('{n}', '{','.join(esperadas.get(n, []))}', (select last_value from _m247_{i}))" for i, n in enumerate(corridas))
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
      v := v || format('%s: caen [%s] esperadas [%s] %s · ', r.nombre, caen, r.esperadas,
        case when string_to_array(r.esperadas, ',') <@ string_to_array(caen, ',') and (r.mascara >> 40) & 1 = 0 then 'MUERDE' else 'NO MUERDE' end);
    end if;
  end loop;
  v := format('247-MUT %s · %s', case when v_mal = 0 then 'TODAS MUERDEN' else v_mal || ' MAL' end, v);
  if {'false' if todo else 'true'} then raise exception '%', v; end if;
  perform set_config('t247.mut', v, true);
end $fin$;""")
    if todo:   # después de las mutaciones, la corrida normal entera (casos, P2, rollback) en la misma transacción
        resto = BATERIA.read_text(encoding='utf-8')
        resto = resto[resto.index('-- @@247MUT@@'):]
        resto = _marcar(resto, '@@247R@@', _sin_beg_com(ROLLBACK.read_text(encoding='utf-8')))
        partes.append(_marcar(resto, '@@247MUT@@', ''))
    else:
        partes.append('rollback;')
    return '\n'.join(partes)


def minimo(sql: str) -> str:
    """Para el conector: sin sangría ni líneas de comentario FUERA de los cuerpos $$ (los de adentro cuentan en el md5)."""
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
        print(minimo(armar()) if '--min' in args else armar())
    elif '--mutaciones' in args:
        pedidas = [a for a in args if not a.startswith('--')] or list(MUTACIONES)
        for n in pedidas:
            if n not in MUTACIONES:
                sys.exit(f'mutación desconocida: {n} (hay: {", ".join(MUTACIONES)})')
        sql = armar_mutaciones(pedidas, '--todo' in args, '--en-base' in args)
        print(minimo(sql) if '--min' in args else sql)
    else:
        sys.exit(__doc__)


if __name__ == '__main__':
    main()
