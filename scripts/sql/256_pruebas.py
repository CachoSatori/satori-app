#!/usr/bin/env python3
"""
Arma scripts/sql/256_pruebas.sql para correrlo en STAGING con el conector (254 aplicada; todo termina en ROLLBACK).
No conecta a nada: imprime el SQL.

  python3 scripts/sql/256_pruebas.py --min [--aplicada]   # --aplicada: la 256 ya está en la base (no la vuelve a aplicar);
                                                # casos 01–11 + todas las mutaciones (cada una en un SAVEPOINT, hecha
                                                # en la base sobre pg_get_functiondef) en UNA transacción. Termina con
                                                # «256-OK …» o «256-FALLAN …» (el error final que muestra el conector).

Cada mutación rompe la 256 a propósito; tiene que hacer caer al menos sus casos (R41).
"""
from __future__ import annotations
import re, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/256_inv_conteo_menores_254.sql'
RB256 = RAIZ / 'scripts/sql/256_rollback.sql'
RB254 = RAIZ / 'scripts/sql/254_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/256_pruebas.sql'

# nombre → (firma, texto de la 256, reemplazo, casos que tienen que caer)
MUTACIONES: dict[str, tuple[str, str, str, set[str]]] = {
    # M3 deshecho: el parcial vuelve a pisar el aprobado con reconteo
    'parcial_pisa_aprobado': ('public._inv_conteo_guardar(text,text[],uuid,uuid,jsonb)',
        "v_vig.reconteo_en is not null and v_tipo = 'parcial' then", "v_vig.reconteo_en is not null and false then", {'02'}),
    # demasiado: frena cualquier parcial con reconteo pedido, aunque no haya aprobado
    'parcial_frena_sin_aprobar': ('public._inv_conteo_guardar(text,text[],uuid,uuid,jsonb)',
        "if found and v_vig.aprobado_en is not null and v_vig.reconteo_en is not null and v_tipo = 'parcial' then",
        "if found and v_vig.reconteo_en is not null and v_tipo = 'parcial' then", {'04'}),
    # demasiado: frena también el completo del reconteo
    'frena_el_completo': ('public._inv_conteo_guardar(text,text[],uuid,uuid,jsonb)',
        "v_vig.reconteo_en is not null and v_tipo = 'parcial' then", "v_vig.reconteo_en is not null and v_tipo <> 'prueba' then", {'03'}),
    # M1 deshecho: la pantalla vuelve a recibir las dos áreas
    'mis_areas_todas': ('public.inv_conteo_mis_areas(text)',
        "where auth.uid() is not null and public._inv_puede_contar_area(p_local, a)", "where auth.uid() is not null", {'05'}),
}


def _sin_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def _marcar(sql: str, marca: str, cuerpo: str) -> str:
    sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: cuerpo, sql)
    if n != 1:
        sys.exit(f'256_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    return sql


def mutar_en_base(nombre: str) -> str:
    firma, viejo, nuevo, _ = MUTACIONES[nombre]
    if MIG.read_text(encoding='utf-8').count(viejo) != 1:
        sys.exit(f'mutación {nombre}: el ancla no está (o está repetida) en la 256')
    q = lambda t: "'" + t.replace("'", "''") + "'"
    patron = r'\s+'.join(re.escape(t) for t in viejo.split())
    return (f"do $mut$ declare d text := pg_get_functiondef({q(firma)}::regprocedure); n text;\n"
            f"begin n := regexp_replace(d, {q(patron)}, {q(nuevo)});\n"
            f"if n = d then raise exception '256 mutación {nombre}: el ancla no está en la base'; end if; execute n; end $mut$;")


def mutaciones() -> str:
    corridas = ['base'] + list(MUTACIONES)
    partes = ["""create function pg_temp.mascara() returns bigint language sql as $m$
  select coalesce(sum(1::bigint << split_part(caso, ' ', 1)::int) filter (where ok is not true), 0)
       + case when count(*) <> 6 then 1 else 0 end from _r256 $m$;"""]
    for i, _ in enumerate(corridas):
        partes.append(f'create temp sequence _m256_{i} minvalue 0 start 0;')
    for i, n in enumerate(corridas):
        partes.append(f"""savepoint m256;
{'' if n == 'base' else mutar_en_base(n)}
do $c$ begin
  perform pg_temp.casos();
  perform setval('_m256_{i}', pg_temp.mascara());
exception when others then
  perform setval('_m256_{i}', 1::bigint << 40);
  raise warning '256 mutación {n}: error % %', sqlstate, sqlerrm;
end $c$;
rollback to savepoint m256;""")
    filas = ',\n'.join(f"    ('{n}', '{','.join(sorted(MUTACIONES[n][3])) if n != 'base' else ''}', (select last_value from _m256_{i}))"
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
      v := v || format('%s: caen [%s] esperadas [%s] %s · ', r.nombre, caen, r.esperadas,
        case when string_to_array(r.esperadas, ',') <@ string_to_array(caen, ',') and (r.mascara >> 40) & 1 = 0 then 'MUERDE' else 'NO MUERDE' end);
    end if;
  end loop;
  perform set_config('t256.mut', format('256-MUT %s · %s', case when v_mal = 0 then 'TODAS MUERDEN' else v_mal || ' MAL' end, v), true);
end $fin$;""")
    return '\n'.join(partes)


def armar(aplicada: bool = False) -> str:
    sql = BATERIA.read_text(encoding='utf-8')
    sql = _marcar(sql, '@@256@@', _sin_beg_com(MIG.read_text(encoding='utf-8')) if not aplicada else
                  "do $ya$ begin if to_regprocedure('public.inv_conteo_mis_areas(text)') is null then "
                  "raise exception '256_pruebas --aplicada: la 256 no está aplicada'; end if; end $ya$;")
    sql = _marcar(sql, '@@256MUT@@', mutaciones())
    for marca, archivo, delim in (('@@256R@@', RB256, '$texto256$'), ('@@254R@@', RB254, '$texto254$')):
        cuerpo = minimo(_sin_beg_com(archivo.read_text(encoding='utf-8')))
        if delim in cuerpo:
            sys.exit(f'{archivo.name} contiene {delim}')
        sql = _marcar(sql, marca, cuerpo)
    return sql


def minimo(sql: str) -> str:
    """Para el conector: sin sangría ni líneas de comentario FUERA de los cuerpos (los de adentro cuentan en el md5)."""
    out, dentro = [], None
    for l in sql.splitlines():
        t = l.strip()
        if t and (dentro or not t.startswith('--')):
            out.append(l if dentro else t)
        for m in re.finditer(r'\$\w*\$', l):
            if dentro is None: dentro = m.group(0)
            elif m.group(0) == dentro: dentro = None
    return '\n'.join(out)


if __name__ == '__main__':
    if '--armar' not in sys.argv and '--min' not in sys.argv:
        sys.exit(__doc__)
    sql = armar('--aplicada' in sys.argv)
    print(minimo(sql) if '--min' in sys.argv else sql)
