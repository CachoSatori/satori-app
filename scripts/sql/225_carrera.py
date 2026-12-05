#!/usr/bin/env python3
"""
Carrera de la ronda 4 (verificador, H2) de la mig 225: «Pasar a Caja» una diferencia de pago MIENTRAS otra sesión marca
«Ya lo descontaron» una de sus notas. Solo Postgres 16 LOCAL (deja datos: usa una base NUEVA que se borra al final).

  python3 scripts/sql/225_carrera.py --plantilla <base HASTA=224> [--mutar candado_despues]

Datos: los de 225_pruebas.sql (factura fX de ₡10 000 pagada completa, NC nXa ₡600 y nXb ₡400 antes del pago).
  Sesión B: fe_nota_decidir(nXa, descontado) y espera 3 s antes de confirmar (tiene el candado de nXa).
  Sesión A (1 s después): fe_saldo_abrir(nXb, fX).
Bien: A espera el candado de las notas ANTES de calcular → abre ₡400 (solo nXb). Con `--mutar candado_despues` (el
candado de las otras notas después del cálculo, como en la ronda 3) abre ₡1 000: la prueba tiene que decir MUERDE.
Locales, cédulas y montos ficticios. Nunca staging ni prod.
"""
from __future__ import annotations
import importlib.util, os, subprocess, sys, time
from pathlib import Path

AQUI = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('p225', AQUI / '225_pruebas.py')
p225 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(p225)

p225.MUTACIONES['candado_despues'] = ([(
    "  perform pg_advisory_xact_lock(hashtextextended('fe-nota:' || x::text, 212))\n"
    "     from (select distinct y as x from unnest(array_append(v_notas, p_nota)) y) z\n    order by x;\n",
    "  perform pg_advisory_xact_lock(hashtextextended('fe-nota:' || p_nota::text, 212));\n"),
    ("  if d.origen = 'dif_pago' and v_txt is null then\n",
     "  perform pg_advisory_xact_lock(hashtextextended('fe-nota:' || x::text, 212))\n"
     "     from unnest(d.notas) x where x <> p_nota order by x;\n"
     "  if d.origen = 'dif_pago' and v_txt is null then\n")], set())

BASE = 'carrera225'


def psql(db: str, sql: str) -> str:
    r = subprocess.run(['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', db], input=sql, text=True, capture_output=True)
    if r.returncode:
        sys.exit(f'225_carrera: falló psql en {db}:\n{r.stderr[-1500:]}')
    return r.stdout


def sesion(uid: str, cuerpo: str) -> str:
    return ("begin;\n"
            f"select set_config('request.jwt.claims', '{{\"sub\":\"{uid}\",\"role\":\"authenticated\"}}', true);\n"
            "set local role authenticated;\n" + cuerpo + "\ncommit;\n")


def main() -> None:
    a = sys.argv[1:]
    if 'yiczgdti' in ' '.join(a) or 'hwiatgic' in ' '.join(a):
        sys.exit('225_carrera: solo local')
    plantilla = a[a.index('--plantilla') + 1]
    mutar = a[a.index('--mutar') + 1] if '--mutar' in a else None
    psql('postgres', f'drop database if exists {BASE};\ncreate database {BASE} template {plantilla};\n')
    try:
        armada = p225.armar(True, mutar)
        corte = armada.index('-- ── 1. Detección')
        psql(BASE, armada[:corte] + "\ncreate table public._carrera225_ids as select * from _id225;\n"
             "create table public._carrera225_c as select * from _c225;\ncommit;\n")
        ids = dict(l.split('|') for l in psql(BASE, 'select k || \'|\' || id from public._carrera225_ids').split())
        owner = psql(BASE, 'select owner_id from public._carrera225_c').strip()
        b = subprocess.Popen(['psql', '-X', '-q', '-At', '-d', BASE], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                             stderr=subprocess.PIPE, text=True)
        b.stdin.write(sesion(owner, f"select public.fe_nota_decidir('{ids['nXa']}', 'efecto', null, null, 'carrera 225', true)::text;\n"
                                    "select pg_sleep(3);"))
        b.stdin.close()
        time.sleep(1)
        ra = subprocess.run(['psql', '-X', '-q', '-At', '-d', BASE], input=sesion(owner,
                            f"select public.fe_saldo_abrir('{ids['nXb']}', '{ids['fX']}', 'carrera 225')::text;"),
                            text=True, capture_output=True)
        sb, eb = b.communicate(timeout=30)
        monto = psql(BASE, f"select coalesce(sum(amount_crc), 0) from public.supplier_credits where fe_factura_id = '{ids['fX']}' "
                           "and cerrado_motivo is distinct from 'revertir'").strip()
        print('B:', (sb + eb).strip().splitlines()[-1:] if (sb + eb).strip() else '')
        print('A:', (ra.stdout + ra.stderr).strip()[-300:])
        print('crédito abierto de fX:', monto)
        bien = float(monto) == 400
        if mutar:
            print(('MUERDE' if not bien else 'NO MUERDE') + f' ({mutar}: con la mutación tiene que abrir otro monto que 400)')
            sys.exit(0 if not bien else 1)
        print('OK (abre 400: solo la nota que no se descontó)' if bien else 'FALLA (tenía que abrir 400)')
        sys.exit(0 if bien else 1)
    finally:
        psql('postgres', f'drop database if exists {BASE};\n')


if __name__ == '__main__':
    main()
