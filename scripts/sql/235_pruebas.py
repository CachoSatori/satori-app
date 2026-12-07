#!/usr/bin/env python3
"""
Cuenta corriente por proveedor, PR 1 (mig 235: `_cc_movimientos`, `_cc_cuentas`, `cc_proveedores_saldos`,
`cc_proveedor_cuenta`; solo lectura). Arma y corre scripts/sql/235_pruebas.sql (casos de la spec §3 + propios + invariantes
I-1 a I-6 + guardas) y un ORÁCULO: secuencias de eventos al azar con la cuenta hecha A MANO en Python (spec §2.1), sin SQL
compartido con la migración. Después de CADA paso, las tres cifras, el estado y los motivos de cada cuenta tienen que ser
los del oráculo; I-2 se prueba con eventos de foto, cruce y grupo intercalados (no pueden mover nada).
Rescatado por copia del #470 (cerrado): el motor de secuencias, el corredor de mutaciones, --p2-staging y el patrón de
lectura de prod; la cuenta es otra (mucho más corta).

  python3 scripts/sql/235_pruebas.py --armar [--mutar X] [--semilla N --pasos M]    # imprime la batería (psql)
  python3 scripts/sql/235_pruebas.py --psql "<conexión>" [--mutar todas | X] [--semilla N --pasos M]
  python3 scripts/sql/235_pruebas.py --lista                                        # mutaciones y lo que tiene que caer
  python3 scripts/sql/235_pruebas.py --medir --psql "<conexión>"                    # P2 en UNA transacción descartada
  python3 scripts/sql/235_pruebas.py --p2-staging sembrar|medir|limpiar             # P2 partida (staging CON la 231)
  python3 scripts/sql/235_pruebas.py --prod-lectura                                 # escribe scripts/sql/235_prod_lectura.sql

Base: staging (ref hwiatgic…) CON la 231 o un Postgres 16 local armado con `local_armar_base.sh` + los preludios 207, 211,
215, 231, 232 y 233 y las migraciones 215, 231, 232 y 233 aplicadas a mano (ver el PR). Nunca contra PROD (ref yiczgdti…).
"""
from __future__ import annotations
import json, random, re, subprocess, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sql_compacto import compactar  # noqa: E402  (R37: respeta los cuerpos dollar-quoted)

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/235_cc_proveedor_cuenta.sql'
ROLLBACK = RAIZ / 'scripts/sql/235_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/235_pruebas.sql'
LECTURA = RAIZ / 'scripts/sql/235_prod_lectura.sql'
SEMILLA, PASOS, SECUENCIAS = 235, 1440, 12   # ≥ 12 secuencias × 120 pasos (spec §6, PR 1, aceptación 3)

