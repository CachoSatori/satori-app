// Inventario C2 · las pantallas del conteo, iguales en el aparato sin sesión y en la app con sesión:
//   área (Barra / Cocina) → quién cuenta → lugares con su estado → un lugar con sus productos en el orden de la
//   estantería y el teclado propio. 267 (dueño, 14-dic): dentro del lugar un solo botón, «Guardar y seguir → <siguiente>»
//   (guarda lo tecleado como parcial, que la base fusiona, y pasa al siguiente lugar); el cierre va afuera, en Lugares:
//   «Terminar conteo de <área>» con confirmación manda cada lugar como completo y deja el área terminada en el aparato.
//   302 (dueño, 21-dic): cada producto sin número ofrece «No hay (0)» y «No está en este lugar», y al guardar o terminar la
//   app lista los que faltan y pide elegir uno por uno. Solo si la base lo acepta (`acepta_no_esta` en el catálogo).
// Lo que cambia entre aparato y sesión entra por `FuenteConteo` (catálogo, «la vez pasada», enviar, cola).
// «Muy distinto a la vez pasada» lo decide el servidor (mig 247): se le pregunta de fondo por cada número («Listo» no espera) y,
// si lo es, la fila dice «Muy distinto: mirar»; sin confirmarlo no se guarda. Sin señal, el envío sale y lo que el servidor
// devuelva «a confirmar» se pregunta acá arriba, sin perderse.
// Nunca stock, costo ni proveedor: el catálogo no los trae y esta pantalla no los pide.

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import {
  NOMBRE_AREA, NO_ESTA, NO_HAY, VACIO, porAutor, resuelto, respuestasDe, sinResponder, armarCierre, armarEnvio, conNuevoValor, contadosDe, estadoLugar, fechaLarga, numeroTexto,
  pendienteDe, textoEstado, valorTexto, valoresIniciales, buscarEnLugar, buscarEnOtros,
  candidatosAgregar, conProductoAgregado, unidadTexto,
  type Area, type CatalogoConteo, type EstadoLugar, type LugarConteo, type Respuesta, type ProductoConteo, type ValorLinea,
} from './conteoLogica'
import {
  confirmarEnCola, dejarParaEncargado, descartar, encolarJuntos, vaciar,
  type AlmacenCola, type AvisoDescarte, type ItemCola, type ModoConteo, type ResultadoEnvio,
} from './colaConteo'
import {
  autorDe, borrarBorrador, guardarBorrador, marcarDistintoEnBorrador, guardarCatalogo, guardarDescartes, guardarTerminada, hayStorage, leerBorradorVigente, leerCatalogo,
  leerDescartes, leerTerminada,
} from './almacenAparato'
import { Teclado } from './Teclado'
import { alAbrir, conFraccion, conMedida, conTecla, numeroQueSeVe, tecleadoEnPaquetes, vistaTeclado, type Tecleo } from './tecleo'
import { useFrenoToques } from './frenoToques'
import type { Agregado, ProductoAgregable } from '../../../shared/api/invConteo'
import { CerrarConteo, EstadoCierreArea, NumerosQueNoEntraron, type FuenteCierre } from './CerrarConteo'
import { cerrado, enDudaDe, noEntraron, sinMandar, type LugarParaCerrar, type SinMandar } from './cierreLogica'
import { useCierre, useFaltaCerrar } from './useCierre'
import { PorCerrar, REVISAR_Y_CERRAR } from './PorCerrar'
import { dateCR } from '../../../shared/utils'
import { conDistintos, esDistinto, sinMarcas, type Consulta, type Distintos } from './distintos'
import { useAlLado } from './useAlLado'
import { NoEsta } from './NoEsta'
import { CuantosFaltan, Salidas, SinResponder } from './SinResponder'
import { PreguntaUnidad } from './PreguntaUnidad'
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
  /** Cuánto espera «Guardar» las respuestas de «la vez pasada» que faltan (ms). «Listo» no espera. Sin respuesta, lo revisa el envío. */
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
  /** 307 (solo aparato): «Cerrar conteo» del jefe del área. Sin ella, o con una base sin la 307, todo sigue como antes. */
  cierre?: FuenteCierre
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
  /** 302: al entrar desde «Terminar conteo» a poner un número, el producto que se abre. */
  const [abrirEn, setAbrirEn] = useState<string | null>(null)
  const [cola, setCola] = useState<ItemCola[]>(() => fuente.almacen.leer())
  const [mensaje, setMensaje] = useState<{ tipo: 'hecho' | 'atencion' | 'error'; texto: string } | null>(null)
  /** B3: confirmación de «Terminar conteo» abierta, y lo que la frena (números para revisar). */
  const [confirmando, setConfirmando] = useState(false)
  const [frenoTerminar, setFrenoTerminar] = useState<string[]>([])
  const [, setTick] = useState(0)
  // 307: el cierre del jefe. `cerrando`: la pantalla «Cerrar conteo» está abierta.
  const { dato: verCierre, fresco: cierreFresco, leer: leerCierre, poner: ponerCierre } = useCierre(fuente.cierre, area, fuente.local)
  const [cerrando, setCerrando] = useState<string | null>(null)   // la fecha que se está cerrando
  /** Los números muy distintos que el jefe ya marcó «está bien» al cerrar. Se borran al cerrar o al cambiar de persona. */
  const [marcas, setMarcas] = useState<ReadonlySet<string>>(() => new Set())
  const porCerrar = useFaltaCerrar(fuente.cierre, fuente.areas, fuente.local, !area)
  const hoy = dateCR((fuente.ahora ?? (() => new Date()))())

  const leerCola = useCallback(() => setCola(fuente.almacen.leer()), [fuente.almacen])
  // 267: lo que la base no guardó porque tenía un dato más nuevo. Se ve hasta «Entendido» (queda guardado en el aparato).
  const [descartes, setDescartes] = useState<AvisoDescarte[]>(() => leerDescartes(fuente.modo))
  const sumarDescartes = useCallback((nuevos: AvisoDescarte[]) => {
    if (nuevos.length === 0) return
    setDescartes(ds => {
      const todos = [...ds.filter(d => !nuevos.some(x => x.id === d.id)), ...nuevos]
      guardarDescartes(fuente.modo, todos)
      return todos
    })
  }, [fuente.modo])
  const entendido = (id: string) => setDescartes(ds => {
    const quedan = ds.filter(d => d.id !== id)
    guardarDescartes(fuente.modo, quedan)
    return quedan
  })

  // B1: lo que salió de la cola (ya está en la base) se sigue mostrando hasta que llegue una lista PEDIDA DESPUÉS de que
  // salió; si no, al volver a entrar al lugar antes de que se actualice la lista, se vería lo de antes.
  const [recientes, setRecientes] = useState<{ lugar: string; fecha: string; lineas: Respuesta[]; salio: number }[]>([])
  const turno = useRef(0)

  const aplicar = useCallback((r: Leido, desde?: number) => {
    if (r.catalogo) {
      if (!r.deGuardado && desde !== undefined) setRecientes(rs => (rs.some(x => x.salio <= desde) ? rs.filter(x => x.salio > desde) : rs))
      setCatalogo(r.catalogo); setDeGuardado(r.deGuardado); setError(null)
    } else if (r.error) setError(r.error)
  }, [])
  const cargar = useCallback(async (a: Area, silencioso = false) => {
    const desde = turno.current
    const r = leido(fuente, a, await fuente.catalogo(a))
    aplicar(silencioso ? { ...r, error: null } : r, desde)
  }, [fuente, aplicar])

  useEffect(() => {
    if (!area) return
    let vivo = true
    const desde = turno.current
    void fuente.catalogo(area).then(r => { if (vivo) aplicar(leido(fuente, area, r), desde) })
    return () => { vivo = false }
  }, [area, fuente, aplicar])

  const mandarCola = useCallback(async () => {
    const antes = fuente.almacen.leer().filter(i => i.estado === 'pendiente')
    const res = await vaciar(fuente.almacen, fuente.enviar, async item => {
      const r = await fuente.catalogo(item.area, item.local)       // la lista del local DEL ENVÍO
      if (!r.ok) return r.red ? 'red' : undefined
      if (r.data.local !== item.local) return undefined
      guardarCatalogo(fuente.modo, r.data)
      return r.data.lugares.find(l => l.id === item.envio.lugar_id)
    }, fuente.ahora)
    sumarDescartes(res.descartes)
    const ahora = new Map(fuente.almacen.leer().map(i => [i.id, i.estado]))
    // lo que la base no guardó (había algo más nuevo) no se sigue mostrando como «en camino»
    const noGuardado = (id: string, p: string) => res.descartes.some(d => d.id === id && d.productos.some(x => x.producto_id === p))
    const salieron = antes.filter(i => !ahora.has(i.id))
      .map(i => ({ lugar: i.envio.lugar_id, fecha: i.fecha_catalogo, lineas: respuestasDe(i.envio).filter(l => !noGuardado(i.id, l.producto_id)), salio: ++turno.current }))
    if (salieron.length > 0) setRecientes(rs => [...rs, ...salieron])
    leerCola()
    if (res.enviados > 0) {
      void leerCierre()                          // 307: un envío con el área cerrada la reabre
      if (area) await cargar(area, true)
      if (res.quedan === 0) setMensaje(m => (m?.tipo === 'atencion' ? { tipo: 'hecho', texto: 'Volvió la señal: se envió lo que estaba guardado.' } : m))
    }
    return res
  }, [fuente, leerCola, area, cargar, sumarDescartes, leerCierre])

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
    setCatalogo(null); setError(null); setLugarId(null); setMensaje(null); setCerrando(null); setArea(a)
  }, [area])

  // 302 · ronda 3: el freno de toques también entre pantallas (elegir quién cuenta, lugares, «Terminar conteo» y su lista,
  // volver de un lugar): el segundo toque de un doble toque no abre un lugar ni contesta lo que apareció bajo el dedo.
  const { toques: toquesPantalla } = useFrenoToques({
    revisando: false, producto: null,
    forma: !area ? 'area' : !catalogo ? `cargando:${area}` : !empleado ? `quien:${area}` : lugarId ? `lugar:${lugarId}` : cerrando ? 'cerrar' : confirmando ? 'terminar' : `lugares:${area}`,
  })

  const pendientes = cola.filter(i => i.estado === 'pendiente')
  const rechazados = cola.filter(i => i.estado === 'rechazado')
  const aConfirmar = cola.filter(i => i.estado === 'confirmar')
  const lugar = catalogo?.lugares.find(l => l.id === lugarId) ?? null
  const alLado = useAlLado(fuente.modo === 'aparato')
  /** Consultas de «muy distinto» sin contestar, de todos los lugares: si se sale de uno y se vuelve, la respuesta igual llega a su fila. */
  const consultas = useRef(new Set<Consulta>())
  const nombreEmpleado = catalogo?.empleados.find(e => e.id === empleado)?.nombre ?? null
  const terminada = !!catalogo && leerTerminada(fuente.modo, catalogo.local, catalogo.area, catalogo.fecha_conteo)
  // 307: donde hay cierre del jefe, lo que traba el área es el CIERRE (de la base, para todos los aparatos), no «terminada»
  // (solo de este aparato): hasta que el jefe cierre, se puede entrar a lo que falta.
  const cierre = verCierre?.disponible && verCierre.fecha === catalogo?.fecha_conteo ? verCierre : null
  const areaCerrada = !!cierre && cerrado(cierre.cierre)
  const trabada = cierre ? areaCerrada : terminada
  // se cerró o se reabrió (acá o en otra tablet): la lista que se tenía es de antes; se vuelve a pedir para no hablar de lo viejo
  const vueltaCierre = cierre?.cierre ? `${cierre.cierre.id}:${areaCerrada}` : null
  useEffect(() => { if (area && vueltaCierre) void Promise.resolve().then(() => cargar(area, true)) }, [area, vueltaCierre, cargar])

  // 302: área terminada en este aparato, pero la base tiene un lugar a medias (p. ej. gerencia dejó un producto en el lugar)
  const quedaronSin = !terminada || !catalogo ? [] : catalogo.lugares.filter(l => l.envio?.tipo === 'parcial' && !l.envio.reconteo
    && !cola.some(i => i.envio.lugar_id === l.id) && sinResponder(l, valoresIniciales(l, null)).length > 0).map(l => l.nombre)

  /** Lo guardado desde este aparato que la lista todavía no trae (recién enviado y cola), en orden. */
  const enCamino = (l: string, fecha: string, soloCola = false): Respuesta[][] => [
    ...(soloCola ? [] : recientes.filter(r => r.lugar === l && r.fecha === fecha).map(r => r.lineas)),
    ...cola.filter(i => i.envio.lugar_id === l && i.fecha_catalogo === fecha && i.local === catalogo?.local
      && (soloCola ? i.estado === 'pendiente' : i.estado !== 'rechazado')).map(i => respuestasDe(i.envio)),
  ]
  const borradorDe = (l: LugarConteo) => {
    const b = catalogo ? leerBorradorVigente(fuente.modo, catalogo.local, l, catalogo.fecha_conteo) : null
    return b && l.envio?.reconteo ? { ...b, valores: sinMarcas(b.valores) } : b      // en un reconteo, ni «Terminar» da la pista
  }
  // 254: aprobado y sin reconteo pedido = cerrado (la base rechazaría un envío nuevo). B3: área terminada en este
  // aparato = solo se entra a lo que el encargado mandó a volver a contar.
  // 302 · ronda 3: también a un lugar que en la base quedó a medias (un reconteo que se mandó por partes, o un producto que
  // gerencia dejó en el lugar): si no, la tablet terminada lo dejaba trabado en «Guardado (5 de 5)» sin «Terminar conteo».
  // Con una base sin la 302, «Sí, terminé» deja lugares con productos sin dato a propósito (B3): esos siguen cerrados.
  const reabierto = (l: LugarConteo) => !!l.envio?.reconteo || (catalogo?.acepta_no_esta === true && l.envio?.tipo === 'parcial')
  const sePuedeEntrar = (l: LugarConteo) => !!catalogo?.abierta && l.productos.length > 0 && !(l.envio?.aprobado && !l.envio.reconteo)
    && (areaCerrada ? !!l.envio?.reconteo : !trabada || reabierto(l))
  // lo tecleado acá en un lugar que ya no se abre: se avisa, no se pierde callado. Solo si se SABE por qué no se abre: el lugar figura
  // aprobado, el jefe cerró, o la fecha ya no se cuenta. Mientras no se sabe del cierre, «terminada» en este aparato no alcanza.
  const noSeAbre = (l: LugarConteo) => !sePuedeEntrar(l) && (areaCerrada || !catalogo?.abierta || !!l.envio?.aprobado)
  const perdidos = catalogo && !cerrando && !confirmando ? noEntraron(catalogo.lugares, borradorDe, noSeAbre) : []
  // borrar, solo con lo que dice la base ahora: sin señal, lo guardado puede ser viejo (quizá ya lo reabrieron)
  const puedeBorrar = !deGuardado && (cierreFresco || !verCierre)
  const borrarPerdidos = () => { for (const l of perdidos) borrarBorrador(fuente.modo, fuente.local, l.id, catalogo?.fecha_conteo ?? ''); setTick(t => t + 1) }
  const resumen = (l: LugarConteo): { est: EstadoLugar; contados: number; esperando: boolean } => {
    const fecha = catalogo?.fecha_conteo ?? ''
    const deL = cola.filter(i => i.envio.lugar_id === l.id && i.fecha_catalogo === fecha)
    const b = borradorDe(l)
    const valores = valoresIniciales(l, b?.valores, enCamino(l.id, fecha))
    const contados = contadosDe(l, valores)
    const esperando = deL.some(i => i.estado === 'pendiente')
    const pendiente = !!b && Object.values(b.valores).some(resuelto)
      || deL.some(i => i.estado === 'pendiente' && i.envio.tipo === 'parcial')
    const est = estadoLugar(l, { rechazado: deL.some(i => i.estado === 'rechazado'), aConfirmar: deL.some(i => i.estado === 'confirmar'),
      contados, pendiente, terminadoEnCola: deL.some(i => i.estado !== 'rechazado' && i.envio.tipo === 'completo') })
    return { est, contados, esperando }
  }

  /**
   * Todo lo que sale de esta tablet pasa por acá: cada respuesta, a nombre de quien la dio (lo tecleado y lo que esperaba en la cola), y
   * el borrador se vacía SOLO si quedó en la cola. Una persona que ya no está en la lista la base no la acepta: sale a nombre de quien manda.
   */
  function encolarPorPersona(item: ItemCola): string[] | null {
    const l = catalogo?.lugares.find(x => x.id === item.envio.lugar_id)
    const b = l ? leerBorradorVigente(item.modo, item.local, l, item.fecha_catalogo) : null
    const enCola = new Map(fuente.almacen.leer().filter(i => i.estado === 'pendiente' && i.local === item.local && i.envio.lugar_id === item.envio.lugar_id && i.fecha_catalogo === item.fecha_catalogo)
      .flatMap(i => respuestasDe(i.envio).map(r => [r.producto_id, i.envio.empleado_id] as const)))
    const autor = (p: string) => {
      const a = (resuelto(b?.valores[p]) ? autorDe(b, p) : null) ?? enCola.get(p) ?? null
      return a && catalogo?.empleados.some(e => e.id === a) ? a : null
    }
    const items = porAutor(item.envio, autor, fuente.nuevoId ?? uuid, !!l?.envio?.aprobado || !!l?.envio?.reconteo).map(envio => ({ ...item, id: envio.id, envio }))
    if (!encolarJuntos(fuente.almacen, items)) return null
    borrarBorrador(item.modo, item.local, item.envio.lugar_id, item.fecha_catalogo)
    return items.map(i => i.id)
  }

  /**
   * B2: «Guardar y seguir»: el parcial a la cola (la base lo fusiona), el borrador se vacía y se pasa al siguiente.
   * 267: el borrador se vacía SOLO si la línea quedó en la cola (leída de vuelta). Si el aparato no la pudo guardar,
   * devuelve false: se queda en el lugar con lo tecleado y el aviso.
   */
  async function alGuardar(item: ItemCola | null, irA: string | null, aviso?: string): Promise<boolean> {
    const ids = item ? encolarPorPersona(item) : []
    if (item) leerCola()
    if (!ids) return false
    setAbrirEn(null)
    setLugarId(irA)
    setMensaje(aviso ? { tipo: 'atencion', texto: aviso } : null)
    if (!item) return true
    await mandarCola()
    const queda = fuente.almacen.leer().find(i => ids.includes(i.id))
    if (!queda) setMensaje(m => m ?? { tipo: 'hecho', texto: 'Guardado.' })
    else if (queda.estado === 'confirmar') setMensaje({ tipo: 'atencion', texto: 'Guardado, pero hay números muy distintos a la vez pasada: confirmalos arriba.' })
    else if (queda.estado === 'pendiente') setMensaje({ tipo: 'atencion', texto: 'Sin señal: quedó guardado en este aparato y sale solo cuando vuelva la señal.' })
    else setMensaje({ tipo: 'error', texto: queda.motivo ?? 'No se pudo guardar.' })
    return true
  }

  /** 302: respuesta dada desde la lista de «Terminar conteo»: va al borrador del lugar (sale con «Sí, terminé»). */
  function responder(l: LugarConteo, producto: string, v: ValorLinea): boolean {
    if (!catalogo || !empleado) return false
    const b = borradorDe(l)
    const quedo = guardarBorrador(fuente.modo, catalogo.local, l.id, catalogo.fecha_conteo,
      { empleado_id: empleado, valores: { ...(b?.valores ?? {}), [producto]: v }, actualizado: new Date().toISOString(), v: 2 })
    setFrenoTerminar(quedo ? [] : [NO_SE_GUARDO_EN_APARATO])
    setTick(t => t + 1)
    return quedo
  }

  /**
   * B3: «Sí, terminé»: cada lugar con algo va como COMPLETO (la base completa con lo ya guardado) y el área queda terminada.
   * 302: `aMedias` (faltan respuestas): los lugares incompletos salen a medias y el área NO queda terminada.
   */
  async function terminar(aMedias = false) {
    if (!catalogo || !empleado) return
    const fecha = catalogo.fecha_conteo
    const items: ItemCola[] = []
    const frenos: string[] = []
    for (const l of catalogo.lugares) {
      if (l.envio?.aprobado && !l.envio.reconteo) continue
      const sinGuardar = valoresIniciales({ ...l, envio: null }, borradorDe(l)?.valores, enCamino(l.id, fecha, true))
      const r = armarCierre({ id: (fuente.nuevoId ?? uuid)(), lugar: l, empleado_id: empleado, valores: sinGuardar,
        enviado_en: (fuente.ahora ?? (() => new Date()))().toISOString() })
      if (!r.ok) { frenos.push(r.texto); continue }
      if (r.envio && aMedias && resumen(l).contados < l.productos.length) {
        if (l.envio?.aprobado) continue                                       // 256: el reconteo de un aprobado sale solo completo; queda en el aparato
        if (r.envio.lineas.length === 0 && !r.envio.no_esta) continue      // ya está guardado: nada nuevo que mandar
        r.envio.tipo = 'parcial'
      }
      if (r.envio) items.push({ id: r.envio.id, modo: fuente.modo, local: catalogo.local, area: catalogo.area, fecha_catalogo: fecha,
        envio: r.envio, creado_en: new Date().toISOString(), intentos: 0, estado: 'pendiente' })
    }
    if (frenos.length > 0) { setFrenoTerminar(frenos); return }
    let fallo = false
    const mandados: string[] = []
    for (const i of items) {
      // 267: el borrador se vacía solo si el lugar quedó en la cola; si no, el área NO queda terminada (se puede reintentar)
      const ids = encolarPorPersona(i)
      if (ids) mandados.push(...ids); else fallo = true
    }
    if (fallo) { leerCola(); setFrenoTerminar([NO_SE_GUARDO_EN_APARATO]); void mandarCola(); return }
    if (!aMedias) guardarTerminada(fuente.modo, catalogo.local, catalogo.area, fecha)
    setConfirmando(false); setFrenoTerminar([]); setTick(t => t + 1)
    leerCola()
    const res = await mandarCola()
    if (aMedias) {
      setMensaje(res.quedan > 0 ? { tipo: 'atencion', texto: 'Guardado a medias en este aparato. Sin señal: sale solo cuando vuelva.' }
        : { tipo: 'hecho', texto: 'Guardado a medias. Falta responder algunos productos: seguí cuando puedas.' })
      return
    }
    setMensaje(res.quedan > 0 && mandados.some(id => fuente.almacen.leer().some(x => x.id === id && x.estado === 'pendiente'))
      ? { tipo: 'atencion', texto: `${NOMBRE_AREA[catalogo.area]} terminada en este aparato. Sin señal: sale sola cuando vuelva.` }
      : { tipo: 'hecho', texto: `Conteo de ${NOMBRE_AREA[catalogo.area]} terminado. ¡Gracias!` })
  }

  /**
   * Al revisar para cerrar: lo tecleado sin guardar va a la cola, completo si al lugar ya no le falta nada y a medias si le falta. Lo que
   * todavía no puede salir (un número en duda, el reconteo sin terminar de un lugar aprobado) queda en el aparato, y la pantalla lo dice.
   */
  async function encolarTecleado(completar: readonly string[]) {
    if (!catalogo || !empleado || cerrando !== catalogo.fecha_conteo) return
    const fecha = catalogo.fecha_conteo
    const conAlgo = catalogo.lugares.filter(l => sePuedeEntrar(l) && (completar.includes(l.id) || Object.values(borradorDe(l)?.valores ?? {}).some(resuelto)))
    if (conAlgo.length === 0) return
    // la lista de la tablet puede ser de antes: si otra tablet cerró, o gerencia aprobó ese lugar, mandarlo lo reabriría o lo rechazarían. Queda acá y se avisa
    const v = await fuente.cierre?.ver(catalogo.area)
    if (v?.ok && (v.data.fecha !== fecha || !v.data.sePuedeContar || cerrado(v.data.cierre))) return
    const noEntra = new Set(v?.ok ? v.data.resumen.lugares.filter(l => l.bloqueado).map(l => l.id) : [])
    for (const l of conAlgo) {
      const tecleado = borradorDe(l)?.valores
      // mientras se preguntaba, otra vuelta (salir y volver a entrar con red lenta) pudo haberlo mandado: no sale un envío vacío
      if (noEntra.has(l.id) || !(completar.includes(l.id) || Object.values(tecleado ?? {}).some(resuelto))) continue
      const r = armarCierre({ id: (fuente.nuevoId ?? uuid)(), lugar: l, empleado_id: empleado, valores: valoresIniciales({ ...l, envio: null }, tecleado, enCamino(l.id, fecha, true)),
        enviado_en: (fuente.ahora ?? (() => new Date()))().toISOString() })
      if (!r.ok || !r.envio) continue
      if (resumen(l).contados < l.productos.length) {
        if (l.envio?.aprobado) continue                                       // 256
        r.envio.tipo = 'parcial'
      }
      encolarPorPersona({ id: r.envio.id, modo: fuente.modo, local: catalogo.local, area: catalogo.area, fecha_catalogo: fecha,
        envio: r.envio, creado_en: new Date().toISOString(), intentos: 0, estado: 'pendiente' })
    }
    leerCola()
  }
  /** Lo que se puede contestar en «Cerrar conteo»: los lugares que todavía se abren, del conteo de ahora. */
  const lugaresParaCerrar = (): LugarParaCerrar[] => (!catalogo?.acepta_no_esta || cerrando !== catalogo.fecha_conteo ? [] : catalogo.lugares.filter(sePuedeEntrar).map(l => {
    const tecleado = borradorDe(l)?.valores
    return { lugar: l, valores: valoresIniciales(l, tecleado, enCamino(l.id, catalogo.fecha_conteo)), enDuda: enDudaDe(l, tecleado) }
  }))

  // 307: manda la cola y dice qué quedó en este aparato sin llegar a la base (con algo de eso no se cierra)
  const mandarParaCerrar = async (completar: readonly string[] = []): Promise<SinMandar> => {
    await encolarTecleado(completar)
    const { enviados } = await mandarCola()
    if (area && enviados === 0 && cerrando === catalogo?.fecha_conteo) await cargar(area, true)      // lo que falta sale de la lista de ahora, no de la de antes
    return sinMandar({ lugares: catalogo?.lugares ?? [], cola: fuente.almacen.leer(), local: fuente.local, area: area ?? 'barra', fecha: cerrando ?? '',
      borrador: l => leerBorradorVigente(fuente.modo, fuente.local, l, cerrando ?? '') })
  }
  const mandarCorreo = async (id: string) => { if (fuente.cierre) { await fuente.cierre.correo(id); await leerCierre() } }

  const revisarYCerrar = () => { if (catalogo) setCerrando(catalogo.fecha_conteo); setMensaje(null) }
  /** Todos los lugares mandados y nadie cerró: se dice arriba de todo, también antes de elegir el nombre. */
  const avisoCerrar = catalogo && cierre && !areaCerrada && !cerrando && !confirmando && verCierre?.falta
    ? <PorCerrar area={catalogo.area} fecha={catalogo.fecha_conteo} hoy={hoy} falta={verCierre.falta} onRevisar={revisarYCerrar} /> : null

  return (
    <div className={`cnt est${alLado && empleado && lugar ? ' cnt-ancho' : ''}`} {...toquesPantalla}>
      {(pendientes.length > 0 || rechazados.length > 0 || aConfirmar.length > 0 || descartes.length > 0) && (
        <div className="cnt-cola" data-testid="cola">
          {descartes.map(d => (
            <DatoMasNuevo key={d.id} aviso={d} lugar={catalogo?.local === d.local ? catalogo.lugares.find(l => l.id === d.lugar_id) : undefined}
              onEntendido={() => entendido(d.id)} />
          ))}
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
          {porCerrar.map(x => <PorCerrar key={x.area} {...x} hoy={hoy} onRevisar={() => { setCatalogo(null); setError(null); setMensaje(null); setArea(x.area); setCerrando(x.fecha) }} />)}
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
          {avisoCerrar}
          <h2 className="cnt-titulo">{cerrando ? '¿Quién revisa el conteo?' : '¿Quién cuenta?'}</h2>
          {cerrando && <p className="cnt-nota">Tocá tu nombre. Al final lo cierra el jefe de {NOMBRE_AREA[catalogo.area]}.{' '}
            <button type="button" className="cnt-link" onClick={() => setCerrando(null)}>Volver</button></p>}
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
            <button type="button" className="cnt-link" onClick={() => { setEmpleado(null); setMarcas(new Set()); setMensaje(null) }}>Cambiar</button></p>
          {!catalogo.abierta && (
            <Aviso tipo="atencion" titulo="Este conteo no está abierto.">
              {`Se cuenta a la apertura, los lunes y el día 1, y se puede enviar hasta el día siguiente. Si el área todavía no arrancó, avisá al gerente.`}
            </Aviso>
          )}
          {cierre?.cierre && !cerrando && <EstadoCierreArea cierre={cierre.cierre} area={catalogo.area} onReenviar={() => mandarCorreo(cierre.cierre!.id)}
            onActualizar={() => { void leerCierre(); void cargar(catalogo.area, true) }} />}
          {avisoCerrar}
          {perdidos.length > 0 && <NumerosQueNoEntraron key={`${catalogo.area}:${JSON.stringify(perdidos)}`} lugares={perdidos} cerrada={areaCerrada} abierta={catalogo.abierta} onDescartar={puedeBorrar ? borrarPerdidos : undefined} />}
          {cierre?.anterior?.yaVale && !cerrando && (
            <p className="cnt-nota" data-testid="cierre-anterior">El conteo del {fechaLarga(cierre.anterior.fecha)} ya está aprobado: no hay que hacer nada.{' '}
              <button type="button" className="cnt-link" onClick={() => { setCerrando(cierre.anterior!.fecha); setMensaje(null) }}>Cerrarlo igual (jefe)</button> le manda el resumen al contador.</p>
          )}
          {cierre?.anterior && !cierre.anterior.yaVale && !cerrando && (
            <div data-testid="cierre-anterior">
              <Aviso tipo="atencion" titulo={`Quedó sin cerrar el conteo del ${fechaLarga(cierre.anterior.fecha)}.`}>Lo que no esté aprobado no vale hasta que el jefe lo cierre.</Aviso>
              <div className="cnt-pie"><button type="button" className="cnt-accion" onClick={() => { setCerrando(cierre.anterior!.fecha); setMensaje(null) }}>Cerrar el conteo del {fechaLarga(cierre.anterior.fecha)} (jefe)</button></div>
            </div>
          )}
          {!cierre && terminada && (
            <Aviso tipo="hecho" titulo={`Conteo de ${NOMBRE_AREA[catalogo.area]} terminado hoy en este aparato.`}>
              Para corregir algo, el encargado toca «Pedir reconteo» en «Ver conteos» y ese lugar se vuelve a abrir acá.
              {quedaronSin.length > 0 && <> <strong data-testid="quedaron-sin">Falta el número de algún producto en {quedaronSin.join(', ')}</strong>: {catalogo.acepta_no_esta ? 'entrá, completalo y volvé a terminar.' : 'pedile el reconteo al encargado.'}</>}
            </Aviso>
          )}
          {catalogo.lugares.length === 0 ? (
            <Aviso tipo="atencion" titulo="Todavía no hay lugares cargados para esta área.">El jefe del área o el gerente los arma en «Lugares».</Aviso>
          ) : cerrando && fuente.cierre ? (
            <CerrarConteo key={cerrando} del={cerrando} cadaMs={fuente.cadaMs} fecha={cerrando === catalogo.fecha_conteo ? undefined : cerrando} area={catalogo.area} fuente={fuente.cierre} empleado={empleado} nuevoId={fuente.nuevoId ?? uuid} mandar={mandarParaCerrar}
              hoy={hoy} marcas={marcas} onMarcas={setMarcas} lugares={lugaresParaCerrar()} onResponder={responder}
              onContar={l => { setAbrirEn(null); setLugarId(l); setMensaje(null) }}   // al guardar vuelve a «Cerrar conteo»
              onVolver={contesto => { setCerrando(null); if (contesto) void mandarParaCerrar(); void leerCierre() }}
              onCerrado={c => {
                const elActual = cerrando === catalogo.fecha_conteo
                setCerrando(null); setMarcas(new Set())
                if (elActual) ponerCierre(c); else void leerCierre()
                setMensaje(elActual ? null : { tipo: 'hecho', texto: `Quedó cerrado el conteo del ${fechaLarga(cerrando)}.` })
                // lo que quedó «a confirmar» ya está en la base y va en el cierre: no se sigue preguntando acá
                for (const i of fuente.almacen.leer()) if (i.estado === 'confirmar' && i.area === catalogo.area && i.fecha_catalogo === cerrando) dejarParaEncargado(fuente.almacen, i.id)
                leerCola(); void cargar(catalogo.area, true); void mandarCorreo(c.id)
              }} />
          ) : confirmando ? (
            <ConfirmarTerminar conCierre={!!cierre} area={catalogo.area} lugares={catalogo.lugares.map(l => {
              const valores = valoresIniciales(l, borradorDe(l)?.valores, enCamino(l.id, catalogo.fecha_conteo))
              return { lugar: l, ...resumen(l), valores, faltan: catalogo.acepta_no_esta && sePuedeEntrar(l) ? sinResponder(l, valores) : [] }
            })}
              onResponder={responder} onNumero={(l, p) => { setConfirmando(false); setFrenoTerminar([]); setAbrirEn(p); setLugarId(l.id) }}
              onAMedias={() => void terminar(true)}
              frenos={frenoTerminar} onSi={() => void terminar()} onVolver={() => { setConfirmando(false); setFrenoTerminar([]) }} />
          ) : (
            <>
              <ul className="cnt-lugares">
                {catalogo.lugares.map(l => {
                  const { est, contados, esperando } = resumen(l)
                  return (
                    <li key={l.id}>
                      <button type="button" className="cnt-lugar" disabled={!sePuedeEntrar(l)}
                        onClick={() => { setAbrirEn(null); setLugarId(l.id); setMensaje(null) }}>
                        <span className="cnt-lugar-nombre">{l.nombre}</span>
                        <span className="cnt-lugar-detalle">{l.productos.length} productos</span>
                        <span className={`cnt-estado ${est}`} data-testid={`estado-${l.id}`}>{perdidos.some(x => x.id === l.id) ? 'Sin mandar' : textoEstado(est, contados, l.productos.length)}</span>
                        {esperando && <span className="cnt-lugar-detalle" data-testid={`esperando-${l.id}`}>Esperando señal para salir</span>}
                        {l.envio?.reconteo && l.envio.reconteo_motivo && (
                          <span className="cnt-lugar-detalle cnt-motivo-reconteo" data-testid={`motivo-reconteo-${l.id}`}>El encargado pidió volver a contar: {l.envio.reconteo_motivo}</span>
                        )}
                      </button>
                    </li>
                  )
                })}
              </ul>
              {/* 307: con el cierre del jefe hay UN botón; «Terminar conteo» queda para una base sin la 307 (o para el conteo con sesión) */}
              {(!cierre || areaCerrada) && catalogo.abierta && !(areaCerrada && !catalogo.lugares.some(sePuedeEntrar)) && (!terminada || catalogo.lugares.some(l => sePuedeEntrar(l))) && (
                <div className="cnt-pie cnt-terminar">
                  <button type="button" className="cnt-accion primaria" onClick={() => { setConfirmando(true); setFrenoTerminar([]); setMensaje(null) }}>
                    Terminar conteo de {NOMBRE_AREA[catalogo.area]}
                  </button>
                </div>
              )}
              {cierre && !areaCerrada && !avisoCerrar && (
                <div className="cnt-pie cnt-terminar">
                  <button type="button" className="cnt-accion primaria" data-testid="cerrar-conteo-boton" onClick={revisarYCerrar}>{REVISAR_Y_CERRAR}</button>
                </div>
              )}
            </>
          )}
        </section>
      ) : (
        <PantallaLugar key={lugar.id} consultas={consultas} fuente={fuente} catalogo={catalogo} lugar={lugar} empleado={empleado}
          nuevoId={fuente.nuevoId ?? uuid} ahora={fuente.ahora ?? (() => new Date())}
          enCamino={enCamino(lugar.id, catalogo.fecha_conteo)} borrador={borradorDe(lugar)?.valores ?? null}
          aCerrar={!!cerrando} conCierre={!!cierre} proximo={cerrando ? null : catalogo.lugares.slice(catalogo.lugares.indexOf(lugar) + 1).find(sePuedeEntrar) ?? null}
          abrirEn={abrirEn} onVolver={() => { setAbrirEn(null); setLugarId(null); void leerCierre() }} onGuardar={alGuardar}
          onAgregado={p => setCatalogo(c => {
            if (!c) return c
            const n = conProductoAgregado(c, lugar.id, p)
            guardarCatalogo(fuente.modo, n)
            return n
          })}
          />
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

/** B3 · confirmación de «Terminar conteo»: qué se contó, qué queda sin dato (nunca 0) y «Sí, terminé» / «Volver». */
function ConfirmarTerminar({ conCierre, area, lugares, frenos, onSi, onVolver, onResponder, onNumero, onAMedias }: {
  /** 307: después lo cierra el jefe del área. */
  conCierre: boolean
  area: Area; lugares: { lugar: LugarConteo; est: EstadoLugar; contados: number; faltan: ProductoConteo[]; valores: Readonly<Record<string, ValorLinea>> }[]; frenos: string[]
  onResponder: (l: LugarConteo, producto: string, v: ValorLinea) => void; onNumero: (l: LugarConteo, producto: string) => void; onAMedias: () => void
  onSi: () => void; onVolver: () => void
}) {
  const conAlgo = lugares.filter(x => x.contados > 0 || x.est === 'terminado' || x.est === 'aprobado')
  const sinContar = lugares.filter(x => !conAlgo.includes(x))
  // 302: en los lugares que se empezaron a contar, cada producto pide una respuesta. Un lugar que nadie tocó sigue como antes.
  const porResponder = conAlgo.filter(x => x.faltan.length > 0)
  // lo que faltaba al abrir: las filas contestadas no se van de la lista (nada se mueve bajo el dedo)
  const [alAbrir] = useState(() => new Map(porResponder.map(x => [x.lugar.id, new Set(x.faltan.map(p => p.id))])))
  const sinDato = porResponder.length > 0 ? 0 : lugares.reduce((n, x) => n + (conAlgo.includes(x) && x.est !== 'aprobado' ? x.lugar.productos.length - x.contados : 0), 0)
  return (
    <div className="cnt-terminar-confirmar" role="dialog" aria-label={`Terminar conteo de ${NOMBRE_AREA[area]}`} data-testid="confirmar-terminar">
      <h2 className="cnt-titulo">¿Terminaste el conteo de {NOMBRE_AREA[area]}?</h2>
      <p className="cnt-nota" data-testid="terminar-resumen">Contados {conAlgo.length} de {lugares.length} lugares.</p>
      {lugares.filter(x => alAbrir.has(x.lugar.id)).map(x => (
        <SinResponder key={x.lugar.id} lugar={x.lugar.nombre} valores={x.valores}
          productos={x.lugar.productos.filter(p => alAbrir.get(x.lugar.id)?.has(p.id) || !resuelto(x.valores[p.id]))}
          onResponder={(p, v) => onResponder(x.lugar, p, v)} onNumero={p => onNumero(x.lugar, p)} />
      ))}
      <ul className="cnt-candidatos">
        {lugares.map(x => (
          <li key={x.lugar.id} data-testid={`terminar-${x.lugar.id}`}>
            <strong>{x.lugar.nombre}</strong>: {textoEstado(x.est, x.contados, x.lugar.productos.length)}
            {x.contados > 0 && x.est === 'guardado' && x.contados < x.lugar.productos.length
              && <> · {x.lugar.productos.length - x.contados} sin cantidad</>}
          </li>
        ))}
      </ul>
      {sinContar.length > 0 && (
        <Aviso tipo="atencion" titulo={`${sinContar.length === 1 ? 'Un lugar sin contar' : `${sinContar.length} lugares sin contar`}: ${sinContar.map(x => x.lugar.nombre).join(', ')}.`}>
          Si terminás así, quedan sin dato.
        </Aviso>
      )}
      {sinDato > 0 && (
        <Aviso tipo="atencion" titulo={`${sinDato === 1 ? 'Un producto' : `${sinDato} productos`} sin cantidad: quedan «sin dato», no 0.`}>
          Si no hay, entrá al lugar y tocá «No hay (0)».
        </Aviso>
      )}
      {frenos.map(f => <Aviso key={f} tipo="error" titulo={f} />)}
      <p className="cnt-nota">{conCierre ? 'Después, el jefe del área lo revisa y toca «Cerrar conteo».' : 'Después, para corregir algo, el encargado tiene que pedir «Volver a contar».'}</p>
      <div className="cnt-pie cnt-pie-fijo" data-testid="pie-terminar">
        {porResponder.length > 0 && <CuantosFaltan n={porResponder.reduce((n, x) => n + x.faltan.length, 0)} />}
        <button type="button" className="cnt-accion primaria" disabled={porResponder.length > 0} onClick={onSi}>Sí, terminé</button>
        {porResponder.length > 0 && <button type="button" className="cnt-accion" onClick={onAMedias}>Todavía no: guardar a medias</button>}
        <button type="button" className="cnt-accion" onClick={onVolver}>Volver</button>
      </div>
    </div>
  )
}

/** 267 · la base no guardó estas líneas porque ya tenía un dato más nuevo (otro aparato o un envío posterior). */
function DatoMasNuevo({ aviso, lugar, onEntendido }: { aviso: AvisoDescarte; lugar?: LugarConteo; onEntendido: () => void }) {
  const nombre = (p: { producto_id: string; nombre: string }) => p.nombre || lugar?.productos.find(x => x.id === p.producto_id)?.nombre || 'Un producto'
  return (
    <div className="cnt-rechazado" role="alert" data-testid={`descarte-${aviso.id}`}>
      {aviso.productos.length > 0 && (
        <Aviso tipo="atencion" titulo={`${lugar?.nombre ?? 'Un lugar'}: ${aviso.productos.length === 1 ? 'una respuesta no se guardó' : `${aviso.productos.length} respuestas no se guardaron`}: había un dato más nuevo.`}>
          Otro aparato (u otro envío) los contó después. Quedó ese dato. Si el tuyo es el bueno, entrá al lugar y volvé a contarlo.
        </Aviso>
      )}
      {(aviso.cambiadas ?? []).length > 0 && (
        <Aviso tipo="atencion" titulo={`${lugar?.nombre ?? 'Un lugar'}: tu respuesta cambió la de otra persona.`}>
          Quedó la tuya. Hablalo con quien contó antes; si no era así, entrá al lugar y corregilo.
        </Aviso>
      )}
      <ul className="cnt-candidatos">
        {aviso.productos.map(p => <li key={p.producto_id}><strong>{nombre(p)}</strong>: había un dato más nuevo.</li>)}
        {(aviso.cambiadas ?? []).map(c => (
          <li key={`c-${c.producto_id}`}><strong>{nombre(c)}</strong>: {c.antes === null ? 'habían dicho que no está en este lugar; quedó tu número.' : `habían contado ${numeroTexto(c.antes)}; quedó «No está en este lugar».`}</li>
        ))}
      </ul>
      <div className="cnt-pie"><button type="button" className="cnt-accion" onClick={onEntendido}>Entendido</button></div>
    </div>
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

/** gramos · paquete (287) · fuera («muy distinto»: la vez pasada sale de `distintos`) */
interface Pregunta { tipo: 'gramos' | 'paquete' | 'fuera'; producto: ProductoConteo; valor: ValorLinea }

/** 256: el reconteo de un lugar ya aprobado entra solo completo; a medias queda en el aparato (el aprobado sigue valiendo). */
/** 265: sin señal no se agrega (la base lo tiene que ver): se cuenta cuando vuelva. */
export const SIN_SENAL_AGREGAR = 'Sin señal: para agregar un producto hace falta señal. Probá cuando vuelva.'

/** 267: el aparato no pudo guardar la línea en su cola (almacenamiento lleno o bloqueado): lo tecleado sigue en pantalla. */
export const NO_SE_GUARDO_EN_APARATO = 'No se pudo guardar en este aparato (memoria llena o bloqueada). Lo tecleado sigue acá: no cierres la app y probá de nuevo; si sigue, avisá al encargado.'

export const RECONTEO_A_MEDIAS = 'Guardado en este aparato, sin enviar: un reconteo se manda completo con «Terminar conteo». Hasta entonces sigue valiendo el conteo aprobado.'

function PantallaLugar({ consultas, fuente, catalogo, lugar, empleado, nuevoId, ahora, enCamino, borrador, proximo, aCerrar, conCierre, abrirEn, onVolver, onGuardar, onAgregado }: {
  /** Vino de «Cerrar conteo» a contar este lugar: al guardar vuelve ahí, donde está la lista de lo que falta. */
  aCerrar: boolean
  /** 307: el conteo lo cierra el jefe con «Terminé: revisar y cerrar»; no hay «Terminar conteo». */
  conCierre: boolean
  consultas: RefObject<Set<Consulta>>
  fuente: FuenteConteo; catalogo: CatalogoConteo; lugar: LugarConteo; empleado: string
  nuevoId: () => string; ahora: () => Date
  enCamino: Respuesta[][]; borrador: Readonly<Record<string, ValorLinea>> | null; proximo: LugarConteo | null; abrirEn: string | null
  onVolver: () => void; onGuardar: (item: ItemCola | null, irA: string | null, aviso?: string) => Promise<boolean>
  onAgregado: (p: ProductoConteo) => void
}) {
  const fecha = catalogo.fecha_conteo
  // 256: recontar un lugar APROBADO (el encargado pidió reconteo): la base solo acepta el completo
  const reconteoDeAprobado = !!lugar.envio?.aprobado && !!lugar.envio.reconteo
  // 267 · B1: lo ya guardado hoy (base + lo que este aparato mandó y todavía no está en la lista) + lo tecleado acá.
  const [anotados, setValores] = useState<Record<string, ValorLinea>>(() => valoresIniciales(lugar, borrador, enCamino))
  /** Lo que la base contestó de fondo que es muy distinto. La marca sale de comparar, no se escribe sobre lo tecleado. */
  const [distintos, setDistintos] = useState<Distintos>({})
  // Reconteo pedido (también si el pedido llega con el lugar abierto): se cuenta sin pistas. No se pregunta, no se marca ni se
  // muestra «la vez pasada»; lo revisa el envío.
  const sinPistas = !!lugar.envio?.reconteo
  const valores = useMemo(() => (sinPistas ? sinMarcas(anotados) : conDistintos(anotados, distintos)), [anotados, distintos, sinPistas])
  // 267 · A1: lo TOCADO en este aparato desde el último «Guardar». Solo eso va al borrador y al envío: lo que vino de la
  // base no se vuelve a mandar (si otro aparato lo corrige, 12 → 3, este no lo pisa con su 12 viejo).
  const [tocados, setTocados] = useState<ReadonlySet<string>>(() =>
    new Set(Object.keys(borrador ?? {}).filter(k => lugar.productos.some(p => p.id === k))))
  // aprobado (sin reconteo) el lugar está cerrado; con reconteo se cuenta de cero: el «+» no aparece
  const puedeSumar = !lugar.envio?.aprobado
  /**
   * Lo que se está escribiendo, atado a su producto (el activo). Al entrar muestra lo que ya tiene. Cada tecla deja en `valores`
   * el número que se ve: cambiar de fila, contestar otra, salir o guardar no lo pierde ni lo cambia.
   */
  const [teclado, setTeclado] = useState<Tecleo | null>(() => {
    const p = lugar.productos.find(x => x.id === abrirEn) ?? lugar.productos[0]
    return p ? alAbrir(p, valores[p.id]) : null
  })
  const activo = teclado?.producto ?? null
  const [preguntaDe, setPregunta] = useState<Pregunta | null>(null)
  const pregunta = sinPistas && preguntaDe?.tipo === 'fuera' ? null : preguntaDe
  const [aviso, setAviso] = useState<{ texto: string; productos: string[] } | null>(null)
  const [enviando, setEnviando] = useState(false)
  // 302: la lista «falta responder» que se abre al tocar «Guardar y seguir»
  const aceptaNoEsta = catalogo.acepta_no_esta === true
  const [preguntando, setPreguntando] = useState<ReadonlySet<string> | null>(null)
  const faltan = aceptaNoEsta ? sinResponder(lugar, valores) : []
  const [sinGuardar] = useState(() => !hayStorage())
  /** La última consulta de cada producto (el mismo número no se repite) y las consultas que «Guardar» todavía espera (cada una, hasta `esperaVezMs`). */
  const preguntado = useRef(new Map<string, Consulta>())
  const enVuelo = useRef(new Set<Promise<void>>())
  /** «Guardar» esperando esas respuestas. Tocar otra fila, contestar algo o salir del lugar lo anula. `listo`: ya se puede guardar. */
  const [porGuardar, setPorGuardar] = useState<{ aMedias: boolean; listo: boolean } | null>(null)
  const abierta = useRef(false)
  useEffect(() => { abierta.current = true; return () => { abierta.current = false } }, [])
  // Buscador (14-dic): por si un producto quedó mal ordenado en la estantería. Abierto, la hoja del teclado propio se
  // oculta (en el celular el teclado del sistema la taparía igual); al elegir un resultado se cierra y vuelve la lista.
  const [buscando, setBuscando] = useState(false)
  const [buscado, setBuscado] = useState('')
  const [saltar, setSaltar] = useState(0)

  useEffect(() => {
    const soloTocados = Object.fromEntries(Object.entries(valores).filter(([k]) => tocados.has(k)))
    guardarBorrador(fuente.modo, fuente.local, lugar.id, fecha, { empleado_id: empleado, valores: soloTocados, actualizado: new Date().toISOString(), v: 2 })
  }, [valores, tocados, fuente.modo, fuente.local, lugar.id, fecha, empleado])

  const producto = useMemo(() => lugar.productos.find(p => p.id === activo) ?? null, [lugar, activo])
  // Mientras «Guardar» revisa, el teclado NO se va (si se va, la lista queda bajo el dedo y el toque siguiente abre otro
  // producto): queda igual, con el producto y el número que se ven, y sin recibir toques.
  const revisando = porGuardar !== null
  const enTeclado = pregunta ? null : producto
  const { apurado, toques } = useFrenoToques({
    revisando, producto: activo,
    // 302 · ronda 3: la lista «falta responder» es otra pantalla (al abrirla y al volver de ella con «Poner número», se asienta)
    forma: preguntando ? 'responder' : buscando ? 'buscar' : enTeclado ? 'teclado' : pregunta ? `${pregunta.tipo}:${pregunta.producto.id}` : 'nada',
  })

  // Hoja fija: cuánto tapa desde el borde de abajo de la pantalla (incluye la barra del menú si está debajo).
  const hojaRef = useRef<HTMLDivElement>(null)
  const filas = useRef(new Map<string, HTMLLIElement>())   // 302: la fila entera (con sus dos salidas), no solo el botón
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
  // lado a lado: al abrir el lugar se arranca desde arriba, con los avisos (p. ej. números «a confirmar» del lugar anterior) a la vista
  const alLado = useAlLado(fuente.modo === 'aparato')
  useEffect(() => { if (alLado) window.scrollTo(0, 0) }, [alLado])
  // el producto activo queda a la vista: arriba de la hoja (scroll-margin-bottom = --cnt-hoja-alto) o, lado a lado, con los dos que siguen
  useEffect(() => {
    if (!activo) return
    filas.current.get(activo)?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  }, [activo, altoHoja, saltar, preguntando])      // también al volver de «falta responder»

  const abrir = (p: ProductoConteo, sumando = false) => {
    if (producto && teclado?.tecleado) consultar(producto, valores[producto.id] ?? VACIO)      // se fue sin «Listo»: también se pregunta
    setPorGuardar(null)
    setPregunta(null)
    setTeclado(alAbrir(p, valores[p.id], sumando))
  }
  /** Tocar una fila: abre el teclado; si le falta «¿Son N paquetes?» o «Muy distinto: mirar», abre esa pregunta («Corregir» lleva al teclado). */
  const mirar = (p: ProductoConteo, sumando = false) => {
    const v = valores[p.id] ?? VACIO
    const pend = pendienteDe(v, p)
    abrir(p, sumando && pend !== 'paquete')      // sobre un número en duda no se suma: primero se contesta
    if (pend === 'paquete' || (pend === 'fuera' && !sumando)) setPregunta({ tipo: pend, producto: p, valor: v })
  }
  const siguiente = (desde: string) => {
    const i = lugar.productos.findIndex(p => p.id === desde)
    const prox = lugar.productos.slice(i + 1).find(p => !resuelto(valores[p.id])) ?? lugar.productos[i + 1]
    if (prox) abrir(prox); else setTeclado(null)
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
  const elegir = (p: ProductoConteo) => { mirar(p); cerrarBusqueda(); setSaltar(n => n + 1) }
  const hayBusqueda = buscando && buscado.trim() !== ''
  const resultados = hayBusqueda ? buscarEnLugar(lugar, buscado) : lugar.productos
  const enOtros = hayBusqueda ? buscarEnOtros(catalogo, lugar.id, buscado) : []

  const fijar = (p: ProductoConteo, v: ValorLinea) => {
    setValores(prev => ({ ...prev, [p.id]: v }))
    setTocados(prev => (prev.has(p.id) ? prev : new Set(prev).add(p.id)))
  }

  /** 302: «No hay (0)» o «No está en este lugar» de un toque, desde la fila o desde la lista de lo que falta. */
  const responderAca = (id: string, v: ValorLinea) => {
    const p = lugar.productos.find(x => x.id === id)
    if (!p) return
    setPorGuardar(null)
    setPregunta(null)
    if (id === activo) setTeclado(alAbrir(p, v))
    // no pasa al siguiente ni desplaza la lista: el dedo sigue sobre el mismo producto (un doble toque no contesta otro)
    if (v.cantidad === null || preguntando) { fijar(p, conNuevoValor(valores[id] ?? VACIO, v)); return }
    revisar(p, conNuevoValor(valores[id] ?? VACIO, v), () => {})
  }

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
   * Le pregunta a la base, sin frenar a nadie, si ese número es muy distinto a la vez pasada. Una vez por número; sin señal no
   * queda como preguntado. Si contesta que sí, la fila lo dice. Si para entonces se salió del lugar, queda en el borrador.
   */
  const consultar = (p: ProductoConteo, v: ValorLinea) => {
    const cantidad = v.cantidad
    if (sinPistas || cantidad === null || v.fuera_confirmado || pendienteDe(v, p) !== null || preguntado.current.get(p.id)?.cantidad === cantidad) return
    const c: Consulta = { lugar: lugar.id, fecha, producto: p.id, cantidad, respuesta: fuente.vezPasada(lugar.id, p.id, cantidad).catch(() => ({ ok: false as const })) }
    consultas.current.add(c)
    void c.respuesta.then(() => { consultas.current.delete(c) })
    atender(c)
  }
  /** Espera la respuesta de una consulta. Solo vale la del ÚLTIMO número que se preguntó de ese producto: una vieja no pisa a la nueva. */
  const atender = (c: Consulta) => {
    preguntado.current.set(c.producto, c)
    let tope = 0
    const demasiado = new Promise<void>(ya => { tope = window.setTimeout(ya, fuente.esperaVezMs ?? 2500) })
    const llego = c.respuesta.then(r => {
      const fuera = r.ok && r.data.fuera
      if (!abierta.current) { if (fuera) marcarDistintoEnBorrador(fuente.modo, fuente.local, c.lugar, c.fecha, c.producto, c.cantidad); return }
      const ultima = preguntado.current.get(c.producto)
      if (!r.ok) { if (ultima === c) preguntado.current.delete(c.producto); return }      // sin señal: ese número se puede volver a preguntar
      if (fuera && ultima?.cantidad === c.cantidad) setDistintos(ds => ({ ...ds, [c.producto]: { cantidad: c.cantidad, fecha: r.data.fecha, vez: r.data.cantidad } }))
    })
    // «Guardar» la espera hasta el tope; si contesta después, la marca llega igual mientras siga en el lugar
    const espera: Promise<void> = Promise.race([llego, demasiado]).then(() => { window.clearTimeout(tope); enVuelo.current.delete(espera) })
    enVuelo.current.add(espera)
  }
  // Se volvió a entrar antes de que la base contestara: se retoman las consultas de lo tecleado acá que sigue siendo ese número
  const retomar = useRef(() => {})
  useEffect(() => { retomar.current = () => {
    if (sinPistas) return
    for (const c of consultas.current) if (c.lugar === lugar.id && c.fecha === fecha && tocados.has(c.producto) && valores[c.producto]?.cantidad === c.cantidad) atender(c)
  } })
  useEffect(() => { retomar.current() }, [])

  /**
   * Revisa una línea recién tecleada: «¿Son gramos?» (lo sabe el aparato) se pregunta ya; «muy distinto» se consulta de fondo y
   * se pasa al siguiente en el momento, haya señal o no.
   */
  const revisar = (p: ProductoConteo, v: ValorLinea, alPasar: () => void = () => siguiente(p.id)) => {
    fijar(p, v)
    const pend = pendienteDe(v, p)
    if (pend) { setPregunta({ tipo: pend, producto: p, valor: v }); return }
    setPregunta(null)
    consultar(p, v)
    alPasar()
  }

  /** Una tecla o una fracción: cambia lo que se escribe y deja anotado el número que se ve. */
  const escribir = (p: ProductoConteo, t: Tecleo) => {
    setTeclado(t)
    if (t.tecleado) fijar(p, numeroQueSeVe(t, p))
  }

  const listo = () => {
    if (!producto) return
    const v = valores[producto.id] ?? VACIO
    // Sin teclear nada no cambia ni marca lo anotado: pasa al siguiente. Se revisa si se tecleó, si le falta una respuesta
    // («¿Son gramos?», muy distinto…) o si es un reconteo pedido (ahí es la confirmación: cuenta como tocado y se manda).
    const revisa = teclado?.tecleado || lugar.envio?.reconteo || pendienteDe(v, producto) !== null
    if (revisa && resuelto(v)) revisar(producto, v); else siguiente(producto.id)
  }

  /**
   * B2 · «Guardar y seguir»: manda SOLO lo tocado acá como parcial (la base lo fusiona con lo ya guardado: 267) y pasa al
   * siguiente lugar. Sin nada tocado, solo pasa. El reconteo de un aprobado no sale a medias (256): queda en el aparato
   * y se manda completo con «Terminar conteo».
   */
  async function guardarLugar(aMedias: boolean) {
    const irA = proximo?.id ?? null
    // 302: con el lugar empezado y productos sin respuesta, primero se pide elegir uno por uno. Un lugar sin nada, solo pasa.
    if (!aMedias && faltan.length > 0 && faltan.length < lugar.productos.length) { setAviso(null); setPreguntando(new Set(faltan.map(p => p.id))); return }
    if (reconteoDeAprobado) {
      if (sinGuardar) { setAviso({ texto: `Un reconteo se manda completo y este navegador no guarda lo tecleado: no cierres la app hasta «${conCierre ? REVISAR_Y_CERRAR : 'Terminar conteo'}».`, productos: [] }); return }
      await onGuardar(null, irA, irA || aCerrar ? undefined : conCierre ? RECONTEO_A_MEDIAS.replace('Terminar conteo', REVISAR_Y_CERRAR) : RECONTEO_A_MEDIAS)
      return
    }
    const soloTocados = Object.fromEntries(Object.entries(valores).filter(([k, v]) => tocados.has(k) && resuelto(v)))
    const pend = lugar.productos.filter(p => pendienteDe(valores[p.id] ?? VACIO, p) !== null)
    if (pend.length > 0) {
      setAviso({ texto: `Hay ${pend.length === 1 ? 'un número' : `${pend.length} números`} para revisar: corregilo o confirmalo.`, productos: pend.map(p => p.id) })
      setPreguntando(null)
      mirar(pend[0]); setSaltar(n => n + 1)
      return
    }
    if (Object.keys(soloTocados).length === 0) { await onGuardar(null, irA); return }
    const r = armarEnvio({ id: nuevoId(), lugar, empleado_id: empleado, tipo: 'parcial', valores: soloTocados, enviado_en: ahora().toISOString() })
    if (!r.ok) { setAviso({ texto: r.texto, productos: r.productos }); return }
    setEnviando(true)
    const quedo = await onGuardar({ id: r.envio.id, modo: fuente.modo, local: fuente.local, area: catalogo.area, fecha_catalogo: fecha,
      envio: r.envio, creado_en: new Date().toISOString(), intentos: 0, estado: 'pendiente' }, irA)
    if (!quedo) { setEnviando(false); setAviso({ texto: NO_SE_GUARDO_EN_APARATO, productos: [] }) }
  }

  /**
   * «Guardar y seguir» con algo tecleado sin «Listo»: pasa por las mismas preguntas que «Listo» y después guarda; si aparece
   * una, se queda en el lugar para responderla. Acá sí se esperan las respuestas de «muy distinto» que faltan (cada una,
   * hasta `esperaVezMs` desde que se preguntó): lo que no contestó a tiempo lo revisa el envío.
   */
  function guardarYSeguir(aMedias = false) {
    if (porGuardar) return
    const v = producto && teclado?.tecleado && !pregunta && !preguntando ? valores[producto.id] : undefined
    if (producto && v && v.cantidad !== null) {
      setAviso(null)
      const pend = pendienteDe(v, producto)
      if (pend) { setPregunta({ tipo: pend, producto, valor: v }); return }
      consultar(producto, v)
    }
    if (enVuelo.current.size === 0) { void guardarLugar(aMedias); return }
    const espera = { aMedias, listo: false }
    setPorGuardar(espera)
    void Promise.all(enVuelo.current).then(() => setPorGuardar(g => (g === espera ? { ...espera, listo: true } : g)))
  }
  // ya contestó (o no va a contestar): se guarda con lo que la pantalla sabe AHORA, no con lo que sabía al tocar «Guardar»
  const guardarYa = useRef(() => {})
  useEffect(() => { guardarYa.current = () => { if (porGuardar?.listo) { setPorGuardar(null); void guardarLugar(porGuardar.aMedias) } } })
  useEffect(() => { if (porGuardar?.listo) void Promise.resolve().then(() => guardarYa.current()) }, [porGuardar])

  const marcados = new Set(aviso?.productos ?? [])
  const deLaPregunta = pregunta ? distintos[pregunta.producto.id] : undefined
  const vez = pregunta && esDistinto(pregunta.valor, deLaPregunta) ? deLaPregunta : undefined
  // empezado y con productos sin responder: se puede guardar a medias desde acá, sin pasar por la lista de los que faltan
  const aMedias = faltan.length > 0 && faltan.length < lugar.productos.length
  if (preguntando) {
    const seguir = proximo ? `Guardar y seguir → ${proximo.nombre}` : aCerrar ? 'Guardar y volver a Cerrar conteo' : 'Guardar y volver a Lugares'
    return (
      <section className="cnt-paso" data-testid="pantalla-responder" data-apurado={apurado || undefined} {...toques}>
        <header className="cnt-encabezado">
          <button type="button" className="cnt-link" onClick={() => setPreguntando(null)}>‹ {lugar.nombre}</button>
        </header>
        <SinResponder lugar={lugar.nombre} productos={lugar.productos.filter(p => preguntando.has(p.id))} valores={valores}
          onResponder={responderAca} onNumero={id => { const p = lugar.productos.find(x => x.id === id); setPreguntando(null); if (p) { abrir(p); setSaltar(n => n + 1) } }} />
        {aviso && <Aviso tipo="atencion" titulo={aviso.texto} />}
        <div className="cnt-pie cnt-terminar cnt-pie-fijo" data-testid="pie-responder">
          {faltan.length > 0 && <CuantosFaltan n={faltan.length} />}
          {faltan.length === 0
            ? <button type="button" className="cnt-accion primaria" disabled={enviando || revisando} data-testid="guardar-seguir" onClick={() => guardarYSeguir()}>{seguir}</button>
            : <button type="button" className="cnt-accion" disabled={enviando || revisando} data-testid="guardar-a-medias" onClick={() => guardarYSeguir(true)}>Todavía no terminé: guardar a medias</button>}
          <button type="button" className="cnt-accion texto" onClick={() => setPreguntando(null)}>Volver al lugar</button>
        </div>
      </section>
    )
  }
  return (
    <section className={`cnt-paso cnt-lugar-pantalla${alLado ? ' cnt-al-lado' : ''}`} data-testid="pantalla-lugar" data-apurado={apurado || undefined} {...toques}
      style={{ paddingBottom: buscando || alLado ? '1rem' : altoHoja, ['--cnt-hoja-alto' as string]: `${altoHoja}px` } as CSSProperties}>
      <div className="cnt-lugar-lista">
      <header className="cnt-encabezado">
        <button type="button" className="cnt-link" onClick={onVolver}>‹ {aCerrar ? 'Cerrar conteo' : 'Lugares'}</button>
        <div>
          <div className="cnt-area">{lugar.nombre}</div>
          <div className="cnt-fecha">{NOMBRE_AREA[catalogo.area]} · {fechaLarga(fecha)}</div>
        </div>
      </header>
      {sinGuardar && <Aviso tipo="atencion" titulo="Este navegador no guarda lo tecleado.">Si se cierra, se pierde: enviá apenas termines.</Aviso>}
      {reconteoDeAprobado && (
        <Aviso tipo="atencion" titulo="Reconteo: se manda completo.">
          Contá todos los productos; sale con «{conCierre ? REVISAR_Y_CERRAR : 'Terminar conteo'}» en Lugares. Hasta entonces sigue valiendo el conteo aprobado.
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
          <button type="button" className="cnt-buscar-abrir" onClick={() => { setPorGuardar(null); setBuscando(true) }}>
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
          const pend = p.id === activo && teclado?.tecleado && !pregunta ? null : pendienteDe(v, p)   // mientras teclea, todavía no
          return (
            <li key={p.id} className="cnt-producto-fila" data-testid={`renglon-${p.id}`} ref={el => { if (el) filas.current.set(p.id, el); else filas.current.delete(p.id) }}>
              <button type="button" data-testid={`prod-${p.id}`}
                className={`cnt-producto${p.id === activo ? ' activo' : ''}${pend ? ' revisar' : ''}${marcados.has(p.id) ? ' marcado' : ''}`}
                onClick={() => { if (buscando) elegir(p); else mirar(p) }}>
                <span className="cnt-producto-nombre">{p.nombre}</span>
                <span className="cnt-producto-valor" data-testid={`valor-${p.id}`}>{valorTexto(v)} <small>{v.no_esta ? '· cambiar' : unidadTexto(p)}</small></span>
                {pend && <span className="cnt-revisar">{pend === 'fuera' ? 'Muy distinto: mirar' : 'Revisar'}</span>}
              </button>
              {puedeSumar && !buscando && v.cantidad !== null && (
                <button type="button" className="cnt-sumar" data-testid={`sumar-${p.id}`} aria-label={`Sumar a ${p.nombre}`}
                  onClick={() => mirar(p, true)}>+</button>
              )}
              {aceptaNoEsta && !buscando && (v.cantidad === null || v.cantidad === 0) && (
                <span className="cnt-salidas">
                  <Salidas p={p} lugar={lugar.nombre} valor={v} onAbrir={() => setPorGuardar(null)} onResponder={responderAca} />
                </span>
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

      </div>
      {/* Hoja fija abajo (fix celular): teclado, preguntas y «Guardar y seguir» siempre a la vista. La lista
          lleva abajo el espacio que tapa la hoja y el producto activo se desplaza a la vista. En la tablet horizontal
          (`cnt-al-lado`) va a la derecha de la lista y no tapa nada. */}
      <div className="cnt-hoja" ref={hojaRef} data-testid="hoja-conteo" hidden={buscando}>
        <div className="cnt-hoja-cuerpo">
          {/* alto fijo lado a lado: con cualquier producto, pregunta o modo, los botones quedan en el mismo píxel */}
          <div className="cnt-hoja-medio">
          {pregunta && pregunta.tipo !== 'fuera' && (
            <PreguntaUnidad tipo={pregunta.tipo} p={pregunta.producto} valor={pregunta.valor} onValor={v => revisar(pregunta.producto, v)} onCorregir={() => abrir(pregunta.producto)} />
          )}
          {pregunta?.tipo === 'fuera' && (
            <div className="cnt-pregunta" role="dialog" aria-label="Muy distinto">
              <p><strong>Muy distinto a la vez pasada.</strong> Anotaste {numeroTexto(pregunta.valor.cantidad)} {pregunta.producto.unidad} de {pregunta.producto.nombre}.</p>
              {vez && vez.vez !== null
                  ? <p data-testid="vez-pasada">La vez pasada{vez.fecha ? ` (${fechaLarga(vez.fecha)})` : ''}: <strong>{numeroTexto(vez.vez)} {pregunta.producto.unidad}</strong></p>
                  : null}
              <div className="cnt-pie">
                <button type="button" className="cnt-accion" onClick={() => abrir(pregunta.producto)}>Corregir</button>
                <button type="button" className="cnt-accion primaria" onClick={() => {
                  fijar(pregunta.producto, { ...pregunta.valor, fuera_confirmado: true }); setPregunta(null); siguiente(pregunta.producto.id)
                }}>Sí, son {numeroTexto(pregunta.valor.cantidad)}</button>
              </div>
            </div>
          )}

          {enTeclado && teclado && (
            <div className="cnt-teclado-caja" data-testid="teclado-caja" aria-busy={revisando}>
              <div className={`cnt-teclado-cabeza${teclado.sumando ? ' sumando' : ''}`}>
              <div className="cnt-teclado-titulo">
                <div className="cnt-teclado-producto">{enTeclado.nombre}{teclado.sumando && ' · sumar'}</div>
                <span className="cnt-teclado-estado" role="status">{revisando ? 'Revisando…' : apurado ? 'Muy rápido: tecleá de nuevo' : ''}</span>
              </div>
              {teclado.sumando && (
                <p className="cnt-suma" data-testid="suma-vista" aria-live="polite">
                  {valorTexto(teclado.antes)} + {teclado.tecleado ? valorTexto(tecleadoEnPaquetes(teclado, enTeclado)).replace('—', '…') : '…'} = <strong>
                    {valorTexto(numeroQueSeVe(teclado, enTeclado))}</strong> <small>{enTeclado.unidad}</small>
                </p>
              )}
              </div>
              <Teclado {...vistaTeclado(teclado, enTeclado)} intacto={teclado.cargado && (!teclado.tecleado || (!!teclado.pesado && teclado.fraccion === null)) && !revisando}
                onMedida={m => {
                  if (teclado.tecleado && teclado.medida === null) consultar(enTeclado, valores[enTeclado.id] ?? VACIO)      // lo que ya estaba tecleado queda anotado: se pregunta igual que al irse sin «Listo»
                  escribir(enTeclado, conMedida(teclado, enTeclado, m))
                }}
                onTecla={k => escribir(enTeclado, conTecla(teclado, k))} onFraccion={f => escribir(enTeclado, conFraccion(teclado, f))}
                // A2: sumando, «No hay (0)» dejaría el producto en 0 (no suma nada): no se ofrece
                onNoHay={teclado.sumando ? undefined : () => { setTeclado(alAbrir(enTeclado, NO_HAY)); revisar(enTeclado, conNuevoValor(valores[enTeclado.id] ?? VACIO, NO_HAY)) }}
                onVaciar={() => { setTeclado(alAbrir(enTeclado, VACIO)); fijar(enTeclado, VACIO) }}
                onListo={listo} />
              {/* lado a lado, las dos salidas van acá y no en la fila: así nunca aparecen debajo del dedo que la tocó */}
              {alLado && aceptaNoEsta && (
                <NoEsta key={enTeclado.id} p={enTeclado} lugar={lugar.nombre} puesto={valores[enTeclado.id]?.no_esta === true} className="cnt-accion cnt-no-esta" testid="no-esta-teclado"
                  disabled={teclado.sumando || (valores[enTeclado.id]?.cantidad ?? 0) > 0} onAbrir={() => setPorGuardar(null)} onSi={() => responderAca(enTeclado.id, NO_ESTA)} />
              )}
            </div>
          )}

          </div>
          {aviso && <div className="cnt-hoja-aviso"><Aviso tipo="atencion" titulo={aviso.texto} /></div>}
          <div className="cnt-pie cnt-pie-guardar">
            {aMedias && <button type="button" className="cnt-accion cnt-a-medias" disabled={enviando || revisando} data-testid="guardar-a-medias-ya"
              onClick={() => guardarYSeguir(true)}>Guardar a medias <small>{faltan.length === 1 ? 'falta 1' : `faltan ${faltan.length}`}</small></button>}
            <button type="button" className="cnt-accion primaria cnt-guardar-seguir" disabled={enviando || revisando} data-testid="guardar-seguir"
              onClick={() => guardarYSeguir(aCerrar && !lugar.envio?.reconteo)}>
              {proximo ? `Guardar y seguir → ${proximo.nombre}` : aCerrar ? 'Guardar y volver a Cerrar conteo' : 'Guardar y volver a Lugares'}
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}
