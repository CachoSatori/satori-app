// «Enviar comprobante» / «Reenviar» por correo en el historial de pagos (Caja → Proveedores y /proveedores).
// (24-dic) Un correo por toque: mientras envía no acepta otro, y si no se supo si salió, volver a tocar repite el MISMO
// pedido (al proveedor no le llega dos veces). Sin avisar todavía = el envío de siempre, que tampoco se duplica.
import { useRef, useState } from 'react'
import { reenviarComprobantePago, sendPagoProveedorEmail } from '../../shared/api/cash'

export default function BotonCorreoPago({ id, avisado, alTerminar }: { id: string; avisado: boolean; alTerminar: () => void }) {
  const [enviando, setEnviando] = useState(false)
  const [duda, setDuda] = useState(false)
  const pedido = useRef<string | null>(null)

  const tocar = async () => {
    setEnviando(true); setDuda(false)
    try {
      if (avisado) {
        pedido.current ??= crypto.randomUUID()
        const salio = await reenviarComprobantePago(id, pedido.current)
        if (salio) pedido.current = null
        setDuda(!salio)
      } else {
        await sendPagoProveedorEmail([id])
      }
    } finally {
      setEnviando(false)
    }
    alTerminar()
  }

  return (
    <>
      <button type="button" onClick={() => void tocar()} disabled={enviando}
        style={{ background: 'none', border: 'none', color: 'var(--c-teal)', cursor: enviando ? 'default' : 'pointer', fontSize: '0.62rem', padding: 0, textDecoration: 'underline' }}>
        {enviando ? 'Enviando…' : avisado ? 'Reenviar' : 'Enviar comprobante'}
      </button>
      {duda && <span role="status" style={{ color: 'var(--c-oro-texto)' }}>No se pudo confirmar que saliera. Si volvés a tocar, no le llega dos veces.</span>}
    </>
  )
}
