// Inventario C2 · «Stock y conteos»: «Lugares», «Aparatos», «Áreas» y «Ver conteos». Contar es en la tablet (ConteoAparato):
// con sesión ya no se cuenta (decisión del dueño, 28-dic).
// Multi-local: el local se elige entre los que la base dice que son tuyos (estrictos, D-G28-3). Ningún local por
// defecto: si tenés uno solo, es ese; si tenés más, lo elegís. «Ver conteos» (C3): revisión, aprobación y stock.
// `soloRevision` (decisión del dueño, 14-dic): Inventario → «🗂 Ver conteos», fuera de pausa: solo esa subpestaña (para
// los roles que ya la tenían: owner, manager y contador); Lugares, Aparatos, Áreas y Stock anterior siguen en pausa.
import { useEffect, useState, type ReactNode } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { misLocales, type LocalVisible } from '../../../shared/api/invConteo'
import { ColaSesion } from './ColaSesion'
import { SUBS_CONTEO, subsDeRol, type SubConteo } from './conteoLogica'
import { puedeEditar } from '../../../shared/fe/catalogo'
import { InvLugares } from './InvLugares'
import { InvAparatos, InvAreasConteo } from './InvAparatos'
import { InvRevisionConteos } from './InvRevisionConteos'
import './conteo.css'

type Sub = SubConteo
const SUBS = SUBS_CONTEO

export default function InvConteos({ rol, usuario, stockAnterior, soloRevision = false, irACostos }: {
  rol: string; usuario: string
  /** Solo «Ver conteos» (la pestaña fuera de pausa): sin barra de subpestañas, así no hay Lugares, Aparatos,
   *  Áreas ni «Stock anterior». */
  soloRevision?: boolean
  /** Inventario → «Stock y conteos»: la pantalla de stock vieja (ingredientes), como subpestaña «Stock anterior». */
  stockAnterior?: () => ReactNode
  /** A «Líneas y costos» (la ficha del producto). */
  irACostos?: () => void
}) {
  const [locales, setLocales] = useState<LocalVisible[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [local, setLocal] = useState<string | null>(null)
  const subs = soloRevision ? subsDeRol(rol).filter(x => x === 'revision') : subsDeRol(rol)
  const [sub, setSub] = useState<Sub | 'anterior'>(() => subs[0] ?? 'lugares')

  useEffect(() => {
    let vivo = true
    void misLocales().then(r => {
      if (!vivo) return
      if (!r.ok) { setError(r.error); setLocales([]); return }
      setLocales(r.data)
      if (r.data.length === 1) setLocal(r.data[0].id)
    })
    return () => { vivo = false }
  }, [])

  if (subs.length === 0) {
    return <div className="cnt est" style={{ padding: '1rem' }}><Aviso tipo="info" titulo="«Ver conteos» es para owner, manager y contador." /></div>
  }
  if (locales === null) return <p className="cnt-nota" style={{ padding: '1rem' }}>Cargando…</p>
  if (locales.length === 0) {
    return <div className="cnt est" style={{ padding: '1rem' }}><Aviso tipo="atencion" titulo={error ?? 'No tenés ningún local asignado.'}>Avisá al owner.</Aviso></div>
  }
  return (
    <div className="cnt-modulo" data-testid="inv-conteos">
      {!soloRevision && <ColaSesion key={usuario} usuario={usuario} />}
      <div className="cnt-cabecera">
        {locales.length > 1 && (
          <label className="cnt-local">Local{' '}
            <select value={local ?? ''} onChange={e => setLocal(e.target.value || null)}>
              <option value="">Elegí el local</option>
              {locales.map(l => <option key={l.id} value={l.id}>{l.nombre}</option>)}
            </select>
          </label>
        )}
        {locales.length === 1 && <span className="cnt-local">{locales[0].nombre}</span>}
        {!soloRevision && <nav className="cnt-subnav" aria-label="Stock y conteos">
          {subs.map(id => (
            <button key={id} type="button" aria-current={sub === id ? 'page' : undefined}
              className={`cnt-subtab${sub === id ? ' activa' : ''}`} onClick={() => setSub(id)}>
              {SUBS.find(s => s.id === id)?.label}
            </button>
          ))}
          {stockAnterior && (
            <button type="button" aria-current={sub === 'anterior' ? 'page' : undefined}
              className={`cnt-subtab${sub === 'anterior' ? ' activa' : ''}`} onClick={() => setSub('anterior')}>Stock anterior</button>
          )}
        </nav>}
      </div>
      {sub === 'anterior' && stockAnterior ? stockAnterior() : !local ? <p className="cnt-nota" style={{ padding: '1rem' }}>Elegí el local para seguir.</p> : (
        <div key={local}>
          {sub === 'lugares' && <InvLugares local={local} rol={rol} />}
          {sub === 'aparatos' && subs.includes('aparatos') && <InvAparatos local={local} />}
          {sub === 'areas' && subs.includes('areas') && <InvAreasConteo local={local} />}
          {sub === 'revision' && subs.includes('revision') && <InvRevisionConteos local={local} rol={rol} usuario={usuario}
            irALugares={subs.includes('lugares') && rol !== 'contador' ? () => setSub('lugares') : undefined}   // el contador ahí solo mira
            irACostos={puedeEditar(rol) ? irACostos : undefined} />}
        </div>
      )}
    </div>
  )
}
