#!/usr/bin/env python3
"""
Arma y corre scripts/sql/260_pruebas.sql (mig 260, cruce foto ↔ FE con la cédula del proveedor del pago): llena los
marcadores con la 260 (rota a propósito con --mutar), la 260 y su vuelta atrás como texto, todo dentro de una
transacción que termina en ROLLBACK. Nunca contra PROD (ref yiczgdti…).

  python3 scripts/sql/260_pruebas.py --armar [--local] [--sin-vuelta] [--mutar X]   # imprime la batería armada
  python3 scripts/sql/260_pruebas.py --psql "<conexión>" [--local] [--mutar todas | X]   # corre con psql y dice si muerde
  python3 scripts/sql/260_pruebas.py --lista                                        # mutaciones y casos que tienen que caer
  python3 scripts/sql/260_pruebas.py --veredicto '<json>' [--mutar X]               # juzga una salida pegada del conector

Local (R38): `HASTA=257 bash scripts/sql/local_armar_base.sh <base>` y --local (preludio: suppliers.cedula, que la
base local no trae porque la 231 no corre ahí). Staging por el conector: `--armar --sin-vuelta --conector`, pegar; la
última sentencia levanta un ERROR con el resultado en JSON (la transacción se aborta: no deja nada) y se juzga con
--veredicto. Los casos 90–92 (guarda, vuelta atrás y reaplicar) corren en local con psql.
"""
from __future__ import annotations
import json, re, subprocess, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/260_fe_cruce_cedula_del_pago.sql'
ROLLBACK = RAIZ / 'scripts/sql/260_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/260_pruebas.sql'
PRELUDIO_LOCAL = """-- preludio local (la 231 no corre en la base local): la cédula del proveedor
alter table public.suppliers add column if not exists cedula text;
"""

# nombre → ([(texto de la 260, reemplazo)], casos que tienen que caer)
_CED_CONC = """           coalesce(d1.sup_ced,
"""
MUTACIONES: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    # la de antes: primero la leída (el bug)
    'leida_primero': ([(_CED_CONC, "           coalesce(d1.ced_foto, d1.sup_ced,\n")], {'A1', 'D1', 'G', 'I', 'N'}),
    # sin suppliers.cedula (solo emisor vinculado, como antes, y la leída antes que nada de eso no cambia)
    'sin_cedula_proveedor': ([(_CED_CONC, "           coalesce(\n")], {'A1', 'A2', 'D1', 'I', 'N'}),
    # sin el paso (3): proveedor sin cédula con un emisor vinculado vuelve a la leída
    'sin_emisor_unico': ([("""           coalesce(d1.sup_ced,
                    (select min(ep.cedula) from public.fe_emisor_proveedor ep
                      where ep.supplier_id = d1.dsup and ep.activo having count(*) = 1),
                    d1.ced_foto) as cedula,""", """           coalesce(d1.sup_ced,
                    d1.ced_foto) as cedula,""")], {'G'}),
    # sin la cédula leída aparte
    'sin_cedula_foto': ([("             'cedula_foto', r.ced_foto,   -- 260: la que leyó la IA (para el aviso «la foto leyó otra cédula»); no cruza\n", "")],
                        {'A2'}),
    # I10 con la leída primero (lo de antes)
    'i10_leida': ([("    v_ced_d := coalesce((select nullif", "    v_ced_d := coalesce(v_ced_l, (select nullif")],
                  {'D2', 'E'}),
    # I10 apagada
    'i10_sin_guarda': ([("      raise exception 'Esa recepción es de otro proveedor (otra cédula): no se une a esta factura' using errcode = '22023';\n", "      null;\n")],
                       {'D2'}),
    # el medidor con la leída primero
    'ventana_leida': ([("         coalesce(nullif(regexp_replace(coalesce(s.cedula,", "         coalesce(lf.ced, nullif(regexp_replace(coalesce(s.cedula,")], {'H'}),
    # sin la guarda md5
    'sin_guarda': ([("    raise exception '260: public.fe_conciliacion no es la esperada (md5 distinto): se para sin tocar nada';", "    null;")],
                   {'90'}),
    # la interna queda abierta
    'interna_abierta': ([("revoke all on function public._fe_cruce_aplicar(uuid, text, uuid, integer, text, text) from public, anon, authenticated;\n",
                          "grant execute on function public._fe_cruce_aplicar(uuid, text, uuid, integer, text, text) to authenticated;\n")], {'P'}),
}


def migracion(mutar: str | None) -> str:
    mig = MIG.read_text()
    if mutar:
        for viejo, nuevo in MUTACIONES[mutar][0]:
            if mig.count(viejo) != 1:
                sys.exit(f'mutación {mutar}: el texto calza {mig.count(viejo)} veces:\n{viejo}')
            mig = mig.replace(viejo, nuevo)
        # la huella del final compara con los cuerpos buenos: en una mutación se saca (si no, la mutación ni corre)
        mig = re.sub(r"do \$huella260\$.*?\$huella260\$;\n", '', mig, flags=re.S)
    return mig


