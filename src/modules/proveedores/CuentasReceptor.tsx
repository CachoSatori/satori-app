// (mig 275) Ficha del proveedor → «Cuentas del receptor». Una fila por cuenta (las que ya llegaron en sus facturas
// electrónicas y las que tienen regla), con un selector que solo el dueño cambia; el contador la ve de solo lectura.
// Quien la usa le pone key={proveedor}. Ver cuentasReceptor.ts.
import { useEffect, useState } from 'react'
import { dateCR } from '../../shared/utils'
import { CUENTA_VALIDA, DESTINOS, TEXTO_DESTINO, normalizarCuenta, type DestinoCuenta } from '../../shared/fe/cuentaReceptor'
import { leerMarcaFe } from './marcaFacturaElectronica'
import {
  efectoRegla, guardarRegla, leerCuentas, puedeEditarCuentas, puedeVerCuentas, SIN_CUENTAS, TEXTO_CONFIRMAR_CUENTA, type CuentasProveedor,
} from './cuentasReceptor'

const GRIS = { fontSize: '0.75rem', color: 'var(--c-gris)' } as const
const SIN_REGLA = ''

export default function CuentasReceptor({ supplierId, rol }: { supplierId: string; rol: string | null | undefined }) {
  const [datos, setDatos] = useState<CuentasProveedor | null>(null)
  const [marcaPendiente, setMarcaPendiente] = useState<boolean | null>(null)
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [nueva, setNueva] = useState('')
  const [nuevaDestino, setNuevaDestino] = useState(SIN_REGLA)
  const ver = puedeVerCuentas(rol)
  const editable = puedeEditarCuentas(rol)

  useEffect(() => {
    if (!ver) return
    let vivo = true
    void leerCuentas(supplierId).then(d => { if (vivo) setDatos(d) })
    void leerMarcaFe(supplierId).then(m => { if (vivo) setMarcaPendiente(m.activo) })
    return () => { vivo = false }
  }, [supplierId, ver])

  if (!ver) return null
  const d = datos ?? SIN_CUENTAS
  const regla = new Map(d.reglas.map(r => [r.cuenta, r]))
  const vistas = new Map(d.vistas.map(v => [v.cuenta, v]))
  const cuentas = [...new Set([...d.vistas.map(v => v.cuenta).filter(c => c !== ''), ...d.reglas.map(r => r.cuenta)])].sort()
  const sinCuenta = vistas.get('')?.n ?? 0
  const hayPendiente = d.reglas.some(r => r.destino === 'pendiente')

  const cambiar = async (cuenta: string, valor: string) => {
    if (!editable || guardando) return
    const destino = valor === SIN_REGLA ? null : (valor as DestinoCuenta)
    if (!window.confirm(TEXTO_CONFIRMAR_CUENTA(cuenta, destino, efectoRegla(d.reglas, cuenta, destino, marcaPendiente)))) return
    setGuardando(true); setError(null)
    try { await guardarRegla(supplierId, cuenta, destino); setDatos(await leerCuentas(supplierId)); setNueva(''); setNuevaDestino(SIN_REGLA) }
    catch (e) { setError(e instanceof Error ? e.message : 'No se pudo guardar la regla') }
    finally { setGuardando(false) }
  }

  if (!editable && cuentas.length === 0) return null
  const nuevaNorm = normalizarCuenta(nueva)

  return (
    <div data-cuentas-receptor={cuentas.length} style={{ marginTop: '0.8rem' }}>
      <p style={{ fontSize: '0.85rem', fontWeight: 600, margin: 0 }}>🧾 Cuentas del receptor (facturas electrónicas)</p>
      <p style={GRIS}>
        Si el proveedor factura a varias cuentas (el texto entre paréntesis del receptor), elegí qué hacer con cada una.
        {' '}Sin reglas, todas sus facturas siguen igual que antes. Con una sola regla (aunque sea «Normal»), las cuentas
        {' '}sin regla dejan de generar pendiente y no se clasifican solas.
      </p>
      {cuentas.length > 0 && (
        <table style={{ fontSize: '0.8rem', borderCollapse: 'collapse', width: '100%' }}>
          <thead><tr><th style={{ textAlign: 'left' }}>Cuenta</th><th style={{ textAlign: 'right' }}>Facturas</th><th style={{ textAlign: 'left' }}>Qué hacer</th></tr></thead>
          <tbody>
            {cuentas.map(c => {
              const r = regla.get(c)
              const v = vistas.get(c)
              return (
                <tr key={c} data-cuenta={c}>
                  <td>{c}</td>
                  <td style={{ textAlign: 'right' }}>{v?.n ?? 0}</td>
                  <td>
                    <select aria-label={`Qué hacer con la cuenta ${c}`} value={r?.destino ?? SIN_REGLA}
                      disabled={!editable || guardando || datos === null} onChange={e => void cambiar(c, e.target.value)}>
                      <option value={SIN_REGLA}>Sin regla</option>
                      {DESTINOS.map(x => <option key={x} value={x}>{TEXTO_DESTINO[x]}</option>)}
                    </select>
                    {r?.desde && <span style={GRIS}> desde el {dateCR(r.desde)}</span>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      {sinCuenta > 0 && d.reglas.length > 0 && (
        <p style={GRIS}>{sinCuenta} factura(s) sin cuenta en el receptor: con reglas puestas, esas no hacen nada automático.</p>
      )}
      {hayPendiente && marcaPendiente === false && (
        <p role="status" style={{ ...GRIS, color: 'var(--c-laca)' }}>
          ⚠ Para que la cuenta en «Genera su pendiente» cree el pendiente, el proveedor necesita también la marca «Factura solo electrónica: genera su pendiente».
        </p>
      )}
      {editable && (
        <div style={{ display: 'flex', gap: '0.4rem', marginTop: '0.4rem' }}>
          <input aria-label="Cuenta nueva" placeholder="Cuenta (texto entre paréntesis)" value={nueva} maxLength={40}
            onChange={e => setNueva(e.target.value)} />
          <select aria-label="Qué hacer con la cuenta nueva" value={nuevaDestino} onChange={e => setNuevaDestino(e.target.value)}>
            <option value={SIN_REGLA}>Elegí qué hacer…</option>
            {DESTINOS.map(x => <option key={x} value={x}>{TEXTO_DESTINO[x]}</option>)}
          </select>
          <button type="button"
            disabled={guardando || nuevaDestino === SIN_REGLA || !CUENTA_VALIDA.test(nuevaNorm) || cuentas.includes(nuevaNorm)}
            onClick={() => void cambiar(nuevaNorm, nuevaDestino)}>Agregar</button>
        </div>
      )}
      {!editable && <p style={GRIS}>🔒 Las reglas por cuenta las pone o las saca el dueño.</p>}
      {error && <p role="alert" style={{ ...GRIS, color: 'var(--c-laca)' }}>{error}</p>}
    </div>
  )
}
