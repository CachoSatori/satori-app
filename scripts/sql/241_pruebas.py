#!/usr/bin/env python3
"""
Arma y corre scripts/sql/241_pruebas.sql (mig 241: terminar_reemplazo_pago pasa la foto del viejo al nuevo en el camino
sin la RPC atómica, resto del 377; el trigger trg_cash_movements_borrado_directo frena un borrado directo de un movimiento
con cosas ligadas, 385). Todo termina en ROLLBACK.

  python3 scripts/sql/241_pruebas.py --armar [--con238] [--mutar X]               # imprime la batería armada
  python3 scripts/sql/241_pruebas.py --psql "<conexión>" [--con238] [--mutar todas | X]   # corre con psql y dice si muerde
  python3 scripts/sql/241_pruebas.py --lista                                      # mutaciones y casos que tienen que caer

--con238: la base todavía no tiene la 238 (staging al 9-dic: ledger 237): la 238 entra tal cual dentro de la transacción
  descartada, antes de la 241. Staging (ref hwiatgic…): `--armar --con238 [--mutar X]` y pegar en el SQL de staging
  (conector): la última consulta es el RESUMEN y la transacción termina en ROLLBACK. Nunca contra PROD (ref yiczgdti…).
--local: Postgres 16 local armado con `HASTA=240 … bash scripts/sql/local_armar_base.sh <base>`: suma el preludio local de la
  200 y la 200, 202, 206 y 238 tal cual dentro de la transacción descartada (como 238_pruebas.py --local).
--staging: para el conector de staging (tope de tamaño): de la 238 entran solo reemplazar_pago_caja y
  delete_movement_cascade (cuerpos tal cual), el caso 01 usa solo la guarda de la 241 y sale compactado (sql_compacto).
--mutar viejas: la 241 NO se aplica: la batería tiene que caer en todo lo nuevo.
"""
from __future__ import annotations
import subprocess, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/241_caja_reemplazo_foto_y_borrado_directo.sql'
M238 = RAIZ / 'supabase/migrations/238_caja_pago_foto_y_saldo_favor.sql'
LOCAL = [RAIZ / 'scripts/sql/200_preludio_local.sql'] + [RAIZ / f'supabase/migrations/{f}' for f in (
    '200_caja_reemplazo_pago_atomico.sql', '202_caja_reemplazo_pago_endurecer.sql', '206_caja_reemplazo_freno_clave.sql')]
ROLLBACK = RAIZ / 'scripts/sql/241_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/241_pruebas.sql'

PASA_FOTOS = ("  update public.documents set linked_movement_id = v_nuevo.id where linked_movement_id = p_viejo;\n"
              "  get diagnostics v_fotos = row_count;\n")
ES_REEMPLAZO = "     or v_nuevo.client_op_id is distinct from v_nuevo.id\n"
MISMO_PROV = "     or v_nuevo.supplier_id is distinct from v_viejo.supplier_id\n"
MISMO_TURNO = "     or (v_viejo.session_id is not null and v_nuevo.session_id is distinct from v_viejo.session_id)\n"
YA_PAR = "  if exists (select 1 from public.cash_reemplazo_pares rp where rp.nuevo_id = p_nuevo)\n     or exists"
YA_ATOMICO = ("     or exists (select 1 from public.movement_deletions d\n"
              "                 where d.note = c_nota and d.deleted_at = v_nuevo.created_at\n"
              "                   and d.movement_snapshot->>'location_id' = v_nuevo.location_id) then")
TRIGGER = ("create trigger trg_cash_movements_borrado_directo before delete on public.cash_movements\n"
           "  for each row execute function public._cash_movements_borrado_directo();\n")
SOLO_API = "  if current_user in ('authenticated', 'anon') then"
SOBREPAGO = "    when exists (select 1 from public.supplier_credits sc where sc.source_movement_id = p_id and sc.origin = 'sobrepago') then 'SA379'\n"
APLICADAS = " and not ca.reversed) then 'SA385'"

