#!/usr/bin/env python3
"""
Arma scripts/sql/255_pruebas.sql (mix y tapas por persona, A-001) para correrlo en STAGING con el conector (ledger ≥ 254;
todo termina en ROLLBACK). No conecta a nada: imprime el SQL.

  python3 scripts/sql/255_pruebas.py --armar --min           # batería entera + P2 + rollback; termina con «255-OK» o «255-FALLAN»
  python3 scripts/sql/255_pruebas.py --mutaciones --todo --en-base --min   # TODO en una llamada al conector: las mutaciones
                                                          # (en la base, sobre pg_get_functiondef) y después la corrida normal
  python3 scripts/sql/255_pruebas.py --mutaciones [X …]  # UNA transacción: la 255, los casos sintéticos (01, 03–12) sin mutar (tienen que
                                                          # pasar) y, por cada mutación, un SAVEPOINT con la función rota.

Cada mutación rompe la 255 a propósito; tiene que hacer caer al menos sus casos (R41).
"""
from __future__ import annotations
import re, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/255_ventas_mix_tapas.sql'
ROLLBACK = RAIZ / 'scripts/sql/255_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/255_pruebas.sql'

# nombre → ([(texto de la 255, reemplazo)], casos que tienen que caer)
MUTACIONES: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    'combo_sin_rinde': ([("coalesce(sum(l.uds * l.rinde) filter (where l.tipo = 'v' and l.clase = 'combo'), 0)",
                          "coalesce(sum(l.uds) filter (where l.tipo = 'v' and l.clase = 'combo'), 0)")], {'03'}),
    'cero_es_vendida': ([("case when coalesce(ln.monto, 0) > 0 and (ln.familia is null or ln.familia not in (6, 17, 20)) then 'v'",
                          "case when (ln.familia is null or ln.familia not in (6, 17, 20)) then 'v'")], {'03'}),
    'clase_ignora_codigo': ([("else coalesce(a.clase_mix, fa.clase_mix, 'sin_clase') end as clase,",
                              "else coalesce(fa.clase_mix, 'sin_clase') end as clase,")], {'03'}),
    'duenos_adentro': ([("case when lt.n is not null and lt.neta_duenos > 0 and lt.neta_duenos * 2 > lt.neta then 'duenos'",
                         "case when false then 'duenos'")], {'04'}),
    'menu_adentro': ([("when coalesce(lt.menu, false) then 'menu' end,", "when false then 'menu' end,")], {'04'}),
    'noche_abierta_por_reloj': ([("when s.abierto and s.turno_caja = 'noche' and s.hora < 7 then s.dia_cr - 1",
                                  "when false then s.dia_cr - 1")], {'05'}),
    'turno_por_reloj': ([("case w.caja when '111' then 'mañana' when '222' then 'noche' end as turno_caja",
                          "null::text as turno_caja")], {'05'}),
    'sin_pax_en_grupos': ([("from b where b.pax > 0", "from b where b.pax >= 0")], {'06'}),
    'manager_otro_local': ([("if v_rol = 'manager' and not public.puede_ver_local(p_local) then   -- 255: el manager, solo su local",
                             "if false then")], {'08'}),
    'equipo_sin_regla_de_4': ([("'equipo', (select case when cu.n >= p_k then (", "'equipo', (select case when cu.n >= 1 then (")], {'09'}),
    'yo_son_todos': ([("select pc.clave = any (coalesce(p_yo, array[]::text[])) as soy", "select true as soy")], {'09'}),
    'envoltura_borra_clase': ([("(select a.clase_mix from public.pos_producto_ajustes a", "(select null::text from public.pos_producto_ajustes a")], {'11'}),
}


