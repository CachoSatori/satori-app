#!/usr/bin/env python3
"""
Arma y corre scripts/sql/239_pruebas.sql (mig 239, medidor «Cobertura de fotos», solo lectura): llena los marcadores con
el cuerpo de la 239 (rota a propósito con --mutar), su guarda y su vuelta atrás, todo dentro de una transacción que
termina en ROLLBACK. Nunca contra PROD (ref yiczgdti…).

  python3 scripts/sql/239_pruebas.py --armar [--compacto] [--mutar X] # imprime la batería armada (para pegar en staging)
  python3 scripts/sql/239_pruebas.py --psql "<conexión>" [--mutar todas | X]   # corre con psql y dice si muerde
  python3 scripts/sql/239_pruebas.py --lista                         # mutaciones y casos que tienen que caer
  python3 scripts/sql/239_pruebas.py --veredicto '<json de r239>' [--mutar X]  # juzga una salida pegada del conector

Staging (ref hwiatgic…) por el conector: `--armar [--mutar X]`, pegar; la última consulta devuelve `r239` (lista de
casos) y la transacción termina en ROLLBACK. Con `--veredicto` se juzga esa salida (sin mutación: todo ok; con
mutación: caen sus casos).
"""
from __future__ import annotations
import json, re, subprocess, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/239_fe_cobertura_fotos.sql'
ROLLBACK = RAIZ / 'scripts/sql/239_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/239_pruebas.sql'

# nombre → ([(texto de la 239, reemplazo)], casos que tienen que caer)
MUTACIONES: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    # sin el filtro de tipo: entra la foto «otro» (el conteo cambia)
    'sin_filtro_tipo': ([("   where coalesce(nullif(btrim(d0.v ->> 'tipo'), ''), d0.tipo_doc) in ('factura', 'proforma')\n", "\n")],
                        {'01', '10'}),
    # solo facturas: las proformas desaparecen
    'solo_factura': ([("d0.tipo_doc) in ('factura', 'proforma')", "d0.tipo_doc) in ('factura')")], {'01', '02', '04', '11'}),
    # la regla de candidata deja de exigir moneda: la foto en USD calza con la FE en colones
    'candidata_sin_moneda': ([("from fo join fe on fe.moneda = fo.moneda and abs", "from fo join fe on abs")], {'01', '02', '08'}),
    # las descartadas cuentan
    'con_descartadas': ([("     where d.estado is distinct from 'descartado'\n", "     where true\n")], {'01', '10'}),
    # A ignora el cruce (solo FE histórica): lo cruzado cae a B
    'sin_cruce': ([("bool_or(r ->> 'comprobante_id' is not null or r ->> 'estado' = 'fe_historica')",
                    "bool_or(r ->> 'estado' = 'fe_historica')")], {'01', '03'}),
    # «mismo emisor» a ±15 días: la vencida pasa a C
    'mismo_emisor_15': ([("and abs(fo.f_rec - fe.f_em) <= 30) as mismo", "and abs(fo.f_rec - fe.f_em) <= 15) as mismo")], {'04'}),
    # «total idéntico» sin tope de ±₡1: cualquier total a 7 días calza
    'identico_sin_tope': ([("(abs(fo.total - fe.total) <= case when fo.moneda = 'CRC' then 1 else 0.01 end and abs(fo.f_rec - fe.f_em) <= 7) as identico",
                            "(abs(fo.f_rec - fe.f_em) <= 7) as identico")], {'01', '02'}),
    # cualquier rol de compras entra (manager, contador)
    'sin_solo_owner': ([("public._fe_rol_compras() is distinct from 'owner'", "public._fe_rol_compras() is null")], {'P1', 'P2'}),
    # con un local pedido no filtra
    'local_sin_filtro': ([("        or f.location_id = p_local\n", "        or p_local is not null\n")], {'05', '06'}),
    # umbral de confianza distinto del de la app (0,5)
    'umbral_03': ([("then btrim(d0.raw ->> 'confianza')::numeric end, 0) < 0.5", "then btrim(d0.raw ->> 'confianza')::numeric end, 0) < 0.3")],
                  {'03'}),
    # ── ronda 2 del #491 ──
    # I1: la FE ya unida a otra foto vuelve a ser candidata (la foto X2 cae en B)
    'candidata_con_tomadas': ([("     and not exists (select 1 from tom where tom.cid = par.comprobante_id and tom.document_id is distinct from par.document_id)\n", "\n")],
                              {'12', '13'}),
    # I1: el medidor no le pasa las recepciones a la regla
    'medidor_sin_recepciones': ([("public._fe_foto_candidatas(p_desde, p_hasta, v_conc -> 'recepciones') c", "public._fe_foto_candidatas(p_desde, p_hasta) c")], {'12'}),
    # I2: una foto con FE histórica no cuenta como A
    'sin_historica': ([("bool_or(r ->> 'comprobante_id' is not null or r ->> 'estado' = 'fe_historica')",
                        "bool_or(r ->> 'comprobante_id' is not null)")], {'15'}),
    # M1: «exacta por confirmar» cuenta como A
    'exacta_como_a': ([("bool_or(r ->> 'comprobante_id' is not null or r ->> 'estado' = 'fe_historica')",
                        "bool_or(r ->> 'comprobante_id' is not null or r ->> 'exacta_de' is not null or r ->> 'estado' = 'fe_historica')")], {'12'}),
    # M1: «exacta por confirmar» no va a «por revisar»
    'sin_exacta_de': ([("bool_or(r ->> 'exacta_de' is not null or r ->> 'estado' = 'para_revisar')", "bool_or(r ->> 'estado' = 'para_revisar')")], {'12'}),
    # M2: una nota de crédito es candidata
    'nc_candidata': ([("     where c.tipo in ('factura', 'tiquete', 'factura_compra') and c.total_comprobante is not null\n",
                       "     where c.total_comprobante is not null\n")], {'12'}),
    # M2: una FE reclasificada «personal» / «otra empresa» es candidata
    'excluida_candidata': ([("       and coalesce(k.clase, 'normal') not in ('otra_empresa', 'personal')\n       and not exists (select 1 from public.fe_respuestas",
                             "       and not exists (select 1 from public.fe_respuestas")], {'12'}),
    # M2: una FE rechazada por Hacienda es candidata
    'rechazada_candidata': ([("       and not exists (select 1 from public.fe_respuestas x where x.clave = c.clave and x.mensaje = 'rechazado')\n       -- solo",
                              "       -- solo")], {'12'}),
    # M2: sin el tope de 365 días
    'sin_tope_365': ([(" or p_desde < v_hoy - 365 then", " then")], {'P9'}),
    # «por revisar» no se separa: va a «mismo emisor»
    'sin_por_revisar': ([("                       when coalesce(r.por_revisar, false) then 'b_por_revisar'\n", "")], {'02'}),
}


