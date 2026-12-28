// Lo que lee «Cruce de compras», compartido con «Pendientes» y «Facturas» (28-dic): el mismo cruce y las mismas cuentas en las tres.
// Salió de InvCruceFe.tsx sin cambiar ninguna; lo nuevo es `servError` y `soloPendientes`, que no pide lo que solo usan los controles.
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  getAvisosLocales, getConfigCompras, getCruceAlDia, getExactasLocales, getGemelas, getPagosConFacturas, getPagosSinUnir, getVinculosEmisor,
  type AvisosLocal, type ConfigCompras, type ExactasLocal, type VinculoEmisor,
} from '../../shared/api/feCruce'
import { getSuppliers } from '../../shared/api/cash'
import { getCuentasActivas, getPagoCandidatos, getServicios } from '../../shared/api/feServicios'
import { getLocalesCorreo } from '../../shared/api/locales'
import {
  agruparSinPapel, apartarSinPapel, avisosCompras, fichasProveedor, repartirSinFoto, type CruceAlDia, type PagoConFacturas, type PagoSinUnir, type ParGemelas,
} from '../../shared/fe/cruce'
import type { PagoCandidatos, Servicios } from '../../shared/fe/servicios'
import { olvidarMemoriaSueltas } from '../../shared/fe/sueltas'
import type { Supplier } from '../../shared/types/database'
import { leerMarcasSinPapel } from '../proveedores/sinFacturaFisica'

export const FACTURAS = ['factura', 'tiquete', 'factura_compra']
const NO_PEDIDO = { ok: false as const, error: '' }

