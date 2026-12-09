/**
 * «Es gasto o equipo → a una cuenta» (9-dic). D3 del dueño (8-dic): comida y bebida van por artículo; un gasto es el
 * documento ENTERO a una cuenta. Una factura de una licuadora o una cafetera no es inventario: hoy aparecía como productos
 * nuevos sin categoría ni cuenta y no había cómo sacarla de «Por factura».
 *
 *  · `GastoFactura`: dentro de una factura abierta. Elegir una cuenta de gasto (no costo de ventas) manda TODAS sus líneas
 *    pendientes a esa cuenta por el mismo lote de «Aceptar las N sugeridas» (229: una transacción, con «Deshacer»). Lo ya
 *    asociado a un artículo no cambia (se dice cuántas). Owner, contador y manager de su local (la base lo valida).
 *  · «Recordar para este proveedor» (opcional, desmarcado): además confirma la decisión por proveedor de la 217
 *    (`fe_emisor_gasto_confirmar`): lo que llegue de él va solo a esa cuenta. Solo owner y contador (el manager no lo ve).
 *  · `RecordadosGasto`: la lista de proveedores recordados con «Olvidar» (`fe_emisor_gasto_deshacer`, con el motivo).
 */
import { useState } from 'react'
import type { CuentaPl, GastoEmisor } from '../../shared/fe/costos'
import { cuentasDeGasto, itemsGastoFactura, type Factura } from '../../shared/fe/porFactura'

