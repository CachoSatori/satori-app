// «¿Lo mandaste?» de un pedido copiado: copiar no es mandar, así que lo cierra una persona. Es una marca de este aparato y de hoy
// (la base no guarda pedidos). «Volver atrás» deshace el último paso: mandado → copiado → por pedir. La usan la lista y el Inicio.
import { marcarCopiado, type MarcaPedido } from './quePedirLogica'

export function ConfirmarMandado({ usuario, local, proveedor, nombre, hoy, marca, onCambio }: {
  usuario: string; local: string; proveedor: string; nombre: string; hoy: string; marca: MarcaPedido; onCambio: () => void
}) {
  const poner = (m: MarcaPedido | null) => { marcarCopiado(usuario, local, proveedor, hoy, m); onCambio() }
  return (
    <span className="qp-mandado" role="group" aria-label={`Pedido de ${nombre}`}>
      {marca.mandado === null && <button type="button" className="btn-secondary" onClick={() => poner({ ...marca, mandado: Date.now() })}>Sí, lo mandé</button>}
      <button type="button" className="btn-secondary" onClick={() => poner(marca.mandado === null ? null : { ...marca, mandado: null })}>
        {marca.mandado === null ? 'No, volver a pedir' : 'Volver atrás'}</button>
    </span>
  )
}
