/**
 * Mig 212 (D10) — en la Bandeja, al confirmar o pagar una factura que trae su clave: si la base ya tiene notas de
 * crédito (o débito) unidas a esa factura, se avisa el total a pagar. SOLO AVISO: no bloquea, no cambia el monto que
 * escribe el cajero y no toca la Caja. La API se carga recién cuando hay clave (import dinámico); si la base no
 * responde (sin red, antes de la 212) no se dibuja nada y la pantalla queda como siempre.
 */
import { useEffect, useState } from 'react'
import type { AvisoNotas } from '../../shared/api/feCruce'
import { textoAvisoNotas } from '../../shared/fe/notas'

export default function AvisoNotasFe({ clave }: { clave: string | null | undefined }) {
  const [aviso, setAviso] = useState<AvisoNotas | null>(null)
  const k = (clave ?? '').trim()
  useEffect(() => {
    if (!/^\d{50}$/.test(k)) return
    let vivo = true
    void import('../../shared/api/feCruce')
      .then(m => m.getAvisoNotas(k))
      .then(r => { if (vivo) setAviso(r.ok ? r.data : null) })
      .catch(() => { if (vivo) setAviso(null) })
    return () => { vivo = false }
  }, [k])
  const texto = /^\d{50}$/.test(k) ? textoAvisoNotas(aviso) : null
  if (!texto) return null
  return (
    <div data-aviso-notas role="status" style={{ marginTop: '0.75rem', padding: '0.6rem 0.8rem', borderRadius: 4, background: 'rgba(200,160,48,.08)',
                                                   border: '1px solid #c8a030', fontSize: '0.82rem', fontWeight: 600 }}>
      ⓘ {texto}
    </div>
  )
}
