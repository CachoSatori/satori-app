// Inventario C2 · las pantallas del conteo, iguales en el aparato sin sesión y en la app con sesión:
//   área (Barra / Cocina) → quién cuenta → lugares con su estado → un lugar con sus productos en el orden de la
//   estantería y el teclado propio. «Seguir después» manda un parcial y guarda lo tecleado; «Enviar» manda el completo.
// Lo que cambia entre aparato y sesión entra por `FuenteConteo` (catálogo, «la vez pasada», enviar, cola).
// «Muy distinto a la vez pasada» lo decide el servidor (mig 247): con señal se pregunta al confirmar cada valor; sin
// señal, el envío sale y lo que el servidor devuelva «a confirmar» se pregunta acá arriba, sin perderse.
// Nunca stock, costo ni proveedor: el catálogo no los trae y esta pantalla no los pide.

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import {
  NOMBRE_AREA, NO_HAY, TEXTO_ESTADO, VACIO, armarEnvio, conNuevoValor, estadoLugar, fechaLarga, numeroTexto,
  eranKilos, pendienteDe, valorDesde, valorTexto, valoresIniciales, sumarValores, buscarEnLugar, buscarEnOtros, candidatosAgregar, conProductoAgregado,
  type Area, type CatalogoConteo, type Fraccion, type LugarConteo, type ProductoConteo, type TipoEnvio, type ValorLinea,
} from './conteoLogica'
import {
  confirmarEnCola, dejarParaEncargado, descartar, encolar, vaciar,
  type AlmacenCola, type ItemCola, type ModoConteo, type ResultadoEnvio,
} from './colaConteo'
import { borrarBorrador, guardarBorrador, guardarCatalogo, hayStorage, leerBorrador, leerCatalogo } from './almacenAparato'
import { Teclado } from './Teclado'
import type { Agregado, ProductoAgregable } from '../../../shared/api/invConteo'
import './conteo.css'

type R<T> = { ok: true; data: T } | { ok: false; error: string; red?: boolean }

export interface FuenteConteo {
  modo: ModoConteo
  local: string
  areas: Area[]
  /** Lista para contar. `local`: el de un envío de la cola (con sesión puede ser otro local); sin él, el de la fuente. */
  catalogo: (area: Area, local?: string) => Promise<R<CatalogoConteo>>
  /** «La vez pasada» SOLO si el valor cae fuera de la banda (la decide el servidor; el aparato no la recibe). */
  vezPasada: (lugar: string, producto: string, valor: number) => Promise<R<{ fuera: boolean; fecha: string | null; cantidad: number | null }>>
  /** Cuánto se espera la respuesta de «la vez pasada» antes de seguir sin ella (ms). Sin respuesta, lo revisa el envío. */
  esperaVezMs?: number
  enviar: (item: ItemCola) => Promise<ResultadoEnvio>
  almacen: AlmacenCola
  nuevoId?: () => string
  ahora?: () => Date
  /** Cada cuánto reintenta la cola (ms). 0 = solo al volver la señal y al entrar. */
  cadaMs?: number
  /** 265 (solo aparato): catálogo del área para «Agregar a <lugar>» y sumar el producto «por confirmar». Sin ellos, no hay botón. */
  productosArea?: (area: Area) => Promise<R<ProductoAgregable[]>>
  agregar?: (lugar: string, producto: string, empleado: string) => Promise<R<Agregado>>
}

const uuid = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16) }))

interface Leido { catalogo: CatalogoConteo | null; deGuardado: boolean; error: string | null }
/** Respuesta del catálogo → qué mostrar. Sin señal: la última lista guardada en el aparato, si hay. */
function leido(fuente: FuenteConteo, a: Area, r: R<CatalogoConteo>): Leido {
  if (r.ok) { guardarCatalogo(fuente.modo, r.data); return { catalogo: r.data, deGuardado: false, error: null } }
  if (r.red) {
    const g = leerCatalogo(fuente.modo, fuente.local, a)
    return g ? { catalogo: g, deGuardado: true, error: null }
      : { catalogo: null, deGuardado: false, error: 'Sin señal y sin una lista guardada en este aparato: conectate una vez para bajar la lista.' }
  }
  return { catalogo: null, deGuardado: false, error: r.error }
}

