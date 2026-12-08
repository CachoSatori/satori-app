#!/usr/bin/env python3
"""
Arma y corre scripts/sql/238_pruebas.sql (mig 238, G-027: la foto pasa al pago nuevo al editar un pago, hallazgo 377;
no se borra ni se cambia un pago que originó un saldo a favor vivo y la salida del dueño anular_saldo_favor_de_pago,
hallazgo 379; delete_supplier_credit no borra un saldo por sobrepago con origen vivo, hallazgo 380). Todo termina en
ROLLBACK.

  python3 scripts/sql/238_pruebas.py --armar [--local] [--mutar X]                 # imprime la batería armada
  python3 scripts/sql/238_pruebas.py --psql "<conexión>" [--local] [--mutar todas | X]   # corre con psql y dice si muerde
  python3 scripts/sql/238_pruebas.py --lista                                        # mutaciones y casos que tienen que caer
  python3 scripts/sql/238_pruebas.py --huellas                                      # md5 de los cuerpos (206 / 238 / rollback)

--local: suma, dentro de la transacción descartada, scripts/sql/200_preludio_local.sql y la 200, la 202 y la 206 tal cual
  (en un Postgres local armado con `local_armar_base.sh` no entran solas), para un Postgres 16 armado con
  `PGHOST=… PGPORT=… PGUSER=… bash scripts/sql/local_armar_base.sh <base>` (sin la 238).
Staging (ref hwiatgic…): `--armar --staging [--mutar X]` (la 238 entra desde su texto, una sola copia, y sale compactado
  con sql_compacto, R37) y pegar en el SQL de staging (conector): la salida es la última consulta
  (RESUMEN) y la transacción termina en ROLLBACK. Nunca contra PROD (ref yiczgdti…).
--mutar viejas: la 238 NO se aplica (quedan las funciones de la 206): la batería tiene que caer en 377 y 379.
Antes de armar verifica que las huellas de la guarda de la 238 y de 238_rollback.sql sean las de los cuerpos de los
archivos (md5 de lo que hay entre $$ … $$, sin espacios).
"""
from __future__ import annotations
import hashlib, re, subprocess, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sql_compacto import compactar  # noqa: E402  (R37: respeta los cuerpos dollar-quoted; la huella md5 no cambia)

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/238_caja_pago_foto_y_saldo_favor.sql'
M200 = RAIZ / 'supabase/migrations/200_caja_reemplazo_pago_atomico.sql'
M202 = RAIZ / 'supabase/migrations/202_caja_reemplazo_pago_endurecer.sql'
M206 = RAIZ / 'supabase/migrations/206_caja_reemplazo_freno_clave.sql'
M069 = RAIZ / 'supabase/migrations/069_get_my_role_is_active.sql'
ROLLBACK = RAIZ / 'scripts/sql/238_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/238_pruebas.sql'
PRELUDIO200 = RAIZ / 'scripts/sql/200_preludio_local.sql'

H206 = {'reemplazar': '8545' '6458e90e0f14c1fe3025a5ea8d1b',   # partida: 8 dígitos seguidos parecen un teléfono
        'cascada': 'bf0b1edac1b16784df9a30ccb752384d'}
H238 = {'reemplazar': '94a2133de8c3fb79fd2ef7e6a5dc077b', 'cascada': '4a5d9a924962c09a75d71fbed117aea7',
        'credito': '8f951a445f131284cff7a56c6fd13d36'}
# delete_supplier_credit vivo (069; prod y staging al 7-dic): md5 sin espacios (guarda) y md5 crudo de prosrc (byte a byte).
H069 = {'credito': 'b779d12b668250c12a1ea2ff3cd808a7', 'crudo': '768fcc1b9f7f0501b7df8d55788c8f00'}

REENLACE = "  update public.documents set linked_movement_id = v_ya.id where linked_movement_id = p_viejo;\n"
GUARDA_F8 = ("       -- 238 · hallazgo 377: nunca se borra una foto enlazada a otro pago vivo (la que el reemplazo pasó al nuevo)\n"
             "       and not exists (select 1 from public.documents d2 where d2.id = v_doc and d2.linked_movement_id is not null) then")
