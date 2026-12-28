/**
 * InvCruceFe — Compras F2 (mig 207): cruce factura electrónica ↔ Bandeja ↔ pago. Owner, contador y manager (su local).
 *
 * Lo calcula la base (`fe_conciliacion`); acá se muestra y se deciden SOLO los casos dudosos:
 *  · «Para revisar» (varias recepciones posibles, refacturación, lectura dudosa): «Es esta recepción» o «Descartar…»
 *    con nota. Owner, contador y manager de su local. La base lo valida y guarda quién y cuándo; nunca elige sola.
 *  · Reclasificar (owner y contador, pedido del contador): «Otro local», «Otra empresa», «Personal» (sale del P&L, no
 *    se borra) o «De este local» (vuelve).
 *  · Ficha de proveedor (automática): el owner vincula el emisor con el proveedor de la Bandeja y corrige «no emite FE»,
 *    ventana y margen (listas fijas: sin cuadros numéricos, R35).
 *  · «Sin foto ni pago» (27-dic): las FE con el plazo vencido (30 días o el de la ficha) que tampoco tienen pago, por
 *    proveedor y UNA sola vez (antes: en «Avisos» y en «Para decidir»); en el celular, antes que los números. En el mismo
 *    bloque, un renglón con las que siguen EN ESPERA sin foto ni pago (cuántas, y cuántas de más de 14 días), que abre su
 *    lista, la más vieja primero. Las que ya tienen su pago unido no se preguntan: quedan en la lista de abajo, con el
 *    filtro «Con pago unido», y ahí se dice si el pago no da el monto. Si los pagos no se pudieron leer, no se aparta ninguna y se dice.
 *  · «Se paga sin factura física» (marca de la 308, 28-dic): las facturas de esos proveedores no preguntan si llegó el producto.
 *    La marca explica que falta la foto, no el pago: van en un renglón por proveedor, con cantidad y total, arriba de
 *    las que sí preguntan. Rojo mientras los pagos sin unir no alcancen a cubrir lo vencido; ámbar si alcanzarían (nunca
 *    se dice que estén pagadas). Ahí no se descarta ni se elige foto: solo un pago unido las saca. Si la marca no se pudo leer, no se aparta ninguna y se dice.
 *  · Avisos («falta FE» vencida): al manager solo si el owner los encendió para su local (§12.1: arrancan apagados). «Pagada con NC posterior» se retiró (hallazgo 372, 6-dic): ver «Saldos a favor» abajo.
 *  · Mig 211 (SPEC-servicios-clasificador-211 §5): «Proveedores de servicios por confirmar» (owner y contador confirman
 *    con un toque: cómo se paga y la cuenta; el manager ve la lista sin botones). Sus facturas (todas las líneas de
 *    servicio) quedan «Servicio · sin recepción», sin aviso. Las fotos viejas dicen «Con FE histórica» o «Anterior al corte».
 *  · Mig 212 (SPEC-212-nc-por-referencia §5): en cada factura «Tiene N nota(s) de crédito: … · Total a pagar …»; en cada
 *    nota «Corrige la factura …0001 de …»; «Notas por resolver» (InvNotasFe; deciden owner y contador) y el filtro
 *    «Notas por resolver».
 *  · «Saldos a favor» RETIRADOS de la pantalla (hallazgo 372 de Grok, G-026; decisión del dueño 6-dic): el saldo de la 216
 *    (`saldo_a_favor` / `pagada_con_nc_posterior` de `fe_conciliacion`) cuenta mal —`approved_at` no lo escribe nadie y
 *    el coalesce a -infinity hace «posterior al pago» a cualquier NC no descontada— y podía llevar a reclamarle al
 *    proveedor un crédito ya usado. Ni se piden a la base. En su lugar (PR 2 de SPEC-cuenta-corriente-proveedores, mig
 *    235): «Proveedores que nos deben» (InvCuentaCorriente), solo owner y contador; el manager no ve ni la entrada.
 *  · Mig 231 (SPEC-flujo-compras-stock C-5): «Emisores sin proveedor» (solo el dueño): vincular, crear el proveedor con
 *    los datos de la factura o «No es proveedor…». La cédula vive en el proveedor (una sola vez entre activos).
 *  · Mig 226 (cola #39): el toque sobre la «exacta» queda guardado como «exacta» (lo decide la base). «Pedido repetido»:
 *    dos facturas gemelas (mismo emisor, total y líneas a ≤ 7 días) con su recepción exacta cada una se cruzan juntas con
 *    «Cruzar las dos» (D-G21-1: nunca solas). «Elegir una recepción sin FE…» ofrece solo las de la misma moneda y del
 *    mismo emisor (o sin cédula leída): la base rechaza las otras (I10).
 *    PASE-226 §9 (dueño 5-dic, opción b): el aviso «exacta» y «Pedido repetido» van detrás del interruptor solo-owner
 *    (`verNuevo226`, Admin → Locales); apagado, todos ven la pantalla de antes. El filtro de «Elegir una recepción sin
 *    FE…» y los rechazos de la base (otro proveedor u otra moneda) son de integridad: valen para todos.
 *  · Mig 288 (fase 2 de Facturas sueltas): después de «Deshacer», si la factura vuelve a «🧾 Facturas sueltas» el aviso lo
 *    dice; cualquier decisión olvida el número guardado de la tarjeta del Inicio (se relee). Si la factura se había
 *    descartado desde «Facturas sueltas», la base da de baja esa decisión con quién y cuándo (disparador de la 288).
 * Nada de esta pantalla mueve plata ni marca pagado: eso sigue en Caja → Pendientes. Spec: SPEC-compras-stock-costos §5.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  cruzarGemelas, getPagosConFacturas, getPagosSinUnir, deshacerCruce, deshacerPagoGrupo, getAvisosLocales, getConfigCompras, getCruceAlDia, getExactasLocales, getGemelas, getVinculosEmisor,
  guardarConfigCompras, reclasificar,
  resolverCruce, setAvisosManager, setExactasSolas, vincularEmisor, type AvisosLocal, type ConfigCompras, type ExactasLocal, type VinculoEmisor,
} from '../../shared/api/feCruce'
import { DECIDEN_NOTAS, VEN_SALDOS, notaPorResolver, resumenNotasFactura, textoNota } from '../../shared/fe/notas'
import { BotonDeshacer, NotasPorResolver } from './InvNotasFe'
import InvEmisoresSinProveedor from './InvEmisoresSinProveedor'
import InvCuentaCorriente from './InvCuentaCorriente'
import { getSuppliers } from '../../shared/api/cash'
import {
  confirmarServicio, decidirPagoCandidato, deshacerPagoCandidato, deshacerServicio, getCuentasActivas, getPagoCandidatos, getServicios,
} from '../../shared/api/feServicios'
import {
  resumenEmisor, textoConfirmado, textoDias, type EgresoCandidato, type EmisorServicioFila, type FacturaConCandidatos, type PagoCandidatos,
  type PagoServicio, type Servicios,
} from '../../shared/fe/servicios'
import { getLocalesCorreo } from '../../shared/api/locales'
import {
  agruparPorEmisor, agruparSinPapel, apartarSinPapel, avisosCompras, CLASES, DETALLE_ESTADO, diasDesde, DIAS_ESPERA_LARGA, ESTADOS, fichasProveedor, gemelaDe, monto, recepcionCompatible, repartirSinFoto, textoErrorUnir, textoOtroPago, textoPagoDistinto, textoPagoSuelto, type ClaseComprobante,
  type ComprobanteCruce, type CruceAlDia, type EstadoRecepcion, type FichaProveedor, type PagoConFacturas, type PagoSinUnir, type TotalMoneda, type ParGemelas, type RecepcionCruce,
} from '../../shared/fe/cruce'
import type { Supplier } from '../../shared/types/database'
import { getEstadoSuelta } from '../../shared/api/feSueltas'
import { leerMarcasSinPapel } from '../proveedores/sinFacturaFisica'
import { useAngosto } from './useAngosto'
import { olvidarMemoriaSueltas, textoDeshacerCruce } from '../../shared/fe/sueltas'

const RECLASIFICAN = ['owner', 'contador']
const FACTURAS = ['factura', 'tiquete', 'factura_compra']
const VENTANAS_ANTES = [0, 3, 7, 15, 30, 45, 60]
const VENTANAS_DESPUES = [7, 15, 30, 45, 60, 90]
const MARGENES = [0.5, 1, 2, 3, 5]
const ENVUELVE = { minWidth: 0, overflowWrap: 'anywhere' as const }

const COLOR: Record<string, string> = { ok: 'var(--c-teal)', alerta: 'var(--c-laca)', info: 'var(--c-azul)', neutro: 'var(--c-gris)' }

export function Estado({ e }: { e: EstadoRecepcion }) {
  const i = ESTADOS[e]
  return <span data-estado={e} title={DETALLE_ESTADO[e]} style={{ color: COLOR[i.tono], fontWeight: 600, whiteSpace: 'nowrap' }}>{i.texto}</span>
}

const plata = (ts: readonly TotalMoneda[]) => (ts.length ? ts.map(t => monto(t.total, t.moneda)).join(' + ') : monto(0, 'CRC'))
const numeroFe = (c: ComprobanteCruce) => (c.consecutivo ? `fact ${c.consecutivo.replace(/^0+(?=.)/, '')}` : 'sin número')
const nombreFe = (c: ComprobanteCruce) => `${c.emisor_nombre ?? 'Emisor sin nombre'}${c.consecutivo ? ` · ${numeroFe(c)}` : ''}`
/** Filtro de la lista de abajo: las que no tienen foto pero sí su pago unido (no es un estado de la base). */
const CON_PAGO = '__con_pago'
/** 308: las de proveedores que se pagan sin factura física, sin pago unido (en plazo o no). */
const SIN_PAPEL = '__sin_papel'
const TONO_SIN_PAPEL = { rojo: 'var(--c-laca)', ambar: 'var(--c-oro-texto)', gris: 'var(--c-gris)' } as const

