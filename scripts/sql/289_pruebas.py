#!/usr/bin/env python3
"""
Arma la batería de la 289 (cuenta corriente fase 3: «⚠ REVISAR» en Pendientes, aviso de ND y marca que conserva la cuenta)
para correrla en STAGING con el conector (con la 286 viva). No conecta a nada: imprime el SQL. Todo termina en un ERROR que
descarta la transacción («289-OK …» / «289-FALLAN …», «272-OK …» / «272-FALLAN …»).

  python3 scripts/sql/289_pruebas.py > /tmp/289.sql                   # casos + mutaciones + P2 + vuelta atrás
  python3 scripts/sql/289_pruebas.py --regresion-272 > /tmp/272.sql   # la batería de la 272 con la 289 encima
  … --viva                                                             # con la 289 YA aplicada en staging (no la reaplica;
                                                                       # A0 se mide aparte, antes y después de aplicarla)

--regresion-272: la 272 ya está viva en staging, así que en lugar de su cuerpo se aplica la 289 y su vuelta atrás no se
corre (R1 pasa a chequear que la 289 quedó puesta). Único caso que cambia a propósito: C20 (la nota de débito de un servicio
marcado ahora deja su aviso, sin movimiento). El resto de la batería y sus 19 mutaciones, tal cual.
"""
from __future__ import annotations
import re, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/289_cc_revisar_pendientes.sql'
ROLLBACK = RAIZ / 'scripts/sql/289_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/289_pruebas.sql'
B272 = RAIZ / 'scripts/sql/272_pruebas.sql'


def _sin_beg_com(txt: str) -> str:
    """Sin begin/commit y sin las líneas de comentario FUERA de los cuerpos $function$ (adentro, el texto va tal cual: los
    md5 de las guardas y huellas comparan prosrc)."""
    out, dentro = [], False
    for l in txt.splitlines():
        if not dentro and (l.strip().lower() in ('begin;', 'commit;') or l.strip().startswith('--') or not l.strip()):
            continue
        out.append(l)
        if l.count('$function$') % 2 == 1:
            dentro = not dentro
    return '\n'.join(out)


def _marcar(sql: str, marca: str, cuerpo: str) -> str:
    sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: cuerpo, sql)
    if n != 1:
        sys.exit(f'falta el marcador «-- {marca}» (o está repetido)')
    return sql


def _compacto(txt: str) -> str:
    """Sin líneas de comentario ni sangría (el texto para el conector es más corto). Los cuerpos dollar-quoted no llevan
    comentarios que corten una línea de código, y las anclas de las mutaciones son trozos de una sola línea."""
    return '\n'.join(l.strip() for l in txt.splitlines() if l.strip() and not l.strip().startswith('--'))


def _cambiar(sql: str, viejo: str, nuevo: str) -> str:
    if sql.count(viejo) != 1:
        sys.exit(f'regresión 272: el trozo no aparece una sola vez: {viejo[:70]}')
    return sql.replace(viejo, nuevo)


def _compacto_con_marcas(txt: str) -> str:
    # compacta la batería pero deja las líneas de marcador para pegar después los cuerpos TAL CUAL (los md5 de las guardas
    # y huellas comparan el texto exacto de las funciones)
    return '\n'.join(l.strip() for l in txt.splitlines()
                     if l.strip() and (not l.strip().startswith('--') or l.strip().startswith('-- @@')))


def armar(viva: bool = False) -> str:
    sql = _compacto_con_marcas(BATERIA.read_text())
    sql = _marcar(sql, '@@289@@', '' if viva else _sin_beg_com(MIG.read_text()))
    return _marcar(sql, '@@289R@@', _sin_beg_com(ROLLBACK.read_text()))


def regresion_272(viva: bool = False) -> str:
    sql = B272.read_text()
    sql = _cambiar(sql, "select pg_temp.r('C20 tiquete genera; nota de débito no', (pg_temp.mov('TQ')).id is not null and pg_temp.pend('ND') is null);",
                   "select pg_temp.r('C20 tiquete genera; nota de débito (289) solo avisa, sin movimiento', (pg_temp.mov('TQ')).id is not null"
                   " and (pg_temp.pend('ND')).estado = 'revisar' and (pg_temp.pend('ND')).cash_movement_id is null);")
    sql = _cambiar(sql, "select pg_temp.r('R1 rollback con actividad: sin trigger, conserva tablas', not exists (select 1 from pg_trigger where tgname = 'trg_fe_comprobante_genera_pendiente')\n"
                        "  and to_regclass('public.caja_pendiente_fe') is not null);",
                   "select pg_temp.r('R1 (289 encima) los disparadores de la 272 y la 289 siguen puestos', exists (select 1 from pg_trigger where tgname = 'trg_fe_comprobante_genera_pendiente')\n"
                   "  and exists (select 1 from pg_trigger where tgname = 'trg_fe_comprobante_nd_servicio'));")
    sql = _cambiar(sql, "raise exception '272-OK: pasaron % de % · mutaciones: % · P2: % · rollback ok'",
                   "raise exception '272-OK (con la 289): pasaron % de % · mutaciones: % · P2: %'")
    sql = _compacto_con_marcas(sql)
    sql = _marcar(sql, '@@272@@', '' if viva else _sin_beg_com(MIG.read_text()))
    return _marcar(sql, '@@272R@@', '')


if __name__ == '__main__':
    viva = '--viva' in sys.argv
    sys.stdout.write(regresion_272(viva) if '--regresion-272' in sys.argv else armar(viva))