FRENO_SALDO_INI = "  if v_sf_n > 0 then\n    if v_sf_apps > 0 then"
FRENO_380 = ("  if exists (select 1 from public.supplier_credits sc\n"
             "              where sc.id = p_credit_id and sc.origin = 'sobrepago'\n"
             "                and exists (select 1 from public.cash_movements m where m.id = sc.source_movement_id)) then")
# La sección 5 entera de la 238 (delete_supplier_credit): sin ella queda la de la 069 (mutación «credito_viejo»).
SECCION5_INI = '-- ── 5. delete_supplier_credit (069 + '

# nombre → ([(archivo 'mig' | 'rb', texto, reemplazo)], casos que tienen que caer)
# (texto None = la sección entera de delete_supplier_credit de ese archivo)
MUTACIONES: dict[str, tuple[list[tuple[str, str | None, str]], set[str]]] = {
    # ── sin la 238: las funciones viejas (206) ──
    'viejas': ([], {'10a', '10b', '11a', '11b', '20', '21', '22', '25', 'X1', 'X2', 'X4', 'X5', 'X6', 'X7'}),
    # ── 377 ──
    'sin_reenlace': ([('mig', REENLACE, '')], {'10a', '10b', '11a', '11b'}),
    'reenlace_solo_uno': ([('mig', REENLACE, "  update public.documents set linked_movement_id = v_ya.id\n"
                                             "   where id = (select min(id::text)::uuid from public.documents where linked_movement_id = p_viejo);\n")],
                          {'10b'}),
    'fase8_sin_guarda': ([('mig', GUARDA_F8, "       then")], {'11a', '11b', 'X4'}),
    # ── 379 ──
    'sin_freno_saldo': ([('mig', FRENO_SALDO_INI, "  if false then\n    if v_sf_apps > 0 then")], {'20', '21', '21b', '22', 'X1', 'X5'}),
    'freno_saldo_cuenta_nc': ([('mig', "   where sc.source_movement_id = p_movement_id and sc.origin = 'sobrepago';",
                                "   where sc.source_movement_id = p_movement_id;")], {'12d'}),
    'freno_sin_aplicadas': ([('mig', "    if v_sf_apps > 0 then\n      raise exception 'Este pago generó un saldo a favor del proveedor que ya se usó",
                              "    if false then\n      raise exception 'Este pago generó un saldo a favor del proveedor que ya se usó")], {'22'}),
    'freno_otro_codigo': ([('mig', "  if v_sf_n > 0 then\n    if v_sf_apps > 0 then\n      raise exception 'Este pago generó un saldo a favor del proveedor que ya se usó en otra factura. No se puede borrar ni cambiar este pago. Qué hacer: pedile al dueño que lo revise (primero hay que deshacer dónde se usó ese saldo y después anularlo).'\n        using errcode = 'SA379';",
                            "  if v_sf_n > 0 then\n    if v_sf_apps > 0 then\n      raise exception 'Este pago generó un saldo a favor del proveedor que ya se usó en otra factura. No se puede borrar ni cambiar este pago. Qué hacer: pedile al dueño que lo revise (primero hay que deshacer dónde se usó ese saldo y después anularlo).'\n        using errcode = 'P0001';")],
                          {'22'}),
    # ── la salida del dueño ──
    'salida_sin_rol': ([('mig', "  if v_uid is null or v_rol is distinct from 'owner' then",
                         "  if v_uid is null or v_rol not in ('owner', 'manager', 'cajero') then")], {'23', '23a'}),
    'salida_con_aplicadas': ([('mig', "  if v_act > 0 then\n    raise exception 'Este saldo a favor ya se usó",
                               "  if false then\n    raise exception 'Este saldo a favor ya se usó")], {'22a'}),
    'salida_sin_nota': ([('mig', "  if v_nota = '' or length(v_nota) > 500 then", "  if length(v_nota) > 500 then")], {'24'}),
    'salida_nota_sin_tope': ([('mig', "  if v_nota = '' or length(v_nota) > 500 then", "  if v_nota = '' then")], {'X6'}),
    'salida_sin_rastro': ([('mig', "  insert into public.supplier_credit_anulaciones (credit_id, supplier_id, source_movement_id, credit_snapshot, applications_snapshot,\n"
                                   "                                                  nota, anulado_por, anulado_rol)\n"
                                   "    values (v_c.id, v_c.supplier_id, v_c.source_movement_id, to_jsonb(v_c), v_apps, v_nota, v_uid, v_rol::text);\n", "")],
                          {'25a', '28a'}),
    'salida_no_saca_saldo': ([('mig', "  delete from public.supplier_credits where id = p_credit_id;   -- arrastra", "  perform 1;   -- arrastra")],
                             {'25', '26'}),
    'rastro_editable': ([('mig', "create trigger trg_supplier_credit_anulaciones_inmutable before update or delete on public.supplier_credit_anulaciones\n"
                                 "  for each row execute function public._supplier_credit_anulaciones_inmutable();\n", "")], {'27', '27a'}),
    'rastro_lectura_abierta': ([('mig', "  using ((select public.get_my_role())::text in ('owner', 'manager', 'contador'));",
                                 "  using (true);")], {'28'}),
    'rastro_insert_abierto': ([('mig', "grant select on table public.supplier_credit_anulaciones to authenticated;",
                                "grant select, insert, delete on table public.supplier_credit_anulaciones to authenticated;")], {'X7'}),
    # ── 380: delete_supplier_credit ──
    'credito_viejo': ([('mig', None, '')], {'X1'}),   # la sección 5 entera fuera: queda la delete_supplier_credit de la 069
    'credito_sin_freno': ([('mig', FRENO_380, "  if false then")], {'X1'}),
    'credito_frena_sin_origen': ([('mig', "                and exists (select 1 from public.cash_movements m where m.id = sc.source_movement_id)) then",
                                   "                ) then")], {'X1c'}),
    'credito_frena_nc': ([('mig', "              where sc.id = p_credit_id and sc.origin = 'sobrepago'\n",
                           "              where sc.id = p_credit_id\n")], {'X1d'}),
    'credito_otro_codigo': ([('mig', "      using errcode = 'SA380';", "      using errcode = 'P0001';")], {'X1'}),
    'guarda_sin_069': ([('mig', "  if v_s <> 'b779d12b668250c12a1ea2ff3cd808a7' then", "  if false then")], {'01b'}),
    'rollback_deja_credito': ([('rb', None, '')], {'95', '95a'}),   # la vuelta atrás sin su sección 3: queda la de la 238
    'anon_ejecuta': ([('mig', "revoke all on function public.anular_saldo_favor_de_pago(uuid, text) from public, anon;",
                       "grant execute on function public.anular_saldo_favor_de_pago(uuid, text) to anon;")], {'03'}),
    # ── guarda y vuelta atrás ──
    'guarda_sin_206': ([('mig', "  if v_r <> '8545' || '6458e90e0f14c1fe3025a5ea8d1b' or v_c <> 'ec56e5b77dad0552543a037e0ccf34c3' or v_d <> 'bf0b1edac1b16784df9a30ccb752384d' then",
                         "  if false then")], {'01'}),
    'guarda_sin_ya_aplicada': ([('mig', f"  if v_r = '{H238['reemplazar']}' and v_d = '{H238['cascada']}' and v_s = '{H238['credito']}' then",
                                 "  if false then")], {'02'}),
    'rollback_sin_guarda': ([('rb', f"  if v_r is distinct from '{H238['reemplazar']}' or v_d is distinct from '{H238['cascada']}'\n"
                                    f"     or v_s is distinct from '{H238['credito']}' then",
                              "  if false then")], {'93'}),
    'rollback_cuerpo_distinto': ([('rb', "-- = NOTA_REEMPLAZO del aparato", "-- = la nota del aparato")], {'90'}),
    'rollback_cascada_distinta': ([('rb', "  -- ── FASE 1 · AUTORIZACIÓN (CAMBIO 1 vs 043)", "  -- ── FASE 1 · AUTORIZACIÓN")], {'90'}),
    'rollback_borra_rastro': ([('rb', "    if exists (select 1 from public.supplier_credit_anulaciones) then", "    if false then")], {'92'}),
    'rollback_deja_tabla_vacia': ([('rb', "      drop table public.supplier_credit_anulaciones;\n", "")], {'94'}),
    'rollback_deja_salida': ([('rb', "drop function if exists public.anular_saldo_favor_de_pago(uuid, text);\n", "")], {'91'}),
}