# nombre → ([(texto, reemplazo, veces)], casos que tienen que caer). «O1» = el oráculo; «INV» = I-1..I-5 sobre los casos.
M = MIG.read_text()
MUTACIONES: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    # ── una por invariante (I-1 a I-6) ──
    # I-1: los ingresos con proveedor dejan de ser hechos de la ventana (se pierden: ni dentro ni fuera)
    'i1_sin_ingresos': ([("            or (m.movement_type = 'ingreso' and (m.supplier_id is not null or m.description ilike 'Devolución de proveedor%')))",
                          "            or false)")], {'V05b', 'V13', 'INV', 'O1'}),
    # I-1: un hecho en dos lados (la NC firme también sale como fuera): la partición se rompe
    'i1_doble': ([("    from fe_rows f\n  union all", "    from fe_rows f\n  union all\n  select f.hecho, f.hecho_id, f.clase, f.lado, f.sup, f.el, f.moneda, 0, f.monto_hecho, f.fem, f.recibido_en, null, false, 'doble', null, f.ref, f.extra from fe_rows f where f.nc = 'firme'\n  union all")],
                 {'INV', 'O1'}),
    # I-2: la cuenta pasa a depender del grupo (un pago agrupado sale)
    'i2_grupo_cuenta': ([("                when mv1.id in (select b1.mov from b1) then 'factura_anterior_corte'\n",
                          "                when mv1.id in (select b1.mov from b1) then 'factura_anterior_corte'\n"
                          "                when exists (select 1 from public.fe_pago_grupos g where g.cash_movement_id = mv1.id and g.vigente) then 'agrupado'\n")],
                        {'N10', 'V14', 'O1', 'I-6'}),
    # I-2: la foto como vínculo: un pago sin foto unida no cuenta (deshacer o mover la foto movería el saldo)
    'i2_foto_vinculo': ([("                when mv1.id in (select b1.mov from b1) then 'factura_anterior_corte'\n",
                          "                when mv1.id in (select b1.mov from b1) then 'factura_anterior_corte'\n"
                          "                when mv1.movement_type = 'egreso_mercaderia' and not exists (select 1 from public.documents d where d.linked_movement_id = mv1.id) then 'sin_foto'\n")],
                        {'X01', 'O1'}),   # (ronda 3: los pagos de los casos nacen con foto; muerde en los que no la tienen)
    # I-3: firme sin restar la deuda (los pagos fabrican saldo)
    'i3_firme_suma_exceso': ([("cu.ncf + least(0, cu.pagado - cu.debe) as firme", "cu.ncf + (cu.pagado - cu.debe) as firme")],
                             {'V09', 'W04', 'INV', 'O1'}),
    # I-4: confiable por un pago de más (sin NC)
    'i4_confiable_sin_nc': ([("when c2.firme >= c2.u and c2.exceso <= c2.u and dd.dudas is null then 'confiable'",
                              "when (c2.firme >= c2.u or c2.neto >= c2.u) and dd.dudas is null then 'confiable'")],
                            {'V07a', 'V08c', 'V15', 'INV', 'O1'}),
    # I-5: la cuenta filtra por local ANTES de mirar los otros locales (otro_local se pierde leyendo un local)
    'i5_filtra_antes': ([("     where mo.supplier_id is not null and mo.location_id is not null and (mo.dentro or mo.duda is not null)\n",
                          "     where mo.supplier_id is not null and mo.location_id is not null and (mo.dentro or mo.duda is not null)\n       and (p_local is null or mo.location_id = p_local)\n")],
                        {'INV'}),
    # I-6: solo el owner (el contador no lee) · el manager lee · internas abiertas · volátil
    'i6_solo_owner': ([("  if v_rol is null or v_rol not in ('owner', 'contador') then", "  if v_rol is null or v_rol not in ('owner') then")],
                      {'I-6'}),
    'i6_manager_ve': ([("  if v_rol is null or v_rol not in ('owner', 'contador') then", "  if v_rol is null or v_rol not in ('owner', 'contador', 'manager') then")],
                      {'I-6'}),
    'i6_internas_abiertas': ([("revoke all on function public._cc_cuentas(text, jsonb) from public, anon, authenticated;",
                               "revoke all on function public._cc_cuentas(text, jsonb) from public, anon;")], {'I-6'}),
    'i6_volatil': ([("returns jsonb\nlanguage plpgsql\nstable\nsecurity definer", "returns jsonb\nlanguage plpgsql\nvolatile\nsecurity definer")],
                   {'I-6'}),
    # ── reglas de la cuenta ──
    'sin_b1': ([("                when mv1.id in (select b1.mov from b1) then 'factura_anterior_corte'\n", "")], {'N11', 'N11c', 'O1'}),
    'b1_inclusivo': ([("bool_and(f.valida and f.fecha < v_corte_d and", "bool_and(f.valida and f.fecha <= v_corte_d and")], {'X03e'}),
    # B-1 con límite de 60 días (decisión del dueño 6-dic): sin el límite · con el borde de 60 afuera
    'b1_sin_limite': ([(" and f.fecha >= f.creado - 60) as b1", ") as b1")],
                      {'N11c', 'O1'}),
    'b1_limite_estricto': ([("and f.fecha >= f.creado - 60", "and f.fecha > f.creado - 60")],
                           {'N11c'}),
    # ronda 3 (X01): sin la duda «pago sin fecha de factura» · la fecha anterior al corte también vale como fecha
    'r3_sin_pago_sin_fecha': ([("     where mo.dentro and mo.clase = 'pago' and not mo.con_fecha", "     where false and mo.dentro and mo.clase = 'pago' and not mo.con_fecha")],
                              {'X01', 'X01b', 'N01b', 'O1'}),
    'r3_fecha_vieja_vale': ([("           bool_and(f.valida and f.fecha >= v_corte_d) as con_fecha", "           bool_and(f.valida) as con_fecha")], {'X01b', 'N01b', 'O1'}),
    # ronda 3 (X02): una devolución que excede vuelve a ser firme
    'r3_devolucion_excede_firme': ([(" and not x.devolucion_excede\n", "\n")], {'X02'}),
    # ronda 4: cualquier documento da fecha · una fecha posterior al registro vale · con fechas mezcladas basta una ·
    # B-1 con que una caiga en su ventana · la lista sin con_fecha · una aplicación en otra moneda baja el pago
    'q_cualquier_documento': ([("     where coalesce(nullif(btrim(x.v ->> 'tipo'), ''), d.tipo) in ('factura', 'tiquete', 'factura_compra')\n", "")],
                              {'Q01', 'Q04'}),
    'q_fecha_futura_vale': ([("(z.fecha is not null and z.fecha <= z.creado) as valida", "(z.fecha is not null) as valida")], {'Q02'}),
    'q_fechas_mezcladas': ([("           bool_and(f.valida and f.fecha >= v_corte_d) as con_fecha", "           bool_or(f.valida and f.fecha >= v_corte_d) as con_fecha")],
                           {'Q03', 'Q03b', 'N11b'}),
    'q_b1_alguna': ([("           bool_and(f.valida and f.fecha < v_corte_d and f.fecha >= f.creado - 60) as b1", "           bool_or(f.valida and f.fecha < v_corte_d and f.fecha >= f.creado - 60) as b1")],
                    {'Q03b', 'N11b'}),
    'q_lista_sin_confecha': ([("'con_fecha', coalesce((m.extra ->> 'con_fecha_factura')::boolean, true))) from mo m)", "'sin_fecha', true)) from mo m)")],
                             {'Q14'}),
    'q_apl_cualquier_moneda': ([("      left join apl on apl.mov = mv1.id and apl.cur = coalesce(mv1.pmon, 'CRC')", "      left join apl on apl.mov = mv1.id")],
                               {'Q15'}),
    # ronda 5 (decisión del dueño 7-dic): las facturas sin fecha válida se ignoran (en vez de quitar la fecha al pago) ·
    # cualquier año (una fecha «0000-…» rompe la consulta) · las dos del verificador sobre el tipo del documento
    'r5_ignora_sin_fecha': ([("           bool_and(f.valida and f.fecha < v_corte_d and f.fecha >= f.creado - 60) as b1",
                              "           bool_and(f.fecha < v_corte_d and f.fecha >= f.creado - 60) filter (where f.valida) as b1"),
                             ("           bool_and(f.valida and f.fecha >= v_corte_d) as con_fecha",
                              "           bool_and(f.fecha >= v_corte_d) filter (where f.valida) as con_fecha")],
                            {'R01', 'R01b', 'R01c', 'R14b'}),
    'r5_anio_libre': ([("case when f.ftxt ~ '^20[0-9]{2}-", "case when f.ftxt ~ '^[0-9]{4}-")], {'R13'}),
    'v03_sin_respaldo_tipo_columna': ([("     where coalesce(nullif(btrim(x.v ->> 'tipo'), ''), d.tipo) in ('factura', 'tiquete', 'factura_compra')",
                                        "     where nullif(btrim(x.v ->> 'tipo'), '') in ('factura', 'tiquete', 'factura_compra')")], {'R15'}),
    'v04_solo_tipo_columna': ([("     where coalesce(nullif(btrim(x.v ->> 'tipo'), ''), d.tipo) in ('factura', 'tiquete', 'factura_compra')",
                                "     where d.tipo in ('factura', 'tiquete', 'factura_compra')")], {'R16'}),
    'sin_futuro': ([("                when mv1.created_at > now() then 'pago_fecha_futura'\n", "")], {'V17', 'O1'}),
    'sin_aplicaciones': ([("             - case when mv1.movement_type = 'egreso_mercaderia' then coalesce(apl.monto, 0) else 0 end as monto_real",
                           "             - 0 as monto_real")], {'N08b', 'P08', 'O1'}),
    'aplicacion_previa_resta': ([("     where not a.reversed and s.created_at >= v_corte and a.applied_to_movement_id", "     where not a.reversed and a.applied_to_movement_id")],
                                {'N08a', 'V16', 'O1'}),
    'aplicacion_revertida_resta': ([("     where not a.reversed and s.created_at >= v_corte", "     where s.created_at >= v_corte")], {'P08', 'O1'}),
    'sin_moneda': ([("           case when mv1.pmon = 'USD' then mv1.usd else mv1.amount_crc end", "           mv1.amount_crc")],
                   {'P07', 'O1'}),   # (V10 no cae: el pago sigue en la cuenta USD; solo cambia el monto)
    'sin_mixto': ([("              when r.motivo is null and r.mixto then 'pago_mixto' end,", "              end,")], {'V09', 'O1'}),
    'sin_moneda_dudosa': ([("                when mv1.pmon is null then 'pago_moneda_dudosa'\n", "")], {'P03', 'O1'}),
    'sin_descontada': ([("                when c1.tipo = 'nota_credito' and na.descontado then 'nc_descontada'\n", "")], {'N06'}),
    'sin_efecto_cuenta': ([("                when c1.tipo = 'nota_credito' and na.sin_efecto then 'nc_sin_efecto'\n", "")], {'P04', 'O1'}),
    'nc_firme_otra_cuenta': ([("                             and exists (select 1 from fin where fin.id = x.factura_id and fin.sup = n.sup\n"
                               "                                                              and fin.el = n.el and fin.moneda = n.moneda)), false) as firme",
                               "                             ), false) as firme")], {'O1'}),   # (N07 no cae: una NC histórica nunca está «unida»; la ve el oráculo)
    'nc_por_decidir_firme': ([("and x.efecto in ('anula', 'devolucion', 'ajuste_precio') and not", "and x.efecto in ('anula', 'devolucion', 'ajuste_precio', 'por_decidir', 'excede') and not")],
                             {'P04', 'O1'}),
    'sin_reclasificada': ([("           case when c0.kclase in ('otra_empresa', 'personal') then 'reclasificada'\n                when c0.rechazada",
                            "           case when c0.rechazada")], {'W08', 'O1'}),
    'sin_rechazada': ([("                when c0.rechazada then 'rechazada_hacienda'\n", "")], {'P06d', 'O1'}),
    'local_original': ([("           coalesce(case when k.clase = 'otro_local' then k.location_destino end, c.location_id) as el,\n           coalesce(k.clase, 'normal') as kclase,",
                         "           c.location_id as el,\n           coalesce(k.clase, 'normal') as kclase,")], {'P05', 'O1'}),
    'sin_otro_local': ([("    select a.sup, a.loc, a.mon, 'otro_local' from c2 a\n     where exists", "    select a.sup, a.loc, a.mon, 'otro_local' from c2 a\n     where false and exists")],
                       {'N12'}),
    'sin_duplicado': ([("    select c2.sup, c2.loc, c2.mon, 'posible_duplicado' from c2 where c2.sup in (select dup.id from dup)\n    union\n", "")],
                      {'V04', 'W03'}),
    'duplicado_solo_igual': ([("        or (a.n <> b.n and length(a.n) >= 5 and length(b.n) >= 5 and (strpos(a.n, b.n) > 0 or strpos(b.n, a.n) > 0))", "")],
                             {'W03'}),
    'sin_fe_sin_local': ([("     where exists (select 1 from mo where mo.motivo = 'fe_sin_local' and mo.supplier_id = c2.sup)", "     where false")], {'P02'}),
    'sin_devolucion_asignar': ([("     where c2.neto >= c2.u and exists (select 1 from mo where mo.motivo = 'devolucion_sin_asignar'", "     where false and exists (select 1 from mo where mo.motivo = 'devolucion_sin_asignar'")],
                               {'V05b'}),
    'sin_total_nulo': ([("                when c0.total is null then 'total_nulo'\n", "")], {'P01', 'O1'}),
    'ingreso_no_debe': ([("           case when mv1.movement_type = 'ingreso' then 'debe' else 'haber' end as lado,", "           'haber' as lado,")],
                        {'V13', 'O1'}),
    'umbral_estricto': ([("when c2.firme >= c2.u and c2.exceso <= c2.u", "when c2.firme > c2.u and c2.exceso <= c2.u")], {'N13'}),
    'exceso_estricto': ([("when c2.firme >= c2.u and c2.exceso <= c2.u", "when c2.firme >= c2.u and c2.exceso < c2.u")], {'N13'}),
    'redondea': ([("    select cu.*, cu.pagado - cu.debe as exceso,", "    select cu.*, round(cu.pagado - cu.debe) as exceso,")], {'V18', 'INV'}),
    'servicio_cuenta': ([("                when exists (select 1 from srv where srv.loc = mv1.loc and srv.ced = mv1.s_ced) then 'servicio_banco'\n", "")],
                        {'P06'}),
    'sin_cedula_cuenta': ([("                when mv1.s_ced is null then 'sin_cedula'\n", "")], {'N09'}),
    'fecha_registro': ([("else coalesce(ed.en, mv1.created_at) end as fecha", "else mv1.created_at end as fecha")], {'P09'}),
    'ventana_por_aprobacion': ([("     where m.created_at >= v_corte\n       and (m.movement_type", "     where true\n       and (m.movement_type")], {'INV', 'W10', 'O1'}),   # (V01 no cae: su foto, con fecha a 22 días del corte, lo saca por B-1)
    'sin_guarda_existe': ([("    raise exception '235: algo de la 235 ya existe (¿corrió dos veces?): se para sin tocar nada';", "    null;")], {'G1'}),
    'sin_guarda_md5': ([("      raise exception '235: % no es la de prod (md5 distinto o no existe): se para sin tocar nada', o;", "      null;")], {'G2'}),
}


