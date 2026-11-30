// ── Pulso · la pantalla (SPEC-feed-pulso §5; fase 1 = gerencia) ────────────────────────────────────────────────────
//
// Estilo Reels (decisión del dueño del 29-nov, reemplaza D2): cada tarjeta ocupa la pantalla y se pasa en VERTICAL,
// una por pantalla, con `scroll-snap` (el desplazamiento nativo, sin biblioteca). Indicador discreto al costado y
// botones «Tarjeta anterior» / «Tarjeta siguiente» de 48 px; teclado con ↑ ↓. Igual en teléfono y computadora.
// Las tarjetas se arman en el cliente al abrir (D: §6 opción A), con las funciones de Ventas v2: sin tabla nueva.
// Defensa por URL: `PrivateRoute` en App.tsx con `ROLES_PULSO`, y además acá (un rol sin acceso vuelve a «Inicio»).

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { useAuth } from '../../shared/hooks/useAuth'
import { todayCR } from '../../shared/utils'
import { localPorDefecto } from '../../shared/utils/ordenLocales'
import { LOCAL_POR_DEFECTO } from '../ventas/ventasDiasDesdePos'
import { getLocalesVentas, type LocalVentas } from '../ventas/resumenV2Datos'
import { Aviso, Boton } from '../../shared/ui/estandar'
import { IconChevronDown, PROPS_ICONO } from '../../shared/ui/iconos'
import { armarPulso, fechaDelPulso, fechaEnPalabras, puedeVerPulso, type ResultadoPulso, type Tarjeta } from './pulso'
import { cargarPulsoGerencia } from './pulsoDatos'
import { compartirTarjeta } from './pulsoImagen'
import { sumarDias } from '../ventas/periodos'
import './pulso.css'

type Estado =
  | { tipo: 'listo'; clave: string; r: ResultadoPulso }
  | { tipo: 'error'; clave: string; msg: string }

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
  // La fecha del Pulso (hora CR; antes de las 06:00, la de ayer). «‹» y «›» recorren otros días sin guardar nada.
  const hoyPulso = useMemo(() => fechaDelPulso(), [])
  const [D, setD] = useState(hoyPulso)

  // Se espera la lista de locales antes de leer: la etiqueta y la imagen llevan el NOMBRE del local, no su id.
  const [locales, setLocales] = useState<LocalVentas[] | null>(null)
  const [elegido, setElegido] = useState<string | null>(null)
  useEffect(() => {
    let vivo = true
    getLocalesVentas(role).then(l => { if (vivo) setLocales(l) }).catch(() => { if (vivo) setLocales([]) })
    return () => { vivo = false }
  }, [role])
  const listos = locales !== null
  const lista = locales ?? []
  const local = lista.length === 0 ? (elegido ?? LOCAL_POR_DEFECTO) : (localPorDefecto(lista, elegido) ?? LOCAL_POR_DEFECTO)
  const nombreLocal = lista.find(l => l.id === local)?.nombre ?? local

  const [intento, setIntento] = useState(0)
  const clave = `${local}|${D}|${intento}`
  const [leido, setEstado] = useState<Estado | null>(null)
  useEffect(() => {
    if (!listos) return
    let vivo = true
    cargarPulsoGerencia(local, nombreLocal, D)
      .then(({ entrada, error }) => {
        if (!vivo) return
        if (error) setEstado({ tipo: 'error', clave, msg: error })
        else setEstado({ tipo: 'listo', clave, r: armarPulso(entrada) })
      })
      .catch(e => { if (vivo) setEstado({ tipo: 'error', clave, msg: e instanceof Error ? e.message : 'No se pudo leer el PoS' }) })
    return () => { vivo = false }
  }, [clave, listos, local, nombreLocal, D])

  const [enLinea, setEnLinea] = useState(typeof navigator === 'undefined' ? true : navigator.onLine !== false)
  useEffect(() => {
    const on = () => setEnLinea(true), off = () => setEnLinea(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])

  const N = sumarDias(D, -1)
  // Cargando = todavía no llegó lo de ESTA clave (local, día, intento): no se muestra lo de otro día ni otro local.
  const estado = leido && leido.clave === clave ? leido : null
  const reintentar = () => setIntento(i => i + 1)

  return (
    <div className="est pulso">
      <header className="pulso-cab">
        <div className="pulso-cab-fila">
          <h1 className="est-titulo">Pulso</h1>
          <div className="pulso-fecha">
            <button type="button" className="pulso-dia" aria-label="Pulso del día anterior" onClick={() => setD(d => sumarDias(d, -1))}>‹</button>
            <p className="pulso-fecha-txt">
              <strong>{fechaEnPalabras(D)}</strong>
              <span className="est-nota">ventas del {fechaEnPalabras(N)}</span>
            </p>
            <button type="button" className="pulso-dia" aria-label="Pulso del día siguiente" disabled={D >= hoyPulso}
              onClick={() => setD(d => (d < hoyPulso ? sumarDias(d, 1) : d))}>›</button>
          </div>
        </div>
        {lista.length > 1 && (
          <label className="pulso-local">
            <span className="est-etq">Local</span>
            <select aria-label="Local" value={local} onChange={e => setElegido(e.target.value)}>
              {lista.map(l => <option key={l.id} value={l.id}>{l.nombre}</option>)}
            </select>
          </label>
        )}
        {D === hoyPulso && hoyPulso !== todayCR() && (
          <p className="est-nota">Todavía no son las 6:00: este es el Pulso de ayer.</p>
        )}
      </header>

      {!enLinea && <Aviso tipo="atencion" titulo="Sin conexión.">El Pulso se arma cuando vuelva la señal.</Aviso>}

      {!estado && <Silueta />}
      {estado?.tipo === 'error' && (
        <div>
          <Aviso tipo="error" titulo="No se pudo armar el Pulso.">No se pudieron leer las ventas del PoS.</Aviso>
          <div className="pulso-acciones">
            <Boton variante="primario" onClick={reintentar}>Reintentar</Boton>
            <Link className="est-btn texto" to="/ventas">Ir a Ventas</Link>
          </div>
        </div>
      )}
      {estado?.tipo === 'listo' && <Feed key={clave} r={estado.r} D={D} local={local} reintentar={reintentar} />}
    </div>
  )
}