export default function InvCruceFe({ rol = '', verNuevo226 = false }: { rol?: string; verNuevo226?: boolean }) {
  const [cruce, setCruce] = useState<CruceAlDia | null>(null)
  const conc = cruce?.conc ?? null
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [filtro, setFiltro] = useState<string>('')
  const [resolviendo, setResolviendo] = useState<string | null>(null)   // la factura sin foto con sus opciones abiertas
  const [verEspera, setVerEspera] = useState(false)
  const [marcas, setMarcas] = useState<Map<string, number> | null>(null)   // 308; null = no se pudo leer
  const [provAbierto, setProvAbierto] = useState<string | null>(null)   // 308: el proveedor con su lista abierta
  const [sinUnir, setSinUnir] = useState<PagoSinUnir[] | null | undefined>(undefined)   // undefined = leyendo; null = no se pudo
  const [pagos, setPagos] = useState<Map<string, PagoConFacturas> | null | undefined>(undefined)   // undefined = leyendo; null = no se pudo
  const angosto = useAngosto()
  const listaRef = useRef<HTMLDivElement>(null)
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [locales, setLocales] = useState<{ id: string; name: string }[]>([])
  const [config, setConfig] = useState<ConfigCompras[]>([])
  const [vinculos, setVinculos] = useState<VinculoEmisor[]>([])
  const [avisosLoc, setAvisosLoc] = useState<AvisosLocal[]>([])
  const [exactasLoc, setExactasLoc] = useState<ExactasLocal[] | null>(null)   // 300; null = no se pudo leer
  const [servicios, setServicios] = useState<Servicios | null>(null)
  const [candidatos, setCandidatos] = useState<PagoCandidatos | null>(null)
  const [candError, setCandError] = useState<string | null>(null)
  const [cuentas, setCuentas] = useState<{ id: string; nombre: string }[]>([])
  const [gemelas, setGemelas] = useState<ParGemelas[]>([])   // 226
  const esOwner = rol === 'owner'
  // PASE-226 §9 (b): solo el owner con el interruptor prendido ve lo nuevo de pantalla (aunque alguien pase el prop)
  const nuevo226 = esOwner && verNuevo226
  const reclasifica = RECLASIFICAN.includes(rol)
  const veSaldos = VEN_SALDOS.includes(rol)   // 212 ronda 2 y cuenta corriente §2.4: el manager no ve saldos a favor

  const leerTodo = useCallback(async () => {
    const [c, s, l, k, v, a, sv, ct, pc, gm, ex, mk] = await Promise.all([
      getCruceAlDia(null), getSuppliers().catch(() => [] as Supplier[]), getLocalesCorreo().catch(() => []),
      getConfigCompras(), getVinculosEmisor(), getAvisosLocales(), getServicios(null), getCuentasActivas(),
      getPagoCandidatos(null),   // 211 ronda 2: «¿Es este el pago?»
      // hallazgo 372 (6-dic): «Saldos a favor» ya no se pide a la base (el saldo de la 216 cuenta mal; se rehace)
      // 226: si no se pueden leer, el cruce se muestra igual, sin «Cruzar las dos» (la base igual no deja elegirlas solas)
      // PASE-226 §9 (b): con el interruptor apagado ni se piden
      nuevo226 ? getGemelas(null).catch(() => ({ ok: false as const, error: '' }))
               : Promise.resolve({ ok: true as const, data: [] as ParGemelas[] }),
      getExactasLocales(),   // 300
      leerMarcasSinPapel(),   // 308
    ])
    return { c, s, l, k, v, a, sv, ct, pc, gm, ex, mk }
  }, [nuevo226])
  const aplicar = useCallback((r: Awaited<ReturnType<typeof leerTodo>>) => {
    if (!r.c.ok) { setError(r.c.error); return }
    setError(null); setMarcas(r.mk); setCruce(r.c.data); setSuppliers(r.s); setLocales(r.l.map(x => ({ id: x.id, name: x.name })))
    if (r.k.ok) setConfig(r.k.data)
    if (r.v.ok) setVinculos(r.v.data)
    if (r.a.ok) setAvisosLoc(r.a.data)
    setExactasLoc(r.ex.ok ? r.ex.data : null)
    // 211: si la lista de servicios no se puede leer, el cruce se muestra igual (sin la tarjeta)
    setServicios(r.sv.ok ? r.sv.data : null)
    setCandidatos(r.pc.ok ? r.pc.data : null)
    // ronda 3: si no se pueden leer los egresos parecidos se dice (no se calla)
    setCandError(r.pc.ok ? null : r.pc.error)
    if (r.ct.ok) setCuentas(r.ct.data)
    setGemelas(r.gm.ok ? r.gm.data : [])
  }, [])
  const cargar = useCallback(() => { void leerTodo().then(aplicar) }, [leerTodo, aplicar])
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
    if (!movs.length) return
    let vivo = true
    void getPagosConFacturas(movs).then(m => { if (vivo) setPagos(m) })
    return () => { vivo = false }
  }, [conPago])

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
    if (r.ok) { olvidarMemoriaSueltas(); cargar() }   // 288: el número de «Facturas sueltas» del Inicio se relee
  }
  // ronda 3: lo unido por «Sí» (vigente) → «Deshacer: no era este pago» (owner y contador; la base lo exige)
  const unidos = useMemo(() => new Set((candidatos?.unidos ?? []).map(u => u.id)), [candidatos])
  const deshacerPago = (c: ComprobanteCruce) => {
    if (!window.confirm(`¿El egreso de Caja unido a ${nombreFe(c)} NO era su pago?\n\nLa factura vuelve a «por banco» y el egreso vuelve a aparecer en «¿Es este el pago?». Queda con tu nombre, la hora y la nota.`)) return
    const nota = window.prompt('¿Por qué no era este pago? (obligatorio)')
    if (nota === null) return
    if (nota.trim().length < 3) { setAviso('Para deshacer hace falta una nota.'); return }
    void correr(c.id, () => deshacerPagoCandidato(c.id, nota.trim()), 'Listo: la factura vuelve a «por banco» y el egreso vuelve a ofrecerse.')
  }
  // 300: la unió la app y no era → se separan y no los vuelve a unir sola (la base lo recuerda)
  const separar = (c: ComprobanteCruce) => {
    const mov = c.pago_movimiento
    if (!mov) return
    if (!window.confirm(`¿El pago unido a ${nombreFe(c)} NO era el suyo?\n\nSe separan y la app no los vuelve a unir sola (a mano sí, en Caja → Pendientes). No cambia el pago. Queda con tu nombre y la hora.`)) return
    void correr(c.id, () => deshacerPagoGrupo(mov, 'No era este pago (Cruce de compras)'), 'Listo: quedaron separados.')
  }
  const elegir = (c: ComprobanteCruce, documentId: string, indice: number) => {
    if (!window.confirm(`¿La recepción elegida es la de ${nombreFe(c)}?\n\nQueda con tu nombre y la hora. No cambia la Caja ni la Bandeja.`)) return
    // 226: si era la pareja «exacta por confirmar», la base la guarda como «exacta» y lo dice
    void correr(c.id, async () => {
      const r = await resolverCruce(c.id, 'elegir', documentId, indice)
      return nuevo226 && r.ok && r.data.metodo === 'exacta' ? { ...r, mensaje: 'Listo: quedó cruzada (exacta, con tu toque).' } : r
    }, 'Listo: quedó cruzada a mano.')
  }
  // 226 (D-G21-1): pedido repetido → las dos juntas, con la recepción exacta de cada una
  const cruzarDos = (c: ComprobanteCruce, otra: ComprobanteCruce | undefined, par: ParGemelas) => {
    const nombreOtra = otra ? nombreFe(otra) : 'su gemela'
    if (!window.confirm(`¿Cruzar ${nombreFe(c)} y ${nombreOtra}, cada una con su recepción exacta?\n\nSon un pedido repetido (mismo total y mismas líneas): se cruzan las dos juntas o ninguna. Queda con tu nombre y la hora. No cambia la Caja ni la Bandeja.`)) return
    void correr(c.id, () => cruzarGemelas(par), 'Listo: las dos quedaron cruzadas (pedido repetido).')
  }
  const descartar = (c: ComprobanteCruce) => {
    const nota = window.prompt(`¿Por qué ${nombreFe(c)} no tiene recepción? (obligatorio; p. ej. «el proveedor la anuló por teléfono»)`)
    if (nota === null) return
    if (!nota.trim()) { setAviso('Para descartar hace falta una nota.'); return }
    void correr(c.id, () => resolverCruce(c.id, 'descartar', null, 0, nota.trim()), 'Listo: quedó descartada, con la nota.')
  }
  const deshacer = (c: ComprobanteCruce) => {
    if (!window.confirm('¿Deshacer la decisión a mano? Vuelve al cruce automático (la decisión vieja queda registrada).')) return
    // 288: si vuelve a «Facturas sueltas», el aviso lo dice (si no se puede saber, el texto de siempre)
    void correr(c.id, async () => {
      const r = await deshacerCruce(c.id)
      if (!r.ok) return r
      const e = await getEstadoSuelta(c.id).catch(() => null)
      return { ...r, mensaje: textoDeshacerCruce(e && e.ok ? e.data : null) }
    }, textoDeshacerCruce(null))
  }
  const reclasificarA = (c: ComprobanteCruce, valor: string) => {
    if (!valor) return
    const [clase, destino] = valor.split('|') as [ClaseComprobante, string | undefined]
    const que = clase === 'otro_local' ? `al local ${locNombre.get(destino ?? '') ?? destino}` : `como «${CLASES[clase]}»`
    const fuera = clase === 'otra_empresa' || clase === 'personal'
    if (!window.confirm(`¿Reclasificar ${nombreFe(c)} ${que}?${fuera ? '\n\nSale del P&L y del cruce. No se borra: queda con tu nombre y la hora, y se puede volver.' : ''}`)) return
    void correr(c.id, () => reclasificar(c.id, clase, destino ?? null), 'Listo: reclasificada.')
  }

  if (!conc && !error) return <div style={{ padding: '2rem', textAlign: 'center', opacity: 0.5 }}>Cargando…</div>
  if (error) return <div className="tips-error" style={{ margin: '0.75rem 0' }}><span>{error}</span></div>
  if (!conc) return null

  const cuenta = (e: string) => facturas.filter(c => c.estado === e).length
  const paraRevisar = facturas.filter(c => c.estado === 'para_revisar')
  // 216 (D2): misma plata y a 3 días o menos, sin otra que calce así: se confirma con un toque («Es esta recepción»)
  const exactas = facturas.filter(c => c.estado === 'exacta_por_confirmar')
  const idsConPago = new Set(conPago.map(c => c.id))
  const idsSinPago = new Set(sinPago.map(c => c.id)), idsSinPapel = new Set([...sinPago, ...enPlazo].map(c => c.id))
  const grupos = agruparPorEmisor(faltan)
  const esperaLarga = enEspera.filter(c => (diasDesde(c.fecha_emision, conc.hoy) ?? 0) > DIAS_ESPERA_LARGA).length
  const distintos = facturas.filter(c => c.estado === 'montos_distintos')
  const recepcionesLibres = (c: ComprobanteCruce) => conc.recepciones.filter(r => !r.comprobante_id
    && (r.estado === 'falta_fe' || r.estado === 'falta_fe_vencida') && (r.location_id === null || r.location_id === c.location_id)
    && recepcionCompatible(c, r))   // 226 (I10): misma moneda y mismo emisor (o sin cédula leída)
  const porId = new Map(conc.comprobantes.map(x => [x.id, x]))
  // 300: posibles pagos repetidos y pagos que la app soltó, aunque ya estén pagados (en Caja → Pendientes no se verían)
  const repetidos = [...(cruce?.exactas?.values() ?? [])].filter(p => p.tipo === 'ya_unida' && p.otro)
  const soltadas = [...(cruce?.soltadas.values() ?? [])]
  const deQuien = (comprobante: string) => { const f = porId.get(comprobante); return f ? nombreFe(f) : 'Factura electrónica' }
  const visibles = (conc.comprobantes).filter(c => !filtro || (filtro === '__notas' ? notaPorResolver(c) : filtro === CON_PAGO ? idsConPago.has(c.id)
    : filtro === SIN_PAPEL ? idsSinPapel.has(c.id) : c.estado === filtro && !idsConPago.has(c.id) && !idsSinPapel.has(c.id)))
  const decideNotas = DECIDEN_NOTAS.includes(rol)   // 212 (D8)
  const notasPend = conc.comprobantes.filter(notaPorResolver).length
  const multilocal = new Set(conc.comprobantes.map(c => c.location_id)).size > 1

  // lo que se puede decidir de una factura sin cruzar: sus recepciones posibles, elegir otra o descartarla
  const opciones = (c: ComprobanteCruce) => (
    <>
      {(() => {
        // 226 (D-G21-1): pedido repetido con su gemela → «Cruzar las dos»; su recepción exacta no se elige sola
        const g = nuevo226 ? gemelaDe(gemelas, c.id) : null
        const otra = g ? porId.get(g.otra.id) : undefined
        return (
          <>
            {g && (
              <div data-gemelas={c.id} style={{ fontSize: '0.8rem', margin: '0.25rem 0', display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
                <span style={ENVUELVE}>Pedido repetido: es igual a {otra ? nombreFe(otra) : 'otra factura'}{otra?.fecha_emision ? ` del ${otra.fecha_emision}` : ''} (mismo
                  total y mismas líneas). Cada una tiene su recepción exacta: se cruzan las dos juntas.</span>
                <button className="tips-btn-ghost" disabled={!!ocupado} onClick={() => cruzarDos(c, otra, g.par)}>Cruzar las dos</button>
              </div>
            )}
            {c.candidatos.map(k => {
              const deLaPareja = g !== null && k.document_id === g.propia.document_id && k.indice === g.propia.indice
              return (
                <div key={`${k.document_id}|${k.indice}`} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', fontSize: '0.8rem', flexWrap: 'wrap' }}>
                  <span>Recepción del {k.fecha ?? '—'} · {monto(k.total, c.moneda)}{k.diferencia ? ` (dif. ${monto(k.diferencia, c.moneda)})` : ''}
                    {k.exacta ? ' · exacta' : ''}{k.por_pago ? ' · por monto del pago' : ''}{k.clave_parecida ? ' · su clave se parece a la de esta factura' : ''}</span>
                  {deLaPareja
                    ? <span style={{ color: 'var(--c-gris)' }}>· va con «Cruzar las dos»</span>
                    : <button className="tips-btn-ghost" disabled={!!ocupado} onClick={() => elegir(c, k.document_id, k.indice)}>Es esta recepción</button>}
                </div>
              )
            })}
          </>
        )
      })()}
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.4rem' }}>
        {c.candidatos.length === 0 && recepcionesLibres(c).length > 0 && (
          <select aria-label={`Elegir recepción para ${nombreFe(c)}`} defaultValue="" disabled={!!ocupado}
            onChange={e => { const [d, i] = e.target.value.split('|'); if (d) elegir(c, d, Number(i)) }}>
            <option value="">Elegir una recepción sin FE…</option>
            {recepcionesLibres(c).map(r => (
              <option key={`${r.document_id}|${r.indice}`} value={`${r.document_id}|${r.indice}`}>
                {r.fecha} · {r.proveedor ?? 'sin nombre'} · {monto(r.total, r.moneda)}
              </option>
            ))}
          </select>
        )}
        <button className="tips-btn-ghost" disabled={!!ocupado} onClick={() => descartar(c)}>Descartar…</button>
      </div>
    </>
  )
  const botonOpciones = (c: ComprobanteCruce, texto: 'Resolver' | 'Opciones') => (
    <button className="tips-btn-ghost" aria-expanded={resolviendo === c.id} aria-label={`${texto} ${nombreFe(c)}`} disabled={!!ocupado}
      onClick={() => setResolviendo(id => (id === c.id ? null : c.id))}>{resolviendo === c.id ? 'Cerrar' : texto}</button>
  )
  const verConPago = () => {
    setFiltro(CON_PAGO)
    requestAnimationFrame(() => listaRef.current?.scrollIntoView?.({ block: 'start' }))
  }

  // una factura sin foto, en una línea. Las vencidas, con «Resolver»; las que siguen en plazo (`conEmisor`), solo para mirar
  const filaSinFoto = (c: ComprobanteCruce, como: 'resolver' | 'espera' | 'sin-papel') => {
    const conEmisor = como === 'espera', soloVer = como !== 'resolver'   // sin papel: solo se ve; nada la saca de la vista sin un pago
    const dias = diasDesde(c.fecha_emision, conc.hoy)
    return (
      <div key={c.id} data-comprobante={c.id} style={{ fontSize: '0.85rem', marginTop: '0.3rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
          <span style={ENVUELVE}>{conEmisor ? <><strong>{c.emisor_nombre ?? 'Emisor sin nombre'}</strong> · </> : null}{numeroFe(c)} · {monto(c.esperado ?? c.total, c.moneda)} · {c.fecha_emision ?? 'sin fecha'}
            {soloVer && dias !== null ? ` · ${dias} ${dias === 1 ? 'día' : 'días'}` : ''}
            {multilocal && c.location_id ? ` · ${locNombre.get(c.location_id) ?? c.location_id}` : ''}{c.motivo ? ` · ${c.motivo}` : ''}
            {c.pago_via === 'grupo' ? ` · pago unido: ${c.pago_estado ?? 'sin estado'}` : ''}</span>
          {soloVer ? null : botonOpciones(c, 'Resolver')}
        </div>
        {!soloVer && resolviendo === c.id && opciones(c)}
      </div>
    )
  }
  const numeros = (
    <div className="vt-kpi-grid" style={{ margin: '1rem 0' }}>
      <div className="vt-kpi"><div className="vt-kpi-label">Conciliadas</div><div className="vt-kpi-val">{cuenta('conciliada')}</div></div>
      <div className={`vt-kpi${paraRevisar.length ? ' red' : ''}`}><div className="vt-kpi-label">Para revisar</div><div className="vt-kpi-val">{paraRevisar.length}</div></div>
      <div className={`vt-kpi${faltan.length ? ' red' : ''}`}><div className="vt-kpi-label">{pagosLeidos ? 'Sin foto ni pago, vencidas' : 'Sin foto, vencidas'}</div><div className="vt-kpi-val">{faltan.length}</div></div>
      <div className={`vt-kpi${distintos.length ? ' red' : ''}`}><div className="vt-kpi-label">Montos distintos</div><div className="vt-kpi-val">{distintos.length}</div></div>
    </div>
  )
  // 308: de proveedores que se pagan sin factura física. Lo que falta es el pago, no la foto
  const sinPapel = (
    <>
      {marcas === null && (
        <div data-bloque="marcas-sin-leer" role="alert" className="tips-error" style={{ margin: '0.75rem 0' }}>
          <span>No se pudo leer qué proveedores se pagan sin factura física. Sus facturas salen con las demás, como si faltara la foto. Tocá «Actualizar» para probar de nuevo.</span>
        </div>
      )}
      {sinPapelProv.length > 0 && (
        <div data-bloque="sin-papel" style={{ border: sinPapelProv[0].tono === 'gris' ? '1px solid var(--c-linea)' : `2px solid ${TONO_SIN_PAPEL[sinPapelProv[0].tono]}`, borderRadius: 8, padding: '0.6rem 1rem', margin: '1rem 0' }}>
          <div style={{ fontWeight: 600, ...ENVUELVE }}>Se pagan sin factura física: falta unir su pago</div>
          {sinPapelProv.map(g => {
            const abierto = provAbierto === g.supplier_id, n = g.facturas.length, plazo = marcas?.get(g.supplier_id)
            const hechos = g.pagosSinUnir, porPagar = g.porPagarSinUnir ?? 0
            return (
              <div key={g.supplier_id} data-sin-papel={g.supplier_id} data-tono={g.tono} style={{ borderTop: '1px solid var(--c-linea)', padding: '0.4rem 0' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                  <span style={{ fontSize: '0.85rem', ...ENVUELVE }}><strong>{g.nombre}</strong> · {n} {n === 1 ? 'factura' : 'facturas'} sin pago unido
                    {g.totales.length > 0 && ` · ${plata(g.totales)}`}{g.sinMonto > 0 && ` · ${g.sinMonto} sin monto`}</span>
                  <button className="tips-btn-ghost" style={{ flexShrink: 0 }} aria-expanded={abierto} aria-label={`${abierto ? 'Ocultar' : 'Ver'} las de ${g.nombre}`}
                    onClick={() => setProvAbierto(abierto ? null : g.supplier_id)}>{abierto ? 'Ocultar' : 'Ver'}</button>
                </div>
                <div style={{ fontSize: '0.8rem', color: TONO_SIN_PAPEL[g.tono], ...ENVUELVE }}>
                  {g.vencidas === 0 ? `Todavía en plazo (${plazo} días).` : <>
                    {g.vencidas} {g.vencidas === 1 ? 'pasó' : 'pasaron'} el plazo de {plazo} días.{' '}
                    {leyendoPagos ? 'Leyendo sus pagos en Caja…' : hechos === null ? '⚠ No se pudieron leer los pagos a este proveedor.' : <>
                      <span data-sumas>Vencido {plata(g.vencido)} · pagos sin unir {plata(g.pagado)}. </span>
                      {hechos === 0 ? <strong>⚠ No hay ningún pago desde entonces. </strong> : <strong>
                        {g.sinCubrir > 0 && `⚠ No alcanzan para ${g.sinCubrir === g.vencidas ? 'ninguna' : `${g.sinCubrir} de las ${g.vencidas}`}. `}
                        Hay {hechos} {hechos === 1 ? 'pago' : 'pagos'} sin unir a sus facturas. </strong>}
                      {hechos > 0 && 'La app no sabe cuáles cubren. Uno ya pagado todavía no se puede unir a varias facturas desde la app. '}
                      {porPagar > 0 && <>Además, {porPagar} por pagar sin unir: si cubren varias facturas, se unen en <Link to="/caja?vista=pendientes">Caja → Pendientes</Link>.</>}
                    </>}
                  </>}
                </div>
                {abierto && g.facturas.map(c => filaSinFoto(c, 'sin-papel'))}
              </div>
            )
          })}
        </div>
      )}
    </>
  )
  const que = pagosLeidos ? 'sin foto ni pago' : 'sin foto'
  const sinFotoNiPago = (
    <>
      {!pagosLeidos && (
        <div data-bloque="pagos-sin-leer" role="alert" className="tips-error" style={{ margin: '0.75rem 0' }}>
          <span>No se pudieron leer los pagos unidos. Abajo salen todas las facturas sin foto, también las que quizá ya se pagaron. Tocá «Actualizar» para probar de nuevo.</span>
        </div>
      )}
      {faltan.length + enEspera.length > 0 && (
        <div data-bloque="sin-foto-ni-pago" style={{ border: faltan.length ? '2px solid var(--c-laca)' : '1px solid var(--c-linea)', borderRadius: 8, padding: '0.75rem 1rem', margin: '1rem 0' }}>
          {faltan.length > 0 && (
            <>
              <div style={{ color: 'var(--c-laca)', fontWeight: 600, ...ENVUELVE }}>⚠ {faltan.length} {faltan.length === 1 ? 'factura' : 'facturas'} {que} hace más de 30 días: ¿llegó el producto?</div>
              <p style={{ fontSize: '0.78rem', color: 'var(--c-gris)', margin: '0.2rem 0 0.4rem' }}>
                Son 30 días desde la factura, o el plazo propio que tenga el proveedor en su ficha.
              </p>
            </>
          )}
          {enEspera.length > 0 && (
            <div data-renglon="en-espera" style={{ borderTop: faltan.length ? '1px solid var(--c-linea)' : undefined, padding: '0.4rem 0' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                <span style={{ fontSize: '0.85rem', ...ENVUELVE }}><strong>Todavía en plazo, {que}: {enEspera.length}</strong>{esperaLarga > 0 ? ` · ${esperaLarga} con más de ${DIAS_ESPERA_LARGA} días` : ''}</span>
                <button className="tips-btn-ghost" style={{ flexShrink: 0 }} aria-expanded={verEspera} onClick={() => setVerEspera(v => !v)}>{verEspera ? 'Ocultar' : `Ver las ${enEspera.length}`}</button>
              </div>
              {verEspera && <div data-lista="en-espera">
                <p style={{ fontSize: '0.78rem', color: 'var(--c-gris)', margin: '0.2rem 0' }}>La más vieja primero. Se cruzan solas cuando llega su foto o su pago; si se vence el plazo, pasan abajo.</p>
                {enEspera.map(c => filaSinFoto(c, 'espera'))}
              </div>}
            </div>
          )}
          {grupos.length > 0 && (
            <p style={{ fontSize: '0.78rem', color: 'var(--c-gris)', margin: '0 0 0.4rem', paddingTop: '0.4rem', borderTop: '1px solid var(--c-linea)' }}>
              {grupos.length === 1 ? 'Vencidas, de 1 proveedor.' : `Vencidas, de ${grupos.length} proveedores; primero los que tienen menos, para que una lista larga no tape a las demás.`}
            </p>
          )}
          {grupos.map(g => (
            <div key={g.clave} data-emisor={g.clave} style={{ borderTop: '1px solid var(--c-linea)', padding: '0.4rem 0' }}>
              <strong style={ENVUELVE}>{g.nombre} ({g.facturas.length})</strong>
              {g.facturas.map(c => filaSinFoto(c, 'resolver'))}
            </div>
          ))}
        </div>
      )}
    </>
  )

  return (
    <div className="vt-section">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
        <div className="vt-sl" style={{ margin: 0 }}>🔗 Cruce de compras · factura electrónica ↔ Bandeja ↔ pago</div>
        <button className="vt-range-btn" onClick={cargar} disabled={!!ocupado}>Actualizar</button>
      </div>
      <p style={{ fontSize: '0.78rem', color: 'var(--c-gris)', margin: '0.4rem 0 0' }}>
        Últimos 120 días. Se cruza solo; acá se deciden los casos dudosos. Nada de esta pantalla paga ni cambia la Caja.
      </p>
      {aviso && <div className="tips-error" role="status" style={{ margin: '0.75rem 0' }}><span>{aviso}</span></div>}

      {/* 27-dic: en el celular, lo que falta va antes que los números */}
      {angosto ? <>{sinPapel}{sinFotoNiPago}{numeros}</> : <>{numeros}{sinPapel}{sinFotoNiPago}</>}
      {conPago.length > 0 && (
        <p data-bloque="con-pago-unido" style={{ fontSize: '0.85rem', margin: '0 0 1rem' }}>
          ✓ Con pago unido: {conPago.length} {conPago.length === 1 ? 'factura' : 'facturas'} sin foto, con su pago ya unido en Caja (pagado o pendiente). No hay nada que decidir.{' '}
          <button className="tips-btn-ghost" onClick={() => verConPago()}>Ver con pago unido</button>
        </p>
      )}

      {servicios && (
        <ServiciosPorConfirmar servicios={servicios} candidatos={candidatos} candError={candError} confirma={reclasifica} cuentas={cuentas} locNombre={locNombre}
          multilocal={locales.length > 1} ocupado={!!ocupado} correr={correr} />
      )}

      {/* ── 212: notas por resolver. «Saldos a favor» (216) retirados (hallazgo 372); en su lugar, la cuenta corriente ── */}
      <NotasPorResolver conc={conc} rol={rol} ocupado={!!ocupado} correr={correr} setAviso={setAviso} />
      {/* Cuenta corriente (PR 2, mig 235): «Proveedores que nos deben», en el lugar de la tarjeta vieja. Owner y contador. */}
      {veSaldos && <InvCuentaCorriente rol={rol} />}

      {/* ── Avisos ── */}
      {avisos.activos ? (
        avisos.faltaFeVencida.length > 0 && (
          <div data-bloque="avisos" style={{ border: '1px solid var(--c-laca-borde)', borderRadius: 8, padding: '0.75rem 1rem', margin: '0 0 1rem' }}>
            <div className="vt-sl" style={{ marginTop: 0 }}>Avisos</div>
            {avisos.faltaFeVencida.map(r => (
              <div key={`f${r.document_id}|${r.indice}`} style={ENVUELVE}>⚠ <strong>Falta la FE</strong>: {r.proveedor ?? 'Proveedor sin nombre'} · {monto(r.total, r.moneda)} · recibida {r.fecha} (día {r.dias} de {r.dias_limite}) — pedírsela al proveedor</div>
            ))}
          </div>
        )
      ) : (
        <p data-bloque="avisos-apagados" style={{ fontSize: '0.8rem', color: 'var(--c-gris)' }}>
          Los avisos de compras están apagados para el manager de tu local (los enciende el owner). La lista de abajo igual se ve.
        </p>
      )}

      {cruce?.errorUnir && <p data-error-unir={cruce.errorUnir} role="status" style={{ fontSize: '0.75rem', color: 'var(--c-gris)' }}>{textoErrorUnir(cruce.errorUnir)}</p>}
      {/* ── 300: pagos por revisar ── */}
      {(repetidos.length + soltadas.length) > 0 && (
        <div data-bloque="pagos-por-revisar" style={{ border: '1px solid var(--c-laca-borde)', borderRadius: 8, padding: '0.75rem 1rem', margin: '0 0 1rem' }}>
          <div className="vt-sl" style={{ marginTop: 0 }}>Pagos por revisar</div>
          {repetidos.map(p => (
            <div key={`r${p.movimiento}`} style={ENVUELVE}>⚠ <strong>{deQuien(p.comprobante)}</strong> · pago de {monto(p.monto, p.moneda)}{p.fecha_pago ? ` del ${p.fecha_pago}` : ''}. {textoOtroPago('ya_unida', p.n_pagos, p.otro!)}</div>
          ))}
          {soltadas.map(x => <div key={`s${x.movimiento}`} style={ENVUELVE}><strong>{deQuien(x.comprobante)}</strong> · {textoPagoSuelto(x)}</div>)}
        </div>
      )}

      {/* ── Para revisar ── */}
      {(exactas.length > 0 || paraRevisar.length > 0) && <div className="vt-sl">Para decidir</div>}
      {[...exactas, ...paraRevisar].map(c => (
        <div key={c.id} data-comprobante={c.id} className="cd-prov-card" style={{ padding: '0.75rem 1rem', marginBottom: '0.75rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
            <strong style={ENVUELVE}>{nombreFe(c)}</strong>
            <span>{monto(c.esperado ?? c.total, c.moneda)} · {c.fecha_emision}{multilocal && c.location_id ? ` · ${locNombre.get(c.location_id) ?? c.location_id}` : ''}</span>
          </div>
          <div style={{ fontSize: '0.8rem', margin: '0.25rem 0' }}><Estado e={c.estado} />{c.motivo ? <> · <span style={ENVUELVE}>{c.motivo}</span></> : null}</div>
          {opciones(c)}
        </div>
      ))}

      {distintos.length > 0 && (
        <>
          <div className="vt-sl">Montos distintos (revisar antes de pagar)</div>
          <div className="vt-tbl-wrap"><table className="vt-tbl">
            <thead><tr><th>Factura</th><th className="r">FE</th><th className="r">Foto</th><th className="r">Diferencia</th><th>Pago</th></tr></thead>
            <tbody>{distintos.map(c => (
              <tr key={c.id}><td style={ENVUELVE}>{nombreFe(c)}</td><td className="r">{monto(c.esperado, c.moneda)}</td>
                <td className="r">{monto(c.total_recepcion, c.moneda)}</td><td className="r">{monto(c.diferencia, c.moneda)}</td>
                <td>{c.pago_estado ?? '—'}</td></tr>
            ))}</tbody>
          </table></div>
        </>
      )}

      {/* ── Todas ── */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', scrollMarginTop: 72 }} ref={listaRef}>
        <div className="vt-sl">Facturas electrónicas</div>
        <select aria-label="Filtrar por estado" value={filtro} onChange={e => setFiltro(e.target.value)}>
          <option value="">Todos los estados</option>
          <option value="__notas">Notas por resolver ({notasPend})</option>
          <option value={CON_PAGO}>Con pago unido, sin foto ({conPago.length})</option>
          <option value={SIN_PAPEL}>Sin factura física, sin pago ({idsSinPapel.size})</option>
          {(Object.keys(ESTADOS) as EstadoRecepcion[]).filter(e => !['falta_fe', 'falta_fe_vencida', 'recibo_sin_fe', 'fe_historica', 'anterior_al_corte'].includes(e))
            .map(e => <option key={e} value={e}>{ESTADOS[e].texto}</option>)}
        </select>
      </div>
      {visibles.length === 0 ? <p style={{ opacity: 0.7 }}>No hay facturas electrónicas en este período.</p> : (
        <div className="vt-tbl-wrap"><table className="vt-tbl">
          <thead><tr><th>Emisión</th><th>Factura</th>{multilocal && <th>Local</th>}<th className="r">Total</th><th>Estado</th><th>Pago</th><th>Acción</th></tr></thead>
          <tbody>{visibles.map(c => (
            <tr key={c.id} data-comprobante={c.id}>
              <td>{c.fecha_emision ?? '—'}</td>
              <td style={ENVUELVE}>{nombreFe(c)}{c.tipo !== 'factura' ? ` (${c.tipo.replace('_', ' ')})` : ''}{c.clase !== 'normal' ? ` · ${CLASES[c.clase]}` : ''}
                {/* 212: la factura con sus notas · la nota con la factura que corrige */}
                {resumenNotasFactura(c) && FACTURAS.includes(c.tipo) && <div data-resumen-notas style={{ fontSize: '0.75rem', color: 'var(--c-gris)' }}>{resumenNotasFactura(c)}</div>}
                {textoNota(c) && <div data-texto-nota style={{ fontSize: '0.75rem', color: 'var(--c-gris)' }}>{textoNota(c)}</div>}
              </td>
              {multilocal && <td>{c.location_id ? (locNombre.get(c.location_id) ?? c.location_id) : 'Sin local'}</td>}
              <td className="r">{monto(c.esperado ?? c.total, c.moneda)}</td>
              <td>{idsConPago.has(c.id)
                ? <span data-estado="con_pago_unido" title="No tiene foto, pero su pago ya está unido en Caja: no hay nada que decidir." style={{ color: COLOR.ok, fontWeight: 600 }}>✓ Con pago unido · sin foto</span>
                : idsSinPapel.has(c.id)
                  ? <span data-estado="sin_papel" style={{ color: idsSinPago.has(c.id) ? COLOR.alerta : COLOR.neutro, fontWeight: 600 }}>Sin factura física · {idsSinPago.has(c.id) ? 'sin pago unido, pasado su plazo' : 'en plazo de pago'}</span>
                  : <Estado e={c.estado} />}{c.metodo === 'manual' ? ' · a mano' : c.metodo === 'exacta' ? ' · exacta' : ''}
                {/* 273: la foto no trae total o lo leyó mal: cruzó por el monto del pago que cargó el cajero */}
                {c.monto_fuente === 'pago' ? ' · por monto del pago' : ''}
                {/* 273 ronda 2: la foto SÍ trae un total legible que no calza con la factura: no es una conciliada limpia */}
                {c.estado === 'conciliada' && c.revisar_foto ? <span style={{ color: COLOR.alerta }}> · revisar foto</span> : ''}</td>
              <td>{c.pago_via === 'grupo' ? (c.pago_movimiento && cruce?.app.has(c.pago_movimiento) ? `${c.pago_estado ?? '—'} · la unió la app` : `en grupo (${c.pago_estado ?? '—'})`) : c.pago_via === 'banco' ? 'por banco (fuera de Caja)' : (c.pago_estado ?? '—')}
                {idsConPago.has(c.id) && pagos !== undefined && (t => (t ? <div data-pago-distinto style={{ fontSize: '0.75rem', color: t.startsWith('⚠') ? COLOR.alerta : COLOR.neutro }}>{t}</div> : null))(textoPagoDistinto(c, pagos, porId))}</td>
              <td>
                <div style={{ display: 'flex', gap: '0.3rem', flexWrap: 'wrap' }}>
                  {decideNotas && (c.tipo === 'nota_credito' || c.tipo === 'nota_debito') && (
                    <BotonDeshacer nota={c} ocupado={!!ocupado} correr={correr} setAviso={setAviso} />
                  )}
                  {(c.metodo === 'manual' || c.estado === 'descartada') && (
                    <button className="tips-btn-ghost" disabled={!!ocupado} onClick={() => deshacer(c)}>Deshacer</button>
                  )}
                  {/* 27-dic: salió de lo pendiente, pero se le puede poner la foto o descartarla igual que antes */}
                  {idsConPago.has(c.id) && botonOpciones(c, 'Opciones')}
                  {reclasifica && unidos.has(c.id) && c.pago_via === 'grupo' && (
                    <button className="tips-btn-ghost" disabled={!!ocupado} onClick={() => deshacerPago(c)}>Deshacer: no era este pago</button>
                  )}
                  {c.pago_via === 'grupo' && c.pago_movimiento && cruce?.app.has(c.pago_movimiento) && (
                    <button className="tips-btn-ghost" disabled={!!ocupado} onClick={() => separar(c)}>No era este pago</button>
                  )}
                  {reclasifica && (
                    <select aria-label={`Reclasificar ${nombreFe(c)}`} value="" disabled={!!ocupado} onChange={e => reclasificarA(c, e.target.value)}>
                      <option value="">Reclasificar…</option>
                      {locales.filter(l => l.id !== c.location_id).map(l => <option key={l.id} value={`otro_local|${l.id}`}>Otro local: {l.name}</option>)}
                      {c.clase !== 'otra_empresa' && <option value="otra_empresa">Otra empresa (sale del P&L)</option>}
                      {c.clase !== 'personal' && <option value="personal">Personal (sale del P&L)</option>}
                      {c.clase !== 'normal' && <option value="normal">Volver: de su local</option>}
                    </select>
                  )}
                </div>
                {idsConPago.has(c.id) && resolviendo === c.id && opciones(c)}
              </td>
            </tr>
          ))}</tbody>
        </table></div>
      )}

      <RecepcionesSinFe recepciones={conc.recepciones} />
      {esOwner && <InvEmisoresSinProveedor suppliers={suppliers} onCambio={cargar} />}
      <Fichas fichas={fichas} esOwner={esOwner} suppliers={suppliers} supNombre={supNombre} vinculos={vinculos}
        config={config} locales={locales} ocupado={!!ocupado} correr={correr} />
      {esOwner && (
        <>
          <div className="vt-sl">Avisos al manager</div>
          <p style={{ fontSize: '0.78rem', color: 'var(--c-gris)' }}>Arrancan apagados: hasta que los enciendas, solo el contador y vos ven los avisos.</p>
          {locales.map(l => {
            const on = avisosLoc.find(a => a.location_id === l.id)?.avisos_manager ?? false
            return (
              <label key={l.id} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', fontSize: '0.85rem' }}>
                <input type="checkbox" checked={on} disabled={!!ocupado}
                  onChange={e => void correr(`av${l.id}`, () => setAvisosManager(l.id, e.target.checked), e.target.checked ? `Avisos encendidos para el manager de ${l.name}.` : `Avisos apagados para el manager de ${l.name}.`)} />
                {l.name}
              </label>
            )
          })}
          {exactasLoc && <>
            <div className="vt-sl">Pagos con su factura exacta</div>
            <p style={{ fontSize: '0.78rem', color: 'var(--c-gris)' }}>Prendido: la app une sola cada pago con su factura electrónica cuando calzan exacto. Apagado: se confirman a mano en Caja → Pendientes.</p>
            {locales.map(l => (
              <label key={l.id} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', fontSize: '0.85rem' }}>
                <input type="checkbox" aria-label={`Unir solos los pagos exactos de ${l.name}`} disabled={!!ocupado}
                  checked={exactasLoc.find(a => a.location_id === l.id)?.exactas_solas ?? true}
                  onChange={e => void correr(`ex${l.id}`, () => setExactasSolas(l.id, e.target.checked), e.target.checked ? `Listo: en ${l.name} la app une solos los pagos exactos.` : `Listo: en ${l.name} los pagos exactos se confirman a mano.`)} />
                {l.name}
              </label>
            ))}
          </>}
        </>
      )}
    </div>
  )
}

const SIN_FE: EstadoRecepcion[] = ['falta_fe', 'falta_fe_vencida', 'recibo_sin_fe', 'fe_historica', 'anterior_al_corte']
function RecepcionesSinFe({ recepciones }: { recepciones: RecepcionCruce[] }) {
  const sin = recepciones.filter(r => SIN_FE.includes(r.estado))
  if (!sin.length) return null
  return (
    <>
      <div className="vt-sl">Recepciones de la Bandeja sin factura electrónica</div>
      <div className="vt-tbl-wrap"><table className="vt-tbl">
        <thead><tr><th>Recibida</th><th>Proveedor</th><th className="r">Total</th><th>Estado</th></tr></thead>
        <tbody>{sin.map(r => (
          <tr key={`${r.document_id}|${r.indice}`}>
            <td>{r.fecha ?? '—'}</td><td style={ENVUELVE}>{r.proveedor ?? '—'}
              {r.cedula_leida_distinta && <div data-cedula-leida-distinta style={{ fontSize: '0.7rem', color: 'var(--c-gris)' }}>La foto leyó otra cédula: revisar</div>}</td>
            <td className="r">{monto(r.total, r.moneda)}</td>
            <td><Estado e={r.estado} />{(r.estado === 'falta_fe' || r.estado === 'falta_fe_vencida') && r.dias !== null ? ` (día ${r.dias} de ${r.dias_limite})` : ''}
              {r.estado === 'fe_historica' && (r.historica
                ? <div data-bloque="fe-historica" style={{ fontSize: '0.75rem', color: 'var(--c-gris)', ...ENVUELVE }}>
                    {r.historica.emisor_nombre ?? 'Emisor sin nombre'} · {r.historica.fecha ?? '—'}{r.historica.consecutivo ? ` · fact ${r.historica.consecutivo.replace(/^0+(?=.)/, '')}` : ''} · {monto(r.historica.total, r.historica.moneda)}
                  </div>
                : r.historicas_posibles > 1 ? ` (${r.historicas_posibles} posibles)` : null)}</td>
          </tr>
        ))}</tbody>
      </table></div>
    </>
  )
}

interface PropsFichas {
  fichas: FichaProveedor[]
  esOwner: boolean
  suppliers: Supplier[]
  supNombre: Map<string, string>
  vinculos: VinculoEmisor[]
  config: ConfigCompras[]
  locales: { id: string; name: string }[]
  ocupado: boolean
  correr: (clave: string, accion: () => Promise<{ ok: boolean; error?: string }>, listo: string) => Promise<void>
}

const CUANDO: Record<string, string> = { antes: 'antes de entregar', despues: 'después de entregar', mismo_dia: 'el mismo día' }

function Fichas({ fichas, esOwner, suppliers, supNombre, vinculos, config, locales, ocupado, correr }: PropsFichas) {
  const [local, setLocal] = useState<string>('')
  const loc = local || locales[0]?.id || ''
  if (!fichas.length) return null
  const cfgDe = (sup: string | null) => (sup ? config.find(c => c.supplier_id === sup && c.location_id === loc) : undefined)
  const guardar = (sup: string, cambio: Partial<ConfigCompras>) => {
    const prev = cfgDe(sup)
    const fila: ConfigCompras = {
      supplier_id: sup, location_id: loc, emite_fe: prev?.emite_fe ?? null, ventana_antes: prev?.ventana_antes ?? null,
      ventana_despues: prev?.ventana_despues ?? null, margen_pct: prev?.margen_pct ?? null, margen_min: prev?.margen_min ?? null, ...cambio,
    }
    void correr(`cfg${sup}`, () => guardarConfigCompras(fila), 'Listo: ficha guardada.')
  }
  const opciones = (valores: number[], actual: number | null | undefined, sufijo: string, porDefecto: number) => (
    <>
      <option value="">Lo de siempre ({porDefecto}{sufijo})</option>
      {valores.map(v => <option key={v} value={v}>{String(v).replace('.', ',')}{sufijo}</option>)}
      {actual != null && !valores.includes(actual) && <option value={actual}>{actual}{sufijo}</option>}
    </>
  )
  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
        <div className="vt-sl">Ficha de proveedores (automática{esOwner ? ': la corregís vos' : ''})</div>
        {esOwner && locales.length > 1 && (
          <select aria-label="Local de la ficha" value={loc} onChange={e => setLocal(e.target.value)}>
            {locales.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        )}
      </div>
      <div className="vt-tbl-wrap"><table className="vt-tbl">
        <thead><tr><th>Emisor / proveedor</th><th>Proveedor de la Bandeja</th><th className="r">FE/mes</th><th className="r">Montos distintos</th>
          <th>Factura</th>{esOwner && <><th>Emite FE</th><th>Ventana</th><th>Margen</th></>}</tr></thead>
        <tbody>{fichas.map(f => {
          const vinc = f.cedula ? vinculos.find(v => v.cedula === f.cedula && v.activo) : undefined
          const sup = f.supplier_id ?? vinc?.supplier_id ?? null
          const cfg = cfgDe(sup)
          return (
            <tr key={JSON.stringify([f.cedula, f.supplier_id])}>
              <td style={ENVUELVE}>{f.nombre ?? '—'}{f.cedula ? <div style={{ fontSize: '0.7rem', color: 'var(--c-gris)' }}>cédula {f.cedula}</div> : null}</td>
              <td>
                {esOwner && f.cedula ? (
                  <select aria-label={`Proveedor de ${f.nombre ?? f.cedula}`} value={sup ?? ''} disabled={ocupado}
                    onChange={e => { if (e.target.value) void correr(`v${f.cedula}`, () => vincularEmisor(f.cedula as string, e.target.value), 'Listo: emisor vinculado.') }}>
                    <option value="">{f.sugerido_supplier_id ? `Sugerido: ${supNombre.get(f.sugerido_supplier_id) ?? '—'}` : 'Sin vincular…'}</option>
                    {f.sugerido_supplier_id && !sup && <option value={f.sugerido_supplier_id}>✓ {supNombre.get(f.sugerido_supplier_id) ?? f.sugerido_supplier_id} (sugerido)</option>}
                    {suppliers.filter(s => s.is_active !== false).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                ) : (sup ? (supNombre.get(sup) ?? '—') : (f.sugerido_supplier_id ? `Sugerido: ${supNombre.get(f.sugerido_supplier_id) ?? '—'}` : 'Sin vincular'))}
              </td>
              <td className="r">{f.n_fe ? String(f.fe_por_mes).replace('.', ',') : '—'}</td>
              <td className="r">{f.pct_montos_distintos === null ? '—' : `${f.pct_montos_distintos} %`}</td>
              <td>{f.cuando ? `${CUANDO[f.cuando]}${f.dias_mediana ? ` (~${String(f.dias_mediana).replace('.', ',')} d)` : ''}` : (f.emite_fe_calc === false ? 'no parece emitir FE' : '—')}</td>
              {esOwner && (sup ? (
                <>
                  <td><select aria-label={`Emite FE ${f.nombre ?? ''}`} disabled={ocupado} value={cfg?.emite_fe === false ? 'no' : cfg?.emite_fe === true ? 'si' : ''}
                    onChange={e => guardar(sup, { emite_fe: e.target.value === '' ? null : e.target.value === 'si' })}>
                    <option value="">Automático</option><option value="si">Sí</option><option value="no">No emite FE</option>
                  </select></td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <select aria-label={`Días antes ${f.nombre ?? ''}`} disabled={ocupado} value={cfg?.ventana_antes ?? ''}
                      onChange={e => guardar(sup, { ventana_antes: e.target.value === '' ? null : Number(e.target.value) })}>
                      {opciones(VENTANAS_ANTES, cfg?.ventana_antes, ' d antes', 15)}
                    </select>{' '}
                    <select aria-label={`Días después ${f.nombre ?? ''}`} disabled={ocupado} value={cfg?.ventana_despues ?? ''}
                      onChange={e => guardar(sup, { ventana_despues: e.target.value === '' ? null : Number(e.target.value) })}>
                      {opciones(VENTANAS_DESPUES, cfg?.ventana_despues, ' d después', 30)}
                    </select>
                  </td>
                  <td><select aria-label={`Margen ${f.nombre ?? ''}`} disabled={ocupado} value={cfg?.margen_pct ?? ''}
                    onChange={e => guardar(sup, { margen_pct: e.target.value === '' ? null : Number(e.target.value) })}>
                    {opciones(MARGENES, cfg?.margen_pct, ' %', 1)}
                  </select></td>
                </>
              ) : <td colSpan={3} style={{ fontSize: '0.75rem', color: 'var(--c-gris)' }}>Vinculalo primero</td>)}
            </tr>
          )
        })}</tbody>
      </table></div>
    </>
  )
}

// ── 211: proveedores de servicios por confirmar (owner y contador confirman; el manager ve) ─────────────────────
interface PropsServicios {
  servicios: Servicios
  candidatos: PagoCandidatos | null
  candError: string | null
  confirma: boolean
  cuentas: { id: string; nombre: string }[]
  locNombre: Map<string, string>
  multilocal: boolean
  ocupado: boolean
  correr: (clave: string, accion: () => Promise<{ ok: boolean; error?: string; mensaje?: string }>, listo: string) => Promise<void>
}
function ServiciosPorConfirmar({ servicios, candidatos, candError, confirma, cuentas, locNombre, multilocal, ocupado, correr }: PropsServicios) {
  const [abierto, setAbierto] = useState<string | null>(null)
  const [pago, setPago] = useState<PagoServicio>('banco')
  const [cuenta, setCuenta] = useState('')
  const [verDecididos, setVerDecididos] = useState(false)
  const porConfirmar = servicios.emisores.filter(e => e.estado === 'por_confirmar')
  const decididos = servicios.emisores.filter(e => e.estado !== 'por_confirmar')
  const nombreCuenta = (id: string | null) => (id ? cuentas.find(c => c.id === id)?.nombre ?? id : '—')
  const clave = (e: EmisorServicioFila) => `${e.location_id}|${e.cedula}`
  const nombre = (e: EmisorServicioFila) => `${e.emisor_nombre ?? e.cedula}${multilocal ? ` · ${locNombre.get(e.location_id) ?? e.location_id}` : ''}`
  const conCandidatos = candidatos?.facturas ?? []
  if (!porConfirmar.length && !decididos.length && !conCandidatos.length && !candError) return null
  const abrir = (e: EmisorServicioFila) => { setAbierto(clave(e)); setPago('banco'); setCuenta(e.cuenta_sugerida ?? '') }
  const confirmar = (e: EmisorServicioFila) => {
    const p = pago
    void correr(`srv${clave(e)}`, async () => {
      const r = await confirmarServicio(e.location_id, e.cedula, true, p, cuenta)
      if (!r.ok) return r
      setAbierto(null)
      const listo = textoConfirmado(true, p, e.facturas)
      if (p !== 'banco') return { ok: true }
      // ronda 3: ¿hay egresos de Caja parecidos? Se dice en el mismo «Listo»; si no se pudo leer, también
      const pc = await getPagoCandidatos(e.location_id, e.cedula)
      if (!pc.ok) return { ok: true, mensaje: `${listo} ${pc.error} Recargá para ver si hay egresos de Caja parecidos.` }
      const n = pc.data.facturas.reduce((s, f) => s + f.candidatos.length, 0)
      return { ok: true, mensaje: n > 0 ? `${listo} Hay ${n} egreso${n === 1 ? '' : 's'} de Caja parecido${n === 1 ? '' : 's'}: mirá abajo, «¿Es este el pago?».` : listo }
    }, textoConfirmado(true, p, e.facturas))
  }
  const noEs = (e: EmisorServicioFila) => {
    if (!window.confirm(`¿${e.emisor_nombre ?? e.cedula} no es un proveedor de servicios?\n\nSus facturas siguen esperando recepción, como cualquier compra. Queda con tu nombre y la hora.`)) return
    void correr(`srv${clave(e)}`, () => confirmarServicio(e.location_id, e.cedula, false), textoConfirmado(false, 'banco', e.facturas))
  }
  const deshacer = (e: EmisorServicioFila) => {
    if (!e.decision_id) return
    const nota = window.prompt(`¿Por qué se deshace lo decidido para ${e.emisor_nombre ?? e.cedula}? (obligatorio)`)
    if (nota === null) return
    if (nota.trim().length < 3) { window.alert('Para deshacer hace falta una nota.'); return }
    void correr(`srv${clave(e)}`, () => deshacerServicio(e.decision_id as string, nota.trim()), 'Listo: sus facturas vuelven a «Servicio · por confirmar».')
  }
  return (
    <div data-bloque="servicios" className="cd-prov-card" style={{ padding: '0.75rem 1rem', margin: '0 0 1rem' }}>
      <div className="vt-sl" style={{ marginTop: 0 }}>Proveedores de servicios por confirmar ({porConfirmar.length})</div>
      <p style={{ fontSize: '0.78rem', color: 'var(--c-gris)', margin: '0 0 0.5rem' }}>
        Agua, luz, internet, servicio técnico: no llevan foto ni recepción. {confirma ? 'Confirmalos una vez por local.' : 'Lo confirma el dueño o el contador.'}
      </p>
      {porConfirmar.length === 0 && <p style={{ fontSize: '0.8rem', opacity: 0.7, margin: 0 }}>Nada por confirmar.</p>}
      {porConfirmar.map(e => (
        <div key={clave(e)} data-emisor-servicio={clave(e)} style={{ borderTop: '1px solid var(--c-borde, #eee)', padding: '0.4rem 0' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={ENVUELVE}><strong>{nombre(e)}</strong> · {resumenEmisor(e)} · cuenta propuesta: {nombreCuenta(e.cuenta_sugerida)}
              {e.otro_local.length > 0 && <> · <em>confirmado en el otro local</em></>}</span>
            {confirma && abierto !== clave(e) && (
              <span style={{ display: 'flex', gap: '0.3rem' }}>
                <button className="tips-btn-ghost" disabled={ocupado} onClick={() => abrir(e)}>Es de servicios</button>
                <button className="tips-btn-ghost" disabled={ocupado} onClick={() => noEs(e)}>No es de servicios</button>
              </span>
            )}
          </div>
          {confirma && abierto === clave(e) && (
            <div data-bloque="hoja-servicio" style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center', marginTop: '0.4rem' }}>
              <label style={{ fontSize: '0.85rem' }}>¿Cómo se paga?{' '}
                <select aria-label={`Cómo se paga ${e.emisor_nombre ?? e.cedula}`} value={pago} onChange={x => setPago(x.target.value as PagoServicio)}>
                  <option value="banco">Por banco</option>
                  <option value="caja">Por Caja</option>
                </select>
              </label>
              <label style={{ fontSize: '0.85rem' }}>Cuenta{' '}
                <select aria-label={`Cuenta de ${e.emisor_nombre ?? e.cedula}`} value={cuenta} onChange={x => setCuenta(x.target.value)}>
                  <option value="">Elegí la cuenta…</option>
                  {cuentas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                </select>
              </label>
              <button className="tips-btn" disabled={ocupado || !cuenta} onClick={() => confirmar(e)}>Confirmar</button>
              <button className="tips-btn-ghost" disabled={ocupado} onClick={() => setAbierto(null)}>Cancelar</button>
              {pago === 'caja' && <div style={{ fontSize: '0.75rem', color: 'var(--c-gris)', width: '100%' }}>Por Caja: sus facturas siguen esperando foto y pago, para no contar dos veces.</div>}
            </div>
          )}
        </div>
      ))}
      {candError && <p data-bloque="pagos-parecidos-error" role="alert" style={{ fontSize: '0.8rem', color: 'var(--c-rojo, #b00)', margin: '0.4rem 0 0' }}>{candError}</p>}
      {conCandidatos.length > 0 && (
        <PagosParecidos facturas={conCandidatos} confirma={confirma} locNombre={locNombre} multilocal={multilocal} ocupado={ocupado} correr={correr} />
      )}
      {decididos.length > 0 && (
        <>
          <button className="tips-btn-ghost" style={{ marginTop: '0.4rem' }} onClick={() => setVerDecididos(v => !v)}>
            {verDecididos ? 'Ocultar' : 'Ver'} los ya decididos ({decididos.length})
          </button>
          {verDecididos && decididos.map(e => (
            <div key={clave(e)} data-emisor-decidido={clave(e)} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap', fontSize: '0.8rem', padding: '0.25rem 0' }}>
              <span style={ENVUELVE}>{nombre(e)} · {e.estado === 'confirmado'
                ? `servicio · ${e.pago === 'caja' ? 'por Caja' : 'por banco'} · cuenta ${nombreCuenta(e.cuenta)}`
                : 'no es de servicios'}</span>
              {confirma && <button className="tips-btn-ghost" disabled={ocupado} onClick={() => deshacer(e)}>Deshacer…</button>}
            </div>
          ))}
        </>
      )}
    </div>
  )
}

// ── 211 ronda 2: «¿Es este el pago?» — egresos de Caja parecidos a un servicio confirmado por banco ─────────────────
// Riesgo §11.1 de la spec: si el servicio en realidad salió de Caja, la FE y el egreso contarían dos veces. «Sí» lo une
// como pago por Caja; «No» deja la factura por banco y ese egreso no se vuelve a ofrecer para ella.
function PagosParecidos({ facturas, confirma, locNombre, multilocal, ocupado, correr }: {
  facturas: FacturaConCandidatos[]
  confirma: boolean
  locNombre: Map<string, string>
  multilocal: boolean
  ocupado: boolean
  correr: PropsServicios['correr']
}) {
  const nombreFactura = (f: FacturaConCandidatos) =>
    `${f.emisor_nombre ?? f.emisor_cedula ?? 'Emisor sin nombre'}${f.consecutivo ? ` · fact ${f.consecutivo.replace(/^0+(?=.)/, '')}` : ''}`
  const si = (f: FacturaConCandidatos, e: EgresoCandidato) => {
    // ronda 3: proveedor del egreso DISTINTO al vinculado al emisor → se dice claro y se pide otra confirmación
    const distinto = e.proveedor_distinto
      ? `\n\n⚠ Ojo: este egreso es de «${e.proveedor ?? 'otro proveedor'}», no de «${f.proveedor_emisor ?? 'el proveedor de esta factura'}».` : ''
    if (!window.confirm(`¿El egreso de Caja del ${e.fecha ?? '—'} por ${monto(e.monto, f.moneda)} es el pago de ${nombreFactura(f)}?${distinto}\n\nQueda unido como pago por Caja de esa factura (así no se cuenta dos veces). Queda con tu nombre y la hora.`)) return
    if (e.proveedor_distinto && !window.confirm(`¿Seguro? El egreso es de otro proveedor («${e.proveedor ?? '—'}»). Solo si de verdad pagaste ${nombreFactura(f)} con ese egreso.`)) return
    void correr(`pago${f.id}|${e.movimiento}`, () => decidirPagoCandidato(f.id, e.movimiento, true), 'Listo: quedó como pago por Caja de esa factura.')
  }
  const no = (f: FacturaConCandidatos, e: EgresoCandidato) => {
    if (!window.confirm(`¿El egreso de Caja del ${e.fecha ?? '—'} NO es el pago de ${nombreFactura(f)}?\n\nLa factura sigue pagada por banco y este egreso no se vuelve a ofrecer para ella. Queda con tu nombre y la hora.`)) return
    void correr(`pago${f.id}|${e.movimiento}`, () => decidirPagoCandidato(f.id, e.movimiento, false), 'Listo: la factura sigue por banco.')
  }
  return (
    <div data-bloque="pagos-parecidos" style={{ borderTop: '1px solid var(--c-borde, #eee)', marginTop: '0.5rem', paddingTop: '0.5rem' }}>
      <div className="vt-sl" style={{ marginTop: 0 }}>¿Es este el pago? ({facturas.length})</div>
      <p style={{ fontSize: '0.78rem', color: 'var(--c-gris)', margin: '0 0 0.4rem' }}>
        Servicios confirmados «por banco» con un egreso de Caja parecido (mismo local, monto y fecha cercana, sin foto). Si salió de Caja, contaría dos veces.
        {confirma ? '' : ' Lo decide el dueño o el contador.'}
      </p>
      {facturas.map(f => (
        <div key={f.id} data-factura-servicio={f.id} style={{ padding: '0.3rem 0' }}>
          <div style={{ fontSize: '0.85rem', ...ENVUELVE }}>
            <strong>{nombreFactura(f)}</strong> · {f.fecha_emision ?? '—'} · {monto(f.esperado ?? f.total, f.moneda)}
            {multilocal && f.location_id ? ` · ${locNombre.get(f.location_id) ?? f.location_id}` : ''}
          </div>
          {f.candidatos.map(e => (
            <div key={e.movimiento} data-egreso={e.movimiento} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center', fontSize: '0.8rem', paddingLeft: '0.75rem' }}>
              <span style={ENVUELVE}>Egreso de Caja del {e.fecha ?? '—'} ({textoDias(e.dias)}) · {monto(e.monto, f.moneda)}
                {e.proveedor ? ` · ${e.proveedor}` : ''}{e.descripcion ? ` · ${e.descripcion}` : ''}
                {e.proveedor_distinto && <strong data-proveedor-distinto style={{ color: 'var(--c-rojo, #b00)' }}> · ⚠ otro proveedor (no {f.proveedor_emisor ?? 'el de la factura'})</strong>}</span>
              {confirma && (
                <span style={{ display: 'flex', gap: '0.3rem' }}>
                  <button className="tips-btn" disabled={ocupado} onClick={() => si(f, e)}>Sí, es este pago</button>
                  <button className="tips-btn-ghost" disabled={ocupado} onClick={() => no(f, e)}>No</button>
                </span>
              )}
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}
