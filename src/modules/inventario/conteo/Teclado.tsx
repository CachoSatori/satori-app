// Teclado numérico propio del conteo (no abre el teclado del sistema: en tablet tapa media pantalla y cambia de idioma).
// Botella abierta: lo tecleado son las cerradas y ¼ ½ ¾ suman la abierta. «No hay (0)» es el único cero explícito.
import { FRACCIONES, type Fraccion } from './conteoLogica'

export function Teclado({ texto, fraccion, unidad, onTexto, onFraccion, onNoHay, onListo, onVaciar }: {
  texto: string
  fraccion: Fraccion | null
  unidad: string
  onTexto: (t: string) => void
  onFraccion: (f: Fraccion | null) => void
  onNoHay: () => void
  onListo: () => void
  onVaciar: () => void
}) {
  const tecla = (d: string) => {
    if (d === ',') { if (!texto.includes(',') && fraccion === null) onTexto((texto || '0') + ','); return }
    const [ent, dec] = texto.split(',')
    if (dec !== undefined ? dec.length >= 3 : (ent ?? '').length >= 6) return
    onTexto(texto === '0' ? d : texto + d)
  }
  const muestra = fraccion !== null
    ? `${texto && texto !== '0' ? `${texto} ` : ''}${FRACCIONES.find(f => f.valor === fraccion)?.texto ?? ''}`
    : (texto || '—')
  return (
    <div className="cnt-teclado" data-testid="teclado">
      <div className="cnt-pantallita" aria-live="polite">
        <span data-testid="tecleado">{muestra}</span> <small>{unidad}</small>
      </div>
      <div className="cnt-teclas">
        {['7', '8', '9', '4', '5', '6', '1', '2', '3', ',', '0'].map(d => (
          <button key={d} type="button" className="cnt-tecla" onClick={() => tecla(d)}
            disabled={d === ',' && fraccion !== null} aria-label={d === ',' ? 'coma' : d}>{d}</button>
        ))}
        <button type="button" className="cnt-tecla" aria-label="borrar" onClick={() => onTexto(texto.slice(0, -1))}>⌫</button>
      </div>
      <div className="cnt-fila-fracciones" role="group" aria-label="Botella abierta">
        <span className="cnt-etq">Botella abierta</span>
        {FRACCIONES.map(f => (
          <button key={f.valor} type="button" aria-pressed={fraccion === f.valor}
            className={`cnt-tecla chica${fraccion === f.valor ? ' activa' : ''}`}
            onClick={() => {
              onFraccion(fraccion === f.valor ? null : f.valor)
              if (texto.includes(',')) onTexto(texto.split(',')[0])
            }}>{f.texto}</button>
        ))}
      </div>
      <div className="cnt-fila-acciones">
        <button type="button" className="cnt-accion" onClick={onNoHay}>No hay (0)</button>
        <button type="button" className="cnt-accion texto" onClick={onVaciar}>Dejar vacío</button>
        <button type="button" className="cnt-accion primaria" onClick={onListo}>Listo ›</button>
      </div>
    </div>
  )
}
