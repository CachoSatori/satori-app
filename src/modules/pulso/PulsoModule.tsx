// ── Pulso · la pantalla (SPEC-feed-pulso §5 y §9; v2 del 30-nov) ──────────────────────────────────────────────────
//
// v2 (decisión del dueño, 30-nov): cada tarjeta es un POST de Instagram y el feed se recorre hacia abajo.
//   · Cabecera del post: la FECHA DEL DATO; a la derecha, chicos, «Ventas» (Ver en Ventas) y «Compartir».
//   · Imagen cuadrada: foto de fondo del set fijo (estable por tarjeta + fecha; sin fotos, fondo de la paleta) y,
//     encima, la tarjeta con la cifra y la comparación, legible sobre cualquier foto (panel crema + velo).
//   · Debajo, el «comentario»: la frase y el CONTEXTO (plantillas de `pulso.ts`, sin IA).
//   · Al terminar las tarjetas de un día sigue el día anterior (separador con la fecha), y cada día se lee recién al
//     llegar; hasta 30 días atrás.
//   · Experiencia propia: `/pulso` va sin el menú ni el layout de módulos (`SIN_MENU` en useMenuVisible), con la misma
//     sesión y los mismos roles; «Volver a la app» arriba.
// Patrón ARIA «feed»: cada post es un `article` enfocable; ↓ / ↑ (o J / K, Av Pág / Re Pág) pasan de uno a otro.
// Defensa por URL: `PrivateRoute` en App.tsx con `ROLES_PULSO`, y además acá (un rol sin acceso vuelve a «Inicio»).

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { useAuth } from '../../shared/hooks/useAuth'
import { todayCR } from '../../shared/utils'
import { localPorDefecto } from '../../shared/utils/ordenLocales'
import { LOCAL_POR_DEFECTO } from '../ventas/ventasDiasDesdePos'
import { getLocalesVentas, type LocalVentas } from '../ventas/resumenV2Datos'
import { Aviso, Boton } from '../../shared/ui/estandar'
import { armarPulso, DIAS_ATRAS, diaSiguienteDelFeed, fechaDelPulso, fechaEnPalabras, puedeVerPulso, type ResultadoPulso, type Tarjeta } from './pulso'
import { cargarPulsoGerencia } from './pulsoDatos'
import { compartirTarjeta } from './pulsoImagen'
import { FOTOS } from './fotos'
import { fondoRespaldo, fotoEnSecuencia, posicionInicial, semillaPost } from './pulsoFotos'
import { sumarDias } from '../ventas/periodos'
import './pulso.css'

type Estado =
  | { tipo: 'listo'; r: ResultadoPulso }
  | { tipo: 'error'; msg: string }

function enlaceVentas(t: Pick<Tarjeta, 'enlace'>, local: string): string | null {
  const e = t.enlace
  if (!e) return null
  const sp = e.p === 'rango'
    ? new URLSearchParams({ tab: e.tab, p: 'rango', desde: e.desde, hasta: e.hasta, local })
    : new URLSearchParams({ tab: e.tab, p: 'ayer', d: e.d, local })
  return `/ventas?${sp.toString()}`
}

export default function PulsoModule() {
  const { profile } = useAuth()
  const role = profile?.role ?? ''
  if (!puedeVerPulso(role)) return <Navigate to="/" replace />
  return <Pulso role={role} />
}