def huellas(texto: str) -> list[str]:
    """md5 (sin espacios) de cada cuerpo $$ … $$ del archivo, en orden."""
    return [hashlib.md5(re.sub(r'\s', '', b).encode()).hexdigest() for b in re.findall(r'\$\$(.*?)\$\$', texto, re.S)]


def def_069(texto: str) -> str:
    """La definición de delete_supplier_credit de la 069, del CREATE al $function$; final."""
    i = texto.index('CREATE OR REPLACE FUNCTION public.delete_supplier_credit(')
    return texto[i:texto.index('$function$;', i) + len('$function$;')]


def seccion(archivo: str, texto: str) -> str:
    """El bloque de delete_supplier_credit: sección 5 de la 238 o sección 3 de la vuelta atrás (hasta el final)."""
    ini = SECCION5_INI if archivo == 'mig' else '-- ── 3. delete_supplier_credit (= 069'
    if texto.count(ini) != 1:
        sys.exit(f'no está (o está repetida) la sección de delete_supplier_credit en {archivo}')
    return texto[texto.index(ini):]


def verificar_huellas() -> None:
    if huellas(M206.read_text()) != [H206['reemplazar'], H206['cascada']]:
        sys.exit('la 206 del árbol no tiene las huellas de prod')
    if huellas(MIG.read_text()) != [H238['reemplazar'], H238['cascada'], H238['credito']]:
        sys.exit(f'los cuerpos de la 238 cambiaron: huellas {huellas(MIG.read_text())}; actualizá la guarda, el rollback y H238')
    if huellas(ROLLBACK.read_text()) != [H206['reemplazar'], H206['cascada']]:
        sys.exit('238_rollback.sql no tiene los cuerpos EXACTOS de la 206')
    d069 = def_069(M069.read_text())
    cuerpo = re.search(r'\$function\$(.*?)\$function\$', d069, re.S).group(1)
    if hashlib.md5(re.sub(r'\s', '', cuerpo).encode()).hexdigest() != H069['credito'] \
       or hashlib.md5(cuerpo.encode()).hexdigest() != H069['crudo']:
        sys.exit('la delete_supplier_credit de la 069 del árbol no tiene las huellas de prod')
    m, rb = MIG.read_text(), ROLLBACK.read_text()
    if rb.count(d069) != 1:
        sys.exit('238_rollback.sql no trae la delete_supplier_credit de la 069 byte a byte')
    for t, donde in ((REENLACE, m), (GUARDA_F8, m), (FRENO_SALDO_INI, m), (FRENO_380, m),
                     (f"  if v_r = '{H238['reemplazar']}' and v_d = '{H238['cascada']}' and v_s = '{H238['credito']}' then", m),
                     (f"  if v_s <> '{H069['credito']}' then", m),
                     (f"     or v_s is distinct from '{H238['credito']}' then", rb)):
        if donde.count(t) != 1:
            sys.exit(f'guarda: no está (o está repetida) la línea {t.strip()[:60]}…')


