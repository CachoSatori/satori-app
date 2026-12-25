#!/usr/bin/env python3
"""
Arma y corre scripts/sql/273_pruebas.sql (mig 273, monto del pago como respaldo del total leído en la foto): llena los
marcadores con la 273 (rota a propósito con --mutar), la 273 y su vuelta atrás como texto, todo dentro de una
transacción que termina en ROLLBACK. Nunca contra PROD (ref yiczgdti…).

  python3 scripts/sql/273_pruebas.py --armar [--sin-vuelta] [--mutar X] [--conector]   # imprime la batería armada
  python3 scripts/sql/273_pruebas.py --psql "<conexión>" [--mutar todas | X]           # corre con psql y dice si muerde
  python3 scripts/sql/273_pruebas.py --lista                                           # mutaciones y casos que tienen que caer
  python3 scripts/sql/273_pruebas.py --veredicto '<json>' [--mutar X]                  # juzga una salida pegada del conector

Local (R38): `HASTA=259 bash scripts/sql/local_armar_base.sh <base>`, `alter table public.suppliers add column cedula
text` y la 260 (la 231/245 no corren en la base local). Staging por el conector: `--armar --sin-vuelta --conector`, pegar;
la última sentencia levanta un ERROR con el resultado en JSON (la transacción se aborta: no deja nada) y se juzga con
--veredicto.
"""
from __future__ import annotations
import json, re, subprocess, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/273_fe_cruce_monto_del_pago.sql'
ROLLBACK = RAIZ / 'scripts/sql/273_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/273_pruebas.sql'

# nombre → ([(texto de la 273, reemplazo)], casos que tienen que caer)
MUTACIONES: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    # sin el respaldo: la regla 2 de antes
    'sin_respaldo': ([("             and d2.p_mon = f.moneda and d2.p_monto is not null\n",
                       "             and false and d2.p_mon = f.moneda and d2.p_monto is not null\n")], {'A', 'B', 'D', 'U'}),
    # el pago de una foto que ya calza con otra FE se ofrece igual (le roba la foto)
    'roba_foto': ([("       and not exists (select 1 from cand_f c where c.document_id = d2.document_id and c.idx = d2.idx)\n", "")],
                  {'C', 'Z'}),
    # una FE que ya calza por la foto gana rivales por el monto del pago
    'rival_por_pago': ([("       and not exists (select 1 from cand_f c where c.cid = f.id)\n", "")], {'Y'}),
    # el margen se relaja (el doble)
    'margen_doble': ([("             and abs(d2.p_monto - f.esperado) <= f.margen\n", "             and abs(d2.p_monto - f.esperado) <= f.margen * 2\n")],
                     {'H'}),
    # un pago rechazado respalda
    'rechazado': ([("m.status is distinct from 'rechazado' and d0.n_el = 1", "d0.n_el = 1")], {'G'}),
    # un pago de varias fotos respalda a cada una
    'pago_compartido': ([("                     and exists (select 1 from mv1 where mv1.mov = m.id)\n", "")], {'E'}),
    # ronda 2: el pago en otra moneda que la leída en la foto respalda (la pareja que _fe_cruce_aplicar rechaza)
    'moneda_foto': ([("                         = case when coalesce(m.amount_usd, 0) = 0",
                      "                         = case when true then upper(coalesce(nullif(btrim(d0.v ->> 'moneda'), ''), 'CRC')) when coalesce(m.amount_usd, 0) = 0"),
                     ("             and d2.moneda = f.moneda   -- ronda 2: misma regla que _fe_cruce_aplicar (moneda leída en la foto)\n", "")],
                    {'Q'}),
    # ronda 2: el pago de un grupo 207/211 respalda
    'grupo': ([("                     and not exists (select 1 from public.fe_pago_grupos pg where pg.vigente and pg.cash_movement_id = m.id)\n", "")],
              {'W'}),
    # ronda 2: la de total legible que no calza queda conciliada limpia
    'sin_revisar': ([("then coalesce(j.a_rev, false)", "then false")], {'R'}),
    # ronda 3: una foto de varias facturas respalda con el monto del pago
    'una_factura': ([("m.status is distinct from 'rechazado' and d0.n_el = 1\n", "m.status is distinct from 'rechazado'\n")], {'N'}),
    # ronda 3: cualquier movimiento respalda (no solo egresos de mercadería u operativos)
    'solo_egresos': ([("                     and m.movement_type::text in ('egreso_mercaderia', 'egreso_operativo')\n", "")], {'T'}),
    # ronda 3: revisar_foto también fuera de «conciliada»
    'revisar_solo_conciliada': ([("coalesce(x.estado = 'conciliada' and x.revisar_foto, false) as revisar_foto", "coalesce(x.revisar_foto, false) as revisar_foto")], {'X'}),
    # ronda 3: una factura con pago de grupo vigente toma candidata por el monto de otro pago (doble pago)
    'grupo_factura_p': ([("       and not exists (select 1 from public.fe_pago_grupos gv where gv.vigente and gv.comprobante_id = f.id)\n", "")], {'V'}),
    # ronda 3: ídem por la regla 2 (foto de otro pago)
    'grupo_factura_f': ([("       and not exists (select 1 from public.fe_pago_grupos gv where gv.vigente and gv.comprobante_id = f.id\n                         and gv.cash_movement_id is distinct from d2.mov)\n", "")], {'V2'}),
    # ronda 3: la exclusión de la regla 2 también saca la foto de SU pago
    'grupo_f_total': ([("                         and gv.cash_movement_id is distinct from d2.mov)\n", "                         )\n")], {'V3'}),
    # un pago mixto (colones y dólares) respalda en dólares
    'mixto': ([("when coalesce(m.amount_crc, 0) = 0 and coalesce(m.amount_usd, 0) <> 0 then abs(m.amount_usd) end",
                "when coalesce(m.amount_usd, 0) <> 0 then abs(m.amount_usd) end"),
               ("when coalesce(m.amount_crc, 0) = 0 and coalesce(m.amount_usd, 0) <> 0 then 'USD' end as p_mon",
                "when coalesce(m.amount_usd, 0) <> 0 then 'USD' end as p_mon"),
               # ronda 2: la guarda de moneda (foto = pago) también calcula la moneda del pago
               ("when coalesce(m.amount_crc, 0) = 0 and coalesce(m.amount_usd, 0) <> 0 then 'USD' end then",
                "when coalesce(m.amount_usd, 0) <> 0 then 'USD' end then")], {'U'}),
    # con dos candidatas elige sola
    'elige_sola': ([("      join ccn0 on ccn0.cid = cand.cid and ccn0.n = 1\n", "      join ccn0 on ccn0.cid = cand.cid and ccn0.n >= 1\n")], {'D'}),
    # la clave sin el respaldo
    'clave_sin_respaldo': ([("                    case when d2.p_monto is not null and d2.p_mon = f.moneda and abs(d2.p_monto - f.esperado) <= f.margen then d2.p_monto end,\n", "")],
                           {'K'}),
    # el cruce a mano sin el respaldo
    'mano_sin_respaldo': ([("                    case when dv.p_monto is not null and dv.p_mon = f.moneda and abs(dv.p_monto - f.esperado) <= f.margen then dv.p_monto end,\n", "")],
                          {'M'}),
    # sin la marca «por monto del pago»
    'sin_marca': ([("then case when j.a_por_pago then 'pago' else 'foto' end", "then 'foto'")], {'A', 'B'}),
    # sin la guarda md5
    'sin_guarda': ([("    raise exception '273: public.fe_conciliacion no es la de la 260 (md5 distinto): se para sin tocar nada';", "    null;")],
                   {'90'}),
    # abierta a anon
    'anon': ([("revoke all on function public.fe_conciliacion(text, integer) from public, anon;\n",
               "grant execute on function public.fe_conciliacion(text, integer) to anon;\n")], {'P'}),
}


