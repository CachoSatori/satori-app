/**
 * SeCuenta — «Líneas y costos» → «Productos»: cada cuánto se cuenta cada producto (mig 332).
 *  · FiltroSeCuenta: «Se cuenta: Todos / Semanal / Mensual / No se cuenta».
 *  · CeldaSeCuenta: la última decisión y, al tocarla, desde cuándo, quién, cuándo y por qué. La ven owner, contador y manager.
 *  · CasillaSeCuenta y BarraSeCuenta (owner y contador): elegir uno o varios, frecuencia y motivo. La fecha la pone la base.
 *  · El stock y el consumo la leen (337). La tablet todavía pide todo, y la pantalla lo dice siempre, a todos los roles.
 */
import { useState } from 'react'
import { frecuenciaFijar } from '../../../shared/api/invFrecuencia'
import type { CostoProducto } from '../../../shared/fe/costos'
import { dateCR } from '../../../shared/utils'
import {
  AVISO_ANOTADO, decididaDe, diaCorto, diaTexto, FRECUENCIA_CUANDO, FRECUENCIA_TEXTO, FRECUENCIAS, MOTIVO_MAX, motivoValido, textoFijado, textoProxima, type Fijado, type Frecuencia,
} from './frecuenciaLogica'
import type { SeCuenta } from './useSeCuenta'

const NOTA = { fontSize: '0.8rem', color: 'var(--c-gris)' }
const TOPE_NOMBRES = 6

export function FiltroSeCuenta({ sc }: { sc: SeCuenta }) {
  if (sc.error) {
    return <div className="tips-error" style={{ margin: '0.4rem 0' }}><span>{sc.error}</span><button type="button" onClick={sc.releer}>Reintentar</button></div>
  }
  if (!sc.activa) return null
  return (<>
    <label style={{ fontSize: '0.85rem', marginLeft: '0.75rem', whiteSpace: 'nowrap', display: 'inline-block' }}>Se cuenta{' '}
      <select aria-label="Filtrar por cada cuánto se cuenta" value={sc.filtro} onChange={e => sc.setFiltro(e.target.value as Frecuencia | '')}>
        <option value="">Todos</option>
        {FRECUENCIAS.map(f => <option key={f} value={f}>{FRECUENCIA_TEXTO[f]}</option>)}
      </select>
    </label>
    <div className="est" style={{ background: 'transparent' }}><div className="est-aviso atencion" role="note" style={{ margin: '0.5rem 0' }}>{AVISO_ANOTADO}</div></div>
  </>)
}

export function CasillaSeCuenta({ sc, p }: { sc: SeCuenta; p: CostoProducto }) {
  if (!p.activo) return null
  return (
    <label style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minWidth: 32, minHeight: 44 }}>
      <input type="checkbox" aria-label={`Elegir ${p.nombre}`} checked={sc.elegidos.has(p.id)} onChange={e => sc.elegir([p.id], e.target.checked)} />
    </label>
  )
}

export function CeldaSeCuenta({ sc, p }: { sc: SeCuenta; p: CostoProducto }) {
  if (!p.activo) return <>—</>
  const f = sc.de(p.id)
  const d = f?.proxima ?? f?.ahora
  const nombre = FRECUENCIA_TEXTO[decididaDe(f)]
  if (!d) return <span data-se-cuenta="semanal">{nombre}</span>
  return (
    <details data-se-cuenta={d.frecuencia}>
      <summary style={{ cursor: 'pointer', whiteSpace: 'nowrap' }}>
        <strong>{nombre}</strong>{f?.proxima && <span style={NOTA}> desde {diaCorto(d.desde)}</span>}
      </summary>
      <div style={{ ...NOTA, minWidth: 150, overflowWrap: 'anywhere' }}>
        {f?.proxima ? `${textoProxima(f)}.` : `Desde el ${diaTexto(d.desde)}.`}
        <br />{d.por || 'Sin nombre'}, el {diaTexto(dateCR(d.en))}: {d.motivo}
      </div>
    </details>
  )
}

