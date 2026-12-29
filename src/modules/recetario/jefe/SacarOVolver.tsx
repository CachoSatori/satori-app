import { cambiada, esAgregada, type LineaRev } from './jefeLogica'
import { textoOriginal } from './revisionLocal'

/** «Quitar» (lo que agregó) o «No lleva» (lo que venía), y «Volver a como estaba» si el renglón cambió. */
export default function SacarOVolver({ linea, onSacar, onVolver }: { linea: LineaRev; onSacar: () => void; onVolver: () => void }) {
  return (
    <>
      {cambiada(linea) && <button type="button" className="cnt-accion" data-testid="rj-volver" onClick={onVolver}>Volver a como estaba: {textoOriginal(linea)}</button>}
      <button type="button" className="cnt-accion" data-testid="rj-sacar" onClick={onSacar}>{esAgregada(linea) ? 'Quitar' : 'No lleva'}</button>
      {!esAgregada(linea) && <p className="cnt-nota rj-nota-sacar">«No lleva» lo saca de la receta. Se puede deshacer.</p>}
    </>
  )
}
