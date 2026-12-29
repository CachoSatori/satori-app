// Inventario C2 · el conteo en el aparato del local (tablet o celular), por link aparte y SIN sesión.
// La primera vez pide el código de 10 minutos que genera el owner o el manager y guarda la credencial en el aparato.
// Después abre directo en el conteo. Instalado como app (PWA) abre acá: manifiesto propio con esta ruta de inicio.
import { useEffect, useMemo, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { aparatoActivar, aparatoAgregar, aparatoCatalogo, aparatoEnviar, aparatoProductos, aparatoVezPasada } from '../../../shared/api/invConteo'
import { aparatoCierreCerrar, aparatoCierreVer, cierreCorreo } from '../../../shared/api/invCierre'
import { ConteoFlujo, type FuenteConteo } from './ConteoFlujo'
import { almacenLocal, CLAVE_COLA, reactivarPorCredencial } from './colaConteo'
import { guardarCredencial, hayStorage, leerCredencial, type CredencialAparato } from './almacenAparato'
import { NOMBRE_AREA, type Area } from './conteoLogica'
import { encuestaAbrir, encuestaEnviar, encuestaResponder } from '../../../shared/api/invEncuesta'
import EncuestaUbicacion, { type FuenteEncuesta } from './EncuestaUbicacion'
import { areaDelLink, pideEncuesta } from './encuestaLogica'
import { lugaresAparatoLeer, lugarAparatoBaja, lugarAparatoGuardar, lugarAparatoOrdenar, lugarAparatoSacar, lugaresAparatoOrdenar } from '../../../shared/api/invLugaresAparato'
import LugaresAparato, { type FuenteLugares } from './LugaresAparato'
import { areaDelLinkLugares, ayer, lecturaLocal, lugaresAMedias, pideLugares } from './lugaresLogica'
import { todayCR } from '../../../shared/utils'
import { recetasAbrir, recetasResponder, recetasSaltar } from '../../../shared/api/recetasEncuesta'
import EncuestaRecetas, { type FuenteRecetas } from './EncuestaRecetas'
import { BotonesPendientes, PendientesJefe, type FuenteRevisar } from './PendientesJefe'
import { jefeEnviar, jefeFichas, jefeGuardar } from '../../../shared/api/recetarioJefe'
import RecetasRevisar, { type FuenteJefe } from '../../recetario/jefe/RecetasRevisar'
import { borrarAparato as borrarRecetasGuardadas, leerLista, revsGuardadas, type Donde } from '../../recetario/jefe/almacenJefe'
import { cuantasQuedan } from '../../recetario/jefe/revisionLocal'
import { jefePreguntas, jefeResponder } from '../../../shared/api/recetarioPreguntas'
import { contarPreguntas, mandarGuardadas, type FuentePreguntas } from '../../recetario/ingredientes/preguntasLogica'
import PreguntasJefe from '../../recetario/ingredientes/PreguntasJefe'
import './conteo.css'

const RUTA_MANIFIESTO = 'conteo.webmanifest'

/** Mientras se está en esta ruta, el manifiesto es el del conteo (instalar desde acá abre directo en el conteo). */
function useManifiestoConteo(activo: boolean) {
  useEffect(() => {
    if (!activo) return
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')
    if (!link) return
    const antes = link.getAttribute('href')
    link.setAttribute('href', `${import.meta.env.BASE_URL}${RUTA_MANIFIESTO}`)
    return () => { if (antes !== null) link.setAttribute('href', antes) }
  }, [activo])
}

/** `propia`: dentro de «Satori Conteo» (/conteo/, su propio HTML y manifiesto): no se cambia el manifiesto. */
export default function ConteoAparato({ propia = false }: { propia?: boolean } = {}) {
  useManifiestoConteo(!propia)
  const [cred, setCred] = useState<CredencialAparato | null>(() => leerCredencial())
  const [habilitarOtra, setHabilitarOtra] = useState(false)

  useEffect(() => { document.title = propia ? 'Satori Conteo' : 'Satori · Conteo' }, [propia])

  return (
    <div className="cnt-aparato">
      <header className="cnt-barra">
        {propia ? <img className="cnt-logo" src={`${import.meta.env.BASE_URL}conteo/favicon-64.png`} alt="" width={28} height={28} />
          : <span className="cnt-kanji">庫</span>}
        <span>{propia ? 'Satori Conteo' : 'Conteo'}{cred ? ` · ${cred.nombre}` : ''}</span>
      </header>
      {!cred || habilitarOtra ? (
        <Activar onListo={c => { setCred(c); setHabilitarOtra(false) }} onCancelar={cred ? () => setHabilitarOtra(false) : undefined} />
      ) : (
        <ConAparato key={cred.credencial} cred={cred} propia={propia} onRehabilitar={() => setHabilitarOtra(true)} />
      )}
    </div>
  )
}

function ConAparato({ cred, propia, onRehabilitar }: { cred: CredencialAparato; propia: boolean; onRehabilitar: () => void }) {
  const [noHabilitado, setNoHabilitado] = useState(false)
  // recetas corregidas que se borraron sin enviar al perder la habilitación: se dice cuáles
  const [recetasPerdidas, setRecetasPerdidas] = useState<string[]>([])
  const fuente = useMemo<FuenteConteo>(() => ({
    modo: 'aparato', local: cred.local, areas: cred.areas, almacen: almacenLocal(CLAVE_COLA),
    catalogo: async area => {
      const r = await aparatoCatalogo(cred.credencial, area)
      // aparato revocado: también se borran las recetas guardadas para leer sin señal (§2.8, §3.6)
      if (!r.ok && r.code === '42501' && /no está habilitado/i.test(r.error)) { setNoHabilitado(true); const p = borrarRecetasGuardadas(); if (p.length > 0) setRecetasPerdidas(p) }
      return r
    },
    vezPasada: (lugar, producto, valor) => aparatoVezPasada(cred.credencial, lugar, producto, valor),
    enviar: item => aparatoEnviar(cred.credencial, item.envio),
    // 265: agregar en el momento el producto que falta en el lugar (queda por confirmar)
    productosArea: area => aparatoProductos(cred.credencial, area),
    agregar: (lugar, producto, empleado) => aparatoAgregar(cred.credencial, lugar, producto, empleado),
    // 307: el jefe del área cierra el conteo y sale el correo al contador
    cierre: {
      ver: (area, fecha) => aparatoCierreVer(cred.credencial, area, fecha),
      cerrar: (area, p) => aparatoCierreCerrar(cred.credencial, area, p),
      correo: id => cierreCorreo(id, cred.credencial),
    },
  }), [cred])
  // 269: encuesta de ubicación (desde «Pendientes del jefe» y link directo #encuesta)
  const fuenteEncuesta = useMemo<FuenteEncuesta>(() => ({
    abrir: area => encuestaAbrir(cred.credencial, area),
    responder: (area, producto, empleado, r) => encuestaResponder(cred.credencial, area, producto, empleado, r),
    enviar: (area, empleado) => encuestaEnviar(cred.credencial, area, empleado),
  }), [cred])
  const [encuesta, setEncuesta] = useState<Area | null>(() => {
    const h = typeof window === 'undefined' ? '' : window.location.hash
    if (!pideEncuesta(h)) return null
    const a = areaDelLink(h)
    return a && cred.areas.includes(a) ? a : cred.areas.length === 1 ? cred.areas[0] : null
  })
  const [vuelta, setVuelta] = useState(0)
  const salirEncuesta = () => {
    if (pideEncuesta(window.location.hash)) window.history.replaceState(null, '', window.location.pathname + window.location.search)
    setEncuesta(null); setVuelta(v => v + 1)
  }
  // 270: «Lugares y orden» (solo en Satori Conteo, /conteo/): botón en el inicio y link directo #lugares. Lo usa el jefe del área.
  const fuenteLugares = useMemo<FuenteLugares>(() => ({
    empleados: async area => {
      const r = await aparatoCatalogo(cred.credencial, area)
      return r.ok ? { ok: true, data: r.data.empleados } : r
    },
    leer: (area, empleado) => lugaresAparatoLeer(cred.credencial, area, empleado),
    guardar: (area, empleado, lugar, nombre) => lugarAparatoGuardar(cred.credencial, area, empleado, lugar, nombre),
    ordenarLugares: (area, empleado, ids) => lugaresAparatoOrdenar(cred.credencial, area, empleado, ids),
    baja: (area, empleado, lugar) => lugarAparatoBaja(cred.credencial, area, empleado, lugar),
    ordenarProductos: (area, empleado, lugar, ids) => lugarAparatoOrdenar(cred.credencial, area, empleado, lugar, ids),
    sacar: (area, empleado, lugar, producto, destino) => lugarAparatoSacar(cred.credencial, area, empleado, lugar, producto, destino),
    aMedias: () => lugaresAMedias(cred.local, lecturaLocal(almacenLocal(CLAVE_COLA).leer()), ayer(todayCR())),
  }), [cred])
  const [lugares, setLugares] = useState<{ area: Area | null } | null>(() => {
    const h = typeof window === 'undefined' ? '' : window.location.hash
    if (!propia || !pideLugares(h)) return null
    const a = areaDelLinkLugares(h)
    return { area: a && cred.areas.includes(a) ? a : null }
  })
  const salirLugares = () => {
    if (pideLugares(window.location.hash)) window.history.replaceState(null, '', window.location.pathname + window.location.search)
    setLugares(null); setVuelta(v => v + 1)
  }
  // 280: «Recetas · lo que falta» (desde «Pendientes del jefe», solo si el owner la prendió en el local y hay preguntas del área)
  const fuenteRecetas = useMemo<FuenteRecetas>(() => ({
    abrir: area => recetasAbrir(cred.credencial, area),
    responder: (area, pregunta, empleado, idCliente, r) => recetasResponder(cred.credencial, area, pregunta, empleado, idCliente, r),
    saltar: (area, pregunta, empleado) => recetasSaltar(cred.credencial, area, pregunta, empleado),
  }), [cred])
  const [recetas, setRecetas] = useState<Area | null>(null)
  const salirRecetas = () => { setRecetas(null); setVuelta(v => v + 1) }
  // Recetario PR 4 (mig 292): «Recetas por revisar», la ficha entera. Desde la tablet, la propuesta queda con el aparato
  // (gerencia ve «desde la tablet», G-037 #437). Si el aparato pierde la habilitación, se borra lo guardado de recetas.
  const fuenteJefe = useMemo<FuenteJefe>(() => ({
    modo: 'aparato', quien: 'tablet', local: cred.local,
    leer: (area, empleado) => jefeFichas({ credencial: cred.credencial }, area, empleado),
    guardar: (area, empleado, id, receta, accion, cont, sobre) => jefeGuardar({ credencial: cred.credencial }, area, empleado, id, receta, accion, cont, sobre),
    enviar: (area, empleado, id) => jefeEnviar({ credencial: cred.credencial }, area, empleado, id),
    onNoHabilitado: p => { setNoHabilitado(true); if (p.length > 0) setRecetasPerdidas(p) },
  }), [cred])
  const fuenteRevisar = useMemo<FuenteRevisar>(() => ({
    contar: async area => {
      // sin señal: se llega igual a las recetas guardadas (con lo que quedó sin enviar); sin número si no queda nada
      const donde: Donde = { modo: 'aparato', quien: 'tablet', local: cred.local, area }
      const guardada = () => { const g = leerLista(donde); return g ? { ok: true as const, data: cuantasQuedan(g.datos.fichas, revsGuardadas(donde)) || null } : { ok: false as const } }
      const r = await jefeFichas({ credencial: cred.credencial }, area, null)
      if (!r.ok) return r.red ? guardada() : { ok: false }
      if (r.data.jefes.length === 0) return { ok: true, data: 0 }
      if (r.data.jefes.length > 1) return { ok: true, data: null }
      const x = await jefeFichas({ credencial: cred.credencial }, area, r.data.jefes[0].id)
      if (!x.ok) return x.red ? guardada() : { ok: false }
      return x.data.fichas ? { ok: true, data: cuantasQuedan(x.data.fichas, revsGuardadas(donde)) } : { ok: false }
    },
  }), [cred])
  const [revisar, setRevisar] = useState<Area | null>(null)
  const salirRevisar = () => { setRevisar(null); setVuelta(v => v + 1) }
  // Recetario PR 8 (mig 298): «Preguntas de gerencia». Lo contestado sin señal sale al volver la señal, sin abrir la lista.
  const fuentePreguntas = useMemo<FuentePreguntas>(() => ({
    modo: 'aparato', quien: 'tablet', local: cred.local,
    leer: (area, empleado) => jefePreguntas({ credencial: cred.credencial }, area, empleado),
    responder: (area, empleado, id, r) => jefeResponder({ credencial: cred.credencial }, area, empleado, id, r),
    onNoHabilitado: p => { setNoHabilitado(true); if (p.length > 0) setRecetasPerdidas(p) },
  }), [cred])
  const cuentaPreguntas = useMemo(() => ({ contar: (area: Area) => contarPreguntas(fuentePreguntas, area) }), [fuentePreguntas])
  useEffect(() => {
    const on = () => { for (const a of cred.areas) void mandarGuardadas(fuentePreguntas, a) }
    window.addEventListener('online', on)
    return () => window.removeEventListener('online', on)
  }, [cred, fuentePreguntas])
  const [preguntas, setPreguntas] = useState<Area | null>(null)
  const salirPreguntas = () => { setPreguntas(null); setVuelta(v => v + 1) }
  // «Pendientes del jefe» (18-dic): una sola entrada; primero recetas, después ubicación. Al salir de cada lista se vuelve
  // a esta pantalla (con los números al día); «Volver al inicio» vuelve al conteo.
  const [pendientes, setPendientes] = useState<Area | null>(null)
  const salirPendientes = () => { setPendientes(null); setVuelta(v => v + 1) }
  if (revisar) return <RecetasRevisar fuente={fuenteJefe} area={revisar} onSalir={salirRevisar} />
  if (preguntas) return <PreguntasJefe fuente={fuentePreguntas} area={preguntas} onSalir={salirPreguntas} />
  if (recetas) return <EncuestaRecetas fuente={fuenteRecetas} area={recetas} onSalir={salirRecetas} />
  if (encuesta) return <EncuestaUbicacion fuente={fuenteEncuesta} area={encuesta} onSalir={salirEncuesta} />
  if (lugares) return <LugaresAparato fuente={fuenteLugares} areas={cred.areas} areaInicial={lugares.area} onSalir={salirLugares} />
  if (pendientes) return (
    <PendientesJefe key={vuelta} fuenteRecetas={fuenteRecetas} fuenteEncuesta={fuenteEncuesta} fuenteRevisar={fuenteRevisar} fuentePreguntas={cuentaPreguntas} area={pendientes}
      onRevisar={() => setRevisar(pendientes)} onPreguntas={() => setPreguntas(pendientes)} onRecetas={() => setRecetas(pendientes)} onUbicacion={() => setEncuesta(pendientes)} onSalir={salirPendientes} />
  )
  return (
    <>
      <BotonesPendientes key={vuelta} fuenteRecetas={fuenteRecetas} fuenteEncuesta={fuenteEncuesta} fuenteRevisar={fuenteRevisar} fuentePreguntas={cuentaPreguntas} areas={cred.areas} onAbrir={setPendientes} />
      {propia && (
        <div className="cnt-mensaje lug-inicio">
          <button type="button" className="cnt-accion lug-boton" data-testid="boton-lugares" onClick={() => setLugares({ area: null })}>
            Lugares y orden
          </button>
        </div>
      )}
      {noHabilitado && (
        <div className="cnt-mensaje">
          <Aviso tipo="error" titulo="Este aparato ya no está habilitado.">
            Pedile al gerente un código nuevo. El conteo que quedó sin enviar no se borra: cuando el aparato vuelva a estar habilitado, sale solo.
          </Aviso>
          {recetasPerdidas.length > 0 && (
            <Aviso tipo="error" titulo={`Las recetas se borraron de esta tablet. Quedaron sin enviar: ${recetasPerdidas.join(', ')}.`}>Hay que revisarlas de nuevo.</Aviso>
          )}
          <button type="button" className="cnt-accion" onClick={onRehabilitar}>Tengo un código nuevo</button>
        </div>
      )}
      <ConteoFlujo fuente={fuente} />
    </>
  )
}

function Activar({ onListo, onCancelar }: { onListo: (c: CredencialAparato) => void; onCancelar?: () => void }) {
  const [codigo, setCodigo] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  const storage = hayStorage()

  async function activar(e: React.FormEvent) {
    e.preventDefault()
    const c = codigo.replace(/[\s-]/g, '').toUpperCase()
    if (c.length !== 8) { setError('El código tiene 8 letras y números.'); return }
    setEnviando(true); setError(null)
    const r = await aparatoActivar(c)
    setEnviando(false)
    if (!r.ok) { setError(r.error); return }
    const cred: CredencialAparato = { credencial: r.data.credencial, local: r.data.local, areas: r.data.areas, nombre: r.data.nombre, vence_en: r.data.vence_en }
    // la nueva PISA a la vieja solo si se pudo guardar: si falla, la vieja queda como estaba
    if (!guardarCredencial(cred) || leerCredencial()?.credencial !== cred.credencial) {
      setError('Este navegador no deja guardar la habilitación (¿modo privado?). Abrí el link en el navegador normal.'); return
    }
    // lo que quedó trabado porque el aparato no estaba habilitado vuelve a la cola y sale solo (mismo id)
    reactivarPorCredencial(almacenLocal(CLAVE_COLA))
    onListo(cred)
  }

  return (
    <form className="cnt est cnt-paso" onSubmit={activar}>
      <h2 className="cnt-titulo">Habilitar este aparato</h2>
      <p className="cnt-nota">Pedile al gerente el código para contar. Vale 10 minutos y se usa una sola vez.</p>
      {!storage && <Aviso tipo="error" titulo="Este navegador no guarda datos (¿modo privado?).">Abrí el link en el navegador normal.</Aviso>}
      <label className="cnt-etq" htmlFor="cnt-codigo">Código</label>
      <input id="cnt-codigo" className="cnt-codigo" value={codigo} autoComplete="off" autoCapitalize="characters"
        spellCheck={false} maxLength={12} inputMode="text" onChange={e => setCodigo(e.target.value)} />
      {error && <Aviso tipo="error" titulo={error} />}
      <div className="cnt-pie">
        {onCancelar && <button type="button" className="cnt-accion texto" onClick={onCancelar}>Cancelar</button>}
        <button type="submit" className="cnt-accion primaria" disabled={enviando || !storage}>{enviando ? 'Habilitando…' : 'Habilitar'}</button>
      </div>
      <p className="cnt-nota">Áreas posibles: {Object.values(NOMBRE_AREA).join(' y ')}. El gerente elige cuáles al generar el código.</p>
    </form>
  )
}