def migracion(mutar: str | None) -> str:
    mig = MIG.read_text()
    if mutar:
        for viejo, nuevo in MUTACIONES[mutar][0]:
            n = mig.count(viejo)
            if n < 1 or (n > 1 and mutar not in ('i6_solo_owner', 'i6_manager_ve', 'i6_volatil')):
                sys.exit(f'mutación {mutar}: el texto calza {n} veces:\n{viejo}')
            mig = mig.replace(viejo, nuevo)
    return mig


def rollback_texto() -> str:
    rb = ROLLBACK.read_text()
    rb = re.sub(r'^begin;\n', '', rb, flags=re.M)
    rb = re.sub(r'^commit;\n', '', rb, flags=re.M)
    assert '$rb235t$' not in rb
    return '$rb235t$' + rb + '$rb235t$'


# ═════════════════════════════ ORÁCULO ═════════════════════════════
LOC_A, LOC_B = 'prueba-235a', 'prueba-235b'
CLASE = {'01': 'anula', '02': 'ajuste_precio', '04': 'por_decidir', '06': 'devolucion', '08': 'sin_efecto'}
FIRMES = ('anula', 'devolucion', 'ajuste_precio')
DUDAS = ['posible_duplicado', 'otro_local', 'fe_sin_local', 'devolucion_sin_asignar', 'pago_mixto', 'pago_moneda_dudosa',
         'moneda_usd', 'pago_fecha_futura', 'total_nulo', 'pago_sin_fecha_factura']


def fmt(v) -> str:
    return str(int(v)) if float(v) == int(v) else repr(v)


