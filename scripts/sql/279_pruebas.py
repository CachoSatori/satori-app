#!/usr/bin/env python3
"""
Arma scripts/sql/279_pruebas.sql (link de inscripción de empleados por negocio) para correrlo en STAGING con el conector: pega el
cuerpo de la 279 y el de su rollback en los marcadores. No conecta a nada: imprime el SQL. Todo termina en ROLLBACK.

  python3 scripts/sql/279_pruebas.py > /tmp/279.sql      # casos + mutaciones + P2 + vuelta atrás; «279-OK» o «279-FALLAN»
  python3 scripts/sql/279_pruebas.py --aplicada 'public.club_portal(text)=<md5>;…' > /tmp/279.sql
      # sobre una base que YA tiene la 279 (staging después de aplicarla): no la vuelve a pegar y compara contra las
      # huellas de ANTES (md5 sin espacios de prosrc, leídas en esa base antes de aplicar).
"""
from __future__ import annotations
import re, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/279_club_link_equipo_negocio.sql'
ROLLBACK = RAIZ / 'scripts/sql/279_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/279_pruebas.sql'


def _sin_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def _marcar(sql: str, marca: str, cuerpo: str) -> str:
    sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: cuerpo, sql)
    if n != 1:
        sys.exit(f'279_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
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


def armar(aplicada: str | None = None) -> str:
    # la 279 y su rollback van con _compacto_cuerpos: los comentarios dentro de las funciones cuentan para los md5 de las
    # huellas. Solo la batería se compacta.
    sql = _marcar(BATERIA.read_text(), '@@279@@', '@@MIG279@@')
    sql = _marcar(sql, '@@279R@@', '@@RB279@@')
    if aplicada is None:
        sql = _marcar(sql, '@@279H@@', '')
    else:
        pares = [x.rsplit('=', 1) for x in aplicada.split(';') if x.strip()]
        if not pares or any(len(p) != 2 or not re.fullmatch(r'[0-9a-f]{32}', p[1].strip()) for p in pares):
            sys.exit('--aplicada: «firma=md5;firma=md5;…»')
        upd = ' '.join(f"update _h279 set h = '{m.strip()}' where f = '{f.strip()}';" for f, m in pares)
        sql = _marcar(sql, '@@279H@@', upd + " do $a$ begin if to_regclass('public.club_negocios_contacto') is null then "
                      "raise exception '279_pruebas --aplicada: la base no tiene la 279'; end if; end $a$;")
    sql = _compacto(sql)
    mig = '' if aplicada is not None else _compacto_cuerpos(_sin_beg_com(MIG.read_text()))
    return sql.replace('@@MIG279@@', mig).replace('@@RB279@@', _compacto_cuerpos(_sin_beg_com(ROLLBACK.read_text())))


if __name__ == '__main__':
    a = sys.argv[2] if len(sys.argv) > 2 and sys.argv[1] == '--aplicada' else None
    sys.stdout.write(armar(a))
