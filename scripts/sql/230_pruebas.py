#!/usr/bin/env python3
"""
Arma y corre scripts/sql/230_pruebas.sql (apagar «Revisión» en la fuente; SPEC-flujo-compras-stock PR 9).
Todo termina en ROLLBACK o en un ERROR a propósito: no queda nada.

  python3 scripts/sql/230_pruebas.py --armar [--mutar X]                 # imprime la batería armada (psql)
  python3 scripts/sql/230_pruebas.py --psql "<conexión>" [--mutar todas | X]   # corre y dice si muerde
  python3 scripts/sql/230_pruebas.py --staging [--mutar todas | X]       # STAGING por la Management API (ref FIJO; termina
                                                                         # siempre en un ERROR con el resultado: no queda nada)
  python3 scripts/sql/230_pruebas.py --bloque-staging [--mutar X]        # imprime ese mismo bloque (para el conector)
  python3 scripts/sql/230_pruebas.py --lista                             # mutaciones y casos que tienen que caer

Base: con la 040 y la 042 y SIN la 230. Staging (ref hwiatgic…) o un Postgres 16 local armado con
`HASTA=229 PGHOST=… PGPORT=… PGUSER=… bash scripts/sql/local_armar_base.sh <base>`. Nunca contra PROD (ref yiczgdti…).
"""
from __future__ import annotations
import json, os, subprocess, sys, urllib.error, urllib.request
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/230_revision_apagar_fuente.sql'
ROLLBACK = RAIZ / 'scripts/sql/230_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/230_pruebas.sql'
REF_STAGING = 'hwiatgicyyqyezqwldia'   # SOLO staging (regla 7): fijo, no se pasa por argumento

RAMA_B_042 = """  -- (b) Vía mercadería: crear la tarea de revisión de inventario (INV-1) si no hay una activa.
  if NEW.classification = 'mercaderia' then
    if not exists (
      select 1 from public.inventory_review_task
       where cash_movement_id = NEW.id
         and status in ('PENDIENTE','EN_REVISION','COMPLETADA')
    ) then
      insert into public.inventory_review_task (
        cash_movement_id, supplier_id, document_id, status,
        classification, suggested_classification, suggested_confidence,
        amount_crc, currency, fx_rate, entry_date, created_by
      ) values (
        NEW.id, NEW.supplier_id,
        (select id from public.documents
           where linked_movement_id = NEW.id order by created_at desc limit 1),
        'PENDIENTE',
        NEW.classification, NEW.suggested_classification, NEW.suggested_confidence,
        NEW.amount_crc::numeric, NEW.currency::text, coalesce(NEW.exchange_rate, 1), v_date, auth.uid()
      );
    end if;
  end if;
"""
RAMA_B_230 = "  -- (b) Vía mercadería: APAGADA en la 230 (PR 9, D-A4). Ya no se crea la tarea de Revisión de inventario.\n"
RAMA_A = """  if NEW.classification = 'operativa' and NEW.status = 'aprobado' and NEW.account_id is not null then
    perform public.post_accounting_entry("""

# nombre → ([(texto, reemplazo)] sobre la migración, casos que tienen que caer)
MUTACIONES: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    # la fuente vuelve (la 230 restaura la rama (b) de la 042): el pago con foto crea tarea otra vez
    'rama_b_vuelve': ([(RAMA_B_230, RAMA_B_042)], {'10', '13', '14', '31', '32'}),
    # se pierde la rama (a): el gasto operativo deja de asentarse
    'sin_rama_a': ([(RAMA_A, "  if false then\n    perform public.post_accounting_entry(")], {'20', '31'}),
    # la guarda no busca otras fuentes
    'guarda_sin_otras': ([("  if v_otras is not null then\n", "  if false then\n")], {'42'}),
    # la guarda no mira el md5 (correría dos veces o sobre otro cuerpo)
    'guarda_sin_md5': ([("  if v_md5 is distinct from 'aa5c998da6148355c6a5b2db66fe1711' /* 042 */ then\n", "  if false then\n")], {'44'}),
    # la 230 cambia el evento del trigger (solo después de insert)
    'trigger_evento': ([("comment on function public.unif_on_cash_movement() is\n",
                         "drop trigger cash_movements_unif on public.cash_movements;\n"
                         "create trigger cash_movements_unif after insert on public.cash_movements\n"
                         "  for each row execute function public.unif_on_cash_movement();\n"
                         "comment on function public.unif_on_cash_movement() is\n")], {'30'}),
    # la guarda no mira el trigger
    'guarda_sin_trigger': ([("  if not exists (select 1 from pg_trigger t\n", "  if false and not exists (select 1 from pg_trigger t\n")], {'45'}),
    # la vuelta atrás sin su guarda (correría sobre cualquier cuerpo)
    'rollback_sin_guarda': ([], {'46'}),
}

