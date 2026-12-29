/**
 * Recetario → Pendientes → «Confirmar qué receta es cada cosa que se vende» (antes, «Ligar lo que se vende») (PR 7, §2.4): qué ficha es cada cosa que vende el PoS. Un toque liga, en UN
 * lote, lo que está marcado; «Deshacer» devuelve lo que había.
 *
 *  · Vienen marcadas solo «mismo nombre» y «no gasta producto» (`estaMarcada`). «Sí» marca una parecida; no liga sola.
 *  · Marcar fija la decisión que se está viendo. Lo que viene marcado solo y cambia al releer se desmarca (`reconciliar`).
 *  · Doble toque: un candado en memoria y el mismo id de lote.
 *  · Un envío sin respuesta (hay tope): sus filas quedan fijas y no se manda nada más hasta saber si entró
 *    (`envio/envioEnDuda.ts`): se comprueba, se manda lo mismo con el mismo id, o se cancela. Si el cancelado llega tarde
 *    igual, se dice qué quedó ligado, con «Deshacer»; por eso se vigila un rato.
 *  · Salir no pierde nada: lo elegido queda en `borrador.ts`. Los envíos en duda y los cancelados, además, en el aparato: se
 *    anotan antes de mandar y sobreviven a cerrar la app.
 *  · Dos personas a la vez: antes de mandar se relee lo ligado; lo que otro tocó desde que se leyó la lista no se manda y se
 *    dice. La base no compara con lo visto: si coinciden en el mismo instante vale el último, y acá se avisa (`pisados`).
 *  · Sin señal se ve la última lista y no se liga nada (§2.8).
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { deshacerVinculos, leerCandidatos, leerSalud, leerVendidos, leerVinculos, ligarVenta } from '../../../shared/api/recetarioVinculos'
import AvisoEnDuda from '../envio/AvisoEnDuda'
import { comprobarEnvio, mandarEnvio, type Duda } from '../envio/envioEnDuda'
import { TITULO as RENGLON, type Salud } from '../salud/saludLogica'
import HojaDecidir from './HojaDecidir'
import { codigosDe, fijasDe, guardarBorrador, idNuevo, leerBorrador, sinMandar, vistoDe, type Borrador, type Pendiente } from './borrador'
import { comoPreparacion, SECCIONES, type Ficha, type Porque, type Producto, type Seccion, type Vendido } from './sugerencias'
import {
  AVISO_LOTE, armarFilas, cambiadosDespues, cantidad, decididos, decisionDe, decisionDeFila, decisionTexto, estaMarcada, filaParaLaBase, fraseDeshecho, fraseLigados, huellas, motivoTexto,
  pct, pisados, reconciliar, reubicar, seDanDeBaja, separarCambiados, vendidosSinDecidir, vinculoTexto,
  type Decision, type Eleccion, type Fila, type Lista, type ResultadoLote, type Vinculo, type Vinculos,
} from './ventaLogica'

interface Datos { salud: Salud; vinculos: Vinculos; filas: Fila[]; visto: ReadonlyMap<string, string>; completa: boolean; fichas: Ficha[]; preparaciones: Ficha[]; productos: Producto[] }
interface Aviso { tipo: 'ok' | 'error'; texto: string; deshacer?: string; detalles?: string[]; /** Ya se sabe que entró este lote y solo falta releer la lista. */ faltaReleer?: string }

