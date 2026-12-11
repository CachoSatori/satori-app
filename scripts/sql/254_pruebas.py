#!/usr/bin/env python3
"""
Arma scripts/sql/254_pruebas.sql (quién cuenta por área, no pisar lo aprobado, «Pedir reconteo») para correrlo en
STAGING con el conector (244/247/249 aplicadas; todo termina en ROLLBACK). No conecta a nada: imprime el SQL.

  python3 scripts/sql/254_pruebas.py --armar --min           # batería entera + P2 + rollback; termina con «254-OK» o «254-FALLAN»
  python3 scripts/sql/254_pruebas.py --mutaciones --todo --en-base --min   # TODO en una llamada al conector (lo que se corrió):
                                                          # las mutaciones se hacen en la base sobre pg_get_functiondef
  python3 scripts/sql/254_pruebas.py --mutaciones [X …]  # UNA transacción: la 254, los casos 01–12 sin mutar (tienen que
                                                          # pasar) y, por cada mutación, un SAVEPOINT con la función rota,
                                                          # los casos otra vez y vuelta atrás. Termina con «254-MUT …».

Cada mutación rompe la 254 a propósito; tiene que hacer caer al menos sus casos (R41). Resultado de cada corrida: el
error final del bloque, que el conector muestra (la transacción se descarta igual).
"""
from __future__ import annotations
import re, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/254_inv_conteo_permisos_reconteo.sql'
ROLLBACK = RAIZ / 'scripts/sql/254_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/254_pruebas.sql'

# nombre → ([(texto de la 254, reemplazo)], casos que tienen que caer)
MUTACIONES: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    # pedidas por el coordinador
    'contador_cuenta': ([("(select public.get_my_role())::text not in ('contador', 'proveedor')",
                          "(select public.get_my_role())::text not in ('proveedor')")], {'01'}),
    # la regla vieja de la 244: todo rol activo menos proveedor cuenta cualquier área
    'vuelve_regla_244': ([("(select public.get_my_role())::text not in ('contador', 'proveedor')",
                           "(select public.get_my_role())::text not in ('proveedor')"),
                          ("    and (public._inv_puede_configurar(p_local, p_area)", "    and (true or public._inv_puede_configurar(p_local, p_area)")],
                         {'01', '02', '03'}),
    'barman_cuenta_cocina': ([("or (p_area = 'barra' and (select public.get_my_role())::text in ('barman', 'barback'))",
                               "or ((select public.get_my_role())::text in ('barman', 'barback'))")], {'02'}),
    'pisa_lo_aprobado': ([("    if found and v_vig.aprobado_en is not null and v_vig.reconteo_en is null then",
                           "    if false then")], {'05'}),
    # «un reconteo sin pedido entra»: el pedido se lee de CUALQUIER envío del lugar y fecha (queda abierto para siempre)
    'reconteo_sin_pedido_entra': ([("    if found and v_vig.aprobado_en is not null and v_vig.reconteo_en is null then",
                                    "    if found and v_vig.aprobado_en is not null and not exists (select 1 from public.inv_conteo_envios z"
                                    " where z.lugar_id = v_lugar.id and z.fecha_conteo = v_fecha and z.reconteo_en is not null) then")], {'08'}),
    # propias
    'enviar_todas_las_areas': ([("    from unnest(array['barra', 'cocina']) a where public._inv_puede_contar_area(p_local, a);",
                                 "    from unnest(array['barra', 'cocina']) a where public._inv_puede_contar(p_local);")], {'02'}),
    'catalogo_sin_area': ([("  if not public._inv_puede_contar_area(p_local, p_area) then   -- 254: por área",
                            "  if not public._inv_puede_contar(p_local) then")], {'02'}),
    'jefe_no_cuenta': ([("    and (public._inv_puede_configurar(p_local, p_area)", "    and (false")], {'03'}),
    'aprueba_con_reconteo': ([("  if e.aprobado_en is null and e.reconteo_en is not null then", "  if false then")], {'09'}),
    'reconteo_cualquier_rol': ([("    raise exception 'pide reconteo el owner o el manager del local' using errcode = '42501';",
                                 "    null;")], {'06'}),
    'reconteo_sin_motivo': ([("  if length(v_motivo) < 3 or length(v_motivo) > 200 then", "  if false then")], {'06'}),
    'reconteo_fecha_cerrada': ([("  if public._inv_hoy_cr() > e.fecha_conteo + 1 then", "  if false then")], {'10'}),
    'revision_sin_reconteo': ([("             'reconteo', case when e.reconteo_en is not null then jsonb_build_object(",
                                "             'reconteo', case when false then jsonb_build_object(")], {'07'}),
}