def texto(s: str, tag: str) -> str:
    assert f'${tag}$' not in s
    return f'${tag}$' + s + f'${tag}$'


def rollback_texto() -> str:
    rb = ROLLBACK.read_text()
    rb = re.sub(r'^begin;\n', '', rb, flags=re.M)
    rb = re.sub(r'^commit;\n', '', rb, flags=re.M)
    return texto(rb, 'rb260t')


def armar(local: bool, mutar: str | None = None, vuelta: bool = True) -> str:
    s = BATERIA.read_text()
    mig = migracion(mutar)
    s = s.replace('-- @@preludio@@', PRELUDIO_LOCAL if local else '-- (sin preludio: staging)')
    if not vuelta:
        s = re.sub(r'-- @@vuelta_desde@@.*?-- @@vuelta_hasta@@', '-- (casos 90–92: solo en local)', s, flags=re.S)
    s = s.replace('-- @@vuelta_desde@@\n', '').replace('-- @@vuelta_hasta@@', '')
    s = s.replace('@@260_texto@@', texto(mig, 'mig260t'))   # la misma (rota con --mutar): así muerde la guarda
    s = s.replace('@@260_rollback_texto@@', rollback_texto())
    s = s.replace('-- @@260@@', mig)
    assert not re.search(r'@@(preludio|260\w*|vuelta\w*)@@', s)
    return s


_COLA = re.compile(r"\nselect n, case when ok[\s\S]*\nrollback;\n?$")
_FIN = ("\ndo $fin260$ begin raise exception '260-RESULTADO %', (select jsonb_build_object('total', count(*), 'ok', count(*) filter (where ok),"
        " 'fallan', coalesce(jsonb_agg(split_part(caso, ' ', 1)) filter (where ok is not true), '[]'::jsonb),"
        " 'detalle', jsonb_object_agg(split_part(caso, ' ', 1), detalle)) from _r260)::text; end $fin260$;\n")


def conector(sql: str) -> str:
    out, n = _COLA.subn(lambda _: _FIN, sql)
    assert n == 1, 'no encontré la cola de la batería'
    from sql_compacto import compactar   # mismo directorio
    return compactar(out)


def correr(conn: str, sql: str) -> tuple[dict[str, bool], str]:
    if 'yiczgdti' in conn:
        sys.exit('260_pruebas: nunca contra PROD')
    r = subprocess.run(['psql', conn, '-X', '-q', '-At', '-F', '\t', '-v', 'ON_ERROR_STOP=1'], input=sql, text=True, capture_output=True)
    res: dict[str, bool] = {}
    for linea in r.stdout.splitlines():
        p = linea.split('\t')
        if len(p) >= 3 and p[0].isdigit() and p[1].strip() in ('ok', 'FALLA'):
            clave = p[2].split(' ')[0]
            res[clave] = res.get(clave, True) and p[1].strip() == 'ok'
    return res, r.stdout + r.stderr


def juzgar(res: dict[str, bool], mutar: str | None) -> bool:
    if not res:
        return False
    if not mutar:
        return all(res.values())
    caen = MUTACIONES[mutar][1]
    cayeron = {k for k, v in res.items() if not v}
    return caen <= cayeron and bool(caen)


def main() -> None:
    a = sys.argv[1:]
    local = '--local' in a
    mutar = a[a.index('--mutar') + 1] if '--mutar' in a else None
    if '--lista' in a:
        for k, (_, caen) in MUTACIONES.items():
            print(f'{k}: caen {sorted(caen)}')
        return
    if '--armar' in a:
        s = armar(local, mutar, vuelta='--sin-vuelta' not in a)
        print(conector(s) if '--conector' in a else s)
        return
    if '--veredicto' in a:
        j = json.loads(a[a.index('--veredicto') + 1])
        res = {k: k not in j['fallan'] for k in j.get('detalle', {})}
        print('MUERDE' if mutar and juzgar(res, mutar) else ('OK' if not mutar and juzgar(res, None) else 'NO'), j['fallan'])
        return
    if '--psql' in a:
        conn = a[a.index('--psql') + 1]
        nombres = list(MUTACIONES) if mutar == 'todas' else ([mutar] if mutar else [])
        res, salida = correr(conn, armar(local))
        bien = juzgar(res, None)
        print(f"sin mutación: {'OK' if bien else 'FALLA'} ({sum(res.values())}/{len(res)})")
        if not bien:
            print(salida)
        for m in nombres:
            r, sal = correr(conn, armar(local, m))
            caen = sorted(k for k, v in r.items() if not v)
            muerde = juzgar(r, m)
            print(f"mutación {m} → caen {caen} {'(muerde)' if muerde else '(NO MUERDE: se esperaban ' + str(sorted(MUTACIONES[m][1])) + ')'}")
            if not r:
                print(sal[-2000:])
            bien = bien and muerde
        sys.exit(0 if bien else 1)
    print(__doc__)


if __name__ == '__main__':
    main()
