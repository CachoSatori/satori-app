#!/usr/bin/env python3
"""
Arma la batería de la 276 (servicios en la cuenta corriente, fase 1) para correrla en STAGING con el conector. No conecta a
nada: imprime el SQL. Todo termina en un ERROR que descarta la transacción («276-OK …» o «276-FALLAN …»).

  python3 scripts/sql/276_pruebas.py > /tmp/276.sql        # casos + invariantes + R1 + mutaciones + vuelta atrás + P2
  python3 scripts/sql/276_pruebas.py --pares               # muestra los pares viejo → nuevo (diff 235 → 276)
  python3 scripts/sql/276_pruebas.py --p2                  # solo aplicar + P2 (con la línea de base de la 235)
  python3 scripts/sql/276_pruebas.py --sobre-277           # la misma batería con la 276 ya viva y la 277 encima (#570)

Para que entre en el conector, la 276 se arma con `replace` sobre los cuerpos VIVOS de la 235: los pares salen del diff entre
los cuerpos de supabase/migrations/235_cc_proveedor_cuenta.sql y supabase/migrations/276_cc_servicios.sql, y la batería
compara el md5 del resultado con el del archivo de la 276 (mismo texto). Guarda y huella van tal cual del archivo.
"""
from __future__ import annotations
import difflib, hashlib, re, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
M235 = (RAIZ / 'supabase/migrations/235_cc_proveedor_cuenta.sql').read_text()
M276 = (RAIZ / 'supabase/migrations/276_cc_servicios.sql').read_text()
BATERIA = RAIZ / 'scripts/sql/276_pruebas.sql'
M277 = RAIZ / 'supabase/migrations/277_cc_operativo_x01.sql'
FUNCS = {'mov': ('_cc_movimientos', 'public._cc_movimientos()'), 'cue': ('_cc_cuentas', 'public._cc_cuentas(text,jsonb)'),
         'sal': ('cc_proveedores_saldos', 'public.cc_proveedores_saldos(text)'),
         'cta': ('cc_proveedor_cuenta', 'public.cc_proveedor_cuenta(uuid,text,text)')}
TAG = '$q276$'

