/**
 * Recetario → «Recetas» (antes «Fichas», PR 1 de SPEC-recetario-consumo-por-producto §5 y §2.2). Las fichas de la base de
 * la marca con su estado, sus líneas, lo que no entró al borrador y de dónde vino. Acá no se edita ni se publica
 * la receta; adentro de cada una, el dueño suma alérgenos. «Con el jefe» es un filtro más (antes, la pestaña «Enviadas por los
 * jefes»), y «Importar fichas», un botón solo del dueño (la base responde 42501 a cualquier otro). Sin plata: no hay ni una columna de plata en lo que se lee.
 *
 * Quién ve qué (lo decide la RLS de la 246 y la 248, no esta pantalla):
 *   · dueño y contador: todo, también las líneas que no entraron (la ficha de origen de la 248);
 *   · manager: las fichas y las líneas del borrador; lo que no entró le sale «lo ven el dueño y el contador».
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { getFichas, puedeVerOrigen } from '../../../shared/api/recetarioFichas'
import AlergenosReceta from '../alergenos/AlergenosReceta'
import { CONSULTAR, type ItemAlergenos } from '../alergenos/alergenosLogica'
import { EnviadasGerencia } from '../jefe/RevisarSesion'
import {
  buscar, cantidadTexto, contar, estadoTexto, filtrar,
  type Area, type FichaVista, type Filtro,
} from './fichasLogica'

const AREA_TXT: Record<Area, string> = { cocina: 'Cocina', sushi: 'Sushi', barra: 'Barra' }
const TIPO_TXT: Record<string, string> = { plato: 'plato', preparacion: 'preparación', reventa: 'se vende tal cual' }
const CARPETA_TXT: Record<string, string> = { completas: 'Completas', incompletas: 'Incompletas' }

const fechaCR = (iso: string | null) => {
  if (!iso) return null
  try { return new Intl.DateTimeFormat('es-CR', { timeZone: 'America/Costa_Rica', dateStyle: 'medium' }).format(new Date(iso)) } catch { return iso }
}

const chip = (activo: boolean): React.CSSProperties => ({
  padding: '0.3rem 0.65rem', borderRadius: 999, fontSize: '0.75rem', cursor: 'pointer',
  border: `1px solid ${activo ? 'var(--c-oro)' : 'var(--c-linea)'}`,
  background: activo ? 'var(--c-oro)' : 'transparent', color: activo ? 'var(--c-fondo, #fff)' : 'var(--c-gris)',
})

export default function FichasVista({ rol, perfil = null, abrir = null, conElJefe = false, onImportar }: {
  rol: string; perfil?: string | null; /** La receta que se abre al entrar (`?ficha=`, desde «Publicar las recetas»). */ abrir?: string | null
  /** Arranca en el filtro «Con el jefe» (`?vista=enviadas`). */ conElJefe?: boolean; /** Solo se ofrece al dueño. */ onImportar?: () => void
}) {
  const [fichas, setFichas] = useState<FichaVista[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filtro, setFiltro] = useState<Filtro | 'con_jefe'>(conElJefe ? 'con_jefe' : 'todas')
  const [area, setArea] = useState<Area | 'todas'>('todas')
  const [texto, setTexto] = useState('')
  const [abierta, setAbierta] = useState<string | null>(abrir)
  const [intento, setIntento] = useState(0)

  useEffect(() => {
    let vivo = true
    void getFichas(rol).then(r => { if (!vivo) return; if (r.ok) setFichas(r.dato); else setError(r.error) })
    return () => { vivo = false }
  }, [rol, intento])

  const leidas = fichas !== null
  useEffect(() => { if (leidas && abrir) document.getElementById(`ficha-${abrir}`)?.scrollIntoView?.({ block: 'start' }) }, [leidas, abrir])

  const c = useMemo(() => (fichas ? contar(fichas) : null), [fichas])
  const lista = useMemo(() => (fichas && filtro !== 'con_jefe' ? filtrar(fichas, filtro, area, texto) : []), [fichas, filtro, area, texto])

  // Por qué sale cada una, si no es por su nombre: «Lleva «Ajonjolí», en «Salsa X»».
  const razones = useMemo(() => (fichas && texto.trim() ? buscar(fichas, texto) : new Map<string, string | null>()), [fichas, texto])

  const onLeido = useCallback((items: readonly ItemAlergenos[]) => {
    const m = new Map(items.map(x => [x.id, x]))
    setFichas(fs => fs && fs.map(f => ({ ...f, alergenos: m.get(f.id) ?? f.alergenos })))
  }, [])

  const importar = rol === 'owner' && onImportar && <p style={{ margin: '0 0 0.75rem' }}><button type="button" className="alg-btn" onClick={onImportar}>Importar fichas</button></p>
  // Que no se lea el catálogo no tapa lo que se lee por otro lado.
  if (error) return (
    <div className="vt-content" style={{ padding: '1rem 1.5rem', maxWidth: 900 }}>
      {importar}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', marginBottom: '0.5rem' }} role="group" aria-label="Estado">
        {([['todas', 'Todas'], ['con_jefe', 'Con el jefe']] as const).map(([id, txt]) => (
          <button key={id} type="button" style={chip((filtro === 'con_jefe') === (id === 'con_jefe'))} aria-pressed={(filtro === 'con_jefe') === (id === 'con_jefe')} onClick={() => setFiltro(id)}>{txt}</button>
        ))}
      </div>
      {filtro === 'con_jefe' ? <EnviadasGerencia perfil={perfil} rol={rol} /> : (
        <div role="alert"><p className="field-error">{error}</p>
          <button type="button" className="alg-btn" onClick={() => { setError(null); setIntento(i => i + 1) }}>Reintentar</button></div>
      )}
    </div>
  )
  if (!fichas || !c) return <div className="module-loading"><span className="loading-mark">譜</span></div>

  const verOrigen = puedeVerOrigen(rol)
  const filtros: { id: Filtro | 'con_jefe'; txt: string }[] = [
    { id: 'todas', txt: `Todas ${c.total}` },
    { id: 'borrador', txt: `Borrador ${c.conBorrador - c.publicadas}` },
    { id: 'sin_escribir', txt: `Sin escribir ${c.sinEscribir}` },
    { id: 'con_jefe', txt: 'Con el jefe' },
    { id: 'publicadas', txt: `Publicadas ${c.publicadas}` },
    ...(verOrigen ? [{ id: 'con_afuera' as Filtro, txt: `Con líneas afuera ${c.fichasConLineasAfuera ?? 0}` }] : []),
  ]

  return (
    <div className="vt-content" style={{ padding: '1rem 1.5rem', maxWidth: 900 }}>
      <section data-testid="fichas-resumen" aria-label="Resumen de las recetas"
        style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 1.25rem', fontSize: '0.85rem', marginBottom: '0.75rem' }}>
        <span><b data-testid="cnt-total">{c.total}</b> recetas ({c.platos} platos · {c.preparaciones} preparaciones)</span>
        <span><b data-testid="cnt-borrador">{c.conBorrador}</b> con borrador</span>
        <span><b data-testid="cnt-sin-escribir">{c.sinEscribir}</b> sin escribir</span>
        <span><b data-testid="cnt-publicadas">{c.publicadas}</b> publicadas</span>
        {c.lineasAfuera === null
          ? <span data-testid="cnt-afuera-oculto" style={{ color: 'var(--c-gris)' }}>Las líneas que no entraron las ven el dueño y el contador</span>
          : <span><b data-testid="cnt-afuera">{c.lineasAfuera}</b> líneas no entraron al borrador (en {c.fichasConLineasAfuera} recetas)</span>}
      </section>
      <p style={{ fontSize: '0.75rem', color: 'var(--c-gris)', margin: '0 0 0.75rem' }}>
        Tocá una receta para ver qué lleva, cómo se hace y sus alérgenos. Los jefes las revisan en Satori Conteo y se publican en «Pendientes».
      </p>
      {importar}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', marginBottom: '0.5rem' }} role="group" aria-label="Estado">
        {filtros.map(f => (
          <button key={f.id} type="button" style={chip(filtro === f.id)} aria-pressed={filtro === f.id} onClick={() => setFiltro(f.id)}>{f.txt}</button>
        ))}
      </div>
      {filtro === 'con_jefe' ? <EnviadasGerencia perfil={perfil} rol={rol} /> : <>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', alignItems: 'center', marginBottom: '0.75rem' }}>
        <span role="group" aria-label="Área" style={{ display: 'flex', gap: '0.4rem' }}>
          {(['todas', 'cocina', 'sushi', 'barra'] as const).map(a => (
            <button key={a} type="button" style={chip(area === a)} aria-pressed={area === a} onClick={() => setArea(a)}>
              {a === 'todas' ? 'Todas las áreas' : AREA_TXT[a]}
            </button>
          ))}
        </span>
        <input type="search" placeholder="🔍 Buscar receta o ingrediente" aria-label="Buscar una receta o un ingrediente" value={texto} onChange={e => setTexto(e.target.value)}
          style={{ flex: '1 1 230px', minWidth: 140, padding: '0.35rem 0.6rem', fontSize: '0.85rem' }} />
      </div>

      {/* Al buscar, siempre: que una receta no salga no asegura que no lo lleve (y el encargado no lee lo que no entró). */}
      {texto.trim() && <p data-testid="puede-faltar" style={{ fontSize: '0.8rem', margin: '0 0 0.5rem' }}>Puede faltar alguna: hay recetas sin escribir o con líneas que no entraron. {CONSULTAR}</p>}
      {lista.length === 0 && <p style={{ fontSize: '0.85rem', color: 'var(--c-gris)' }}>{texto.trim() ? `No encontramos recetas con «${texto.trim()}»` : 'No hay recetas con ese filtro.'}</p>}
      <ul style={{ listStyle: 'none', padding: 0, margin: 0 }} data-testid="fichas-lista">
        {lista.map(f => (
          <li key={f.id} id={`ficha-${f.id}`} style={{ borderBottom: '1px solid var(--c-linea)' }}>
            <button type="button" onClick={() => setAbierta(abierta === f.id ? null : f.id)} aria-expanded={abierta === f.id}
              data-testid={`ficha-${f.id}`}
              style={{ width: '100%', textAlign: 'left', background: 'none', border: 0, padding: '0.6rem 0', cursor: 'pointer',
                       display: 'flex', justifyContent: 'space-between', gap: '0.75rem', color: 'inherit' }}>
              <span>
                <span style={{ fontWeight: 600 }}>{f.nombre}</span>
                <span style={{ fontSize: '0.75rem', color: 'var(--c-gris)' }}> · {TIPO_TXT[f.tipo]} de {AREA_TXT[f.area]}{f.activa ? '' : ' · inactiva'}</span>
                {razones.get(f.id) && <span data-testid="por-que-sale" style={{ display: 'block', fontSize: '0.75rem', color: 'var(--c-gris)' }}>{razones.get(f.id)}</span>}
              </span>
              <span data-testid="ficha-estado" style={{ fontSize: '0.75rem', whiteSpace: 'nowrap',
                color: (f.afuera?.length ?? 0) > 0 || f.estado === 'sin_escribir' ? 'var(--c-oro-texto)' : 'var(--c-gris)' }}>
                {estadoTexto(f)} ›
              </span>
            </button>
            {abierta === f.id && <Detalle f={f} rol={rol} onLeido={onLeido} />}
          </li>
        ))}
      </ul>
      </>}
    </div>
  )
}