def _sin_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def _marcar(sql: str, marca: str, cuerpo: str) -> str:
    sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: cuerpo, sql)
    if n != 1:
        sys.exit(f'254_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    return sql


def mig() -> str:
    return _sin_beg_com(MIG.read_text(encoding='utf-8'))


def funcion_mutada(nombre: str) -> str:
    """La(s) función(es) de la 254 que contienen el ancla, con el reemplazo, como «create or replace»."""
    src = MIG.read_text(encoding='utf-8')
    salida = []
    for viejo, nuevo in MUTACIONES[nombre][0]:
        if src.count(viejo) != 1:
            sys.exit(f'mutación {nombre}: el ancla no está (o está repetida) en la 254')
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
            sys.exit(f'mutación {nombre}: el ancla no está (o está repetida) en la 254')
        firma = _funcion_del_ancla(src, viejo)
        tipos = ','.join(x.strip().split()[1] for x in firma[firma.index('(') + 1:-1].split(',') if x.strip())
        patron = r'\s+'.join(re.escape(t) for t in viejo.split())
        q = lambda t: "'" + t.replace("'", "''") + "'"
        out.append(f"""do $mut$ declare d text := pg_get_functiondef({q(firma.split('(')[0] + '(' + tipos + ')')}::regprocedure); n text;
begin n := regexp_replace(d, {q(patron)}, {q(nuevo.replace(chr(92), chr(92) * 2))});
if n = d then raise exception '254 mutación {nombre}: el ancla no está en la base'; end if; execute n; end $mut$;""")
    return '\n'.join(out)


def armar() -> str:
    sql = BATERIA.read_text(encoding='utf-8')
    sql = _marcar(sql, '@@254@@', mig())
    sql = _marcar(sql, '@@254R@@', _sin_beg_com(ROLLBACK.read_text(encoding='utf-8')))
    return _marcar(sql, '@@254MUT@@', '')


def armar_mutaciones(nombres: list[str], todo: bool = False, en_base: bool = False) -> str:
    sql = BATERIA.read_text(encoding='utf-8')
    sql = _marcar(sql, '@@254@@', mig())
    corte = sql.index('-- @@254MUT@@')
    sql = sql[:corte]
    corridas = ['base'] + nombres
    partes = [sql, '-- ── mutaciones: cada una en un SAVEPOINT (setval no se deshace: guarda qué casos cayeron) ──']
    partes.append("""create function pg_temp.mascara() returns bigint language sql as $m$
  select coalesce(sum(1::bigint << split_part(caso, ' ', 1)::int) filter (where ok is not true), 0)
       + case when count(*) <> 12 then 1 else 0 end from _r254 $m$;""")
    for i, n in enumerate(corridas):
        partes.append(f'create temp sequence _m254_{i} minvalue 0 start 0;')
    for i, n in enumerate(corridas):
        mut = '' if n == 'base' else (funcion_mutada(n) if not en_base else mutar_en_base(n, i))
        partes.append(f"""savepoint m254;
{mut}
do $c$ begin
  perform pg_temp.casos();
  perform setval('_m254_{i}', pg_temp.mascara());
exception when others then
  perform setval('_m254_{i}', 1::bigint << 40);
  raise warning '254 mutación {n}: error % %', sqlstate, sqlerrm;
end $c$;
rollback to savepoint m254;""")
    esperadas = {n: sorted(MUTACIONES[n][1]) for n in nombres}
    filas = ',\n'.join(f"    ('{n}', '{','.join(esperadas.get(n, []))}', (select last_value from _m254_{i}))" for i, n in enumerate(corridas))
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
  v := format('254-MUT %s · %s', case when v_mal = 0 then 'TODAS MUERDEN' else v_mal || ' MAL' end, v);
  if {'false' if todo else 'true'} then raise exception '%', v; end if;
  perform set_config('t254.mut', v, true);
end $fin$;""")
    if todo:   # después de las mutaciones, la corrida normal entera (casos, P2, rollback) en la misma transacción
        resto = BATERIA.read_text(encoding='utf-8')
        resto = resto[resto.index('-- @@254MUT@@'):]
        resto = _marcar(resto, '@@254R@@', _sin_beg_com(ROLLBACK.read_text(encoding='utf-8')))
        partes.append(_marcar(resto, '@@254MUT@@', ''))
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