# mutaciones que rompen la VUELTA ATRÁS (no la migración)
MUT_ROLLBACK: dict[str, list[tuple[str, str]]] = {
    'rollback_sin_guarda': [("       where p.oid = 'public.unif_on_cash_movement()'::regprocedure) is distinct from 'ec591690dede949e3dbbafff1d70c3be' /* 230 */ then\n",
                             "       where p.oid = 'public.unif_on_cash_movement()'::regprocedure) is distinct from 'ec591690dede949e3dbbafff1d70c3be' and false then\n")],
}


def migracion(mutar: str | None) -> str:
    t = MIG.read_text()
    if mutar:
        for a, b in MUTACIONES[mutar][0]:
            assert t.count(a) == 1, f'mutación {mutar}: el texto no aparece una sola vez'
            t = t.replace(a, b)
    return t


def rollback(mutar: str | None) -> str:
    t = ROLLBACK.read_text()
    for x, y in MUT_ROLLBACK.get(mutar or '', []):
        assert t.count(x) == 1, f'mutación {mutar}: el texto no aparece una sola vez en la vuelta atrás'
        t = t.replace(x, y)
    return t


def armar(mutar: str | None = None) -> str:
    b = BATERIA.read_text()
    m = migracion(mutar)
    rb = rollback(mutar)
    for tag in ('$rb$', '$rb2$', '$mg$', '$mg2$', '$mg3$', '$mg4$'):
        assert tag not in m and tag not in rb, f'{tag} choca con el texto'
    b = b.replace('-- @@230@@', m)
    b = b.replace('-- @@rollback@@', rb)
    b = b.replace('-- @@230texto@@', m)
    return b


def para_staging(sql: str) -> str:
    """El conector no muestra selects intermedios: la cola se cambia por un ERROR con el resultado (nada queda)."""
    cola = sql[sql.index('-- @@cola@@'):]
    return sql.replace(cola, """do $fin230$ begin
  raise exception 'RESULTADO230 %', (select json_build_object(
    'pasa', bool_and(ok) and count(*) = 20, 'casos', count(*),
    'fallan', coalesce(json_agg(json_build_object('caso', caso, 'detalle', detalle)) filter (where ok is not true), '[]'))
    from _r230);
end $fin230$;
rollback;
""")


def api_staging(sql: str) -> tuple[int, str]:
    """Management API sobre el ref FIJO de staging. Token: SUPABASE_ACCESS_TOKEN (nunca se imprime)."""
    req = urllib.request.Request(f'https://api.supabase.com/v1/projects/{REF_STAGING}/database/query', method='POST',
                                 data=json.dumps({'query': sql}).encode(),
                                 headers={'Authorization': f"Bearer {os.environ.get('SUPABASE_ACCESS_TOKEN', 'x')}",
                                          'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            return r.status, r.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()


def correr_staging(mutar: str | None) -> tuple[bool, set[str], str]:
    _, cuerpo = api_staging(para_staging(armar(mutar)))
    t = cuerpo.replace('\\"', '"')
    i = t.find('RESULTADO230 {')
    if i < 0:
        return False, set(), cuerpo[-1500:]
    r, _ = json.JSONDecoder().raw_decode(t[i + len('RESULTADO230 '):])
    return bool(r['pasa']), {f['caso'] for f in r['fallan']}, json.dumps(r, ensure_ascii=False)


def correr(conn: str, mutar: str | None) -> tuple[bool, set[str], str]:
    p = subprocess.run(['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', conn], input=armar(mutar),
                       capture_output=True, text=True)
    salida = p.stdout + p.stderr
    fallan = set()
    for linea in p.stdout.splitlines():
        partes = linea.split('|')
        if len(partes) == 3 and partes[1] == 'f':
            fallan.add(partes[0])
    pasa = p.returncode == 0 and 'RESULTADO PASA' in p.stdout
    return pasa, fallan, salida


def main(a: list[str]) -> int:
    mutar = a[a.index('--mutar') + 1] if '--mutar' in a else None
    if '--lista' in a:
        for k, (_, casos) in MUTACIONES.items():
            print(f'{k}: caen {sorted(casos)}')
        return 0
    if '--armar' in a:
        print(armar(mutar))
        return 0
    if '--bloque-staging' in a:
        print(para_staging(armar(mutar)))
        return 0
    if '--psql' in a or '--staging' in a:
        if '--staging' in a:
            corre = correr_staging
        else:
            conn = a[a.index('--psql') + 1]
            if 'yiczgdti' in conn:
                print('NUNCA contra PROD')
                return 2
            corre = lambda k: correr(conn, k)  # noqa: E731
        if mutar in (None, 'ninguna'):
            pasa, fallan, salida = corre(None)
            print(salida)
            return 0 if pasa else 1
        malas = 0
        for k in (MUTACIONES if mutar == 'todas' else [mutar]):
            pasa, fallan, salida = corre(k)
            esperadas = MUTACIONES[k][1]
            muerde = not pasa and esperadas <= fallan
            print(f'mutación {k}: caen {sorted(fallan)} (se esperaban {sorted(esperadas)}) → {"MUERDE" if muerde else "NO MUERDE"}')
            if not muerde:
                malas += 1
                print(salida[-2000:])
        return 1 if malas else 0
    print(__doc__)
    return 2


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
