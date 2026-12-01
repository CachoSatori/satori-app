// AUD-262: «1.250» escrito a mano no se guarda sin elegir cuál de las dos lecturas es (la pestaña «🧮 Líneas y costos»
// muestra los montos con punto de miles y `numeroDe` lee el punto como decimal). La lógica pura es `dudaDeMiles`.
import type { DudaMiles } from '../../shared/cuadrosNumericos'

/** AUD-262: «1.250» no se guarda sin elegir cuál de las dos lecturas es (la pantalla muestra los montos con punto de miles). */
export default function PreguntaMiles({ nombre, d, ocupado, onElegir }: { nombre: string; d: DudaMiles; ocupado: boolean; onElegir: (texto: string) => void }) {
  return (
    <div data-duda-miles={nombre} role="alert" style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center', marginTop: '0.4rem', fontSize: '0.85rem', color: 'var(--c-laca)' }}>
      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>«{nombre}»: escribiste «{d.texto}». ¿{d.pregunta}?</span>
      <button className="tips-btn-ghost" disabled={ocupado} onClick={() => onElegir(d.milesTexto)}>{d.milesTexto} ({d.milesLetras})</button>
      <button className="tips-btn-ghost" disabled={ocupado} onClick={() => onElegir(d.decimalTexto)}>{d.decimalTexto} ({d.decimalLetras})</button>
    </div>
  )
}