# nombre → ([(archivo 'mig' | 'rb', texto, reemplazo)], casos que tienen que caer)
MUTACIONES: dict[str, tuple[list[tuple[str, str, str]], set[str]]] = {
    'viejas': ([], {'01', '10a', '10c', '11c', '15d', '15e', '16', '17', '18', '19', '20a', '20b', '20c', '20d', '20e', '30b', '90a'}),
    'sin_pasar_fotos': ([('mig', PASA_FOTOS, "  v_fotos := 0;\n")], {'10c', '11c'}),
    'sin_validar_cop': ([('mig', ES_REEMPLAZO, '')], {'13'}),
    'sin_mismo_proveedor': ([('mig', MISMO_PROV, '')], {'16'}),
    'sin_mismo_turno': ([('mig', MISMO_TURNO, '')], {'13'}),
    'sin_pares': ([('mig', YA_PAR, "  if false\n     or exists")], {'17'}),
    'sin_atomico_emparejado': ([('mig', YA_ATOMICO, "     or false then")], {'18'}),
    'con_reloj': ([('mig', MISMO_PROV, MISMO_PROV + "     or v_nuevo.created_at <= v_viejo.created_at\n")], {'19'}),
    'nuevo_que_falta_borra': ([('mig', "    raise exception 'El pago nuevo no está en la base. No se borró el anterior.' using errcode = 'P0002';",
                                "    null;")], {'12a'}),   # 12b lo sostiene igual la validación del reemplazo (22023)
    'sin_trigger': ([('mig', TRIGGER, '')], {'20a', '20b', '20c', '20d', '20e', '30b', '90a'}),
    'trigger_frena_a_todos': ([('mig', SOLO_API, "  if true then")], {'21a', '21d'}),   # 21b: F0 y la fase 7 ya sacaron lo ligado
    'trigger_sin_sobrepago': ([('mig', SOBREPAGO, '')], {'20b'}),
    'trigger_cuenta_reversadas': ([('mig', APLICADAS, ") then 'SA385'")], {'20f'}),
    'trigger_frena_nc': ([('mig', "sc.source_movement_id = p_id and sc.origin = 'sobrepago') then 'SA379'",
                           "sc.source_movement_id = p_id) then 'SA379'")], {'20g'}),
    'ligado_invoker': ([('mig', "stable\nsecurity definer\nset search_path = public, pg_temp\nas $lig$",
                         "stable\nset search_path = public, pg_temp\nas $lig$")], {'15d'}),
    'anon_ejecuta': ([('mig', "revoke all on function public.terminar_reemplazo_pago(uuid, uuid, text, text) from public, anon;",
                       "grant execute on function public.terminar_reemplazo_pago(uuid, uuid, text, text) to anon;")], {'15e'}),
    'rollback_deja_trigger': ([('rb', "drop trigger trg_cash_movements_borrado_directo on public.cash_movements;\n", '')], {'90a'}),
    'rollback_borra_pares': ([('rb', "  if not exists (select 1 from public.cash_reemplazo_pares) then", "  if true then")], {'90a'}),
}


def textos(mutar: str | None) -> tuple[str, str]:
    m, rb = MIG.read_text(), ROLLBACK.read_text()
    if mutar:
        for archivo, viejo, nuevo in MUTACIONES[mutar][0]:
            s = m if archivo == 'mig' else rb
            if s.count(viejo) != 1:
                sys.exit(f'mutación {mutar}: el ancla aparece {s.count(viejo)} veces en {archivo} (tiene que ser 1)')
            s = s.replace(viejo, nuevo)
            if archivo == 'mig':
                m = s
            else:
                rb = s
    return m, rb


def literal(texto: str, tag: str) -> str:
    if tag in texto:
        sys.exit(f'el texto no puede contener {tag}')
    return f'{tag}{texto}{tag}'


