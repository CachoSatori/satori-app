/**
 * Recetario PR 4 · dos vistas del módulo:
 *  · «Por revisar»: la misma pantalla del jefe de la tablet, para el jefe que tiene usuario (por sesión, 292). Solo
 *    aparece si quien entra es jefe vigente de un área en alguno de sus locales: la base lo decide (42501 si no).
 *  · El filtro «Con el jefe» de «Recetas» (antes, la pestaña «Enviadas por los jefes»): lo que mandaron y espera publicarse, y
 *    lo que hoy tiene el jefe porque se le devolvió o porque lo dejó empezado. De lo enviado, con quién y DE DÓNDE vino («desde la tablet «…»» o «desde su
 *    usuario»), y el aviso si quien mira figura como quien la revisó (G-037 #437; quien revisa no publica, salvo el
 *    dueño: 299). Publicar, devolver y deshacer están en «Pendientes» → «Publicar las recetas».
 */
import { useEffect, useMemo, useState } from 'react'
import { misLocales } from '../../../shared/api/invConteo'
import { miNombreEmpleado, propuestasGerencia, type PropuestaGerencia } from '../../../shared/api/recetarioJefe'
import type { PuestoJefe } from './puestosJefe'
import RecetasRevisar, { type FuenteJefe } from './RecetasRevisar'
import { procedencia } from './jefeLogica'
import { fuentePreguntas, fuenteRecetas } from './fuentesSesion'
import { contarPreguntas, type FuentePreguntas } from '../ingredientes/preguntasLogica'
import PreguntasJefe from '../ingredientes/PreguntasJefe'
import '../../inventario/conteo/conteo.css'

export function PorRevisarSesion({ puestos, usuario, empezar }: {
  puestos: PuestoJefe[]; usuario: string; /** El renglón de «Pendientes» que se tocó: qué puesto y si son las preguntas. */ empezar?: { local: string | null; area: string | null; preguntas: boolean }
}) {
  const [i, setI] = useState(() => Math.max(0, puestos.findIndex(x => x.local === empezar?.local && x.area === empezar?.area)))
  const [vuelta, setVuelta] = useState(0)
  const p = puestos[i]
  const fuente = useMemo<FuenteJefe | null>(() => (p ? fuenteRecetas(p, usuario) : null), [p, usuario])
  // PR 8: las preguntas de gerencia de esa área, con la misma pantalla de la tablet. Sin ninguna, no aparece nada.
  const preguntas = useMemo<FuentePreguntas | null>(() => (p ? fuentePreguntas(p, usuario) : null), [p, usuario])
  const [hay, setHay] = useState<{ f: FuentePreguntas; n: number } | null>(null)
  const [enPreguntas, setEnPreguntas] = useState(!!empezar?.preguntas)
  useEffect(() => {
    let vivo = true
    if (p && preguntas && !enPreguntas) void contarPreguntas(preguntas, p.area).then(r => { if (vivo) setHay({ f: preguntas, n: r.ok ? r.data : 0 }) })
    return () => { vivo = false }
  }, [p, preguntas, enPreguntas])
  if (!p || !fuente || !preguntas) return null
  const n = hay?.f === preguntas ? hay.n : 0
  if (enPreguntas) return (
    <div className="vt-content" style={{ padding: '0.5rem 0.75rem' }}>
      <PreguntasJefe fuente={preguntas} area={p.area} volver="‹ Volver a las recetas" onSalir={() => setEnPreguntas(false)} />
    </div>
  )
  return (
    <div className="vt-content" style={{ padding: '0.5rem 0.75rem' }}>
      {puestos.length > 1 && (
        <div className="rj-pestanas" role="group" aria-label="Qué recetas">
          {puestos.map((x, k) => (
            <button key={`${x.local}:${x.area}`} type="button" className={`rj-pestana${k === i ? ' activa' : ''}`} aria-pressed={k === i} onClick={() => setI(k)}>
              {x.area === 'cocina' ? 'Cocina' : 'Barra'} · {x.nombreLocal}
            </button>
          ))}
        </div>
      )}
      {n > 0 && (
        <div className="cnt" style={{ marginBottom: '0.5rem' }}>
          <button type="button" className="cnt-accion" style={{ width: '100%', minHeight: 56 }} data-testid="sesion-preguntas" onClick={() => setEnPreguntas(true)}>
            Preguntas de gerencia ({n})
          </button>
        </div>
      )}
      <RecetasRevisar key={`${p.local}:${p.area}:${vuelta}`} fuente={fuente} area={p.area} volver="‹ Volver a la lista" onSalir={() => setVuelta(v => v + 1)} />
    </div>
  )
}

const fechaHora = (iso: string | null) => {
  if (!iso) return ''
  try { return new Intl.DateTimeFormat('es-CR', { timeZone: 'America/Costa_Rica', dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso)) } catch { return '' }
}
/** La misma agrupación que «Con el jefe» en «Publicar las recetas». */
const conElJefe = (p: PropuestaGerencia) => p.estado === 'devuelta' || p.estado === 'abierta'
const ACCION: Record<string, string> = {
  asi_lo_hacemos: 'así lo hacemos', no_se_hace_mas: 'no se hace más', se_compra_hecha: 'se compra hecha', pasar_al_dueno: 'pasar al dueño',
}

