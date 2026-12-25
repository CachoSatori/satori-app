#!/usr/bin/env python3
"""Arma scripts/sql/317_pruebas.sql con la 317 y su vuelta atrás. Todo termina descartado. Nunca prod.
  317_pruebas.py                 imprime el SQL (para el conector de staging)
  317_pruebas.py --mutar X       lo mismo con la 317 rota a propósito
  317_pruebas.py --psql <base>   lo corre en una base LOCAL (PGHOST = socket): la batería y todas las mutaciones"""
import os, re, subprocess, sys
from pathlib import Path

R = Path(__file__).resolve().parents[2]
MIG, RB = R / 'supabase/migrations/317_pago_ya_resuelto.sql', R / 'scripts/sql/317_rollback.sql'
FRENO_A, FRENO_R = "if v_movement.status <> 'pendiente' then", "if v_viejo.status = 'rechazado' or (v_viejo.method = 'Transferencia' and v_viejo.status <> 'pendiente') then"
ACT = "   set status = case when (v_saldo_residual - p_amount) <= 0 then 'aprobado' else status end\n   where id = p_movement_id;"
# nombre → (archivo, [(texto, reemplazo)], prefijos de los casos que tienen que caer)
MUT = {
    'sin_317': ('m', None, 'A1 A2 A3 A6 R1 R2 R3 R8 G1'),
    'saldo_sin_freno': ('m', [(FRENO_A, 'if false then')], 'A1 A2 A6'),
    'saldo_solo_pagado': ('m', [(FRENO_A, "if v_movement.status = 'aprobado' then")], 'A1 A2'),
    'saldo_solo_rechazado': ('m', [(FRENO_A, "if v_movement.status = 'rechazado' then")], 'A1 A2 A6'),
    'saldo_frena_todo': ('m', [(FRENO_A, 'if true then')], 'A3 A4 A5 A6 A8 A9'),
    'parcial_no_toca_la_fila': ('m', [(ACT, ACT.replace(';', " and (v_saldo_residual - p_amount) <= 0;"))], 'A3'),
    'parcial_lo_paga': ('m', [(ACT, "   set status = 'aprobado'\n   where id = p_movement_id;")], 'A3 A4 A5 A6'),
    'freno_antes_del_reintento': ('m', [("  -- Idempotencia (fast-path)", "  if (select status from public.cash_movements where id = p_movement_id) <> 'pendiente' then raise exception 'x' using errcode = 'SA317'; end if;\n  -- Idempotencia (fast-path)")], 'A2 A5'),
    'freno_antes_del_rol': ('m', [("  -- Auth: aplicar crédito es acción", "  if (select status from public.cash_movements where id = p_movement_id) <> 'pendiente' then raise exception 'x' using errcode = 'SA317'; end if;\n  -- Auth: aplicar crédito es acción")], 'A2 A5 A7'),
    'cambio_sin_freno': ('m', [(FRENO_R, 'if false then')], 'R1 R2 R3 R8'),
    'cambio_sin_rechazado': ('m', [(FRENO_R, "if v_viejo.method = 'Transferencia' and v_viejo.status = 'aprobado' then")], 'R1'),
    'cambio_frena_efectivo': ('m', [(FRENO_R, "if v_viejo.status <> 'pendiente' then")], 'R6'),
    'cambio_solo_si_sigue_transferencia': ('m', [(FRENO_R, FRENO_R.replace("(v_viejo.method", "(v_metodo = 'Transferencia' and v_viejo.method"))], 'R3'),
    'cambio_frena_antes_del_local': ('m', [("  -- ── D. Local: el de quien llama", "  if v_viejo.status = 'aprobado' then raise exception 'x' using errcode = 'SA317'; end if;\n  -- ── D. Local: el de quien llama")], 'R2 R6 R7'),
    'anon_ejecuta': ('m', [("\ncommit;", "\ngrant execute on function public.apply_supplier_credit(uuid, uuid, numeric, uuid) to anon;\ncommit;")], 'C1 V1'),
    'sin_search_path': ('m', [('set search_path = public, pg_temp as', 'as')], 'C1'),
    'guarda_floja': ('m', [('  if v_a is distinct from', '  if false and v_a is distinct from')], 'G2'),
    'guarda_no_ve_aplicada': ('m', [("  if v_a = '", "  if false and v_a = '")], 'G1'),
    'vuelta_incompleta': ('rb', [("  if (v_saldo_residual - p_amount) <= 0 then", "  if (v_saldo_residual - p_amount) < 0 then")], 'V1 V2 V3'),
}


def armar(mut: str = '') -> str:
    t = {'m': MIG.read_text(), 'rb': RB.read_text()}
    if mut and MUT[mut][1] is not None:
        a, cambios, _ = MUT[mut]
        for x, y in cambios:
            if t[a].count(x) != 1:
                raise SystemExit(f'{mut}: el texto a romper está {t[a].count(x)} veces')
            t[a] = t[a].replace(x, y)
    t = {k: '\n'.join(l for l in v.splitlines() if l.strip().lower() not in ('begin;', 'commit;') and not l.startswith('--')) for k, v in t.items()}
    sql = (R / 'scripts/sql/317_pruebas.sql').read_text()
    for marca, texto in (('@@317_texto@@', f"$t317${t['m']}$t317$"), ('@@317R_texto@@', f"$t317${t['rb']}$t317$"), ('\n-- @@317@@\n', '\n' + ('' if mut == 'sin_317' else t['m']) + '\n')):
        if sql.count(marca) != 1:
            raise SystemExit(f'falta el marcador {marca.strip()}')
        sql = sql.replace(marca, texto)
    return sql


def correr(base: str, mut: str = '') -> str:
    p = subprocess.run(['psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-d', base], input=armar(mut), capture_output=True, text=True)
    m = re.search(r'317-(OK|FALLAN).*?(?=\nCONTEXT|\Z)', p.stderr, re.S)
    return m[0] if m else 'ERROR ' + p.stderr[-600:]


if __name__ == '__main__':
    a = sys.argv[1:]
    if a[:1] != ['--psql']:
        print(armar(a[1] if a[:1] == ['--mutar'] else ''))
        raise SystemExit
    if not os.environ.get('PGHOST', '').startswith('/'):
        raise SystemExit('solo un socket local')
    s = correr(a[1]); print(s); mal = not s.startswith('317-OK')
    for m in ([] if mal else MUT):
        s = correr(a[1], m)
        caen = set(re.findall(r'(?:^|: |\n)([ACGRV]\d) ', s)) if s.startswith('317-FALLAN') else set()
        esperados = set(MUT[m][2].split())
        if not esperados & {'G1', 'V1'}:   # romper un cuerpo cambia su huella: la guarda y la vuelta atrás caen siempre, no cuentan
            caen -= {'G1', 'V1', 'V2', 'V3'}
        ok = caen == esperados; mal |= not ok
        print(f"{'muerde' if ok else 'NO CALZA'} · {m} → {re.search(r'FALLAN (\d+)', s)[1] if caen else s[:300]} casos ({' '.join(sorted(caen))})")
    raise SystemExit(1 if mal else 0)