# nombre → (función, viejo, nuevo, casos que tienen que caer: los 3 primeros caracteres del nombre del caso)
MUTACIONES = [
    ('d1_operativo_no_paga', 'mov', "            or (m.movement_type = 'egreso_operativo'\n                and (m.supplier_id is not null",
     "            or (false\n                and (m.supplier_id is not null", 'S01,S24'),
    ('d2_arranque_ultima_marca', 'mov', '((min(k.desde) at time zone', '((max(k.desde) at time zone', 'S03,S04'),
    ('d2_fe_anterior_cuenta', 'mov',
     "                when exists (select 1 from mar where mar.sup = ced.id and c0.fem < mar.arr) then 'anterior_a_la_marca'\n", '', 'S02'),
    ('d2_pago_anterior_cuenta', 'mov',
     "                when exists (select 1 from mar where mar.sup = mv1.msup and mv1.created_at < mar.arr) then 'anterior_a_la_marca'\n", '', 'S02'),
    ('banco_le_gana_a_la_marca', 'mov', "                when not exists (select 1 from mar where mar.sup = ced.id)\n                     and exists",
     '                when exists', 'S21'),
    ('usd_puro_dudoso', 'mov', "                when mv.usd > 0 and coalesce(mv.amount_crc, 0) = 0 then 'USD'\n", '', 'S13'),
    ('usd_puro_mixto', 'mov', 'and coalesce(mv.amount_crc, 0) <> 0 ', '', 'S13'),
    ('par_nunca_vence', 'mov', "case when par.vence < v_hoy then 'vencida'", "case when false then 'vencida'", 'S23'),
    ('mano_sin_proveedor_se_pierde', 'mov', '                     or m.id in (select p.pago_mano_id',
     '                     or false and m.id in (select p.pago_mano_id', 'S16'),
    ('mano_sin_aviso', 'mov', "(p.estado = 'ya_cargado' and mm.id is not null and mm.supplier_id is null) as mano_sin_prov",
     'false as mano_sin_prov', 'S16'),
    ('i1_hecho_doble', 'mov', '    from fe_rows f\n  union all',
     "    from fe_rows f\n  union all\n  select f.hecho, f.hecho_id, f.clase, f.lado, f.sup, f.el, f.moneda, 0, f.monto_hecho, f.fem, f.recibido_en, null, false, 'doble', null, f.ref, f.extra from fe_rows f where f.nc = 'firme'\n  union all",
     'I-1'),
    ('sin_pago_sin_nc_firme', 'cue', 'when fin.exceso + fin.ncf < -fin.u and fin.sinpar', 'when fin.exceso < -fin.u and fin.sinpar', 'S08'),
    ('sin_pago_por_neto', 'cue', 'when fin.exceso + fin.ncf < -fin.u and fin.sinpar', 'when fin.neto < -fin.u and fin.sinpar', 'S28'),
    ('prioridad_sin_pago_antes', 'cue',
     "              when fin.venc then 'vencido'\n              when fin.exceso + fin.ncf < -fin.u and fin.sinpar then 'factura_sin_pago'\n",
     "              when fin.exceso + fin.ncf < -fin.u and fin.sinpar then 'factura_sin_pago'\n              when fin.venc then 'vencido'\n", 'S23'),
    ('otro_local_en_una', 'cue', '     where a.sup in (select srvm.sup from srvm)\n       and exists', '     where false\n       and exists', 'S06'),
    ('i3_firme_suma_exceso', 'cue', 'cu.ncf + least(0, cu.pagado - cu.debe) as firme', 'cu.ncf + (cu.pagado - cu.debe) as firme', 'I-3'),
    ('i5_filtra_antes', 'cue',
     '     where mo.supplier_id is not null and mo.location_id is not null and (mo.dentro or mo.duda is not null)\n',
     '     where mo.supplier_id is not null and mo.location_id is not null and (mo.dentro or mo.duda is not null)\n'
     '       and (p_local is null or mo.location_id = p_local)\n', 'I-5'),
    ('r1_cambia_la_235', 'cue', "                when c2.neto <= -c2.u then 'le_debemos'", "                when c2.neto <= -c2.u then 'factura_sin_pago'", 'R1 ,S27'),
    ('servicios_manager_ve', 'srv', "  if v_rol is null or v_rol not in ('owner', 'contador') then",
     "  if v_rol is null or v_rol not in ('owner', 'contador', 'manager') then", 'I-6'),
    ('por_banco_con_marca', 'srv',
     '                  and not exists (select 1 from public.proveedor_fe_pendiente_marca k where k.supplier_id = sp.id and k.activo)) x),',
     '                  and true) x),', 'cc_'),
    ('saldos_sin_servicios', 'sal', 'where cu.es_servicio), \'[]\'::jsonb),', 'where false), \'[]\'::jsonb),', 'sal'),
]


def _sin_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def _inicio(src: str, nombre: str) -> int:
    return re.search(r'create (?:or replace )?function public\.' + re.escape(nombre) + r'\(', src).start()


def cuerpo(src: str, nombre: str) -> str:
    i = _inicio(src, nombre)
    a = src.index('$function$', i) + len('$function$')
    return src[a:src.index('$function$', a)]


def cabecera(src: str, nombre: str) -> str:
    i = _inicio(src, nombre)
    return src[i:src.index('$function$', i) + len('$function$')]


def pares(viejo: str, nuevo: str) -> list[tuple[str, str]]:
    """Pares viejo → nuevo, en orden, cada «viejo» único en el texto del momento (contexto de líneas que crece)."""
    out, cur = [], viejo
    while cur != nuevo:
        a, b = cur.splitlines(keepends=True), nuevo.splitlines(keepends=True)
        op = next(o for o in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes() if o[0] != 'equal')
        _, i1, i2, j1, j2 = op
        for k in range(1, 60):
            v = ''.join(a[max(0, i1 - k):i2 + k])
            if v and cur.count(v) == 1:
                break
        else:
            sys.exit('276_pruebas: no hay contexto único para un cambio')
        n = ''.join(a[max(0, i1 - k):i1] + b[j1:j2] + a[i2:i2 + k])
        out.append((v, n))
        cur = cur.replace(v, n)
    return out


def q(txt: str) -> str:
    assert TAG not in txt
    return TAG + txt + TAG


def bloque(src: str, tag: str) -> str:
    i = src.index(f'do ${tag}$')
    return src[i:src.index(f'${tag}$;', i + 10) + len(f'${tag}$;')]


def _compacto(txt: str) -> str:
    return '\n'.join(l.strip() for l in txt.splitlines() if l.strip() and not l.strip().startswith('--')
                     or l.strip().startswith('-- @@'))