function Pulso({ role }: { role: string }) {
  // La fecha del Pulso (hora CR; antes de las 06:00, la de ayer).
  const hoyPulso = useMemo(() => fechaDelPulso(), [])

  // Se espera la lista de locales antes de leer: la etiqueta y la imagen llevan el NOMBRE del local, no su id.
  const [locales, setLocales] = useState<LocalVentas[] | null>(null)
  const [elegido, setElegido] = useState<string | null>(null)
  useEffect(() => {
    let vivo = true
    getLocalesVentas(role).then(l => { if (vivo) setLocales(l) }).catch(() => { if (vivo) setLocales([]) })
    return () => { vivo = false }
  }, [role])
  const lista = locales ?? []
  const local = lista.length === 0 ? (elegido ?? LOCAL_POR_DEFECTO) : (localPorDefecto(lista, elegido) ?? LOCAL_POR_DEFECTO)
  const nombreLocal = lista.find(l => l.id === local)?.nombre ?? local

  const [enLinea, setEnLinea] = useState(typeof navigator === 'undefined' ? true : navigator.onLine !== false)
  useEffect(() => {
    const on = () => setEnLinea(true), off = () => setEnLinea(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])

  return (
    <div className="est pulso">
      <header className="pulso-cab">
        <Link className="pulso-volver" to="/">‹ Volver a la app</Link>
        <h1 className="est-titulo">Pulso</h1>
        {lista.length > 1 ? (
          <label className="pulso-local">
            <span className="pulso-oculto">Local</span>
            <select aria-label="Local" value={local} onChange={e => setElegido(e.target.value)}>
              {lista.map(l => <option key={l.id} value={l.id}>{l.nombre}</option>)}
            </select>
          </label>
        ) : <span className="pulso-local-nombre">{locales ? nombreLocal : ''}</span>}
      </header>
      {hoyPulso !== todayCR() && (
        <p className="est-nota pulso-aviso-hora">Todavía no son las 6:00: arriba está el Pulso de ayer.</p>
      )}
      {!enLinea && <Aviso tipo="atencion" titulo="Sin conexión.">El Pulso se arma cuando vuelva la señal.</Aviso>}
      {locales === null
        ? <Silueta />
        : <Feed key={local} hoyPulso={hoyPulso} local={local} nombreLocal={nombreLocal} />}
    </div>
  )
}

function Silueta() {
  return (
    <div className="pulso-silueta" role="status" aria-label="Armando el Pulso">
      <span className="pulso-sil-cab" /><span className="pulso-sil-img" /><span className="pulso-sil-frase" /><span className="pulso-sil-frase corta" />
    </div>
  )
}

const TECLAS_SIGUIENTE = new Set(['ArrowDown', 'PageDown', 'j'])
const TECLAS_ANTERIOR = new Set(['ArrowUp', 'PageUp', 'k'])

function preferirMovimientoReducido(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

/**
 * El feed: el día de hoy y, al llegar al final, el anterior (hasta `DIAS_ATRAS`). Cada día se lee recién cuando se
 * pide: con el botón «Ver el Pulso del …» o solo, cuando ese botón entra en pantalla (IntersectionObserver).
 */
function Feed({ hoyPulso, local, nombreLocal }: { hoyPulso: string; local: string; nombreLocal: string }) {
  const [dias, setDias] = useState<string[]>([hoyPulso])
  // Cuántos posts salieron en cada día ya leído: arma la posición de cada post en la secuencia de fotos (baraja).
  const [cuentas, setCuentas] = useState<ReadonlyMap<string, number>>(new Map())
  const listos = cuentas
  const ultimo = dias[dias.length - 1]
  const siguiente = diaSiguienteDelFeed(hoyPulso, ultimo)
  const puedeSeguir = siguiente !== null && listos.has(ultimo)
  const marcarListo = useCallback((D: string, n: number) =>
    setCuentas(m => (m.get(D) === n ? m : new Map(m).set(D, n))), [])
  // Posición del primer post de cada día: continua a lo largo del feed (un día se pinta recién cuando los anteriores
  // ya están leídos, así que su posición ya se conoce).
  const inicio = posicionInicial(hoyPulso)
  const primerIndice = (D: string): number => {
    let k = inicio
    for (const d of dias) { if (d === D) break; k += cuentas.get(d) ?? 0 }
    return k
  }
  const cargarMas = useCallback(() => {
    if (siguiente) setDias(d => (d.includes(siguiente) ? d : [...d, siguiente]))
  }, [siguiente])

  // El botón del final se aprieta solo al entrar en pantalla (como el «cargar más» de Instagram).
  const centinela = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = centinela.current
    if (!el || !puedeSeguir || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(es => { if (es.some(x => x.isIntersecting)) cargarMas() }, { rootMargin: '600px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [puedeSeguir, cargarMas])

  // Teclado (patrón ARIA «feed»): con el foco en un post o en el feed, ↓ / ↑ pasan al post siguiente o anterior.
  const feed = useRef<HTMLDivElement>(null)
  const alTeclear = (e: KeyboardEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement
    const enPost = t.matches?.('article[data-post]') ?? false
    if (t !== e.currentTarget && !enPost) return   // dentro de un botón o enlace, las teclas son de ellos
    const sig = TECLAS_SIGUIENTE.has(e.key), ant = TECLAS_ANTERIOR.has(e.key)
    if (!sig && !ant) return
    const posts = Array.from(feed.current?.querySelectorAll<HTMLElement>('article[data-post]') ?? [])
    if (posts.length === 0) return
    const i = enPost ? posts.indexOf(t) : -1
    const destino = posts[Math.max(0, Math.min(posts.length - 1, sig ? i + 1 : i - 1))]
    e.preventDefault()
    destino.focus()
    destino.scrollIntoView?.({ block: 'start', behavior: preferirMovimientoReducido() ? 'auto' : 'smooth' })
  }

  return (
    <div className="pulso-feed" role="feed" aria-label={`Pulso de ${nombreLocal}`} aria-busy={!listos.has(ultimo)}
      ref={feed} tabIndex={0} onKeyDown={alTeclear}>
      {dias.map(D => <DiaPulso key={D} D={D} local={local} nombreLocal={nombreLocal} onListo={marcarListo} primerIndice={primerIndice(D)} />)}
      {puedeSeguir && siguiente && (
        <div className="pulso-mas" ref={centinela}>
          <button type="button" className="est-btn texto" onClick={cargarMas}>Ver el Pulso del {fechaEnPalabras(siguiente)}</button>
        </div>
      )}
      {siguiente === null && listos.has(ultimo) && (
        <div className="pulso-fin">
          <p>Hasta acá: {DIAS_ATRAS} días atrás.</p>
          <Link className="est-btn texto" to="/ventas">Lo anterior, en Ventas</Link>
        </div>
      )}
    </div>
  )
}

/** Un día del feed: separador con la fecha y sus posts. Se lee al montarse (o sea, al llegar a él). */
function DiaPulso({ D, local, nombreLocal, onListo, primerIndice }: {
  D: string; local: string; nombreLocal: string; onListo: (D: string, n: number) => void; primerIndice: number
}) {
  const [intento, setIntento] = useState(0)
  const [estado, setEstado] = useState<{ intento: number; e: Estado } | null>(null)
  useEffect(() => {
    let vivo = true
    cargarPulsoGerencia(local, nombreLocal, D)
      .then(({ entrada, error }) => {
        if (!vivo) return
        setEstado({ intento, e: error ? { tipo: 'error', msg: error } : { tipo: 'listo', r: armarPulso(entrada) } })
      })
      .catch(err => { if (vivo) setEstado({ intento, e: { tipo: 'error', msg: err instanceof Error ? err.message : 'No se pudo leer el PoS' } }) })
    return () => { vivo = false }
  }, [D, local, nombreLocal, intento])
  const e = estado && estado.intento === intento ? estado.e : null
  useEffect(() => { if (e) onListo(D, e.tipo === 'listo' ? e.r.tarjetas.length : 0) }, [e, D, onListo])
  const reintentar = () => setIntento(i => i + 1)
  const N = sumarDias(D, -1)

  return (
    <section className="pulso-dia" aria-labelledby={`pulso-dia-${D}`}>
      <h2 className="pulso-separador" id={`pulso-dia-${D}`}>
        <span>Pulso del {fechaEnPalabras(D)}</span>
        <span className="pulso-separador-nota">ventas del {fechaEnPalabras(N)}</span>
      </h2>
      {!e && <Silueta />}
      {e?.tipo === 'error' && (
        <div>
          <Aviso tipo="error" titulo="No se pudo armar este Pulso.">No se pudieron leer las ventas del PoS.</Aviso>
          <div className="pulso-acciones">
            <Boton variante="primario" onClick={reintentar}>Reintentar</Boton>
            <Link className="est-btn texto" to="/ventas">Ir a Ventas</Link>
          </div>
        </div>
      )}
      {e?.tipo === 'listo' && (
        <>
          {e.r.fallidas > 0 && (
            <p className="pulso-fallidas" role="status">
              {e.r.fallidas === 1 ? 'No se pudo leer 1 tarjeta.' : `No se pudieron leer ${e.r.fallidas} tarjetas.`}{' '}
              <button type="button" className="est-btn texto" onClick={reintentar}>Reintentar</button>
            </p>
          )}
          {e.r.tarjetas.length === 0
            ? <p className="pulso-vacio">Ese día no hubo nada distinto para contar.</p>
            : e.r.tarjetas.map((t, i) => <Post key={t.id} t={t} i={i} total={e.r.tarjetas.length} D={D} local={local} indiceFoto={primerIndice + i} />)}
        </>
      )}
    </section>
  )
}

const TONO: Record<'sube' | 'baja' | 'gris', string | undefined> = { sube: 'musgo', baja: 'laca', gris: undefined }

/** Un post: cabecera (fecha del dato + Ventas + Compartir), imagen con la tarjeta encima y el comentario. */
function Post({ t, i, total, D, local, indiceFoto }: { t: Tarjeta; i: number; total: number; D: string; local: string; indiceFoto: number }) {
  const [aviso, setAviso] = useState<string | null>(null)
  const destino = enlaceVentas(t, local)
  const compartir = async () => {
    const r = await compartirTarjeta(t, D)
    if (r === 'copiado') { setAviso('✓ Copiado'); setTimeout(() => setAviso(null), 2500) }
    if (r === 'descarga') { setAviso('Imagen descargada'); setTimeout(() => setAviso(null), 2500) }
  }
  const semilla = semillaPost(D, t.id)
  const elegida = fotoEnSecuencia(FOTOS, indiceFoto)
  // Si la foto no carga, se saca y queda el fondo de la paleta (el color va SIEMPRE debajo).
  const [fallo, setFallo] = useState(false)
  const foto = elegida && !fallo ? elegida : null
  const fondo = { backgroundColor: fondoRespaldo(semilla) }
  const idEtq = `pulso-${D}-${t.id}`
  return (
    <article className={`pulso-post${t.id === 'G11' ? ' alerta' : ''}`} data-post data-tarjeta={t.id} tabIndex={-1}
      aria-labelledby={idEtq} aria-describedby={`${idEtq}-frase`} aria-posinset={i + 1} aria-setsize={total}>
      <header className="pulso-post-cab">
        <div className="pulso-post-fecha">
          <strong>{t.fechaDato}</strong>
          <span>{i + 1} de {total}</span>
        </div>
        <div className="pulso-post-acciones">
          {destino && <Link className="pulso-accion" to={destino} aria-label="Ver en Ventas">Ventas</Link>}
          {t.compartible && (
            <button type="button" className="pulso-accion" aria-label="Compartir esta tarjeta" onClick={() => void compartir()}>
              Compartir
            </button>
          )}
        </div>
      </header>
      <div className="pulso-post-imagen" style={fondo} data-foto={foto ? 'si' : 'respaldo'}>
        {/* La foto es decorativa (el dato está en el texto): alt vacío. Llena el post sin deformarse (object-fit: cover) y
            encuadra el plato, que en el set está en el tercio inferior-central. */}
        {foto && <img className="pulso-post-foto" src={foto} alt="" loading="lazy" decoding="async" width={1080} height={1620} onError={() => setFallo(true)} />}
        <div className="pulso-velo" aria-hidden="true" />
        <div className="pulso-post-info">
          <span className="pulso-post-etq" id={idEtq}>{t.etiqueta}</span>
          <span className="pulso-cifra">{t.cifra}</span>
          {t.nota && <span className="pulso-post-nota">{t.nota}</span>}
          {t.cambio && <span className="pulso-cambio" data-tono={TONO[t.cambio.tono]}>{t.cambio.texto}</span>}
          {t.secundario && <span className="pulso-secundario">{t.secundario}</span>}
          {t.incompleto && t.id !== 'G11' && <span className="pulso-incompleto">Dato incompleto</span>}
        </div>
      </div>
      <div className="pulso-post-comentario">
        <p className="pulso-frase" id={`${idEtq}-frase`}><strong>Pulso</strong> {t.frase}</p>
        {t.contexto && <p className="pulso-contexto">{t.contexto}</p>}
        {aviso && <p className="est-nota" role="status">{aviso}</p>}
      </div>
    </article>
  )
}