def textos(mutar: str | None) -> tuple[str, str]:
    m, rb = MIG.read_text(), ROLLBACK.read_text()
    if mutar:
        for archivo, viejo, nuevo in MUTACIONES[mutar][0]:
            s = m if archivo == 'mig' else rb
            if viejo is None:
                viejo = seccion(archivo, s)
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


def armar(mutar: str | None = None, local: bool = False, staging: bool = False) -> str:
    verificar_huellas()
    b = BATERIA.read_text()
    for mk in ('-- @@preludio@@', '-- @@238@@', '@@238_texto@@', '@@238_rollback_texto@@'):
        if b.count(mk) != 1:
            sys.exit(f'marcador {mk}: aparece {b.count(mk)} veces (tiene que ser 1)')
    m, rb = textos(mutar)
    preludio = '\n'.join([PRELUDIO200.read_text(), M200.read_text(), M202.read_text(), M206.read_text()]) if local \
        else '-- (sin preludio: staging ya tiene la 200, la 202 y la 206)'
    aplicada = '-- (mutación «viejas»: la 238 NO se aplica)' if mutar == 'viejas' else m
    if staging and mutar != 'viejas':
        aplicada = "do $x$ begin execute (select v from _t238 where k = 'm238'); end $x$;"   # la 238 entra desde el texto, una sola copia
    b = b.replace('-- @@preludio@@', preludio).replace('-- @@238@@', aplicada)
    b = b.replace('@@238_texto@@', literal(m, '$m238t$')).replace('@@238_rollback_texto@@', literal(rb, '$rb238t$'))
    return compactar(b) if staging else b


