// ── Pulso · la pantalla (SPEC-feed-pulso §5; fase 1 = gerencia) ────────────────────────────────────────────────────
//
// Una tarjeta por pantalla, que se pasa de costado (D2 = A) con `scroll-snap` (el desplazamiento nativo: lector de
// pantalla y teclado andan sin trabajo extra). Botones «Anterior» / «Siguiente» de 48 px. Desde 700 px, grilla.
// Las tarjetas se arman en el cliente al abrir (D: §6 opción A), con las funciones de Ventas v2: sin tabla nueva.
// Defensa por URL: `PrivateRoute` en App.tsx con `ROLES_PULSO`, y además acá (un rol sin acceso vuelve a «Inicio»).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { useAuth } from '../../shared/hooks/useAuth'
import { todayCR } from '../../shared/utils'
import { localPorDefecto } from '../../shared/utils/ordenLocales'
import { LOCAL_POR_DEFECTO } from '../ventas/ventasDiasDesdePos'
import { getLocalesVentas, type LocalVentas } from '../ventas/resumenV2Datos'
import { Aviso, Boton } from '../../shared/ui/estandar'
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
          {lista.length > 1 && (
            <label className="pulso-local">
              <span className="est-etq">Local</span>
              <select aria-label="Local" value={local} onChange={e => setElegido(e.target.value)}>
                {lista.map(l => <option key={l.id} value={l.id}>{l.nombre}</option>)}
              </select>
            </label>
          )}
        </div>
        <div className="pulso-fecha">
          <button type="button" className="pulso-dia" aria-label="Pulso del día anterior" onClick={() => setD(d => sumarDias(d, -1))}>‹</button>
          <p className="pulso-fecha-txt">
            <strong>{fechaEnPalabras(D)}</strong>
            <span className="est-nota">con las ventas del {fechaEnPalabras(N)}</span>
          </p>
          <button type="button" className="pulso-dia" aria-label="Pulso del día siguiente" disabled={D >= hoyPulso}
            onClick={() => setD(d => (d < hoyPulso ? sumarDias(d, 1) : d))}>›</button>
        </div>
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
      {estado?.tipo === 'listo' && <Feed r={estado.r} D={D} local={local} reintentar={reintentar} />}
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

function Feed({ r, D, local, reintentar }: { r: ResultadoPulso; D: string; local: string; reintentar: () => void }) {
  const pista = useRef<HTMLDivElement>(null)
  const [actual, setActual] = useState(0)
  const total = r.tarjetas.length

  const ir = useCallback((i: number) => {
    const el = pista.current
    if (!el) return
    const destino = Math.max(0, Math.min(total, i))
    const reducido = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const hijo = el.children[destino] as HTMLElement | undefined
    if (hijo && typeof el.scrollTo === 'function') el.scrollTo({ left: hijo.offsetLeft - el.offsetLeft, behavior: reducido ? 'auto' : 'smooth' })
    setActual(destino)
  }, [total])

  const alDesplazar = () => {
    const el = pista.current
    if (!el || el.clientWidth === 0) return
    setActual(Math.round(el.scrollLeft / el.clientWidth))
  }

  if (total === 0) {
    return (
      <div className="pulso-vacio">
        <p>Hoy no hay nada distinto para contar.</p>
        <Link className="est-btn texto" to="/ventas">Ver en Ventas</Link>
      </div>
    )
  }

  return (
    <>
      <ol className="pulso-rayas" aria-hidden="true">
        {r.tarjetas.map((t, i) => <li key={t.id} className={i === actual ? 'activa' : undefined} />)}
      </ol>
      <div className="pulso-pista" ref={pista} role="region" aria-label={`Pulso del ${fechaEnPalabras(D)}`}
        tabIndex={0} onScroll={alDesplazar}
        onKeyDown={e => { if (e.key === 'ArrowRight') { e.preventDefault(); ir(actual + 1) } if (e.key === 'ArrowLeft') { e.preventDefault(); ir(actual - 1) } }}>
        {r.tarjetas.map((t, i) => <TarjetaVista key={t.id} t={t} i={i} total={total} D={D} local={local} />)}
        <div className="pulso-fin">
          <p>Eso es todo por hoy.</p>
          <Link className="est-btn texto" to="/ventas">Ver en Ventas</Link>
        </div>
      </div>
      <div className="pulso-nav">
        <Boton variante="secundario" onClick={() => ir(actual - 1)} disabled={actual <= 0}>Anterior</Boton>
        <span className="est-nota" aria-live="polite">{Math.min(actual + 1, total)} de {total}</span>
        <Boton variante="secundario" onClick={() => ir(actual + 1)} disabled={actual >= total}>Siguiente</Boton>
      </div>
      {r.fallidas > 0 && (
        <Aviso tipo="atencion" titulo={`No se ${r.fallidas === 1 ? 'pudo leer 1 tarjeta' : `pudieron leer ${r.fallidas} tarjetas`}.`}>
          <button type="button" className="est-btn texto" onClick={reintentar}>Reintentar</button>
        </Aviso>
      )}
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
      <span className="est-etq">{t.etiqueta}</span>
      <span className="pulso-cifra">{t.cifra}</span>
      {t.nota && <span className="est-nota">{t.nota}</span>}
      {t.cambio && <span className="pulso-cambio" data-tono={TONO[t.cambio.tono]}>{t.cambio.texto}</span>}
      {t.secundario && <span className="pulso-secundario">{t.secundario}</span>}
      <p className="pulso-frase">{t.frase}</p>
      {t.incompleto && t.id !== 'G11' && <span className="pulso-incompleto">Dato incompleto</span>}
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