class Oraculo:
    """Los hechos y la cuenta a mano (spec §1–§2), sin mirar la migración."""

    def __init__(self, semilla: int, idx: int):
        self.r = random.Random(semilla)
        self.pre = f'o{semilla}_'
        self.e = {1: 20000 + 10 * idx + 1, 2: 20000 + 10 * idx + 2, 3: 20000 + 10 * idx + 3}   # emisor → nº de cédula
        self.sup = {1: self.pre + 's1', 2: self.pre + 's2'}                                      # el 3 no tiene proveedor
        self.nbase = 100000 + 3000 * idx
        self.n = 0
        self.sql: list[str] = []
        self.f: dict[str, dict] = {}
        self.nota: dict[str, dict] = {}
        self.mov: dict[str, dict] = {}
        self.apl: dict[str, dict] = {}
        self.fotos: dict[str, dict] = {}   # foto → mov (None = suelta), dia (fecha de factura, en días desde el corte), auto
        self.cruce: dict[str, str] = {}    # factura → 'descartar' | ('elegir', foto)
        self.grupo: dict[str, str] = {}    # factura → mov
        self.eventos: dict[str, int] = {}
        for i, nombre in ((1, 'uno'), (2, 'dos')):
            self.sql.append(f"select pg_temp.sup('{self.sup[i]}', {self.e[i]}, 'Prueba 235 oraculo {semilla} {nombre} SA');")
        for _ in range(3):
            self._fe_nueva()
        for f in list(self.f):
            self._pagar(self.f[f]['sup_i'], self.f[f]['loc'], self.f[f]['total'] + self.r.randrange(-5, 15) * 100)

    def _k(self, p: str) -> str:
        self.n += 1
        return f'{self.pre}{p}{self.n}'

    # ── hechos ──
    def _fe_nueva(self, hist: bool = False, emisor: int | None = None):
        r = self.r
        k = self._k('f')
        e = emisor or r.choice([1, 1, 2, 2, 3] if not hist else [1, 2])
        mon = 'USD' if r.random() < 0.1 else 'CRC'
        total = r.randrange(50, 200) * 100 if mon == 'CRC' else r.randrange(20, 80)
        loc = r.choice([LOC_A, LOC_A, LOC_B])
        n = self.nbase + self.n
        self.f[k] = dict(n=n, e=e, sup_i=e, total=total, mon=mon, loc=loc, clase='normal', nulo=False, rech=False, hist=hist)
        cuando = "pg_temp.t() - interval '9 days'" if hist else f'pg_temp.tt({r.randrange(1, 15)})'
        self.sql.append(f"select pg_temp.fe('{k}', {n}, {self.e[e]}, '{loc}', {cuando}, {total}, moneda => '{mon}');")
        return k

    def _pagar(self, e: int, loc: str, monto: int):
        k = self._k('m')
        sup = self.sup.get(e)
        dia = self.r.randrange(1, 15)
        self.mov[k] = dict(vivo=True, ing=False, sup=sup, loc=loc, crc=max(1, monto), usd=0, cur='CRC', tc=None,
                           estado='aprobado', futuro=False, antes=False, dia=dia)
        # ronda 4: la foto con la que nace el pago (fecha de factura = día del registro). Días contados desde el corte (día 0)
        self.fotos['auto-' + k] = dict(mov=k, dia=dia, auto=True)
        s = f"'{sup}'" if sup else 'null'
        self.sql.append(f"select pg_temp.pago('{k}', {s}, '{loc}', {max(1, monto)}, pg_temp.tt({dia}));")
        return k

    def _dia(self, k: str) -> int:
        """Día del registro del pago contado desde el corte (futuro = mañana = día 21; antes del corte = día −3)."""
        m = self.mov[k]
        return 21 if m['futuro'] else -3 if m['antes'] else m['dia']

    def _el(self, f: str) -> str:
        return LOC_B if self.f[f]['clase'] == 'otro_local' else self.f[f]['loc']

    def _tot(self, f: str):
        return 0 if self.f[f]['nulo'] else self.f[f]['total']

    @staticmethod
    def _mon(x: dict):
        return 0 if x['nulo'] else x['monto']

    # ── _fe_notas (212) a mano: unión por clave y efecto (el monto manda, el código afina) ──
    def _unida(self, n: str) -> str | None:
        x = self.nota[n]
        if x['excl'] or x['ref'] is None:
            return None
        f = self.f[x['ref']]
        if f['mon'] != x['mon'] or self._el(x['ref']) != x['loc']:
            return None
        return x['ref']

    def _efectos(self, f: str) -> dict[str, str]:
        ls = [n for n in self.nota if self._unida(n) == f]
        tot = self._tot(f)
        m = max(abs(tot) / 100, 100 if self.f[f]['mon'] == 'CRC' else 1)

        def manual(n):
            d = self.nota[n]['dec']
            return d[1] if isinstance(d, tuple) else None
        snc = sum(self._mon(self.nota[n]) for n in ls if self.nota[n]['tipo'] == 'nc'
                  and (manual(n) or CLASE[self.nota[n]['codigo']]) != 'sin_efecto')
        snd = sum(self._mon(self.nota[n]) for n in ls if self.nota[n]['tipo'] == 'nd')
        out = {}
        for n in ls:
            x, cl = self.nota[n], CLASE.get(self.nota[n]['codigo'], 'debito')
            if x['tipo'] == 'nd':
                e = 'debito'
            elif manual(n):
                e = manual(n)
            elif cl == 'sin_efecto':
                e = 'sin_efecto'
            elif snc > tot + m:
                e = 'excede'
            elif abs(tot - snc + snd) <= m:
                e = 'anula'
            elif cl in ('anula', 'devolucion'):
                e = 'devolucion'
            elif cl == 'ajuste_precio':
                e = 'ajuste_precio'
            else:
                e = 'por_decidir'
            out[n] = e
        return out

    def _fe_fuera(self, f: str) -> str | None:
        x = self.f[f]
        if x['clase'] == 'personal':
            return 'reclasificada'
        if x['rech']:
            return 'rechazada_hacienda'
        if x['e'] == 3:
            return 'emisor_sin_proveedor'
        if x['nulo']:
            return 'total_nulo'
        return None

    # ── la cuenta a mano ──
    def esperado(self) -> dict[str, str]:
        filas = []   # (sup, loc, mon, lado|clase, monto, nc, duda)
        efectos = {}
        excede = set()
        for f in self.f:
            ef = self._efectos(f)
            efectos.update(ef)
            # ronda 3 (X02): _fe_notas topa la devolución por línea; cada nota devuelve 1 de la única línea (cantidad 1) de la
            # factura: la primera devolución (por fecha de emisión y clave) entra y las siguientes «devolucion_excede»
            dev = sorted((n for n, e in ef.items() if e == 'devolucion'), key=lambda n: (self.nota[n]['dia'], self.nota[n]['num']))
            excede |= set(dev[1:])
        for f, x in self.f.items():
            if x['hist']:
                continue
            fu = self._fe_fuera(f)
            key = (self.sup.get(x['e']), self._el(f), x['mon'])
            if fu is None:
                filas.append((*key, 'debe', x['total'], None, None))
            elif fu == 'total_nulo':
                filas.append((*key, 'fuera', 0, None, 'total_nulo'))
        for n, x in self.nota.items():
            key = (self.sup.get(x['e']), x['loc'], x['mon'])
            if x['excl']:
                continue
            if x['nulo']:
                filas.append((*key, 'fuera', 0, None, 'total_nulo'))
                continue
            if x['tipo'] == 'nd':
                filas.append((*key, 'debe', x['monto'], None, None))
                continue
            if x['dec'] == 'desc':
                continue
            f = self._unida(n)
            e = efectos.get(n)
            if f is not None and e in ('sin_efecto', 'sustituye'):
                continue
            firme = (f is not None and e in FIRMES and n not in excede and not self.f[f]['hist'] and self._fe_fuera(f) is None
                     and self.sup.get(self.f[f]['e']) == key[0] and self._el(f) == key[1] and self.f[f]['mon'] == key[2])
            filas.append((*key, 'nc', x['monto'], 'firme' if firme else 'en_duda', None))
        for k, m in self.mov.items():
            if not m['vivo'] or m['antes']:
                continue
            if m['estado'] != 'aprobado' or m['sup'] is None:
                continue
            if m['ing']:
                filas.append((m['sup'], m['loc'], 'CRC', 'debe', m['crc'], None, None))
                continue
            # ronda 4: fechas de factura válidas del pago (no posteriores al día del registro). B-1 si TODAS caen en su ventana
            # (antes del corte y a 60 días o menos del registro); «con fecha» si TODAS son desde el corte
            c = self._dia(k)
            # ronda 5: TODAS las facturas del pago con fecha válida (no posterior al registro); si no, ni B-1 ni «con fecha»
            fechas = [y['dia'] for y in self.fotos.values() if y['mov'] == k]
            if fechas and all(c - 60 <= d < 0 and d <= c for d in fechas):
                continue
            usd, tc, crc = m['usd'], m['tc'], m['crc']
            mixto = False
            if m['cur'] == 'USD':
                pmon = 'USD' if usd > 0 else None
            elif usd > 0:
                if not tc:
                    pmon = None
                elif abs(crc - usd * tc) <= max(1, abs(crc) / 100):
                    pmon = 'USD'
                else:
                    pmon, mixto = 'CRC', True
            else:
                pmon = 'CRC'
            if m['futuro']:
                filas.append((m['sup'], m['loc'], pmon or 'CRC', 'fuera', 0, None, 'pago_fecha_futura'))
                continue
            if pmon is None:
                filas.append((m['sup'], m['loc'], 'CRC', 'fuera', 0, None, 'pago_moneda_dudosa'))
                continue
            # ronda 3 (X01): sin foto con fecha de factura legible desde el corte → duda (no cambia el saldo)
            if not (fechas and all(0 <= d <= c for d in fechas)):
                filas.append((m['sup'], m['loc'], pmon, 'fuera', 0, None, 'pago_sin_fecha_factura'))
            real = (usd if pmon == 'USD' else crc)
            if pmon == 'CRC':
                real -= sum(a['monto'] for a in self.apl.values() if a['mov'] == k and a['post'] and not a['rev'])
            filas.append((m['sup'], m['loc'], pmon, 'pago', real, None, 'pago_mixto' if mixto else None))
        cu: dict[tuple, dict] = {}
        for s, l, mon, lado, monto, nc, duda in filas:
            c = cu.setdefault((s, l, mon), dict(debe=0, pagado=0, ncf=0, ncd=0, dudas=set()))
            if lado == 'debe':
                c['debe'] += monto
            elif lado == 'pago':
                c['pagado'] += monto
            elif lado == 'nc':
                c['ncf' if nc == 'firme' else 'ncd'] += monto
            if duda:
                c['dudas'].add(duda)
        for (s, l, mon), c in cu.items():
            c['u'] = 500 if mon == 'CRC' else 1
            c['exceso'] = c['pagado'] - c['debe']
            c['neto'] = c['exceso'] + c['ncf'] + c['ncd']
            c['firme'] = c['ncf'] + min(0, c['exceso'])
        out = {}
        for (s, l, mon), c in cu.items():
            d = set(c['dudas'])
            if mon != 'CRC':
                d.add('moneda_usd')
            if any(s2 == s and m2 == mon and l2 != l and c2['exceso'] < -c2['u'] for (s2, l2, m2), c2 in cu.items()):
                d.add('otro_local')
            dudas = [x for x in DUDAS if x in d]
            if c['firme'] >= c['u'] and c['exceso'] <= c['u'] and not dudas:
                est, mot = 'confiable', []
            else:
                est = 'a_revisar' if c['neto'] >= c['u'] else 'le_debemos' if c['neto'] <= -c['u'] else 'al_dia'
                mot = (['pago_de_mas'] if c['exceso'] > c['u'] else []) + (['nc_en_duda'] if c['ncd'] != 0 else []) + dudas
            out[f'{s}|{l}|{mon}'] = f"{fmt(c['exceso'])}:{fmt(c['neto'])}:{fmt(c['firme'])}:{est}:{'+'.join(mot)}"
        return out

    # ── eventos ──
    def paso(self) -> str:
        r, q = self.r, self.sql
        ev = r.choice(['fe', 'fe', 'total', 'fe_nulo', 'reclas', 'reclas', 'rech', 'nc', 'nc', 'nc', 'nc_hist', 'nd', 'nd_suelta',
                       'nota_excl', 'nota_nulo', 'desc', 'efecto', 'pagar', 'pagar', 'pagar', 'monto', 'monto', 'estado', 'sup',
                       'loc', 'mixto', 'usd', 'dudosa', 'futuro', 'antes', 'borrar', 'ingreso', 'cred_post', 'cred_post',
                       'cred_pre', 'revertir', 'foto', 'foto', 'foto_mover', 'descartar', 'elegir', 'agrupar', 'agrupar', 'b1', 'b1_viejo', 'sin_foto', 'sin_foto'])
        fs = [f for f in self.f if not self.f[f]['hist']]
        vivos = [k for k, m in self.mov.items() if m['vivo']]
        egresos = [k for k in vivos if not self.mov[k]['ing']]
        if ev in ('monto', 'estado', 'sup', 'loc', 'mixto', 'usd', 'dudosa', 'futuro', 'antes', 'borrar', 'cred_post', 'cred_pre',
                  'foto', 'foto_mover', 'agrupar', 'b1', 'b1_viejo', 'sin_foto') and not egresos:
            ev = 'pagar'
        f = r.choice(fs)
        fa = self.f[f]
        if ev == 'fe':
            g = self._fe_nueva()
            if r.random() < 0.6:
                self._pagar(self.f[g]['sup_i'], self.f[g]['loc'], self.f[g]['total'] + r.randrange(-10, 20) * 100)
        elif ev == 'total':
            fa['total'] = max(1, fa['total'] + r.choice([-1, 1]) * (r.randrange(1, 30) * 100 if fa['mon'] == 'CRC' else r.randrange(1, 5)))
            if not fa['nulo']:
                q.append(f"update public.fe_comprobantes set total_comprobante = {fa['total']} where id = pg_temp.id('{f}');")
        elif ev == 'fe_nulo':
            fa['nulo'] = not fa['nulo']
            q.append(f"update public.fe_comprobantes set total_comprobante = {'null' if fa['nulo'] else fa['total']} where id = pg_temp.id('{f}');")
        elif ev == 'reclas':
            if fa['clase'] != 'normal':
                fa['clase'] = 'normal'
                q.append(f"select pg_temp.clasif_deshacer('{f}');")
            else:
                fa['clase'] = r.choice(['personal', 'otro_local'])
                if fa['clase'] == 'otro_local' and fa['loc'] == LOC_B:
                    fa['clase'] = 'personal'
                q.append(f"select pg_temp.clasif('{f}', '{fa['clase']}'{', ' + repr(LOC_B) if fa['clase'] == 'otro_local' else ''});")
        elif ev == 'rech':
            fa['rech'] = not fa['rech']
            q.append(f"select pg_temp.rechazar('{f}');" if fa['rech']
                     else f"delete from public.fe_respuestas where clave = pg_temp.clave({fa['n']});")
        elif ev in ('nc', 'nc_hist', 'nd', 'nd_suelta'):
            if ev == 'nc_hist':
                f = self._fe_nueva(hist=True)
                fa = self.f[f]
            if fa['e'] == 3:
                return self.paso()
            k = self._k('n')
            tipo = 'nd' if ev.startswith('nd') else 'nc'
            codigo = r.choice(['02', '02', '02', '06', '01', '04', '08']) if tipo == 'nc' else '10'
            monto = r.randrange(3, 30) * 100 if fa['mon'] == 'CRC' else r.randrange(1, 8)
            if tipo == 'nc' and (codigo == '01' or r.random() < 0.15):
                monto = fa['total']
            ref = None if ev == 'nd_suelta' else f
            dia = r.randrange(2, 16)
            self.nota[k] = dict(tipo=tipo, ref=ref, monto=monto, codigo=codigo, excl=False, dec=None, nulo=False, e=fa['e'],
                                loc=fa['loc'], mon=fa['mon'], num=self.nbase + self.n, dia=dia)
            t = 'nota_credito' if tipo == 'nc' else 'nota_debito'
            refsql = f"pg_temp.clave({fa['n']})" if ref else 'null'
            q.append(f"select pg_temp.fe('{k}', {self.nbase + self.n}, {self.e[fa['e']]}, '{fa['loc']}', pg_temp.tt({dia}), {monto}, "
                     f"'{t}', {refsql}, '{codigo}', '{fa['mon']}');")
        elif ev in ('nota_excl', 'nota_nulo', 'desc', 'efecto'):
            if not self.nota:
                return self.paso()
            n = r.choice(list(self.nota))
            x = self.nota[n]
            if ev == 'nota_excl':
                x['excl'] = not x['excl']
                q.append(f"select pg_temp.clasif('{n}', 'personal');" if x['excl'] else f"select pg_temp.clasif_deshacer('{n}');")
            elif ev == 'nota_nulo':
                x['nulo'] = not x['nulo']
                q.append(f"update public.fe_comprobantes set total_comprobante = {'null' if x['nulo'] else x['monto']} where id = pg_temp.id('{n}');")
            elif x['dec'] is not None:
                x['dec'] = None
                q.append(f"select pg_temp.nota_dec_deshacer('{n}');")
            elif ev == 'desc':
                x['dec'] = 'desc'
                q.append(f"select pg_temp.nota_dec('{n}', 'efecto', null, true);")
            elif x['tipo'] == 'nc':
                e = r.choice(['devolucion', 'ajuste_precio', 'anula', 'sin_efecto'])
                x['dec'] = ('efecto', e)
                q.append(f"select pg_temp.nota_dec('{n}', 'efecto', null, false, '{e}');")
        elif ev == 'pagar':
            self._pagar(fa['sup_i'] if r.random() < 0.9 else r.choice([1, 2]), self._el(f),
                        fa['total'] + r.randrange(-20, 30) * 100 if fa['mon'] == 'CRC' else r.randrange(5, 40) * 500)
        elif ev == 'monto':
            k = r.choice(egresos)
            m = self.mov[k]
            m['crc'] = max(1, m['crc'] + r.choice([-1, 1]) * r.randrange(1, 40) * 100)
            q.append(f"update public.cash_movements set amount_crc = {m['crc']} where id = pg_temp.id('{k}');")
        elif ev == 'estado':
            k = r.choice(vivos)
            v = r.choice(['aprobado', 'aprobado', 'pendiente', 'rechazado'])
            self.mov[k]['estado'] = v
            q.append(f"update public.cash_movements set status = '{v}' where id = pg_temp.id('{k}');")
        elif ev == 'sup':
            k = r.choice(egresos)
            v = r.choice([self.sup[1], self.sup[2], None])
            self.mov[k]['sup'] = v
            q.append(f"update public.cash_movements set supplier_id = {('pg_temp.id(' + repr(v) + ')') if v else 'null'} where id = pg_temp.id('{k}');")
        elif ev == 'loc':
            k = r.choice(vivos)
            v = LOC_B if self.mov[k]['loc'] == LOC_A else LOC_A
            self.mov[k]['loc'] = v
            q.append(f"update public.cash_movements set location_id = '{v}' where id = pg_temp.id('{k}');")
        elif ev in ('mixto', 'usd', 'dudosa'):
            k = r.choice(egresos)
            m = self.mov[k]
            if m['usd'] or m['cur'] == 'USD':
                m.update(usd=0, cur='CRC', tc=None)
                q.append(f"update public.cash_movements set amount_usd = 0, currency = 'CRC', exchange_rate = null where id = pg_temp.id('{k}');")
            elif ev == 'mixto':
                m.update(usd=5, tc=500)
                q.append(f"update public.cash_movements set amount_usd = 5, exchange_rate = 500 where id = pg_temp.id('{k}');")
            elif ev == 'usd':
                u = max(1, round(m['crc'] / 500))
                m.update(usd=u, tc=500, cur=r.choice(['USD', 'CRC']), crc=u * 500)
                q.append(f"update public.cash_movements set amount_usd = {u}, exchange_rate = 500, amount_crc = {u * 500}, currency = '{m['cur']}' where id = pg_temp.id('{k}');")
            else:
                m.update(usd=1, tc=None)
                q.append(f"update public.cash_movements set amount_usd = 1, exchange_rate = null where id = pg_temp.id('{k}');")
        elif ev in ('futuro', 'antes'):
            k = r.choice(egresos)
            m = self.mov[k]
            m[ev] = not m[ev]
            if m[ev]:
                m['futuro' if ev == 'antes' else 'antes'] = False
            cuando = "now() + interval '1 day'" if m['futuro'] else "pg_temp.t() - interval '3 days'" if m['antes'] else f"pg_temp.tt({m['dia']})"
            q.append(f"update public.cash_movements set created_at = {cuando} where id = pg_temp.id('{k}');")
        elif ev == 'borrar':
            k = r.choice(vivos)
            self.mov[k]['vivo'] = False
            for a in self.apl.values():
                if a['mov'] == k:
                    a['mov'] = None
            for y in self.fotos.values():
                if y['mov'] == k:
                    y['mov'] = None
            for g in [g for g, mv in self.grupo.items() if mv == k]:
                del self.grupo[g]
            q.append(f"delete from public.cash_movements where id = pg_temp.id('{k}');")
        elif ev == 'ingreso':
            ya = [k for k in vivos if self.mov[k]['ing']]
            if ya and r.random() < 0.5:
                k = r.choice(ya)
                self.mov[k]['vivo'] = False
                q.append(f"delete from public.cash_movements where id = pg_temp.id('{k}');")
            else:
                k = self._k('i')
                e = r.choice([1, 2])
                loc = r.choice([LOC_A, LOC_B])
                monto = r.randrange(1, 30) * 100
                self.mov[k] = dict(vivo=True, ing=True, sup=self.sup[e], loc=loc, crc=monto, usd=0, cur='CRC', tc=None,
                                   estado='aprobado', futuro=False, antes=False)
                q.append(f"select pg_temp.ingreso('{k}', '{self.sup[e]}', '{loc}', {monto}, pg_temp.tt({r.randrange(1, 15)}));")
        elif ev in ('cred_post', 'cred_pre'):
            k = r.choice(egresos)
            c, a = self._k('c'), self._k('a')
            monto = r.randrange(1, 20) * 100
            sup = self.mov[k]['sup'] or self.sup[1]
            self.apl[a] = dict(mov=k, post=ev == 'cred_post', monto=monto, rev=False)
            cuando = 'pg_temp.tt(1)' if ev == 'cred_post' else "pg_temp.t() - interval '5 days'"
            q.append(f"select pg_temp.cred('{c}', '{sup}', {monto}, {cuando}); select pg_temp.aplicar('{a}', '{c}', '{k}', {monto});")
        elif ev == 'revertir':
            vivas = [a for a, y in self.apl.items() if y['mov']]
            if not vivas:
                return self.paso()
            a = r.choice(vivas)
            self.apl[a]['rev'] = not self.apl[a]['rev']
            q.append(f"update public.credit_applications set reversed = {str(self.apl[a]['rev']).lower()} where id = pg_temp.id('{a}');")
        # ── I-2: foto, cruce y grupo (no pueden mover ninguna cifra) ──
        elif ev == 'foto':
            k, d = r.choice(egresos), self._k('d')
            self.fotos[d] = dict(mov=k, dia=self._dia(k), auto=False)   # fecha por defecto: el día del registro del pago
            q.append(f"select pg_temp.foto('{d}', '{k}', {fa['n']});")
        elif ev == 'foto_mover':
            nuevas = [d for d, y in self.fotos.items() if not y['auto']]
            if not nuevas:
                return self.paso()
            d = r.choice(nuevas)
            k = r.choice(egresos + [None])
            self.fotos[d]['mov'] = k
            q.append(f"update public.documents set linked_movement_id = {('pg_temp.id(' + repr(k) + ')') if k else 'null'} where id = pg_temp.id('{d}');")
        elif ev == 'descartar':
            if f in self.cruce:
                del self.cruce[f]
                q.append(f"select pg_temp.cruce_deshacer('{f}');")
            else:
                self.cruce[f] = 'descartar'
                q.append(f"select pg_temp.descartar('{f}');")
        elif ev == 'elegir':
            tomadas = {v[1] for v in self.cruce.values() if isinstance(v, tuple)}
            libres = [d for d, y in self.fotos.items() if not y['auto'] and d not in tomadas]
            if f in self.cruce or not libres:
                return self.paso()
            d = r.choice(libres)
            self.cruce[f] = ('elegir', d)
            q.append(f"select pg_temp.elegir('{f}', '{d}');")
        elif ev == 'agrupar':
            if f in self.grupo:
                del self.grupo[f]
                q.append(f"select pg_temp.desagrupar('{f}');")
            else:
                k = r.choice(egresos)
                self.grupo[f] = k
                q.append(f"select pg_temp.agrupar('{f}', '{k}');")
        elif ev == 'b1':
            viejas = [d for d, y in self.fotos.items() if not y['auto'] and y['dia'] == -3 and y['mov']]
            if viejas and r.random() < 0.5:
                d = r.choice(viejas)
                self.fotos[d]['mov'] = None
                q.append(f"update public.documents set linked_movement_id = null where id = pg_temp.id('{d}');")
            else:
                k, d = r.choice(egresos), self._k('d')
                self.fotos[d] = dict(mov=k, dia=-3, auto=False)
                self.fotos['auto-' + k]['mov'] = None   # una foto con fecha explícita reemplaza a la automática (pg_temp.foto)
                q.append(f"select pg_temp.foto('{d}', '{k}', null, to_char(pg_temp.d(23), 'YYYY-MM-DD'));")
        elif ev == 'sin_foto':
            # ronda 3: la foto con la que nació el pago se desvincula (o vuelve)
            k = r.choice(egresos)
            y = self.fotos['auto-' + k]
            y['mov'] = None if y['mov'] else k
            q.append(f"update public.documents set linked_movement_id = {('pg_temp.id(' + repr(k) + ')') if y['mov'] else 'null'} "
                     f"where image_path = 'prueba-235/auto-{k}.jpg';")
        elif ev == 'b1_viejo':
            # fecha de la foto ~100 días antes del corte: más de 60 antes de cualquier registro posible → mal leída, el pago queda
            k, d = r.choice(egresos), self._k('d')
            self.fotos[d] = dict(mov=k, dia=-100, auto=False)
            self.fotos['auto-' + k]['mov'] = None
            q.append(f"select pg_temp.foto('{d}', '{k}', null, to_char(pg_temp.d(120), 'YYYY-MM-DD'));")
        self.eventos[ev] = self.eventos.get(ev, 0) + 1
        return ev


