// (mig 310) Ficha del proveedor → «Pedidos»: qué días se le pide y cuánto tarda en llegar, en el local elegido. Con días
// cargados, el proveedor queda activado en Inventario → «Qué pedir». La app PROPONE los días según sus facturas; los confirma
// una persona. Owner y contador, todos los locales; manager, el suyo (lo decide la base, `inv_que_pedir_dias`).
// Quien la usa le pone key={proveedor + local}.
import { useEffect, useState } from 'react'
import { pedidoDiasGuardar, pedidosLista } from '../../shared/api/invQuePedir'
import { DIAS_SEMANA, diasTexto, diaTexto, type ProveedorPedido } from '../inventario/conteo/quePedirLogica'

const GRIS = { fontSize: '0.78rem', color: 'var(--c-gris)' } as const
const DEMORAS: readonly [number, string][] = [[0, 'El mismo día'], [1, 'Al día siguiente'], [2, '2 días'], [3, '3 días'], [4, '4 días'], [5, '5 días'], [7, '7 días'], [10, '10 días'], [15, '15 días'], [30, '30 días']]
const iguales = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((x, i) => x === b[i])

export default function DiasDePedido({ supplierId, local }: { supplierId: string; local: string }) {
  const [leido, setLeido] = useState<{ actual: ProveedorPedido | null; semanas: number } | null>(null)
  const [dias, setDias] = useState<number[]>([])
  const [demora, setDemora] = useState<number | null>(null)
  const [estado, setEstado] = useState<'guardando' | 'guardado' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [vuelta, setVuelta] = useState(0)

  useEffect(() => {
    let vivo = true
    void pedidosLista(local).then(r => {
      if (!vivo) return
      if (!r.ok) { setError(r.error); return }
      const actual = r.data.proveedores.find(p => p.id === supplierId) ?? null
      setLeido({ actual, semanas: r.data.semanas }); setDias(actual?.dias ?? []); setDemora(actual?.activado ? actual.demora : null)
    })
    return () => { vivo = false }
  }, [supplierId, local, vuelta])

  if (!leido) return error ? <p role="alert" style={GRIS}>{error}</p> : <p style={GRIS}>Cargando…</p>
  const { actual, semanas } = leido
  const activado = actual?.activado === true
  const guardar = async (d: number[], cuanto: number | null) => {
    setEstado('guardando'); setError(null)
    const r = await pedidoDiasGuardar(local, supplierId, d, cuanto)
    if (r.ok) { setEstado('guardado'); setVuelta(v => v + 1) } else { setEstado(null); setError(r.error) }
  }
  const tocar = (d: number) => { setEstado(null); setDias(x => x.includes(d) ? x.filter(y => y !== d) : [...x, d].sort((a, b) => a - b)) }
  const cambio = !iguales(dias, actual?.dias ?? []) || (dias.length > 0 && demora !== (actual?.demora ?? null))
  const opciones = demora !== null && !DEMORAS.some(([n]) => n === demora) ? [...DEMORAS, [demora, `${demora} días`] as const] : DEMORAS
  return (
    <div data-bloque="dias-de-pedido" data-activado={activado}>
      <p style={{ ...GRIS, margin: '0 0 0.5rem' }}>
        {activado ? '✓ Sale en Inventario → «Ver conteos» → «Qué pedir».' : 'Con los días cargados, sale en Inventario → «Ver conteos» → «Qué pedir».'}
      </p>
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
        <legend style={{ fontSize: '0.85rem', padding: 0 }}>¿Qué días se le pide?</legend>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', margin: '0.35rem 0' }}>
          {DIAS_SEMANA.map((nombre, i) => {
            const si = dias.includes(i + 1)
            return (
              <button key={nombre} type="button" aria-pressed={si} onClick={() => tocar(i + 1)}
                style={{ minHeight: 44, padding: '0 0.7rem', borderRadius: 6, cursor: 'pointer', border: `1px solid ${si ? 'var(--c-oro)' : 'var(--c-linea)'}`,
                  background: si ? 'var(--c-oro-fondo-texto)' : 'var(--c-papel)', color: si ? 'var(--c-oro-texto)' : 'var(--c-tinta)', fontWeight: si ? 700 : 400 }}>
                {nombre}
              </button>
            )
          })}
        </div>
      </fieldset>
      {actual && actual.porDia.length > 0 && (
        <p style={GRIS} data-propuesta={actual.propuesta.join(',')}>
          {actual.propuesta.length > 0
            ? <>Según sus facturas de {semanas} semanas: {diasTexto(actual.propuesta)} ({actual.porDia.filter(x => actual.propuesta.includes(x.dia)).map(x => `${diaTexto(x.dia)} ${x.semanas}`).join(', ')}).</>
            : <>En {semanas} semanas facturó {actual.facturas} {actual.facturas === 1 ? 'día' : 'días'}, sin un día fijo.</>}
          {' '}Es la fecha de la factura: confirmá los días en que se le pide.
          {actual.propuesta.length > 0 && !iguales(actual.propuesta, dias) && (
            <> <button type="button" className="tips-btn-ghost" onClick={() => { setEstado(null); setDias(actual.propuesta) }}>Usar estos días</button></>
          )}
        </p>
      )}
      {!actual && <p style={GRIS}>No hay facturas electrónicas de este proveedor en las últimas {semanas} semanas: sin ellas, «Qué pedir» no tiene productos para mostrar.</p>}
      <label style={{ fontSize: '0.85rem', display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center', margin: '0.5rem 0' }}>
        ¿Cuánto tarda en llegar?
        <select value={demora ?? ''} onChange={e => { setEstado(null); setDemora(e.target.value === '' ? null : Number(e.target.value)) }} style={{ minHeight: 44 }}>
          <option value="">Elegí</option>
          {opciones.map(([n, t]) => <option key={n} value={n}>{t}</option>)}
        </select>
      </label>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
        <button type="button" className="tips-btn-teal" disabled={!cambio || dias.length === 0 || demora === null || estado === 'guardando'} onClick={() => void guardar(dias, demora)}>
          {estado === 'guardando' ? 'Guardando…' : 'Guardar días de pedido'}
        </button>
        {activado && (
          <button type="button" className="tips-btn-ghost" disabled={estado === 'guardando'}
            onClick={() => { if (window.confirm('¿Sacar este proveedor de «Qué pedir»? Se borran sus días de pedido en este local.')) void guardar([], null) }}>Sacar de «Qué pedir»</button>
        )}
        {estado === 'guardado' && !cambio && <span role="status" style={{ ...GRIS, color: 'var(--c-musgo)' }}>✓ Guardado</span>}
      </div>
      {error && <p role="alert" style={{ ...GRIS, color: 'var(--c-laca)' }}>{error}</p>}
    </div>
  )
}
