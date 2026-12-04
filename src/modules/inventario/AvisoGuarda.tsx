/**
 * Contenido por unidad, pieza 2 (SPEC-contenido-por-unidad §3.3, §3.4): el aviso de la guarda de presentación en una
 * línea. Lo usan «Por factura» (propuesta y elección a mano), «Productos → Cambiar» y la confirmación de fotos.
 *
 * No bloquea: ofrece primero «Es otro artículo» y después «Asociar igual», que pide un SEGUNDO toque («Sí, asociar
 * igual»). La línea con aviso nunca entra en un lote (lo decide `motivoFueraDeLote`, no este componente).
 */
import { useState } from 'react'
import { textosGuarda, type GuardaLinea } from '../../shared/fe/guardaIngesta'

export default function AvisoGuarda({ guarda, ocupado, onEsOtro, onAsociarIgual, textoEsOtro = 'Es otro artículo' }: {
  guarda: GuardaLinea
  ocupado: boolean
  /** abre la elección de otro artículo (o crear uno nuevo) */
  onEsOtro: () => void
  /** null: todavía falta un dato (p. ej. el factor) y no se puede asociar */
  onAsociarIgual: (() => void) | null
  textoEsOtro?: string
}) {
  const [seguro, setSeguro] = useState(false)
  if (!guarda.fueraDeLote) return null
  const titulo = guarda.contenido && guarda.nombre ? 'A confirmar: otro contenido y un nombre que no se parece'
    : guarda.contenido ? 'A confirmar: otro contenido' : 'A confirmar: el nombre no se parece'
  return (
    <div data-bloque="guarda-presentacion" data-aviso={guarda.aviso ?? ''} onClick={e => e.stopPropagation()}
      style={{ color: 'var(--c-laca)', marginTop: '0.3rem' }}>
      <strong>{titulo}.</strong> {textosGuarda(guarda).join(' ')} Puede ser otro artículo. No entra en «Aceptar las N sugeridas».
      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginTop: '0.3rem', alignItems: 'center' }}>
        <button className="tips-btn-ghost" disabled={ocupado} onClick={() => { setSeguro(false); onEsOtro() }}>{textoEsOtro}</button>
        {onAsociarIgual && (seguro ? (
          <>
            <span>¿Seguro que es este artículo?</span>
            <button className="tips-btn" disabled={ocupado} onClick={() => { setSeguro(false); onAsociarIgual() }}>Sí, asociar igual</button>
            <button className="tips-btn-ghost" disabled={ocupado} onClick={() => setSeguro(false)}>No</button>
          </>
        ) : (
          <button className="tips-btn-ghost" disabled={ocupado} onClick={() => setSeguro(true)}>Asociar igual</button>
        ))}
      </div>
    </div>
  )
}