def sin_tx(s: str) -> str:
    s = re.sub(r'^begin;\n', '', s, flags=re.M)
    return re.sub(r'^commit;\n', '', s, flags=re.M)


def migracion(mutar: str | None) -> str:
    mig = sin_tx(MIG.read_text())
    if mutar:
        for viejo, nuevo in MUTACIONES[mutar][0]:
            if mig.count(viejo) != 1:
                sys.exit(f'mutación {mutar}: el texto calza {mig.count(viejo)} veces:\n{viejo}')
            mig = mig.replace(viejo, nuevo)
        # la huella del final compara con los cuerpos buenos: en una mutación se saca (si no, la mutación ni corre)
        mig = re.sub(r"do \$huella273\$.*?\$huella273\$;\n", '', mig, flags=re.S)
    return mig


def texto(s: str, tag: str) -> str:
    assert f'${tag}$' not in s
    return f'${tag}$' + s + f'${tag}$'


def rollback_texto() -> str:
    return texto(sin_tx(ROLLBACK.read_text()), 'rb273t')


def armar(local: bool, mutar: str | None = None, vuelta: bool = True) -> str:
    s = BATERIA.read_text()
    mig = migracion(mutar)
    if not vuelta:
        s = re.sub(r'-- @@vuelta_desde@@.*?-- @@vuelta_hasta@@', '-- (casos 90–92: solo en local)', s, flags=re.S)
    s = s.replace('-- @@vuelta_desde@@\n', '').replace('-- @@vuelta_hasta@@', '')
    s = s.replace('@@273_texto@@', texto(mig, 'mig273t'))   # la misma (rota con --mutar): así muerde la guarda
    s = s.replace('@@273_rollback_texto@@', rollback_texto())
    s = s.replace('-- @@273@@', mig)
    assert not re.search(r'@@(273\w*|vuelta\w*)@@', s)
    return s


_COLA = re.compile(r"\nselect n, case when ok[\s\S]*\nrollback;\n?$")
_FIN = ("\ndo $fin273$ begin raise exception '273-RESULTADO %', (select jsonb_build_object('total', count(*), 'ok', count(*) filter (where ok),"
        " 'fallan', coalesce(jsonb_agg(split_part(caso, ' ', 1)) filter (where ok is not true), '[]'::jsonb),"
        " 'detalle', jsonb_object_agg(split_part(caso, ' ', 1), detalle)) from _r273)::text; end $fin273$;\n")


def conector(sql: str) -> str:
    out, n = _COLA.subn(lambda _: _FIN, sql)
    assert n == 1, 'no encontré la cola de la batería'
    from sql_compacto import compactar   # mismo directorio
    return compactar(out)


def correr(conn: str, sql: str) -> tuple[dict[str, bool], str]:
    if 'yiczgdti' in conn:
        sys.exit('273_pruebas: nunca contra PROD')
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