const TITULO: Record<Seccion, string> = {
  mismo_nombre: 'Mismo nombre que una ficha', se_parece: 'Se parece a una ficha', tal_cual: 'Parece que se vende tal cual',
  no_gasta: 'No gasta producto', sin_ficha: 'Se vende y no tiene ficha',
}
const PORQUE: Partial<Record<Porque, string>> = {
  para_llevar: 'el mismo, para llevar', otro_tamano: 'otro tamaño: mirá las porciones', varias_iguales: 'hay más de una ficha con ese nombre',
}
/** Un envío cancelado que entra lo hace en segundos: se mira cada tanto, por un rato. */
export const VIGILAR_CADA_MS = 15_000
export const VIGILAR_HASTA_MS = 180_000
const cuando = (iso: string) => new Intl.DateTimeFormat('es-CR', { timeZone: 'America/Costa_Rica', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
type Ocupado = 'ligando' | 'comprobando' | 'deshaciendo'

export default function LigarVenta({ local, rol, usuario, empezarEn = 'sinDecidir', onOcupado, onVolver }: {
  local: string; rol: string; usuario: string; empezarEn?: Lista; onOcupado: (o: boolean) => void; onVolver: () => void
}) {
  const [datos, setDatos] = useState<Datos | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [lista, setLista] = useState<Lista>(empezarEn)
  // Lo elegido vive en el borrador (sobrevive a cambiar de local, pestaña o módulo); el estado es su copia para dibujar.
  const borrador = useCallback(() => leerBorrador(usuario, local), [usuario, local])
  const [copia, setCopia] = useState<Borrador>(borrador)
  const guardar = useCallback((x: Partial<Borrador>) => { guardarBorrador(usuario, local, x); setCopia(leerBorrador(usuario, local)) }, [usuario, local])
  const [retomadas, setRetomadas] = useState(() => sinMandar(borrador()))
  const [nota, setNota] = useState<string[]>([])
  const [hoja, setHoja] = useState<{ codigo: string; paso: 'menu' | 'tal_cual' } | null>(null)
  const [aviso, setAviso] = useState<Aviso | null>(null)
  const [ocupado, setOcupadoAca] = useState<Ocupado | null>(null)
  const [duda, setDuda] = useState<Duda>('sin_saber')
  const [enLinea, setEnLinea] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false))
  const enCurso = useRef(false)
  const vivo = useRef(true)
  const pedido = useRef(0)
  const datosRef = useRef<Datos | null>(null)
  // El botón está siempre a mano pero el aviso sale arriba: con 250 filas no se vería qué pasó ni «Deshacer».
  const avisoRef = useRef<HTMLDivElement>(null)
  useEffect(() => { if (aviso) avisoRef.current?.scrollIntoView?.({ block: 'center' }) }, [aviso])
  const dudaRef = useRef<HTMLDivElement>(null)
  const enDuda = copia.pendiente !== null && ocupado === null
  useEffect(() => { if (enDuda) dudaRef.current?.scrollIntoView?.({ block: 'center' }) }, [enDuda])

  const empezar = (que: Ocupado) => {
    if (enCurso.current) return false
    enCurso.current = true; setOcupadoAca(que); onOcupado(true)
    return true
  }
  const terminar = () => { enCurso.current = false; if (vivo.current) { setOcupadoAca(null); onOcupado(false) } }
  const cambiar = useCallback((en: Lista, f: (m: Map<string, Eleccion>) => void) => {
    const m = new Map(borrador().elecciones[en])
    f(m)
    guardar({ elecciones: { ...borrador().elecciones, [en]: m } })
  }, [borrador, guardar])

  /** Lee todo y revisa qué elecciones siguen valiendo. Si mientras tanto se pidió otra lectura, gana la última pedida: esta no
   *  toca la pantalla. `contado`: el envío que ya se sabe que entró; recién si se pudo releer deja de estar en duda (si la
   *  persona sale antes, se vuelve a contar cuando entre). `nuestros`: lo que deshizo uno mismo. */
  const cargar = useCallback(async ({ contado, nuestros = [] }: { contado?: ResultadoLote; nuestros?: readonly string[] } = {}): Promise<Datos | null> => {
    const n = ++pedido.current
    const vale = () => vivo.current && n === pedido.current
    const [s, v, c] = await Promise.all([leerSalud(local, 30, 'No se pudo leer lo que se vende. Probá de nuevo en un rato.'), leerVinculos(local), leerCandidatos(local)])
    const mal = [s, v, c].find(r => !r.ok)
    if (!s.ok || !v.ok || !c.ok) { if (vale() && mal && !mal.ok) setError(mal.error); return null }
    const ventas = await leerVendidos(local, s.dato.desde, s.dato.hasta)
    if (!vale()) return null
    const ligados = new Set(v.dato.codigos.map(x => x.codigo))
    const visto = huellas(v.dato.codigos)
    const vendidos = vendidosSinDecidir(s.dato.sinDecidir, ventas, ligados)
    const d: Datos = { salud: s.dato, vinculos: v.dato, filas: armarFilas(vendidos, c.dato.fichas, c.dato.productos), visto,
      completa: ventas !== null || s.dato.sinDecidirTotal <= s.dato.sinDecidir.length, ...c.dato }
    const b = borrador()
    const fijas = new Set(fijasDe(b))
    if (contado && b.pendiente) for (const x of codigosDe(b.pendiente)) if (!b.enCola.some(y => codigosDe(y).includes(x))) fijas.delete(x)
    const e = { sinDecidir: new Map(b.elecciones.sinDecidir), decididos: new Map(b.elecciones.decididos) }
    // Lo ligado sale de la lista; lo rechazado queda sin marcar, con lo que se había elegido (salvo que esa ficha ya no esté: ahí
    // vuelve a la propuesta de hoy).
    for (const f of contado?.filas ?? []) {
      e.sinDecidir.delete(f.codigo); e.decididos.delete(f.codigo)
      if (f.resultado === 'rechazado' && b.pendiente) e[b.pendiente.lista].set(f.codigo, { decision: f.motivo === 'ficha_no_existe' ? null : b.pendiente.decisiones.get(f.codigo) ?? null, marca: false })
    }
    // Un envío en duda de antes de cerrar la app: se vuelve a ver lo que se había mandado.
    let revivido: Pendiente | null = null
    if (b.pendiente && !contado && b.pendiente.decisiones.size === 0) {
      revivido = { ...b.pendiente, decisiones: new Map(b.pendiente.filas.map(f => [String(f.codigo), decisionDeFila(f, c.dato.fichas, c.dato.productos)])) }
      for (const [x, decision] of revivido.decisiones) e[revivido.lista].set(x, { decision, marca: true })
    }
    // Un envío cancelado que llegó tarde no es «de otro»: lo que se eligió después sigue en pie.
    const mover = new Set(nuestros)
    for (const x of b.cancelados) for (const w of v.dato.codigos) {
      if (w.lote !== x.lote || fijas.has(w.codigo) || visto.get(w.codigo) === b.visto?.get(w.codigo)) continue
      mover.add(w.codigo)
      const igual = JSON.stringify(x.decisiones.get(w.codigo))
      for (const m of [e.sinDecidir, e.decididos]) if (m.has(w.codigo) && JSON.stringify(m.get(w.codigo)!.decision) === igual) m.delete(w.codigo)
    }
    const propios = new Set([...mover, ...fijas, ...(contado?.filas ?? []).map(f => f.codigo)])
    const r = reconciliar({ filas: datosRef.current?.filas ?? [], visto: b.visto }, d, reubicar(e, mover, ligados), propios)
    // Lo del envío en duda se sigue comparando con lo que había al mandarlo.
    const queda = new Map(visto)
    for (const c of fijas) { const h = vistoDe(b, c); if (h === undefined) queda.delete(c); else queda.set(c, h) }
    guardar({ elecciones: r.elecciones, visto: queda, ...(contado ? { pendiente: null } : revivido ? { pendiente: revivido } : {}) }); datosRef.current = d
    const nombre = nombrador(d)
    const dice = [
      ...(r.deOtro.length > 0 ? [`Lo que tenías marcado cambió mientras tanto, y se desmarcó: ${r.deOtro.map(nombre).join(', ')}. Miralo en «Ya decididos».`] : []),
      ...(r.cambiaron.length > 0 ? [`La propuesta cambió al releer la lista y quedó sin marcar, para que la mires: ${r.cambiaron.map(nombre).join(', ')}.`] : []),
    ]
    setError(null); setDatos(d)
    if (dice.length > 0) setNota(x => [...x, ...dice])
    return d
  }, [local, borrador, guardar])

  const entro = useRef<Aviso | null>(null)
  /** Resuelve el envío en duda: lo manda (la primera vez o de nuevo, siempre igual) o solo comprueba si entró. */
  async function resolver(p: Pendiente, como: typeof mandarEnvio | typeof comprobarEnvio) {
    const s = await como<ResultadoLote>({
      lote: p.lote, mandar: () => ligarVenta(p.lote, local, p.filas),
      lotes: async () => { if (vivo.current) setOcupadoAca('comprobando'); return (await cargar())?.vinculos.lotes.map(l => l.id) ?? null },
    })
    if (!vivo.current) return   // salió: sigue en duda y se comprueba al volver
    if (s.que === 'entro') await contar(s.r, p)
    else if (s.que === 'rechazado') { guardar({ pendiente: null }); setAviso({ tipo: 'error', texto: s.error, detalles: p.deOtro }) }
    else if (entro.current?.faltaReleer === p.lote && s.que === 'sin_saber') setAviso(entro.current)   // ya se sabía que entró: eso no vuelve a estar en duda
    else { setDuda(s.que); setAviso(p.deOtro.length > 0 ? { tipo: 'error', texto: p.deOtro.join(' ') } : null) }
  }
  /** Al volver la señal, al volver a la pantalla o con «Comprobar ahora». Toma el candado: un toque a la vez no se cruza. */
  async function comprobar() {
    const p = borrador().pendiente
    if (!p || !empezar('comprobando')) return
    try { await resolver(p, comprobarEnvio) } finally { terminar() }
  }
  async function reintentar() {
    const p = borrador().pendiente
    if (!p || !empezar('comprobando')) return
    try {
      const d = await cargar()
      if (!vivo.current) return
      if (!d) { setDuda('sin_saber'); return }
      // Si mientras tanto se ligó otra cosa, mandar lo mismo la pisaría.
      const { cambiados } = separarCambiados(codigosDe(p).map(codigo => ({ codigo })), p.visto, d.visto)
      if (cambiados.length > 0 && !d.vinculos.lotes.some(l => l.id === p.lote)) {
        setDuda('no_entro')
        setAviso({ tipo: 'error', texto: `No se mandó de nuevo: mientras tanto cambió ${cambiados.map(nombrador(d)).join(', ')}. Cancelá el envío y elegí de nuevo.` })
        return
      }
      setOcupadoAca('ligando')
      await resolver(p, mandarEnvio)
    } finally { terminar() }
  }
  async function cancelar() {
    const p = borrador().pendiente
    if (!p || !empezar('comprobando')) return
    guardar({ pendiente: null, cancelados: [...borrador().cancelados, { lote: p.lote, en: Date.now(), filas: p.filas, decisiones: p.decisiones }] })
    setAviso({ tipo: 'ok', texto: 'Envío cancelado: ya podés cambiarlo. Si igual llega tarde, te lo digo acá.' })
    try { await cargar() } finally { terminar() }
  }
  const olvidarCancelado = (lote: string) => guardar({ cancelados: borrador().cancelados.filter(c => c.lote !== lote) })
  const comprobarRef = useRef(comprobar)
  useEffect(() => { comprobarRef.current = comprobar })

  useEffect(() => {
    vivo.current = true
    void (borrador().pendiente ? comprobarRef.current() : cargar())
    return () => { vivo.current = false; enCurso.current = false; onOcupado(false) }
  }, [cargar, borrador, onOcupado])
  useEffect(() => {
    const on = () => { setEnLinea(true); void comprobarRef.current() }
    const off = () => setEnLinea(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])
  // Un cancelado que entra después de lo nuevo lo pisa sin que esta pantalla se entere: se mira cada tanto, por un rato.
  const { cancelados } = copia
  useEffect(() => {
    if (cancelados.length === 0) return
    const t = setInterval(() => {
      const vivos = cancelados.filter(c => Date.now() - c.en < VIGILAR_HASTA_MS)
      if (vivos.length === 0) { clearInterval(t); return }
      if (enCurso.current || borrador().pendiente) return   // con un envío en duda lo mira la comprobación
      void leerVinculos(local).then(r => {
        const b = borrador()
        if (r.ok && vivo.current && !enCurso.current && r.dato.codigos.some(x => vivos.some(c => c.lote === x.lote) && !(b.visto?.get(x.codigo) ?? '').split('|').includes(x.id))) {
          setAviso(null)   // «N ligados» ya no es cierto: ahora manda el cartel del que llegó tarde
          void cargar()
        }
      })
    }, VIGILAR_CADA_MS)
    return () => clearInterval(t)
  }, [cancelados, local, borrador, cargar])
  // Cerrar o recargar sí pierde lo elegido: pregunta el navegador.
  const porPerder = sinMandar(copia) > 0 || copia.pendiente !== null
  useEffect(() => {
    if (!porPerder) return
    const f = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', f)
    return () => window.removeEventListener('beforeunload', f)
  }, [porPerder])

  const yaDecididos = useMemo(() => (datos ? decididos(datos.vinculos)
    .sort((a, b) => Number(b.vale.cambioDeNombre) - Number(a.vale.cambioDeNombre) || nombreDe(a.vale).localeCompare(nombreDe(b.vale), 'es')) : []), [datos])

  const comoPrep = useMemo(() => new Map((datos?.filas ?? []).flatMap(f => {
    const p = f.s.seccion === 'mismo_nombre' ? null : comoPreparacion(f.v, datos!.preparaciones)
    return p ? [[f.v.codigo, p.nombre] as const] : []
  })), [datos])

  const elegir = useCallback((codigo: string, e: Eleccion | null) => cambiar(lista, m => { if (e) m.set(codigo, e); else m.delete(codigo) }), [cambiar, lista])
  const abrir = useCallback((codigo: string, paso: 'menu' | 'tal_cual') => setHoja({ codigo, paso }), [])

  if (!datos) {
    return error
      ? <div role="alert" className="sal-aviso error"><span>{error}</span><button type="button" className="sal-btn" onClick={() => { setError(null); void (borrador().pendiente ? comprobar() : cargar()) }}>Reintentar</button></div>
      : <div className="module-loading"><span className="loading-mark">譜</span></div>
  }
  const d = datos
  const filas = d.filas
  const elec = copia.elecciones[lista]
  const fijas = fijasDe(copia)
  const quieto = ocupado !== null || !enLinea || copia.pendiente !== null

  // Lo que se manda: solo lo de la lista que se está viendo.
  const marcadas: { codigo: string; pct: number; decision: Decision }[] = lista === 'sinDecidir'
    ? filas.filter(f => !fijas.has(f.v.codigo) && estaMarcada(f, elec.get(f.v.codigo))).map(f => ({ codigo: f.v.codigo, pct: f.v.pct, decision: decisionDe(f, elec.get(f.v.codigo))! }))
    : yaDecididos.flatMap(({ vale }) => { const e = elec.get(vale.codigo); return e?.marca && e.decision && !fijas.has(vale.codigo) ? [{ codigo: vale.codigo, pct: 0, decision: e.decision }] : [] })
  const parte = marcadas.reduce((s, m) => s + m.pct, 0)

  async function ligar() {
    if (marcadas.length === 0 || borrador().pendiente || !empezar('ligando')) return
    setAviso(null); setNota([]); setRetomadas(0)
    try { await mandar() } finally { terminar() }
  }
  async function mandar() {
    // Dos personas a la vez: lo que alguien ligó o cambió desde que se leyó esta lista no se manda.
    const ahora = await leerVinculos(local)
    if (!vivo.current) return   // salió antes de mandar: lo elegido sigue en el borrador
    if (!ahora.ok) { setAviso({ tipo: 'error', texto: `${ahora.error} No se ligó nada.` }); return }
    const { van, cambiados } = separarCambiados(marcadas, d.visto, huellas(ahora.dato.codigos))
    // Llegó el que se había cancelado: es lo nuestro, no de otra persona. Se muestra antes de mandar algo encima.
    if (ahora.dato.codigos.some(x => cambiados.includes(x.codigo) && cancelados.some(c => c.lote === x.lote))) {
      await cargar()
      setAviso({ tipo: 'error', texto: 'No se ligó nada: justo llegó el envío que habías cancelado. Lo que elegiste después sigue marcado: miralo y tocá de nuevo.' })
      return
    }
    const deOtro = cambiados.length === 0 ? [] : [`Otra persona acaba de decidir ${cambiados.length === 1 ? 'este código, y no se tocó' : 'estos códigos, y no se tocaron'}: ${cambiados.map(nombrador(d)).join(', ')}.`]
    // Se desmarcan: si no, el segundo toque pisaría lo de la otra persona.
    if (cambiados.length > 0) cambiar(lista, m => { for (const c of cambiados) m.delete(c) })
    if (van.length === 0) {
      await cargar()
      setAviso({ tipo: 'error', texto: 'No se ligó nada.', detalles: deOtro })
      return
    }
    // Lo que se acepta es lo que se ve al tocar: queda fijo, también lo que venía marcado solo.
    cambiar(lista, m => { for (const x of van) m.set(x.codigo, { decision: x.decision, marca: true }) })
    const p: Pendiente = { ...idNuevo(), filas: van.map(m => filaParaLaBase(m.codigo, m.decision)), lista,
      decisiones: new Map(van.map(m => [m.codigo, m.decision])), visto: d.visto, deOtro, conDecision: d.salud.conDecision }
    guardar({ pendiente: p })   // también en el aparato, antes de mandar: si se cierra la app, la duda sigue
    await resolver(p, mandarEnvio)
  }
  /** Lo que pasó con cada fila. */
  async function contar(r: ResultadoLote, p: Pendiente) {
    const despues = await cargar({ contado: r })
    if (!vivo.current) return
    const nombre = nombrador(despues ?? datosRef.current)
    // La respuesta repetida cuenta lo que pasó ENTONCES: si alguien ya lo deshizo, no está ligado.
    if (r.repetido && r.ligados > 0 && despues && !despues.vinculos.lotes.some(l => l.id === r.lote)) {
      setAviso({ tipo: 'error', texto: 'Ese lote se ligó y después alguien lo deshizo: no quedó ligado.' }); return
    }
    const otros = despues ? cambiadosDespues(r, despues.vinculos) : []
    const encima = pisados(r.filas, p.visto)
    // Entre lo que este lote reemplazó puede estar el que se canceló, si entró justo antes.
    const delCancelado = encima.filter(c => borrador().cancelados.some(x => codigosDe(x).includes(c) && despues?.vinculos.lotes.some(l => l.id === x.lote)))
    const deOtraPersona = encima.filter(c => !delCancelado.includes(c))
    const QUIEN = { vos: 'lo cambiaste vos en otro envío', otra: 'otra persona lo cambió', alguien: 'alguien lo cambió' }
    const detalles = [
      ...otros.map(x => `${nombre(x.codigo)}: se ligó, pero después ${QUIEN[x.quien]}. Ahora vale: ${x.ahora ? vinculoTexto(x.ahora) : 'nada, quedó sin decidir'}.`),
      ...p.deOtro,
      ...r.filas.filter(f => f.resultado === 'rechazado').map(f => `${nombre(f.codigo)}: ${motivoTexto(f)}`),
      ...(delCancelado.length > 0 ? [`Justo antes había llegado el envío que cancelaste; quedó lo nuevo: ${delCancelado.map(nombre).join(', ')}.`] : []),
      ...(deOtraPersona.length > 0 ? [`Otra persona ligó lo mismo en el mismo momento y quedó lo tuyo: ${deOtraPersona.map(nombre).join(', ')}. Miralo con ella; «Deshacer» devuelve lo suyo.`] : []),
      ...r.filas.flatMap(f => f.avisos.map(a => `${nombre(f.codigo)}: ${AVISO_LOTE[a] ?? 'quedó ligado, pero falta un dato para costearlo.'}`)),
    ]
    if (!despues) {
      // Entró, pero no se pudo releer: un solo cartel. Las filas siguen fijas hasta ver cómo quedó.
      entro.current = { tipo: r.ligados > 0 ? 'ok' : 'error', detalles, faltaReleer: r.lote, texto: `${fraseLigados(r, null, null)} Falta releer la lista: hasta entonces quedan fijos.` }
      setAviso(entro.current)
      return
    }
    const quedan = r.ligados - otros.length
    setAviso({ tipo: quedan > 0 ? 'ok' : 'error', detalles, deshacer: quedan > 0 ? r.lote : undefined,
      texto: (r.repetido ? 'Lo que mandaste sí llegó. ' : '') + fraseLigados(r, p.conDecision, despues.salud.conDecision)
        + (otros.length > 0 ? ` Ojo: ${quedan === 0 ? 'ya no vale lo tuyo' : otros.length === 1 ? '1 ya cambió después' : `${otros.length} ya cambiaron después`} (abajo).` : '') })
  }
  async function deshacer(lote: string) {
    if (!empezar('deshaciendo')) return
    setNota([])
    try {
      const r = await deshacerVinculos(lote)
      if (r.ok && cancelados.some(c => c.lote === lote)) olvidarCancelado(lote)
      await cargar({ nuestros: d.vinculos.codigos.filter(x => x.lote === lote).map(x => x.codigo) })
      setAviso(r.ok ? { tipo: 'ok', texto: fraseDeshecho(r.dato) }
        : { tipo: 'error', texto: r.red ? 'No llegó la respuesta: puede que se haya deshecho o que no. Tocá «Deshacer» de nuevo: no se deshace dos veces.' : r.error, deshacer: r.red ? lote : undefined })
    } finally { terminar() }
  }

  const futurosDe = (codigo: string) => { const x = yaDecididos.find(y => y.vale.codigo === codigo); return x ? [x.vale, ...x.despues].filter(y => (y.desde ?? '') > d.vinculos.hoy) : [] }
  const enHoja = hoja && (lista === 'sinDecidir' ? filas.find(f => f.v.codigo === hoja.codigo)?.v : comoVendido(yaDecididos.find(x => x.vale.codigo === hoja.codigo)?.vale))
  const mismas = filas.filter(f => f.s.seccion === 'mismo_nombre' && !fijas.has(f.v.codigo))
  const tardios = cancelados.flatMap(c => { const cs = d.vinculos.codigos.filter(x => x.lote === c.lote).map(x => x.codigo); return cs.length > 0 ? [{ lote: c.lote, codigos: [...new Set(cs)] }] : [] })
  const mismasTodas = mismas.length > 0 && mismas.every(f => estaMarcada(f, elec.get(f.v.codigo)))
  return (
    <div>
      <button type="button" className="sal-btn" disabled={ocupado !== null} onClick={onVolver}>← Pendientes</button>
      <h2 style={{ fontSize: '1.05rem', margin: '0.75rem 0 0.25rem' }}>{RENGLON.sin_decidir}</h2>
      <p className="sal-gris" style={{ margin: '0 0 0.6rem' }}>
        Decí qué ficha es cada cosa que vende el PoS (últimos {d.salud.dias} días). Vale aunque la ficha siga en borrador. Con decisión hoy: <b data-testid="con-decision">{pct(d.salud.conDecision)}</b> de la venta.
      </p>
      <div role="group" aria-label="Lista" className="sal-fila-botones" style={{ marginBottom: '0.6rem' }}>
        <button type="button" className="sal-chip" aria-pressed={lista === 'sinDecidir'} disabled={ocupado !== null} onClick={() => setLista('sinDecidir')}>Sin decidir {d.completa ? filas.length : d.salud.sinDecidirTotal}</button>
        <button type="button" className="sal-chip" aria-pressed={lista === 'decididos'} disabled={ocupado !== null} onClick={() => setLista('decididos')}>Ya decididos {yaDecididos.length}</button>
      </div>
      {!enLinea && <p role="status" className="field-error" style={{ margin: '0 0 0.6rem' }}>Sin señal: ves la última lista. Ligar y deshacer esperan la señal.</p>}
      {error && enLinea && !aviso?.faltaReleer && <div role="alert" className="sal-aviso error"><span>{error} Lo que ves es la última lista.</span><button type="button" className="sal-btn" disabled={ocupado !== null} onClick={() => void (borrador().pendiente ? comprobar() : cargar())}>Reintentar</button></div>}
      {retomadas > 0 && <p role="status" data-testid="retomadas" className="sal-gris">Seguís donde habías quedado: tenés {retomadas === 1 ? '1 decisión' : `${retomadas} decisiones`} sin mandar.</p>}
      {nota.length > 0 && <div role="status" data-testid="nota" className="sal-aviso error"><span>{nota.join(' ')}</span></div>}
      <div ref={dudaRef}>
        {copia.pendiente && ocupado !== 'ligando' && aviso?.faltaReleer !== copia.pendiente.lote && (
          <AvisoEnDuda cuantos={copia.pendiente.filas.length} duda={duda} comprobando={ocupado === 'comprobando'} bloqueado={ocupado !== null || !enLinea}
            clase="sal-aviso error" claseBoton="sal-btn" onComprobar={() => void comprobar()} onReintentar={() => void reintentar()} onCancelar={() => void cancelar()} />
        )}
      </div>
      {tardios.map(t => (
        <div key={t.lote} role="status" data-testid="tardio" className="sal-aviso error">
          <span>Llegó tarde el envío que habías cancelado. Quedó ligado: {t.codigos.map(nombrador(d)).join(', ')}.{t.codigos.some(c => copia.elecciones.decididos.get(c)?.marca) ? ' Lo que elegiste después sigue marcado en «Ya decididos».' : ''}</span>
          <button type="button" className="sal-btn" disabled={quieto} onClick={() => void deshacer(t.lote)}>Deshacer</button>
          <button type="button" className="sal-btn" disabled={ocupado !== null} onClick={() => olvidarCancelado(t.lote)}>Entendido</button>
        </div>
      ))}
      {aviso && (
        <div ref={avisoRef} role="status" data-testid="aviso" className={`sal-aviso${aviso.tipo === 'error' ? ' error' : ''}`}>
          <span>{aviso.texto}</span>
          {aviso.faltaReleer && <button type="button" className="sal-btn" disabled={ocupado !== null || !enLinea} onClick={() => void comprobar()}>{ocupado === 'comprobando' ? 'Releyendo…' : 'Releer la lista'}</button>}
          {aviso.deshacer && <button type="button" className="sal-btn" disabled={quieto} onClick={() => void deshacer(aviso.deshacer!)}>Deshacer</button>}
          {aviso.detalles && aviso.detalles.length > 0 && <ul data-testid="detalles" style={{ flex: '1 1 100%', margin: 0, paddingLeft: '1.1rem', fontSize: '0.8rem' }}>{aviso.detalles.map((t, i) => <li key={i}>{t}</li>)}</ul>}
        </div>
      )}

      {lista === 'sinDecidir' && (
        <>
          {!d.completa && <p className="sal-gris">Ves los {filas.length} que más venden; el resto aparece cuando ligues estos.</p>}
          {filas.length === 0 && <p>{d.salud.vendidos === 0 ? 'No hay ventas del PoS en estos días: no se puede saber si falta algo.' : 'Todo lo que se vendió en estos días ya tiene su decisión.'}</p>}
          {SECCIONES.map(sec => {
            const fs = filas.filter(f => f.s.seccion === sec)
            if (fs.length === 0) return null
            return (
              <section key={sec} aria-label={TITULO[sec]} data-testid={`seccion-${sec}`}>
                <div className="lig-seccion">
                  <h3>{TITULO[sec]} <span className="sal-gris">· {fs.length} · {pct(fs.reduce((s, f) => s + f.v.pct, 0))} de la venta</span></h3>
                  {sec === 'mismo_nombre' && (
                    <button type="button" className="sal-btn" disabled={ocupado !== null} onClick={() => cambiar('sinDecidir', m => {
                      for (const f of mismas) m.set(f.v.codigo, mismasTodas ? { decision: m.get(f.v.codigo)?.decision ?? null, marca: false } : { decision: decisionDe(f, m.get(f.v.codigo)), marca: true })
                    })}>{mismasTodas ? 'Desmarcar todos' : 'Marcar todos'}</button>
                  )}
                </div>
                <ul className="sal-lista">
                  {fs.map(f => <FilaVenta key={f.v.codigo} f={f} prep={comoPrep.get(f.v.codigo) ?? null} e={elec.get(f.v.codigo)} bloqueada={ocupado !== null || fijas.has(f.v.codigo)} enDuda={fijas.has(f.v.codigo)} onElegir={elegir} onAbrir={abrir} />)}
                </ul>
              </section>
            )
          })}
        </>
      )}
      {lista === 'decididos' && (
        <ul className="sal-lista" data-testid="decididos">
          {yaDecididos.length === 0 && <li>Todavía no se ligó nada.</li>}
          {yaDecididos.map(({ vale, despues }) => (
            <FilaDecidida key={vale.codigo} v={vale} despues={despues} hoy={d.vinculos.hoy} e={elec.get(vale.codigo)} bloqueada={ocupado !== null || fijas.has(vale.codigo)} enDuda={fijas.has(vale.codigo)} onElegir={elegir} onAbrir={abrir} />
          ))}
        </ul>
      )}

      {(lista === 'sinDecidir' ? filas.length > 0 : marcadas.length > 0) && (
        <div className="lig-pie">
          {tardios.length > 0 && <p className="field-error" style={{ margin: '0 0 0.4rem' }}>Llegó un envío que habías cancelado: mirá el aviso de arriba.</p>}
          <button type="button" className="sal-btn fuerte" data-testid="ligar" disabled={quieto || marcadas.length === 0} onClick={() => void ligar()}>
            {ocupado === 'ligando' ? 'Ligando…' : ocupado === 'comprobando' ? 'Comprobando si entró…' : marcadas.length === 0 ? 'Ninguno marcado'
              : lista === 'decididos' ? (marcadas.length === 1 ? 'Guardar el cambio' : `Guardar los ${marcadas.length} cambios`)
                : `${marcadas.length === 1 ? 'Ligar el marcado' : `Ligar los ${marcadas.length} marcados`} · ${pct(parte)} de la venta`}
          </button>
        </div>
      )}

      {d.vinculos.lotes.some(l => l.ligados > 0) && (
        <section aria-label="Últimos lotes" data-testid="ultimos-lotes" style={{ marginTop: '1.25rem', fontSize: '0.82rem' }}>
          <div style={{ fontWeight: 600 }}>Últimos lotes (30 días)</div>
          <ul className="sal-lista">
            {d.vinculos.lotes.filter(l => l.ligados > 0).map(l => (
              <li key={l.id} className="sal-grupo-cab" style={{ padding: '0.3rem 0', borderBottom: '1px solid var(--c-linea)' }}>
                <span>{cuando(l.hechoEn)} · {l.ligados === 1 ? '1 ligado' : `${l.ligados} ligados`}{l.yo ? ' · lo hiciste vos' : ''}</span>
                {l.yo || rol !== 'manager'
                  ? <button type="button" className="sal-btn" disabled={quieto} onClick={() => void deshacer(l.id)}>Deshacer</button>
                  : <span className="sal-gris">Lo deshace quien lo hizo, el dueño o el contador</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {hoja && enHoja && (
        <HojaDecidir key={hoja.codigo} v={enHoja} paso={hoja.paso} fichas={d.fichas} preparaciones={d.preparaciones} productos={d.productos} hoy={d.vinculos.hoy} conFecha={lista === 'decididos'} futuros={futurosDe(hoja.codigo)}
          actual={lista === 'sinDecidir' ? decisionDe(filas.find(f => f.v.codigo === hoja.codigo)!, elec.get(hoja.codigo)) : elec.get(hoja.codigo)?.decision ?? null}
          onCerrar={() => setHoja(null)}
          onDecidir={dec => { elegir(hoja.codigo, { marca: true, decision: dec }); setHoja(null) }}
          onDespues={() => { elegir(hoja.codigo, lista === 'sinDecidir' ? { marca: false, decision: null } : null); setHoja(null) }} />
      )}
    </div>
  )
}

const nombreDe = (v: Vinculo) => v.nombreHoy ?? v.nombreAntes ?? v.codigo
const comoVendido = (v: Vinculo | undefined): Vendido | undefined => v && { codigo: v.codigo, nombre: nombreDe(v), pct: 0, vendidos: 0, categoria: null, seCobra: true }
const nombrador = (d: Datos | null) => {
  const m = new Map<string, string>([...(d?.vinculos.codigos ?? []).map(v => [v.codigo, nombreDe(v)] as const), ...(d?.filas ?? []).map(f => [f.v.codigo, f.v.nombre] as const)])
  return (c: string) => m.get(c) ?? c
}

type AlElegir = (codigo: string, e: Eleccion | null) => void
type AlAbrir = (codigo: string, paso: 'menu' | 'tal_cual') => void

const FilaVenta = memo(function FilaVenta({ f, prep, e, bloqueada, enDuda, onElegir, onAbrir }: {
  f: Fila; /** La ficha con ese nombre que está cargada como preparación. */ prep: string | null; e: Eleccion | undefined; bloqueada: boolean; enDuda: boolean; onElegir: AlElegir; onAbrir: AlAbrir
}) {
  const { v, s } = f
  const dec = decisionDe(f, e)
  const marcada = estaMarcada(f, e)
  // Marcar fija lo que se está viendo: si después cambia la sugerencia, lo aceptado sigue siendo esto.
  const aceptar = () => onElegir(v.codigo, { decision: dec, marca: true })
  const esLaSugerida = !e?.decision || (e.decision.tipo === 'receta' && e.decision.recetaId === s.ficha?.id)
  const porque = enDuda ? 'mandado, falta saber si entró' : e?.cambio ? 'la propuesta cambió: miralo antes de marcar' : esLaSugerida && s.porque ? PORQUE[s.porque] : undefined
  return (
    <li className="lig-fila" data-testid={`fila-${v.codigo}`}>
      <label className="lig-marca">
        <input type="checkbox" aria-label={`Marcar ${v.nombre}`} checked={marcada} disabled={bloqueada || dec === null}
          onChange={x => { if (x.target.checked) aceptar(); else onElegir(v.codigo, { decision: e?.decision ?? null, marca: false }) }} />
      </label>
      <div className="lig-que">
        <b>{v.nombre}</b> <span className="sal-gris">{v.codigo} · {cantidad(v.vendidos)} {v.vendidos === 1 ? 'vendido' : 'vendidos'} · {pct(v.pct)}</span>
      </div>
      <div className="lig-propuesta">
        <span>→ {dec ? decisionTexto(dec) : s.producto ? `¿«${s.producto.nombre}»? Falta decir cuánto lleva` : prep ? `la ficha «${prep}» está cargada como preparación` : 'sin ficha: pedila o elegí otra cosa'}
          {porque && <span className="sal-gris"> ({porque})</span>}
          {prep && (dec || s.producto) && !marcada && <span className="sal-gris"> · la ficha «{prep}» está cargada como preparación</span>}</span>
        {dec && !marcada && <button type="button" className="sal-btn" disabled={bloqueada} aria-label={`Sí: ${v.nombre}`} onClick={aceptar}>Sí</button>}
        {!dec && s.producto && <button type="button" className="sal-btn" disabled={bloqueada} aria-label={`¿Cuánto lleva? ${v.nombre}`} onClick={() => onAbrir(v.codigo, 'tal_cual')}>¿Cuánto lleva?</button>}
        <button type="button" className="sal-btn" disabled={bloqueada} aria-label={`Otra: ${v.nombre}`} onClick={() => onAbrir(v.codigo, 'menu')}>{dec || s.producto ? 'Otra ▾' : 'Decidir ▾'}</button>
      </div>
    </li>
  )
})

const FilaDecidida = memo(function FilaDecidida({ v, despues, hoy, e, bloqueada, enDuda, onElegir, onAbrir }: {
  v: Vinculo; despues: Vinculo[]; hoy: string; e: Eleccion | undefined; bloqueada: boolean; enDuda: boolean; onElegir: AlElegir; onAbrir: AlAbrir
}) {
  const baja = e?.decision ? seDanDeBaja([v, ...despues].filter(x => (x.desde ?? '') > hoy), e.decision.desde) : []
  return (
    <li className="sal-grupo-cab" style={{ padding: '0.4rem 0', borderBottom: '1px solid var(--c-linea)', fontSize: '0.85rem' }} data-testid={`decidido-${v.codigo}`}>
      <div>
        <b>{nombreDe(v)}</b> <span className="sal-gris">{v.codigo}</span>
        <div>→ {vinculoTexto(v)}{despues.map(x => <span key={x.id} className="sal-gris"> · después: {vinculoTexto(x)}</span>)}</div>
        {v.cambioDeNombre && <div style={{ color: 'var(--c-oro-texto)', fontSize: '0.78rem' }}>⚠ En el PoS cambió de nombre: antes «{v.nombreAntes ?? '—'}», ahora «{v.nombreHoy ?? '—'}». Si es otra cosa, tocá «Cambiar» y poné desde qué día. Si sigue siendo la misma ficha, dejalo así (el aviso queda).</div>}
        {e?.decision && <div data-testid="cambio">Cambia a: <b>{decisionTexto(e.decision)}</b>{enDuda && <span className="sal-gris"> (mandado, falta saber si entró)</span>}{baja.length > 0 && <span className="field-error"> · se da de baja lo programado: {baja.map(vinculoTexto).join('; ')}</span>}</div>}
      </div>
      <div className="sal-fila-botones">
        {e?.decision && <button type="button" className="sal-btn" disabled={bloqueada} onClick={() => onElegir(v.codigo, null)}>No cambiar</button>}
        <button type="button" className="sal-btn" disabled={bloqueada} aria-label={`Cambiar: ${nombreDe(v)}`} onClick={() => onAbrir(v.codigo, 'menu')}>Cambiar</button>
      </div>
    </li>
  )
})
