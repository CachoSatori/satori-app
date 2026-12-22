// Teclado numérico propio del conteo (no abre el teclado del sistema: en tablet tapa media pantalla y cambia de idioma).
// Botella abierta: lo tecleado son las cerradas y ¼ ½ ¾ suman la abierta (solo envases: `admiteFraccion`). «No hay (0)» es el único cero explícito.
// Orden de teléfono (1-2-3 arriba, «, 0 ⌫» abajo), no de calculadora: pedido del dueño, 14-dic.
import { FRACCIONES, type Fraccion } from './conteoLogica'

/** Teclas del bloque numérico en el orden en que se ven (grilla de 3 columnas); el ⌫ cierra la última fila. */
const TECLAS_TELEFONO = ['1', '2', '3', '4', '5', '6', '7', '8', '9', ',', '0'] as const

export function Teclado({ texto, fraccion, conFraccion, reemplaza = null, unidad, onTexto, onFraccion, onNoHay, onListo, onVaciar }: {
  texto: string
  fraccion: Fraccion | null
  /** ¿Se ofrecen ¼ ½ ¾? Sin ellos la fila queda del mismo alto: las teclas no se mueven al pasar de un producto a otro. */
  conFraccion: boolean
  /**
   * Lo que se ve ya estaba anotado: la primera tecla de número lo reemplaza (12 y «5» → 5, no 125). `todo`: nadie tocó nada
   * todavía. `entero`: ya se tocó una fracción, que se conserva (12, «½», «5» → 5 ½).
   */
  reemplaza?: 'todo' | 'entero' | null
  unidad: string
  onTexto: (t: string) => void
  /** Quien lo usa le saca los decimales a lo tecleado: la fracción va con las cerradas enteras. */
  onFraccion: (f: Fraccion | null) => void
  /** Sin él no aparece «No hay (0)» (A2: en «+ Sumar» no tiene sentido). */
  onNoHay?: () => void
  onListo: () => void
  onVaciar: () => void
}) {
  const tecla = (d: string) => {
    if (reemplaza === 'todo' && fraccion !== null) onFraccion(null)
    // «,» sola (se ve «0,») no es un número: «Listo» sin decimales deja lo que estaba
    if (reemplaza !== null) { onTexto(d); return }
    if (d === ',') { if (!texto.includes(',') && fraccion === null) onTexto((texto || '0') + ','); return }
    const [ent, dec] = texto.split(',')
    if (dec !== undefined ? dec.length >= 3 : (ent ?? '').length >= 6) return
    onTexto(texto === '0' ? d : texto + d)
  }
  const muestra = fraccion !== null
    ? `${texto && texto !== '0' ? `${texto} ` : ''}${FRACCIONES.find(f => f.valor === fraccion)?.texto ?? ''}`
    : ((texto.startsWith(',') ? `0${texto}` : texto) || '—')
  return (
    <div className="cnt-teclado" data-testid="teclado">
      <div className="cnt-pantallita" aria-live="polite">
        <span data-testid="tecleado" className={reemplaza === 'todo' ? 'cnt-cargado' : undefined}>{muestra}</span> <small>{unidad}</small>
      </div>
      <div className="cnt-teclas">
        {TECLAS_TELEFONO.map(d => (
          <button key={d} type="button" className="cnt-tecla" onClick={() => tecla(d)}
            disabled={d === ',' && fraccion !== null && reemplaza !== 'todo'} aria-label={d === ',' ? 'coma' : d}>{d}</button>
        ))}
        <button type="button" className="cnt-tecla" aria-label="borrar" onClick={() => onTexto(texto.slice(0, -1))}>⌫</button>
      </div>
      {!conFraccion && <div className="cnt-fila-fracciones" data-testid="sin-fracciones"><span className="cnt-etq">Sin ¼ ½ ¾: los decimales van con la coma</span></div>}
      {conFraccion && <div className="cnt-fila-fracciones" role="group" aria-label="Botella abierta">
        <span className="cnt-etq">Botella abierta</span>
        {FRACCIONES.map(f => (
          <button key={f.valor} type="button" aria-pressed={fraccion === f.valor}
            className={`cnt-tecla chica${fraccion === f.valor ? ' activa' : ''}`}
            onClick={() => onFraccion(fraccion === f.valor ? null : f.valor)}>{f.texto}</button>
        ))}
      </div>}
      <div className="cnt-fila-acciones">
        {onNoHay && <button type="button" className="cnt-accion" onClick={onNoHay}>No hay (0)</button>}
        <button type="button" className="cnt-accion texto" onClick={onVaciar}>Dejar vacío</button>
        <button type="button" className="cnt-accion primaria" onClick={onListo}>Listo ›</button>
      </div>
    </div>
  )
}
