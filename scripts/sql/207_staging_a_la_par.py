#!/usr/bin/env python3
"""
Pone STAGING a la par de prod antes de la batería de la 207 (pedido del coordinador, 30-nov). SOLO staging (ref hwiatgic…).

Staging tiene en el ledger 199, 200, 201, 205 y 207 (la 207 VIEJA, de la primera ronda del PR #394). Le faltan 202, 203, 204
y 206, que prod ya tiene. Ninguna de ellas toca objetos de la 207, pero la 207 cambió en esta ronda (rendimiento y la
regla del pago agrupado): por eso el orden es
    207_rollback.sql (saca la 207 vieja y su fila del ledger) → 202 → 203 → 204 → 206 → 207 (la nueva)
cada archivo TAL CUAL, con su fila en `supabase_migrations.schema_migrations` (version, name), todo en UN bloque DO: o queda
todo o nada. Antes de tocar nada el bloque verifica el ledger (199, 200, 201, 205 y 207 presentes; 202, 203, 204 y 206
ausentes) y que las tablas de decisiones de la 207 estén vacías (no se pierde nada); al final compara el md5 (sin
espacios) de cada cuerpo de función de esos archivos con el de la base: si uno no coincide, error y no queda nada.

  python3 scripts/sql/207_staging_a_la_par.py --previa     # lectura previa (solo lectura)
  python3 scripts/sql/207_staging_a_la_par.py --aplicar    # el bloque DO (escribe staging)
  python3 scripts/sql/207_staging_a_la_par.py --despues    # verificación (solo lectura): ledger y md5 de los cuerpos
Nunca contra PROD (ref yiczgdti…).
"""
from __future__ import annotations
import hashlib, re, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIGS = ['202', '203', '204', '206', '207']
FALTAN = ['202', '203', '204', '206']
ESTAN = ['199', '200', '201', '205', '207']


def archivo(n: str) -> Path:
    (f,) = sorted((RAIZ / 'supabase/migrations').glob(f'{n}_*.sql'))
    return f


def nombre(n: str) -> str:
    return archivo(n).stem.split('_', 1)[1]


def huellas(texto: str) -> dict[str, str]:
    """{función: md5 del cuerpo sin espacios} de cada `create [or replace] function public.X … as $tag$ … $tag$` (la última gana)."""
    out: dict[str, str] = {}
    for m in re.finditer(r'create\s+(?:or\s+replace\s+)?function\s+public\.(\w+)\s*\([\s\S]*?\bas\s+(\$\w*\$)([\s\S]*?)\2', texto, re.I):
        out[m.group(1)] = hashlib.md5(re.sub(r'\s', '', m.group(3)).encode()).hexdigest()
    return out


def esperadas() -> dict[str, str]:
    h: dict[str, str] = {}
    for n in MIGS:
        h.update(huellas(archivo(n).read_text()))
    return h


def valores(h: dict[str, str]) -> str:
    return ', '.join(f"('{k}', '{v}')" for k, v in sorted(h.items()))


def chequeo_md5(h: dict[str, str]) -> str:
    return (f"select x.f, bool_or(md5(regexp_replace(p.prosrc, '\\s', '', 'g')) = x.h) as igual\n"
            f"  from (values {valores(h)}) x(f, h)\n"
            f"  left join pg_proc p on p.proname = x.f and p.pronamespace = 'public'::regnamespace\n group by x.f order by x.f")


def previa() -> str:
    return ("begin read only;\n"
            "select string_agg(version || ':' || name, ', ' order by version) as ledger_desde_199\n"
            "  from supabase_migrations.schema_migrations where version >= '199';\n"
            "select (select count(*) from public.fe_cruces) as cruces, (select count(*) from public.fe_clasificaciones) as clases,\n"
            "       (select count(*) from public.fe_pago_grupos) as grupos, (select count(*) from public.fe_emisor_proveedor) as vinculos,\n"
            "       (select count(*) from public.proveedor_compras_config) as config, (select count(*) from public.compras_avisos_local) as avisos;\n"
            "rollback;\n")


def aplicar() -> str:
    rb = (RAIZ / 'scripts/sql/207_rollback.sql').read_text()
    partes = []
    for n in MIGS:
        t = archivo(n).read_text()
        tag = f'$m{n}$'
        if tag in t:
            sys.exit(f'{n}: el archivo contiene {tag}')
        partes.append(f"  execute {tag}{t}{tag};\n"
                      f"  insert into supabase_migrations.schema_migrations (version, name) values ('{n}', '{nombre(n)}');\n")
    if '$rb207$' in rb:
        sys.exit('207_rollback.sql contiene $rb207$')
    h = esperadas()
    return ("do $alapar207$\n"
            "declare v_mal text;\n"
            "begin\n"
            "  -- 1. estado esperado del ledger de staging\n"
            f"  if (select count(*) from supabase_migrations.schema_migrations where version in ({', '.join(repr(x) for x in ESTAN)})) <> {len(ESTAN)}\n"
            f"     or exists (select 1 from supabase_migrations.schema_migrations where version in ({', '.join(repr(x) for x in FALTAN)})) then\n"
            "    raise exception 'a la par 207: el ledger de staging no es el esperado (199, 200, 201, 205, 207 sí; 202, 203, 204, 206 no): no se toca nada';\n"
            "  end if;\n"
            "  -- 2. la 207 vieja no tiene decisiones guardadas (si tuviera, se paran y se exportan antes)\n"
            "  if exists (select 1 from public.fe_cruces) or exists (select 1 from public.fe_clasificaciones) or exists (select 1 from public.fe_pago_grupos)\n"
            "     or exists (select 1 from public.fe_emisor_proveedor) or exists (select 1 from public.proveedor_compras_config)\n"
            "     or exists (select 1 from public.compras_avisos_local) then\n"
            "    raise exception 'a la par 207: las tablas de la 207 tienen filas: exportarlas antes (ver 207_rollback.sql)';\n"
            "  end if;\n"
            "  -- 3. sale la 207 vieja\n"
            f"  execute $rb207${rb}$rb207$;\n"
            "  delete from supabase_migrations.schema_migrations where version = '207';\n"
            "  -- 4. 202 → 203 → 204 → 206 → 207 nueva, cada archivo tal cual con su fila\n"
            + ''.join(partes) +
            "  -- 5. cada cuerpo de función = el del archivo (md5 sin espacios); si no, error y no queda nada\n"
            "  select string_agg(f, ', ') into v_mal from (\n"
            f"    {chequeo_md5(h)}\n"
            "  ) q where not coalesce(igual, false);\n"
            "  if v_mal is not null then\n"
            "    raise exception 'a la par 207: cuerpos distintos del archivo: %', v_mal;\n"
            "  end if;\n"
            "end\n"
            "$alapar207$;\n")


def despues() -> str:
    return ("begin read only;\n"
            "select string_agg(version || ':' || name, ', ' order by version) as ledger_desde_199\n"
            "  from supabase_migrations.schema_migrations where version >= '199';   -- 199, 200, 201, 202, 203, 204, 205, 206, 207\n"
            f"{chequeo_md5(esperadas())};   -- todas «igual» = true\n"
            "rollback;\n")


def main(argv: list[str]) -> int:
    if '--previa' in argv:
        print(previa())
    elif '--aplicar' in argv:
        print(aplicar())
    elif '--despues' in argv:
        print(despues())
    else:
        print(__doc__)
        return 2
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