function Silueta() {
  return (
    <div className="pulso-silueta" role="status" aria-label="Armando el Pulso">
      <span className="pulso-sil-etq" /><span className="pulso-sil-cifra" /><span className="pulso-sil-frase" /><span className="pulso-sil-frase corta" />
    </div>
  )
}

/** Teclas que mueven el feed (además del gesto y de los botones). */
const TECLAS_SIGUIENTE = new Set(['ArrowDown', 'PageDown', 'j'])
const TECLAS_ANTERIOR = new Set(['ArrowUp', 'PageUp', 'k'])

/**
 * El feed estilo Reels (decisión del dueño, 29-nov, reemplaza D2): una tarjeta por pantalla que se pasa hacia ARRIBA,
 * con `scroll-snap` vertical (el gesto nativo: sin biblioteca). Al costado, un indicador discreto (puntos) y los botones
 * «Tarjeta anterior» / «Tarjeta siguiente» de 48 px. Teclado: ↑ ↓, Re Pág / Av Pág, Inicio y Fin. La última posición es
 * «Eso es todo por hoy» (no es una tarjeta ni cuenta en el indicador).
 */
function Feed({ r, D, local, reintentar }: { r: ResultadoPulso; D: string; local: string; reintentar: () => void }) {
  const pista = useRef<HTMLDivElement>(null)
  const [actual, setActual] = useState(0)
  const total = r.tarjetas.length

  const ir = useCallback((i: number) => {
    const destino = Math.max(0, Math.min(total, i))
    const el = pista.current
    const hijo = el?.children[destino] as HTMLElement | undefined
    if (el && hijo && typeof el.scrollTo === 'function') {
      const reducido = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      el.scrollTo({ top: hijo.offsetTop, behavior: reducido ? 'auto' : 'smooth' })
    }
    setActual(destino)
  }, [total])

  const alDesplazar = () => {
    const el = pista.current
    if (!el || el.clientHeight === 0) return
    setActual(Math.max(0, Math.min(total, Math.round(el.scrollTop / el.clientHeight))))
  }

  const alTeclear = (e: KeyboardEvent<HTMLDivElement>) => {
    // Solo cuando el foco está en el feed mismo: dentro de un botón o enlace de la tarjeta, las teclas son de ellos.
    if (e.target !== e.currentTarget) return
    let a: number | null = null
    if (TECLAS_SIGUIENTE.has(e.key) || (e.key === ' ' && !e.shiftKey)) a = actual + 1
    else if (TECLAS_ANTERIOR.has(e.key) || (e.key === ' ' && e.shiftKey)) a = actual - 1
    else if (e.key === 'Home') a = 0
    else if (e.key === 'End') a = total
    if (a === null) return
    e.preventDefault()
    ir(a)
  }

  if (total === 0) {
    return (
      <div className="pulso-vacio">
        <p>Hoy no hay nada distinto para contar.</p>
        <Link className="est-btn texto" to="/ventas">Ver en Ventas</Link>
      </div>
    )
  }

  const enFin = actual >= total
  return (
    <>
      {r.fallidas > 0 && (
        <p className="pulso-fallidas" role="status">
          {r.fallidas === 1 ? 'No se pudo leer 1 tarjeta.' : `No se pudieron leer ${r.fallidas} tarjetas.`}{' '}
          <button type="button" className="est-btn texto" onClick={reintentar}>Reintentar</button>
        </p>
      )}
      <div className="pulso-visor">
        <div className="pulso-pista" ref={pista} role="region" aria-roledescription="tarjetas"
          aria-label={`Pulso del ${fechaEnPalabras(D)}`} tabIndex={0} onScroll={alDesplazar} onKeyDown={alTeclear}>
          {r.tarjetas.map((t, i) => <TarjetaVista key={t.id} t={t} i={i} total={total} D={D} local={local} />)}
          <div className="pulso-fin">
            <p>Eso es todo por hoy.</p>
            <Link className="est-btn texto" to="/ventas">Ver en Ventas</Link>
            <button type="button" className="est-btn texto" onClick={() => ir(0)}>Volver a la primera</button>
          </div>
        </div>
        <nav className="pulso-lado" aria-label="Mover entre tarjetas">
          {/* La lista cerrada de íconos (iconos.ts) no tiene la flecha hacia arriba: es la de abajo, girada por CSS. */}
          <button type="button" className="pulso-flecha arriba" aria-label="Tarjeta anterior" disabled={actual <= 0} onClick={() => ir(actual - 1)}>
            <IconChevronDown {...PROPS_ICONO} />
          </button>
          <ol className="pulso-puntos" aria-hidden="true">
            {r.tarjetas.map((t, i) => <li key={t.id} className={i === actual ? 'activa' : undefined} />)}
          </ol>
          <button type="button" className="pulso-flecha" aria-label="Tarjeta siguiente" disabled={enFin} onClick={() => ir(actual + 1)}>
            <IconChevronDown {...PROPS_ICONO} />
          </button>
        </nav>
        {/* Lo que anuncia el lector al cambiar: la posición y la etiqueta de la tarjeta (la etiqueta no se ve acá). */}
        <p className="pulso-posicion" aria-live="polite">
          {enFin ? 'Fin' : `${actual + 1} de ${total}`}
          {!enFin && <span className="pulso-oculto">{`: ${r.tarjetas[actual].etiqueta}`}</span>}
        </p>
      </div>
    </>
  )
}

