// «Enviar comprobante» / «Reenviar» por correo en el historial de pagos (Caja → Proveedores y /proveedores).
// (24-dic) Un correo por toque: mientras envía no acepta otro. Si no se supo si salió, volver a tocar repite el MISMO
// pedido, que es lo que menos lo duplica (no lo garantiza: puede cambiar un dato, pasar un día o recargarse la app); si lo
// rechazaron, el próximo intento es uno nuevo. Cuando el pago pasa a estar avisado, lo anterior se olvida: aviso, duda y marcas.
import { useRef, useState } from 'react'
import { enviarComprobanteAMano, type ResultadoCorreo } from '../../shared/api/cash'

const AVISO: Record<Exclude<ResultadoCorreo, 'salio'>, string> = {
  rechazado: 'El correo fue rechazado: no salió. Revisá la dirección del proveedor y volvé a intentarlo.',
  fallo: 'No salió. Volvé a intentarlo.',
  duda: 'No pudimos confirmar que el correo saliera. Preguntale al proveedor si le llegó antes de volver a tocar: podría recibirlo repetido.',
}

export default function BotonCorreoPago({ id, avisado, alTerminar }: { id: string; avisado: boolean; alTerminar: () => void }) {
  const [enviando, setEnviando] = useState(false)
  const [aviso, setAviso] = useState<{ texto: string; avisado: boolean } | null>(null)
  const reenvio = useRef<string | null>(null)
  const intento = useRef<string | null>(null)
  const huboDuda = useRef(false)   // tras una duda, un rechazo no prueba que la anterior no salió: se sigue con el mismo pedido
  const era = useRef(avisado)

  const pedir = async (marca: { reenvio?: string; intento?: string }): Promise<ResultadoCorreo> => {
    const r = await enviarComprobanteAMano(id, marca)
    if (r === 'rechazado' && huboDuda.current) return 'duda'
    if (r === 'salio' || r === 'duda') huboDuda.current = r === 'duda'
    return r
  }

  const mandar = async (): Promise<ResultadoCorreo> => {
    if (era.current !== avisado) { era.current = avisado; reenvio.current = null; intento.current = null; huboDuda.current = false }
    if (avisado) {
      reenvio.current ??= crypto.randomUUID()
      const r = await pedir({ reenvio: reenvio.current })
      if (r === 'salio' || r === 'rechazado') reenvio.current = null
      return r
    }
    // El primero va sin marca, igual que el automático: si aquel salió, no sale otro. Si lo rechazan, puede ser el rechazo
    // viejo repetido: como seguro no salió, se prueba una vez más con marca nueva en este mismo toque.
    let r = await pedir(intento.current ? { intento: intento.current } : {})
    if (r === 'rechazado') {
      intento.current = crypto.randomUUID()
      r = await pedir({ intento: intento.current })
    }
    return r
  }

  const tocar = async () => {
    setEnviando(true); setAviso(null)
    const r = await mandar()
    setEnviando(false)
    setAviso(r === 'salio' ? null : { texto: AVISO[r], avisado })
    alTerminar()
  }

  return (
    <>
      <button type="button" onClick={() => void tocar()} disabled={enviando}
        style={{ background: 'none', border: 'none', color: 'var(--c-teal)', cursor: enviando ? 'default' : 'pointer', fontSize: '0.62rem', padding: 0, textDecoration: 'underline' }}>
        {enviando ? 'Enviando…' : avisado ? 'Reenviar' : 'Enviar comprobante'}
      </button>
      {/* El aviso vale para el botón que se tocó: si mientras tanto el pago quedó avisado, el correo salió y ya no corresponde. */}
      {aviso?.avisado === avisado && <span role="status" style={{ color: 'var(--c-oro-texto)' }}>{aviso.texto}</span>}
    </>
  )
}