interface PropsGasto {
  f: Factura
  cuentas: CuentaPl[]
  /** owner o contador: ve «Recordar para este proveedor» */
  puedeRecordar: boolean
  /** la cuenta ya recordada para este proveedor en este local, si hay */
  recordada: string | null
  ocupado: boolean
  onMandar: (cuenta: string, recordar: boolean) => void
}
export function GastoFactura({ f, cuentas, puedeRecordar, recordada, ocupado, onMandar }: PropsGasto) {
  const [abierto, setAbierto] = useState(false)
  const [cuenta, setCuenta] = useState('')
  const [recordar, setRecordar] = useState(false)
  const opciones = cuentasDeGasto(cuentas)
  const { items, yaAsociadas } = itemsGastoFactura(f, cuenta)
  const pendientes = f.renglones.filter(r => r.pendiente).length
  const nombre = opciones.find(c => c.id === cuenta)?.nombre ?? ''
  if (!abierto) {
    return (
      <button className="tips-btn-ghost" data-accion="gasto-factura" disabled={ocupado || pendientes === 0} onClick={() => setAbierto(true)}>
        Es gasto o equipo → a una cuenta
      </button>
    )
  }
  return (
    <div data-bloque="gasto-factura" className="cd-prov-card" style={{ padding: '0.6rem 0.75rem', margin: '0.5rem 0', fontSize: '0.85rem', flexBasis: '100%' }}>
      <div>Toda la factura va a una cuenta de gasto: no se crean artículos ni entra al stock.</div>
      <label style={{ display: 'block', marginTop: '0.4rem' }}>Cuenta{' '}
        <select aria-label="Cuenta de gasto de la factura" value={cuenta} onChange={e => setCuenta(e.target.value)}>
          <option value="">Elegí la cuenta…</option>
          {opciones.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
        </select>
      </label>
      {yaAsociadas > 0 && (
        <div data-bloque="gasto-ya-asociadas" style={{ marginTop: '0.3rem', color: 'var(--c-gris)' }}>
          {yaAsociadas === 1 ? 'La línea que ya está asociada a un artículo no cambia.' : `Las ${yaAsociadas} líneas que ya están asociadas a artículos no cambian.`}
        </div>
      )}
      {puedeRecordar && (recordada
        ? <div data-bloque="gasto-recordado" style={{ marginTop: '0.3rem' }}>Este proveedor ya está recordado como gasto.</div>
        : (
          <label style={{ display: 'block', marginTop: '0.4rem' }}>
            <input type="checkbox" aria-label="Recordar para este proveedor" checked={recordar} onChange={e => setRecordar(e.target.checked)} />{' '}
            Recordar para este proveedor: lo que llegue de él va solo a esta cuenta (no vuelve a aparecer acá)
          </label>
        ))}
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
        <button className="tips-btn" disabled={ocupado || !cuenta || items.length === 0} onClick={() => onMandar(cuenta, recordar && puedeRecordar && !recordada)}>
          {!cuenta ? 'Elegí la cuenta'
            : `Mandar ${pendientes === 1 ? 'la línea' : `las ${pendientes} líneas`} a ${nombre}${recordar && puedeRecordar && !recordada ? ' y recordar el proveedor' : ''}`}
        </button>
        <button className="tips-btn-ghost" disabled={ocupado} onClick={() => { setAbierto(false); setCuenta(''); setRecordar(false) }}>Cancelar</button>
      </div>
    </div>
  )
}

interface PropsRecordados {
  gastos: GastoEmisor[]
  cuentas: CuentaPl[]
  local: (id: string) => string
  /** owner o contador: «Olvidar» */
  puedeOlvidar: boolean
  onOlvidar: (decisionId: string, nota: string) => Promise<string | null>
}
// «Olvidar» como enlace chico (no el botón de 44 px a todo el ancho que en celular caía debajo del nombre); el toque
// sigue siendo cómodo: alto mínimo de 32 px y el texto subrayado en oro, como los enlaces de los SOP
const ENLACE = {
  background: 'none', border: 'none', padding: '0.4rem 0.1rem', minHeight: 32, flexShrink: 0, cursor: 'pointer',
  color: 'var(--c-oro-texto, var(--c-oro))', textDecoration: 'underline', textUnderlineOffset: 3, fontSize: '0.8rem', fontWeight: 600,
} as const
/** Proveedores recordados como gasto (217), con «Olvidar» (motivo obligatorio, lo pide la base). */
export function RecordadosGasto({ gastos, cuentas, local, puedeOlvidar, onOlvidar }: PropsRecordados) {
  const [olvidando, setOlvidando] = useState<string | null>(null)
  const [nota, setNota] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  if (gastos.length === 0) return null
  const cuentaTxt = (id: string) => cuentas.find(c => c.id === id)?.nombre ?? id
  return (
    <details data-bloque="recordados-gasto" style={{ margin: '0.75rem 0', fontSize: '0.85rem' }}>
      <summary>Proveedores que van solos a una cuenta de gasto ({gastos.length})</summary>
      {/* 9-dic (celular): una fila prolija por proveedor — «nombre → cuenta» a la izquierda (se parte si es largo) y
          «Olvidar» como enlace chico a la derecha; el motivo se abre debajo, a todo el ancho */}
      <ul style={{ margin: '0.4rem 0', padding: 0, listStyle: 'none' }}>
        {gastos.map(g => (
          <li key={g.decision_id} data-decision={g.decision_id} style={{ padding: '0.35rem 0', borderBottom: '1px solid var(--c-linea)' }}>
            <div data-fila="recordado" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem' }}>
              <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{g.emisor_nombre ?? g.proveedor}{local(g.location_id)} → {cuentaTxt(g.cuenta)}</span>
              {puedeOlvidar && olvidando !== g.decision_id && (
                <button type="button" data-enlace="olvidar" style={ENLACE} onClick={() => { setOlvidando(g.decision_id); setNota(''); setError(null) }}>Olvidar</button>
              )}
            </div>
            {olvidando === g.decision_id && (
              <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center', marginTop: '0.3rem' }}>
                <input aria-label="Motivo para olvidar" placeholder="Motivo" value={nota} maxLength={500} onChange={e => setNota(e.target.value)}
                  style={{ flex: '1 1 12rem', minWidth: 0 }} />
                <button className="tips-btn" disabled={ocupado || !nota.trim()} onClick={() => {
                  setOcupado(true)
                  void onOlvidar(g.decision_id, nota.trim()).then(e => { setOcupado(false); setError(e); if (!e) setOlvidando(null) })
                }}>Olvidar el proveedor</button>
                <button className="tips-btn-ghost" disabled={ocupado} onClick={() => setOlvidando(null)}>Cancelar</button>
              </div>
            )}
            {olvidando === g.decision_id && error && <div className="tips-error" role="status"><span>{error}</span></div>}
          </li>
        ))}
      </ul>
      <div style={{ color: 'var(--c-gris)' }}>Al olvidarlo, sus líneas sin asociar vuelven a «Por factura». Lo ya mandado a la cuenta queda.</div>
    </details>
  )
}
