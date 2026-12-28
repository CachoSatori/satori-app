/**
 * Compras F2 (mig 207) en Caja → Pendientes: quien paga ve, en cada pendiente, el estado del cruce de su factura
 * electrónica (spec §9) y, si un pago calza con varias facturas, la sugerencia «este pago cubre N facturas» para
 * confirmar (spec §5.3).
 *
 * Mig 300: el pago que calza exacto 1 a 1 con su factura lo une la app al abrir la pantalla: sale «✓ Cubre 1 factura electrónica
 * … · la unió la app», sin «Confirmar». «Confirmar» de una exacta queda solo si alguien la deshizo o el local lo tiene apagado.
 *
 * SOLO SEÑAL: no cambia el flujo de pago, no paga, no rechaza y no toca el monto. «Confirmar» solo une el pago con sus
 * facturas en la base (la base vuelve a validar proveedor, local y suma). Se pide solo con rol de gerencia (owner,
 * manager, contador); sin rol (o si la base no responde) no se dibuja nada y la pantalla queda como siempre.
 */
import { useState, useSyncExternalStore } from 'react'
import { encolarConfirmacion, estadoDeFila, suscribirFila, type EstadoFila } from './filaConfirmar'
import { diaMes, monto, senalPendiente, sugerirPagoAgrupado, textoErrorUnir, textoOtroPago, textoPagoSuelto, type Conciliacion, type PagoParaAgrupar, type PagoSuelto,
         type ParExacto } from '../../shared/fe/cruce'

const COLOR = { ok: 'var(--c-teal)', alerta: 'var(--c-laca)', info: 'var(--c-azul)', neutro: 'var(--c-gris)' } as const

/** La línea de estado debajo de la referencia de un pendiente. Nada si el pago no tiene foto ni grupo. */
export function SenalCruce({ movimientoId, conc, app, onDeshecho }: {
  movimientoId: string; conc: Conciliacion | null; app?: Set<string>; onDeshecho?: () => void
}) {
  const [estado, setEstado] = useState<'libre' | 'ocupado' | string>('libre')
  const [separadaEn, setSeparadaEn] = useState<Conciliacion | null>(null)   // el cruce que se veía al separar: hasta releer, ya no es cierto
  const s = senalPendiente(movimientoId, conc)
  if (!s) return null
  if (separadaEn === conc) return <div data-senal-cruce="separada" style={{ fontSize: '0.68rem', color: COLOR.neutro, marginTop: 2 }}>Separado de esa factura.</div>
  const unioLaApp = app?.has(movimientoId) ?? false
  const deshacer = async () => {
    if (!window.confirm('¿Esta NO es la factura de este pago?\n\nSe separan y la app no los vuelve a unir sola (a mano sí). No cambia el pago. Queda con tu nombre y la hora.')) return
    setEstado('ocupado')
    try {
      const { deshacerPagoGrupo } = await import('../../shared/api/feCruce')
      const r = await deshacerPagoGrupo(movimientoId, 'No es esta factura (Caja → Pendientes)')
      if (r.ok) { setEstado('libre'); setSeparadaEn(conc); onDeshecho?.() } else setEstado(r.error)
    } catch {
      setEstado('No se pudo deshacer.')
    }
  }
  return (
    <div data-senal-cruce={s.estado} style={{ fontSize: '0.68rem', fontWeight: 600, color: COLOR[s.tono], marginTop: 2 }}>
      {s.texto}{unioLaApp && <>
        {' · la unió la app '}
        <button className="tips-btn-ghost" style={{ fontSize: '0.66rem', padding: '0.1rem 0.45rem' }} disabled={estado === 'ocupado'} onClick={() => void deshacer()}>
          No es esta factura
        </button>
      </>}
      {estado !== 'libre' && estado !== 'ocupado' && <div style={{ color: 'var(--c-laca)' }}>{estado}</div>}
    </div>
  )
}

/** Mig 300: una línea discreta para gerencia si la app no pudo unir los pagos exactos (el cruce y los avisos salen igual). */
export function AvisoErrorUnir({ codigo }: { codigo: string | null }) {
  if (!codigo) return null
  return <p data-error-unir={codigo} role="status" style={{ fontSize: '0.7rem', color: COLOR.neutro, margin: '0 0 0.5rem' }}>{textoErrorUnir(codigo)}</p>
}

