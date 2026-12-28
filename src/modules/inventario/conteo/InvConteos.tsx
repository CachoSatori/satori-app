// Inventario C2 · «Stock y conteos»: contar con sesión, «Lugares», «Aparatos» y «Áreas».
// Multi-local: el local se elige entre los que la base dice que son tuyos (estrictos, D-G28-3). Ningún local por
// defecto: si tenés uno solo, es ese; si tenés más, lo elegís. «Ver conteos» (C3): revisión, aprobación y stock.
// `soloRevision` (decisión del dueño, 14-dic): Inventario → «🗂 Ver conteos», fuera de pausa: solo esa subpestaña (para
// los roles que ya la tenían: owner, manager y contador); Contar, Lugares, Aparatos, Áreas y Stock anterior siguen en pausa.
// 310: al lado, «Qué pedir →» (mismos roles), también con `soloRevision`: desde el 28-dic es un enlace a Proveedores, donde vive.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { conteoCatalogo, conteoEnviar, conteoMisAreas, conteoVezPasada, misLocales, type LocalVisible } from '../../../shared/api/invConteo'
import { ConteoFlujo, type FuenteConteo } from './ConteoFlujo'
import { almacenLocal } from './colaConteo'
import { AREAS, SUBS_CONTEO, subsDeRol, type Area, type SubConteo } from './conteoLogica'
import { puedeEditar } from '../../../shared/fe/catalogo'
import { InvLugares } from './InvLugares'
import { InvAparatos, InvAreasConteo } from './InvAparatos'
import { InvRevisionConteos } from './InvRevisionConteos'
import './conteo.css'

type Sub = SubConteo
const SUBS = SUBS_CONTEO

/** Cola del conteo con sesión: aparte de la del aparato sin sesión, por usuario. */
const claveColaSesion = (usuario: string) => `inv.conteo.cola.sesion.v1:${usuario}`

export default function InvConteos({ rol, usuario, stockAnterior, soloRevision = false, irACostos, irAPedir }: {
  rol: string; usuario: string
  /** Solo «Ver conteos» y «Qué pedir» (la pestaña fuera de pausa): sin Contar, Lugares, Aparatos, Áreas ni «Stock
   *  anterior». */
  soloRevision?: boolean
  /** Inventario → «Stock y conteos»: la pantalla de stock vieja (ingredientes), como subpestaña «Stock anterior». */
  stockAnterior?: () => ReactNode
  /** A «Líneas y costos» (la ficha del producto). */
  irACostos?: () => void
  /** A Proveedores → «Qué pedir hoy», en el local elegido. */
  irAPedir?: (local: string | null) => void
}) {
  const [locales, setLocales] = useState<LocalVisible[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [local, setLocal] = useState<string | null>(null)
  const subs = soloRevision ? subsDeRol(rol).filter(x => x === 'revision' || x === 'pedir') : subsDeRol(rol)
  const [sub, setSub] = useState<Sub | 'anterior'>(() => subs[0] ?? 'lugares')   // 254: el contador no tiene «Contar»

  // 256: solo las áreas que la sesión cuenta en ese local (la base igual frena las otras). Si no se puede leer (sin
  // señal, o la base todavía sin la 256), se muestran las dos como antes: el servidor sigue siendo la llave.
  const [areas, setAreas] = useState<{ local: string; areas: Area[] } | null>(null)
  const cuenta = subs.includes('contar')
  useEffect(() => {
    if (!local || !cuenta) return
    let vivo = true
    void conteoMisAreas(local).then(r => { if (vivo) setAreas({ local, areas: r.ok ? r.data : [...AREAS] }) })
    return () => { vivo = false }
  }, [local, cuenta])
  const misAreas = areas && areas.local === local ? areas.areas : null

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

  const fuente = useMemo<FuenteConteo | null>(() => local ? ({
    modo: 'sesion', local, areas: misAreas ?? [...AREAS], almacen: almacenLocal(claveColaSesion(usuario)),
    catalogo: (area, l) => conteoCatalogo(l ?? local, area),
    vezPasada: (lugar, producto, valor) => conteoVezPasada(local, lugar, producto, valor),
    enviar: item => conteoEnviar(item.local, item.envio),
  }) : null, [local, usuario, misAreas])

  if (subs.length === 0) {
    return <div className="cnt est" style={{ padding: '1rem' }}><Aviso tipo="info" titulo="«Ver conteos» es para owner, manager y contador." /></div>
  }
  if (locales === null) return <p className="cnt-nota" style={{ padding: '1rem' }}>Cargando…</p>
  if (locales.length === 0) {
    return <div className="cnt est" style={{ padding: '1rem' }}><Aviso tipo="atencion" titulo={error ?? 'No tenés ningún local asignado.'}>Avisá al owner.</Aviso></div>
  }
  return (
    <div className="cnt-modulo" data-testid="inv-conteos">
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
        <nav className="cnt-subnav" aria-label="Stock y conteos">
          {subs.filter(id => id !== 'pedir').map(id => (
            <button key={id} type="button" aria-current={sub === id ? 'page' : undefined}
              className={`cnt-subtab${sub === id ? ' activa' : ''}`} onClick={() => setSub(id)}>
              {SUBS.find(s => s.id === id)?.label}
            </button>
          ))}
          {subs.includes('pedir') && irAPedir && (
            <button type="button" role="link" className="cnt-subtab" onClick={() => irAPedir(local)}>Qué pedir →</button>
          )}
          {stockAnterior && !soloRevision && (
            <button type="button" aria-current={sub === 'anterior' ? 'page' : undefined}
              className={`cnt-subtab${sub === 'anterior' ? ' activa' : ''}`} onClick={() => setSub('anterior')}>Stock anterior</button>
          )}
        </nav>
      </div>
      {sub === 'anterior' && stockAnterior ? stockAnterior() : !local || !fuente ? <p className="cnt-nota" style={{ padding: '1rem' }}>Elegí el local para seguir.</p> : (
        <div key={local}>
          {sub === 'contar' && cuenta && (misAreas === null
            ? <p className="cnt-nota" style={{ padding: '1rem' }}>Cargando…</p>
            : misAreas.length === 0
              ? <div className="cnt est" style={{ padding: '1rem' }}><Aviso tipo="atencion" titulo="No contás ninguna área en este local.">Cuentan los de Barra o Cocina, su jefe y la gerencia. Si te toca contar, avisá al gerente.</Aviso></div>
              : <ConteoFlujo key={misAreas.join(',')} fuente={fuente} />)}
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