def _sin_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def _marcar(sql: str, marca: str, cuerpo: str) -> str:
    sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: cuerpo, sql)
    if n != 1:
        sys.exit(f'255_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    return sql


def mig() -> str:
    return _sin_beg_com(MIG.read_text(encoding='utf-8'))


def funcion_mutada(nombre: str) -> str:
    """La(s) función(es) de la 255 que contienen el ancla, con el reemplazo, como «create or replace»."""
    src = MIG.read_text(encoding='utf-8')
    salida = []
    for viejo, nuevo in MUTACIONES[nombre][0]:
        if src.count(viejo) != 1:
            sys.exit(f'mutación {nombre}: el ancla no está (o está repetida) en la 255')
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
            sys.exit(f'mutación {nombre}: el ancla no está (o está repetida) en la 255')
        firma = _funcion_del_ancla(src, viejo)
        tipos = ','.join(x.strip().split()[1] for x in firma[firma.index('(') + 1:-1].split(',') if x.strip())
        patron = r'\s+'.join(re.escape(t) for t in viejo.split())
        q = lambda t: "'" + t.replace("'", "''") + "'"
        out.append(f"""do $mut$ declare d text := pg_get_functiondef({q(firma.split('(')[0] + '(' + tipos + ')')}::regprocedure); n text;
begin n := regexp_replace(d, {q(patron)}, {q(nuevo.replace(chr(92), chr(92) * 2))});
if n = d then raise exception '255 mutación {nombre}: el ancla no está en la base'; end if; execute n; end $mut$;""")
    return '\n'.join(out)


def armar() -> str:
    sql = BATERIA.read_text(encoding='utf-8')
    sql = _marcar(sql, '@@255@@', mig())
    sql = _marcar(sql, '@@255R@@', _sin_beg_com(ROLLBACK.read_text(encoding='utf-8')))
    return _marcar(sql, '@@255MUT@@', '')


def armar_mutaciones(nombres: list[str], todo: bool = False, en_base: bool = False) -> str:
    sql = BATERIA.read_text(encoding='utf-8')
    sql = _marcar(sql, '@@255@@', mig())
    corte = sql.index('-- @@255MUT@@')
    sql = sql[:corte]
    corridas = ['base'] + nombres
    partes = [sql, '-- ── mutaciones: cada una en un SAVEPOINT (setval no se deshace: guarda qué casos cayeron) ──']
    partes.append("""create function pg_temp.mascara() returns bigint language sql as $m$
  select coalesce(sum(1::bigint << split_part(caso, ' ', 1)::int) filter (where ok is not true), 0)
       + case when count(*) <> 11 then 1 else 0 end from _r255 $m$;""")
    for i, n in enumerate(corridas):
        partes.append(f'create temp sequence _m255_{i} minvalue 0 start 0;')
    for i, n in enumerate(corridas):
        mut = '' if n == 'base' else (funcion_mutada(n) if not en_base else mutar_en_base(n, i))
        partes.append(f"""savepoint m255;
{mut}
do $c$ begin
  perform pg_temp.casos();
  perform setval('_m255_{i}', pg_temp.mascara());
exception when others then
  perform setval('_m255_{i}', 1::bigint << 40);
  raise warning '255 mutación {n}: error % %', sqlstate, sqlerrm;
end $c$;
rollback to savepoint m255;""")
    esperadas = {n: sorted(MUTACIONES[n][1]) for n in nombres}
    filas = ',\n'.join(f"    ('{n}', '{','.join(esperadas.get(n, []))}', (select last_value from _m255_{i}))" for i, n in enumerate(corridas))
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
  v := format('255-MUT %s · %s', case when v_mal = 0 then 'TODAS MUERDEN' else v_mal || ' MAL' end, v);
  if {'false' if todo else 'true'} then raise exception '%', v; end if;
  perform set_config('t255.mut', v, true);
end $fin$;""")
    if todo:   # después de las mutaciones, la corrida normal entera (casos, P2, rollback) en la misma transacción
        resto = BATERIA.read_text(encoding='utf-8')
        resto = resto[resto.index('-- @@255MUT@@'):]
        resto = _marcar(resto, '@@255R@@', _sin_beg_com(ROLLBACK.read_text(encoding='utf-8')))
        partes.append(_marcar(resto, '@@255MUT@@', ''))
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
