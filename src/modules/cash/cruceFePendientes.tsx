/**
 * Compras F2 (mig 207) en Caja → Pendientes: quien paga ve, en cada pendiente, el estado del cruce de su factura
 * electrónica (spec §9) y, si un pago calza con varias facturas, la sugerencia «este pago cubre N facturas» para
 * confirmar (spec §5.3).
 *
 * SOLO SEÑAL: no cambia el flujo de pago, no paga, no rechaza y no toca el monto. «Confirmar» solo une el pago con sus
 * facturas en la base (la base vuelve a validar proveedor, local y suma). Se pide solo con rol de gerencia (owner,
 * manager, contador); sin rol (o si la base no responde) no se dibuja nada y la pantalla queda como siempre.
 */
import { useState } from 'react'
import { monto, senalPendiente, sugerirPagoAgrupado, type Conciliacion, type PagoParaAgrupar, type ParExacto } from '../../shared/fe/cruce'

const COLOR = { ok: 'var(--c-teal)', alerta: 'var(--c-laca)', info: 'var(--c-azul)', neutro: 'var(--c-gris)' } as const

/** La línea de estado debajo de la referencia de un pendiente. Nada si el pago no tiene foto ni grupo. */
export function SenalCruce({ movimientoId, conc }: { movimientoId: string; conc: Conciliacion | null }) {
  const s = senalPendiente(movimientoId, conc)
  if (!s) return null
  return (
    <div data-senal-cruce={s.estado} style={{ fontSize: '0.68rem', fontWeight: 600, color: COLOR[s.tono], marginTop: 2 }}>
      {s.texto}
    </div>
  )
}

/** «2026-12-08» → «8/12». */
const diaMes = (f: string | null) => {
  const m = f ? /^\d{4}-(\d{2})-(\d{2})/.exec(f) : null
  return m ? `${Number(m[2])}/${Number(m[1])}` : null
}

/** «Calza con su factura electrónica · Confirmar» o «Hay dos pagos iguales…» (mig 264), «Este pago cubre N facturas · Confirmar» o «varias
 *  combinaciones: revisalo». Solo sugiere. */
export function SugerenciaGrupo({ pago, conc, exactas = null, onConfirmado }: {
  pago: PagoParaAgrupar; conc: Conciliacion | null; exactas?: Map<string, ParExacto> | null; onConfirmado: () => void
}) {
  const [estado, setEstado] = useState<'libre' | 'ocupado' | string>('libre')
  const s = sugerirPagoAgrupado(pago, conc, exactas)
  if (s.tipo === 'ninguna') return null
  if (s.tipo === 'empate') {
    return (
      <div data-sugerencia-grupo="empate" style={{ fontSize: '0.68rem', color: 'var(--c-laca)', marginTop: 2 }}>
        Hay {s.n === 2 ? 'dos' : s.n} pagos iguales para esta factura: revisá si uno está repetido.
      </div>
    )
  }
  if (s.tipo === 'exacta') {
    const dia = diaMes(s.fecha_fe)
    const confirmarExacta = async () => {
      setEstado('ocupado')
      try {
        const { confirmarPagoExacto } = await import('../../shared/api/feCruce')
        const r = await confirmarPagoExacto(pago.id)
        if (r.ok) { setEstado('libre'); onConfirmado() } else setEstado(r.error)
      } catch {
        setEstado('No se pudo confirmar la factura del pago.')
      }
    }
    return (
      <div data-sugerencia-grupo="exacta" style={{ fontSize: '0.68rem', color: 'var(--c-teal)', marginTop: 2 }}>
        Calza con su factura electrónica ({monto(s.esperado, s.moneda)}{dia ? `, del ${dia}` : ''}).{' '}
        <button className="tips-btn-ghost" style={{ fontSize: '0.66rem', padding: '0.1rem 0.45rem' }} disabled={estado === 'ocupado'} onClick={() => void confirmarExacta()}>
          Confirmar
        </button>
        {estado !== 'libre' && estado !== 'ocupado' && <div style={{ color: 'var(--c-laca)' }}>{estado}</div>}
      </div>
    )
  }
  if (s.tipo === 'varias') {
    return (
      <div data-sugerencia-grupo="varias" style={{ fontSize: '0.68rem', color: 'var(--c-azul)', marginTop: 2 }}>
        Varias combinaciones de facturas electrónicas calzan con este pago: revisalo en Inventario → 🔗 Cruce de compras.
      </div>
    )
  }
  const confirmar = async () => {
    if (!window.confirm(`¿Este pago cubre ${s.ids.length} facturas electrónicas (suma ${monto(s.suma, s.moneda)})?\n\nSolo las une en el cruce: no paga ni cambia el monto.`)) return
    setEstado('ocupado')
    try {
      const { confirmarPagoGrupo } = await import('../../shared/api/feCruce')
      const r = await confirmarPagoGrupo(pago.id, s.ids)
      if (r.ok) { setEstado('libre'); onConfirmado() } else setEstado(r.error)
    } catch {
      setEstado('No se pudo confirmar el pago agrupado.')
    }
  }
  return (
    <div data-sugerencia-grupo="una" style={{ fontSize: '0.68rem', color: 'var(--c-azul)', marginTop: 2 }}>
      Este pago cubre {s.ids.length} facturas electrónicas (suma {monto(s.suma, s.moneda)}).{' '}
      <button className="tips-btn-ghost" style={{ fontSize: '0.66rem', padding: '0.1rem 0.45rem' }} disabled={estado === 'ocupado'} onClick={() => void confirmar()}>
        Confirmar
      </button>
      {estado !== 'libre' && estado !== 'ocupado' && <div style={{ color: 'var(--c-laca)' }}>{estado}</div>}
    </div>
  )
}
