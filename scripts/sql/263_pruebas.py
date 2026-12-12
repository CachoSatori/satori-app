#!/usr/bin/env python3
"""
Arma scripts/sql/263_pruebas.sql (clase «postre» en el mix) para correrlo en STAGING con el conector (ledger ≥ 255;
todo termina en ROLLBACK). No conecta a nada: imprime el SQL.

  python3 scripts/sql/263_pruebas.py --armar             # batería entera + P2 + rollback; termina con «263-OK» o «263-FALLAN»
Las mutaciones (R41) van adentro de la batería (§3 bis): cada una rompe la 263 en un subbloque que se deshace y tiene que
hacer caer sus casos; el resultado las lista («muerde» / «NO MUERDE»).
"""
from __future__ import annotations
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/263_ventas_mix_postres.sql'
ROLLBACK = RAIZ / 'scripts/sql/263_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/263_pruebas.sql'

def cuerpo(p: Path) -> str:
    return '\n'.join(l for l in p.read_text(encoding='utf-8').splitlines() if l.strip() not in ('begin;', 'commit;'))


def armar(mig: str) -> str:
    b = BATERIA.read_text(encoding='utf-8')
    m, r = '\n-- @@263@@ ', '\n-- @@263R@@ '
    assert b.count(m) == 1 and b.count(r) == 1
    return b.replace(m, '\n' + mig + '\n-- ').replace(r, '\n' + cuerpo(ROLLBACK) + '\n-- ')


def main() -> None:
    a = sys.argv[1:]
    if a != ['--armar']:
        sys.exit(__doc__)
    print(armar(cuerpo(MIG)))


if __name__ == '__main__':
    main()