/** Mig 300: la app soltó este pago de su factura (cambió el monto, el proveedor o la factura). */
export function AvisoSuelto({ suelto }: { suelto: PagoSuelto | undefined }) {
  if (!suelto) return null
  return <div data-pago-suelto={suelto.motivo} style={{ fontSize: '0.68rem', fontWeight: 600, color: COLOR.alerta, marginTop: 2 }}>{textoPagoSuelto(suelto)}</div>
}

const TEXTO_PASO = { espera: 'En espera…', confirmando: 'Confirmando…', hecha: '✓ Confirmada', dudosa: 'Comprobando…', error: 'Reintentar' } as const
/** E15a: el botón dice en qué va la fila (de a una). Tras confirmar no se vuelve a ofrecer: la relectura del final cambia el renglón. */
function BotonConfirmar({ estado, onClick }: { estado: EstadoFila | undefined; onClick: () => void }) {
  return (
    <>
      <button className="tips-btn-ghost" style={{ fontSize: '0.66rem', padding: '0.1rem 0.45rem' }}
        disabled={!!estado && estado.paso !== 'error'} onClick={onClick}>
        {estado ? TEXTO_PASO[estado.paso] : 'Confirmar'}
      </button>
      {estado?.paso === 'error' && <div role="alert" style={{ color: 'var(--c-laca)' }}>{estado.texto}</div>}
    </>
  )
}

/** «Calza con su factura electrónica · Confirmar» o «Hay dos pagos iguales…» (mig 264), «Este pago cubre N facturas · Confirmar» o «varias
 *  combinaciones: revisalo». Solo sugiere. */
export function SugerenciaGrupo({ pago, conc, exactas = null }: {
  pago: PagoParaAgrupar; conc: Conciliacion | null; exactas?: Map<string, ParExacto> | null
}) {
  const estado = useSyncExternalStore(suscribirFila, () => estadoDeFila(pago.id))
  const s = sugerirPagoAgrupado(pago, conc, exactas)
  if (s.tipo === 'ninguna') return null
  if (s.tipo === 'empate') {
    return (
      <div data-sugerencia-grupo="empate" style={{ fontSize: '0.68rem', color: 'var(--c-laca)', marginTop: 2 }}>
        Hay {s.n === 2 ? 'dos' : s.n} pagos iguales para esta factura: revisá si uno está repetido.
      </div>
    )
  }
  if (s.tipo === 'ya_unida' || s.tipo === 'unida_con_otro') {
    return (
      <div data-sugerencia-grupo={s.tipo} style={{ fontSize: '0.68rem', color: 'var(--c-laca)', marginTop: 2 }}>{textoOtroPago(s.tipo, s.n, s.otro)}</div>
    )
  }
  if (s.tipo === 'exacta') {
    const dia = diaMes(s.fecha_fe)
    const confirmarExacta = () => encolarConfirmacion(pago.id, async () => {
      const { confirmarPagoExacto } = await import('../../shared/api/feCruce')
      return confirmarPagoExacto(pago.id)
    })
    return (
      <div data-sugerencia-grupo="exacta" style={{ fontSize: '0.68rem', color: 'var(--c-teal)', marginTop: 2 }}>
        Calza con su factura electrónica ({monto(s.esperado, s.moneda)}{dia ? `, del ${dia}` : ''}).{' '}
        <BotonConfirmar estado={estado} onClick={confirmarExacta} />
      </div>
    )
  }
  if (s.tipo === 'varias') {
    return (
      <div data-sugerencia-grupo="varias" style={{ fontSize: '0.68rem', color: 'var(--c-azul)', marginTop: 2 }}>
        Varias combinaciones de facturas electrónicas calzan con este pago: revisalo en Inventario → «Facturas» → «Controles».
      </div>
    )
  }
  const confirmar = () => {
    if (!window.confirm(`¿Este pago cubre ${s.ids.length} facturas electrónicas (suma ${monto(s.suma, s.moneda)})?\n\nSolo las une en el cruce: no paga ni cambia el monto.`)) return
    encolarConfirmacion(pago.id, async () => {
      const { confirmarPagoGrupo } = await import('../../shared/api/feCruce')
      return confirmarPagoGrupo(pago.id, s.ids)
    })
  }
  return (
    <div data-sugerencia-grupo="una" style={{ fontSize: '0.68rem', color: 'var(--c-azul)', marginTop: 2 }}>
      Este pago cubre {s.ids.length} facturas electrónicas (suma {monto(s.suma, s.moneda)}).{' '}
      <BotonConfirmar estado={estado} onClick={confirmar} />
    </div>
  )
}
