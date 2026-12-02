#!/usr/bin/env python3
# NNN_pruebas.py FICTICIO para scripts/ci/bateria-pr.test.ts (convención de 211/212: --armar, --lista, --mutar X, --medir).
# Deja en el SQL qué variables de entorno vio, para probar que `preparar` lo corre con el entorno vacío.
import os, sys

METAS = {'f_a': {'max_ms': 1000, 'max_x': 1.2}, 'f_b': {'max_ms': 3000}, 'MAL-clave': {'max_ms': 1}}
MUTACIONES = {'rompe_a': {'A1'}, 'rompe_b': {'B1', 'B2'}}

a = sys.argv[1:]
if '--lista' in a:
    for k, caen in MUTACIONES.items():
        print(f'{k}: caen {", ".join(sorted(caen))}')
elif '--medir' in a:
    print("do $m$ begin raise exception '{}'; end $m$;")
elif '--armar' in a:
    mutar = a[a.index('--mutar') + 1] if '--mutar' in a else None
    print('begin;')
    print('-- entorno: ' + ','.join(sorted(os.environ)))
    if "--local" in a:
        print("-- local")
    if mutar:
        print(f'-- mutar: {mutar}')
    print('select 1;\nrollback;')
else:
    sys.exit('uso')
