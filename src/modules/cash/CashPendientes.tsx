import { useState, useMemo, useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from 'react'
import type { CashMovement, CashSession, Supplier, SupplierCredit, CreditApplication } from '../../shared/types/database'
import { enviarComprobanteFaltante, resolverPendiente, revisarPendientes, sendPagoProveedorEmail } from '../../shared/api/cash'
import { aprobacionPropinaFields } from './propinaPago'
import { fi, fd } from './cashUtils'
import { dateCR, todayCR } from '../../shared/utils'
import { infoPendienteFe, textoVence, textoFeCubierta, leerFeServicios, diaMes, type FeServicios } from './pendienteFe'
import { useManagerOverride } from '../../shared/ManagerOverride'
import { saldoResidual, saldoCredito, facturaAplicado, diaDelMovimiento } from './supplierCredits'
import { RegistrarCreditoModal, AplicarCreditoModal } from './CreditoModals'
import { waNumber, descargarComprobantePNG, compartirComprobanteWhatsApp, puedeCompartirArchivos, type ComprobanteData } from './comprobante'
import { comprobantePago } from './comprobanteProveedor'
import { agruparEnvios, type ReceptorPago } from './envioPagoProveedor'
import { AvisoErrorUnir, AvisoSuelto, SenalCruce, SugerenciaGrupo } from './cruceFePendientes'
import { useCruceFe } from './useCruceFe'
import { textoPagoSuelto } from '../../shared/fe/cruce'
import PagosRepetidos from './PagosRepetidos'
import DetallePago from './DetallePago'
import ConfirmarPago from './ConfirmarPago'
import {
  SIN_PAGO, esperarSello, seReintenta, sumarResultado, textoProblema, tituloResultado, trasEnviar,
  type Accion, type Destino, type FilaPendiente as Row, type PagoEnPantalla, type PorPagar, type Problema,
} from './resultadoPago'
import { Aviso, Boton } from '../../shared/ui/estandar'
import { esSinProveedor, TITULO_SIN_PROVEEDOR } from './detallePendiente'

interface Props {
  movements: CashMovement[]
  sessions:  CashSession[]
  suppliers: Supplier[]   // mig 047 — para leer email/whatsapp/notificar_pago del proveedor
  credits: SupplierCredit[]           // mig 053/054 — saldo a favor del proveedor
  applications: CreditApplication[]
  onRefresh: () => void
  refrescando?: boolean   // (19-nov) el padre está releyendo en silencio: los datos en pantalla pueden estar viejos
  // (mig 207, compras F2) rol del usuario: con owner/manager/contador se muestra el estado del cruce de la factura
  // electrónica en cada pendiente. Sin rol, nada (y la pantalla queda igual que antes).
  rol?: string
  /** (E11 r2) El pago en curso y su resultado, guardados arriba para que cambiar de pestaña no los borre. Sin esto, acá mismo. */
  pago?: [PagoEnPantalla, Dispatch<SetStateAction<PagoEnPantalla>>]
}

const N = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0 }

// waNumber (formato internacional para wa.me) vive ahora en ./comprobante (compartido con la
// liquidación de crédito); se re-exporta acá para no romper importadores/tests existentes.
export { waNumber }

interface Group {
  key: string
  name: string      // va al comprobante (PNG, WhatsApp): no se cambia por el título de la tarjeta
  titulo: string    // lo que se ve arriba de la tarjeta
  sinProveedor: boolean
  esPropinas: boolean
  rows: Row[]
  totalCRC: number  // Σ RESIDUAL del grupo (NO Σ amount_crc)
  totalUSD: number
}

// Las propinas pendientes NO son un proveedor: caen todas en UN grupo, con cada turno como fila.
// Clave sentinela (no puede colisionar con el nombre lowercase de un proveedor real).
const PROPINAS_KEY = '__propinas__'

