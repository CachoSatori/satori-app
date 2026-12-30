// Inventario C2 · las pantallas del conteo, iguales en el aparato sin sesión y en la app con sesión:
//   área (Barra / Cocina) → quién cuenta → lugares con su estado → un lugar con sus productos en el orden de la
//   estantería y el teclado propio. 267 (dueño, 14-dic): dentro del lugar un solo botón, «Guardar y seguir → <siguiente>»
//   (guarda lo tecleado como parcial, que la base fusiona, y pasa al siguiente lugar); el cierre va afuera, en Lugares:
//   «Terminar conteo de <área>» con confirmación manda cada lugar como completo y deja el área terminada en el aparato.
//   302 (dueño, 21-dic): cada producto sin número ofrece «No hay (0)» y «No está en este lugar», y al guardar o terminar la
//   app lista los que faltan y pide elegir uno por uno. Solo si la base lo acepta (`acepta_no_esta` en el catálogo).
// Lo que cambia entre aparato y sesión entra por `FuenteConteo` (catálogo, «la vez pasada», enviar, cola).
// «Muy distinto a la vez pasada» lo decide el servidor (mig 247): con señal se pregunta al confirmar cada valor; sin
// señal, el envío sale y lo que el servidor devuelva «a confirmar» se pregunta acá arriba, sin perderse.
// Nunca stock, costo ni proveedor: el catálogo no los trae y esta pantalla no los pide.

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type SyntheticEvent } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import {
  NOMBRE_AREA, NO_ESTA, NO_HAY, VACIO, resuelto, respuestasDe, sinResponder, armarCierre, armarEnvio, conNuevoValor, contadosDe, estadoLugar, fechaLarga, numeroTexto,
  admiteFraccion, eranKilos, pendienteDe, textoEstado, valorDesde, valorTexto, valoresIniciales, buscarEnLugar, buscarEnOtros,
  candidatosAgregar, conProductoAgregado, unidadTexto, textoPaquete, lugarACiegas, marcaReconteo, porRecontar, listaCorta, listaY, nombresDe, type Recontar,
  type Area, type CatalogoConteo, type EstadoLugar, type LugarConteo, type Respuesta, type ProductoConteo, type ValorLinea,
} from './conteoLogica'
import {
  confirmarEnCola, dejarParaEncargado, descartar, encolarSeguro, esDeAntesDelPedido, vaciar,
  type AlmacenCola, type AvisoDescarte, type ItemCola, type ModoConteo, type ResultadoEnvio,
} from './colaConteo'
import {
  borrarBorrador, claveRecontar, guardarBorrador, leerBorrador, soltarBorrador, guardarCatalogo, guardarDescartes, guardarTerminada, hayStorage, leerBorradorVigente, leerCatalogo,
  leerDescartes, leerTerminada, borradorAnterior, borrarBorradorAnterior, traerBorradoresAdelantados,
} from './almacenAparato'
import { avisosSinLoPedido, loPedido, marcasSinLoPedido, olvidarLoPedido, sinLoPedido } from './loPedido'
import { gruposDe, textoTitulo, toca, totalDe } from './tocaLogica'
import { HoyNoSeCuentan, LugaresQueNoTocan, SobranConNumero } from './HoyNoToca'
import { QuedoAbierto, type Viejo } from './QuedoAbierto'
import { Teclado } from './Teclado'
import { alAbrir, conFraccion, conTecla, numeroQueSeVe, type Tecleo } from './tecleo'
import { useFrenoToques } from './frenoToques'
import type { Agregado, ProductoAgregable } from '../../../shared/api/invConteo'
import { CerrarConteo, EstadoCierreArea, NumerosQueNoEntraron, type FuenteCierre } from './CerrarConteo'
import { cerrado, noEntraron, sinMandar, type SinMandar } from './cierreLogica'
import { useCierre } from './useCierre'
import { useRespuestasDudas } from './useRespuestasDudas'
import { textoRespuesta, type Duda } from './dudasLogica'
import type { LugarParaContar } from './DudasConteo'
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
  /** Cuánto se espera la lista al abrir un lugar antes de abrirlo con la que hay (ms). */
  esperaListaMs?: number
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
  if (r.ok) { guardarCatalogo(fuente.modo, r.data); traerBorradoresAdelantados(fuente.modo, r.data); olvidarLoPedido(fuente.almacen, fuente.modo, r.data); return { catalogo: r.data, deGuardado: false, error: null } }
  if (r.red) {
    const g = leerCatalogo(fuente.modo, fuente.local, a)
    return g ? { catalogo: g, deGuardado: true, error: null }
      : { catalogo: null, deGuardado: false, error: 'Sin señal y sin una lista guardada en este aparato: conectate una vez para bajar la lista.' }
  }
  return { catalogo: null, deGuardado: false, error: r.error }
}

/** 339: más de este rato (ms) sin tocar la pantalla ya no es contar de corrido: si empezó otro conteo, se avisa antes de seguir. */
const QUIETA_MS = 60 * 60_000
/** 339: cada cuánto se mira eso solo, sin esperar un toque (ms). */
const MIRAR_QUIETA_MS = 15_000