def armar(solo_p2: bool = False, sobre_277: bool = False) -> str:
    # --sobre-277 (#570): staging ya tiene la 276 viva; «antes» = la 276 y la de movimientos se arma hasta la 277. Guarda y
    # huella, las de la 277. Lo que la 277 cambia a propósito (X01/B-1 del operativo) aparece como caso que cae: se explica.
    m277 = M277.read_text() if sobre_277 else ''
    filas_b, filas_p = [], []
    for f, (nombre, sig) in FUNCS.items():
        v, n = cuerpo(M235, nombre), cuerpo(M276, nombre)
        if sobre_277:
            v, n = n, (cuerpo(m277, nombre) if nombre == '_cc_movimientos' else n)
        filas_b.append(f"('{f}', '{sig}', {q(cabecera(M276, nombre))}, null, '{hashlib.md5(v.encode()).hexdigest()}', "
                       f"'{hashlib.md5(n.encode()).hexdigest()}', null)")
        for i, (a, b) in enumerate(pares(v, n)):
            filas_p.append(f"('{f}', {i}, {q(a)}, {q(b)})")
    serv_i = M276.index('create function public.cc_servicios(')
    serv = M276[serv_i:M276.index('$function$;', serv_i) + len('$function$;')]
    texto = BATERIA.read_text()
    if solo_p2:   # solo aplicar + P2 (para medir sin pagar la batería entera)
        partes = re.split(r'(?m)^(?=-- ═+ )', texto)
        texto = ''.join(x for x in partes if not re.match(r'-- ═+ (CASOS|LECTURAS|MUTACIONES|VUELTA)', x))
    sql = _compacto(texto)
    sql = sql.replace('-- @@GUARDA@@', bloque(m277, 'guarda277') if sobre_277 else bloque(M276, 'guarda276'))
    sql = sql.replace('-- @@PARES@@', 'insert into _b276 values\n' + ',\n'.join(filas_b) + ';\ninsert into _p276 values\n'
                      + ',\n'.join(filas_p) + ';')
    sql = sql.replace('-- @@SERVICIOS@@', f"insert into _s276 values ({q(serv)}, '{hashlib.md5(cuerpo(serv, 'cc_servicios').encode()).hexdigest()}');")
    sql = sql.replace('-- @@HUELLA@@', bloque(m277, 'huella277') if sobre_277 else bloque(M276, 'huella276'))
    muts = []
    for nombre, f, v, n, esp in MUTACIONES:
        muts.append(f"select pg_temp.mutar('{nombre}', '{f}', {q(v)}, {q(n)}, '{esp}');")
    sql = sql.replace('-- @@MUTACIONES@@', '\n'.join(muts)) if not solo_p2 else sql
    if sobre_277:
        # lo que la 277 cambia a propósito: un pago operativo a mano sin foto de su factura trae la duda X01 (no cambia saldos
        # ni estados; corrida del 17-dic en staging: 72 de 75 con los esperados de la 276, las 3 que cambian son estas)
        for viejo, nuevo in [("'a_revisar|a_revisar|10000|20000|10000|10000|0|pago_de_mas'", "'a_revisar|a_revisar|10000|20000|10000|10000|0|pago_de_mas+pago_sin_fecha_factura'"),
                             ("'-|al_dia|10000|10000|0|0|0|')", "'-|al_dia|10000|10000|0|0|0|pago_sin_fecha_factura')"),
                             ("'-|a_revisar|600|10000|9400|9400|0|pago_de_mas'", "'-|a_revisar|600|10000|9400|9400|0|pago_de_mas+pago_sin_fecha_factura'")]:
            assert sql.count(viejo) == 1, viejo
            sql = sql.replace(viejo, nuevo)
    assert not re.search(r'-- @@\w+@@', sql), 'falta un marcador'
    return sql


def _revisar_mutaciones() -> None:
    serv_i = M276.index('create function public.cc_servicios(')
    textos = {f: cuerpo(M276, n) for f, (n, _) in FUNCS.items()}
    textos['srv'] = M276[serv_i:M276.index('$function$;', serv_i) + 11]
    for nombre, f, v, _, _ in MUTACIONES:
        if textos[f].count(v) != 1:
            sys.exit(f'276_pruebas: la mutación {nombre} no encuentra su ancla una sola vez')


if __name__ == '__main__':
    _revisar_mutaciones()
    if '--pares' in sys.argv:
        for f, (nombre, _) in FUNCS.items():
            for a, b in pares(cuerpo(M235, nombre), cuerpo(M276, nombre)):
                print(f'── {f}\n- {a!r}\n+ {b!r}')
        sys.exit(0)
    sys.stdout.write(armar('--p2' in sys.argv, '--sobre-277' in sys.argv))