export function useCruceFe(rol: string, verNuevo226 = false, soloPendientes = false) {
  const [cruce, setCruce] = useState<CruceAlDia | null>(null)
  const conc = cruce?.conc ?? null
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [marcas, setMarcas] = useState<Map<string, number> | null>(null)   // 308; null = no se pudo leer
  const [sinUnir, setSinUnir] = useState<PagoSinUnir[] | null | undefined>(undefined)   // undefined = leyendo; null = no se pudo
  const [pagos, setPagos] = useState<Map<string, PagoConFacturas> | null | undefined>(undefined)   // undefined = leyendo; null = no se pudo
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [locales, setLocales] = useState<{ id: string; name: string }[]>([])
  const [config, setConfig] = useState<ConfigCompras[]>([])
  const [vinculos, setVinculos] = useState<VinculoEmisor[]>([])
  const [avisosLoc, setAvisosLoc] = useState<AvisosLocal[]>([])
  const [exactasLoc, setExactasLoc] = useState<ExactasLocal[] | null>(null)   // 300; null = no se pudo leer
  const [servicios, setServicios] = useState<Servicios | null>(null)
  const [servError, setServError] = useState<string | null>(null)   // la pantalla vieja callaba esta falla; «Pendientes» la dice
  const [candidatos, setCandidatos] = useState<PagoCandidatos | null>(null)
  const [candError, setCandError] = useState<string | null>(null)
  const [cuentas, setCuentas] = useState<{ id: string; nombre: string }[]>([])
  const [gemelas, setGemelas] = useState<ParGemelas[]>([])   // 226
  // PASE-226 §9 (b): solo el owner con el interruptor prendido ve lo nuevo de pantalla (aunque alguien pase el prop)
  const nuevo226 = rol === 'owner' && verNuevo226

  const leerTodo = useCallback(async () => {
    const [c, s, l, k, v, a, sv, ct, pc, gm, ex, mk] = await Promise.all([
      getCruceAlDia(null), getSuppliers().catch(() => [] as Supplier[]), getLocalesCorreo().catch(() => []),
      soloPendientes ? NO_PEDIDO : getConfigCompras(), soloPendientes ? NO_PEDIDO : getVinculosEmisor(), soloPendientes ? NO_PEDIDO : getAvisosLocales(),
      getServicios(null), getCuentasActivas(),
      getPagoCandidatos(null),   // 211 ronda 2: «¿Es este el pago?»
      // hallazgo 372 (6-dic): «Saldos a favor» ya no se pide a la base (el saldo de la 216 cuenta mal; se rehace)
      // 226: si no se pueden leer, el cruce se muestra igual, sin «Cruzar las dos» (la base igual no deja elegirlas solas)
      // PASE-226 §9 (b): con el interruptor apagado ni se piden
      nuevo226 ? getGemelas(null).catch(() => ({ ok: false as const, error: '' }))
               : Promise.resolve({ ok: true as const, data: [] as ParGemelas[] }),
      soloPendientes ? NO_PEDIDO : getExactasLocales(),   // 300
      leerMarcasSinPapel(),   // 308
    ])
    return { c, s, l, k, v, a, sv, ct, pc, gm, ex, mk }
  }, [nuevo226, soloPendientes])
  const aplicar = useCallback((r: Awaited<ReturnType<typeof leerTodo>>) => {
    if (!r.c.ok) { setError(r.c.error); return }
    setError(null); setMarcas(r.mk); setCruce(r.c.data); setSuppliers(r.s); setLocales(r.l.map(x => ({ id: x.id, name: x.name })))
    if (r.k.ok) setConfig(r.k.data)
    if (r.v.ok) setVinculos(r.v.data)
    if (r.a.ok) setAvisosLoc(r.a.data)
    setExactasLoc(r.ex.ok ? r.ex.data : null)
    // 211: si la lista de servicios no se puede leer, el cruce se muestra igual (sin la tarjeta)
    setServicios(r.sv.ok ? r.sv.data : null)
    setServError(r.sv.ok ? null : r.sv.error)
    setCandidatos(r.pc.ok ? r.pc.data : null)
    // ronda 3: si no se pueden leer los egresos parecidos se dice (no se calla)
    setCandError(r.pc.ok ? null : r.pc.error)
    if (r.ct.ok) setCuentas(r.ct.data)
    setGemelas(r.gm.ok ? r.gm.data : [])
  }, [])
  const cargar = useCallback(() => leerTodo().then(aplicar), [leerTodo, aplicar])
  useEffect(() => {
    let vivo = true
    void leerTodo().then(r => { if (vivo) aplicar(r) })
    return () => { vivo = false }
  }, [leerTodo, aplicar])

  const supNombre = useMemo(() => new Map(suppliers.map(s => [s.id, s.name])), [suppliers])
  const locNombre = useMemo(() => new Map(locales.map(l => [l.id, l.name])), [locales])
  const facturas = useMemo(() => (conc?.comprobantes ?? []).filter(c => FACTURAS.includes(c.tipo)), [conc])
  const avisos = useMemo(() => avisosCompras(conc), [conc])
  const fichas = useMemo(() => fichasProveedor(conc), [conc])
  // 27-dic: sin foto NI pago vencidas, las que siguen en espera y las que ya tienen su pago. `exactas` en null = la lectura
  // de los pagos falló (solo se pudo leer el cruce): no se aparta ninguna
  const pagosLeidos = !!cruce?.exactas
  const { faltan, conPago, enEspera, sinPago, enPlazo } = useMemo(() => apartarSinPapel(repartirSinFoto(facturas, pagosLeidos), marcas, pagosLeidos, conc?.hoy ?? null),
    [facturas, pagosLeidos, marcas, conc])
  useEffect(() => {
    const movs = conPago.map(c => c.pago_movimiento).filter((x): x is string => x !== null)
    if (!movs.length || soloPendientes) return
    let vivo = true
    void getPagosConFacturas(movs).then(m => { if (vivo) setPagos(m) })
    return () => { vivo = false }
  }, [conPago, soloPendientes])

  // 308: ¿hubo pagos a esos proveedores que nadie unió a sus facturas? Solo si alguna pasó su plazo
  useEffect(() => {
    if (!sinPago.length || !conc) return
    const provs = sinPago.map(c => c.supplier_id).filter((x): x is string => x !== null)
    const desde = sinPago.map(c => c.fecha_emision).filter((x): x is string => x !== null).sort()[0]
    const unidos = new Set([...conc.comprobantes.map(c => c.pago_movimiento), ...conc.recepciones.filter(x => x.comprobante_id).map(x => x.movimiento)].filter((x): x is string => x !== null))
    let vivo = true
    void (desde ? getPagosSinUnir(provs, desde, unidos) : Promise.resolve([])).then(x => { if (vivo) setSinUnir(x) })
    return () => { vivo = false }
  }, [sinPago, conc])
  const leyendoPagos = sinPago.length > 0 && sinUnir === undefined   // el renglón ya se ve, todavía sin color
  const sinPapelProv = useMemo(() => agruparSinPapel({ sinPago, enPlazo }, sinUnir ?? null, supNombre).map(g => (leyendoPagos ? { ...g, tono: 'gris' as const } : g)),
    [sinPago, enPlazo, sinUnir, supNombre, leyendoPagos])

  async function correr(clave: string, accion: () => Promise<{ ok: boolean; error?: string; mensaje?: string }>, listo: string) {
    setOcupado(clave); setAviso(null)
    const r = await accion()
    setOcupado(null)
    setAviso(r.ok ? (r.mensaje ?? listo) : (r as { error: string }).error)
    if (r.ok) { olvidarMemoriaSueltas(); void cargar() }   // 288: el número de «Facturas sueltas» del Inicio se relee
  }

  return { cruce, conc, error, aviso, setAviso, ocupado, marcas, pagos, suppliers, locales, config, vinculos, avisosLoc, exactasLoc, servicios, servError,
    candidatos, candError, cuentas, gemelas, nuevo226, cargar, correr, supNombre, locNombre, facturas, avisos, fichas, pagosLeidos, faltan, conPago, enEspera,
    sinPago, enPlazo, leyendoPagos, sinPapelProv }
}
export type CruceFe = ReturnType<typeof useCruceFe>