ORACULO_SQL = r"""
-- ══════════════════════════════ ORÁCULO (semilla @@semilla@@: @@secuencias@@ secuencias × @@por@@ pasos) ══════════════════
-- esperado: «clave=exceso:neto:firme:estado:motivos» de todas las cuentas de los proveedores de la secuencia (orden "C")
create function pg_temp.chk(p integer, ev text, pre text, esperado text) returns void language plpgsql as $$
declare r text; v text;
begin
  select coalesce(string_agg(k.k || '|' || c.location_id || '|' || c.moneda || '=' || trim_scale(c.exceso)::text || ':' || trim_scale(c.neto)::text
                             || ':' || trim_scale(c.firme)::text || ':' || c.estado || ':' || array_to_string(c.motivos, '+'), ';'
                             order by (k.k || '|' || c.location_id || '|' || c.moneda) collate "C"), '')
    into r from public._cc_cuentas(null) c join _id235 k on k.id = c.supplier_id and k.k like pre || 's_';
  if r is distinct from esperado then
    insert into _o235 values (p, ev, pre, esperado, r);
  end if;
  -- I-3 / I-4 en cada paso, sobre todas las cuentas
  if exists (select 1 from public._cc_cuentas(null) c where c.firme > c.nc_firme or c.firme > c.neto
               or (c.estado = 'confiable' and (c.nc_firme <= 0 or cardinality(c.dudas) > 0
                                               or c.exceso > case when c.moneda = 'CRC' then 500 else 1 end))) then
    insert into _o235 values (p, ev, pre, 'I-3/I-4', 'falla');
  end if;
  -- I-1 e I-5 cada 10 pasos
  if p % 10 = 0 then
    v := pg_temp.inv();
    if v <> '' then
      insert into _o235 values (p, ev, pre, 'invariantes', v);
    end if;
  end if;
end $$;
"""

