// «Qué pedir hoy» → «Activar proveedores» (28-dic): los que facturan y todavía no tienen días de pedido, todos en una lista, con los
// días que factura según la base. Esos son los días en que LLEGA, no en que se pide: la persona elige la demora (la app no la sabe:
// no la propone), ahí se marcan los días de pedido (los de factura menos la demora), los corrige si hace falta y toca «Activar». Nada se activa solo. Lo que se marcó en las otras filas no se pierde al activar una.
// Escribe lo mismo que la ficha del proveedor → «Pedidos» (`inv_que_pedir_dias`; la base decide rol y local).
import { useState } from 'react'
import { pedidoDiasGuardar } from '../../../shared/api/invQuePedir'
import { DEMORAS, DIAS_SEMANA, diasParaPedir, diaTexto, type ProveedorPedido } from './quePedirLogica'

export function ActivarProveedores({ local, proveedores, semanas, onActivado }: {
  local: string; proveedores: ProveedorPedido[]; semanas: number; onActivado: () => void
}) {
  const con = proveedores.filter(p => p.propuesta.length > 0), sin = proveedores.filter(p => p.propuesta.length === 0)
  const filas = (ps: ProveedorPedido[]) => (
    <ul className="cnt-lugares">{ps.map(p => <FilaActivar key={p.id} local={local} p={p} onActivado={onActivado} />)}</ul>
  )
  return (
    <div data-testid="qp-activar">
      {con.length > 0 && <>
        <p className="cnt-nota">Al elegir cuánto tarda en llegar, la app marca los días en que se le pide: el día que factura (en 6 o más de las últimas {semanas} semanas) menos esa demora. Cuenta que la factura llega con el producto: si no es así, corregilos.</p>
        {filas(con)}
      </>}
      {sin.length > 0 && (con.length > 0
        ? <details className="qp-resto"><summary>Facturan sin día fijo ({sin.length})</summary>{filas(sin)}</details>
        : <><p className="cnt-nota">Facturan sin día fijo: elegí vos los días.</p>{filas(sin)}</>)}
    </div>
  )
}

function FilaActivar({ local, p, onActivado }: { local: string; p: ProveedorPedido; onActivado: () => void }) {
  const [tocados, setTocados] = useState<number[] | null>(null)   // null = los de la app; lo que tocó la persona no se pisa
  const [demora, setDemora] = useState<number | null>(null)
  const dias = tocados ?? (demora === null ? [] : diasParaPedir(p.propuesta, demora))
  const [estado, setEstado] = useState<'guardando' | 'listo' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const falta = demora === null ? 'Falta cuánto tarda en llegar.' : dias.length === 0 ? 'Elegí al menos un día.' : null
  const activar = async () => {
    if (falta || estado) return
    setEstado('guardando'); setError(null)
    const r = await pedidoDiasGuardar(local, p.id, dias, demora)
    if (r.ok) { setEstado('listo'); onActivado() } else { setEstado(null); setError(r.error) }
  }
  return (
    <li className="qp-fila" data-activar={p.id}>
      <span><strong className="qp-nombre">{p.nombre}</strong>{' '}
        <small className="cnt-nota">{p.productos} {p.productos === 1 ? 'producto' : 'productos'} · {p.porDia.length > 0
          ? `facturó ${p.porDia.map(x => `${diaTexto(x.dia)} ${x.semanas}`).join(', ')}` : 'sin facturas con fecha'}</small></span>
      <div className="qp-activar">
        <select aria-label={`Cuánto tarda en llegar lo de ${p.nombre}`} value={demora ?? ''} disabled={estado !== null}
          onChange={e => setDemora(e.target.value === '' ? null : Number(e.target.value))}>
          <option value="">¿Cuánto tarda en llegar?</option>
          {DEMORAS.map(([n, t]) => <option key={n} value={n}>{t}</option>)}
        </select>
      </div>
      <span className="cnt-etq">{demora === null ? '¿Qué días se le pide?' : `Se le pide${tocados === null && p.propuesta.length > 0 ? ' (propuesto)' : ''}`}</span>
      <div className="qp-dias" role="group" aria-label={`Días en que se le pide a ${p.nombre}`}>
        {DIAS_SEMANA.map((nombre, i) => (
          <button key={nombre} type="button" aria-pressed={dias.includes(i + 1)} aria-label={nombre} disabled={estado !== null}
            onClick={() => setTocados(dias.includes(i + 1) ? dias.filter(y => y !== i + 1) : [...dias, i + 1].sort((a, b) => a - b))}>{nombre.slice(0, 3)}</button>
        ))}
      </div>
      <div className="qp-activar">
        <button type="button" className="cnt-accion" aria-label={`Activar ${p.nombre}`} disabled={falta !== null || estado !== null} onClick={() => void activar()}>
          {estado === 'guardando' ? 'Activando…' : estado === 'listo' ? '✓ Activado' : 'Activar'}</button>
      </div>
      {error && <p role="alert" className="cnt-nota qp-aviso">{error}</p>}
    </li>
  )
}