const TONO: Record<'sube' | 'baja' | 'gris', string | undefined> = { sube: 'musgo', baja: 'laca', gris: undefined }

function TarjetaVista({ t, i, total, D, local }: { t: Tarjeta; i: number; total: number; D: string; local: string }) {
  const [aviso, setAviso] = useState<string | null>(null)
  const destino = enlaceVentas(t, local)
  const compartir = async () => {
    const r = await compartirTarjeta(t, D)
    if (r === 'copiado') { setAviso('✓ Copiado'); setTimeout(() => setAviso(null), 2500) }
    if (r === 'descarga') { setAviso('Imagen descargada'); setTimeout(() => setAviso(null), 2500) }
  }
  return (
    <article className={`pulso-tarjeta${t.id === 'G11' ? ' alerta' : ''}`} aria-label={`Tarjeta ${i + 1} de ${total}: ${t.etiqueta}`}
      data-tarjeta={t.id}>
      {/* El cuerpo se centra con margen automático (no con justify-content): si el texto agrandado no entra, se
          desplaza dentro de la tarjeta en vez de cortarse arriba. */}
      <div className="pulso-cuerpo">
        <span className="est-etq">{t.etiqueta}</span>
        <span className="pulso-cifra">{t.cifra}</span>
        {t.nota && <span className="est-nota">{t.nota}</span>}
        {t.cambio && <span className="pulso-cambio" data-tono={TONO[t.cambio.tono]}>{t.cambio.texto}</span>}
        {t.secundario && <span className="pulso-secundario">{t.secundario}</span>}
        <p className="pulso-frase">{t.frase}</p>
        {t.incompleto && t.id !== 'G11' && <span className="pulso-incompleto">Dato incompleto</span>}
      </div>
      <div className="pulso-pie">
        {destino && <Link className="est-btn texto" to={destino}>Ver en Ventas</Link>}
        {t.compartible && (
          <button type="button" className="est-btn secundario" aria-label="Compartir esta tarjeta" onClick={() => void compartir()}>
            Compartir
          </button>
        )}
        {aviso && <span className="est-nota" role="status">{aviso}</span>}
      </div>
    </article>
  )
}