export function ConteoFlujo({ fuente }: { fuente: FuenteConteo }) {
  const [area, setArea] = useState<Area | null>(fuente.areas.length === 1 ? fuente.areas[0] : null)
  const [catalogo, setCatalogo] = useState<CatalogoConteo | null>(null)
  const [deGuardado, setDeGuardado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [empleado, setEmpleado] = useState<string | null>(null)
  const [lugarId, setLugarId] = useState<string | null>(null)
  const [cola, setCola] = useState<ItemCola[]>(() => fuente.almacen.leer())
  const [mensaje, setMensaje] = useState<{ tipo: 'hecho' | 'atencion' | 'error'; texto: string } | null>(null)

  const leerCola = useCallback(() => setCola(fuente.almacen.leer()), [fuente.almacen])

  const aplicar = useCallback((r: Leido) => {
    if (r.catalogo) { setCatalogo(r.catalogo); setDeGuardado(r.deGuardado); setError(null) } else if (r.error) setError(r.error)
  }, [])
  const cargar = useCallback(async (a: Area, silencioso = false) => {
    const r = leido(fuente, a, await fuente.catalogo(a))
    aplicar(silencioso ? { ...r, error: null } : r)
  }, [fuente, aplicar])

  useEffect(() => {
    if (!area) return
    let vivo = true
    void fuente.catalogo(area).then(r => { if (vivo) aplicar(leido(fuente, area, r)) })
    return () => { vivo = false }
  }, [area, fuente, aplicar])

  const mandarCola = useCallback(async () => {
    const res = await vaciar(fuente.almacen, fuente.enviar, async item => {
      const r = await fuente.catalogo(item.area, item.local)       // la lista del local DEL ENVÍO
      if (!r.ok) return r.red ? 'red' : undefined
      if (r.data.local !== item.local) return undefined
      guardarCatalogo(fuente.modo, r.data)
      return r.data.lugares.find(l => l.id === item.envio.lugar_id)
    })
    leerCola()
    if (res.enviados > 0) {
      if (area) void cargar(area, true)
      if (res.quedan === 0) setMensaje(m => (m?.tipo === 'atencion' ? { tipo: 'hecho', texto: 'Volvió la señal: se envió lo que estaba guardado.' } : m))
    }
    return res
  }, [fuente, leerCola, area, cargar])

  // la cola sale sola: al entrar, al volver la señal y cada tanto
  const mandarRef = useRef(mandarCola)
  useEffect(() => { mandarRef.current = mandarCola }, [mandarCola])
  useEffect(() => {
    const ir = () => { void mandarRef.current() }
    ir()
    window.addEventListener('online', ir)
    const cada = fuente.cadaMs ?? 30_000
    const t = cada > 0 ? window.setInterval(ir, cada) : undefined
    return () => { window.removeEventListener('online', ir); if (t) window.clearInterval(t) }
  }, [fuente.cadaMs])

  // «Barra | Cocina» arriba (14-dic): pasar de un área a la otra sin volver al inicio. Quien cuenta queda elegido (los
  // nombres son del local, no del área) y lo tecleado de cada lugar sigue en su borrador.
  const irArea = useCallback((a: Area) => {
    if (a === area) return
    setCatalogo(null); setError(null); setLugarId(null); setMensaje(null); setArea(a)
  }, [area])

  const pendientes = cola.filter(i => i.estado === 'pendiente')
  const rechazados = cola.filter(i => i.estado === 'rechazado')
  const aConfirmar = cola.filter(i => i.estado === 'confirmar')
  const lugar = catalogo?.lugares.find(l => l.id === lugarId) ?? null
  const nombreEmpleado = catalogo?.empleados.find(e => e.id === empleado)?.nombre ?? null

  async function alEnviar(item: ItemCola) {
    encolar(fuente.almacen, item)
    if (item.envio.tipo === 'completo') borrarBorrador(fuente.modo, fuente.local, item.envio.lugar_id, item.fecha_catalogo)
    leerCola()
    setLugarId(null)
    await mandarCola()
    const queda = fuente.almacen.leer().find(i => i.id === item.id)
    if (!queda) setMensaje({ tipo: 'hecho', texto: item.envio.tipo === 'completo' ? 'Enviado. ¡Gracias!' : 'Guardado a medias y enviado. Seguí cuando puedas.' })
    else if (queda.estado === 'confirmar') setMensaje({ tipo: 'atencion', texto: 'Enviado, pero hay números muy distintos a la vez pasada: confirmalos arriba.' })
    else if (queda.estado === 'pendiente') setMensaje({ tipo: 'atencion', texto: 'Sin señal: quedó guardado en este aparato y sale solo cuando vuelva la señal.' })
    else setMensaje({ tipo: 'error', texto: queda.motivo ?? 'No se pudo enviar.' })
  }

  return (
    <div className="cnt est">
      {(pendientes.length > 0 || rechazados.length > 0 || aConfirmar.length > 0) && (
        <div className="cnt-cola" data-testid="cola">
          {pendientes.length > 0 && (
            <Aviso tipo="atencion" titulo={`${pendientes.length === 1 ? 'Un envío espera' : `${pendientes.length} envíos esperan`} señal.`}>
              Salen solos cuando vuelva. <button type="button" className="cnt-link" onClick={() => void mandarCola()}>Probar ahora</button>
            </Aviso>
          )}
          {aConfirmar.map(c => (
            <ConfirmarFuera key={c.id} item={c} lugar={catalogo?.lugares.find(l => l.id === c.envio.lugar_id)}
              onConfirmar={() => { confirmarEnCola(fuente.almacen, c.id); leerCola(); void mandarCola() }}
              onDejar={() => { dejarParaEncargado(fuente.almacen, c.id); leerCola() }} />
          ))}
          {rechazados.map(r => (
            <Rechazado key={r.id} item={r} lugar={catalogo?.lugares.find(l => l.id === r.envio.lugar_id)?.nombre}
              onDescartar={() => { descartar(fuente.almacen, r.id); leerCola() }} />
          ))}
        </div>
      )}
      {mensaje && !lugar && (
        <div className="cnt-mensaje"><Aviso tipo={mensaje.tipo} titulo={mensaje.texto} /></div>
      )}

      {!area ? (
        <section className="cnt-paso">
          <h2 className="cnt-titulo">¿Qué vas a contar?</h2>
          <div className="cnt-opciones">
            {fuente.areas.map(a => (
              <button key={a} type="button" className="cnt-opcion grande" onClick={() => { setCatalogo(null); setError(null); setArea(a); setMensaje(null) }}>{NOMBRE_AREA[a]}</button>
            ))}
          </div>
        </section>
      ) : !catalogo && !error ? (
        <p className="cnt-nota" role="status">Cargando la lista…</p>
      ) : error ? (
        <section className="cnt-paso">
          <Aviso tipo="error" titulo={error} />
          <div className="cnt-pie">
            <button type="button" className="cnt-accion" onClick={() => { setError(null); void cargar(area) }}>Probar de nuevo</button>
            {fuente.areas.length > 1 && <button type="button" className="cnt-accion texto" onClick={() => { setArea(null); setError(null) }}>‹ Otra área</button>}
          </div>
        </section>
      ) : !catalogo ? null : !empleado ? (
        <section className="cnt-paso">
          <Encabezado catalogo={catalogo} deGuardado={deGuardado} areas={fuente.areas} onArea={irArea} />
          <h2 className="cnt-titulo">¿Quién cuenta?</h2>
          {catalogo.empleados.length === 0 ? (
            <Aviso tipo="atencion" titulo="No hay nombres para este local.">Avisá al gerente.</Aviso>
          ) : (
            <div className="cnt-opciones nombres">
              {catalogo.empleados.map(e => (
                <button key={e.id} type="button" className="cnt-opcion" onClick={() => { setEmpleado(e.id); setMensaje(null) }}>{e.nombre}</button>
              ))}
            </div>
          )}
        </section>
      ) : !lugar ? (
        <section className="cnt-paso">
          <Encabezado catalogo={catalogo} deGuardado={deGuardado} areas={fuente.areas} onArea={irArea} />
          <p className="cnt-quien">Cuenta: <strong>{nombreEmpleado}</strong>{' '}
            <button type="button" className="cnt-link" onClick={() => { setEmpleado(null); setMensaje(null) }}>Cambiar</button></p>
          {!catalogo.abierta && (
            <Aviso tipo="atencion" titulo="Este conteo no está abierto.">
              {`Se cuenta a la apertura, los lunes y el día 1, y se puede enviar hasta el día siguiente. Si el área todavía no arrancó, avisá al gerente.`}
            </Aviso>
          )}
          {catalogo.lugares.length === 0 ? (
            <Aviso tipo="atencion" titulo="Todavía no hay lugares cargados para esta área.">El jefe del área o el gerente los arma en «Lugares».</Aviso>
          ) : (
            <ul className="cnt-lugares">
              {catalogo.lugares.map(l => {
                const enCola = pendientes.some(i => i.envio.lugar_id === l.id && i.fecha_catalogo === catalogo.fecha_conteo)
                const rech = rechazados.some(i => i.envio.lugar_id === l.id && i.fecha_catalogo === catalogo.fecha_conteo)
                const borr = !!leerBorrador(fuente.modo, fuente.local, l.id, catalogo.fecha_conteo)
                const conf = aConfirmar.some(i => i.envio.lugar_id === l.id && i.fecha_catalogo === catalogo.fecha_conteo)
                const est = estadoLugar(l, { enCola, rechazado: rech, borrador: borr, aConfirmar: conf })
                // 254: aprobado y sin reconteo pedido = cerrado (la base rechazaría un envío nuevo)
                const cerrado = !!l.envio?.aprobado && !l.envio.reconteo
                return (
                  <li key={l.id}>
                    <button type="button" className="cnt-lugar" disabled={!catalogo.abierta || l.productos.length === 0 || cerrado}
                      onClick={() => { setLugarId(l.id); setMensaje(null) }}>
                      <span className="cnt-lugar-nombre">{l.nombre}</span>
                      <span className="cnt-lugar-detalle">{l.productos.length} productos</span>
                      <span className={`cnt-estado ${est}`} data-testid={`estado-${l.id}`}>{TEXTO_ESTADO[est]}</span>
                      {l.envio?.reconteo && l.envio.reconteo_motivo && (
                        <span className="cnt-lugar-detalle cnt-motivo-reconteo" data-testid={`motivo-reconteo-${l.id}`}>El encargado pidió volver a contar: {l.envio.reconteo_motivo}</span>
                      )}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      ) : (
        <PantallaLugar key={lugar.id} fuente={fuente} catalogo={catalogo} lugar={lugar} empleado={empleado}
          nuevoId={fuente.nuevoId ?? uuid} ahora={fuente.ahora ?? (() => new Date())}
          onVolver={() => setLugarId(null)} onEnviar={alEnviar}
          onAgregado={p => setCatalogo(c => {
            if (!c) return c
            const n = conProductoAgregado(c, lugar.id, p)
            guardarCatalogo(fuente.modo, n)
            return n
          })}
          onGuardadoReconteo={() => { setLugarId(null); setMensaje({ tipo: 'atencion', texto: RECONTEO_A_MEDIAS }) }} />
      )}
    </div>
  )
}

function Encabezado({ catalogo, deGuardado, areas, onArea }: {
  catalogo: CatalogoConteo; deGuardado: boolean; areas: Area[]; onArea: (a: Area) => void
}) {
  return (
    <header className="cnt-encabezado">
      {areas.length > 1 && (
        <div className="cnt-areas-tabs" role="tablist" aria-label="Área">
          {areas.map(a => (
            <button key={a} type="button" role="tab" aria-selected={a === catalogo.area}
              className={`cnt-area-tab${a === catalogo.area ? ' activa' : ''}`} onClick={() => onArea(a)}>{NOMBRE_AREA[a]}</button>
          ))}
        </div>
      )}
      <div>
        <div className="cnt-area">{NOMBRE_AREA[catalogo.area]}</div>
        <div className="cnt-fecha">Conteo de apertura · {fechaLarga(catalogo.fecha_conteo)}</div>
      </div>
      {deGuardado && <p className="cnt-nota">Sin señal: estás usando la última lista guardada en este aparato.</p>}
    </header>
  )
}

function Rechazado({ item, lugar, onDescartar }: { item: ItemCola; lugar?: string; onDescartar: () => void }) {
  const [seguro, setSeguro] = useState(false)
  return (
    <div className="cnt-rechazado" role="alert">
      <Aviso tipo={item.por_credencial ? 'atencion' : 'error'}
        titulo={item.por_credencial ? `${lugar ?? 'Un lugar'} espera que se habilite el aparato.` : `No se pudo enviar ${lugar ?? 'un lugar'}.`}>
        {item.motivo ?? ''}{!item.por_credencial && ' Si el lugar o la fecha ya no sirven, descartalo.'}
      </Aviso>
      {seguro ? (
        <span className="cnt-pie">
          ¿Seguro? Se borra lo que se tecleó en este envío.{' '}
          <button type="button" className="cnt-link peligro" onClick={onDescartar}>Sí, descartar</button>{' '}
          <button type="button" className="cnt-link" onClick={() => setSeguro(false)}>No</button>
        </span>
      ) : (
        <button type="button" className="cnt-link" onClick={() => setSeguro(true)}>Descartar este envío</button>
      )}
    </div>
  )
}

/** Lo que el servidor devolvió «a confirmar» (salió sin señal): «Sí, están bien» reenvía con el mismo id. */
function ConfirmarFuera({ item, lugar, onConfirmar, onDejar }: {
  item: ItemCola; lugar?: LugarConteo; onConfirmar: () => void; onDejar: () => void
}) {
  const lista = item.a_confirmar ?? []
  const prod = (id: string) => lugar?.productos.find(p => p.id === id)
  return (
    <div className="cnt-rechazado" role="alert" data-testid={`confirmar-${item.id}`}>
      <Aviso tipo="atencion" titulo={`${lugar?.nombre ?? 'Un lugar'}: ${lista.length === 1 ? 'un número muy distinto' : `${lista.length} números muy distintos`} a la vez pasada.`}>
        Quedó enviado, pero no cuenta hasta que alguien lo confirme. Si alguno está mal, volvé a contar el lugar: el envío nuevo reemplaza a este.
      </Aviso>
      <ul className="cnt-candidatos">
        {lista.map(a => {
          const p = prod(a.producto_id)
          return (
            <li key={a.producto_id}>
              {p?.nombre ?? 'Un producto'}: <strong>{numeroTexto(a.cantidad)} {p?.unidad ?? ''}</strong>
              {a.vez_pasada !== null && <> · la vez pasada{a.fecha ? ` (${fechaLarga(a.fecha)})` : ''}: {numeroTexto(a.vez_pasada)} {p?.unidad ?? ''}</>}
            </li>
          )
        })}
      </ul>
      <div className="cnt-pie">
        <button type="button" className="cnt-accion primaria" onClick={onConfirmar}>Sí, están bien</button>
        <button type="button" className="cnt-accion texto" onClick={onDejar}>Que lo vea el encargado</button>
      </div>
    </div>
  )
}

type Pregunta =
  | { tipo: 'revisando'; producto: ProductoConteo; valor: ValorLinea }
  | { tipo: 'gramos'; producto: ProductoConteo; valor: ValorLinea }
  | { tipo: 'fuera'; producto: ProductoConteo; valor: ValorLinea; vez: { fecha: string | null; cantidad: number | null } | 'sin' }

/** 256: el reconteo de un lugar ya aprobado entra solo completo; a medias queda en el aparato (el aprobado sigue valiendo). */
/** 265: sin señal no se agrega (la base lo tiene que ver): se cuenta cuando vuelva. */
export const SIN_SENAL_AGREGAR = 'Sin señal: para agregar un producto hace falta señal. Probá cuando vuelva.'

export const RECONTEO_A_MEDIAS = 'Guardado en este aparato, sin enviar: un reconteo se manda completo. Hasta entonces sigue valiendo el conteo aprobado.'

function PantallaLugar({ fuente, catalogo, lugar, empleado, nuevoId, ahora, onVolver, onEnviar, onGuardadoReconteo, onAgregado }: {
  fuente: FuenteConteo; catalogo: CatalogoConteo; lugar: LugarConteo; empleado: string
  nuevoId: () => string; ahora: () => Date; onVolver: () => void; onEnviar: (item: ItemCola) => Promise<void>
  onGuardadoReconteo: () => void; onAgregado: (p: ProductoConteo) => void
}) {
  const fecha = catalogo.fecha_conteo
  // 256: recontar un lugar APROBADO (el encargado pidió reconteo): la base solo acepta el completo
  const reconteoDeAprobado = !!lugar.envio?.aprobado && !!lugar.envio.reconteo
  // 267: lo ya ENVIADO hoy (viene en el catálogo) + lo tecleado en el borrador de este aparato. Antes solo el borrador:
  // en otro aparato (o con el borrador perdido) el lugar abría vacío y un «Seguir después» mandaba solo lo nuevo.
  const [valores, setValores] = useState<Record<string, ValorLinea>>(() =>
    valoresIniciales(lugar, leerBorrador(fuente.modo, fuente.local, lugar.id, fecha)?.valores))
  /** «+ Sumar»: lo que se teclee se suma a lo ya contado de ese producto (no lo reemplaza). */
  const [suma, setSuma] = useState<{ producto: string; base: ValorLinea } | null>(null)
  // aprobado (sin reconteo) el lugar está cerrado; con reconteo se cuenta de cero: el «+» no aparece
  const puedeSumar = !lugar.envio?.aprobado
  const [activo, setActivo] = useState<string | null>(lugar.productos[0]?.id ?? null)
  const [texto, setTexto] = useState('')
  const [fraccion, setFraccion] = useState<Fraccion | null>(null)
  const [pregunta, setPregunta] = useState<Pregunta | null>(null)
  const [aviso, setAviso] = useState<{ texto: string; productos: string[] } | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [sinGuardar] = useState(() => !hayStorage())
  /** Turno de la consulta de «la vez pasada»: una respuesta vieja (o tardía) no mueve la pantalla. */
  const revision = useRef(0)
  // Buscador (14-dic): por si un producto quedó mal ordenado en la estantería. Abierto, la hoja del teclado propio se
  // oculta (en el celular el teclado del sistema la taparía igual); al elegir un resultado se cierra y vuelve la lista.
  const [buscando, setBuscando] = useState(false)
  const [buscado, setBuscado] = useState('')
  const [saltar, setSaltar] = useState(0)

  useEffect(() => {
    guardarBorrador(fuente.modo, fuente.local, lugar.id, fecha, { empleado_id: empleado, valores, actualizado: new Date().toISOString() })
  }, [valores, fuente.modo, fuente.local, lugar.id, fecha, empleado])

  const producto = useMemo(() => lugar.productos.find(p => p.id === activo) ?? null, [lugar, activo])

  // Hoja fija: cuánto tapa desde el borde de abajo de la pantalla (incluye la barra del menú si está debajo).
  const hojaRef = useRef<HTMLDivElement>(null)
  const filas = useRef(new Map<string, HTMLButtonElement>())
  const [altoHoja, setAltoHoja] = useState(0)
  useEffect(() => {
    const hoja = hojaRef.current
    if (!hoja) return
    const medir = () => {
      const r = hoja.getBoundingClientRect()
      if (r.height === 0) return          // oculta mientras se busca: se queda con la última medida
      const tapa = Math.max(r.height, window.innerHeight - r.top)
      setAltoHoja(Math.ceil(Number.isFinite(tapa) ? tapa : r.height))
    }
    medir()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(medir) : null
    ro?.observe(hoja)
    window.addEventListener('resize', medir)
    return () => { ro?.disconnect(); window.removeEventListener('resize', medir) }
  }, [])
  // el producto activo queda a la vista, arriba de la hoja (scroll-margin-bottom = --cnt-hoja-alto)
  useEffect(() => {
    if (!activo) return
    filas.current.get(activo)?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  }, [activo, altoHoja, saltar])

  const abrir = (p: ProductoConteo) => {
    const v = valores[p.id] ?? VACIO
    revision.current++
    setActivo(p.id); setPregunta(null); setSuma(null)
    setFraccion(v.fraccion)
    setTexto(v.cantidad === null ? '' : v.fraccion !== null ? (v.cerradas ? String(v.cerradas) : '') : numeroTexto(v.cantidad))
  }
  const siguiente = (desde: string) => {
    const i = lugar.productos.findIndex(p => p.id === desde)
    const prox = lugar.productos.slice(i + 1).find(p => (valores[p.id] ?? VACIO).cantidad === null) ?? lugar.productos[i + 1]
    if (prox) abrir(prox); else { setActivo(null); setTexto(''); setFraccion(null) }
  }

  // 265: «Agregar a <lugar>»: el producto que falta se busca en el catálogo del área, se suma «por confirmar» y se cuenta ya.
  const puedeAgregar = !!fuente.agregar && !!fuente.productosArea
  const [agregarAbierto, setAgregarAbierto] = useState(false)
  const [agregables, setAgregables] = useState<ProductoAgregable[] | null>(null)
  const [agregando, setAgregando] = useState<string | null>(null)
  const [errorAgregar, setErrorAgregar] = useState<string | null>(null)
  const [agregado, setAgregado] = useState<string | null>(null)
  const cerrarBusqueda = () => { setBuscando(false); setBuscado(''); setAgregarAbierto(false); setErrorAgregar(null) }
  const abrirAgregar = async () => {
    setAgregarAbierto(true); setErrorAgregar(null)
    if (agregables || !fuente.productosArea) return
    const r = await fuente.productosArea(catalogo.area)
    if (r.ok) setAgregables(r.data)
    else { setAgregarAbierto(false); setErrorAgregar(r.red ? SIN_SENAL_AGREGAR : r.error) }
  }
  /** Tocar un resultado = tocarlo en la lista (mismo `abrir`); se cierra el buscador y la lista completa lo muestra. */
  const elegir = (p: ProductoConteo) => { abrir(p); cerrarBusqueda(); setSaltar(n => n + 1) }
  const hayBusqueda = buscando && buscado.trim() !== ''
  const resultados = hayBusqueda ? buscarEnLugar(lugar, buscado) : lugar.productos
  const enOtros = hayBusqueda ? buscarEnOtros(catalogo, lugar.id, buscado) : []

  const fijar = (p: ProductoConteo, v: ValorLinea) => setValores(prev => ({ ...prev, [p.id]: v }))

  async function agregarAca(p: ProductoAgregable) {
    if (!fuente.agregar || agregando) return
    setAgregando(p.id); setErrorAgregar(null)
    const r = await fuente.agregar(lugar.id, p.id, empleado)
    setAgregando(null)
    if (!r.ok) { setErrorAgregar(r.red ? SIN_SENAL_AGREGAR : r.error); return }
    onAgregado(r.data.producto)
    cerrarBusqueda()
    setAgregado(r.data.yaEstaba ? `${p.nombre} ya estaba en ${lugar.nombre}.`
      : `${p.nombre} agregado a ${lugar.nombre}. Queda por confirmar para el jefe del área.`)
    abrir(r.data.producto); setSaltar(n => n + 1)
  }
  const candidatos = agregarAbierto && agregables ? candidatosAgregar(agregables, lugar, buscado) : []

  /**
   * Revisa una línea recién tecleada: «¿Son gramos?» y después le pregunta al servidor si es muy distinta a la vez
   * pasada. Sin respuesta a tiempo (sin señal), sigue: el envío sale igual y el servidor la devuelve «a confirmar».
   */
  const revisar = (p: ProductoConteo, v: ValorLinea) => {
    fijar(p, v)
    const pend = pendienteDe(v, p)
    if (pend === 'gramos') { setPregunta({ tipo: 'gramos', producto: p, valor: v }); return }
    if (pend === 'fuera') { setPregunta({ tipo: 'fuera', producto: p, valor: v, vez: 'sin' }); return }
    if (v.cantidad === null || v.fuera_confirmado || v.fuera) { setPregunta(null); siguiente(p.id); return }
    const cantidad = v.cantidad
    setPregunta({ tipo: 'revisando', producto: p, valor: v })
    const turno = ++revision.current
    const seguir = (fuera: { fecha: string | null; cantidad: number | null } | null) => {
      if (revision.current !== turno) return          // ya respondió, o la persona se fue a otro producto
      revision.current++
      if (fuera) {
        fijar(p, { ...v, fuera: true })
        setPregunta({ tipo: 'fuera', producto: p, valor: { ...v, fuera: true }, vez: fuera })
      } else {
        setPregunta(null)
        siguiente(p.id)
      }
    }
    const espera = window.setTimeout(() => seguir(null), fuente.esperaVezMs ?? 2500)
    void fuente.vezPasada(lugar.id, p.id, cantidad)
      .then(r => seguir(r.ok && r.data.fuera ? { fecha: r.data.fecha, cantidad: r.data.cantidad } : null))
      .catch(() => seguir(null))
      .finally(() => window.clearTimeout(espera))
  }

  const sumar = (p: ProductoConteo) => {
    const base = valores[p.id] ?? VACIO
    if (base.cantidad === null) return
    abrir(p)
    setTexto(''); setFraccion(null); setSuma({ producto: p.id, base })
  }
  const sumando = suma && producto && suma.producto === producto.id ? suma : null

  const listo = () => {
    if (!producto) return
    if (sumando) {
      const agregado = valorDesde(texto, fraccion)
      setSuma(null)
      if (agregado.cantidad === null) { setPregunta(null); siguiente(producto.id); return }
      revisar(producto, sumarValores(sumando.base, agregado))
      return
    }
    const v = conNuevoValor(valores[producto.id] ?? VACIO, valorDesde(texto, fraccion))
    if (v.cantidad === null) { fijar(producto, VACIO); setPregunta(null); siguiente(producto.id); return }
    revisar(producto, v)
  }

  async function enviar(tipo: TipoEnvio) {
    // lo tecleado ya está en el borrador del aparato: «Seguir después» no manda nada (la base rechazaría el parcial)
    if (tipo === 'parcial' && reconteoDeAprobado) {
      if (sinGuardar) setAviso({ texto: 'Un reconteo se manda completo y este navegador no guarda lo tecleado: terminá y tocá «Enviar».', productos: [] })
      else onGuardadoReconteo()
      return
    }
    const r = armarEnvio({ id: nuevoId(), lugar, empleado_id: empleado, tipo, valores, enviado_en: ahora().toISOString() })
    if (!r.ok) {
      setAviso({ texto: r.texto, productos: r.productos })
      const primero = lugar.productos.find(p => r.productos.includes(p.id))
      if (primero) abrir(primero)
      return
    }
    setEnviando(true)
    await onEnviar({ id: r.envio.id, modo: fuente.modo, local: fuente.local, area: catalogo.area, fecha_catalogo: fecha,
      envio: r.envio, creado_en: new Date().toISOString(), intentos: 0, estado: 'pendiente' })
  }

  const marcados = new Set(aviso?.productos ?? [])
  return (
    <section className="cnt-paso cnt-lugar-pantalla" data-testid="pantalla-lugar"
      style={{ paddingBottom: buscando ? '1rem' : altoHoja, ['--cnt-hoja-alto' as string]: `${altoHoja}px` } as CSSProperties}>
      <header className="cnt-encabezado">
        <button type="button" className="cnt-link" onClick={onVolver}>‹ Lugares</button>
        <div>
          <div className="cnt-area">{lugar.nombre}</div>
          <div className="cnt-fecha">{NOMBRE_AREA[catalogo.area]} · {fechaLarga(fecha)}</div>
        </div>
      </header>
      {sinGuardar && <Aviso tipo="atencion" titulo="Este navegador no guarda lo tecleado.">Si se cierra, se pierde: enviá apenas termines.</Aviso>}
      {reconteoDeAprobado && (
        <Aviso tipo="atencion" titulo="Reconteo: se manda completo.">
          Contá todos los productos y tocá «Enviar». Hasta entonces sigue valiendo el conteo aprobado.
        </Aviso>
      )}
      <div className={`cnt-buscador${buscando ? ' abierto' : ''}`} data-testid="buscador">
        {buscando ? (
          <>
            <input type="search" className="cnt-buscar-campo" aria-label="Buscar producto en este lugar" placeholder="Buscá por nombre…"
              autoFocus autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} enterKeyHint="search"
              value={buscado} onChange={e => setBuscado(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && hayBusqueda && resultados.length > 0) { e.preventDefault(); elegir(resultados[0]) }
                if (e.key === 'Escape') cerrarBusqueda()
              }} />
            <button type="button" className="cnt-accion texto" onClick={cerrarBusqueda}>Cerrar</button>
          </>
        ) : (
          <button type="button" className="cnt-buscar-abrir" onClick={() => setBuscando(true)}>
            <span aria-hidden="true">🔍</span> Buscar producto
          </button>
        )}
      </div>
      {hayBusqueda && (
        <p className="cnt-nota" role="status" data-testid="buscador-resumen">
          {resultados.length === 0 ? `Ningún producto de ${lugar.nombre} coincide con «${buscado.trim()}».`
            : resultados.length === 1 ? 'Un producto coincide: tocalo para contarlo.' : `${resultados.length} productos coinciden: tocá el que buscás.`}
        </p>
      )}
      <ol className="cnt-productos">
        {resultados.map(p => {
          const v = valores[p.id] ?? VACIO
          const pend = pendienteDe(v, p)
          return (
            <li key={p.id} className="cnt-producto-fila">
              <button type="button" data-testid={`prod-${p.id}`} ref={el => { if (el) filas.current.set(p.id, el); else filas.current.delete(p.id) }}
                className={`cnt-producto${p.id === activo ? ' activo' : ''}${pend ? ' revisar' : ''}${marcados.has(p.id) ? ' marcado' : ''}`}
                onClick={() => (buscando ? elegir(p) : abrir(p))}>
                <span className="cnt-producto-nombre">{p.nombre}</span>
                <span className="cnt-producto-valor" data-testid={`valor-${p.id}`}>{valorTexto(v)} <small>{p.unidad}</small></span>
                {pend && <span className="cnt-revisar">Revisar</span>}
              </button>
              {puedeSumar && !buscando && v.cantidad !== null && (
                <button type="button" className="cnt-sumar" data-testid={`sumar-${p.id}`} aria-label={`Sumar a ${p.nombre}`}
                  onClick={() => sumar(p)}>+</button>
              )}
            </li>
          )
        })}
      </ol>
      {hayBusqueda && puedeAgregar && (
        <div className="cnt-agregar" data-testid="agregar">
          {!agregarAbierto ? (
            <button type="button" className="cnt-accion" onClick={() => void abrirAgregar()}>+ Agregar a {lugar.nombre}</button>
          ) : agregables === null ? (
            <p className="cnt-nota" role="status">Buscando en {NOMBRE_AREA[catalogo.area]}…</p>
          ) : candidatos.length === 0 ? (
            <p className="cnt-nota" data-testid="agregar-nada">Ningún producto de {NOMBRE_AREA[catalogo.area]} coincide con «{buscado.trim()}». Si no existe, avisá al gerente.</p>
          ) : (
            <>
              <p className="cnt-etq">Tocá el producto para sumarlo a {lugar.nombre}. Queda por confirmar para el jefe del área.</p>
              <ul>
                {candidatos.map(p => (
                  <li key={p.id}>
                    <button type="button" className="cnt-agregar-opcion" data-testid={`agregar-${p.id}`} disabled={!!agregando}
                      onClick={() => void agregarAca(p)}>
                      <span>{agregando === p.id ? 'Agregando…' : p.nombre}</span>
                      <small className="cnt-nota">{p.unidad}{p.lugares.length > 0 ? ` · también en ${p.lugares.join(', ')}` : ''}</small>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
      {errorAgregar && <Aviso tipo="error" titulo={errorAgregar} />}
      {agregado && !buscando && <div data-testid="agregado-msg"><Aviso tipo="hecho" titulo={agregado} /></div>}
      {enOtros.length > 0 && (
        <div className="cnt-en-otros" data-testid="buscador-otros">
          <p className="cnt-etq">En otros lugares de {NOMBRE_AREA[catalogo.area]} (se cuentan allá)</p>
          <ul>
            {enOtros.map(o => (
              <li key={`${o.lugar}-${o.producto.id}`}><span>{o.producto.nombre}</span> <span className="cnt-nota">Está en {o.lugar}</span></li>
            ))}
          </ul>
        </div>
      )}

      {/* Hoja fija abajo (fix celular): teclado, preguntas y «Seguir después» / «Enviar» siempre a la vista. La lista
          lleva abajo el espacio que tapa la hoja y el producto activo se desplaza a la vista. */}
      <div className="cnt-hoja" ref={hojaRef} data-testid="hoja-conteo" hidden={buscando}>
        <div className="cnt-hoja-cuerpo">
          {pregunta?.tipo === 'revisando' && <p className="cnt-nota" role="status">Revisando…</p>}
          {pregunta?.tipo === 'gramos' && (
            <div className="cnt-pregunta" role="dialog" aria-label="¿Son gramos?">
              <p><strong>¿Son gramos?</strong> Anotaste {numeroTexto(pregunta.valor.cantidad)} g de {pregunta.producto.nombre}. Este producto se cuenta en gramos.</p>
              <div className="cnt-pie">
                <button type="button" className="cnt-accion" onClick={() => revisar(pregunta.producto, { ...pregunta.valor, gramos_confirmado: true })}>
                  Sí, son {numeroTexto(pregunta.valor.cantidad)} g
                </button>
                <button type="button" className="cnt-accion" onClick={() => revisar(pregunta.producto, eranKilos(pregunta.valor))}>
                  No, eran kilos ({numeroTexto(eranKilos(pregunta.valor).cantidad)} g)
                </button>
              </div>
            </div>
          )}
          {pregunta?.tipo === 'fuera' && (
            <div className="cnt-pregunta" role="dialog" aria-label="Muy distinto">
              <p><strong>Muy distinto a la vez pasada.</strong> Anotaste {numeroTexto(pregunta.valor.cantidad)} {pregunta.producto.unidad} de {pregunta.producto.nombre}.</p>
              {pregunta.vez !== 'sin' && pregunta.vez.cantidad !== null
                  ? <p data-testid="vez-pasada">La vez pasada{pregunta.vez.fecha ? ` (${fechaLarga(pregunta.vez.fecha)})` : ''}: <strong>{numeroTexto(pregunta.vez.cantidad)} {pregunta.producto.unidad}</strong></p>
                  : null}
              <div className="cnt-pie">
                <button type="button" className="cnt-accion" onClick={() => { setPregunta(null); abrir(pregunta.producto); setTexto('') ; setFraccion(null) }}>Corregir</button>
                <button type="button" className="cnt-accion primaria" onClick={() => {
                  fijar(pregunta.producto, { ...pregunta.valor, fuera_confirmado: true }); setPregunta(null); siguiente(pregunta.producto.id)
                }}>Sí, son {numeroTexto(pregunta.valor.cantidad)}</button>
              </div>
            </div>
          )}

          {producto && !pregunta && (
            <div className="cnt-teclado-caja">
              <div className="cnt-teclado-producto">{producto.nombre}{sumando && ' · sumar'}</div>
              {sumando && (() => {
                const agregado = valorDesde(texto, fraccion)
                return (
                  <p className="cnt-suma" data-testid="suma-vista" aria-live="polite">
                    {valorTexto(sumando.base)} + {agregado.cantidad === null ? '…' : valorTexto(agregado)} = <strong>
                      {valorTexto(agregado.cantidad === null ? sumando.base : sumarValores(sumando.base, agregado))}</strong> <small>{producto.unidad}</small>
                  </p>
                )
              })()}
              <Teclado texto={texto} fraccion={fraccion} unidad={producto.unidad}
                onTexto={setTexto} onFraccion={setFraccion}
                onNoHay={() => { setTexto('0'); setFraccion(null); revisar(producto, conNuevoValor(valores[producto.id] ?? VACIO, NO_HAY)) }}
                onVaciar={() => { setTexto(''); setFraccion(null); fijar(producto, VACIO) }}
                onListo={listo} />
            </div>
          )}

          {aviso && <Aviso tipo="atencion" titulo={aviso.texto} />}
          <div className="cnt-pie">
            <button type="button" className="cnt-accion" disabled={enviando} onClick={() => void enviar('parcial')}>Seguir después</button>
            <button type="button" className="cnt-accion primaria" disabled={enviando} onClick={() => void enviar('completo')}>Enviar</button>
          </div>
        </div>
      </div>
    </section>
  )
}