export default function CashPendientes({ movements, sessions, suppliers, credits, applications, onRefresh, refrescando = false, rol, pago: pagoDeArriba }: Props) {
  const requireManager = useManagerOverride()
  const hoy = todayCR()   // (mig 272) para «Vence en N días» de los pendientes generados por la FE
  // (mig 272) pagos cargados a mano que ya cubren la FE de un servicio marcado: se avisa en su fila
  const [feServ, setFeServ] = useState<FeServicios>(() => ({ cubiertas: new Map(), sinPago: [] }))
  const feCubiertas = feServ.cubiertas
  useEffect(() => {
    let vivo = true
    void leerFeServicios(hoy).then(x => { if (vivo) setFeServ(x) })
    return () => { vivo = false }
  }, [movements, hoy])
  const cruce = useCruceFe(rol)   // compras F2: solo señal, no cambia el pago
  const sesionMap = useMemo(() => new Map(sessions.map(s => [s.id, s])), [sessions])
  // Día del movimiento (regla 11): el del turno; a nivel día, la fecha CR del registro. La usa el FIFO del crédito.
  const fechaMov = useCallback(
    (m: CashMovement) => diaDelMovimiento(m, sesionMap), [sesionMap])
  // Lookups para la notificación al proveedor (mig 047). Null-safe: supplier_id puede ser null.
  const movById = useMemo(() => new Map(movements.map(m => [m.id, m])), [movements])
  const supById = useMemo(() => new Map(suppliers.map(s => [s.id, s])), [suppliers])
  // Proveedor de un grupo = el del 1er movimiento del grupo que tenga supplier_id vivo.
  const supOfGroup = (g: Group): Supplier | null => {
    for (const r of g.rows) {
      const sid = movById.get(r.id)?.supplier_id
      const s = sid ? supById.get(sid) : undefined
      if (s) return s
    }
    return null
  }
  // Saldo a favor disponible del proveedor (mig 053) = Σ saldo de sus créditos (monto − aplicado no reversado).
  const saldoDisponibleOf = (s: Supplier | null): number =>
    s ? credits.filter(c => c.supplier_id === s.id).reduce((sum, c) => sum + saldoCredito(c, applications), 0) : 0
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const pagoPropio = useState<PagoEnPantalla>(SIN_PAGO)
  // porPagar: lo que se le mostró a la persona; nada se paga sin pasar por acá (E11). resultado: qué pasó con lo pagado o
  // rechazado; es una foto: al pagar la última factura el grupo sale de Pendientes y sin esto no habría comprobante.
  const [{ porPagar, trabajando, resultado }, setPago] = pagoDeArriba ?? pagoPropio
  // Pagar, rechazar y aplicar crédito esperan a que termine el refresco silencioso: hasta entonces la lista puede
  // mostrar como pendiente algo que ya se pagó (y se pagaría dos veces).
  const ocupado = !!trabajando || refrescando
  const enCurso = useRef(false)                      // dos toques en el mismo instante: `trabajando` todavía no llegó
  const hechosAca = useRef<Map<string, 'aprobado' | 'rechazado'>>(new Map())   // lo que ESTA pantalla resolvió, confirmado por la base
  const [detalleId, setDetalleId] = useState<string | null>(null)   // pago abierto («Ver factura»): solo lectura
  // Lo que la fila ya dice de la factura electrónica fuera del cruce: el detalle lo repite para no contradecirla.
  const avisosFeDe = (m: CashMovement): string[] => {
    const generado = infoPendienteFe(m.description, hoy), cubierta = feCubiertas.get(m.id), suelta = cruce.soltadas.get(m.id)
    return [generado && `🧾 Desde la factura electrónica · ${textoVence(generado)}${generado.revisar ? ' · revisar antes de pagar' : ''}`,
      cubierta && textoFeCubierta(cubierta), suelta && textoPagoSuelto(suelta)].filter((x): x is string => !!x)
  }
  const cerrarDetalle = useCallback(() => setDetalleId(null), [])
  const [regModal, setRegModal] = useState<Supplier | null>(null)   // "Registrar saldo a favor"
  const [aplModal, setAplModal] = useState<Supplier | null>(null)   // "Aplicar crédito"
  // Crear/aplicar crédito = gerencia-gated (la RPC además exige owner/manager server-side).
  const abrirRegistrar = async (s: Supplier) => { if ((await requireManager()).ok) setRegModal(s) }
  const abrirAplicar   = async (s: Supplier) => { if ((await requireManager()).ok) setAplModal(s) }

  // ── Agrupar pendientes por proveedor (las propinas, todas juntas) ──
  const groups: Group[] = useMemo(() => {
    const map = new Map<string, Group>()
    movements
      .filter(m => m.status === 'pendiente')
      .forEach(m => {
        // Propinas: un solo grupo. Si no, la description ("Propinas turno <fecha> <turno>")
        // abría un grupo por turno y la lista quedaba llena de "proveedores" fantasma.
        const esPropinas = m.subcategory === 'Propinas por turno'
        const name = esPropinas
          ? 'Propinas'
          : (m.supplier_name || m.employee_name || m.description || 'Sin proveedor').trim()
        // Sin proveedor, cada pago va en su propia tarjeta: dos sin proveedor no son del mismo, aunque la referencia sea igual.
        const sinProveedor = esSinProveedor(m)
        const key = esPropinas ? PROPINAS_KEY : sinProveedor ? `__sin_proveedor__:${m.id}` : name.toLowerCase()
        const titulo = sinProveedor ? TITULO_SIN_PROVEEDOR : name
        const ses = sesionMap.get(m.session_id ?? '')
        // Nivel-día (sin turno): fecha LOCAL CR del registro (dateCR), no slice UTC.
        const fecha = ses?.session_date ?? dateCR(m.created_at)
        const turno = m.shift || ses?.shift_type || ''
        if (!map.has(key)) map.set(key, { key, name, titulo, sinProveedor, esPropinas, rows: [], totalCRC: 0, totalUSD: 0 })
        const g = map.get(key)!
        const aplicado = facturaAplicado(m.id, applications)   // crédito aplicado a esta factura (mig 053)
        const residual = saldoResidual(m, applications)
        g.rows.push({ id: m.id, fecha, turno, crc: N(m.amount_crc), usd: N(m.amount_usd), ref: m.description || m.subcategory || '', aplicado, residual })
        g.totalCRC += residual   // ← el total del grupo suma RESIDUALES, no amount_crc
        g.totalUSD += N(m.amount_usd)
      })
    const arr = [...map.values()]
    arr.forEach(g => g.rows.sort((a, b) => a.fecha.localeCompare(b.fecha)))
    return arr.sort((a, b) => b.totalCRC - a.totalCRC)
  }, [movements, sesionMap, applications])

  // ¿El equipo puede compartir archivos por el menú del sistema? Decide si el botón 💬 WhatsApp
  // aparece aun sin número guardado (en celular manda la IMAGEN del comprobante).
  const compartirArchivos = useMemo(() => puedeCompartirArchivos(), [])

  const totalCRC = groups.reduce((s, g) => s + g.totalCRC, 0)
  const totalUSD = groups.reduce((s, g) => s + g.totalUSD, 0)
  const totalCount = groups.reduce((s, g) => s + g.rows.length, 0)
  const provCount = groups.filter(g => !g.esPropinas).length   // el grupo Propinas no es un proveedor

  // Vía de pago por FILA, leída del movimiento real (no del agrupamiento visual, que es display
  // y podría reagruparse mañana sin que la plata cambie de vía).
  const esPropina = useMemo(() => {
    const porId = new Map(movements.map(m => [m.id, m.subcategory]))
    return (id: string) => porId.get(id) === 'Propinas por turno'
  }, [movements])

  const toggleSel = (id: string) => setSelected(prev => {
    const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n
  })
  const toggleCollapse = (key: string) => setCollapsed(prev => {
    const n = new Set(prev); n.has(key) ? n.delete(key) : n.add(key); return n
  })
  const selGroupAll = (g: Group, on: boolean) => setSelected(prev => {
    const n = new Set(prev); g.rows.forEach(r => on ? n.add(r.id) : n.delete(r.id)); return n
  })

  const problema = (row: Row, res: Problema<Row>['res']): Problema<Row> =>
    ({ row, res, propio: res.estado === 'ya_resuelto' && hechosAca.current.get(row.id) === res.quedo })

  // ── Marcar pagado ──────────────────────────────────────────
  // Una propina que se dejó PENDIENTE se salda por BANCO (aprobacionPropinaFields — la MISMA vía
  // que usa el select de estado en Movimientos; el porqué vive allá): el turno ya cerró y ese
  // efectivo no quedó apartado en la caja, así que el pago no puede descontar efectivo. Queda
  // fuera del efectivo esperado tanto del cierre (propinasPagadasEnFecha) como de la Caja Diaria
  // (otrosEgresosEf filtra method 'Efectivo').
  // "Pagar ahora" (CashTurno/CashCierre, propinaEgresoFields) sigue siendo Efectivo/Registradora.
  // Los proveedores no cambian: solo status.
  //
  // (E11) Se paga SOLO SI SIGUE PENDIENTE y nunca queda en la cola (resolverPendiente). Cada fila dice qué le pasó: se
  // cuenta, se manda correo y se arma el comprobante únicamente con lo que la base confirmó en este intento.
  // `versiones`: la versión de cada fila que la persona confirmó (solo al pagar).
  const resolver = async (accion: Accion, g: Destino, rows: Row[], versiones?: Map<string, string>) => {
    const res = await Promise.all(rows.map(async row => {
      const cambios = accion === 'rechazar' ? { status: 'rechazado' as const }
        : esPropina(row.id) ? aprobacionPropinaFields() : { status: 'aprobado' as const }
      const r = await resolverPendiente(row.id, cambios, versiones?.get(row.id))
      if (r.estado === 'hecho') hechosAca.current.set(row.id, cambios.status)
      return { row, res: r }
    }))
    const hechos: Row[] = [], problemas: Problema<Row>[] = []
    for (const { row, res: r } of res) { if (r.estado === 'hecho') hechos.push(row); else problemas.push(problema(row, r)) }
    // LA PLATA MANDA: el email va DESPUÉS del pago, fire-and-forget — nunca lo bloquea ni lo revierte.
    if (accion === 'pagar') enviosDe(hechos).forEach(r => { void sendPagoProveedorEmail(r.ids) })
    // Lo que falló queda seleccionado; lo demás ya no está para seleccionar.
    const quedan = new Set(problemas.filter(p => p.res.estado === 'fallo').map(p => p.row.id))
    setSelected(prev => new Set([...prev].filter(id => quedan.has(id) || !rows.some(r => r.id === id))))
    setPago(p => ({ ...p, porPagar: null, resultado: sumarResultado(p.resultado, accion, g, hechos, problemas) }))
    onRefresh()
    if (accion === 'rechazar') cruce.recargar()   // 300: la factura de un pago rechazado queda libre (puede ser la de otro)
  }

  /** De a una cosa por vez, y que se vea: mientras corre, la pantalla dice qué está haciendo. */
  const trabajar = async (que: Accion | 'enviar', f: () => Promise<void>) => {
    if (enCurso.current) return
    enCurso.current = true
    setPago(p => ({ ...p, trabajando: que }))
    try { await f() } finally { enCurso.current = false; setPago(p => ({ ...p, trabajando: null })) }
  }

  // Destinatarios del comprobante por email: SOLO proveedores con notificar_pago='email' + email.
  // (19-nov) UN comprobante por proveedor con todas sus facturas de este pago (antes: uno por factura).
  const enviosDe = (rows: Row[]) => agruparEnvios(rows
    .map(({ id }) => {
      const sid = movById.get(id)?.supplier_id
      const s = sid ? supById.get(sid) : undefined
      return s && s.notificar_pago === 'email' && s.email ? { id, supplierId: s.id, name: s.name, email: s.email } : null
    })
    .filter((x): x is ReceptorPago => x !== null))

  const pedirPago = (g: Destino, rows: Row[]) => {
    if (!rows.length || ocupado) return
    setPago(p => ({ ...p, porPagar: { g, rows, vez: 0 } }))
  }

  // «Sí»: antes de pagar se mira la base. Si lo que la persona vio ya no es lo que hay (otro aparato pagó, corrigió el monto
  // o aplicó crédito), no se paga nada: se muestra lo de ahora y se vuelve a preguntar.
  const confirmarPago = ({ g, rows, vez }: PorPagar) => trabajar('pagar', async () => {
    let base: Awaited<ReturnType<typeof revisarPendientes>>
    try { base = await revisarPendientes(rows.map(r => r.id)) }
    catch { setPago(p => ({ ...p, porPagar: { g, rows, vez, aviso: 'sin_leer' } })); return }
    const vivas: Row[] = [], problemas: Problema<Row>[] = [], versiones = new Map<string, string>()
    for (const row of rows) {
      const f = base.filas.get(row.id)!
      if (f.estado !== 'pendiente') problemas.push(problema(row, f))
      else if (f.mov.supplier_id !== (movById.get(row.id)?.supplier_id ?? null)) problemas.push(problema(row,
        { estado: 'fallo', sinReintento: true, motivo: 'Le cambiaron el proveedor: no se pagó. Cerrá esto y buscalo de nuevo en la lista.' }))
      else {
        vivas.push({ ...row, crc: N(f.mov.amount_crc), usd: N(f.mov.amount_usd), aplicado: facturaAplicado(row.id, base.creditos), residual: saldoResidual(f.mov, base.creditos) })
        versiones.set(row.id, f.mov.updated_at)
      }
    }
    if (!problemas.length && vivas.every((v, i) => v.residual === rows[i].residual && v.usd === rows[i].usd)) return resolver('pagar', g, vivas, versiones)
    setPago(p => ({
      ...p, porPagar: vivas.length ? { g, rows: vivas, vez: vez + 1, aviso: 'cambio' } : null,
      resultado: problemas.length ? sumarResultado(p.resultado, 'pagar', g, [], problemas) : p.resultado,
    }))
    onRefresh()
  })

  // ── Rechazar (FIRMADO): marca el pendiente como 'rechazado' — no se paga ni se borra, queda
  // trazable. Funciona por id de movimiento → sirve para los huérfanos (supplier_id NULL).
  // Exige autorización de gerencia (borra deuda registrada). No toca esquema ni sagrados.
  // (E11) También solo si sigue pendiente: un rechazo tarde no puede pisar un pago que hizo otro aparato.
  const rechazar = async (g: Destino, rows: Row[]) => {
    if (!rows.length || ocupado) return
    const msg = rows.length === 1
      ? '¿Rechazar este pendiente? Queda registrado como rechazado (no se paga, no se borra). Requiere autorización de gerencia.'
      : `¿Rechazar ${rows.length} pendientes? Quedan registrados como rechazados (no se pagan, no se borran). Requiere autorización de gerencia.`
    if (!window.confirm(msg)) return
    if (!(await requireManager()).ok) return
    await trabajar('rechazar', () => resolver('rechazar', g, rows))
  }

  // Solo lo que falló o no se sabe; pagar vuelve a pasar por la confirmación (con lo que hay ahora en la lista).
  const reintentar = () => {
    if (!resultado) return
    const vivas = new Map(groups.flatMap(g => g.rows.map(r => [r.id, r] as const)))
    const filas = resultado.problemas.filter(seReintenta).map(p => vivas.get(p.row.id) ?? p.row)
    if (resultado.accion === 'pagar') pedirPago(resultado.g, filas)
    else void rechazar(resultado.g, filas)
  }

  // (E11 r2) Figuran pagados, el proveedor recibe correo y no hay sello: el comprobante no salió. Se manda a mano, uno por proveedor.
  const sinComprobante = resultado?.accion === 'pagar'
    ? resultado.problemas.filter(p => p.res.estado === 'ya_resuelto' && p.res.quedo === 'aprobado' && !p.res.avisado && enviosDe([p.row]).length > 0).map(p => p.row) : []
  const enviarComprobante = () => trabajar('enviar', async () => {
    if (!resultado) return
    // Si el correo automático venía en camino, se le da tiempo a sellar: enviarComprobanteFaltante mira el sello y no manda otro.
    await esperarSello(resultado)
    const avisados = (await Promise.all(enviosDe(sinComprobante).map(e => enviarComprobanteFaltante(e.ids)))).flat()
    setPago(p => ({ ...p, resultado: p.resultado && trasEnviar(p.resultado, sinComprobante.map(r => r.id), avisados) }))
    onRefresh()
  })

  // ── Comprobante (PNG + texto WhatsApp) — vía el módulo compartido ./comprobante ──
  // Arma el ComprobanteData a partir de un set EXPLÍCITO de filas (también para snapshots post-pago). (19-nov) El armado
  // vive en ./comprobanteProveedor (lo reusa el reenvío desde Historial de pagos); mismas líneas y total que antes.
  const comprobanteDeRows = (g: Pick<Group, 'name' | 'esPropinas'>, rows: Row[]): ComprobanteData => comprobantePago(g.name, g.esPropinas, rows)
  const comprobanteDeGrupo = (g: Group, onlySelected: boolean): ComprobanteData =>
    comprobanteDeRows(g, onlySelected ? g.rows.filter(r => selected.has(r.id)) : g.rows)
  const descargarComprobante = (g: Group, onlySelected: boolean) => {
    const rows = onlySelected ? g.rows.filter(r => selected.has(r.id)) : g.rows
    if (!rows.length) return
    descargarComprobantePNG(comprobanteDeGrupo(g, onlySelected))
  }
  // WhatsApp manual (mig 047): comparte el comprobante como IMAGEN (Web Share con archivo);
  // en equipos sin soporte cae a wa.me con el texto prearmado, o a la descarga del PNG.
  const abrirWhatsApp = (g: Group, onlySelected: boolean) => {
    void compartirComprobanteWhatsApp(comprobanteDeGrupo(g, onlySelected), supOfGroup(g)?.whatsapp ?? '')
  }

  // Modales y comprobante post-pago: se dibujan también con la pantalla vacía (19-nov). Al pagar o saldar con crédito
  // la ÚLTIMA factura, la lista queda vacía y el comprobante tiene que seguir a la vista hasta «Cerrar».
  const modales = (
    <>
      {regModal && (
        <RegistrarCreditoModal supplier={regModal} movements={movements}
          onDone={onRefresh} onClose={() => setRegModal(null)} />
      )}
      {aplModal && (
        <AplicarCreditoModal supplier={aplModal} credits={credits} applications={applications}
          pendientes={movements.filter(m => m.supplier_id === aplModal.id && m.status === 'pendiente')}
          fechaMovimiento={fechaMov}
          onDone={onRefresh} onClose={() => setAplModal(null)} ocupado={ocupado} />
      )}

      {(() => {
        const pago = detalleId ? movById.get(detalleId) : undefined
        return pago && (
          <DetallePago key={pago.id} pago={pago} fecha={fechaMov(pago)} turno={pago.shift || sesionMap.get(pago.session_id ?? '')?.shift_type || ''}
            falta={saldoResidual(pago, applications)} suppliers={suppliers} conc={cruce.conc} exactas={cruce.exactas} estadoCruce={cruce.estado}
            releerCruce={cruce.recargar} avisosFe={avisosFeDe(pago)} rol={rol} onClose={cerrarDetalle} />
        )
      })()}

      {/* Resultado: qué se pagó y qué no, y el comprobante de lo pagado. El grupo ya pudo salir de Pendientes. Cierra solo con «Cerrar». */}
      {resultado && (() => {
        const { accion, g, hechos, problemas, correoFallo } = resultado
        const data = accion === 'pagar' && !g.esPropinas && hechos.length ? comprobanteDeRows(g, hechos) : null
        const reintentables = problemas.filter(seReintenta)
        // El mismo motivo se dice una vez, con todas sus facturas arriba.
        const porTexto = new Map<string, Problema<Row>[]>()
        problemas.forEach(p => {
          const t = textoProblema(accion, p, enviosDe([p.row]).length > 0)
          porTexto.set(t, [...(porTexto.get(t) ?? []), p])
        })
        return (
          <div className="cd-modal-overlay">
            <div className="cd-modal est" role="dialog" aria-modal="true" aria-label="Resultado" onClick={e => e.stopPropagation()}>
              <div className="cd-modal-title">{data ? <>Comprobante de pago · {data.proveedor}</> : g.titulo}</div>
              {problemas.length === 0
                ? <div style={{ fontSize: '0.78rem', color: 'var(--c-gris)', marginBottom: '0.6rem' }}>
                    {accion === 'pagar' ? 'Pago registrado ✓' : 'Rechazo registrado ✓'}
                  </div>
                : (
                  <Aviso tipo={reintentables.length ? 'error' : 'atencion'} titulo={tituloResultado(accion, hechos.length, problemas)}>
                    <ul className="cd-pago-problemas">
                      {[...porTexto].map(([texto, ps]) => (
                        <li key={texto} data-problema={ps[0].res.estado}>
                          {ps.length > 1 && <div>{texto}</div>}{/* con muchas, la lista se desplaza: el motivo va arriba */}
                          {ps.map(({ row }) => (
                            <strong key={row.id}>{[row.ref || row.fecha, row.residual || !row.usd ? fi(row.residual) : '', row.usd ? fd(row.usd) : ''].filter(Boolean).join(' · ')}</strong>
                          ))}
                          {ps.length === 1 && <div>{texto}</div>}
                        </li>
                      ))}
                    </ul>
                    {correoFallo && !trabajando && sinComprobante.length > 0 && <p role="status">No pudimos confirmar que el correo saliera. Volvé a intentarlo.</p>}
                    {reintentables.length > 0 && (
                      <Boton onClick={reintentar} disabled={ocupado}>
                        Reintentar{reintentables.length > 1 ? ` (${reintentables.length})` : ''}
                      </Boton>
                    )}{' '}
                    {sinComprobante.length > 0 && (
                      <Boton onClick={() => { void enviarComprobante() }} disabled={!!trabajando}>
                        {trabajando === 'enviar' ? 'Enviando…' : `📧 Enviar comprobante${sinComprobante.length > 1 ? ` (${sinComprobante.length})` : ''}`}
                      </Boton>
                    )}
                    {trabajando === 'enviar' && <p role="status">Revisamos que no haya salido y lo mandamos una sola vez. Tarda unos segundos.</p>}
                  </Aviso>
                )}
              {data && (<>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem', maxHeight: 260, overflowY: 'auto' }}>
                  {data.lineas.map((l, i) => (
                    <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', fontSize: '0.78rem', padding: '0.3rem 0', borderBottom: '1px solid var(--c-linea)' }}>
                      <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {l.fecha || '—'}{l.nota ? <> · <span style={{ color: 'var(--c-gris)' }}>{l.nota}</span></> : null}
                      </span>
                      <strong style={{ whiteSpace: 'nowrap' }}>{l.monto}</strong>
                    </div>
                  ))}
                </div>
                <div style={{ margin: '0.75rem 0', fontSize: '0.85rem' }}>
                  Total pagado: <strong style={{ color: 'var(--c-teal)' }}>{data.totalTexto}</strong>
                  {problemas.length > 0 && <div style={{ color: 'var(--c-gris)' }}>Este comprobante no incluye las facturas del aviso de arriba.</div>}
                </div>
              </>)}
              <div className="cd-modal-actions" style={{ flexWrap: 'wrap' }}>
                {data && <button className="tips-btn-ghost" onClick={() => descargarComprobantePNG(data)}>📷 Descargar comprobante</button>}
                {data && (g.whatsapp || compartirArchivos) && (
                  <button className="tips-btn-ghost"
                    onClick={() => { void compartirComprobanteWhatsApp(data, g.whatsapp ?? '') }}>
                    💬 WhatsApp
                  </button>
                )}
                <button className="tips-btn-teal" disabled={!!trabajando} onClick={() => setPago(p => ({ ...p, resultado: null }))}>Cerrar</button>
              </div>
            </div>
          </div>
        )
      })()}

      {porPagar && (
        <ConfirmarPago key={porPagar.vez} titulo={porPagar.g.titulo} esPropinas={porPagar.g.esPropinas} filas={porPagar.rows}
          envios={enviosDe(porPagar.rows)} trabajando={trabajando === 'pagar'} ocupado={ocupado} aviso={porPagar.aviso}
          onConfirmar={() => { void confirmarPago(porPagar) }} onCancelar={() => setPago(p => ({ ...p, porPagar: null }))} />
      )}
      {trabajando === 'rechazar' && (
        <div className="cd-modal-overlay"><div className="cd-modal est" role="status" style={{ maxWidth: 440 }}>Rechazando… Con mala señal puede tardar hasta un minuto.</div></div>
      )}
    </>
  )

  // Un solo árbol con `modales` SIEMPRE en el mismo lugar: si la pantalla vacía devolviera otro árbol, React desmontaría
  // el modal de crédito y se perdería su comprobante (lo prueba CashModule.comprobante.test.tsx).
  return (
    <div>
      {/* (14-dic) Posible pago repetido (mig 266): también los aprobados, que no son pendientes. */}
      <PagosRepetidos rol={rol} recarga={movements} />
      <AvisoErrorUnir codigo={cruce.errorUnir} />
      {/* (mig 272) FE de servicios marcados que quedaron sin pago: se borró su pendiente o el pago a mano que la cubría.
          (mig 289) también la nota de débito de un servicio marcado: la base no crea su pendiente, solo avisa */}
      {feServ.sinPago.length > 0 && (
        <div role="region" aria-label="Facturas de servicios sin pago" className="cd-prov-card"
          style={{ marginBottom: '1rem', padding: '0.75rem 1rem', borderColor: 'var(--c-laca-borde)' }}>
          <div style={{ fontWeight: 700, color: 'var(--c-laca)', fontSize: '0.85rem' }}>⚠ Facturas de servicios sin pago ({feServ.sinPago.length})</div>
          {feServ.sinPago.map(f => (
            <div key={f.comprobante_id} data-fe-sin-pago style={{ fontSize: '0.75rem', marginTop: 4 }}>
              {(f.supplier_id && supById.get(f.supplier_id)?.name) || 'Proveedor'} · {f.nd ? 'Nota de débito' : 'FE'} {f.consecutivo ?? '—'}{f.vence ? ` · vence ${f.vence}` : ''}
              {f.motivo ? <span style={{ color: 'var(--c-gris)' }}> — {f.motivo}</span> : null}
            </div>
          ))}
        </div>
      )}
      {!totalCount ? (
        <div className="tips-empty-state">
          <div style={{ fontSize: '2rem', marginBottom: '0.75rem' }}>✓</div>
          <p className="tips-empty-text">Sin facturas pendientes</p>
        </div>
      ) : (<>
      {/* Resumen global */}
      <div className="cd-pend-summary" style={{ marginBottom: '1.25rem' }}>
        <div>
          <div className="cd-saldo-label">Total pendiente</div>
          <div className="cd-saldo-val" style={{ color: 'var(--c-oro-texto)' }}>{fi(totalCRC)}</div>
          {totalUSD > 0 && <div style={{ fontSize: '0.85rem', color: 'var(--c-azul)' }}>{fd(totalUSD)}</div>}
        </div>
        <div className="cd-saldo-label" style={{ alignSelf: 'center' }}>
          {totalCount} factura{totalCount !== 1 ? 's' : ''} · {provCount} proveedor{provCount !== 1 ? 'es' : ''}
        </div>
      </div>

      {groups.map(g => {
        const selInGroup = g.rows.filter(r => selected.has(r.id))
        const allSel = selInGroup.length === g.rows.length && g.rows.length > 0
        const isCollapsed = collapsed.has(g.key)
        const supG = supOfGroup(g)   // mig 047 — proveedor del grupo (para WhatsApp / config)
        const saldoDisp = saldoDisponibleOf(supG)   // mig 053 — saldo a favor disponible del proveedor
        const destino: Destino = { key: g.key, name: g.name, titulo: g.titulo, esPropinas: g.esPropinas, whatsapp: supG?.whatsapp ?? null }
        return (
          <div key={g.key} className="cd-prov-card" style={{ marginBottom: '1.25rem', padding: 0, overflow: 'hidden' }}>
            {/* Header proveedor */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', padding: '0.9rem 1.1rem', borderBottom: isCollapsed ? 'none' : '1px solid var(--c-linea)' }}>
              <div style={{ display: 'flex', gap: '0.6rem', alignItems: 'center', overflowWrap: 'anywhere' }}>
                {g.esPropinas
                  ? <span style={{ fontSize: '1rem', lineHeight: 1 }}>🎁</span>
                  : <span style={{ width: 9, height: 9, borderRadius: 99, background: 'var(--c-oro-texto)', display: 'inline-block' }} />}
                <div>
                  <div style={{ fontFamily: 'var(--font-serif)', fontSize: '1.1rem', fontWeight: 700, color: 'var(--c-tinta)' }}>{g.titulo}</div>
                  <div style={{ fontSize: '0.72rem', color: 'var(--c-gris)' }}>
                    {g.esPropinas
                      ? `Propinas · ${g.rows.length} turno${g.rows.length !== 1 ? 's' : ''} pendiente${g.rows.length !== 1 ? 's' : ''}`
                      : g.sinProveedor ? `Ref. ${g.rows[0].ref || '—'} · 1 pago pendiente`
                      : `Proveedor · ${g.rows.length} pago${g.rows.length !== 1 ? 's' : ''} pendiente${g.rows.length !== 1 ? 's' : ''}`}
                  </div>
                  {saldoDisp > 0 && (
                    <div style={{ fontSize: '0.72rem', color: 'var(--c-teal)', fontWeight: 600, marginTop: 2 }}>
                      💳 crédito disponible {fi(saldoDisp)}
                    </div>
                  )}
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontFamily: 'var(--font-serif)', fontStyle: 'italic', fontWeight: 800, fontSize: '1.6rem', color: 'var(--c-oro-texto)' }}>{fi(g.totalCRC)}</div>
                {g.totalUSD > 0 && <div style={{ fontSize: '0.8rem', color: 'var(--c-azul)' }}>{fd(g.totalUSD)}</div>}
                <button onClick={() => toggleCollapse(g.key)}
                  style={{ background: 'none', border: 'none', color: 'var(--c-gris)', cursor: 'pointer', fontSize: '0.72rem' }}>
                  {isCollapsed ? '▶ ver detalle' : '▼ ocultar'}
                </button>
              </div>
            </div>

            {!isCollapsed && (
              <>
                <div style={{ overflowX: 'auto' }}>
                  <table className="cd-tbl" style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <thead>
                      <tr>
                        <th style={{ width: 36, textAlign: 'center' }}>
                          <input type="checkbox" checked={allSel} onChange={e => selGroupAll(g, e.target.checked)} />
                        </th>
                        <th style={{ textAlign: 'left' }}>FECHA</th>
                        <th style={{ textAlign: 'left' }}>TURNO</th>
                        <th style={{ textAlign: 'right' }}>₡</th>
                        <th style={{ textAlign: 'right' }}>$</th>
                        <th style={{ textAlign: 'left' }}>REFERENCIA / NOTA</th>
                        <th style={{ textAlign: 'center' }}>PAGAR</th>
                      </tr>
                    </thead>
                    <tbody>
                      {g.rows.map(r => (
                        <tr key={r.id} style={{ background: selected.has(r.id) ? 'var(--c-oro-fondo)' : undefined }}>
                          <td style={{ textAlign: 'center' }}>
                            <input type="checkbox" checked={selected.has(r.id)} onChange={() => toggleSel(r.id)} />
                          </td>
                          <td style={{ whiteSpace: 'nowrap', fontWeight: 600 }}>
                            {r.fecha || '—'}
                            {/* junto a la fecha: en el teléfono la referencia queda afuera, a la derecha */}
                            {!g.esPropinas && (
                              <div><button type="button" className="cd-ver-pago" aria-label={`Ver factura: ${r.ref || g.titulo}`} onClick={() => setDetalleId(r.id)}>Ver factura</button></div>
                            )}
                            {/* (mig 272) en el celular la referencia queda a la derecha: el vencimiento y el «revisar» van junto a la fecha */}
                            {!g.esPropinas && (() => {
                              const fe = infoPendienteFe(r.ref, hoy)
                              return fe && (
                                <div data-fe-fecha style={{ fontSize: '0.62rem', fontWeight: 700, color: fe.revisar || fe.dias < 0 ? 'var(--c-laca)' : 'var(--c-teal)' }}>
                                  {fe.revisar ? '⚠ REVISAR' : fe.dias < 0 ? `Vencida ${diaMes(fe.vence)}` : `Vence ${diaMes(fe.vence)}`}
                                </div>
                              )
                            })()}
                            {/* (E11) en la otra punta de la fila que «✓ Pagado», y sin relleno: que un dedo no toque uno por el otro.
                                (Una columna más no sirve: en el celular .cd-tbl esconde de la 8.ª en adelante.) */}
                            <div><button type="button" className="cd-btn-rechazar" disabled={ocupado}
                              onClick={() => { void rechazar(destino, [r]) }} title="Rechazar (requiere autorización de gerencia)">✕ Rechazar</button></div>
                          </td>
                          <td style={{ color: 'var(--c-gris)' }}>{r.turno || '—'}</td>
                          <td style={{ textAlign: 'right', fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums' }}>
                            {r.aplicado > 0 ? (
                              <>
                                <span style={{ textDecoration: 'line-through', color: 'var(--c-gris)', fontSize: '0.7rem' }}>{fi(r.crc)}</span>{' '}
                                <strong>{fi(r.residual)}</strong>
                                <div style={{ fontSize: '0.6rem', color: 'var(--c-teal)' }}>crédito {fi(r.aplicado)}</div>
                              </>
                            ) : (r.crc ? fi(r.crc) : '—')}
                          </td>
                          <td style={{ textAlign: 'right', fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', color: 'var(--c-azul)' }}>{r.usd ? fd(r.usd) : '—'}</td>
                          <td style={{ fontSize: '0.78rem', color: 'var(--c-tinta)' }}>
                            {!g.esPropinas && r.ref
                              ? <button type="button" className="cd-ref-pago" title="Ver qué es este pago" onClick={() => setDetalleId(r.id)}>{r.ref}</button>
                              : r.ref || '—'}
                            {/* (16-dic, mig 272) generado por la factura electrónica de un servicio: de dónde vino y cuándo vence */}
                            {!g.esPropinas && (() => {
                              const fe = infoPendienteFe(r.ref, hoy)
                              return fe && (
                                <div data-pendiente-fe={fe.dias < 0 ? 'vencida' : 'al_dia'}
                                  style={{ fontSize: '0.68rem', fontWeight: 600, marginTop: 2, color: fe.revisar || fe.dias < 0 ? 'var(--c-laca)' : 'var(--c-teal)' }}>
                                  🧾 Desde la factura electrónica · {textoVence(fe)}{fe.revisar ? ' · revisar antes de pagar' : ''}
                                </div>
                              )
                            })()}
                            {!g.esPropinas && feCubiertas.has(r.id) && (
                              <div data-fe-cubierta style={{ fontSize: '0.68rem', fontWeight: 600, marginTop: 2, color: 'var(--c-teal)' }}>
                                {textoFeCubierta(feCubiertas.get(r.id)!)}
                              </div>
                            )}
                            {!g.esPropinas && <SenalCruce movimientoId={r.id} conc={cruce.conc} app={cruce.app} onDeshecho={cruce.recargar} />}
                            {!g.esPropinas && <AvisoSuelto suelto={cruce.soltadas.get(r.id)} />}
                            {!g.esPropinas && movById.get(r.id) && (
                              <SugerenciaGrupo pago={movById.get(r.id)!} conc={cruce.conc} exactas={cruce.exactas} />
                            )}
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            <button className="tips-btn-teal cd-btn-pagado" disabled={ocupado}
                              onClick={() => pedirPago(destino, [r])}>✓ Pagado</button>
                          </td>
                        </tr>
                      ))}
                      <tr style={{ background: 'var(--c-linea)', fontWeight: 700 }}>
                        <td colSpan={3} style={{ padding: '0.6rem 0.75rem' }}>TOTAL</td>
                        <td style={{ textAlign: 'right', fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums' }}>{fi(g.totalCRC)}</td>
                        <td style={{ textAlign: 'right', fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', color: 'var(--c-azul)' }}>{g.totalUSD ? fd(g.totalUSD) : '—'}</td>
                        <td colSpan={2} />
                      </tr>
                    </tbody>
                  </table>
                </div>

                {/* Acciones del grupo */}
                <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', padding: '0.9rem 1.1rem', borderTop: '1px solid var(--c-linea)' }}>
                  {selInGroup.length > 0 && (
                    <button className="cd-btn-primary" disabled={ocupado}
                      onClick={() => pedirPago(destino, selInGroup)}>
                      ✓ Pagar seleccionados ({selInGroup.length})
                    </button>
                  )}
                  <button className="cd-btn-primary" disabled={ocupado}
                    style={{ background: 'var(--c-tinta)' }}
                    onClick={() => pedirPago(destino, g.rows)}>
                    ✓ Marcar todos pagados
                  </button>
                  <button className="tips-btn-ghost"
                    onClick={() => descargarComprobante(g, selInGroup.length > 0)}>
                    📷 Descargar comprobante{selInGroup.length > 0 ? ` (${selInGroup.length})` : ''}
                  </button>
                  {(supG?.whatsapp || (supG && compartirArchivos)) && (
                    <button className="tips-btn-ghost"
                      onClick={() => abrirWhatsApp(g, selInGroup.length > 0)}
                      title={`Enviar comprobante por WhatsApp a ${supG.name}`}>
                      💬 WhatsApp{selInGroup.length > 0 ? ` (${selInGroup.length})` : ''}
                    </button>
                  )}
                  {!g.esPropinas && supG && (
                    <button className="tips-btn-ghost" onClick={() => abrirRegistrar(supG)}
                      title="Registrar un saldo a favor (sobrepago) — NO mueve plata">
                      💳 Registrar saldo a favor
                    </button>
                  )}
                  {!g.esPropinas && supG && saldoDisp > 0 && (
                    <button className="cd-btn-primary" disabled={ocupado} onClick={() => abrirAplicar(supG)}>
                      💳 Aplicar crédito ({fi(saldoDisp)})
                    </button>
                  )}
                  {/* al final y en su propio renglón, lejos de «Pagar seleccionados» */}
                  {selInGroup.length > 0 && (
                    <div className="cd-rechazar-lote">
                      <button className="cd-btn-rechazar" disabled={ocupado}
                        onClick={() => { void rechazar(destino, selInGroup) }}>
                        ✕ Rechazar seleccionados ({selInGroup.length})
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )
      })}
      </>)}

      {modales}
    </div>
  )
}
