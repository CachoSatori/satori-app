// Aviso grande de fecha (incidente 27/28-nov): se va a cerrar o abrir con una fecha más nueva que un día que sigue
// sin cerrar. Lo primario es volver al día pendiente; seguir con la otra fecha es un segundo botón. Solo presentación.
import { fechaCorta } from './fechaPendiente'

interface Props {
  accion: 'cerrar' | 'abrir'
  fecha: string
  pendiente: string
  /** (31-dic) Abriendo: el día pendiente ni siquiera tiene Caja Diaria → lo primario es abrir la de ese día. */
  sinCaja?: boolean
  /** Con `sinCaja`: tocar afuera solo cierra el aviso (no cambia el día elegido). */
  onCerrar?: () => void
  onVolver: () => void
  onSeguir: () => void
}

export default function AvisoFechaPendiente({ accion, fecha, pendiente, sinCaja, onCerrar, onVolver, onSeguir }: Props) {
  const f = fechaCorta(fecha)
  const p = fechaCorta(pendiente)
  return (
    <div className="cd-modal-overlay" onClick={sinCaja && onCerrar ? onCerrar : onVolver}>
      <div className="cd-modal" role="alertdialog" aria-modal="true" aria-labelledby="aviso-fecha-titulo"
        data-testid="aviso-fecha-pendiente" onClick={e => e.stopPropagation()}
        style={{ border: '2px solid var(--c-laca)' }}>
        <div id="aviso-fecha-titulo" className="cd-modal-title" style={{ fontSize: '1.15rem', lineHeight: 1.35, color: 'var(--c-laca)' }}>
          {accion === 'cerrar'
            ? `Vas a cerrar el ${f}, pero el ${p} todavía no está cerrado. ¿Seguro?`
            : sinCaja ? `Vas a abrir la Caja Diaria del ${f}, pero el ${p} quedó sin caja. ¿Seguro?`
            : `Vas a abrir la Caja Diaria del ${f}, pero el ${p} todavía no está cerrado. ¿Seguro?`}
        </div>
        <div style={{ fontSize: '0.86rem', margin: '0.5rem 0 1rem', lineHeight: 1.45 }}>
          {accion === 'cerrar'
            ? `Si el restaurante cerró pasada la medianoche, lo que estás cerrando es del ${p}: volvé a esa fecha.`
            : sinCaja ? `Después no vas a poder abrir la del ${p} mientras la del ${f} esté abierta, y sin ella no se puede hacer el Cierre del día del ${p}. Si ese día se trabajó, abrí primero la del ${p}.`
            : `Si todavía es la noche del ${p} (pasada la medianoche), no abras otra caja: primero hacé el Cierre del día del ${p}.`}
        </div>
        {/* (#390, Menor 6) La salida de un día viejo: el aviso sale mientras ese día siga sin cierre completo. */}
        {!sinCaja && <div style={{ fontSize: '0.8rem', margin: '-0.5rem 0 1rem', lineHeight: 1.4, color: 'var(--c-gris)' }}>
          Este aviso sale mientras el {p} no tenga el cierre completo. Para que no salga más, hacé el Cierre del día del {p}
          (lo encontrás en la alerta de días sin cierre). Si elegís seguir, no se vuelve a preguntar por el {f} mientras sigas en Caja (al salir de Caja o recargar, vuelve a preguntar).
        </div>}
        <div className="cd-modal-actions">
          <button type="button" className="tips-btn-ghost" style={{ whiteSpace: 'nowrap' }} onClick={onSeguir}>{sinCaja ? `Abrir igual la del ${f}` : `Sí, es el ${f}`}</button>
          <button type="button" className="cd-btn-green" style={{ whiteSpace: 'nowrap' }} autoFocus onClick={onVolver}>{sinCaja ? `Abrir la del ${p}` : `Volver al ${p}`}</button>
        </div>
      </div>
    </div>
  )
}