ANALIZAR = ('analyze public.fe_comprobantes, public.fe_referencias, public.fe_lineas, public.documents, public.cash_movements, '
            'public.fe_nota_decisiones, public.fe_clasificaciones, public.credit_applications, public.supplier_credits, '
            'public.movement_edits, public.suppliers;')


def oraculo_sql(semilla: int, pasos: int, secuencias: int = SECUENCIAS) -> str:
    sql: list[str] = []
    por = max(1, pasos // secuencias)
    paso = 0
    eventos: dict[str, int] = {}
    estados: dict[str, int] = {}
    for s in range(secuencias):
        o = Oraculo(semilla + s, s)
        pre = o.pre

        def esp() -> str:
            e = o.esperado()
            for v in e.values():
                est = v.split(':')[3]
                estados[est] = estados.get(est, 0) + 1
            return ';'.join(f'{k}={e[k]}' for k in sorted(e, key=lambda x: x.encode()))
        o.sql.append(f"select pg_temp.chk({paso}, 'inicio', '{pre}', '{esp()}');")
        for _ in range(por):
            paso += 1
            ev = o.paso()
            o.sql.append(f"select pg_temp.chk({paso}, '{ev}', '{pre}', '{esp()}');")
            if paso % 40 == 0:
                o.sql.append(ANALIZAR)
        sql += o.sql
        for k, v in o.eventos.items():
            eventos[k] = eventos.get(k, 0) + v
    cobertura = (f'semilla {semilla}, {secuencias} secuencias × {por} pasos; estados de cuenta controlados {json.dumps(estados, sort_keys=True)}; '
                 f'eventos {json.dumps(eventos, sort_keys=True)}')
    fin = (f"select pg_temp.ok('O1 oráculo: después de CADA paso, exceso, neto, firme, estado y motivos de cada cuenta = la cuenta a mano', "
           f"not exists (select 1 from _o235), coalesce((select 'paso ' || paso || ' (' || evento || ') ' || que || ': esperado ' || esperado "
           f"|| ' · real ' || coalesce(real, 'null') || ' · ' || (select count(*) from _o235) || ' diferencias' from _o235 order by paso limit 1), "
           f"'{cobertura}'));")
    return (ORACULO_SQL.replace('@@semilla@@', str(semilla)).replace('@@secuencias@@', str(secuencias)).replace('@@por@@', str(por))
            + ANALIZAR + '\n' + '\n'.join(sql) + '\n' + fin + '\n')


# ═════════════════════════════ Lectura de prod (mismo texto que la migración, como consulta) ═════════════════════════════
def _cuerpo(fn: str) -> str:
    """El WITH … SELECT de la función `fn` de la migración (entre «return query» y el «end;» final)."""
    i = M.index(f'create function public.{fn}(')
    a = M.index('  return query\n', i) + len('  return query\n')
    b = M.index('\nend;\n$function$;', a)
    return M[a:b].rstrip().rstrip(';')


COLS_MOV = 'hecho, hecho_id, clase, lado, supplier_id, location_id, moneda, monto, monto_hecho, fecha, registrado, nc, dentro, motivo, duda, ref, extra'
COLS_CTA = 'supplier_id, location_id, moneda, debe, pagado, exceso, nc_firme, nc_duda, neto, firme, n_nc_firme, estado, motivos, dudas'


def lectura_sql() -> str:
    mov = (_cuerpo('_cc_movimientos')
           .replace('v_corte_d', "(public.fe_corte_historico() at time zone 'America/Costa_Rica')::date")
           .replace('v_corte_t', "to_char((public.fe_corte_historico() at time zone 'America/Costa_Rica')::date, 'YYYY-MM-DD')")
           .replace('v_corte', 'public.fe_corte_historico()'))
    cta = re.sub(r'  -- p_mo:[^\n]*\n  mo as materialized \(\n.*?\n  \),\n', '  mo as materialized (select _mo.*, coalesce((_mo.extra ->> \'con_fecha_factura\')::boolean, true) as con_fecha from _mo),\n', _cuerpo('_cc_cuentas'), count=1, flags=re.S)
    assert 'p_mo' not in cta
    cta = cta.replace('p_local is null or fin.loc = p_local', 'true')
    assert 'v_' not in re.sub(r"'[^']*'", '', mov) and 'p_local' not in cta
    return f"""-- 235_prod_lectura · SOLO LECTURA (PASE-235 §3 y §5). GENERADA por `235_pruebas.py --prod-lectura` desde el texto de la
-- migración (los cuerpos de _cc_movimientos y _cc_cuentas, con el corte leído de fe_corte_historico()): es la MISMA cuenta,
-- escrita como consulta, para leer prod ANTES de que existan las funciones y comparar DESPUÉS con cc_proveedores_saldos(null).
-- La batería corre esta misma consulta en la base de prueba y exige que dé lo mismo que _cc_cuentas (caso L1).
-- No escribe nada; no necesita JWT (no llama a fe_conciliacion). Devuelve solo conteos: ni montos ni nombres.
-- Correr dentro de `begin read only; … rollback;`.
with
_mo ({COLS_MOV}) as materialized (
{mov}
),
_cu ({COLS_CTA}) as materialized (
{cta}
)
select 'cuentas' as que, count(*)::text as n from _cu where moneda = 'CRC'
union all select 'neto_a_favor', count(*)::text from _cu where moneda = 'CRC' and neto >= 500
union all select 'estado:' || estado, count(*)::text from _cu where moneda = 'CRC' group by estado
union all select 'usd:' || estado, count(*)::text from _cu where moneda <> 'CRC' group by estado
union all select 'motivo:' || m, count(*)::text from _cu, unnest(motivos) m where estado = 'a_revisar' group by m
union all select 'con_nc_firme', count(*)::text from _cu where nc_firme > 0
union all select 'sin_cuenta:' || motivo, count(distinct (supplier_id, location_id))::text from _mo
   where motivo in ('sin_cedula', 'proveedor_inactivo', 'servicio_banco', 'no_emite_fe') group by motivo
union all select 'fuera:' || motivo, count(*)::text from _mo where not dentro group by motivo
union all select 'pagos_en_cuenta', count(*)::text from _mo where dentro and clase = 'pago'
union all select 'hechos', count(*)::text from _mo
order by 1;
"""


def armar(mutar: str | None = None, semilla: int = SEMILLA, pasos: int = PASOS, secuencias: int = SECUENCIAS) -> str:
    s = BATERIA.read_text()
    mig = migracion(mutar)
    assert '$mig235$' not in mig
    s = s.replace('-- @@235@@', mig)
    # L1: la lectura de prod (consulta) = la función, sobre los casos
    lect = lectura_sql().split('\nselect \'cuentas\'')[0]
    l1 = (lect + "\nselect pg_temp.ok('L1 la lectura de prod (consulta generada) = _cc_cuentas(null) en los casos', "
          "not exists ((select * from _cu) except (select * from public._cc_cuentas(null))) "
          "and not exists ((select * from public._cc_cuentas(null)) except (select * from _cu)));\n")
    s = s.replace('-- @@oraculo@@', l1 + (oraculo_sql(semilla, pasos, secuencias) if pasos else '-- (sin oráculo)'))
    s = s.replace('@@235_texto@@', '$mig235$' + mig + '$mig235$')
    s = s.replace('@@235_rollback_texto@@', rollback_texto())
    assert not re.search(r'@@(235\w*|oraculo)@@', s)
    return s


def correr(conn: str, sql: str) -> tuple[dict[str, bool], str]:
    if 'yiczgdti' in conn:
        sys.exit('235_pruebas: nunca contra PROD')
    sql = sql.replace('\nbegin;\n', '\nbegin;\n\\o /dev/null\n', 1).replace('\nselect n, case when ok', '\n\\o\nselect n, case when ok', 1)
    r = subprocess.run(['psql', conn, '-X', '-q', '-At', '-F', '\t', '-v', 'ON_ERROR_STOP=1'], input=sql, text=True, capture_output=True)
    res: dict[str, bool] = {}
    for linea in r.stdout.splitlines():
        p = linea.split('\t')
        if len(p) >= 3 and p[0].isdigit() and p[1].strip() in ('ok', 'FALLA'):
            clave = p[2].split(' ')[0]
            if clave.startswith('I-1..I-5'):
                clave = 'INV'
            res[clave] = res.get(clave, True) and p[1].strip() == 'ok'
    return res, r.stdout + r.stderr


# ═════════════════════════════ P2: volumen de prod ×3 (spec §6, PR 1) ═════════════════════════════
# Prod 6-dic: 263 FE + 9 notas desde el corte, 221 pagos aprobados (253 egresos de mercadería), 20 aplicaciones, 64
# proveedores → ×3: 790 FE, 30 notas, 660 pagos, 60 aplicaciones, + 3 600 FE históricas de relleno; con foto y auditoría
# de aprobación (movement_edits) como en prod. Meta: lista < 400 ms y ≤ ×1,0 de fe_conciliacion sola; detalle < 200 ms.
METAS = {'lista': {'max_ms': 400, 'contra': 'conciliacion', 'max_x': 1.0}, 'detalle': {'max_ms': 200, 'contra': None}}
SEMBRAR = r"""
do $sem235$
declare
  v_owner uuid := '00000000-0000-4000-8235-00000000aa01';
  v_sup uuid[];
begin
  if exists (select 1 from public.locations where id = 'prueba-235m') then
    raise exception '235 P2: ya hay una siembra (prueba-235m): limpiá primero';
  end if;
  insert into public.locations (id, name, is_active) values ('prueba-235m', 'Local de prueba 235 medir', false);
  insert into auth.users (id, raw_user_meta_data) values (v_owner, '{"full_name":"Ficticio 235 medir"}');
  update public.profiles set role = 'owner', is_active = true where id = v_owner;
  -- 64 proveedores ×3 = 192; dos tercios con cédula
  with s as (insert into public.suppliers (name, cedula)
             select 'Ficticio 235m ' || e || ' SA', case when e % 3 <> 0 then '3101235' || lpad((90000 + e)::text, 5, '0') end
               from generate_series(1, 192) e returning id, name)
  select array_agg(id order by name) into v_sup from s;
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, moneda, tipo_cambio, total_comprobante, xml_path, xml_sha256,
                                      estado_parseo, fuente, emisor_cedula, emisor_nombre, fecha_emision, recibido_en)
  select 'prueba-235m', '2350' || lpad(n::text, 46, '0'), 'factura', '4.4', lpad(n::text, 20, '0'), 'CRC', 1, 10000 + n, 'prueba-235m/' || n || '.xml',
         md5('235m' || n) || md5('235m-b' || n), 'ok', 'prueba-235m', '3101235' || lpad((90000 + 1 + n % 192)::text, 5, '0'), 'Ficticio 235m',
         case when n <= 790 then now() - interval '34 days' + n * interval '40 minutes' else now() - interval '300 days' + n * interval '1 hour' end,
         case when n <= 790 then now() - interval '34 days' + n * interval '40 minutes' else now() - interval '300 days' + n * interval '1 hour' end
    from generate_series(1, 4390) n;
  insert into public.fe_lineas (comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, subtotal, monto_total, impuesto_neto)
  select f.id, k, '2300000000000', 'X' || k, 'Artículo ficticio ' || k, 1, 'Unid', 2500, 2500, 0
    from public.fe_comprobantes f cross join generate_series(1, 4) k where f.fuente = 'prueba-235m';
  -- 30 notas (24 NC, 6 ND) sobre facturas desde el corte
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, moneda, tipo_cambio, total_comprobante, xml_path, xml_sha256,
                                      estado_parseo, fuente, emisor_cedula, emisor_nombre, fecha_emision, recibido_en, ref_clave, ref_codigo)
  select 'prueba-235m', '2351' || lpad(n::text, 46, '0'), case when n % 5 = 0 then 'nota_debito' else 'nota_credito' end, '4.4',
         lpad((90000 + n)::text, 20, '0'), 'CRC', 1, 300, 'prueba-235m/n' || n || '.xml', md5('235mn' || n) || md5('235mn-b' || n), 'ok', 'prueba-235m',
         '3101235' || lpad((90000 + 1 + n % 192)::text, 5, '0'), 'Ficticio 235m', now() - interval '2 days', now() - interval '2 days',
         '2350' || lpad(n::text, 46, '0'), case when n % 5 = 0 then '10' else '02' end
    from generate_series(600, 774, 6) n;
  insert into public.fe_referencias (comprobante_id, orden, tipo_doc, codigo, numero)
  select f.id, 1, '01', f.ref_codigo, f.ref_clave from public.fe_comprobantes f where f.fuente = 'prueba-235m' and f.tipo in ('nota_credito', 'nota_debito');
  -- 760 egresos de mercadería (660 aprobados + 100 pendientes) desde el corte + 3 600 de relleno antes, con foto
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, supplier_id, created_at)
  select v_owner, 'egreso_mercaderia', 10000 + n + case when n % 7 = 0 then 500 else 0 end, 'Prueba 235m ' || n,
         case when n <= 790 and n % 8 = 0 then 'pendiente' else 'aprobado' end, 'prueba-235m', v_sup[1 + n % 192], f.recibido_en + interval '1 day'
    from generate_series(1, 4390) n join public.fe_comprobantes f on f.clave = '2350' || lpad(n::text, 46, '0');
  insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
  select 'prueba-235m/' || n || '.jpg', md5('235m-foto-' || n), '2350' || lpad(n::text, 46, '0'), 'factura',
         jsonb_build_object('tipo', 'factura', 'clave_fe', '2350' || lpad(n::text, 46, '0'), 'moneda', 'CRC', 'total', 10000 + n,
                            'fecha', to_char(m.created_at - interval '1 day', 'YYYY-MM-DD')), 'procesado', m.id, m.created_at
    from generate_series(1, 4390) n join public.cash_movements m on m.description = 'Prueba 235m ' || n;
  -- auditoría de aprobación (2 de cada 3 pagos, como en prod) y 60 aplicaciones de 3 créditos
  insert into public.movement_edits (movement_id, edited_at, before, after, changed)
  select m.id, m.created_at + interval '2 days', '{}', '{}', '{"status": {"old": "pendiente", "new": "aprobado"}}'
    from public.cash_movements m where m.description like 'Prueba 235m %' and m.status = 'aprobado' and right(m.description, 1) in ('0', '1', '3', '4', '6', '7', '9');
  insert into public.supplier_credits (supplier_id, origin, amount_crc, amount_usd, currency, motivo, created_by, created_at)
  select v_sup[e], 'sobrepago', 900000, 0, 'CRC', 'crédito ficticio 235m', v_owner, now() - interval '30 days' from generate_series(1, 3) e;
  insert into public.credit_applications (credit_id, applied_to_movement_id, amount_applied, applied_by)
  select (select s.id from public.supplier_credits s where s.motivo = 'crédito ficticio 235m' order by s.supplier_id limit 1 offset (k % 3)),
         (select m.id from public.cash_movements m where m.description = 'Prueba 235m ' || (100 + k * 10)), 1000, v_owner
    from generate_series(1, 60) k;
  analyze public.fe_comprobantes; analyze public.fe_lineas; analyze public.documents; analyze public.cash_movements; analyze public.fe_referencias;
  analyze public.movement_edits; analyze public.credit_applications; analyze public.suppliers;
end
$sem235$;
"""
MEDIR = r"""
do $med235$
declare
  v_owner uuid := '00000000-0000-4000-8235-00000000aa01';
  v_res jsonb := '[]';
  t0 timestamptz;
  o jsonb;
  x jsonb;
  v_dias integer;
  v_sup uuid;
begin
  if not exists (select 1 from public.locations where id = 'prueba-235m') then
    raise exception '235 P2: no hay siembra: sembrá primero';
  end if;
  -- el corte se mueve SOLO dentro de esta transacción (termina en ERROR): 35 días atrás
  update public.fe_ajustes set corte_historico = now() - interval '35 days';
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  v_dias := least(400, greatest(7, (now() at time zone 'America/Costa_Rica')::date - (public.fe_corte_historico() at time zone 'America/Costa_Rica')::date + 1));
  -- la cuenta más grande (más hechos)
  select m.supplier_id into v_sup from public._cc_movimientos() m where m.dentro and m.location_id = 'prueba-235m'
   group by 1 order by count(*) desc, 1 limit 1;
  for i in 1 .. 6 loop
    t0 := clock_timestamp(); x := public.fe_conciliacion('prueba-235m', v_dias);
    o := jsonb_build_object('conciliacion', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1));
    t0 := clock_timestamp(); x := public.cc_proveedores_saldos('prueba-235m');
    o := o || jsonb_build_object('lista', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1),
                                 'cuentas', x -> 'contadores' -> 'cuentas');
    t0 := clock_timestamp(); x := public.cc_proveedor_cuenta(v_sup, 'prueba-235m');
    o := o || jsonb_build_object('detalle', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1),
                                 'movs_detalle', jsonb_array_length(x -> 'movimientos'));
    v_res := v_res || jsonb_build_array(o);
  end loop;
  raise exception '%', jsonb_build_object(
    'semilla', jsonb_build_object('fe_desde_corte', (select count(*) from public.fe_comprobantes where fuente = 'prueba-235m' and tipo = 'factura'
                                                       and fecha_emision >= public.fe_corte_historico()),
                                  'fe_total', (select count(*) from public.fe_comprobantes where fuente = 'prueba-235m'),
                                  'notas', (select count(*) from public.fe_comprobantes where fuente = 'prueba-235m' and tipo like 'nota%'),
                                  'pagos_ventana', (select count(*) from public.cash_movements where description like 'Prueba 235m %'
                                                      and created_at >= public.fe_corte_historico()),
                                  'aplicaciones', (select count(*) from public.credit_applications a join public.supplier_credits s on s.id = a.credit_id
                                                    where s.motivo = 'crédito ficticio 235m'),
                                  'hechos', (select count(*) from public._cc_movimientos()), 'dias', v_dias),
    'mediana_ms', (select jsonb_object_agg(k, (select percentile_disc(0.5) within group (order by (e ->> k)::numeric) from jsonb_array_elements(v_res) e))
                   from unnest(array['conciliacion', 'lista', 'detalle']) k),
    'rondas', v_res)::text;
end
$med235$;
"""
LIMPIAR = r"""
do $lim235$
declare v_owner uuid := '00000000-0000-4000-8235-00000000aa01';
begin
  delete from public.credit_applications where credit_id in (select id from public.supplier_credits where motivo = 'crédito ficticio 235m');
  delete from public.supplier_credits where motivo = 'crédito ficticio 235m';
  delete from public.movement_edits where movement_id in (select id from public.cash_movements where description like 'Prueba 235m %');
  delete from public.documents where image_path like 'prueba-235m/%';
  delete from public.cash_movements where description like 'Prueba 235m %';
  delete from public.fe_referencias where comprobante_id in (select id from public.fe_comprobantes where fuente = 'prueba-235m');
  delete from public.fe_lineas where comprobante_id in (select id from public.fe_comprobantes where fuente = 'prueba-235m');
  delete from public.fe_comprobantes where fuente = 'prueba-235m';
  delete from public.fe_emisor_proveedor where cedula like '3101235%';
  delete from public.suppliers where name like 'Ficticio 235m %';
  delete from public.profiles where id = v_owner;
  delete from auth.users where id = v_owner;
  delete from public.locations where id = 'prueba-235m';
  raise notice '235 P2: siembra limpia';
end
$lim235$;
"""


def contra_metas(r: dict) -> list[str]:
    out = []
    med = r['mediana_ms']
    for k, m in METAS.items():
        d = med.get(k)
        bien = d is not None and d < m['max_ms']
        txt = f"{k}: {d} ms (meta < {m['max_ms']} ms"
        if m['contra']:
            a = med.get(m['contra'])
            ratio = d / a if a and d is not None else float('inf')
            bien = bien and ratio <= m['max_x']
            txt += f"; ×{ratio:.2f} de {m['contra']} {a} ms, meta ≤ ×{m['max_x']}"
        out.append(f"{'✓' if bien else '✗'} {txt})")
    return out


if __name__ == '__main__':
    a = sys.argv[1:]
    conn = a[a.index('--psql') + 1] if '--psql' in a else None
    mutar = a[a.index('--mutar') + 1] if '--mutar' in a else None
    semilla = int(a[a.index('--semilla') + 1]) if '--semilla' in a else SEMILLA
    pasos = int(a[a.index('--pasos') + 1]) if '--pasos' in a else PASOS
    if conn and 'yiczgdti' in conn:
        sys.exit('235_pruebas: nunca contra PROD')
    if '--lista' in a:
        for k, (_, caen) in MUTACIONES.items():
            print(f'{k}: caen {", ".join(sorted(caen))}')
        print('METAS (P2): ' + json.dumps(METAS, ensure_ascii=False))
        sys.exit(0)
    if '--prod-lectura' in a:
        LECTURA.write_text(lectura_sql())
        print(f'escrita {LECTURA.relative_to(RAIZ)}')
        sys.exit(0)
    if '--p2-staging' in a:
        paso = a[a.index('--p2-staging') + 1]
        # la 235 NO está aplicada → medir la crea dentro de su transacción (que termina en ERROR: no queda nada)
        print(compactar({'sembrar': SEMBRAR, 'medir': MIG.read_text() + '\n' + MEDIR, 'limpiar': LIMPIAR}[paso]))
        sys.exit(0)
    if '--medir' in a:
        if not conn:
            sys.exit('--medir necesita --psql')
        r = subprocess.run(['psql', conn, '-X', '-q'], input='begin;\n' + MIG.read_text() + SEMBRAR + MEDIR + '\nrollback;\n',
                           text=True, capture_output=True)
        m = re.search(r'ERROR:\s+(\{.*\})', r.stderr)
        if not m:
            print(r.stderr + r.stdout)
            sys.exit(1)
        res = json.loads(m.group(1))
        print(json.dumps(res, indent=1, ensure_ascii=False))
        lineas = contra_metas(res)
        print('\n'.join(lineas))
        sys.exit(1 if any(x.startswith('✗') for x in lineas) else 0)
    if '--armar' in a:
        print(armar(mutar, semilla, pasos))
        sys.exit(0)
    if not conn:
        sys.exit(__doc__)
    if mutar:
        nombres = list(MUTACIONES) if mutar == 'todas' else mutar.split(',')
        malas = 0
        for k in nombres:
            res, salida = correr(conn, armar(k, semilla, pasos))
            caen = {c for c, bien in res.items() if not bien}
            esperadas = MUTACIONES[k][1]
            if not res:
                print(f'✗ {k}: la batería no corrió\n{salida[-1500:]}')
                malas += 1
            elif esperadas - caen or not caen:
                print(f'✗ {k}: tenían que caer {sorted(esperadas)}; cayeron {sorted(caen)}')
                malas += 1
            else:
                print(f'✓ {k}: caen {sorted(caen)}')
            sys.stdout.flush()
        sys.exit(1 if malas else 0)
    res, salida = correr(conn, armar(None, semilla, pasos))
    print(salida)
    sys.exit(0 if res and all(res.values()) else 1)