def _sacar_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def cuerpo(mutar: str | None) -> str:
    mig = MIG.read_text(encoding='utf-8')
    if mutar:
        for viejo, nuevo in MUTACIONES[mutar][0]:
            if mig.count(viejo) != 1:
                sys.exit(f'mutación {mutar}: el ancla no está (o está repetida) en la 239')
            mig = mig.replace(viejo, nuevo)
    return _sacar_beg_com(mig)


def guarda() -> str:
    mig = MIG.read_text(encoding='utf-8')
    m = re.search(r'(?s)do \$guarda239\$.*?\$guarda239\$;', mig)
    if not m:
        sys.exit('la 239 no tiene su bloque de guarda')
    return 'execute $gq$ ' + m.group(0)[:-1] + ' $gq$;'


def armar(mutar: str | None) -> str:
    sql = BATERIA.read_text(encoding='utf-8')
    for marca, txt in (('@@239@@', cuerpo(mutar)), ('@@239G@@', guarda()),
                       ('@@239R@@', _sacar_beg_com(ROLLBACK.read_text(encoding='utf-8')))):
        sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: txt, sql)
        if n != 1:
            sys.exit(f'239_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    return sql


def juzgar(casos: list[dict], mutar: str | None) -> int:
    caen = {c['caso'].split(' ')[0] for c in casos if not c['ok']}
    if mutar:
        esperadas = MUTACIONES[mutar][1]
        print(f"{'muerde' if esperadas <= caen else 'NO MUERDE'} {mutar}: caen {sorted(caen)} (esperadas {sorted(esperadas)})")
        return 0 if esperadas <= caen else 1
    for c in casos:
        print(('ok    ' if c['ok'] else 'FALLA ') + c['caso'] + (f" · {c['detalle']}" if c.get('detalle') else ''))
    print(f'── {len(casos)} casos · {len(casos) - len(caen)} ok')
    return 1 if caen else 0


def correr(sql: str, conexion: str) -> list[dict]:
    p = subprocess.run(['psql', conexion, '-X', '-Atq', '-v', 'ON_ERROR_STOP=1'], input=sql, capture_output=True, text=True)
    if p.returncode != 0:
        sys.exit(f'ERROR: {p.stderr[:800]}')
    linea = next((l for l in p.stdout.splitlines() if l.startswith('[{')), None)
    if not linea:
        sys.exit(f'SIN RESULTADO: {p.stdout[:400]}')
    return json.loads(linea)


def main() -> None:
    args = sys.argv[1:]
    mutar = args[args.index('--mutar') + 1] if '--mutar' in args else None
    if mutar and mutar != 'todas' and mutar not in MUTACIONES:
        sys.exit(f'mutación desconocida: {mutar} (hay: {", ".join(MUTACIONES)})')
    if '--lista' in args:
        for k, (_, casos) in MUTACIONES.items():
            print(f'{k}: caen {sorted(casos)}')
        return
    if '--armar' in args:
        sql = armar(None if mutar == 'todas' else mutar)
        if '--compacto' in args:   # R37: respeta los cuerpos dollar-quoted (la huella md5 no cambia)
            sys.path.insert(0, str(Path(__file__).resolve().parent))
            from sql_compacto import compactar
            sql = compactar(sql)
        print(sql)
        return
    if '--veredicto' in args:
        sys.exit(juzgar(json.loads(args[args.index('--veredicto') + 1]), mutar))
    if '--psql' not in args:
        sys.exit('falta --armar, --veredicto o --psql "<conexión>" (la batería escribe datos ficticios: nunca PROD)')
    conexion = args[args.index('--psql') + 1]
    if 'yiczgdti' in conexion:
        sys.exit('NUNCA contra PROD')
    if mutar:
        malas = [n for n in (MUTACIONES if mutar == 'todas' else [mutar]) if juzgar(correr(armar(n), conexion), n)]
        sys.exit(1 if malas else 0)
    sys.exit(juzgar(correr(armar(None), conexion), None))


if __name__ == '__main__':
    main()
