// Inventario C2 y C3 · «🗂 Ver conteos» (Inventario): revisión, aprobación, stock y consumo para owner, manager y contador.
// Al pie, para quien habilita tablets (owner y manager), un enlace a la configuración: «Tablets», «Lugares» y «Áreas», y para el
// owner también «Jefes». Con el owner dice «Tablets y jefes»; con el manager, «Tablets y lugares» (decisión del dueño, 28-dic).
// `conContar`: /conteo, solo el owner: además, «Contar» con sesión, todo en una barra (ConteoSesionPagina).
// Multi-local: el local se elige entre los que la base dice que son tuyos (estrictos, D-G28-3). Ningún local por
// defecto: si tenés uno solo, es ese; si tenés más, lo elegís. Los permisos los decide la base en cada función.
import { useEffect, useMemo, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { conteoCatalogo, conteoEnviar, conteoMisAreas, conteoVezPasada, misLocales, type LocalVisible } from '../../../shared/api/invConteo'
import { ConteoFlujo, type FuenteConteo } from './ConteoFlujo'
import { almacenLocal } from './colaConteo'
import { AREAS, SUBS_CONTEO, subsDeRol, type Area, type SubConteo } from './conteoLogica'
import { puedeEditar } from '../../../shared/fe/catalogo'
import { InvLugares } from './InvLugares'
import { InvAparatos, InvAreasConteo } from './InvAparatos'
import { InvJefes } from './InvJefes'
import { InvRevisionConteos } from './InvRevisionConteos'
import './conteo.css'

type Sub = SubConteo
const SUBS = SUBS_CONTEO

/** Cola del conteo con sesión: aparte de la del aparato sin sesión, por usuario. */
const claveColaSesion = (usuario: string) => `inv.conteo.cola.sesion.v1:${usuario}`

/** Lo que abre el enlace al pie, en este orden y según el rol (`SUBS_CONTEO`). */
const SUBS_CONFIG: readonly Sub[] = ['aparatos', 'lugares', 'areas', 'jefes']

export default function InvConteos({ rol, usuario, conContar = false, irACostos }: {
  rol: string; usuario: string
  /** /conteo: todas las subpestañas del rol en una barra, con «Contar». Sin esto, «Ver conteos» y el enlace al pie. */
  conContar?: boolean
  /** A «Líneas y costos» (la ficha del producto). */
  irACostos?: () => void
}) {
  const [locales, setLocales] = useState<LocalVisible[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [local, setLocal] = useState<string | null>(null)
  const delRol = subsDeRol(rol)
  const subs = conContar ? delRol : delRol.filter(x => x === 'revision')
  // El enlace es de quien habilita tablets: el contador lee los lugares en la base, pero acá nunca los tuvo.
  const config = !conContar && delRol.includes('aparatos') ? SUBS_CONFIG.filter(x => delRol.includes(x)) : []
  const [sub, setSub] = useState<Sub>(() => subs[0] ?? 'revision')
  const enConfig = config.includes(sub)
  const barra = conContar ? subs : enConfig ? config : []
  const tituloConfig = config.includes('jefes') ? 'Tablets y jefes' : 'Tablets y lugares'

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
        {enConfig && <button type="button" className="cnt-link cnt-config-volver" onClick={() => setSub('revision')}>‹ Volver a los conteos</button>}
        {enConfig && <h2 className="cnt-subtitulo">{tituloConfig}</h2>}
        {barra.length > 0 && <nav className="cnt-subnav" aria-label={enConfig ? tituloConfig : 'Conteo'}>
          {barra.map(id => (
            <button key={id} type="button" aria-current={sub === id ? 'page' : undefined}
              className={`cnt-subtab${sub === id ? ' activa' : ''}`} onClick={() => setSub(id)}>
              {SUBS.find(s => s.id === id)?.label}
            </button>
          ))}
        </nav>}
      </div>
      {!local || !fuente ? <p className="cnt-nota" style={{ padding: '1rem' }}>Elegí el local para seguir.</p> : (
        <div key={local}>
          {sub === 'contar' && cuenta && (misAreas === null
            ? <p className="cnt-nota" style={{ padding: '1rem' }}>Cargando…</p>
            : misAreas.length === 0
              ? <div className="cnt est" style={{ padding: '1rem' }}><Aviso tipo="atencion" titulo="No contás ninguna área en este local.">Cuentan los de Barra o Cocina, su jefe y la gerencia. Si te toca contar, avisá al gerente.</Aviso></div>
              : <ConteoFlujo key={misAreas.join(',')} fuente={fuente} />)}
          {sub === 'lugares' && <InvLugares local={local} rol={rol} />}
          {sub === 'aparatos' && delRol.includes('aparatos') && <InvAparatos local={local} />}
          {sub === 'areas' && delRol.includes('areas') && <InvAreasConteo local={local} />}
          {sub === 'jefes' && delRol.includes('jefes') && <InvJefes local={local} />}
          {sub === 'revision' && subs.includes('revision') && <InvRevisionConteos local={local} rol={rol} usuario={usuario}
            irALugares={subs.includes('lugares') && rol !== 'contador' ? () => setSub('lugares') : undefined}   // el contador ahí solo mira
            irACostos={puedeEditar(rol) ? irACostos : undefined} />}
          {sub === 'revision' && config.length > 0 && (
            <p className="cnt-config-enlace"><button type="button" className="cnt-link" onClick={() => setSub(config[0])}>{tituloConfig}</button></p>
          )}
        </div>
      )}
    </div>
  )
}
