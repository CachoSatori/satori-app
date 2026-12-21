/**
 * Recetario → «Para publicar» (PR 5 de SPEC-recetario-consumo-por-producto §2.2, §2.9 y §5). Lo que mandaron los jefes
 * desde la tablet (o con su usuario): se publica en lote, se devuelve con un motivo de un toque, se saca de uso o se
 * deshace un lote. Usa las funciones de la 292 (ya en prod) y `recetario_local_activar` de la 246; sin migración.
 *
 * Quién: dueño y contador publican, devuelven y sacan de uso (D-RC-2); el manager de su local solo mira (la 292 se lo
 * dice con `puede_publicar`). RC-11 lo exige la base; acá se explica en palabras.
 * Sin señal: se ve la última lista leída y no se publica nada (§2.8: no se encolan publicaciones).
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { todayCR } from '../../../shared/utils'
import {
  deshacerLote, devolverPropuesta, leerPropuestas, misLocales, nuevoIdLote, publicarLote, sacarDeUso, activarEnLocal,
} from '../../../shared/api/recetarioPublicar'
import {
  ACCION_TXT, MOTIVOS_DEVOLVER, comparar, esPublicable, fraseDeshacer, fraseLote, marcadaPorDefecto, motivoSacarDeUso,
  pideSacarDeUso, resultadoTexto, resumenCambios,
  type ListaPropuestas, type Propuesta, type ResultadoLote, type TipoCambio,
} from './publicarLogica'

type Vista = 'enviada' | 'devuelta' | 'publicada'
const AREA_TXT: Record<string, string> = { cocina: 'Cocina', sushi: 'Sushi', barra: 'Barra' }
const LOCAL_TXT: Record<string, string> = { 'santa-teresa': 'Santa Teresa', nosara: 'Nosara' }

const cuando = (iso: string | null) => {
  if (!iso) return ''
  try {
    const f = new Intl.DateTimeFormat('es-CR', { timeZone: 'America/Costa_Rica', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
    return f.format(new Date(iso))
  } catch { return '' }
}
const pct = (n: number) => `${new Intl.NumberFormat('es-CR', { maximumFractionDigits: 1 }).format(n)} %`

const chip = (activo: boolean): React.CSSProperties => ({
  padding: '0.3rem 0.65rem', borderRadius: 999, fontSize: '0.75rem', cursor: 'pointer',
  border: `1px solid ${activo ? 'var(--c-oro)' : 'var(--c-linea)'}`,
  background: activo ? 'var(--c-oro)' : 'transparent', color: activo ? 'var(--c-fondo, #fff)' : 'var(--c-gris)',
})
const btn = (fuerte = false): React.CSSProperties => ({
  padding: '0.55rem 0.9rem', borderRadius: 8, fontSize: '0.85rem', cursor: 'pointer', minHeight: 44,
  border: `1px solid ${fuerte ? 'var(--c-oro)' : 'var(--c-linea)'}`,
  background: fuerte ? 'var(--c-oro)' : 'transparent', color: fuerte ? 'var(--c-fondo, #fff)' : 'inherit',
})

interface Aviso { tipo: 'ok' | 'error'; texto: string; deshacer?: string; volverAUsar?: { receta: string } }

export default function ParaPublicarVista({ onCantidad }: { onCantidad?: (n: number) => void }) {
  const [locales, setLocales] = useState<string[] | null>(null)
  const [local, setLocal] = useState<string | null>(null)
  const [datos, setDatos] = useState<ListaPropuestas | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [vista, setVista] = useState<Vista>('enviada')
  const [marcadas, setMarcadas] = useState<Set<string>>(new Set())
  const [abierta, setAbierta] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [aviso, setAviso] = useState<Aviso | null>(null)
  const [filasLote, setFilasLote] = useState<ResultadoLote['filas'] | null>(null)
  const [pregunta, setPregunta] = useState<{ ids: string[] } | null>(null)
  // RC-11: las que la base no publicó porque las revisó quien mira. No vuelven a venir marcadas y la fila lo dice.
  const [mias, setMias] = useState<Set<string>>(new Set())
  const [enLinea, setEnLinea] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false))

  useEffect(() => {
    const on = () => setEnLinea(true); const off = () => setEnLinea(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])

  // Locales de quien mira. Con más de uno, arranca en el que tiene más para publicar.
  useEffect(() => {
    let vivo = true
    void misLocales().then(async ls => {
      if (!vivo) return
      if (!ls || ls.length === 0) { setLocales([]); return }
      setLocales(ls)
      if (ls.length === 1) { setLocal(ls[0]); return }
      const n = await Promise.all(ls.map(async l => {
        const r = await leerPropuestas(l)
        return r.ok ? r.dato.propuestas.filter(p => p.estado === 'enviada').length : -1
      }))
      if (!vivo) return
      const max = Math.max(...n)
      setLocal(ls[max > 0 ? n.indexOf(max) : Math.max(0, ls.indexOf('santa-teresa'))])
    })
    return () => { vivo = false }
  }, [])

  const aplicar = useCallback((r: Awaited<ReturnType<typeof leerPropuestas>>, remarcar: boolean) => {
    if (!r.ok) { setError(r.error); return }
    setError(null)
    setDatos(r.dato)
    onCantidad?.(r.dato.propuestas.filter(p => p.estado === 'enviada').length)
    if (remarcar) setMarcadas(new Set(r.dato.propuestas.filter(marcadaPorDefecto).map(p => p.id)))
  }, [onCantidad])
  const marcadasSin = (ids: Set<string>, fuera: Set<string>) => new Set([...ids].filter(id => !fuera.has(id)))
  const cargar = async (l: string, remarcar: boolean) => aplicar(await leerPropuestas(l), remarcar)

  useEffect(() => {
    if (!local) return
    let vivo = true
    void leerPropuestas(local).then(r => { if (vivo) aplicar(r, true) })
    return () => { vivo = false }
  }, [local, aplicar])

  const grupos = useMemo(() => {
    const ps = datos?.propuestas ?? []
    return {
      enviada: ps.filter(p => p.estado === 'enviada'),
      devuelta: ps.filter(p => p.estado === 'devuelta' || p.estado === 'abierta'),
      publicada: ps.filter(p => p.estado === 'publicada').slice(0, 50),
    }
  }, [datos])

  if (locales && locales.length === 0) {
    return <p className="field-error" role="alert" style={{ padding: '1rem 1.5rem' }}>Tu usuario no tiene un local asignado: pedile al dueño que te asigne uno.</p>
  }
  if (error && !datos) return <p role="alert" className="field-error" style={{ padding: '1rem 1.5rem' }}>{error}</p>
  if (!datos || !local) return <div className="module-loading"><span className="loading-mark">譜</span></div>

  const puede = datos.puedePublicar
  const lista = grupos[vista]
  const marcadasEnviadas = grupos.enviada.filter(p => marcadas.has(p.id))
  const conAviso = grupos.enviada.filter(p => !marcadaPorDefecto(p)).length

  async function publicar(ids: string[], tipo: TipoCambio | null, desde: string | null) {
    if (!local) return
    setOcupado(true); setAviso(null); setFilasLote(null)
    const r = await publicarLote(nuevoIdLote(), local, ids, tipo, desde)
    setOcupado(false); setPregunta(null)
    if (!r.ok) { setAviso({ tipo: 'error', texto: r.error }); return }
    const malas = r.dato.filas.filter(f => !resultadoTexto(f.resultado).ok)
    const nuevasMias = new Set([...mias, ...r.dato.filas.filter(f => f.resultado === 'la_reviso_quien_publica').map(f => f.propuesta)])
    setMias(nuevasMias)
    setFilasLote(malas.length > 0 ? r.dato.filas : null)
    setAviso({ tipo: malas.length === r.dato.filas.length ? 'error' : 'ok', texto: fraseLote(r.dato), deshacer: r.dato.publicadas > 0 ? r.dato.lote : undefined })
    setAbierta(null)
    await cargar(local, true)
    setMarcadas(m => marcadasSin(m, nuevasMias))
  }
  function pedirPublicar(ids: string[]) {
    if (ids.length === 0) return
    const ps = datos!.propuestas.filter(p => ids.includes(p.id))
    if (ps.some(p => p.requiereTipoCambio)) setPregunta({ ids })
    else void publicar(ids, null, null)
  }
  async function deshacer(lote: string) {
    if (!local) return
    setOcupado(true)
    const r = await deshacerLote(lote)
    setOcupado(false); setFilasLote(null)
    setAviso(r.ok ? { tipo: 'ok', texto: fraseDeshacer(r.dato) } : { tipo: 'error', texto: r.error })
    await cargar(local, true)
    setMarcadas(m => marcadasSin(m, mias))
  }
  async function devolver(p: Propuesta, motivo: string) {
    if (!local) return
    setOcupado(true)
    const r = await devolverPropuesta(p.id, motivo)
    setOcupado(false)
    setAviso(r.ok ? { tipo: 'ok', texto: `«${p.nombre}» volvió a ${p.quien ?? 'el jefe'}: le aparece primera en su lista.` } : { tipo: 'error', texto: r.error })
    if (r.ok) setAbierta(null)
    await cargar(local, false)
  }
  async function sacar(p: Propuesta) {
    if (!local) return
    setOcupado(true)
    const r = await sacarDeUso(p.recetaId, local, p.id, motivoSacarDeUso(p))
    setOcupado(false)
    setAviso(r.ok
      ? { tipo: 'ok', texto: `«${p.nombre}» quedó fuera de uso en ${LOCAL_TXT[local] ?? local}. No se borró nada.`, volverAUsar: { receta: p.recetaId } }
      : { tipo: 'error', texto: r.error })
    if (r.ok) setAbierta(null)
    await cargar(local, false)
  }
  async function volverAUsar(receta: string) {
    if (!local) return
    setOcupado(true)
    const r = await activarEnLocal(receta, local, true)
    setOcupado(false)
    setAviso(r.ok ? { tipo: 'ok', texto: 'La receta vuelve a usarse en este local.' } : { tipo: 'error', texto: r.error })
  }

  const nombreDe = (id: string) => datos.propuestas.find(p => p.id === id)?.nombre ?? 'Ficha'
  const sinSenal = !enLinea

  return (
    <div className="vt-content" style={{ padding: '1rem 1.5rem', maxWidth: 900 }}>
      {locales && locales.length > 1 && (
        <div role="group" aria-label="Local" style={{ display: 'flex', gap: '0.4rem', marginBottom: '0.6rem' }}>
          {locales.map(l => (
            <button key={l} type="button" style={chip(l === local)} aria-pressed={l === local}
              onClick={() => { setLocal(l); setAviso(null); setFilasLote(null) }}>{LOCAL_TXT[l] ?? l}</button>
          ))}
        </div>
      )}

      <div role="group" aria-label="Estado" style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', marginBottom: '0.75rem' }}>
        <button type="button" style={chip(vista === 'enviada')} aria-pressed={vista === 'enviada'} onClick={() => setVista('enviada')}>Para publicar {grupos.enviada.length}</button>
        <button type="button" style={chip(vista === 'devuelta')} aria-pressed={vista === 'devuelta'} onClick={() => setVista('devuelta')}>Con el jefe {grupos.devuelta.length}</button>
        <button type="button" style={chip(vista === 'publicada')} aria-pressed={vista === 'publicada'} onClick={() => setVista('publicada')}>Publicadas {grupos.publicada.length}</button>
      </div>

      {!puede && (
        <p data-testid="solo-mirar" style={{ fontSize: '0.8rem', color: 'var(--c-gris)', margin: '0 0 0.75rem' }}>
          Publican el dueño y el contador. Vos ves lo que mandaron los jefes de tu local.
        </p>
      )}
      {sinSenal && <p role="status" className="field-error" style={{ margin: '0 0 0.75rem' }}>Sin señal: ves la última lista. Publicar, devolver y deshacer esperan la señal.</p>}
      {error && datos && <p role="alert" className="field-error" style={{ margin: '0 0 0.75rem' }}>{error}</p>}

      {aviso && (
        <div role="status" data-testid="aviso" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.6rem', padding: '0.6rem 0.8rem',
          marginBottom: '0.75rem', borderRadius: 8, border: `1px solid ${aviso.tipo === 'ok' ? 'var(--c-oro)' : 'var(--c-laca, #b33)'}`, fontSize: '0.85rem' }}>
          <span style={{ flex: '1 1 200px' }}>{aviso.texto}</span>
          {aviso.deshacer && puede && (
            <button type="button" style={btn()} disabled={ocupado || sinSenal} onClick={() => void deshacer(aviso.deshacer!)}>Deshacer</button>
          )}
          {aviso.volverAUsar && (
            <button type="button" style={btn()} disabled={ocupado || sinSenal} onClick={() => void volverAUsar(aviso.volverAUsar!.receta)}>Volver a usar</button>
          )}
        </div>
      )}
      {filasLote && (
        <ul data-testid="filas-lote" style={{ listStyle: 'none', padding: 0, margin: '0 0 0.75rem', fontSize: '0.8rem' }}>
          {filasLote.filter(f => !resultadoTexto(f.resultado).ok).map(f => (
            <li key={f.propuesta} style={{ padding: '0.25rem 0' }}><b>{nombreDe(f.propuesta)}</b>: {resultadoTexto(f.resultado).texto}</li>
          ))}
        </ul>
      )}

      {lista.length === 0 && (
        <p style={{ fontSize: '0.85rem', color: 'var(--c-gris)' }}>
          {vista === 'enviada' ? 'No hay recetas para publicar. Cuando un jefe mande una desde la tablet, aparece acá.'
            : vista === 'devuelta' ? 'Ninguna revisión está de vuelta con el jefe.' : 'Todavía no se publicó ninguna desde acá.'}
        </p>
      )}

      <ul style={{ listStyle: 'none', padding: 0, margin: 0 }} data-testid="propuestas-lista">
        {lista.map(p => (
          <li key={p.id} style={{ borderBottom: '1px solid var(--c-linea)' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', padding: '0.55rem 0' }}>
              {vista === 'enviada' && puede && (
                <input type="checkbox" aria-label={`Marcar ${p.nombre}`} checked={marcadas.has(p.id)} disabled={!esPublicable(p)}
                  data-testid={`marca-${p.id}`} style={{ width: 22, height: 22, marginTop: 2 }}
                  onChange={e => setMarcadas(m => { const n = new Set(m); if (e.target.checked) n.add(p.id); else n.delete(p.id); return n })} />
              )}
              <button type="button" onClick={() => setAbierta(abierta === p.id ? null : p.id)} aria-expanded={abierta === p.id}
                data-testid={`propuesta-${p.id}`}
                style={{ flex: 1, textAlign: 'left', background: 'none', border: 0, padding: 0, cursor: 'pointer', color: 'inherit' }}>
                <span style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem' }}>
                  <span style={{ fontWeight: 600 }}>{p.nombre}</span>
                  <span style={{ fontSize: '0.75rem', color: 'var(--c-gris)', whiteSpace: 'nowrap' }}>{pct(p.ventaPct)} de la venta</span>
                </span>
                <span style={{ display: 'block', fontSize: '0.75rem', color: 'var(--c-gris)', marginTop: 2 }}>
                  {p.quien ?? 'Jefe'} · {cuando(p.enviadoEn ?? p.actualizadoEn)} · {resumenCambios(p)}
                  {p.aparato && <span data-testid="desde-tablet"> · desde la tablet</span>}
                  {p.avisos.length > 0 && <span style={{ color: 'var(--c-oro-texto)' }}> · ⚠ {p.avisos.length === 1 ? '1 aviso' : `${p.avisos.length} avisos`}</span>}
                  {p.estado === 'devuelta' && p.motivoDevolucion && <> · devuelta: «{p.motivoDevolucion}»</>}
                  {p.estado === 'abierta' && <> · el jefe la está corrigiendo</>}
                  {mias.has(p.id) && <span data-testid="la-revisaste"> · la revisaste vos: la publica otra persona</span>}
                  {' ›'}
                </span>
              </button>
            </div>
            {abierta === p.id && (
              <Detalle p={p} puede={puede} ocupado={ocupado || sinSenal}
                onPublicar={() => pedirPublicar([p.id])} onDevolver={m => void devolver(p, m)} onSacar={() => void sacar(p)} />
            )}
          </li>
        ))}
      </ul>

      {vista === 'enviada' && puede && grupos.enviada.length > 0 && (
        <div style={{ position: 'sticky', bottom: 0, background: 'var(--c-fondo, #fff)', padding: '0.75rem 0', borderTop: '1px solid var(--c-linea)', marginTop: '0.5rem' }}>
          <button type="button" style={{ ...btn(true), width: '100%' }} data-testid="publicar-marcadas"
            disabled={ocupado || sinSenal || marcadasEnviadas.length === 0} onClick={() => pedirPublicar(marcadasEnviadas.map(p => p.id))}>
            {ocupado ? 'Publicando…' : marcadasEnviadas.length === 1 ? 'Publicar la marcada' : `Publicar las ${marcadasEnviadas.length} marcadas`}
          </button>
          {conAviso > 0 && (
            <p style={{ fontSize: '0.75rem', color: 'var(--c-gris)', margin: '0.35rem 0 0' }}>
              {conAviso === 1 ? 'La que tiene aviso se abre aparte.' : `Las ${conAviso} que tienen aviso se abren aparte.`}
            </p>
          )}
        </div>
      )}

      {pregunta && <PreguntaCambio n={datos.propuestas.filter(p => pregunta.ids.includes(p.id) && p.requiereTipoCambio).length} ocupado={ocupado}
        onCancelar={() => setPregunta(null)} onElegir={(t, d) => void publicar(pregunta.ids, t, d)} />}

      {datos.lotes.length > 0 && puede && (
        <section aria-label="Últimos lotes" data-testid="ultimos-lotes" style={{ marginTop: '1.25rem', fontSize: '0.8rem' }}>
          <div style={{ fontWeight: 600, marginBottom: '0.3rem' }}>Últimos lotes (30 días)</div>
          <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {datos.lotes.map(l => (
              <li key={l.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', padding: '0.3rem 0', borderBottom: '1px solid var(--c-linea)' }}>
                <span>{cuando(l.hechoEn)} · {l.publicadas === 1 ? '1 ficha' : `${l.publicadas} fichas`}{l.yo ? ' · lo hiciste vos' : ''}</span>
                <button type="button" style={btn()} disabled={ocupado || sinSenal} onClick={() => void deshacer(l.id)}>Deshacer</button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

function Detalle({ p, puede, ocupado, onPublicar, onDevolver, onSacar }: {
  p: Propuesta; puede: boolean; ocupado: boolean
  onPublicar: () => void; onDevolver: (motivo: string) => void; onSacar: () => void
}) {
  const [devolviendo, setDevolviendo] = useState(false)
  const [otra, setOtra] = useState<string | null>(null)
  const [confirmarSacar, setConfirmarSacar] = useState(false)
  const filas = comparar(p)
  const marca: Record<string, string> = { nueva: '← la agregó', sacada: '← la sacó', cambio: '← la cambió', igual: '' }
  const enviada = p.estado === 'enviada'
  return (
    <div data-testid="propuesta-detalle" style={{ padding: '0 0 0.9rem 0.25rem', fontSize: '0.82rem', lineHeight: 1.45 }}>
      <div style={{ color: 'var(--c-gris)', fontSize: '0.75rem', marginBottom: '0.4rem' }}>
        {AREA_TXT[p.area] ?? p.area} · Revisó {p.quien ?? 'el jefe'} · {cuando(p.enviadoEn ?? p.actualizadoEn)}
        {p.aparato ? <> · <b data-testid="detalle-tablet">desde la tablet</b> ({p.aparato}): la tablet no pide PIN, así que el nombre lo eligió quien la usaba</> : ' · con su usuario'}
        {' · '}{ACCION_TXT[p.accion]}
      </div>

      {(p.ahora.length > 0 || p.antes.length > 0) && (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ borderCollapse: 'collapse', width: '100%', maxWidth: 720 }}>
            <thead>
              <tr style={{ fontSize: '0.72rem', color: 'var(--c-gris)', textAlign: 'left' }}>
                <th style={{ padding: '0.15rem 0.5rem 0.15rem 0', fontWeight: 500 }}>Lleva</th>
                <th style={{ padding: '0.15rem 0.5rem', fontWeight: 500 }}>En la ficha importada</th>
                <th style={{ padding: '0.15rem 0.5rem', fontWeight: 500 }}>Como lo hacen</th>
              </tr>
            </thead>
            <tbody>
              {filas.map(f => (
                <tr key={f.clave} data-cambio={f.cambio}>
                  <td style={{ padding: '0.15rem 0.5rem 0.15rem 0' }}>{f.esPreparacion ? '↳ ' : ''}{f.nombre}</td>
                  <td style={{ padding: '0.15rem 0.5rem', whiteSpace: 'nowrap', color: 'var(--c-gris)' }}>{f.antes ?? '—'}</td>
                  <td style={{ padding: '0.15rem 0.5rem', whiteSpace: 'nowrap' }}>
                    {f.ahora ?? 'no lleva'} {marca[f.cambio] && <span style={{ color: 'var(--c-oro-texto)', fontSize: '0.72rem' }}>{marca[f.cambio]}</span>}
                  </td>
                </tr>
              ))}
              {(p.rindeAntes || p.rindeAhora) && (
                <tr>
                  <td style={{ padding: '0.15rem 0.5rem 0.15rem 0' }}>Rinde</td>
                  <td style={{ padding: '0.15rem 0.5rem', color: 'var(--c-gris)' }}>{p.rindeAntes ?? '—'}</td>
                  <td style={{ padding: '0.15rem 0.5rem' }}>{p.rindeAhora ?? p.rindeAntes ?? '—'}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {p.dudas.length > 0 && <p style={{ margin: '0.4rem 0 0' }}>Dudas del jefe: {p.dudas.map(d => `«${d}»`).join(' · ')}</p>}
      {p.nota && <p style={{ margin: '0.4rem 0 0' }}>Nota del jefe: «{p.nota}»</p>}

      {p.avisos.length > 0 && (
        <div data-testid="avisos" style={{ marginTop: '0.5rem' }}>
          <div style={{ fontWeight: 600 }}>Avisos</div>
          <ul style={{ margin: '0.15rem 0 0 1.1rem', padding: 0 }}>{p.avisos.map((a, i) => <li key={i}>{a.texto}</li>)}</ul>
        </div>
      )}

      {puede && enviada && !devolviendo && !confirmarSacar && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.75rem' }}>
          <button type="button" style={btn()} disabled={ocupado} onClick={() => setDevolviendo(true)}>Devolver a {p.quien ?? 'el jefe'}</button>
          {pideSacarDeUso(p) && <button type="button" style={btn()} disabled={ocupado} onClick={() => setConfirmarSacar(true)}>Sacar de uso</button>}
          {esPublicable(p) && <button type="button" style={btn(true)} disabled={ocupado} onClick={onPublicar}>Publicar</button>}
        </div>
      )}
      {puede && enviada && !esPublicable(p) && !devolviendo && !confirmarSacar && (
        <p style={{ fontSize: '0.75rem', color: 'var(--c-gris)', margin: '0.4rem 0 0' }}>
          No hay receta para publicar: «Sacar de uso» la apaga en este local y cierra la revisión; «Devolver» se la manda de vuelta al jefe.
        </p>
      )}
      {puede && enviada && (
        <p style={{ fontSize: '0.72rem', color: 'var(--c-gris)', margin: '0.4rem 0 0' }}>
          ¿Hay que corregir algo? Devolvésela al jefe con el motivo: corregirla desde acá llega en otro paso.
        </p>
      )}

      {devolviendo && (
        <div role="group" aria-label="Motivo para devolver" style={{ marginTop: '0.75rem' }}>
          <div style={{ marginBottom: '0.35rem' }}>¿Por qué la devolvés?</div>
          {otra === null ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
              {MOTIVOS_DEVOLVER.map(m => <button key={m} type="button" style={btn()} disabled={ocupado} onClick={() => onDevolver(m)}>{m}</button>)}
              <button type="button" style={btn()} disabled={ocupado} onClick={() => setOtra('')}>Otra cosa…</button>
              <button type="button" style={btn()} onClick={() => setDevolviendo(false)}>Cancelar</button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
              <input aria-label="Motivo" value={otra} maxLength={200} onChange={e => setOtra(e.target.value)} placeholder="Qué tiene que mirar el jefe"
                style={{ flex: '1 1 220px', padding: '0.45rem 0.6rem', fontSize: '0.85rem' }} />
              <button type="button" style={btn(true)} disabled={ocupado || otra.trim() === ''} onClick={() => onDevolver(otra.trim())}>Devolver</button>
              <button type="button" style={btn()} onClick={() => setOtra(null)}>Volver</button>
            </div>
          )}
        </div>
      )}
      {confirmarSacar && (
        <div role="group" aria-label="Sacar de uso" style={{ marginTop: '0.75rem' }}>
          <p style={{ margin: '0 0 0.4rem' }}>
            «{p.nombre}» deja de usarse en este local y la revisión se cierra. No se publica nada y no se borra nada: se puede volver a usar.
          </p>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <button type="button" style={btn(true)} disabled={ocupado} onClick={onSacar}>Sí, sacar de uso</button>
            <button type="button" style={btn()} onClick={() => setConfirmarSacar(false)}>Cancelar</button>
          </div>
        </div>
      )}
    </div>
  )
}

function PreguntaCambio({ n, ocupado, onElegir, onCancelar }: {
  n: number; ocupado: boolean; onElegir: (t: TipoCambio, desde: string | null) => void; onCancelar: () => void
}) {
  const hoy = todayCR()
  const [desde, setDesde] = useState(hoy)
  return (
    <div role="dialog" aria-modal="true" aria-label="¿Qué es este cambio?" data-testid="pregunta-cambio"
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center', zIndex: 50 }}>
      <div style={{ background: 'var(--c-fondo, #fff)', padding: '1rem', borderRadius: '12px 12px 0 0', width: '100%', maxWidth: 520 }}>
        <div style={{ fontWeight: 600, marginBottom: '0.35rem' }}>¿Qué es este cambio?</div>
        <p style={{ fontSize: '0.8rem', color: 'var(--c-gris)', margin: '0 0 0.6rem' }}>
          {n === 1 ? 'Una de las fichas ya estaba publicada.' : `${n} de las fichas ya estaban publicadas.`} La respuesta vale para {n === 1 ? 'esa' : 'todas esas'}.
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          <button type="button" style={btn()} disabled={ocupado} onClick={() => onElegir('corrige_error', null)}>Corrige un error (vale también para lo ya vendido)</button>
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <button type="button" style={{ ...btn(), flex: '1 1 200px' }} disabled={ocupado || desde < hoy} onClick={() => onElegir('cambia_desde', desde)}>La receta cambia desde</button>
            <input type="date" aria-label="Desde qué día" value={desde} min={hoy} onChange={e => setDesde(e.target.value)} style={{ padding: '0.45rem' }} />
          </div>
          <button type="button" style={btn()} onClick={onCancelar}>Cancelar</button>
        </div>
      </div>
    </div>
  )
}
