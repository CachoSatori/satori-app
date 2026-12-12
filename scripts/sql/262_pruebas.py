#!/usr/bin/env python3
"""
Arma scripts/sql/262_pruebas.sql (Compras: regla por proveedor para las líneas de foto): llena los marcadores con el
cuerpo de la 262 y el de su vuelta atrás. Todo corre en UNA transacción que termina en ROLLBACK; las mutaciones (R41)
van ADENTRO de la batería (pg_temp.mutar: cada una reemplaza una función por su versión rota, corre su escenario, que
tiene que caer, y se deshace), así que una sola corrida prueba casos y mutaciones.

  python3 scripts/sql/262_pruebas.py --armar [--informe]   # imprime el SQL (no conecta a nada); --informe: con todo
                                                           # verde aborta a propósito con los casos y P2 (para el conector
                                                           # de staging, que no devuelve notices)
  python3 scripts/sql/262_pruebas.py --local "<conexión>"  # corre con psql y sale 1 si algún caso falla
Nunca contra prod.
"""
from __future__ import annotations
import json, re, subprocess, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/262_inv_foto_regla_proveedor.sql'
ROLLBACK = RAIZ / 'scripts/sql/262_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/262_pruebas.sql'


def _sin_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def armar() -> str:
    sql = BATERIA.read_text(encoding='utf-8')
    for marca, archivo in (('@@262@@', MIG), ('@@262R@@', ROLLBACK)):
        cuerpo = _sin_beg_com(archivo.read_text(encoding='utf-8'))
        sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: cuerpo, sql)
        if n != 1:
            sys.exit(f'262_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    return sql


def compacto(sql: str) -> str:
    """Para pegar en el conector: saca la sangría y las líneas que son solo comentario FUERA de los cuerpos $…$ (adentro
    se quedan: el md5 de la guarda ignora los espacios pero no los comentarios). Mismo SQL para Postgres."""
    out, tag, crudo = [], None, False
    for l in sql.splitlines():
        s = l.strip()
        # el bloque que arma inv_cola compara texto con sangría: va tal cual
        if s == 'do $armar$' or crudo:
            crudo = s != '$armar$;'
            out.append(l)
            continue
        if tag is None and (not s or s.startswith('--')):
            continue
        out.append(s)
        for m in re.finditer(r'\$(\w*)\$', l):
            t = m.group(0)
            if tag is None:
                tag = t
            elif t == tag:
                tag = None
    return '\n'.join(out) + '\n'


def _cola(txt: str) -> str:
    return re.search(r"create or replace function public\.inv_cola\(.*?\$function\$;\n", txt, re.S).group(0)


def conector(sql: str) -> str:
    """Para el conector de staging (sin psql): la inv_cola de la 262 se ARMA en la base desde la viva de la 242 con
    un diff de líneas y se comprueba que su md5 (sin espacios) = el del archivo; la vuelta atrás reusa la definición
    de la 242 leída al principio (su propio md5 la verifica). Achica lo que se pega sin cambiar lo que se prueba."""
    import hashlib, difflib
    viejo = _cola((RAIZ / 'supabase/migrations/242_inv_factor_compra_servicio_revisado_fe_sin_receptor.sql').read_text(encoding='utf-8'))
    nuevo = _cola(MIG.read_text(encoding='utf-8'))
    cuerpo = lambda f: re.search(r'as \$function\$(.*?)\$function\$;', f, re.S).group(1)
    h = hashlib.md5(re.sub(r'\s', '', cuerpo(nuevo)).encode()).hexdigest()
    vl, nl = viejo.splitlines(keepends=True), nuevo.splitlines(keepends=True)
    reps = []
    for op, a1, a2, b1, b2 in difflib.SequenceMatcher(None, vl, nl, autojunk=False).get_opcodes():
        if op == 'equal':
            continue
        if op == 'insert':   # se ancla en la línea anterior
            a1 -= 1; b1 -= 1
        a, b = ''.join(vl[a1:a2]), ''.join(nl[b1:b2])
        assert viejo.count(a) == 1, a
        reps.append((a, b))
    pasos = '\n'.join(f"  if position($a{i}${a}$a{i}$ in d) = 0 then raise exception '262 conector: ancla {i}'; end if;\n"
                      f"  d := replace(d, $a{i}${a}$a{i}$, $b{i}${b}$b{i}$);" for i, (a, b) in enumerate(reps))
    bloque = ("do $armar$\ndeclare d text := pg_get_functiondef('public.inv_cola(text)'::regprocedure);\nbegin\n" + pasos +
              "\n  execute d;\n  if (select md5(regexp_replace(p.prosrc, '\\s', '', 'g')) from pg_proc p where p.oid = 'public.inv_cola(text)'::regprocedure)"
              f" is distinct from '{h}' then raise exception '262 conector: inv_cola armada distinta del archivo'; end if;\nend\n$armar$;\n")
    assert sql.count(nuevo) == 1 and sql.count(viejo) == 1
    sql = sql.replace(nuevo, bloque)
    sql = sql.replace(viejo, "do $vuelta$ begin execute (select d from _cola242_262); end $vuelta$;\n")
    # lo pegado = el archivo: md5 (sin espacios) de cada función de la 262, calculado acá del .sql del repo
    fns = re.findall(r"create (?:or replace )?function public\.(\w+)\([\s\S]*?as \$function\$([\s\S]*?)\$function\$;", MIG.read_text(encoding='utf-8'))
    huella = lambda c: hashlib.md5(re.sub(r'\s', '', c).encode()).hexdigest()
    pares = ', '.join(f"('{n}', '{huella(c)}')" for n, c in fns)
    fiel = ("do $fiel$ declare x record; begin for x in select * from (values " + pares + ") v(f, h) loop "
            "if (select md5(regexp_replace(p.prosrc, '\\s', '', 'g')) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = x.f) "
            "is distinct from x.h then raise exception '262 conector: % no es la del archivo', x.f; end if; end loop; end $fiel$;\n")
    marca = "comment on function public.inv_cola(text) is\n  'Mig 262"
    assert sql.count(marca) == 1
    sql = sql.replace(marca, fiel + marca)
    return sql.replace('\nbegin;\n', "\nbegin;\ncreate temp table _cola242_262 on commit drop as select pg_get_functiondef('public.inv_cola(text)'::regprocedure) as d;\n", 1)


def main() -> None:
    args = sys.argv[1:]
    if '--armar' in args:
        sql = armar()
        if '--informe' in args:
            sql = sql.rstrip()
            assert sql.endswith('rollback;')
            sql = sql[:-len('rollback;')] + (
                "do $i$ begin raise exception '262-INFORME (todo pasó; aborta a propósito) %', (select json_agg(json_build_object("
                "'c', split_part(caso, ' ', 1), 'd', left(detalle, 200)) order by n) from _r262 where caso ~ '^(A1|P2|M)'); end $i$;\nrollback;\n")
        sql = conector(sql) if '--conector' in args else sql
        print(compacto(sql) if '--compacto' in args else sql)
        return
    if '--local' not in args:
        sys.exit('falta --armar o --local "<conexión>"')
    p = subprocess.run(['psql', args[args.index('--local') + 1], '-X', '-Atq', '-v', 'ON_ERROR_STOP=1'], input=armar(),
                       capture_output=True, text=True)
    for l in p.stderr.splitlines():
        if '262 FALLA' in l or '262 RESUMEN' in l:
            print('   ', l.split('WARNING:  ')[-1].split('NOTICE:  ')[-1][:300])
    if p.returncode != 0:
        sys.exit(f'FALLA: {p.stderr[-1500:]}')
    linea = next((l for l in p.stdout.splitlines() if l.startswith('[{')), None)
    if not linea:
        sys.exit(f'SIN RESULTADO: {p.stdout[:400]}')
    casos = json.loads(linea)
    for c in casos:
        print(('ok   ' if c['ok'] else 'FALLA ') + c['caso'] + (f" · {c['detalle']}" if c.get('detalle') else ''))
    sys.exit(0 if all(c['ok'] for c in casos) else 1)


if __name__ == '__main__':
    main()
