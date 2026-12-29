// Los productos sin respuesta, uno por uno (302). Los usan el lugar, «Terminar conteo» y la lista de «Cerrar conteo». Nunca hay «todos en 0».
import { NO_ESTA, NO_HAY, VACIO, resuelto, unidadTexto, valorTexto, type ProductoConteo, type ValorLinea } from './conteoLogica'
import { NoEsta } from './NoEsta'

/** Al lado de «guardar a medias», siempre a la vista: cuántos productos quedan sin responder. */
export const CuantosFaltan = ({ n }: { n: number }) => <span className="cnt-faltan cnt-cuantos" data-testid="cuantos-faltan">{n === 1 ? 'Falta 1 producto' : `Faltan ${n} productos`}</span>

/** 302 · los dos toques de un producto sin número. Ninguno viene marcado; se marca el elegido. */
export function Salidas({ p, lugar, valor, sinCero, onAbrir, onResponder }: {
  p: ProductoConteo; lugar: string; valor: ValorLinea; sinCero?: boolean; onAbrir?: () => void; onResponder: (producto: string, v: ValorLinea) => void
}) {
  // quedan en su lugar después de contestar: un doble toque repite la MISMA respuesta, nunca contesta el producto de abajo
  return (
    <>
      {!sinCero && <button type="button" className="cnt-salida" aria-pressed={valor.cantidad === 0} aria-label={`No hay (0): ${p.nombre}`} data-testid={`no-hay-${p.id}`} onClick={() => onResponder(p.id, NO_HAY)}>No hay (0)</button>}
      <NoEsta key={p.id} p={p} lugar={lugar} puesto={valor.no_esta === true} className="cnt-salida" etiqueta={`No está en este lugar: ${p.nombre}`} testid={`no-esta-${p.id}`} onAbrir={onAbrir} onSi={() => onResponder(p.id, NO_ESTA)} />
    </>
  )
}

/** 302 · número, «No hay (0)» o «No está en este lugar», producto por producto. */
export function SinResponder({ lugar, productos, valores, enLista, onResponder, onNumero }: {
  lugar: string; productos: readonly ProductoConteo[]; valores: Readonly<Record<string, ValorLinea>>
  /** Dentro de «Cerrar conteo»: el lugar y la explicación ya están arriba. */
  enLista?: {
    /** Con muchos sin número no se ofrece el 0 de un toque: el 0 se pone producto por producto, desde «Poner número». */
    sinCero: boolean
    /** Por qué está en la lista, si no es «sin responder» (un número en duda, «no está» que no vale). */
    motivo: (p: ProductoConteo) => string | null
  }
  onResponder: (producto: string, v: ValorLinea) => void; onNumero: (producto: string) => void
}) {
  const faltan = productos.filter(p => !resuelto(valores[p.id])).length
  // Nada de lo que está arriba o en la lista cambia de alto al contestar: la fila contestada queda, con su respuesta.
  return (
    <div className="cnt-sin-responder" data-testid="sin-responder">
      {!enLista && <>
        <p><strong>{lugar}</strong></p>
        <p className="cnt-faltan" role="status">{faltan === 0 ? 'Todos respondidos.' : faltan === 1 ? 'Falta responder 1.' : `Falta responder ${faltan}.`}</p>
        <p className="cnt-nota">Elegí uno por uno. «No hay (0)»: su lugar es este, pero se terminó. «No está en este lugar»: se guarda en otro lado.</p>
      </>}
      <ul>
        {productos.map(p => {
          const v = valores[p.id] ?? VACIO
          const motivo = enLista?.motivo(p) ?? null
          const ponerNumero = motivo && v.cantidad !== null ? 'Revisar el número' : 'Poner número'
          return (
          <li key={p.id} data-fila={p.id} data-testid={`falta-${p.id}`}>
            <span className="cnt-producto-nombre">{p.nombre} <small className="cnt-nota">{unidadTexto(p)}</small></span>
            <span className="cnt-respuesta" data-testid={`respuesta-${p.id}`}>
              {motivo ? <span className="cnt-motivo">{motivo}</span> : !resuelto(v) ? <span className="cnt-nota">Sin responder</span> : (
                <><strong>✓ {v.no_esta ? 'No está en este lugar' : v.cantidad === 0 ? 'No hay (0)' : valorTexto(v)}</strong>{' '}
                  <button type="button" className="cnt-link" aria-label={`Cambiar: ${p.nombre}`} onClick={() => onResponder(p.id, VACIO)}>cambiar</button></>
              )}
            </span>
            <span className="cnt-salidas">
              <button type="button" className="cnt-salida" aria-label={`${ponerNumero}: ${p.nombre}`} onClick={() => onNumero(p.id)}>{ponerNumero}</button>
              <Salidas p={p} lugar={lugar} valor={v} sinCero={enLista?.sinCero} onResponder={onResponder} />
            </span>
          </li>
          )
        })}
      </ul>
    </div>
  )
}