def m238_parcial() -> str:
    """Solo las secciones 2 y 3 de la 238 (reemplazar_pago_caja y delete_movement_cascade, cuerpos tal cual): lo único que
    la 241 necesita y su guarda mira. Para el conector de staging, que tiene tope de tamaño por consulta."""
    t = M238.read_text()
    i, j = t.index('-- ── 2. reemplazar_pago_caja'), t.index('-- ── 4. Salida del dueño')
    return t[i:j]


def guarda_241(m: str) -> str:
    """Solo el bloque de la guarda de la 241 (lo que prueba el caso 01)."""
    i = m.index('do $guarda241$')
    return m[i:m.index('$guarda241$;', i + 20) + len('$guarda241$;')]


def armar(mutar: str | None = None, con238: bool = False, local: bool = False, staging: bool = False) -> str:
    b = BATERIA.read_text()
    for mk in ('-- @@preludio@@', '-- @@241@@', '@@241_texto@@', '@@241_rollback_texto@@'):
        if b.count(mk) != 1:
            sys.exit(f'marcador {mk}: aparece {b.count(mk)} veces (tiene que ser 1)')
    m, rb = textos(mutar)
    preludio = '\n'.join(([f.read_text() for f in LOCAL] if local else []) + ([M238.read_text()] if con238 or local else [])) \
        or '-- (sin preludio: la base ya tiene la 238)'
    if staging:
        preludio = m238_parcial()
    aplicada = '-- (mutación «viejas»: la 241 NO se aplica)' if mutar == 'viejas' else m
    return (b.replace('-- @@preludio@@', preludio)
             .replace('-- @@241@@', aplicada)
             .replace('@@241_texto@@', literal(guarda_241(MIG.read_text()) if staging else MIG.read_text(), '$t241m$'))
             .replace('@@241_rollback_texto@@', literal(rb, '$t241r$')))


def resumen(sql: str, conexion: str) -> str:
    r = subprocess.run(['psql', conexion, '-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'], input=sql, text=True, capture_output=True)
    lineas = [x for x in r.stdout.splitlines() if x.startswith('RESUMEN')]
    if r.returncode != 0 or not lineas:
        return f'ERROR psql: {r.stderr.strip()[:400]}'
    return lineas[-1]


def caen(linea: str) -> set[str]:
    if ' · FALLAN: ' not in linea:
        return set()
    return {c.split(' ')[0] for c in linea.split(' · FALLAN: ', 1)[1].split(' | ')}


def main(argv: list[str]) -> None:
    mutar = argv[argv.index('--mutar') + 1] if '--mutar' in argv else None
    con238 = '--con238' in argv
    local = '--local' in argv
    if '--lista' in argv:
        for k, (_, c) in MUTACIONES.items():
            print(f'{k}: {", ".join(sorted(c))}')
        return
    if '--armar' in argv:
        sql = armar(mutar, con238, local, '--staging' in argv)
        if '--staging' in argv:
            sys.path.insert(0, str(Path(__file__).resolve().parent))
            from sql_compacto import compactar  # R37: respeta los cuerpos dollar-quoted (las huellas md5 no cambian)
            sql = compactar(sql)
        print(sql)
        return
    if '--psql' in argv:
        con = argv[argv.index('--psql') + 1]
        if 'yiczgdti' in con:
            sys.exit('NUNCA contra PROD')
        nombres = list(MUTACIONES) if mutar == 'todas' else [mutar] if mutar else []
        print('sin mutar:', resumen(armar(None, con238, local), con))
        malas = 0
        for n in nombres:
            linea = resumen(armar(n, con238, local), con)
            faltan = MUTACIONES[n][1] - caen(linea)
            print(f'{n}: {"MUERDE" if not faltan else "NO MUERDE en " + ", ".join(sorted(faltan))}')
            malas += bool(faltan)
        sys.exit(1 if malas else 0)
    print(__doc__)


if __name__ == '__main__':
    main(sys.argv[1:])
