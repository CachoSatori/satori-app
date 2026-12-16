// (16-dic, mig 272) Ficha del proveedor → «Factura solo electrónica: genera su pendiente». Solo el dueño la cambia; el resto
// la ve de solo lectura. Ver marcaFacturaElectronica.ts. Quien la usa le pone key={proveedor} (estado nuevo por proveedor).
import { useEffect, useState } from 'react'
import { dateCR } from '../../shared/utils'
import { cambiarMarcaFe, leerMarcaFe, puedeMarcarFe, puedeVerMarcaFe, SIN_MARCA, type MarcaFe } from './marcaFacturaElectronica'

const GRIS = { fontSize: '0.75rem', color: 'var(--c-gris)' } as const

export const TEXTO_CONFIRMAR_MARCA =
  'Desde ahora, cada factura electrónica que llegue de este proveedor crea sola su transferencia pendiente en Caja → Pendientes ' +
  '(en la moneda de la factura y con su vencimiento). Las facturas anteriores no. ¿Marcar?'
export const TEXTO_CONFIRMAR_DESMARCA =
  'Las facturas nuevas de este proveedor dejan de crear su pendiente. Los pendientes ya creados quedan en Caja. ¿Sacar la marca?'

export default function MarcaFacturaElectronica({ supplierId, rol }: { supplierId: string; rol: string | null | undefined }) {
  const [marca, setMarca] = useState<MarcaFe | null>(null)
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ver = puedeVerMarcaFe(rol)
  const editable = puedeMarcarFe(rol)

  useEffect(() => {
    if (!ver) return
    let vivo = true
    void leerMarcaFe(supplierId).then(m => { if (vivo) setMarca(m) })
    return () => { vivo = false }
  }, [supplierId, ver])

  if (!ver) return null
  const m = marca ?? SIN_MARCA

  const cambiar = async (activo: boolean) => {
    if (!editable || guardando) return
    if (!window.confirm(activo ? TEXTO_CONFIRMAR_MARCA : TEXTO_CONFIRMAR_DESMARCA)) return
    setGuardando(true); setError(null)
    try { setMarca(await cambiarMarcaFe(supplierId, activo)) }
    catch (e) { setError(e instanceof Error ? e.message : 'No se pudo guardar la marca') }
    finally { setGuardando(false) }
  }

  return (
    <div data-marca-fe={m.activo ? 'si' : 'no'} style={{ marginTop: '0.6rem' }}>
      <label style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', fontSize: '0.85rem', fontWeight: 600 }}>
        <input type="checkbox" checked={m.activo} disabled={!editable || guardando || marca === null}
          onChange={e => void cambiar(e.target.checked)} aria-label="Factura solo electrónica: genera su pendiente" />
        🧾 Factura solo electrónica: genera su pendiente
      </label>
      <p style={GRIS}>
        {m.activo
          ? `Cada factura electrónica que llega crea su transferencia pendiente en Caja${m.desde ? ` (desde el ${dateCR(m.desde)})` : ''}` +
            `${m.cuenta ? ` · cuenta de gasto ${m.cuenta}` : ''}.`
          : 'Para servicios sin factura física (agua, internet, alquileres): al llegar la factura electrónica se crea el pendiente en Caja.'}
        {!editable && ' 🔒 La marca la pone o la saca el dueño.'}
      </p>
      {error && <p role="alert" style={{ ...GRIS, color: 'var(--c-laca)' }}>{error}</p>}
    </div>
  )
}
