// Caja → «Proveedores» pasa a ser la puerta al módulo /proveedores (Proveedores PR 5).
//
//   · Todos: «Abrir Proveedores» lleva al módulo (ficha, por pagar, historial de pagos, foto y reenvío).
//   · Cajero: solo la puerta. En el módulo ve lo por pagar y lee el saldo a favor; no ve facturas, cuenta corriente,
//     cruce ni el destino de las facturas. Sigue pagando desde «Pendientes», como siempre.
//   · Owner, contador y manager: la lista de siempre queda debajo de «Ver la lista anterior», hasta que salga (D-9 a: una
//     semana después de la limpieza). En este PR no se borra nada de Caja.
import { useState, type ReactNode } from 'react'

export const TEXTO_PUERTA = 'Los proveedores ahora tienen su propio módulo: datos, lo por pagar, historial de pagos, foto de la factura y reenvío del comprobante.'

export default function PuertaProveedores({ rol, irAlModulo, children }: {
  rol: string | null | undefined
  irAlModulo: () => void
  /** La lista vieja de Caja (no la ve el cajero). */
  children: ReactNode
}) {
  const [vieja, setVieja] = useState(false)
  const esCajero = rol === 'cajero'
  return (
    <div data-bloque="puerta-proveedores">
      <div className="cd-prov-card" style={{ padding: '1rem', marginBottom: '1rem' }}>
        <p style={{ margin: '0 0 0.75rem', fontSize: '0.85rem' }}>{TEXTO_PUERTA}</p>
        <button type="button" className="tips-btn-teal" onClick={irAlModulo}>Abrir Proveedores →</button>
        {esCajero && (
          <p style={{ margin: '0.75rem 0 0', fontSize: '0.75rem', color: 'var(--c-gris)' }}>
            Para pagar a un proveedor, seguí usando «Pendientes».
          </p>
        )}
      </div>
      {!esCajero && (
        <>
          <button type="button" className="vt-range-btn" aria-expanded={vieja} onClick={() => setVieja(v => !v)}>
            {vieja ? 'Ocultar la lista anterior' : 'Ver la lista anterior'}
          </button>
          {vieja && <div style={{ marginTop: '1rem' }}>{children}</div>}
        </>
      )}
    </div>
  )
}
