/**
 * InvEmisoresSinProveedor — mig 231 (SPEC-flujo-compras-stock C-5, proveedor único). SOLO el dueño (la tarjeta no se
 * dibuja para nadie más mientras no la valide en piso).
 *
 * Lista los emisores de factura electrónica desde el corte que no tienen proveedor ni destino (gasto, servicio o «no es
 * proveedor») y deja resolver cada uno con un toque:
 *  · «Es <proveedor>» cuando hay UN proveedor sin cédula con el mismo nombre o alias (sugerido por la base);
 *  · «Vincular a…» cualquier proveedor activo (lo mismo que la Ficha de proveedores: la cédula pasa al proveedor);
 *  · «Crear proveedor con los datos de la factura» (nombre comercial, razón social y cédula de la última FE);
 *  · «No es proveedor…» con nota (alquiler, servicio público…).
 * Nada de esto toca Caja: ni egresos, ni pendientes, ni saldos a favor.
 */
import { useCallback, useEffect, useState } from 'react'
import {
  altaProveedorDesdeFe, getEmisoresSinDestino, marcarNoEsProveedor, vincularEmisor, type EmisorSinDestino,
} from '../../shared/api/feCruce'
import type { Supplier } from '../../shared/types/database'

const ENVUELVE = { minWidth: 0, overflowWrap: 'anywhere' as const }

const SUGERENCIA: Record<EmisorSinDestino['sugerencia'], string> = {
  alta: 'No se parece a ningún proveedor',
  mismo_nombre: 'Mismo nombre que un proveedor sin cédula',
  ambiguo: 'Se parece a más de un proveedor: elegí cuál',
}

interface Props {
  suppliers: Supplier[]
  /** después de cada cambio (para que la Ficha de proveedores se actualice) */
  onCambio?: () => void
}

export default function InvEmisoresSinProveedor({ suppliers, onCambio }: Props) {
  const [lista, setLista] = useState<EmisorSinDestino[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState<string | null>(null)

  const leer = useCallback(async () => {
    const r = await getEmisoresSinDestino(null)
    if (r.ok) { setLista(r.data); setError(null) } else { setError(r.error) }
  }, [])
  useEffect(() => {
    let vivo = true
    void getEmisoresSinDestino(null).then(r => {
      if (!vivo) return
      if (r.ok) { setLista(r.data); setError(null) } else { setError(r.error) }
    })
    return () => { vivo = false }
  }, [])

  async function correr(clave: string, accion: () => Promise<{ ok: boolean; error?: string }>, listo: string) {
    setOcupado(clave); setAviso(null)
    const r = await accion()
    setOcupado(null)
    setAviso(r.ok ? listo : (r as { error: string }).error)
    if (r.ok) { await leer(); onCambio?.() }
  }

  if (error) return <p role="alert" style={{ fontSize: '0.8rem', color: 'var(--c-laca)' }}>{error}</p>
  if (!lista || lista.length === 0) return null
  const nombreDe = new Map(suppliers.map(s => [s.id, s.name]))
  const activos = suppliers.filter(s => s.is_active !== false && !s.cedula)

  const noEs = (e: EmisorSinDestino) => {
    const nota = window.prompt(`¿Por qué ${e.nombre ?? e.cedula} no es proveedor? (p. ej. alquiler, servicio público)`)
    if (nota === null) return
    if (nota.trim().length < 3) { setAviso('Para marcarlo hace falta una nota.'); return }
    void correr(`n${e.cedula}`, () => marcarNoEsProveedor(e.cedula, nota.trim()), 'Listo: queda como «no es proveedor».')
  }

  return (
    <section data-bloque="emisores-sin-proveedor">
      <div className="vt-sl">Emisores sin proveedor ({lista.length})</div>
      <p style={{ fontSize: '0.78rem', color: 'var(--c-gris)' }}>
        Facturas electrónicas desde el corte de emisores que todavía no son ningún proveedor. Cada uno se resuelve una vez:
        la cédula queda en el proveedor y no se repite.
      </p>
      {aviso && <p role="status" style={{ fontSize: '0.8rem' }}>{aviso}</p>}
      <div className="vt-tbl-wrap"><table className="vt-tbl">
        <thead><tr><th>Emisor</th><th className="r">FE</th><th>Qué hacer</th></tr></thead>
        <tbody>{lista.map(e => (
          <tr key={e.cedula} data-cedula={e.cedula}>
            <td style={ENVUELVE}>
              {e.nombre ?? '—'}
              <div style={{ fontSize: '0.7rem', color: 'var(--c-gris)' }}>
                cédula {e.cedula}{e.razon_social && e.razon_social !== e.nombre ? ` · ${e.razon_social}` : ''}
              </div>
              <div style={{ fontSize: '0.7rem', color: 'var(--c-gris)' }}>{SUGERENCIA[e.sugerencia]}</div>
            </td>
            <td className="r">{e.n_fe}</td>
            <td>
              <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap', alignItems: 'center' }}>
                {e.sugerencia === 'mismo_nombre' && e.sugerido_supplier_id && (
                  <button className="tips-btn-ghost" disabled={!!ocupado}
                    onClick={() => void correr(`s${e.cedula}`, () => vincularEmisor(e.cedula, e.sugerido_supplier_id as string),
                                               'Listo: emisor vinculado.')}>
                    Es {nombreDe.get(e.sugerido_supplier_id) ?? 'el proveedor sugerido'}
                  </button>
                )}
                <select aria-label={`Vincular ${e.nombre ?? e.cedula} a un proveedor`} value="" disabled={!!ocupado}
                  onChange={ev => { const id = ev.target.value; if (id) void correr(`v${e.cedula}`, () => vincularEmisor(e.cedula, id), 'Listo: emisor vinculado.') }}>
                  <option value="">Vincular a…</option>
                  {activos.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
                {e.sugerencia !== 'mismo_nombre' && (
                  <button className="tips-btn-ghost" disabled={!!ocupado}
                    onClick={() => void correr(`a${e.cedula}`, () => altaProveedorDesdeFe(e.cedula), 'Listo: proveedor creado con los datos de la factura.')}>
                    Crear proveedor con los datos de la factura
                  </button>
                )}
                <button className="tips-btn-ghost" disabled={!!ocupado} onClick={() => noEs(e)}>No es proveedor…</button>
              </div>
            </td>
          </tr>
        ))}</tbody>
      </table></div>
    </section>
  )
}
