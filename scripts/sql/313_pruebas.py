#!/usr/bin/env python3
"""
Arma scripts/sql/313_pruebas.sql para correrlo en STAGING con el conector (siempre termina en error a propósito, con
«313-OK» o «313-FALLAN», y en ROLLBACK). No conecta a nada: imprime el SQL.

  python3 scripts/sql/313_pruebas.py

Cada mutación rompe la 313 EN la base dentro de un bloque que se deshace y tiene que hacer caer sus casos (R41).
"""
from __future__ import annotations
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/313_competencia_lider_califica.sql'
ATRAS = RAIZ / 'scripts/sql/313_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/313_pruebas.sql'

# nombre → (texto de la 313, reemplazo, caso que tiene que caer)
MUTACIONES: dict[str, tuple[str, str, str]] = {
    'agrega siempre': ('if (v_min_pts is not null or v_min_uds is not null) and', 'if true and', '01'),
    'cero es mínimo': ("nullif((v_c->>'minPuntos')::numeric, 0)", "(v_c->>'minPuntos')::numeric", '01'),
    'justo no califica': ('p.pts >= coalesce(v_min_pts, 0)', 'p.pts > coalesce(v_min_pts, 0)', '08'),
    'no mira unidades': ('p.uds >= coalesce(v_min_uds, 0)', 'true', '05'),
    'no mira puntos': ('p.pts >= coalesce(v_min_pts, 0) and', 'true and', '07'),
    'gana el primero': ('where c.si and c.pts = (select max(x.pts) from cal x where x.si)', 'where c.pts = (select max(x.pts) from cal x)', '05'),
    'nombra en el empate': ('case when count(*) = 1 then min(a.nombre) end', 'min(a.nombre)', '06'),
    'elige en el empate': ("when 1 then 'ganador' else 'empate' end", "else 'ganador' end", '06'),
    'resultado el último día': ("when v_hoy <= (v_c->>'fin')::date", "when v_hoy < (v_c->>'fin')::date", '04'),
    'repetido cuenta doble': ('(select sum(q.q) from q where q.prod in (select pr.prod from prods pr)', '(select sum(q.q) from q join prods pr on pr.prod = q.prod where true', '10'),
    'resultado sin todos los logins': ('when r.sin_res > 0 then', 'when false then', '11'),
    'líder sin saber': ('case when c.pts > 0 or r.sin_res = 0 then c.si end', 'c.si', '12'),
    'a quien no participa': ("and (v_out->>'participa')::boolean then", 'then', '13'),
    'ver como cualquiera': ("if public.get_my_role() is distinct from 'owner' then", 'if false then', '13'),
}


def cuerpo(p: Path) -> str:
    return '\n'.join(l for l in p.read_text(encoding='utf-8').splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def q(t: str) -> str:
    return "'" + t.replace("'", "''") + "'"


def mutaciones() -> str:
    src = MIG.read_text(encoding='utf-8')
    filas = []
    for nombre, (viejo, nuevo, caso) in MUTACIONES.items():
        if src.count(viejo) != 1:
            sys.exit(f'mutación «{nombre}»: el ancla no está una sola vez en la 313')
        filas.append(f'({q(nombre)}, {q(viejo)}, {q(nuevo)}, {q(caso)})')
    return """do $mut$
declare m record; d text; caen text; v text := '';
begin
  for m in select * from (values
    """ + ',\n    '.join(filas) + """) x(nombre, viejo, nuevo, caso) loop
    begin
      d := pg_get_functiondef('public.pos_mi_competencia(text,text,uuid)'::regprocedure);
      if position(m.viejo in d) = 0 then raise exception 'sin ancla'; end if;
      execute replace(d, m.viejo, m.nuevo);
      perform pg_temp.casos();
      select coalesce(string_agg(left(caso, 2), ',' order by n), '') into caen from _r313 where not ok;
      raise exception using errcode = 'P0313', message = caen;   -- deshace la mutación
    exception when sqlstate 'P0313' then caen := sqlerrm;
              when others then caen := 'error ' || sqlerrm;
    end;
    v := v || format('%s [%s] %s · ', m.nombre, caen, case when m.caso = any (string_to_array(caen, ',')) then 'muerde' else 'NO MUERDE' end);
  end loop;
  perform set_config('t313.mut', v, true);
end $mut$;"""


sql = BATERIA.read_text(encoding='utf-8')
for marca, texto in (('-- @@313@@', cuerpo(MIG)), ('-- @@MUT@@', mutaciones()), ('-- @@313R@@', cuerpo(ATRAS))):
    if sql.count('\n' + marca + '\n') != 1:
        sys.exit(f'313_pruebas.sql: falta el marcador «{marca}»')
    sql = sql.replace('\n' + marca + '\n', '\n' + texto + '\n')
print(sql)