function Detalle({ f, rol, onLeido }: { f: FichaVista; rol: string; onLeido: (items: readonly ItemAlergenos[]) => void }) {
  const o = f.origen
  return (
    <div data-testid="ficha-detalle" style={{ padding: '0 0 0.9rem 0.5rem', fontSize: '0.82rem', lineHeight: 1.45 }}>
      {f.estado === 'sin_escribir' ? (
        <p style={{ margin: '0.25rem 0' }}>Esta preparación no está escrita: no tiene ninguna línea todavía.</p>
      ) : (
        <>
          <div style={{ fontWeight: 600, marginTop: '0.25rem' }}>LLEVA</div>
          {f.lineas.length === 0 && <p style={{ margin: 0, color: 'var(--c-gris)' }}>Ninguna línea en el borrador.</p>}
          <table style={{ borderCollapse: 'collapse', width: '100%', maxWidth: 560 }}>
            <tbody>
              {f.lineas.map(l => (
                <tr key={l.orden}>
                  <td style={{ padding: '0.15rem 0.5rem 0.15rem 0' }}>
                    {l.esPreparacion ? '↳ ' : ''}{l.nombre}
                    {l.preparacionSinEscribir && <span style={{ color: 'var(--c-oro-texto)' }}> · sin escribir</span>}
                  </td>
                  <td style={{ padding: '0.15rem 0', textAlign: 'right', whiteSpace: 'nowrap' }}>{cantidadTexto(l.cantidad, l.unidad)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ marginTop: '0.35rem' }}>RINDE {f.rinde ?? '—'}</div>
        </>
      )}

      {f.afuera === null ? (
        <p style={{ color: 'var(--c-gris)', fontSize: '0.75rem', marginTop: '0.5rem' }}>Las líneas que no entraron las ven el dueño y el contador.</p>
      ) : f.afuera.length > 0 && (
        <div data-testid="ficha-afuera" style={{ marginTop: '0.6rem' }}>
          <div style={{ fontWeight: 600, color: 'var(--c-oro-texto)' }}>⚠ NO ENTRARON AL BORRADOR ({f.afuera.length})</div>
          <table style={{ borderCollapse: 'collapse', width: '100%', maxWidth: 680 }}>
            <tbody>
              {f.afuera.map(a => (
                <tr key={a.orden}>
                  <td style={{ padding: '0.15rem 0.5rem 0.15rem 0' }}>«{a.texto}»</td>
                  <td style={{ padding: '0.15rem 0.5rem', whiteSpace: 'nowrap' }}>{cantidadTexto(a.cantidad, a.unidad)}</td>
                  <td style={{ padding: '0.15rem 0', color: 'var(--c-gris)', fontSize: '0.75rem' }}>{a.motivo}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {f.pasos.length > 0 && (
        <details style={{ marginTop: '0.5rem' }}>
          <summary style={{ cursor: 'pointer' }}>Cómo se hace ({f.pasos.length} pasos)</summary>
          <ol style={{ margin: '0.25rem 0 0 1.1rem', padding: 0 }}>{f.pasos.map((p, i) => <li key={i}>{p}</li>)}</ol>
        </details>
      )}
      <AlergenosReceta f={f} rol={rol} onLeido={onLeido} />
      <div style={{ marginTop: '0.4rem', fontSize: '0.75rem', color: 'var(--c-gris)' }}>
        {f.categoria ? `Categoría: ${f.categoria}` : ''}
        {f.estado === 'publicada' && f.vigenteDesde ? ` · vigente desde ${fechaCR(f.vigenteDesde)}` : ''}
      </div>
      <div data-testid="ficha-origen" style={{ marginTop: '0.25rem', fontSize: '0.75rem', color: 'var(--c-gris)' }}>
        De dónde vino:{' '}
        {o.tipo === 'app' ? 'se escribió en la app'
          : o.tipo === 'referida' ? 'la nombra otra ficha y no tiene archivo propio en Drive'
            : <>
                ficha de Drive{o.carpeta ? `, carpeta «${CARPETA_TXT[o.carpeta] ?? o.carpeta}»` : ''}
                {o.estadoFuente ? `, marcada «${o.estadoFuente}»` : ''}
                {o.idDrive && <> · <a href={`https://drive.google.com/file/d/${encodeURIComponent(o.idDrive)}/view`} target="_blank" rel="noreferrer noopener"
                  style={{ color: 'var(--c-oro-texto)' }}>abrir en Drive</a></>}
              </>}
        {o.importadaEn ? ` · importada el ${fechaCR(o.importadaEn)}${o.corrida ? ` (corrida ${o.corrida})` : ''}` : ''}
      </div>
    </div>
  )
}
