#!/usr/bin/env python3
"""Arma scripts/sql/305_pruebas.sql con la 305, el paso 2 y el rollback. No conecta a nada: imprime el SQL.

  305_pruebas.py               la batería (dentro de begin; termina en error y descarta todo)
  305_pruebas.py --local ...   lo mismo, con el preludio para Postgres local
  305_pruebas.py --lista       las mutaciones y el caso que tiene que caer
  305_pruebas.py --mutar X     la batería con el arreglo roto a propósito"""
import sys
from pathlib import Path

R = Path(__file__).resolve().parents[2]
ROL = "(select public.get_my_role()) = any (array['owner', 'manager', 'contador', 'cajero']::public.user_role[])"
ROL3 = "(select public.get_my_role()) = any (array['owner', 'manager', 'contador']::public.user_role[])"
# nombre: (archivo, busca, pone, caso que cae)
MUT = {
    'cierres_para_todos': ('305', ROL, "auth.role() = 'authenticated'", 'B1'),
    'historia_para_todos': ('305', ROL3, '(select public.get_my_role()) is not null', 'B2'),
    'pozo_para_todos': ('p2', ROL, '(select public.get_my_role()) is not null', 'C1'),
    'pozo_sin_contador': ('p2', ROL, ROL.replace("'contador', ", ''), 'C2'),
    'propinas_de_todos': ('305', 'e.employee_id = any ((select public.propinas_mis_empleados())::uuid[])', 'true', 'B5'),
    'propinas_sin_local': ('305', 'and s.location_id = any ((select public.mis_locales())::text[])', '', 'B5'),
    'propinas_turno_abierto': ('305', "and s.status = 'closed'", '', 'B5'),
    'propinas_para_anon': ('305', 'from public, anon;', 'from service_role;', 'B9'),
}


def cuerpo(ruta: str) -> str:
    return '\n'.join(l for l in (R / ruta).read_text().splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def main() -> None:
    a = sys.argv[1:]
    local = '--local' in a
    a = [x for x in a if x != '--local']
    if a == ['--lista']:
        print('\n'.join(f'{k}\t{v[3]}' for k, v in MUT.items()))
        return
    piezas = {'305': cuerpo('supabase/migrations/305_lectura_cierres_e_historia.sql'), 'p2': cuerpo('scripts/sql/305_paso2_tip_sessions.sql')}
    if a[:1] == ['--mutar']:
        cual, busca, pone, _ = MUT[a[1]]
        if piezas[cual].count(busca) != 1:
            raise SystemExit(f'mutación {a[1]}: el texto no está una sola vez')
        piezas[cual] = piezas[cual].replace(busca, pone)
    rb = cuerpo('scripts/sql/305_rollback.sql')
    guarda = rb[rb.index('do $g$ begin') + len('do $g$ begin'):rb.index('end $g$;')]
    sql = (R / 'scripts/sql/305_pruebas.sql').read_text()
    for marca, texto in (('\n-- @@305@@\n', piezas['305']), ('\n-- @@PASO2@@\n', piezas['p2']), ('\n    -- @@305R@@\n', guarda), ('\n-- @@305R@@\n', rb)):
        if sql.count(marca) != 1:
            raise SystemExit(f'falta el marcador {marca.strip()}')
        sql = sql.replace(marca, '\n' + texto + '\n')
    pre = (R / 'scripts/sql/305_preludio_local.sql').read_text() if local else ''
    print('begin;\n' + pre + sql + '\nrollback;')


main()
