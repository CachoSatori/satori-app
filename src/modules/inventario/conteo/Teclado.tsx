// Teclado numérico propio del conteo (no abre el teclado del sistema: en tablet tapa media pantalla y cambia de idioma).
// Botella abierta: lo tecleado son las cerradas y ¼ ½ ¾ suman la abierta (solo envases: `admiteFraccion`). «No hay (0)» es el único cero explícito.
// Orden de teléfono (1-2-3 arriba, «, 0 ⌫» abajo), no de calculadora: pedido del dueño, 14-dic.
// Solo muestra y avisa qué se tocó: qué número queda lo decide `tecleo.ts`.
import { FRACCIONES, type Fraccion, type Medida } from './conteoLogica'
import type { Tecla } from './tecleo'

/** Teclas del bloque numérico en el orden en que se ven (grilla de 3 columnas); el ⌫ cierra la última fila. */
const NOMBRE_MEDIDA: Readonly<Record<Medida, string>> = { g: 'gramos', kg: 'kilos', ml: 'ml', L: 'litros' }
const TECLAS_TELEFONO = ['1', '2', '3', '4', '5', '6', '7', '8', '9', ',', '0'] as const

export function Teclado({ texto, fraccion, conFraccion, intacto = false, unidad, medidas = [], medida = null, equivale, onMedida, onTecla, onFraccion, onNoHay, onListo, onVaciar }: {
  texto: string
  fraccion: Fraccion | null
  /** ¿Se ofrecen ¼ ½ ¾? Sin ellos la fila queda del mismo alto: las teclas no se mueven al pasar de un producto a otro. */
  conFraccion: boolean
  /** Lo que se ve es lo que ya había y nadie tocó nada: se marca, porque la primera tecla de número lo reemplaza. */
  intacto?: boolean
  unidad: string
  /** En qué se puede decir lo pesado o medido (`medidasDe`; la primera es la propuesta). Vacío: no se ofrece «Lo pesé». */
  medidas?: readonly Medida[]
  /** Se está tecleando un peso o volumen; `equivale`: cuántos paquetes son («1,5 ud»). */
  medida?: Medida | null
  equivale?: string
  onMedida?: (m: Medida | null) => void
  onTecla: (k: Tecla) => void
  onFraccion: (f: Fraccion) => void
  /** Sin él no aparece «No hay (0)» (A2: en «+ Sumar» no tiene sentido); su lugar queda vacío: los otros botones no se corren. */
  onNoHay?: () => void
  onListo: () => void
  onVaciar: () => void
}) {
  const muestra = fraccion !== null
    ? `${texto && texto !== '0' ? `${texto} ` : ''}${FRACCIONES.find(f => f.valor === fraccion)?.texto ?? ''}`
    : ((texto.startsWith(',') ? `0${texto}` : texto) || '—')
  return (
    <div className="cnt-teclado" data-testid="teclado">
      <div className="cnt-pantallita" aria-live="polite">
        <span data-testid="tecleado" className={intacto && muestra !== '—' ? 'cnt-cargado' : undefined}>{muestra}</span> <small>{medida ?? unidad}</small>{medida && <span className="cnt-equivale" data-testid="equivale"> = {equivale}</span>}
      </div>
      <div className="cnt-teclas">
        {TECLAS_TELEFONO.map(d => (
          <button key={d} type="button" className="cnt-tecla" onClick={() => onTecla(d)}
            disabled={d === ',' && fraccion !== null && !intacto} aria-label={d === ',' ? 'coma' : d}>{d}</button>
        ))}
        <button type="button" className="cnt-tecla" aria-label="borrar" onClick={() => onTecla('borrar')}>⌫</button>
      </div>
      {medida ? (
        // mismo alto y «g» donde estaba «Lo pesé»: un doble toque repite lo mismo
        <div className="cnt-fila-fracciones" role="group" aria-label="En qué lo mediste">
          <button type="button" className="cnt-tecla chica" onClick={() => onMedida?.(null)}>‹ Contar</button>
          {[...medidas].reverse().map(m => (
            <button key={m} type="button" aria-pressed={medida === m} className={`cnt-tecla chica${medida === m ? ' activa' : ''}`}
              onClick={() => onMedida?.(m)}>{NOMBRE_MEDIDA[m]}</button>
          ))}
        </div>
      ) : (
        <div className="cnt-fila-fracciones" data-testid={conFraccion ? undefined : 'sin-fracciones'}>
          {!conFraccion && <span className="cnt-etq">Sin ¼ ½ ¾: los decimales van con la coma</span>}
          {conFraccion && <div className="cnt-fracciones" role="group" aria-label="Botella abierta">
            <span className="cnt-etq">{medidas.length > 0 ? 'Abierta' : 'Botella abierta'}</span>
            {FRACCIONES.map(f => (
              <button key={f.valor} type="button" aria-pressed={fraccion === f.valor}
                className={`cnt-tecla chica${fraccion === f.valor ? ' activa' : ''}`}
                onClick={() => onFraccion(f.valor)}>{f.texto}</button>
            ))}
          </div>}
          {medidas.length > 0 && <button type="button" className="cnt-tecla chica cnt-lo-pese" onClick={() => onMedida?.(medidas[0])}>
            {medidas.includes('g') ? 'Lo pesé' : 'Lo medí'}</button>}
        </div>
      )}
      <div className="cnt-fila-acciones">
        {onNoHay ? <button type="button" className="cnt-accion" data-contesta="" onClick={onNoHay}>No hay (0)</button> : <span aria-hidden="true" />}
        <button type="button" className="cnt-accion texto" onClick={onVaciar}>Dejar vacío</button>
        <button type="button" className="cnt-accion primaria" onClick={onListo}>Listo ›</button>
      </div>
    </div>
  )
}