def correr(conn: str, sql: str) -> tuple[dict[str, bool], str]:
    if 'yiczgdti' in conn:
        sys.exit('238_pruebas: nunca contra PROD')
    r = subprocess.run(['psql', conn, '-X', '-q', '-At', '-F', '\t', '-v', 'ON_ERROR_STOP=1'], input=sql, text=True, capture_output=True)
    res: dict[str, bool] = {}
    for linea in r.stdout.splitlines():
        p = linea.split('\t')
        if len(p) >= 3 and p[0].isdigit() and p[1].strip() in ('ok', 'FALLA'):
            clave = p[2].split(' ')[0]
            res[clave] = res.get(clave, True) and p[1].strip() == 'ok'
    return res, r.stdout + r.stderr


def main(a: list[str]) -> int:
    if '--lista' in a:
        for k, (_, caen) in MUTACIONES.items():
            print(f'{k}: caen {", ".join(sorted(caen))}')
        return 0
    if '--huellas' in a:
        verificar_huellas()
        print('206 =', H206, '\n069 =', H069, '\n238 =', H238, '\nrollback = 206 + 069: ok')
        return 0
    mutar = a[a.index('--mutar') + 1] if '--mutar' in a else None
    if mutar and mutar != 'todas' and mutar not in MUTACIONES:
        sys.exit(f'mutación desconocida: {mutar}')
    local = '--local' in a
    if '--armar' in a:
        if '--staging' in a and local:
            sys.exit('--staging y --local no van juntos')
        print(armar(None if mutar == 'todas' else mutar, local, '--staging' in a))
        return 0
    if '--psql' not in a:
        print(__doc__)
        return 2
    conn = a[a.index('--psql') + 1]
    if mutar is None:
        res, salida = correr(conn, armar(None, local))
        print(salida)
        return 0 if res and all(res.values()) else 1
    malas = 0
    for nombre in (list(MUTACIONES) if mutar == 'todas' else [mutar]):
        res, salida = correr(conn, armar(nombre, local))
        caen = {k for k, v in res.items() if not v}
        faltan = MUTACIONES[nombre][1] - caen
        if not res:
            print(f'✗ {nombre}: la batería no corrió\n{salida[-1500:]}')
            malas += 1
        elif faltan:
            print(f'✗ {nombre}: NO cayeron {sorted(faltan)} (cayeron {sorted(caen)})')
            malas += 1
        else:
            print(f'✓ {nombre}: caen {len(caen)} ({", ".join(sorted(caen))})')
    return 1 if malas else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
