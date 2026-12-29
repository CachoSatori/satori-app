// «Falta cerrar el conteo»: todos los lugares mandados y nadie cerró. Es lo primero que se ve al abrir la tablet, con el plazo y el botón.
import { NOMBRE_AREA, type Area } from './conteoLogica'
import { textoPlazo, type FaltaCerrar } from './cierreLogica'

export const REVISAR_Y_CERRAR = 'Terminé: revisar y cerrar'

export function PorCerrar({ area, fecha, hoy, falta, onRevisar }: { area: Area; fecha: string; hoy: string; falta: FaltaCerrar; onRevisar: () => void }) {
  return (
    <section className="cnt-por-cerrar" role="alert" data-testid={`por-cerrar-${area}`}>
      <h2>Falta cerrar el conteo de {NOMBRE_AREA[area]}</h2>
      <p>{falta.lugares === 1 ? 'El lugar ya está enviado' : `Los ${falta.lugares} lugares ya están enviados`}, pero <strong>todavía no vale</strong>: falta que el jefe lo cierre.
        {falta.sinNumero > 0 && <> {falta.sinNumero === 1 ? 'Queda 1 producto sin número.' : `Quedan ${falta.sinNumero} productos sin número.`}</>}</p>
      <p className="cnt-por-cerrar-plazo">{textoPlazo(fecha, hoy)}</p>
      <button type="button" className="cnt-accion primaria" data-testid="cerrar-conteo-boton" onClick={onRevisar}>{REVISAR_Y_CERRAR}</button>
    </section>
  )
}
