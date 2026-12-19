// Inventario C2 · el conteo en el aparato del local (tablet o celular), por link aparte y SIN sesión.
// La primera vez pide el código de 10 minutos que genera el owner o el manager y guarda la credencial en el aparato.
// Después abre directo en el conteo. Instalado como app (PWA) abre acá: manifiesto propio con esta ruta de inicio.
import { useEffect, useMemo, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { aparatoActivar, aparatoAgregar, aparatoCatalogo, aparatoEnviar, aparatoProductos, aparatoVezPasada } from '../../../shared/api/invConteo'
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
  const fuente = useMemo<FuenteConteo>(() => ({
    modo: 'aparato', local: cred.local, areas: cred.areas, almacen: almacenLocal(CLAVE_COLA),
    catalogo: async area => {
      const r = await aparatoCatalogo(cred.credencial, area)
      if (!r.ok && r.code === '42501' && /no está habilitado/i.test(r.error)) setNoHabilitado(true)
      return r
    },
    vezPasada: (lugar, producto, valor) => aparatoVezPasada(cred.credencial, lugar, producto, valor),
    enviar: item => aparatoEnviar(cred.credencial, item.envio),
    // 265: agregar en el momento el producto que falta en el lugar (queda por confirmar)
    productosArea: area => aparatoProductos(cred.credencial, area),
    agregar: (lugar, producto, empleado) => aparatoAgregar(cred.credencial, lugar, producto, empleado),
  }), [cred])
  // 269: encuesta de ubicación (botón en el inicio y link directo #encuesta)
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
  // 280: «Recetas · lo que falta» (botón en el inicio, solo si el owner la prendió en el local y hay preguntas del área)
  const fuenteRecetas = useMemo<FuenteRecetas>(() => ({
    abrir: area => recetasAbrir(cred.credencial, area),
    responder: (area, pregunta, empleado, idCliente, r) => recetasResponder(cred.credencial, area, pregunta, empleado, idCliente, r),
    saltar: (area, pregunta, empleado) => recetasSaltar(cred.credencial, area, pregunta, empleado),
  }), [cred])
  const [recetas, setRecetas] = useState<Area | null>(null)
  const salirRecetas = () => { setRecetas(null); setVuelta(v => v + 1) }
  if (recetas) return <EncuestaRecetas fuente={fuenteRecetas} area={recetas} onSalir={salirRecetas} />
  if (encuesta) return <EncuestaUbicacion fuente={fuenteEncuesta} area={encuesta} onSalir={salirEncuesta} />
  if (lugares) return <LugaresAparato fuente={fuenteLugares} areas={cred.areas} areaInicial={lugares.area} onSalir={salirLugares} />
  return (
    <>
      <BotonesEncuesta key={vuelta} fuente={fuenteEncuesta} areas={cred.areas} onAbrir={setEncuesta} />
      <BotonesRecetas key={`r${vuelta}`} fuente={fuenteRecetas} areas={cred.areas} onAbrir={setRecetas} />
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
            Pedile al gerente un código nuevo. Lo que quedó sin enviar no se borra: cuando el aparato vuelva a estar habilitado, sale solo.
          </Aviso>
          <button type="button" className="cnt-accion" onClick={onRehabilitar}>Tengo un código nuevo</button>
        </div>
      )}
      <ConteoFlujo fuente={fuente} />
    </>
  )
}

/** «Ubicar productos nuevos (N)»: uno por área del aparato, solo si hay productos sin lugar en esa área. */
function BotonesEncuesta({ fuente, areas, onAbrir }: { fuente: FuenteEncuesta; areas: Area[]; onAbrir: (a: Area) => void }) {
  const [cuantos, setCuantos] = useState<Partial<Record<Area, number>>>({})
  useEffect(() => {
    let vivo = true
    for (const a of areas) {
      void fuente.abrir(a).then(r => { if (vivo && r.ok) setCuantos(c => ({ ...c, [a]: r.data.productos.length })) })
    }
    return () => { vivo = false }
  }, [fuente, areas])
  const conAlgo = areas.filter(a => (cuantos[a] ?? 0) > 0)
  if (conAlgo.length === 0) return null
  return (
    <div className="cnt-mensaje enc-inicio" data-testid="botones-encuesta">
      {conAlgo.map(a => (
        <button key={a} type="button" className="cnt-accion enc-boton" onClick={() => onAbrir(a)}>
          Ubicar productos nuevos{areas.length > 1 ? ` de ${NOMBRE_AREA[a]}` : ''} ({cuantos[a]})
        </button>
      ))}
    </div>
  )
}

/** 280: «Recetas · lo que falta (N)»: uno por área del aparato, solo si está prendida y quedan preguntas del área. */
function BotonesRecetas({ fuente, areas, onAbrir }: { fuente: FuenteRecetas; areas: Area[]; onAbrir: (a: Area) => void }) {
  const [cuantos, setCuantos] = useState<Partial<Record<Area, number>>>({})
  useEffect(() => {
    let vivo = true
    for (const a of areas) {
      void fuente.abrir(a).then(r => { if (vivo && r.ok && r.data.activa) setCuantos(c => ({ ...c, [a]: r.data.faltan })) })
    }
    return () => { vivo = false }
  }, [fuente, areas])
  const conAlgo = areas.filter(a => (cuantos[a] ?? 0) > 0)
  if (conAlgo.length === 0) return null
  return (
    <div className="cnt-mensaje enc-inicio" data-testid="botones-recetas">
      {conAlgo.map(a => (
        <button key={a} type="button" className="cnt-accion rec-boton" onClick={() => onAbrir(a)}>
          Recetas · lo que falta{areas.length > 1 ? ` de ${NOMBRE_AREA[a]}` : ''} ({cuantos[a]})
        </button>
      ))}
    </div>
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
