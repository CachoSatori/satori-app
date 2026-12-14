// (14-dic, decisión del dueño) «Posible pago repetido» en Caja → Pendientes y en la ficha del proveedor (/proveedores).
// Lee los pares de la base (mig 266, caja_pagos_repetidos): mismo proveedor, monto y día CR, sin confirmar como «es otro
// pago». Sale de la lista cuando alguien toca «Es otro pago» (queda quién y cuándo) o cuando se borra uno de los dos (el
// borrado sigue siendo el de siempre, con autorización). No bloquea nada. Sin la 266 (o sin red) no muestra nada.
import { useEffect, useState } from 'react'
import { fi, fd } from './cashUtils'
import { getPagosRepetidos, confirmarPagoRepetido, horaCR, type ParRepetido } from './pagoRepetido'

const ROLES = new Set(['owner', 'manager', 'contador', 'cajero'])

interface Props {
  rol?: string | null
  supplierId?: string | null   // ficha del proveedor: solo los suyos
  recarga?: unknown            // cambia → se vuelve a leer (p. ej. la lista de movimientos)
}

export default function PagosRepetidos({ rol, supplierId = null, recarga }: Props) {
  const [pares, setPares] = useState<ParRepetido[]>([])
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const puede = !!rol && ROLES.has(rol)

  useEffect(() => {
    if (!puede) return
    let vivo = true
    getPagosRepetidos().then(p => { if (vivo) setPares(p) })
    return () => { vivo = false }
  }, [puede, recarga])

  const lista = supplierId ? pares.filter(p => p.supplier_id === supplierId) : pares
  if (!puede || lista.length === 0) return null

  const esOtro = async (p: ParRepetido) => {
    setOcupado(p.mov_a + p.mov_b); setError(null)
    const ok = await confirmarPagoRepetido(p.mov_b, [p.mov_a], 'Confirmado en Pendientes')
    setOcupado(null)
    if (ok) setPares(prev => prev.filter(x => !(x.mov_a === p.mov_a && x.mov_b === p.mov_b)))
    else setError('No se pudo guardar. Revisá la conexión y probá de nuevo.')
  }

  return (
    <section role="region" aria-label="Posibles pagos repetidos" className="pago-repetido-lista"
      style={{ marginBottom: '1rem', padding: '0.75rem', borderRadius: 8, border: '1px solid var(--c-laca)', background: 'rgba(200, 60, 40, 0.08)' }}>
      <div style={{ fontWeight: 700, marginBottom: 4 }}>⚠ Posible pago repetido ({lista.length})</div>
      <div style={{ fontSize: '0.75rem', color: 'var(--c-gris)', marginBottom: 6 }}>
        Mismo proveedor, mismo monto y mismo día. Si se pagó una sola vez, borrá el que sobra desde Caja. Si son dos pagos de verdad, tocá «Es otro pago».
      </div>
      {error && <div role="alert" style={{ fontSize: '0.75rem', color: 'var(--c-laca)' }}>{error}</div>}
      {lista.map(p => (
        <div key={p.mov_a + p.mov_b} data-testid="par-repetido" style={{ borderTop: '1px solid rgba(0,0,0,0.08)', padding: '0.4rem 0', fontSize: '0.8rem' }}>
          <div style={{ fontWeight: 600 }}>
            {supplierId ? '' : `${p.proveedor ?? 'Proveedor'} · `}{p.dia} · {Number(p.amount_usd) > 0 ? fd(Number(p.amount_usd)) : fi(Number(p.amount_crc))}
          </div>
          {[p.a, p.b].map((x, i) => (
            <div key={i} style={{ color: 'var(--c-gris)' }}>
              {horaCR(x.hora)} · ref. «{x.referencia || 'sin referencia'}» · {x.quien ?? 'sin nombre'}{x.estado ? ` · ${x.estado}` : ''}
            </div>
          ))}
          <button className="tips-btn-ghost" style={{ marginTop: 4 }} disabled={ocupado === p.mov_a + p.mov_b} onClick={() => void esOtro(p)}>
            Es otro pago
          </button>
        </div>
      ))}
    </section>
  )
}
