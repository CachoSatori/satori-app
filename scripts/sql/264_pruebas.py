#!/usr/bin/env python3
"""
Arma scripts/sql/264_pruebas.sql (mig 264, pago ↔ FE exacta 1 a 1) para correrlo en STAGING con el conector (ledger 263,
sin la 264; todo termina en ROLLBACK). No conecta a nada: imprime el SQL. Nunca contra PROD.

  python3 scripts/sql/264_pruebas.py --armar [--conector]   # batería entera con las mutaciones adentro (R41); la salida es
                                                          # la tabla de casos (ok / FALLA). --conector: sin comentarios
  python3 scripts/sql/264_pruebas.py --lista              # mutaciones y casos que tienen que caer
"""
from __future__ import annotations
import re, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/264_fe_pago_exacta_1a1.sql'
ROLLBACK = RAIZ / 'scripts/sql/264_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/264_pruebas.sql'

# nombre → (función de la 264 (o None: sentencia suelta), texto, reemplazo, casos que tienen que caer). La mutación se
# hace EN LA BASE sobre el cuerpo vivo (pg_get_functiondef + replace), dentro de un subbloque que se deshace.
_EX = 'public._fe_pago_exactas(text,jsonb)'
_CF = 'public.fe_pago_exacta_confirmar(uuid)'
MUTACIONES: dict[str, tuple[str | None, str, str, set[str]]] = {
    # reutilizar la FE: una FE ya tomada vuelve a ofrecerse a otro pago
    'reutiliza': (_EX, 'if r.cid = any (v_fes) then', 'if false then', {'Q', 'J2'}),
    # sin el empate: dos pagos iguales a la misma distancia → se ofrece igual (al primero)
    'sin_empate': (_EX, "tipo := case when n_pagos = 1 then 'exacta' else 'empate' end;", "tipo := 'exacta';", {'C'}),
    # sin la ventana de 7 días
    'sin_ventana': (_EX, 'where abs(p.fp - f.fem) <= 7', 'where abs(p.fp - f.fem) <= 70', {'D'}),
    # desempate al revés: el más LEJANO en días primero
    'sin_cercania': (_EX, 'order by par.d, min(par.dif)', 'order by par.d desc, min(par.dif)', {'B'}),
    # el margen general (₡100) en vez de ±₡1
    'margen_ancho': (_EX, "then 1 else 0.01 end", "then 100 else 1 end", {'E'}),
    # sin excluir los pagos con recepción (foto factura)
    'con_recepcion': (_EX, 'and not exists (select 1 from rm where rm.mov = m.id)', '', {'F'}),
    # confirmar une la primera pareja que haya, sea de ese pago o no
    'confirma_cualquiera': (_CF, 'x where x.movimiento = p_movimiento', 'x where true', {'K3', 'L3', 'L2'}),
    # confirmar también un empate
    'confirma_empate': (_CF, " and x.tipo = 'exacta'", '', {'L'}),
    # el día del pago en UTC (no CR)
    'fecha_utc': (_EX, "(m.created_at at time zone 'America/Costa_Rica')::date as fp", "(m.created_at at time zone 'UTC')::date as fp", {'W1'}),
    # la ventana de 130 días con la fecha UTC del servidor
    'ventana_utc': (_EX, "(((now() at time zone 'America/Costa_Rica')::date - 130)::timestamp) at time zone 'America/Costa_Rica'",
                    "(current_date - 130)::timestamptz", {'W130'}),
    # la interna abierta
    'interna_abierta': (None, 'grant execute on function public._fe_pago_exactas(text, jsonb) to authenticated', '', {'P2'}),
}


def cuerpo(s: str) -> str:
    return '\n'.join(l for l in s.splitlines() if l.strip() not in ('begin;', 'commit;'))


def cuerpo_mig() -> str:
    return cuerpo(MIG.read_text(encoding='utf-8'))


def lit(x: str) -> str:
    return "'" + x.replace("'", "''") + "'"


def bloque_mutacion(nombre: str) -> str:
    fn, viejo, nuevo, casos = MUTACIONES[nombre]
    mig = cuerpo_mig()
    if fn is None:
        romper = f"execute {lit(viejo)};"
    else:
        # el texto tiene que estar UNA vez en la función (en el archivo y en la base)
        ini = mig.index('create function ' + fn.split('(')[0] + '(')
        cuerpo_fn = mig[ini:mig.index('$function$;', ini)]
        if cuerpo_fn.count(viejo) != 1:
            sys.exit(f'mutación {nombre}: el texto calza {cuerpo_fn.count(viejo)} veces en {fn}')
        romper = (f"d := pg_get_functiondef({lit(fn)}::regprocedure);\n"
                  f"    if (length(d) - length(replace(d, {lit(viejo)}, ''))) / length({lit(viejo)}) <> 1 then raise exception 'NOCALZA'; end if;\n"
                  f"    execute replace(d, {lit(viejo)}, {lit(nuevo)});")
    esperados = ', '.join(lit(c) for c in sorted(casos))
    return f"""do $mut$
declare v text; d text;
begin
  begin
    {romper}
    select string_agg(c.caso, ',' order by c.caso) into v from pg_temp.casos() c where c.ok is not true;
    raise exception 'MUT:%', coalesce(v, '');
  exception when others then v := sqlerrm;
  end;
  perform pg_temp.ok({lit('M ' + nombre + ' muerde (tienen que caer ' + ', '.join(sorted(casos)) + ')')},
                     v like 'MUT:%' and string_to_array(substr(v, 5), ',') @> array[{esperados}], v);
end
$mut$;
"""


def guarda() -> str:
    mig = cuerpo_mig()
    i = mig.index('do $guarda264$')
    return mig[i:mig.index('$guarda264$;', i) + len('$guarda264$;')]


def texto(s: str, tag: str) -> str:
    assert f'${tag}$' not in s
    return f'${tag}$' + s + f'${tag}$'


def armar() -> str:
    b = BATERIA.read_text(encoding='utf-8')
    for m in ('\n-- @@264@@\n', '\n-- @@mutaciones@@\n', 'execute @@264G_texto@@', 'execute @@264R_texto@@', "values ('mig', @@264M_texto@@)"):
        assert b.count(m) == 1, m
    # la 264 se aplica desde el mismo texto que usan las guardas (G1–G3), una sola copia
    b = b.replace('\n-- @@264@@\n', "\ndo $a264$ begin execute (select t.v from _txt264 t where t.k = 'mig'); end $a264$;\n")
    b = b.replace("values ('mig', @@264M_texto@@)", "values ('mig', " + texto(cuerpo_mig(), 'm264') + ')')
    b = b.replace('\n-- @@mutaciones@@\n', '\n' + '\n'.join(bloque_mutacion(n) for n in MUTACIONES) + '\n')
    b = b.replace('execute @@264G_texto@@', 'execute ' + texto(guarda(), 'g264'))
    return b.replace('execute @@264R_texto@@', 'execute ' + texto(cuerpo(ROLLBACK.read_text(encoding='utf-8')), 'r264'))


def compacto(s: str) -> str:
    """Para el conector: sin las líneas que son solo comentario (el SQL no cambia)."""
    return '\n'.join(l for l in s.splitlines() if not l.strip().startswith('--'))


def main() -> None:
    a = sys.argv[1:]
    if a == ['--lista']:
        for k, (_, _, _, casos) in MUTACIONES.items():
            print(k, '→', ', '.join(sorted(casos)))
        return
    if a not in (['--armar'], ['--armar', '--conector']):
        sys.exit(__doc__)
    s = armar()
    print(compacto(s) if '--conector' in a else s)


if __name__ == '__main__':
    main()