export function BarraSeCuenta({ sc, lista, todos }: { sc: SeCuenta; lista: readonly CostoProducto[]; todos: readonly CostoProducto[] }) {
  const [frecuencia, setFrecuencia] = useState<Frecuencia | ''>('')
  const [motivo, setMotivo] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [aviso, setAviso] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  if (!sc.activa || !sc.puede) return null
  const aLaVista = lista.filter(p => p.activo).map(p => p.id)
  const elegidos = todos.filter(p => p.activo && sc.elegidos.has(p.id))
  const n = elegidos.length
  const completo = n > 0 && frecuencia !== '' && motivoValido(motivo)

  async function guardar() {
    if (!completo || ocupado) return
    setOcupado(true); setError(null); setAviso(null)
    const hechos: Fijado[] = []
    // un pedido por local: cada uno es todo o nada
    for (const local of [...new Set(elegidos.map(p => p.location_id))]) {
      const ids = elegidos.filter(p => p.location_id === local).map(p => p.id)
      const r = await frecuenciaFijar(local, ids, frecuencia, motivo.trim())
      if (!r.ok) { setError(r.error); break }
      hechos.push(r.data)
      sc.elegir(ids, false)
    }
    setOcupado(false)
    if (hechos.length === 0) return
    setAviso(textoFijado(frecuencia, hechos))
    setMotivo('')
    sc.releer()
  }

  return (
    <div data-bloque="se-cuenta" style={{ margin: '0.5rem 0' }}>
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <button type="button" className="tips-btn-ghost" disabled={ocupado || aLaVista.length === 0} onClick={() => sc.elegir(aLaVista, true)}>
          Elegir los {aLaVista.length} de la lista
        </button>
        {n > 0 && <button type="button" className="tips-btn-ghost" disabled={ocupado} onClick={() => sc.elegir([...sc.elegidos], false)}>No elegir ninguno</button>}
        {n === 0 && <span style={NOTA}>Para cambiar cada cuánto se cuentan, elegí uno o varios.</span>}
      </div>
      {n > 0 && (
        <div className="cd-prov-card" role="group" aria-label="Cada cuánto se cuentan los elegidos" style={{ padding: '0.6rem 0.75rem', marginTop: '0.5rem', fontSize: '0.85rem' }}>
          <strong>{n === 1 ? '1 producto elegido' : `${n} productos elegidos`}</strong>
          <div data-elegidos style={{ ...NOTA, overflowWrap: 'anywhere' }}>
            {elegidos.slice(0, TOPE_NOMBRES).map(p => p.nombre).join(', ')}{n > TOPE_NOMBRES ? ` y ${n - TOPE_NOMBRES} más` : ''}
          </div>
          <div style={{ display: 'flex', gap: '0.25rem 1rem', flexWrap: 'wrap', margin: '0.4rem 0' }}>
            {FRECUENCIAS.map(f => (
              <label key={f} style={{ display: 'inline-flex', gap: '0.4rem', alignItems: 'center', minHeight: 44 }}>
                <input type="radio" name="se-cuenta" checked={frecuencia === f} disabled={ocupado} onChange={() => setFrecuencia(f)} />
                <span>{FRECUENCIA_TEXTO[f]} <span style={NOTA}>({FRECUENCIA_CUANDO[f]})</span></span>
              </label>
            ))}
          </div>
          <label style={{ display: 'block' }}>Motivo{' '}
            <input aria-label="Motivo del cambio" type="text" maxLength={MOTIVO_MAX} value={motivo} disabled={ocupado} placeholder="Por qué se cambia"
              style={{ width: '100%', maxWidth: 420, boxSizing: 'border-box' }} onChange={e => setMotivo(e.target.value)} />
          </label>
          <p style={{ ...NOTA, margin: '0.4rem 0' }}>
            Se anota desde la próxima fecha en que el área todavía no mandó ningún conteo. Si una tablet sin señal ya había contado ese
            día y lo manda después, ese conteo vale con la frecuencia de antes y la nueva empieza en la fecha siguiente.
          </p>
          <button type="button" className="tips-btn-primary" disabled={!completo || ocupado} onClick={() => void guardar()}>
            {ocupado ? 'Guardando…' : 'Guardar'}
          </button>
        </div>
      )}
      {aviso && <div className="est" style={{ marginTop: '0.4rem' }}><div className="est-aviso hecho" role="status">{aviso}</div></div>}
      {error && <div className="tips-error" role="alert" style={{ marginTop: '0.4rem' }}><span>{error}</span></div>}
    </div>
  )
}
