#!/usr/bin/env python3
"""
Arma scripts/sql/274_pruebas.sql (aviso de facturas sueltas, fase 1) para correrlo en STAGING con el conector: pega el
cuerpo de la 274 y el de su rollback en los marcadores. No conecta a nada: imprime el SQL. Todo termina en ROLLBACK.

  python3 scripts/sql/274_pruebas.py > /tmp/274.sql      # casos + mutaciones + P2 + vuelta atrás; «274-OK» o «274-FALLAN»
"""
from __future__ import annotations
import re, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/274_fe_aviso_sueltas.sql'
ROLLBACK = RAIZ / 'scripts/sql/274_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/274_pruebas.sql'


def _sin_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def _marcar(sql: str, marca: str, cuerpo: str) -> str:
    sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: cuerpo, sql)
    if n != 1:
        sys.exit(f'274_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    return sql


def _compacto(txt: str) -> str:
    """Sin líneas de comentario ni sangría (el texto para el conector es más corto). Las anclas de las mutaciones se
    compactan igual, así que siguen encontrando su trozo."""
    return '\n'.join(l.strip() for l in txt.splitlines() if l.strip() and not l.strip().startswith('--'))


def _compacto_cuerpos(txt: str) -> str:
    """Sin sangría y sin líneas de comentario FUERA de los cuerpos $…$ (adentro cuentan para el md5 de las guardas; la
    sangría no, porque el md5 se toma sin espacios). Así el texto para el conector es más corto y los md5 no cambian."""
    out, abierto = [], None
    for l in txt.splitlines():
        s = l.strip()
        if not s or (abierto is None and s.startswith('--')):
            continue
        out.append(s)
        for m in re.finditer(r'\$[A-Za-z0-9_]*\$', s):
            if abierto is None:
                abierto = m.group(0)
            elif m.group(0) == abierto:
                abierto = None
    return '\n'.join(out)


def armar() -> str:
    # la 274 y su rollback van con _compacto_cuerpos: los comentarios dentro de las funciones cuentan para los md5 de las
    # guardas (fe_emisores_sin_destino de la 231 y de la 274). Solo la batería se compacta.
    sql = _marcar(BATERIA.read_text(), '@@274@@', '@@MIG274@@')
    sql = _marcar(sql, '@@274R@@', '@@RB274@@')
    sql = _compacto(sql)
    return sql.replace('@@MIG274@@', _compacto_cuerpos(_sin_beg_com(MIG.read_text()))).replace('@@RB274@@', _compacto_cuerpos(_sin_beg_com(ROLLBACK.read_text())))


if __name__ == '__main__':
    sys.stdout.write(armar())