export function EnviadasGerencia({ perfil, rol }: { perfil: string | null; rol: string }) {
  const [locales, setLocales] = useState<{ id: string; nombre: string }[] | null>(null)
  const [local, setLocal] = useState<string | null>(null)
  // se leen todos los locales a la vez: el elegido de entrada es el primero con algo enviado (nunca un local fijo, RC-8)
  const [porLocal, setPorLocal] = useState<Record<string, PropuestaGerencia[]> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [yo, setYo] = useState<string | null>(null)
  useEffect(() => {
    let vivo = true
    void misLocales().then(async r => {
      if (!vivo) return
      if (!r.ok) { setError(r.error); return }
      setLocales(r.data)
      const leidas = await Promise.all(r.data.map(l => propuestasGerencia(l.id, 'todas')))
      if (!vivo) return
      const malo = leidas.find(x => !x.ok)
      if (malo && !malo.ok) { setError(malo.error); return }
      const m: Record<string, PropuestaGerencia[]> = {}
      r.data.forEach((l, i) => { const x = leidas[i]; m[l.id] = x.ok ? x.data.filter(p => p.estado === 'enviada' || conElJefe(p)) : [] })
      setPorLocal(m)
      setLocal(r.data.find(l => m[l.id].length > 0)?.id ?? r.data[0]?.id ?? null)
    })
    if (perfil) void miNombreEmpleado(perfil).then(n => { if (vivo) setYo(n) })
    return () => { vivo = false }
  }, [perfil])
  const lista = porLocal && local ? porLocal[local] ?? [] : null
  const mandadas = lista?.filter(p => p.estado === 'enviada') ?? [], tiene = lista?.filter(conElJefe) ?? []
  if (error) return <p role="alert" className="field-error">{error}</p>
  if (locales && locales.length === 0) return <p>No tenés locales asignados.</p>
  return (
    <div data-testid="enviadas-gerencia">
      {locales && locales.length > 1 && (
        <select aria-label="Local" value={local ?? ''} onChange={e => setLocal(e.target.value)} style={{ marginBottom: '0.75rem' }}>
          {locales.map(l => <option key={l.id} value={l.id}>{l.nombre}{porLocal ? ` (${porLocal[l.id]?.length ?? 0})` : ''}</option>)}
        </select>
      )}
      <p style={{ fontSize: '0.75rem', color: 'var(--c-gris)', margin: '0 0 0.75rem' }}>
        Nada cambia en la receta hasta que se publica, en «Pendientes» → «Publicar las recetas». La tablet no pide PIN: por eso cada revisión dice de dónde vino.
      </p>
      {!lista ? <div className="module-loading"><span className="loading-mark">譜</span></div>
        : lista.length === 0 ? <p>El jefe no tiene ninguna a medias y no hay ninguna que espere publicarse. Las que todavía no empezó están en «Borrador».</p> : (
          <>
            {mandadas.length > 0 && <h3 style={TITULO_GRUPO}>Ya las mandó el jefe: esperan publicarse ({mandadas.length})</h3>}
            <ul style={LISTA}>{mandadas.map(p => <Mandada key={p.id} p={p} yo={yo} rol={rol} />)}</ul>
            {tiene.length > 0 && <h3 style={TITULO_GRUPO}>Las tiene el jefe ({tiene.length})</h3>}
            <ul style={LISTA}>
              {tiene.map(p => (
                <li key={p.id} data-testid="con-el-jefe" style={TARJETA}>
                  <Cabeza p={p} />
                  <div style={{ fontSize: '0.85rem' }}>{p.estado === 'devuelta' ? 'Se le devolvió para corregir' : 'La empezó y todavía no la mandó'}</div>
                </li>
              ))}
            </ul>
          </>
        )}
    </div>
  )
}

const LISTA: React.CSSProperties = { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '0.5rem' }
const TARJETA: React.CSSProperties = { border: '1px solid var(--c-linea)', borderRadius: 8, padding: '0.6rem 0.75rem' }
const TITULO_GRUPO: React.CSSProperties = { fontSize: '0.9rem', fontWeight: 600, margin: '0.9rem 0 0.5rem' }
/** La venta solo si se sabe: sin prioridad cargada la base manda 0, y «0 % de la venta» sería mentira. */
const Cabeza = ({ p }: { p: PropuestaGerencia }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
    <b>{p.receta}</b>
    {p.ventaPct > 0 && <span style={{ fontSize: '0.8rem', color: 'var(--c-gris)' }}>{String(Math.round(p.ventaPct * 10) / 10).replace('.', ',')} % de la venta</span>}
  </div>
)
function Mandada({ p, yo, rol }: { p: PropuestaGerencia; yo: string | null; rol: string }) {
  const pr = procedencia(p, yo, rol)
  return (
    <li data-testid="enviada" style={TARJETA}>
      <Cabeza p={p} />
      <div style={{ fontSize: '0.85rem' }}>
        {p.quien ? `Revisó ${p.quien}` : 'Revisó un jefe'} · {fechaHora(p.enviadoEn)} · <span data-testid="procedencia">{pr.texto}</span> · {ACCION[p.accion] ?? p.accion}
      </div>
      {pr.aviso && <div role="alert" data-testid="aviso-mismo" style={{ fontSize: '0.8rem', color: 'var(--c-laca)', marginTop: '0.25rem' }}>⚠ {pr.aviso}</div>}
    </li>
  )
}