export function ConteoFlujo({ fuente }: { fuente: FuenteConteo }) {
  const [area, setArea] = useState<Area | null>(fuente.areas.length === 1 ? fuente.areas[0] : null)
  const [catalogo, setCatalogo] = useState<CatalogoConteo | null>(null)
  const [deGuardado, setDeGuardado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [empleado, setEmpleado] = useState<string | null>(null)
  const [lugarId, setLugarId] = useState<string | null>(null)
  /** 302: al entrar desde «Terminar conteo» a poner un número, el producto que se abre. */
  const [abrirEn, setAbrirEn] = useState<string | null>(null)
  /** 323: el lugar abierto es un reconteo a ciegas. Es la foto del momento de entrar: si el pedido cambia mientras cuenta, lo tecleado no se mueve. */
  const [recontar, setRecontar] = useState<Recontar | null>(null)
  const [cola, setCola] = useState<ItemCola[]>(() => fuente.almacen.leer())
  const [mensaje, setMensaje] = useState<{ tipo: 'hecho' | 'atencion' | 'error'; texto: string } | null>(null)
  /** B3: confirmación de «Terminar conteo» abierta, y lo que la frena (números para revisar). */
  const [confirmando, setConfirmando] = useState(false)
  const [frenoTerminar, setFrenoTerminar] = useState<string[]>([])
  const [, setTick] = useState(0)
  // 307: el cierre del jefe. `cerrando`: la pantalla «Cerrar conteo» está abierta.
  const { dato: verCierre, fresco: cierreFresco, leer: leerCierre, poner: ponerCierre } = useCierre(fuente.cierre, area, fuente.local)
  const [cerrando, setCerrando] = useState<string | null>(null)   // la fecha que se está cerrando
  // 314: lo que el jefe contesta a las dudas. Sale solo aunque ya se haya cerrado o cambiado de pantalla.
  const respuestas = useRespuestasDudas(fuente.cierre?.dudaResponder, fuente.local, fuente.cadaMs)
  /** 314: los números muy distintos que el jefe ya marcó «está bien» al cerrar. Se borran al cerrar o al cambiar de persona. */
  const [marcas, setMarcas] = useState<ReadonlySet<string>>(() => new Set())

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
  const [recientes, setRecientes] = useState<{ lugar: string; fecha: string; lineas: Respuesta[]; salio: number; pedido?: string }[]>([])
  const turno = useRef(0)
  /** 323: lo que salió de este aparato sin ser un reconteo. Si después el lugar lo pide, la tarjeta dice que eso era de antes. */
  const [mandadas, setMandadas] = useState<{ lugar: string; fecha: string; productos: string[] }[]>([])
  // 323: la lista se vuelve a leer seguido: una respuesta que llega tarde (o de la otra área) no pisa a una más nueva
  const pedida = useRef(0), aplicada = useRef(0), areaDeAhora = useRef<Area | null>(null)
  /** Se abrió un lugar sin poder comprobar si pidieron volver a contarlo. */
  const [sinComprobar, setSinComprobar] = useState(false)
  const [porAbrir, setPorAbrir] = useState<{ id: string; producto: string | null; r: Recontar | null; listo: boolean } | null>(null)

  const aplicar = useCallback((r: Leido, desde?: number) => {
    if (r.catalogo) {
      if (!r.deGuardado && desde !== undefined) setRecientes(rs => (rs.some(x => x.salio <= desde) ? rs.filter(x => x.salio > desde) : rs))
      // 323: de lo que mandaron a recontar, la pantalla se olvida igual que el aparato (`leido`)
      const c = r.catalogo
      setDescartes(ds => { const q = avisosSinLoPedido(ds, c); if (JSON.stringify(q) === JSON.stringify(ds)) return ds; guardarDescartes(fuente.modo, q); return q })
      setMarcas(ms => marcasSinLoPedido(ms, c)); leerCola()
      setCatalogo(antes => (JSON.stringify(antes) === JSON.stringify(c) ? antes : c)); setDeGuardado(r.deGuardado); setError(null)
      if (!r.deGuardado) setSinComprobar(false)
    } else if (r.error) setError(r.error)
  }, [fuente.modo, leerCola])
  const cargar = useCallback(async (a: Area, silencioso = false) => {
    const desde = turno.current, n = ++pedida.current
    const res = await fuente.catalogo(a)
    if (n < aplicada.current || areaDeAhora.current !== a) return
    aplicada.current = n
    const r = leido(fuente, a, res)
    if (!r.catalogo && !res.ok && silencioso) setSinComprobar(true)
    aplicar(silencioso ? { ...r, error: null } : r, desde)
  }, [fuente, aplicar])

  useEffect(() => {
    areaDeAhora.current = area
    if (area) void Promise.resolve().then(() => cargar(area))
    return () => { areaDeAhora.current = null }
  }, [area, cargar])

  const mandarCola = useCallback(async () => {
    const antes = fuente.almacen.leer().filter(i => i.estado === 'pendiente')
    const res = await vaciar(fuente.almacen, fuente.enviar, async item => {
      const r = await fuente.catalogo(item.area, item.local)       // la lista del local DEL ENVÍO
      if (!r.ok) return r.red ? 'red' : undefined
      if (r.data.local !== item.local) return undefined
      guardarCatalogo(fuente.modo, r.data); traerBorradoresAdelantados(fuente.modo, r.data); olvidarLoPedido(fuente.almacen, fuente.modo, r.data)
      return r.data.lugares.find(l => l.id === item.envio.lugar_id)
    }, fuente.ahora)
    sumarDescartes(res.descartes)
    const ahora = new Map(fuente.almacen.leer().map(i => [i.id, i.estado]))
    // lo que la base no guardó (había algo más nuevo) no se sigue mostrando como «en camino»
    const noGuardado = (id: string, p: string) => res.descartes.some(d => d.id === id && d.productos.some(x => x.producto_id === p))
    const salieron = antes.filter(i => !ahora.has(i.id))
      .map(i => ({ lugar: i.envio.lugar_id, fecha: i.fecha_catalogo, lineas: respuestasDe(i.envio).filter(l => !noGuardado(i.id, l.producto_id)), salio: ++turno.current,
        ...(i.envio.reconteo && 'pedido' in i.envio.reconteo ? { pedido: i.envio.reconteo.pedido } : {}) }))
    if (salieron.length > 0) setRecientes(rs => [...rs, ...salieron])
    const sueltas = salieron.filter(x => !x.pedido)
    if (sueltas.length > 0) setMandadas(ms => [...ms, ...sueltas.map(x => ({ lugar: x.lugar, fecha: x.fecha, productos: x.lineas.map(l => l.producto_id) }))])
    leerCola()
    if (res.enviados > 0) {
      void leerCierre()                          // 307: un envío con el área cerrada la reabre
      if (area) await cargar(area, true)
      if (res.quedan === 0) setMensaje(m => (m?.tipo === 'atencion' ? { tipo: 'hecho', texto: 'Volvió la señal: se envió lo que estaba guardado.' } : m))
    }
    if (res.rechazados > 0 && res.quedan === 0) setMensaje(m => (m?.tipo === 'atencion' ? null : m))      // «sale solo cuando vuelva la señal» ya no es cierto
    if (res.enviados === 0 && res.rechazados > 0 && area) await cargar(area, true)      // 323: la base dijo que no: algo cambió allá
    return res
  }, [fuente, leerCola, area, cargar, sumarDescartes, leerCierre])

  // la cola sale sola: al entrar, al volver la señal y cada tanto
  const mandarRef = useRef(mandarCola)
  const refrescarRef = useRef(() => {})
  const enLista = useRef(false)
  useEffect(() => {
    mandarRef.current = mandarCola
    refrescarRef.current = () => { if (area) void cargar(area, true) }
    enLista.current = !!catalogo && !lugarId && !cerrando && !confirmando && !porAbrir
  })
  useEffect(() => {
    // 323: con la lista a la vista (o al volver a la app) también se vuelve a leer: pudieron pedir un reconteo
    const ir = async (leer: boolean) => { const r = await mandarRef.current(); if (leer && r.enviados + r.rechazados === 0) refrescarRef.current() }
    const cadaTanto = () => { void ir(enLista.current && document.visibilityState !== 'hidden') }
    const volvio = () => { if (document.visibilityState !== 'hidden') void ir(true) }
    void ir(false)
    window.addEventListener('online', volvio)
    document.addEventListener('visibilitychange', volvio)
    const cada = fuente.cadaMs ?? 30_000
    const t = cada > 0 ? window.setInterval(cadaTanto, cada) : undefined
    return () => { window.removeEventListener('online', volvio); document.removeEventListener('visibilitychange', volvio); if (t) window.clearInterval(t) }
  }, [fuente.cadaMs])

  // «Barra | Cocina» arriba (14-dic): pasar de un área a la otra sin volver al inicio. Quien cuenta queda elegido (los
  // nombres son del local, no del área) y lo tecleado de cada lugar sigue en su borrador.
  const irArea = useCallback((a: Area) => {
    if (a === area) return
    setCatalogo(null); setError(null); setPorAbrir(null); setLugarId(null); setMensaje(null); setCerrando(null); setArea(a)
  }, [area])

  // 302 · ronda 3: el freno de toques también entre pantallas (elegir quién cuenta, lugares, «Terminar conteo» y su lista,
  // volver de un lugar): el segundo toque de un doble toque no abre un lugar ni contesta lo que apareció bajo el dedo.
  const [viejo, setViejo] = useState<Viejo | null>(null)      // 339: lo abierto es de un conteo anterior: tapa la pantalla
  const { toques: toquesPantalla } = useFrenoToques({
    revisando: false, producto: null,
    forma: viejo ? 'viejo' : !area ? 'area' : !catalogo ? `cargando:${area}` : !empleado ? `quien:${area}` : porAbrir ? `abriendo:${porAbrir.id}` : lugarId ? `lugar:${lugarId}` : cerrando ? 'cerrar' : confirmando ? 'terminar' : `lugares:${area}`,
  })

  const pendientes = cola.filter(i => i.estado === 'pendiente')
  const rechazados = cola.filter(i => i.estado === 'rechazado')
  const porConfirmar = cola.filter(i => i.estado === 'confirmar')
  // 323: el número se muestra solo con la lista de su área a la vista: de otra, no se sabe si lo mandaron a recontar
  const aConfirmar = porConfirmar.filter(i => i.area === catalogo?.area && i.local === catalogo.local)
  const enOtraArea = [...new Set(porConfirmar.filter(i => !aConfirmar.includes(i)).map(i => NOMBRE_AREA[i.area]))]
  const lugar = catalogo?.lugares.find(l => l.id === lugarId) ?? null
  const nombreEmpleado = catalogo?.empleados.find(e => e.id === empleado)?.nombre ?? null
  const terminada = !!catalogo && leerTerminada(fuente.modo, catalogo.local, catalogo.area, catalogo.fecha_conteo)
  // 307: donde hay cierre del jefe, lo que traba el área es el CIERRE (de la base, para todos los aparatos), no «terminada»
  // (solo de este aparato): hasta que el jefe cierre, se puede entrar a lo que falta.
  // 339: sin señal y ya en otro conteo, lo que se sabía del cierre es del anterior: este todavía no lo cerró nadie que sepamos
  const cierre = !verCierre?.disponible || !catalogo ? null : verCierre.fecha === catalogo.fecha_conteo ? verCierre
    : deGuardado && verCierre.fecha < catalogo.fecha_conteo ? { ...verCierre, fecha: catalogo.fecha_conteo, cierre: null, anterior: null } : null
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
    ...(soloCola ? [] : recientes.filter(r => r.lugar === l && r.fecha === fecha && !r.pedido).map(r => r.lineas)),
    // 323: lo que contesta un pedido no es una corrección del lugar: sale aparte y la base lo suma cuando está todo
    ...cola.filter(i => i.envio.lugar_id === l && i.fecha_catalogo === fecha && i.local === catalogo?.local && !(i.envio.reconteo && (soloCola || 'pedido' in i.envio.reconteo))
      && (soloCola ? i.estado === 'pendiente' : i.estado !== 'rechazado')).map(i => respuestasDe(i.envio)),
  ].map(rs => { const p = loPedido(catalogo?.lugares.find(x => x.id === l)); return p.size > 0 ? rs.filter(r => !p.has(r.producto_id)) : rs })
  const borradorDe = (l: LugarConteo) => (catalogo ? leerBorradorVigente(fuente.modo, catalogo.local, l, catalogo.fecha_conteo) : null)
  // 254: aprobado y sin reconteo pedido = cerrado (la base rechazaría un envío nuevo). B3: área terminada en este
  // aparato = solo se entra a lo que el encargado mandó a volver a contar.
  // 302 · ronda 3: también a un lugar que en la base quedó a medias (un reconteo que se mandó por partes, o un producto que
  // gerencia dejó en el lugar): si no, la tablet terminada lo dejaba trabado en «Guardado (5 de 5)» sin «Terminar conteo».
  // Con una base sin la 302, «Sí, terminé» deja lugares con productos sin dato a propósito (B3): esos siguen cerrados.
  const reabierto = (l: LugarConteo) => !!l.envio?.reconteo || (catalogo?.acepta_no_esta === true && l.envio?.tipo === 'parcial')
  /** 323: lo que falta recontar de ese lugar (null: no hay pedido, o la base no tiene la 323). */
  const faltaRecontar = (l: LugarConteo): string[] | null => {
    const id = l.envio?.pedido?.id
    if (!id) return null
    const suyos = [...recientes.filter(r => r.pedido === id).map(r => r.lineas),
      ...cola.filter(i => i.estado !== 'rechazado' && i.envio.reconteo && 'pedido' in i.envio.reconteo && i.envio.reconteo.pedido === id).map(i => respuestasDe(i.envio))]
    return porRecontar(l, new Set(suyos.flat().map(r => r.producto_id)))
  }
  const abrirLugar = (l: LugarConteo | null, producto: string | null = null, r: Recontar | null = null) => {
    const falta = l && !r ? faltaRecontar(l) : null
    setRecontar(r ?? (falta ? { pedido: l!.envio!.pedido!.id, productos: falta } : null))
    setAbrirEn(producto); setLugarId(l?.id ?? null)
  }
  /** 323: antes de abrir un lugar se lee la lista: si pidieron recontarlo, no se puede ver ni un instante el número anterior. Sin señal, o si tarda,
   *  se abre con lo que hay y se dice. */
  const irALugar = async (id: string, producto: string | null = null, r: Recontar | null = null) => {
    if (!area) return
    setLugarId(null); setPorAbrir({ id, producto, r, listo: false })
    let tarde = 0
    const espera = new Promise<boolean>(listo => { tarde = window.setTimeout(() => listo(true), fuente.esperaListaMs ?? 2500) })
    const tardo = await Promise.race([cargar(area, true).then(() => false), espera])
    window.clearTimeout(tarde)
    if (tardo) setSinComprobar(true)
    setPorAbrir(p => (p && p.id === id ? { ...p, listo: true } : p))
  }
  /**
   * 339: la lista en pantalla es de un conteo anterior y hace más de una hora que nadie toca. Lo que se anotara o se mandara desde ahí se mezclaría con
   * el de hoy: se tapa la pantalla (que se desmonta: nada queda a medias) hasta tocar «Contar el de hoy». Lo no guardado sigue en el borrador de su
   * fecha. Contando de corrido no aparece, tampoco al pasar la medianoche.
   */
  const ultimoToque = useRef(0), nacioAntes = useRef(false)
  const deHoySiVencio = (): CatalogoConteo | null => {
    if (!catalogo || Date.now() - ultimoToque.current <= QUIETA_MS) return null
    const hoy = leerCatalogo(fuente.modo, catalogo.local, catalogo.area)
    return hoy && hoy.fecha_conteo > catalogo.fecha_conteo ? hoy : null
  }
  const taparSiEsViejo = (): boolean => {
    const hoy = viejo ? null : deHoySiVencio()
    if (!hoy || !catalogo) return false
    if (!lugar && !confirmando && !cerrando) { aplicar({ catalogo: hoy, deGuardado: true, error: null }); void cargar(catalogo.area, true); return true }      // en Lugares no hay nada a medio contestar: pasa sola, y no se entra con la de antes
    const partes = lugar ? [lugar.id, ...(recontar?.pedido ? [claveRecontar(lugar.id, recontar.pedido)] : [])] : catalogo.lugares.map(l => l.id)
    setViejo({ lugar: lugar ? { id: lugar.id, nombre: lugar.nombre } : null, pantalla: cerrando ? 'Cerrar conteo' : 'Terminar conteo', fecha: catalogo.fecha_conteo,
      sinGuardar: partes.some(x => leerBorrador(fuente.modo, catalogo.local, x, catalogo.fecha_conteo) !== null) })
    return true
  }
  /** Por si el reloj de la app venía dormido: el toque o la tecla que llega antes que el aviso lo muestra, y no hace nada más. */
  const tragar = (e: SyntheticEvent): boolean => {
    if (!taparSiEsViejo()) { ultimoToque.current = Date.now(); return false }
    e.preventDefault(); e.stopPropagation()
    return true
  }
  const toquesDeHoy: typeof toquesPantalla & Record<'onKeyDownCapture' | 'onChangeCapture', (e: SyntheticEvent) => void> = {
    onPointerDownCapture: e => { nacioAntes.current = tragar(e); if (!nacioAntes.current) toquesPantalla.onPointerDownCapture(e) },
    onPointerCancelCapture: () => { nacioAntes.current = false; toquesPantalla.onPointerCancelCapture() },
    onClickCapture: e => {      // el dedo bajó en la pantalla de antes: al soltarlo no contesta el aviso
      if (nacioAntes.current) { nacioAntes.current = false; e.preventDefault(); e.stopPropagation() } else if (!tragar(e)) toquesPantalla.onClickCapture(e)
    },
    onKeyDownCapture: tragar, onChangeCapture: tragar,
  }
  const taparRef = useRef(taparSiEsViejo), fechaRef = useRef<() => string>(() => '')
  useEffect(() => { taparRef.current = taparSiEsViejo; fechaRef.current = () => (deHoySiVencio() ?? catalogo)?.fecha_conteo ?? '' })
  /** Todo envío nuevo entra a la cola por acá: uno armado con una lista vencida no sale con hora de hoy, venga de donde venga (una revisión que termina
   *  cuando la tablet se despierta, por ejemplo, no trae ningún toque). No se pierde: el borrador se borra solo si entró. */
  const encolar = (item: ItemCola): boolean => {
    if (item.fecha_catalogo < fechaRef.current()) { taparRef.current(); return false }
    return encolarSeguro(fuente.almacen, item)
  }
  useEffect(() => {
    const mirar = () => { if (document.visibilityState !== 'hidden') taparRef.current() }
    const t = window.setInterval(mirar, MIRAR_QUIETA_MS)
    window.addEventListener('online', mirar); window.addEventListener('focus', mirar); window.addEventListener('pageshow', mirar); document.addEventListener('visibilitychange', mirar)
    return () => { window.clearInterval(t); window.removeEventListener('online', mirar); window.removeEventListener('focus', mirar); window.removeEventListener('pageshow', mirar); document.removeEventListener('visibilitychange', mirar) }
  }, [])
  /** «Contar el de hoy»: la lista del conteo de hoy, y el lugar se abre como desde Lugares (lee la base: se ve lo que otra persona ya contó). */
  const contarElDeHoy = () => {
    const hoy = catalogo && leerCatalogo(fuente.modo, catalogo.local, catalogo.area), id = viejo?.lugar?.id
    if (hoy && hoy.fecha_conteo > catalogo.fecha_conteo) aplicar({ catalogo: hoy, deGuardado: true, error: null })      // si la base tarda, igual es la de hoy
    setViejo(null); setPorAbrir(null); setLugarId(null); setConfirmando(false); setFrenoTerminar([]); setCerrando(null); setRecontar(null); setMensaje(null)
    if (id) void irALugar(id); else if (area) { void cargar(area, true); void leerCierre() }      // si quedó sin cerrar, Lugares ofrece cerrar el anterior
  }
  const sePuedeEntrar = (l: LugarConteo) => !!catalogo?.abierta && l.productos.length > 0 && faltaRecontar(l)?.length !== 0 && !(l.envio?.aprobado && !l.envio.reconteo)
    && (areaCerrada ? !!l.envio?.reconteo : !trabada || reabierto(l))
  // lo tecleado acá en un lugar que ya no se abre: se avisa, no se pierde callado. Solo si se SABE por qué no se abre: el lugar figura
  // aprobado, el jefe cerró, o la fecha ya no se cuenta. Mientras no se sabe del cierre, «terminada» en este aparato no alcanza.
  const noSeAbre = (l: LugarConteo) => !sePuedeEntrar(l) && (areaCerrada || !catalogo?.abierta || !!l.envio?.aprobado)
  const perdidos = catalogo && !cerrando && !confirmando ? noEntraron(catalogo.lugares, borradorDe, noSeAbre) : []
  // borrar, solo con lo que dice la base ahora: sin señal, lo guardado puede ser viejo (quizá ya lo reabrieron)
  const puedeBorrar = !deGuardado && (cierreFresco || !verCierre)
  const borrarPerdidos = () => { for (const l of perdidos) borrarBorrador(fuente.modo, fuente.local, l.id, catalogo?.fecha_conteo ?? ''); setTick(t => t + 1) }
  // 339: lo tecleado y no guardado del conteo anterior. No pasa al de hoy ni se borra solo
  const anteriores = catalogo && !cerrando && !confirmando ? catalogo.lugares.flatMap(l => { const x = borradorAnterior(fuente.modo, catalogo.local, l.id, catalogo.fecha_conteo); return x ? [{ l, ...x }] : [] }) : []
  const fechaAnterior = anteriores.map(x => x.fecha).sort().pop()
  const deAnterior = anteriores.filter(x => x.fecha === fechaAnterior)
  const sinMandarAntes = noEntraron(deAnterior.map(x => ({ ...x.l, envio: null })), l => {
    const b = deAnterior.find(x => x.l.id === l.id)?.b, ped = loPedido(catalogo?.lugares.find(x => x.id === l.id))      // 323: de lo que piden recontar no se muestra ningún número
    return b ? { ...b, valores: Object.fromEntries(Object.entries(b.valores).filter(([p]) => !ped.has(p))) } : null
  }, () => true)
  // la lista ya llegó (o no hay): se abre con lo que ella dice, o se queda en Lugares si ya no se puede entrar
  const abrirYa = useRef(() => {})
  useEffect(() => {
    abrirYa.current = () => {
      if (!porAbrir?.listo) return
      const l = catalogo?.lugares.find(x => x.id === porAbrir.id)
      setPorAbrir(null)
      if (!l || !sePuedeEntrar(l)) { setMensaje({ tipo: 'atencion', texto: `${l?.nombre ?? 'Ese lugar'} cambió: mirá cómo está en la lista.` }); return }
      // lo que gerencia pidió gana a «Contarlo de nuevo» de una duda
      const propio = porAbrir.r && !(porAbrir.producto && loPedido(l).has(porAbrir.producto)) ? porAbrir.r : null
      abrirLugar(l, porAbrir.producto, propio)
    }
  })
  useEffect(() => { if (porAbrir?.listo) void Promise.resolve().then(() => abrirYa.current()) }, [porAbrir])
  const deAntes = (l: LugarConteo) => { const p = loPedido(l); return mandadas.some(m => m.lugar === l.id && m.fecha === catalogo?.fecha_conteo && m.productos.some(x => p.has(x))) }
  /** `total`: lo que hoy se cuenta ahí. `volvio`: estaba terminado y ahora falta algo, porque cambió lo que toca. `libre`: hoy no toca nada y nadie anotó nada. */
  const resumen = (l: LugarConteo): { est: EstadoLugar; contados: number; total: number; volvio: string[]; libre: boolean; esperando: boolean } => {
    const fecha = catalogo?.fecha_conteo ?? ''
    const deL = cola.filter(i => i.envio.lugar_id === l.id && i.fecha_catalogo === fecha)
    const b = borradorDe(l)
    const valores = valoresIniciales(l, b?.valores, enCamino(l.id, fecha))
    const contados = contadosDe(l, valores)
    const esperando = deL.some(i => i.estado === 'pendiente')
    const pendiente = !!b && Object.values(b.valores).some(resuelto)
      || deL.some(i => i.estado === 'pendiente' && i.envio.tipo === 'parcial')
    const est = estadoLugar(l, { porRecontar: faltaRecontar(l)?.length ?? null, rechazado: deL.some(i => i.estado === 'rechazado' && !esDeAntesDelPedido(i)), aConfirmar: deL.some(i => i.estado === 'confirmar'),
      contados, pendiente, terminadoEnCola: deL.some(i => i.estado !== 'rechazado' && i.envio.tipo === 'completo') })
    const total = totalDe(l, valores)
    // 339: un lugar terminado al que ahora le falta algo (la base volvió a pedir un producto): el cierre lo da a medias, y acá se dice cuál
    const faltan = catalogo?.no_tocan && est === 'terminado' && !deL.some(i => i.estado !== 'rechazado' && i.envio.tipo === 'completo') ? sinResponder(l, valores).map(p => p.nombre) : []
    return { est: faltan.length > 0 ? 'guardado' : est, contados, total, volvio: faltan, esperando,
      libre: !!catalogo?.no_tocan && l.productos.length > 0 && total === 0 && !l.envio && deL.length === 0 && !(b && Object.values(b.valores).some(resuelto)) }
  }

  /**
   * B2: «Guardar y seguir»: el parcial a la cola (la base lo fusiona), el borrador se vacía y se pasa al siguiente.
   * 267: el borrador se vacía SOLO si la línea quedó en la cola (leída de vuelta). Si el aparato no la pudo guardar,
   * devuelve false: se queda en el lugar con lo tecleado y el aviso.
   */
  async function alGuardar(item: ItemCola | null, irA: string | null, aviso?: string): Promise<boolean> {
    if (item) {
      if (!encolar(item)) { leerCola(); return false }
      const rec = item.envio.reconteo
      if (!rec) borrarBorrador(fuente.modo, fuente.local, item.envio.lugar_id, item.fecha_catalogo)
      else {
        if ('pedido' in rec) borrarBorrador(fuente.modo, fuente.local, claveRecontar(item.envio.lugar_id, rec.pedido), item.fecha_catalogo)
        soltarBorrador(fuente.modo, fuente.local, item.envio.lugar_id, item.fecha_catalogo, respuestasDe(item.envio).map(r => r.producto_id))
      }
      leerCola()
    }
    if (irA) void irALugar(irA); else abrirLugar(null)
    setMensaje(aviso ? { tipo: 'atencion', texto: aviso } : null)
    if (!item) return true
    await mandarCola()
    const queda = fuente.almacen.leer().find(i => i.id === item.id)
    if (!queda) setMensaje(m => m ?? { tipo: 'hecho', texto: 'Guardado.' })
    else if (queda.estado === 'confirmar') setMensaje({ tipo: 'atencion', texto: 'Guardado, pero hay números muy distintos a la vez pasada: confirmalos arriba.' })
    else if (queda.estado === 'pendiente') setMensaje({ tipo: 'atencion', texto: 'Sin señal: quedó guardado en este aparato y sale solo cuando vuelva la señal.' })
    else setMensaje({ tipo: 'error', texto: queda.motivo ?? 'No se pudo guardar.' })
    return true
  }

  /** 302: respuesta dada desde la lista de «Terminar conteo»: va al borrador del lugar (sale con «Sí, terminé»). */
  function responder(l: LugarConteo, producto: string, v: ValorLinea) {
    if (!catalogo || !empleado) return
    const b = borradorDe(l)
    const quedo = guardarBorrador(fuente.modo, catalogo.local, l.id, catalogo.fecha_conteo,
      { empleado_id: empleado, valores: { ...(b?.valores ?? {}), [producto]: v }, actualizado: new Date().toISOString(), v: 2 })
    setFrenoTerminar(quedo ? [] : [NO_SE_GUARDO_EN_APARATO])
    setTick(t => t + 1)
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
      if (l.envio?.pedido && r.envio) {                                       // 323: «Terminar» no contesta un pedido; de lo demás, sale solo lo tecleado
        if (r.envio.lineas.length === 0 && !r.envio.no_esta || l.envio.aprobado) continue
        r.envio.tipo = 'parcial'
      }
      const van = resumen(l)
      if (r.envio && aMedias && van.contados < van.total) {
        if (l.envio?.aprobado) continue                                       // 256: el reconteo de un aprobado sale solo completo; queda en el aparato
        if (r.envio.lineas.length === 0 && !r.envio.no_esta) continue      // ya está guardado: nada nuevo que mandar
        r.envio.tipo = 'parcial'
      }
      if (r.envio) items.push({ id: r.envio.id, modo: fuente.modo, local: catalogo.local, area: catalogo.area, fecha_catalogo: fecha,
        envio: r.envio, creado_en: new Date().toISOString(), intentos: 0, estado: 'pendiente' })
    }
    if (frenos.length > 0) { setFrenoTerminar(frenos); return }
    let fallo = false
    for (const i of items) {
      // 267: el borrador se vacía solo si el lugar quedó en la cola; si no, el área NO queda terminada (se puede reintentar)
      if (encolar(i)) borrarBorrador(fuente.modo, catalogo.local, i.envio.lugar_id, fecha)
      else fallo = true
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
    setMensaje(res.quedan > 0 && items.some(i => fuente.almacen.leer().some(x => x.id === i.id && x.estado === 'pendiente'))
      ? { tipo: 'atencion', texto: `${NOMBRE_AREA[catalogo.area]} terminada en este aparato. Sin señal: sale sola cuando vuelva.` }
      : { tipo: 'hecho', texto: `Conteo de ${NOMBRE_AREA[catalogo.area]} terminado. ¡Gracias!` })
  }

  // 307: manda la cola y dice qué quedó en este aparato sin llegar a la base (con algo de eso no se cierra)
  const mandarParaCerrar = async (): Promise<SinMandar> => {
    const { enviados } = await mandarCola()
    if (area && enviados === 0) void cargar(area, true)      // 314: la lista puede ser de antes de que gerencia pidiera un reconteo
    return sinMandar({ lugares: catalogo?.lugares ?? [], cola: fuente.almacen.leer(), local: fuente.local, area: area ?? 'barra', fecha: cerrando ?? '',
      borrador: l => leerBorradorVigente(fuente.modo, fuente.local, l, cerrando ?? '') ?? (l.envio?.pedido ? leerBorrador(fuente.modo, fuente.local, claveRecontar(l.id, l.envio.pedido.id), cerrando ?? '') : null) })
  }
  /** 314 · dónde se puede recontar una duda: un lugar que se abre y que tiene el producto. Solo del conteo de ahora. */
  const dondeContar = (d: Duda): LugarParaContar[] => (!catalogo || cerrando !== catalogo.fecha_conteo ? []
    : (d.lugarId ? [d.lugarId] : d.lugares.map(l => l.id)).flatMap(id => {
      const l = catalogo.lugares.find(x => x.id === id)
      if (!l || !sePuedeEntrar(l) || !l.productos.some(p => p.id === d.productoId)) return []
      const pedido = l.envio?.pedido
      const pedida = !pedido || pedido.productos.includes(d.productoId)
      if (!pedida && l.envio?.aprobado) return []                              // 323: en un lugar aprobado solo entra lo que pidieron
      return [{ id, nombre: l.nombre, reconteo: !!l.envio?.reconteo && pedida, conPedido: !!pedido }]
    }))
  /** 314 · «Hay cero» / «No está acá» de una duda: un envío normal de una línea, a nombre del jefe (la respuesta de la 302). */
  function anotarDuda(lugarDuda: string, producto: string, que: 'cero' | 'no_esta', jefe: string): boolean {
    const l = catalogo?.lugares.find(x => x.id === lugarDuda)
    if (!l || !catalogo) return false
    const r = armarEnvio({ id: (fuente.nuevoId ?? uuid)(), lugar: l, empleado_id: jefe, tipo: 'parcial', enviado_en: (fuente.ahora ?? (() => new Date()))().toISOString(),
      valores: { [producto]: que === 'cero' ? { ...NO_HAY, fuera_confirmado: true } : NO_ESTA } })   // vio cuánto había: ya lo confirmó
    const quedo = r.ok && encolar({ id: r.envio.id, modo: fuente.modo, local: catalogo.local, area: catalogo.area, fecha_catalogo: catalogo.fecha_conteo,
      envio: r.envio, creado_en: new Date().toISOString(), intentos: 0, estado: 'pendiente' })
    leerCola()
    return quedo
  }
  // 339: donde hoy no toca nada no se pide: se nombra aparte. Sin reglas no hay ninguno y el título es el de siempre
  const libres = new Set((catalogo?.lugares ?? []).filter(l => resumen(l).libre).map(l => l.id))
  const titulo = catalogo?.fecha_que_toca ? { fecha: catalogo.fecha_que_toca, 
    // de un lugar aprobado la lista no trae los números (302): no se sabe si alguien contó de más, y el total podría no ser el del cierre
    total: catalogo.lugares.some(l => l.envio?.aprobado) ? null : catalogo.lugares.reduce((n, l) => n + resumen(l).total, 0) } : null
  const mandarCorreo = async (id: string) => { if (fuente.cierre) { await fuente.cierre.correo(id); await leerCierre() } }

  if (viejo) return <div className="cnt est" {...toquesDeHoy}><QuedoAbierto viejo={viejo} onHoy={contarElDeHoy} /></div>
  return (
    <div className="cnt est" {...toquesDeHoy}>
      {(pendientes.length > 0 || rechazados.length > 0 || porConfirmar.length > 0 || descartes.length > 0) && (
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
          {area && enOtraArea.length > 0 && <Aviso tipo="atencion" titulo={`Hay números para confirmar en ${enOtraArea.join(' y ')}.`}>Se ven al entrar a esa área.</Aviso>}
          {aConfirmar.map(c => (
            <ConfirmarFuera key={c.id} item={c} lugar={catalogo?.lugares.find(l => l.id === c.envio.lugar_id)}
              onConfirmar={() => { confirmarEnCola(fuente.almacen, c.id); leerCola(); void mandarCola() }}
              onDejar={() => { dejarParaEncargado(fuente.almacen, c.id); leerCola() }} />
          ))}
          {rechazados.map(r => (
            <Rechazado key={r.id} item={r} lugar={catalogo?.lugares.find(l => l.id === r.envio.lugar_id)?.nombre}
              falta={(l => (l ? nombresDe(l, faltaRecontar(l) ?? []) : []))(catalogo?.lugares.find(l => l.id === r.envio.lugar_id))}
              onDescartar={() => { descartar(fuente.almacen, r.id); leerCola() }} />
          ))}
        </div>
      )}
      {!cerrando && respuestas.rechazadas.map(r => (
        <div key={r.duda} className="cnt-rechazado" role="alert" data-testid={`respuesta-rechazada-${r.duda}`}>
          <Aviso tipo="error" titulo={`No se guardó lo que contestaste de ${r.nombre}: «${textoRespuesta({ causa: r.causa, cantidad: r.cantidad, otroProducto: r.otro?.nombre ?? null })}».`}>{r.rechazo} Avisale al encargado.</Aviso>
          <div className="cnt-pie"><button type="button" className="cnt-accion" onClick={() => respuestas.descartar(r.duda)}>Entendido</button></div>
        </div>
      ))}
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
          <Encabezado catalogo={catalogo} titulo={titulo} deGuardado={deGuardado} areas={fuente.areas} onArea={irArea} />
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
      ) : porAbrir ? (
        <p className="cnt-nota" role="status" data-testid="abriendo">Abriendo {catalogo.lugares.find(l => l.id === porAbrir.id)?.nombre ?? 'el lugar'}…</p>
      ) : !lugar ? (
        <section className="cnt-paso">
          <Encabezado catalogo={catalogo} titulo={titulo} deGuardado={deGuardado} areas={fuente.areas} onArea={irArea} />
          <p className="cnt-quien">Cuenta: <strong>{nombreEmpleado}</strong>{' '}
            <button type="button" className="cnt-link" onClick={() => { setEmpleado(null); setMarcas(new Set()); setMensaje(null) }}>Cambiar</button></p>
          {!catalogo.abierta && (
            <Aviso tipo="atencion" titulo="Este conteo no está abierto.">
              {`Se cuenta a la apertura, los lunes y el día 1, y se puede enviar hasta el día siguiente. Si el área todavía no arrancó, avisá al gerente.`}
            </Aviso>
          )}
          {cierre?.cierre && !cerrando && <EstadoCierreArea cierre={cierre.cierre} area={catalogo.area} onReenviar={() => mandarCorreo(cierre.cierre!.id)}
            onActualizar={() => { void leerCierre(); void cargar(catalogo.area, true) }} />}
          {perdidos.length > 0 && <NumerosQueNoEntraron key={`${catalogo.area}:${JSON.stringify(perdidos)}`} lugares={perdidos} cerrada={areaCerrada} abierta={catalogo.abierta} onDescartar={puedeBorrar ? borrarPerdidos : undefined} />}
          {fechaAnterior && sinMandarAntes.length > 0 && <NumerosQueNoEntraron key={`antes:${catalogo.area}:${JSON.stringify(sinMandarAntes)}`} lugares={sinMandarAntes} cerrada={false} abierta deFecha={fechaAnterior}
            onDescartar={deAnterior.some(x => loPedido(x.l).size > 0) ? undefined : () => { for (const x of deAnterior) borrarBorradorAnterior(fuente.modo, catalogo.local, x.l.id, x.fecha); setTick(t => t + 1) }} />}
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
          {cierre && terminada && !cierre.cierre && !cerrando && (
            <Aviso tipo="hecho" titulo={`Conteo de ${NOMBRE_AREA[catalogo.area]} terminado en este aparato.`}>Falta que el jefe del área lo cierre con «Cerrar conteo».</Aviso>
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
            <CerrarConteo key={cerrando} fecha={cerrando === catalogo.fecha_conteo ? undefined : cerrando} catalogo={catalogo} area={catalogo.area} fuente={fuente.cierre} empleado={empleado} nuevoId={fuente.nuevoId ?? uuid} mandar={mandarParaCerrar} marcas={marcas} onMarcas={setMarcas}
              dudas={fuente.cierre.dudas && { respuestas, donde: dondeContar, anotar: anotarDuda,
                contar: (id, p, jefe, deNuevo) => {      // reconta el jefe; al guardar vuelve a «Cerrar conteo»
                  const l = catalogo.lugares.find(x => x.id === id)
                  if (!l) return
                  // 323: «Contarlo de nuevo» es a ciegas y solo de ese producto, salvo que gerencia ya lo haya pedido: entonces, lo que pidió
                  setEmpleado(jefe); setMensaje(null); void irALugar(l.id, p, deNuevo && !l.envio?.pedido?.productos.includes(p) && !(l.envio?.reconteo && !l.envio.pedido) ? { pedido: null, productos: [p] } : null)
                },
                productos: () => fuente.productosArea?.(catalogo.area) ?? Promise.resolve({ ok: false, error: 'No se pudo leer el catálogo del área.' }) }}
              onVolver={() => { setCerrando(null); void leerCierre() }}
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
            <ConfirmarTerminar conCierre={!!cierre} area={catalogo.area} libres={catalogo.lugares.filter(l => libres.has(l.id)).map(l => l.nombre)} lugares={catalogo.lugares.filter(l => !libres.has(l.id)).map(l => {
              const valores = valoresIniciales(l, borradorDe(l)?.valores, enCamino(l.id, catalogo.fecha_conteo))
              return { lugar: l, ...resumen(l), valores, faltan: catalogo.acepta_no_esta && !l.envio?.pedido && sePuedeEntrar(l) ? sinResponder(l, valores) : [], porRecontar: nombresDe(l, faltaRecontar(l) ?? []) }
            })}
              onResponder={responder} onNumero={(l, p) => { setConfirmando(false); setFrenoTerminar([]); void irALugar(l.id, p) }}
              onAMedias={() => void terminar(true)}
              frenos={frenoTerminar} onSi={() => void terminar()} onVolver={() => { setConfirmando(false); setFrenoTerminar([]) }} />
          ) : (
            <>
              <ul className="cnt-lugares">
                {catalogo.lugares.filter(l => !libres.has(l.id)).map(l => {
                  const { est, contados, total, volvio, esperando } = resumen(l)
                  return (
                    <li key={l.id}>
                      <button type="button" className="cnt-lugar" disabled={!sePuedeEntrar(l)}
                        onClick={() => { void irALugar(l.id); setMensaje(null) }}>
                        <span className="cnt-lugar-nombre">{l.nombre}</span>
                        {!(catalogo.no_tocan && l.envio?.aprobado) && <span className="cnt-lugar-detalle">{total} {total === 1 && catalogo.no_tocan ? 'producto' : 'productos'}</span>}
                        <span className={`cnt-estado ${est}`} data-testid={`estado-${l.id}`}>{perdidos.some(x => x.id === l.id) ? 'Sin mandar' : total === 0 && l.productos.length > 0 && (est === 'sin_contar' || est === 'guardado') ? 'Hoy no toca nada' : textoEstado(est, contados, total)}</span>
                        {volvio.length > 0 && <span className="cnt-lugar-detalle cnt-motivo-reconteo" data-testid={`volvio-${l.id}`}>Cambió lo que se cuenta hoy: falta contar <strong>{listaCorta(volvio)}</strong>.</span>}
                        {esperando && <span className="cnt-lugar-detalle" data-testid={`esperando-${l.id}`}>Esperando señal para salir</span>}
                        {est === 'reconteo' && l.envio?.pedido && <span className="cnt-lugar-detalle cnt-motivo-reconteo" data-testid={`por-recontar-${l.id}`}>Falta volver a contar: <strong>{listaCorta(nombresDe(l, faltaRecontar(l) ?? []))}</strong></span>}
                        {est === 'reconteo' && deAntes(l) && <span className="cnt-lugar-detalle cnt-motivo-reconteo" data-testid={`de-antes-${l.id}`}>Lo que mandaste entró, pero era de antes del pedido: hay que contarlo de nuevo.</span>}
                        {l.envio?.reconteo && l.envio.reconteo_motivo && (
                          <span className="cnt-lugar-detalle cnt-motivo-reconteo" data-testid={`motivo-reconteo-${l.id}`}>El encargado pidió volver a contar: {l.envio.reconteo_motivo}</span>
                        )}
                      </button>
                    </li>
                  )
                })}
              </ul>
              {libres.size > 0 && <LugaresQueNoTocan lugares={catalogo.lugares.filter(l => libres.has(l.id))} todos={libres.size === catalogo.lugares.length} area={NOMBRE_AREA[catalogo.area]}
                sePuede={sePuedeEntrar} onAbrir={l => { void irALugar(l.id); setMensaje(null) }} />}
              {catalogo.abierta && !(areaCerrada && !catalogo.lugares.some(sePuedeEntrar)) && (!terminada || catalogo.lugares.some(l => sePuedeEntrar(l))) && (
                <div className="cnt-pie cnt-terminar">
                  <button type="button" className={`cnt-accion${cierre && terminada ? '' : ' primaria'}`} onClick={() => { setConfirmando(true); setFrenoTerminar([]); setMensaje(null) }}>
                    Terminar conteo de {NOMBRE_AREA[catalogo.area]}
                  </button>
                </div>
              )}
              {cierre && !areaCerrada && (
                <div className="cnt-pie">
                  <button type="button" className={`cnt-accion${terminada ? ' primaria' : ''}`} data-testid="cerrar-conteo-boton" onClick={() => { setCerrando(catalogo.fecha_conteo); setMensaje(null) }}>
                    Cerrar conteo de {NOMBRE_AREA[catalogo.area]} (jefe)
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      ) : (
        <PantallaLugar key={`${lugar.id}:${catalogo.fecha_conteo}:${recontar ? recontar.pedido ?? 'propio' : ''}`} fuente={fuente} catalogo={catalogo} lugar={recontar ? lugarACiegas(lugar, recontar) : sinLoPedido(lugar)} pedidos={recontar ? [] : nombresDe(lugar, [...loPedido(lugar)])} recontar={recontar} motivo={lugar.envio?.reconteo_motivo ?? null} empleado={empleado}
          nuevoId={fuente.nuevoId ?? uuid} ahora={fuente.ahora ?? (() => new Date())}
          enCamino={recontar ? [] : enCamino(lugar.id, catalogo.fecha_conteo)}
          borrador={(!recontar ? borradorDe(lugar) : recontar.pedido ? leerBorrador(fuente.modo, catalogo.local, claveRecontar(lugar.id, recontar.pedido), catalogo.fecha_conteo) : null)?.valores ?? null}
          aCerrar={!!cerrando} proximo={cerrando ? null : recontar ? catalogo.lugares.find(l => l.id !== lugar.id && sePuedeEntrar(l) && faltaRecontar(l) !== null) ?? null   // 323: al siguiente que pidieron recontar
            : catalogo.lugares.slice(catalogo.lugares.indexOf(lugar) + 1).find(l => sePuedeEntrar(l) && !libres.has(l.id)) ?? null}
          abrirEn={abrirEn} sinComprobar={deGuardado || sinComprobar} onVolver={() => { abrirLugar(null); void leerCierre(); refrescarRef.current() }} onGuardar={alGuardar}
          onAgregado={p => { aplicada.current = ++pedida.current; setCatalogo(c => {      // una lista que venía en camino no lo trae: no se usa
            if (!c) return c
            const n = conProductoAgregado(c, lugar.id, p)
            guardarCatalogo(fuente.modo, n)
            return n
          }) }}
          />
      )}
    </div>
  )
}

function Encabezado({ catalogo, titulo, deGuardado, areas, onArea }: {
  /** 339: qué conteo es y cuántos productos tocan. Sin reglas, null: el encabezado de siempre. */
  titulo: { fecha: string; total: number | null } | null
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
        {titulo ? <><div className="cnt-que-conteo" data-testid="titulo-conteo">{textoTitulo(titulo.fecha, titulo.total)}</div><div className="cnt-fecha">{fechaLarga(titulo.fecha)}</div></>
          : <div className="cnt-fecha">Conteo de apertura · {fechaLarga(catalogo.fecha_conteo)}</div>}
      </div>
      {deGuardado && <p className="cnt-nota">Sin señal: estás usando la última lista guardada en este aparato.</p>}
    </header>
  )
}

/** B3 · confirmación de «Terminar conteo»: qué se contó, qué queda sin dato (nunca 0) y «Sí, terminé» / «Volver». */
function ConfirmarTerminar({ conCierre, area, libres, lugares, frenos, onSi, onVolver, onResponder, onNumero, onAMedias }: {
  /** 307: después lo cierra el jefe del área. */
  conCierre: boolean
  /** 339: donde hoy no toca nada (nombres): no se piden ni frenan. */
  libres: readonly string[]
  area: Area; lugares: { lugar: LugarConteo; est: EstadoLugar; contados: number; total: number; faltan: ProductoConteo[]; porRecontar: string[]; valores: Readonly<Record<string, ValorLinea>> }[]; frenos: string[]
  onResponder: (l: LugarConteo, producto: string, v: ValorLinea) => void; onNumero: (l: LugarConteo, producto: string) => void; onAMedias: () => void
  onSi: () => void; onVolver: () => void
}) {
  const conAlgo = lugares.filter(x => x.contados > 0 || x.est === 'terminado' || x.est === 'aprobado' || x.total === 0 && x.lugar.productos.length > 0)
  const sinContar = lugares.filter(x => !conAlgo.includes(x) && !x.lugar.envio?.pedido)      // 323: lo pedido tiene su propio aviso
  // 302: en los lugares que se empezaron a contar, cada producto pide una respuesta. Un lugar que nadie tocó sigue como antes.
  const porResponder = conAlgo.filter(x => x.faltan.length > 0)
  // lo que faltaba al abrir: las filas contestadas no se van de la lista (nada se mueve bajo el dedo)
  const [alAbrir] = useState(() => new Map(porResponder.map(x => [x.lugar.id, new Set(x.faltan.map(p => p.id))])))
  const sinDato = porResponder.length > 0 ? 0 : lugares.reduce((n, x) => n + (conAlgo.includes(x) && x.est !== 'aprobado' && !x.lugar.envio?.pedido ? x.total - x.contados : 0), 0)
  return (
    <div className="cnt-terminar-confirmar" role="dialog" aria-label={`Terminar conteo de ${NOMBRE_AREA[area]}`} data-testid="confirmar-terminar">
      <h2 className="cnt-titulo">¿Terminaste el conteo de {NOMBRE_AREA[area]}?</h2>
      <p className="cnt-nota" data-testid="terminar-resumen">Contados {conAlgo.length} de {lugares.length} lugares.</p>
      {libres.length > 0 && <p className="cnt-nota" data-testid="terminar-libres">Hoy no toca nada en {listaY(libres)}: no {libres.length === 1 ? 'falta' : 'faltan'}.</p>}
      {lugares.filter(x => alAbrir.has(x.lugar.id)).map(x => (
        <SinResponder key={x.lugar.id} lugar={x.lugar.nombre} valores={x.valores}
          productos={x.lugar.productos.filter(p => alAbrir.get(x.lugar.id)?.has(p.id) || toca(p) && !resuelto(x.valores[p.id]))}
          onResponder={(p, v) => onResponder(x.lugar, p, v)} onNumero={p => onNumero(x.lugar, p)} />
      ))}
      <ul className="cnt-candidatos">
        {lugares.map(x => (
          <li key={x.lugar.id} data-testid={`terminar-${x.lugar.id}`}>
            <strong>{x.lugar.nombre}</strong>: {x.total === 0 && x.lugar.productos.length > 0 && x.est !== 'terminado' && x.est !== 'aprobado' ? 'Hoy no toca nada' : textoEstado(x.est, x.contados, x.total)}
            {x.contados > 0 && x.est === 'guardado' && x.contados < x.total
              && <> · {x.total - x.contados} sin cantidad</>}
          </li>
        ))}
      </ul>
      {lugares.filter(x => x.porRecontar.length > 0).map(x => (
        <Aviso key={x.lugar.id} tipo="atencion" titulo={`${x.lugar.nombre}: falta volver a contar ${listaCorta(x.porRecontar)}.`}>Terminar no lo da por recontado: entrá al lugar y contalo.</Aviso>
      ))}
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
      <div className="cnt-pie">
        <button type="button" className="cnt-accion primaria" disabled={porResponder.length > 0} onClick={onSi}>Sí, terminé</button>
        {porResponder.length > 0 && <button type="button" className="cnt-accion" onClick={onAMedias}>Todavía no: guardar a medias</button>}
        <button type="button" className="cnt-accion" onClick={onVolver}>Volver</button>
      </div>
    </div>
  )
}

/** 302 · los dos toques de un producto sin número. Ninguno viene marcado; se marca el elegido. */
function Salidas({ p, valor, onResponder }: { p: ProductoConteo; valor: ValorLinea; onResponder: (producto: string, v: ValorLinea) => void }) {
  // quedan en su lugar después de contestar: un doble toque repite la MISMA respuesta, nunca contesta el producto de abajo
  return (
    <>
      <button type="button" className="cnt-salida" aria-pressed={valor.cantidad === 0} aria-label={`No hay (0): ${p.nombre}`} data-testid={`no-hay-${p.id}`} onClick={() => onResponder(p.id, NO_HAY)}>No hay (0)</button>
      <button type="button" className="cnt-salida" aria-pressed={valor.no_esta === true} aria-label={`No está en este lugar: ${p.nombre}`} data-testid={`no-esta-${p.id}`} onClick={() => onResponder(p.id, NO_ESTA)}>No está en este lugar</button>
    </>
  )
}

/** 302 · los productos sin respuesta, uno por uno: número, «No hay (0)» o «No está en este lugar». Sin «todos en 0». */
function SinResponder({ lugar, productos, valores, onResponder, onNumero }: {
  lugar: string; productos: readonly ProductoConteo[]; valores: Readonly<Record<string, ValorLinea>>
  onResponder: (producto: string, v: ValorLinea) => void; onNumero: (producto: string) => void
}) {
  const faltan = productos.filter(p => !resuelto(valores[p.id])).length
  // Nada de lo que está arriba o en la lista cambia de alto al contestar: la fila contestada queda, con su respuesta.
  return (
    <div className="cnt-sin-responder" data-testid="sin-responder">
      <p><strong>{lugar}</strong></p>
      <p className="cnt-faltan" role="status">{faltan === 0 ? 'Todos respondidos.' : faltan === 1 ? 'Falta responder 1.' : `Falta responder ${faltan}.`}</p>
      <p className="cnt-nota">Elegí uno por uno. «No hay (0)»: su lugar es este, pero se terminó. «No está en este lugar»: se guarda en otro lado.</p>
      <ul>
        {productos.map(p => {
          const v = valores[p.id] ?? VACIO
          return (
          <li key={p.id} data-testid={`falta-${p.id}`}>
            <span className="cnt-producto-nombre">{p.nombre} <small className="cnt-nota">{unidadTexto(p)}</small></span>
            <span className="cnt-respuesta" data-testid={`respuesta-${p.id}`}>
              {!resuelto(v) ? <span className="cnt-nota">Sin responder</span> : (
                <><strong>✓ {v.no_esta ? 'No está en este lugar' : v.cantidad === 0 ? 'No hay (0)' : valorTexto(v)}</strong>{' '}
                  <button type="button" className="cnt-link" aria-label={`Cambiar: ${p.nombre}`} onClick={() => onResponder(p.id, VACIO)}>cambiar</button></>
              )}
            </span>
            <span className="cnt-salidas">
              <button type="button" className="cnt-salida" aria-label={`Poner número: ${p.nombre}`} onClick={() => onNumero(p.id)}>Poner número</button>
              <Salidas p={p} valor={v} onResponder={onResponder} />
            </span>
          </li>
          )
        })}
      </ul>
    </div>
  )
}

/** 267 · la base no guardó estas líneas porque ya tenía un dato más nuevo (otro aparato o un envío posterior). */
function DatoMasNuevo({ aviso, lugar, onEntendido }: { aviso: AvisoDescarte; lugar?: LugarConteo; onEntendido: () => void }) {
  const nombre = (p: { producto_id: string; nombre: string }) => p.nombre || lugar?.productos.find(x => x.id === p.producto_id)?.nombre || 'Un producto'
  const comunes = aviso.productos.filter(p => !p.motivo)
  return (
    <div className="cnt-rechazado" role="alert" data-testid={`descarte-${aviso.id}`}>
      {comunes.length < aviso.productos.length && (
        <Aviso tipo="atencion" titulo={`${lugar?.nombre ?? 'Un lugar'}: parte del reconteo no se guardó.`}>Si tu número es el bueno, avisale al encargado.</Aviso>
      )}
      {comunes.length > 0 && (
        <Aviso tipo="atencion" titulo={`${lugar?.nombre ?? 'Un lugar'}: ${comunes.length === 1 ? 'una respuesta no se guardó' : `${comunes.length} respuestas no se guardaron`}: había un dato más nuevo.`}>
          Otro aparato (u otro envío) los contó después. Quedó ese dato. Si el tuyo es el bueno, entrá al lugar y volvé a contarlo.
        </Aviso>
      )}
      {(aviso.cambiadas ?? []).length > 0 && (
        <Aviso tipo="atencion" titulo={`${lugar?.nombre ?? 'Un lugar'}: tu respuesta cambió la de otra persona.`}>
          Quedó la tuya. Hablalo con quien contó antes; si no era así, entrá al lugar y corregilo.
        </Aviso>
      )}
      <ul className="cnt-candidatos">
        {aviso.productos.map(p => <li key={p.producto_id}><strong>{nombre(p)}</strong>: {p.motivo === 'ya_recontado' ? 'otra persona ya lo había recontado con otro número; quedó ese.' : p.motivo === 'ya_no_esta' ? 'ya no está en este lugar.' : p.motivo === 'ya_no_pedido' ? 'el encargado retiró el pedido; quedó el número que estaba.' : 'había un dato más nuevo.'}</li>)}
        {(aviso.cambiadas ?? []).map(c => (
          <li key={`c-${c.producto_id}`}><strong>{nombre(c)}</strong>: {c.antes === null ? 'habían dicho que no está en este lugar; quedó tu número.' : `habían contado ${lugar ? numeroTexto(c.antes) : 'otra cosa'}; quedó «No está en este lugar».`}</li>
        ))}
      </ul>
      <div className="cnt-pie"><button type="button" className="cnt-accion" onClick={onEntendido}>Entendido</button></div>
    </div>
  )
}

function Rechazado({ item, lugar, falta, onDescartar }: { item: ItemCola; lugar?: string; /** 323: lo que pidieron recontar ahí. */ falta: readonly string[]; onDescartar: () => void }) {
  const [seguro, setSeguro] = useState(false)
  if (esDeAntesDelPedido(item)) return (
    <div className="cnt-rechazado" role="alert" data-testid={`de-antes-del-pedido-${item.id}`}>
      <Aviso tipo="atencion" titulo={falta.length > 0 ? `Pidieron volver a contar ${listaCorta(falta)} en ${lugar ?? 'un lugar'}: entrá y contalo.` : `${lugar ?? 'Un lugar'}: hay un envío que no entró.`}>{item.motivo}</Aviso>
      <button type="button" className="cnt-link" onClick={onDescartar}>Entendido</button>
    </div>
  )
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
  | { tipo: 'paquete'; producto: ProductoConteo; valor: ValorLinea }   // 287
  | { tipo: 'fuera'; producto: ProductoConteo; valor: ValorLinea; vez: { fecha: string | null; cantidad: number | null } | 'sin' }

/** 256: el reconteo de un lugar ya aprobado entra solo completo; a medias queda en el aparato (el aprobado sigue valiendo). */
/** 265: sin señal no se agrega (la base lo tiene que ver): se cuenta cuando vuelva. */
export const SIN_SENAL_AGREGAR = 'Sin señal: para agregar un producto hace falta señal. Probá cuando vuelva.'

/** 267: el aparato no pudo guardar la línea en su cola (almacenamiento lleno o bloqueado): lo tecleado sigue en pantalla. */
export const NO_SE_GUARDO_EN_APARATO = 'No se pudo guardar en este aparato (memoria llena o bloqueada). Lo tecleado sigue acá: no cierres la app y probá de nuevo; si sigue, avisá al encargado.'

export const RECONTEO_A_MEDIAS = 'Guardado en este aparato, sin enviar: un reconteo se manda completo con «Terminar conteo». Hasta entonces sigue valiendo el conteo aprobado.'

function PantallaLugar({ fuente, catalogo, lugar, pedidos, sinComprobar, recontar, motivo, empleado, nuevoId, ahora, enCamino, borrador, proximo, aCerrar, abrirEn, onVolver, onGuardar, onAgregado }: {
  /** 314: vino de «Cerrar conteo» a recontar un producto. Guarda lo tocado y vuelve ahí, sin pedir el resto del lugar (salvo que
   *  gerencia haya pedido contar ese lugar de nuevo: ahí se pide, como siempre). */
  aCerrar: boolean
  /** 323: reconteo a ciegas. `lugar` ya viene solo con esos productos y sin nada de lo que se sabía; acá no se pregunta «la vez pasada»
   *  ni se dice «muy distinto»: sería una pista. Eso lo ve el jefe al cerrar. */
  recontar: Recontar | null; motivo: string | null
  /** 323: lo que mandaron a recontar con el lugar ya abierto (nombres). `lugar` viene sin eso: ni se ve ni sale de acá. */
  pedidos: readonly string[]
  /** 323: no se pudo leer la lista al abrir: puede haber un pedido que esta tablet no sabe. */
  sinComprobar: boolean
  fuente: FuenteConteo; catalogo: CatalogoConteo; lugar: LugarConteo; empleado: string
  nuevoId: () => string; ahora: () => Date
  enCamino: Respuesta[][]; borrador: Readonly<Record<string, ValorLinea>> | null; proximo: LugarConteo | null; abrirEn: string | null
  onVolver: () => void; onGuardar: (item: ItemCola | null, irA: string | null, aviso?: string) => Promise<boolean>
  onAgregado: (p: ProductoConteo) => void
}) {
  const fecha = catalogo.fecha_conteo
  // 256: recontar un lugar APROBADO (el encargado pidió reconteo): la base solo acepta el completo
  const reconteoDeAprobado = !!lugar.envio?.aprobado && !!lugar.envio.reconteo && !lugar.envio.pedido
  const aca = (id: string) => lugar.productos.some(p => p.id === id)
  // 267 · B1: lo ya guardado hoy (base + lo que este aparato mandó y todavía no está en la lista) + lo tecleado acá.
  const [valores, setValores] = useState<Record<string, ValorLinea>>(() => valoresIniciales(lugar, borrador, enCamino))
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
    const p = lugar.productos.find(x => x.id === abrirEn) ?? lugar.productos.find(toca)      // 339: arranca en lo primero que toca hoy
    return p ? alAbrir(p, valores[p.id]) : null
  })
  const activo = teclado?.producto ?? null
  const [preguntaDe, setPregunta] = useState<Pregunta | null>(null)
  const pregunta = preguntaDe && aca(preguntaDe.producto.id) ? preguntaDe : null
  const [aviso, setAviso] = useState<{ texto: string; productos: string[] } | null>(null)
  const [enviando, setEnviando] = useState(false)
  // 302: la lista «falta responder» que se abre al tocar «Guardar y seguir»
  const aceptaNoEsta = catalogo.acepta_no_esta === true
  const [preguntando, setPreguntando] = useState<ReadonlySet<string> | null>(null)
  const faltan = aceptaNoEsta ? sinResponder(lugar, valores) : []
  // 339: lo que toca hoy, y aparte lo de otro día. Lo ya anotado nunca se esconde. Sin reglas, `tocan` es todo
  const { tocan, otroDia, sobran, nunca } = gruposDe(lugar, id => resuelto(valores[id]) || id === activo)
  const [sinGuardar] = useState(() => !hayStorage())
  /** Turno de la consulta de «la vez pasada»: una respuesta vieja (o tardía) no mueve la pantalla. */
  const revision = useRef(0)
  /** Turno de «Guardar y seguir» mientras revisa lo tecleado: otro toque o salir del lugar lo anula (no guarda dos veces). */
  const guardado = useRef(0)
  useEffect(() => () => { guardado.current++ }, [])
  // Buscador (14-dic): por si un producto quedó mal ordenado en la estantería. Abierto, la hoja del teclado propio se
  // oculta (en el celular el teclado del sistema la taparía igual); al elegir un resultado se cierra y vuelve la lista.
  const [buscando, setBuscando] = useState(false)
  const [buscado, setBuscado] = useState('')
  const [saltar, setSaltar] = useState(0)

  useEffect(() => {
    const soloTocados = Object.fromEntries(Object.entries(valores).filter(([k]) => tocados.has(k) && lugar.productos.some(p => p.id === k)))
    if (recontar && !recontar.pedido) return      // «Contarlo de nuevo» de una duda: sin «Guardar», no queda nada
    guardarBorrador(fuente.modo, fuente.local, recontar?.pedido ? claveRecontar(lugar.id, recontar.pedido) : lugar.id, fecha, { empleado_id: empleado, valores: soloTocados, actualizado: new Date().toISOString(), v: 2 })
  }, [valores, tocados, fuente.modo, fuente.local, lugar.id, lugar.productos, fecha, empleado, recontar])

  const producto = useMemo(() => lugar.productos.find(p => p.id === activo) ?? null, [lugar, activo])
  // Mientras revisa, el teclado NO se va (si se va, la lista queda bajo el dedo y el toque siguiente abre otro producto):
  // queda igual, con el producto y el número que se revisan, y sin recibir toques.
  const revisando = pregunta?.tipo === 'revisando'
  const enTeclado = pregunta && !revisando ? null : producto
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
  // el producto activo queda a la vista, arriba de la hoja (scroll-margin-bottom = --cnt-hoja-alto)
  useEffect(() => {
    if (!activo) return
    filas.current.get(activo)?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  }, [activo, altoHoja, saltar])

  const abrir = (p: ProductoConteo, sumando = false) => {
    revision.current++
    setPregunta(null)
    setTeclado(alAbrir(p, valores[p.id], sumando))
  }
  const siguiente = (desde: string) => {
    const grupo = tocan.some(p => p.id === desde) ? tocan : otroDia      // 339: de lo que toca no se pasa a lo que hoy no toca
    const i = grupo.findIndex(p => p.id === desde)
    const prox = i < 0 ? undefined : grupo.slice(i + 1).find(p => !resuelto(valores[p.id])) ?? grupo[i + 1]
    if (prox) abrir(prox); else setTeclado(null)
  }

  // 265: «Agregar a <lugar>»: el producto que falta se busca en el catálogo del área, se suma «por confirmar» y se cuenta ya.
  const puedeAgregar = !recontar && !!fuente.agregar && !!fuente.productosArea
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
  const resultados = hayBusqueda ? buscarEnLugar({ ...lugar, productos: lugar.productos.filter(p => !nunca.includes(p)) }, buscado)
    : buscando ? lugar.productos.filter(p => toca(p) || resuelto(valores[p.id])) : tocan      // sin escribir nada: lo que toca y lo ya anotado
  const noSeCuentan = hayBusqueda ? buscarEnLugar({ ...lugar, productos: nunca }, buscado) : []
  const enOtros = hayBusqueda ? buscarEnOtros({ ...catalogo, lugares: catalogo.lugares.map(l => (l.id === lugar.id ? l : { ...l, productos: l.productos.filter(p => !p.no_toca?.nunca) })) }, lugar.id, buscado) : []

  const fijar = (p: ProductoConteo, v: ValorLinea) => {
    setValores(prev => ({ ...prev, [p.id]: v }))
    setTocados(prev => (prev.has(p.id) ? prev : new Set(prev).add(p.id)))
  }

  /** 302: «No hay (0)» o «No está en este lugar» de un toque, desde la fila o desde la lista de lo que falta. */
  const responderAca = (id: string, v: ValorLinea) => {
    const p = lugar.productos.find(x => x.id === id)
    if (!p) return
    revision.current++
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
   * Revisa una línea recién tecleada: «¿Son gramos?» y después le pregunta al servidor si es muy distinta a la vez
   * pasada. Sin respuesta a tiempo (sin señal), sigue: el envío sale igual y el servidor la devuelve «a confirmar».
   */
  const revisar = (p: ProductoConteo, v: ValorLinea, alPasar: () => void = () => siguiente(p.id)) => {
    fijar(p, v)
    const pend = pendienteDe(v, p)
    if (pend === 'gramos') { setPregunta({ tipo: 'gramos', producto: p, valor: v }); return }
    if (pend === 'paquete') { setPregunta({ tipo: 'paquete', producto: p, valor: v }); return }
    if (pend === 'fuera') { setPregunta({ tipo: 'fuera', producto: p, valor: v, vez: 'sin' }); return }
    if (v.cantidad === null || v.fuera_confirmado || v.fuera || recontar) { setPregunta(null); alPasar(); return }
    const cantidad = v.cantidad
    if (pregunta) setTeclado(alAbrir(p, v))          // viene de «¿Son gramos?»: el teclado vuelve con el número que se revisa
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
        alPasar()
      }
    }
    const espera = window.setTimeout(() => seguir(null), fuente.esperaVezMs ?? 2500)
    void fuente.vezPasada(lugar.id, p.id, cantidad)
      .then(r => seguir(r.ok && r.data.fuera ? { fecha: r.data.fecha, cantidad: r.data.cantidad } : null))
      .catch(() => seguir(null))
      .finally(() => window.clearTimeout(espera))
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
    const revisa = teclado?.tecleado || lugar.envio?.reconteo && !lugar.envio.pedido || pendienteDe(v, producto) !== null
    if (revisa && resuelto(v)) revisar(producto, v); else siguiente(producto.id)
  }

  /**
   * «Guardar y seguir» con algo tecleado sin «Listo»: pasa por las mismas preguntas que «Listo» y después guarda; si aparece
   * una, se queda en el lugar para responderla.
   */
  function guardarYSeguir(aMedias = false) {
    const turno = ++guardado.current
    const v = producto && teclado?.tecleado && !pregunta && !preguntando ? valores[producto.id] : undefined
    if (!producto || !v || v.cantidad === null) { void guardarLugar(aMedias); return }
    setAviso(null)
    revisar(producto, v, () => { if (guardado.current === turno) void guardarLugar(aMedias) })
  }

  /**
   * B2 · «Guardar y seguir»: manda SOLO lo tocado acá como parcial (la base lo fusiona con lo ya guardado: 267) y pasa al
   * siguiente lugar. Sin nada tocado, solo pasa. El reconteo de un aprobado no sale a medias (256): queda en el aparato
   * y se manda completo con «Terminar conteo».
   */
  async function guardarLugar(aMedias: boolean) {
    const irA = proximo?.id ?? null
    // 302: con el lugar empezado y productos sin respuesta, primero se pide elegir uno por uno. Un lugar sin nada, solo pasa.
    if (!aMedias && faltan.length > 0 && faltan.length < totalDe(lugar, valores)) { setAviso(null); setPreguntando(new Set(faltan.map(p => p.id))); return }
    if (reconteoDeAprobado) {
      if (sinGuardar) { setAviso({ texto: 'Un reconteo se manda completo y este navegador no guarda lo tecleado: no cierres la app hasta «Terminar conteo».', productos: [] }); return }
      await onGuardar(null, irA, irA ? undefined : RECONTEO_A_MEDIAS)
      return
    }
    const soloTocados = Object.fromEntries(Object.entries(valores).filter(([k, v]) => tocados.has(k) && resuelto(v) && aca(k)))
    const pend = lugar.productos.filter(p => pendienteDe(valores[p.id] ?? VACIO, p) !== null)
    if (pend.length > 0) {
      setAviso({ texto: `Hay ${pend.length === 1 ? 'un número' : `${pend.length} números`} para revisar: corregilo o confirmalo.`, productos: pend.map(p => p.id) })
      abrir(pend[0])
      return
    }
    if (Object.keys(soloTocados).length === 0) { await onGuardar(null, irA); return }
    const r = armarEnvio({ id: nuevoId(), lugar, empleado_id: empleado, tipo: 'parcial', valores: soloTocados, enviado_en: ahora().toISOString(), ...(recontar ? { reconteo: marcaReconteo(recontar) } : {}) })
    if (!r.ok) { setAviso({ texto: r.texto, productos: r.productos }); return }
    setEnviando(true)
    const quedo = await onGuardar({ id: r.envio.id, modo: fuente.modo, local: fuente.local, area: catalogo.area, fecha_catalogo: fecha,
      envio: r.envio, creado_en: new Date().toISOString(), intentos: 0, estado: 'pendiente' }, irA)
    if (!quedo) { setEnviando(false); setAviso({ texto: NO_SE_GUARDO_EN_APARATO, productos: [] }) }
  }

  const marcados = new Set(aviso?.productos ?? [])
  /** El renglón de un producto. 339: el que hoy no toca no ofrece «No hay» ni «No está»: vacío, no falta. */
  const fila = (p: ProductoConteo) => {
      const v = valores[p.id] ?? VACIO
      const pend = p.id === activo && teclado?.tecleado && !pregunta ? null : pendienteDe(v, p)   // mientras teclea, todavía no
      return (
        <li key={p.id} className="cnt-producto-fila" data-testid={`renglon-${p.id}`} ref={el => { if (el) filas.current.set(p.id, el); else filas.current.delete(p.id) }}>
          <button type="button" data-testid={`prod-${p.id}`}
            className={`cnt-producto${p.id === activo ? ' activo' : ''}${pend ? ' revisar' : ''}${marcados.has(p.id) ? ' marcado' : ''}`}
            onClick={() => { if (buscando) elegir(p); else abrir(p) }}>
            <span className="cnt-producto-nombre">{p.nombre}{buscando && !toca(p) && <small className="cnt-nota"> · hoy no toca</small>}</span>
            <span className="cnt-producto-valor" data-testid={`valor-${p.id}`}>{valorTexto(v)} <small>{v.no_esta ? '· cambiar' : unidadTexto(p)}</small></span>
            {pend && <span className="cnt-revisar">Revisar</span>}
          </button>
          {puedeSumar && !buscando && v.cantidad !== null && (
            <button type="button" className="cnt-sumar" data-testid={`sumar-${p.id}`} aria-label={`Sumar a ${p.nombre}`}
              onClick={() => abrir(p, true)}>+</button>
          )}
          {toca(p) && aceptaNoEsta && !buscando && (v.cantidad === null || v.cantidad === 0) && (
            <span className="cnt-salidas">
              <Salidas p={p} valor={v} onResponder={responderAca} />
            </span>
          )}
        </li>
      )
  }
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
        <div className="cnt-pie cnt-terminar">
          {faltan.length === 0
            ? <button type="button" className="cnt-accion primaria" disabled={enviando} data-testid="guardar-seguir" onClick={() => guardarYSeguir()}>{seguir}</button>
            : <button type="button" className="cnt-accion" disabled={enviando} data-testid="guardar-a-medias" onClick={() => guardarYSeguir(true)}>Todavía no terminé: guardar a medias</button>}
          <button type="button" className="cnt-accion texto" onClick={() => setPreguntando(null)}>Volver al lugar</button>
        </div>
      </section>
    )
  }
  return (
    <section className="cnt-paso cnt-lugar-pantalla" data-testid="pantalla-lugar" data-apurado={apurado || undefined} {...toques}
      style={{ paddingBottom: buscando ? '1rem' : altoHoja, ['--cnt-hoja-alto' as string]: `${altoHoja}px` } as CSSProperties}>
      <header className="cnt-encabezado">
        <button type="button" className="cnt-link" onClick={onVolver}>‹ {aCerrar ? 'Cerrar conteo' : 'Lugares'}</button>
        <div>
          <div className="cnt-area">{lugar.nombre}</div>
          <div className="cnt-fecha">{NOMBRE_AREA[catalogo.area]} · {fechaLarga(fecha)}</div>
        </div>
      </header>
      {sinGuardar && <Aviso tipo="atencion" titulo="Este navegador no guarda lo tecleado.">Si se cierra, se pierde: enviá apenas termines.</Aviso>}
      {recontar && (
        <div data-testid="reconteo-a-ciegas"><Aviso tipo="info" titulo={`Reconteo${recontar.pedido && motivo ? `: ${motivo}` : ''}.`}>
          {lugar.productos.length === 1 ? 'Contá de nuevo solo este producto' : `Contá de nuevo solo estos ${lugar.productos.length} productos`}, como si fuera la primera vez. El número anterior no se muestra; lo demás del lugar queda como está.
        </Aviso></div>
      )}
      {sinComprobar && !recontar && (
        <div data-testid="sin-comprobar"><Aviso tipo="atencion" titulo="Sin señal: esta es la última lista que tiene la tablet.">No sabemos si pidieron volver a contar algo de este lugar. Podés contar igual: se guarda y sale solo.</Aviso></div>
      )}
      {pedidos.length > 0 && (
        <div data-testid="pedido-nuevo"><Aviso tipo="atencion" titulo={`El encargado pidió volver a contar ${listaCorta(pedidos)}.`}>Se cuenta aparte: guardá lo que tenés acá y volvé a entrar al lugar.</Aviso></div>
      )}
      {reconteoDeAprobado && (
        <Aviso tipo="atencion" titulo="Reconteo: se manda completo.">
          Contá todos los productos; sale con «Terminar conteo» en Lugares. Hasta entonces sigue valiendo el conteo aprobado.
        </Aviso>
      )}
      {!(recontar && lugar.productos.length <= 8) && <div className={`cnt-buscador${buscando ? ' abierto' : ''}`} data-testid="buscador">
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
      </div>}
      {hayBusqueda && (
        <p className="cnt-nota" role="status" data-testid="buscador-resumen">
          {resultados.length === 0 && noSeCuentan.length > 0 ? `${listaY(noSeCuentan.map(p => p.nombre))}: no se ${noSeCuentan.length === 1 ? 'cuenta' : 'cuentan'}.`
            : resultados.length === 0 ? `Ningún producto de ${lugar.nombre} coincide con «${buscado.trim()}».`
            : resultados.length === 1 ? 'Un producto coincide: tocalo para contarlo.' : `${resultados.length} productos coinciden: tocá el que buscás.`}
        </p>
      )}
      <ol className="cnt-productos">
        {resultados.map(p => fila(p))}
      </ol>
      {!buscando && tocan.length === 0 && otroDia.length > 0 && <p className="cnt-quien" data-testid="nada-hoy">Hoy no toca contar nada acá. Si querés, contá igual lo de abajo.</p>}
      {!buscando && sobran.length > 0 && <SobranConNumero>{sobran.map(fila)}</SobranConNumero>}
      {!buscando && otroDia.length > 0 && <HoyNoSeCuentan productos={otroDia} valores={valores} abrir={tocan.length === 0 || otroDia.some(p => p.id === activo)}>{otroDia.map(fila)}</HoyNoSeCuentan>}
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

      {/* Hoja fija abajo (fix celular): teclado, preguntas y «Guardar y seguir» siempre a la vista. La lista
          lleva abajo el espacio que tapa la hoja y el producto activo se desplaza a la vista. */}
      <div className="cnt-hoja" ref={hojaRef} data-testid="hoja-conteo" hidden={buscando}>
        <div className="cnt-hoja-cuerpo">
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
          {pregunta?.tipo === 'paquete' && (
            // 287: «¿Contaste en gramos?» en un producto que se cuenta por paquete. No bloquea: «Sí, son N» lo deja pasar.
            <div className="cnt-pregunta" role="dialog" aria-label={textoPaquete(pregunta.producto, pregunta.valor.cantidad).titulo} data-testid="pregunta-paquete">
              <p><strong>{textoPaquete(pregunta.producto, pregunta.valor.cantidad).titulo}</strong> Anotaste {numeroTexto(pregunta.valor.cantidad)} de {pregunta.producto.nombre}. {textoPaquete(pregunta.producto, pregunta.valor.cantidad).cuerpo}</p>
              <div className="cnt-pie">
                <button type="button" className="cnt-accion" onClick={() => abrir(pregunta.producto)}>Corregir</button>
                <button type="button" className="cnt-accion" onClick={() => revisar(pregunta.producto, { ...pregunta.valor, gramos_confirmado: true })}>
                  {textoPaquete(pregunta.producto, pregunta.valor.cantidad).si}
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
                <button type="button" className="cnt-accion" onClick={() => abrir(pregunta.producto)}>Corregir</button>
                <button type="button" className="cnt-accion primaria" onClick={() => {
                  fijar(pregunta.producto, { ...pregunta.valor, fuera_confirmado: true }); setPregunta(null); siguiente(pregunta.producto.id)
                }}>Sí, son {numeroTexto(pregunta.valor.cantidad)}</button>
              </div>
            </div>
          )}

          {enTeclado && teclado && (
            <div className="cnt-teclado-caja" data-testid="teclado-caja" aria-busy={revisando}>
              <div className="cnt-teclado-titulo">
                <div className="cnt-teclado-producto">{enTeclado.nombre}{teclado.sumando && ' · sumar'}</div>
                <span className="cnt-teclado-estado" role="status">{revisando ? 'Revisando…' : apurado ? 'Muy rápido: tecleá de nuevo' : ''}</span>
              </div>
              {teclado.sumando && (
                <p className="cnt-suma" data-testid="suma-vista" aria-live="polite">
                  {valorTexto(teclado.antes)} + {teclado.tecleado ? valorTexto(valorDesde(teclado.texto, teclado.fraccion)).replace('—', '…') : '…'} = <strong>
                    {valorTexto(numeroQueSeVe(teclado, enTeclado))}</strong> <small>{enTeclado.unidad}</small>
                </p>
              )}
              <Teclado texto={teclado.texto} fraccion={teclado.fraccion} conFraccion={admiteFraccion(enTeclado)} unidad={unidadTexto(enTeclado)}
                intacto={teclado.cargado && !teclado.tecleado && !revisando}
                onTecla={k => escribir(enTeclado, conTecla(teclado, k))} onFraccion={f => escribir(enTeclado, conFraccion(teclado, f))}
                // A2: sumando, «No hay (0)» dejaría el producto en 0 (no suma nada): no se ofrece
                onNoHay={teclado.sumando ? undefined : () => { setTeclado(alAbrir(enTeclado, NO_HAY)); revisar(enTeclado, conNuevoValor(valores[enTeclado.id] ?? VACIO, NO_HAY)) }}
                onVaciar={() => { setTeclado(alAbrir(enTeclado, VACIO)); fijar(enTeclado, VACIO) }}
                onListo={listo} />
            </div>
          )}

          {aviso && <Aviso tipo="atencion" titulo={aviso.texto} />}
          <div className="cnt-pie">
            <button type="button" className="cnt-accion primaria cnt-guardar-seguir" disabled={enviando} data-testid="guardar-seguir"
              onClick={() => guardarYSeguir(aCerrar && !lugar.envio?.reconteo && !recontar?.pedido)}>
              {proximo ? `Guardar y seguir → ${proximo.nombre}` : aCerrar ? 'Guardar y volver a Cerrar conteo' : 'Guardar y volver a Lugares'}
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}
