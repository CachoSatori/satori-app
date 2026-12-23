/**
 * Recetario PR 4 · las dos vistas nuevas del módulo:
 *  · «Por revisar»: la misma pantalla del jefe de la tablet, para el jefe que tiene usuario (por sesión, 292). Solo
 *    aparece si quien entra es jefe vigente de un área en alguno de sus locales: la base lo decide (42501 si no).
 *  · «Enviadas por los jefes»: gerencia ve lo enviado, con quién y DE DÓNDE vino («desde la tablet «…»» o «desde su
 *    usuario»), y el aviso si quien mira figura como quien la revisó (G-037 #437; quien revisa no publica, salvo el
 *    dueño: 299). Publicar, devolver y deshacer están en «Para publicar».
 */
import { useEffect, useMemo, useState } from 'react'
import { misLocales } from '../../../shared/api/invConteo'
import { jefeEnviar, jefeFichas, jefeGuardar, miNombreEmpleado, propuestasGerencia, type PropuestaGerencia } from '../../../shared/api/recetarioJefe'
import type { PuestoJefe } from './puestosJefe'
import RecetasRevisar, { type FuenteJefe } from './RecetasRevisar'
import { procedencia } from './jefeLogica'
import { jefePreguntas, jefeResponder } from '../../../shared/api/recetarioPreguntas'
import { contarPreguntas, type FuentePreguntas } from '../ingredientes/preguntasLogica'
import PreguntasJefe from '../ingredientes/PreguntasJefe'
import '../../inventario/conteo/conteo.css'

export function PorRevisarSesion({ puestos, usuario }: { puestos: PuestoJefe[]; usuario: string }) {
  const [i, setI] = useState(0)
  const [vuelta, setVuelta] = useState(0)
  const p = puestos[i]
  const fuente = useMemo<FuenteJefe | null>(() => (p ? {
    modo: 'sesion', quien: usuario, local: p.local,
    leer: area => jefeFichas({ credencial: null, local: p.local }, area, null),
    guardar: (area, _emp, id, receta, accion, cont, sobre) => jefeGuardar({ credencial: null, local: p.local }, area, null, id, receta, accion, cont, sobre),
    enviar: (area, _emp, id) => jefeEnviar({ credencial: null, local: p.local }, area, null, id),
  } : null), [p, usuario])
  // PR 8: las preguntas de gerencia de esa área, con la misma pantalla de la tablet. Sin ninguna, no aparece nada.
  const fuentePreguntas = useMemo<FuentePreguntas | null>(() => (p ? {
    modo: 'sesion', quien: usuario, local: p.local,
    leer: area => jefePreguntas({ credencial: null, local: p.local }, area, null),
    responder: (area, _emp, id, r) => jefeResponder({ credencial: null, local: p.local }, area, null, id, r),
  } : null), [p, usuario])
  const [hay, setHay] = useState<{ f: FuentePreguntas; n: number } | null>(null)
  const [enPreguntas, setEnPreguntas] = useState(false)
  useEffect(() => {
    let vivo = true
    if (p && fuentePreguntas && !enPreguntas) void contarPreguntas(fuentePreguntas, p.area).then(r => { if (vivo) setHay({ f: fuentePreguntas, n: r.ok ? r.data : 0 }) })
    return () => { vivo = false }
  }, [p, fuentePreguntas, enPreguntas])
  if (!p || !fuente || !fuentePreguntas) return null
  const n = hay?.f === fuentePreguntas ? hay.n : 0
  if (enPreguntas) return (
    <div className="vt-content" style={{ padding: '0.5rem 0.75rem' }}>
      <PreguntasJefe fuente={fuentePreguntas} area={p.area} volver="‹ Volver a las recetas" onSalir={() => setEnPreguntas(false)} />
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
      const leidas = await Promise.all(r.data.map(l => propuestasGerencia(l.id)))
      if (!vivo) return
      const malo = leidas.find(x => !x.ok)
      if (malo && !malo.ok) { setError(malo.error); return }
      const m: Record<string, PropuestaGerencia[]> = {}
      r.data.forEach((l, i) => { const x = leidas[i]; m[l.id] = x.ok ? x.data : [] })
      setPorLocal(m)
      setLocal(r.data.find(l => m[l.id].length > 0)?.id ?? r.data[0]?.id ?? null)
    })
    if (perfil) void miNombreEmpleado(perfil).then(n => { if (vivo) setYo(n) })
    return () => { vivo = false }
  }, [perfil])
  const lista = porLocal && local ? porLocal[local] ?? [] : null
  if (error) return <p role="alert" className="field-error" style={{ padding: '1rem 1.5rem' }}>{error}</p>
  if (locales && locales.length === 0) return <p style={{ padding: '1rem 1.5rem' }}>No tenés locales asignados.</p>
  return (
    <div className="vt-content" style={{ padding: '1rem 1.5rem', maxWidth: 900 }} data-testid="enviadas-gerencia">
      {locales && locales.length > 1 && (
        <select aria-label="Local" value={local ?? ''} onChange={e => setLocal(e.target.value)} style={{ marginBottom: '0.75rem' }}>
          {locales.map(l => <option key={l.id} value={l.id}>{l.nombre}{porLocal ? ` (${porLocal[l.id]?.length ?? 0})` : ''}</option>)}
        </select>
      )}
      <p style={{ fontSize: '0.75rem', color: 'var(--c-gris)', margin: '0 0 0.75rem' }}>
        Lo que mandaron los jefes. Nada cambia en la ficha hasta que se publica, en «✅ Para publicar». La tablet no pide PIN: por eso cada revisión dice de dónde vino.
      </p>
      {!lista ? <div className="module-loading"><span className="loading-mark">譜</span></div>
        : lista.length === 0 ? <p>No hay revisiones enviadas.</p> : (
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            {lista.map(p => {
              const pr = procedencia(p, yo, rol)
              return (
                <li key={p.id} data-testid="enviada" style={{ border: '1px solid var(--c-linea)', borderRadius: 8, padding: '0.6rem 0.75rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <b>{p.receta}</b>
                    <span style={{ fontSize: '0.8rem', color: 'var(--c-gris)' }}>{String(Math.round(p.ventaPct * 10) / 10).replace('.', ',')} % de la venta</span>
                  </div>
                  <div style={{ fontSize: '0.85rem' }}>
                    {p.quien ? `Revisó ${p.quien}` : 'Revisó un jefe'} · {fechaHora(p.enviadoEn)} · <span data-testid="procedencia">{pr.texto}</span> · {ACCION[p.accion] ?? p.accion}
                  </div>
                  {pr.aviso && <div role="alert" data-testid="aviso-mismo" style={{ fontSize: '0.8rem', color: 'var(--c-laca)', marginTop: '0.25rem' }}>⚠ {pr.aviso}</div>}
                </li>
              )
            })}
          </ul>
        )}
    </div>
  )
}
