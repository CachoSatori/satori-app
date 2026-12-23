/**
 * Recetario → Salud → «Ligar lo que se vende» (PR 7, §2.4): qué ficha es cada cosa que vende el PoS. Un toque liga, en UN
 * lote, lo que está marcado; «Deshacer» devuelve lo que había.
 *
 *  · Vienen marcadas solo «mismo nombre» y «no gasta producto» (`estaMarcada`). «Sí» marca una parecida; no liga sola.
 *  · Marcar fija la decisión que se está viendo. Lo que viene marcado solo y cambia al releer se desmarca (`reconciliar`).
 *  · Doble toque: un candado en memoria y el mismo id de lote. Corte de red o respuesta que no llega (tope en el cliente): el
 *    lote se busca en los últimos lotes y, si entró, se repite su id: la 298 contesta «repetido» con lo que pasó.
 *  · Salir no pierde nada: lo elegido y el lote sin respuesta quedan en `borrador.ts`.
 *  · Dos personas a la vez: antes de mandar se relee lo ligado; lo que otro tocó desde que se leyó la lista no se manda y se
 *    dice. La base no compara con lo visto: si coinciden en el mismo instante vale el último, y acá se avisa (`pisados`).
 *  · Sin señal se ve la última lista y no se liga nada (§2.8).
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { deshacerVinculos, leerCandidatos, leerSalud, leerVendidos, leerVinculos, ligarVenta } from '../../../shared/api/recetarioVinculos'
import type { Salud } from '../salud/saludLogica'
import HojaDecidir from './HojaDecidir'
import { guardarBorrador, leerBorrador, sinMandar, type Pendiente } from './borrador'
import { SECCIONES, type Ficha, type Porque, type Producto, type Seccion, type Vendido } from './sugerencias'
import {
  AVISO_LOTE, armarFilas, cantidad, decididos, decisionDe, decisionTexto, estaMarcada, filaParaLaBase, fraseDeshecho, fraseLigados, huellas, motivoTexto,
  pct, pisados, reconciliar, seDanDeBaja, separarCambiados, vendidosSinDecidir, vinculoTexto,
  type Decision, type Eleccion, type Elecciones, type Fila, type Lista, type ResultadoLote, type Vinculo, type Vinculos,
} from './ventaLogica'

interface Datos { salud: Salud; vinculos: Vinculos; filas: Fila[]; visto: ReadonlyMap<string, string>; completa: boolean; fichas: Ficha[]; productos: Producto[] }
interface Aviso { tipo: 'ok' | 'error'; texto: string; deshacer?: string; detalles?: string[] }

const TITULO: Record<Seccion, string> = {
  mismo_nombre: 'Mismo nombre que una ficha', se_parece: 'Se parece a una ficha', tal_cual: 'Parece que se vende tal cual',
  no_gasta: 'No gasta producto', sin_ficha: 'Se vende y no tiene ficha',
}
const PORQUE: Partial<Record<Porque, string>> = {
  para_llevar: 'el mismo, para llevar', otro_tamano: 'otro tamaño: mirá las porciones', varias_iguales: 'hay más de una ficha con ese nombre',
}
const SIN_RESPUESTA = 'No llegó la respuesta: puede que se haya ligado o que no. Cuando vuelva la señal, tocá de nuevo; no se liga dos veces.'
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
  const guardar = useCallback((x: Parameters<typeof guardarBorrador>[2]) => guardarBorrador(usuario, local, x), [usuario, local])
  const [elecciones, setElecciones] = useState<Elecciones>(() => borrador().elecciones)
  const [retomadas, setRetomadas] = useState(() => sinMandar(borrador().elecciones))
  const [nota, setNota] = useState<string[]>([])
  const [hoja, setHoja] = useState<{ codigo: string; paso: 'menu' | 'tal_cual' } | null>(null)
  const [aviso, setAviso] = useState<Aviso | null>(null)
  const [ocupado, setOcupadoAca] = useState<Ocupado | null>(null)
  const [enLinea, setEnLinea] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false))
  const enCurso = useRef(false)
  const vivo = useRef(true)
  const pedido = useRef(0)
  const datosRef = useRef<Datos | null>(null)
  // El botón está siempre a mano pero el aviso sale arriba: con 250 filas no se vería qué pasó ni «Deshacer».
  const avisoRef = useRef<HTMLDivElement>(null)
  useEffect(() => { if (aviso) avisoRef.current?.scrollIntoView?.({ block: 'center' }) }, [aviso])

  const empezar = (que: Ocupado) => {
    if (enCurso.current) return false
    enCurso.current = true; setOcupadoAca(que); onOcupado(true)
    return true
  }
  const terminar = () => { enCurso.current = false; if (vivo.current) { setOcupadoAca(null); onOcupado(false) } }
  const cambiar = useCallback((en: Lista, f: (m: Map<string, Eleccion>) => void) => {
    const m = new Map(borrador().elecciones[en])
    f(m)
    const e = { ...borrador().elecciones, [en]: m }
    guardar({ elecciones: e }); setElecciones(e)
  }, [borrador, guardar])

  /** Lee todo. Si mientras tanto se pidió otra lectura, gana la última pedida: esta se devuelve pero no toca la pantalla. */
  const cargar = useCallback(async (): Promise<Datos | null> => {
    const n = ++pedido.current
    const vale = () => vivo.current && n === pedido.current
    const [s, v, c] = await Promise.all([leerSalud(local), leerVinculos(local), leerCandidatos(local)])
    const mal = [s, v, c].find(r => !r.ok)
    if (!s.ok || !v.ok || !c.ok) { if (vale() && mal && !mal.ok) setError(mal.error); return null }
    const ventas = await leerVendidos(local, s.dato.desde, s.dato.hasta)
    const vendidos = vendidosSinDecidir(s.dato.sinDecidir, ventas, new Set(v.dato.codigos.map(x => x.codigo)))
    const d: Datos = { salud: s.dato, vinculos: v.dato, filas: armarFilas(vendidos, c.dato.fichas, c.dato.productos), visto: huellas(v.dato.codigos),
      completa: ventas !== null || s.dato.sinDecidirTotal <= s.dato.sinDecidir.length, ...c.dato }
    if (!vale()) return d
    // Lo que puso nuestro propio lote sin respuesta no es «de otro»: lo cuenta `contar`.
    const b = borrador()
    const propios = new Set(v.dato.codigos.filter(x => x.lote !== null && x.lote === b.pendiente?.lote).map(x => x.codigo))
    const r = reconciliar({ filas: datosRef.current?.filas ?? [], visto: b.visto }, d, b.elecciones, propios)
    guardar({ elecciones: r.elecciones, visto: d.visto }); datosRef.current = d
    const nombre = nombrador(d)
    const dice = [
      ...(r.deOtro.length > 0 ? [`Lo que tenías marcado cambió mientras tanto, y se desmarcó: ${r.deOtro.map(nombre).join(', ')}. Miralo en «Ya decididos».`] : []),
      ...(r.cambiaron.length > 0 ? [`La propuesta cambió al releer la lista y quedó sin marcar, para que la mires: ${r.cambiaron.map(nombre).join(', ')}.`] : []),
    ]
    setError(null); setDatos(d); setElecciones(r.elecciones)
    if (dice.length > 0) setNota(x => [...x, ...dice])
    return d
  }, [local, borrador, guardar])

  /** Relee y se fija si el lote sin respuesta entró. Si entró, repite el MISMO id: la 298 no liga de nuevo y contesta lo que
   *  pasó con cada fila («repetido»). */
  async function revisarPendiente(p: Pendiente): Promise<'entro' | 'no_esta' | 'sin_saber'> {
    if (vivo.current) setOcupadoAca('comprobando')
    const d = await cargar()
    if (!d || !vivo.current) return 'sin_saber'
    if (!d.vinculos.lotes.some(x => x.id === p.lote)) return 'no_esta'
    const r = await ligarVenta(p.lote, local, p.filas)
    if (!vivo.current || (!r.ok && r.red)) return 'sin_saber'
    if (r.ok) { await contar(r.dato, p, 'Lo que mandaste sí llegó. '); return 'entro' }
    guardar({ pendiente: null })
    setAviso({ tipo: 'error', texto: `Lo que mandaste llegó, pero no se pudo leer qué pasó con cada uno: mirá «Últimos lotes». ${r.error}` })
    return 'entro'
  }
  /** Al volver la señal o a la pantalla. Toma el candado: un toque a la vez no se cruza con esto. */
  async function comprobar() {
    const p = borrador().pendiente
    if (!p || !empezar('comprobando')) return
    try { if (await revisarPendiente(p) !== 'entro' && vivo.current) setAviso({ tipo: 'error', texto: SIN_RESPUESTA }) } finally { terminar() }
  }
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
  // Cerrar o recargar sí pierde lo elegido: pregunta el navegador.
  const porPerder = sinMandar(elecciones) > 0 || ocupado === 'ligando'
  useEffect(() => {
    if (!porPerder) return
    const f = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', f)
    return () => window.removeEventListener('beforeunload', f)
  }, [porPerder])

  const yaDecididos = useMemo(() => (datos ? decididos(datos.vinculos)
    .sort((a, b) => Number(b.vale.cambioDeNombre) - Number(a.vale.cambioDeNombre) || nombreDe(a.vale).localeCompare(nombreDe(b.vale), 'es')) : []), [datos])

  const elegir = useCallback((codigo: string, e: Eleccion | null) => cambiar(lista, m => { if (e) m.set(codigo, e); else m.delete(codigo) }), [cambiar, lista])
  const abrir = useCallback((codigo: string, paso: 'menu' | 'tal_cual') => setHoja({ codigo, paso }), [])

  if (!datos) {
    return error
      ? <div role="alert" className="sal-aviso error"><span>{error}</span><button type="button" className="sal-btn" onClick={() => { setError(null); void (borrador().pendiente ? comprobar() : cargar()) }}>Reintentar</button></div>
      : <div className="module-loading"><span className="loading-mark">譜</span></div>
  }
  const d = datos
  const filas = d.filas
  const elec = elecciones[lista]
  const quieto = ocupado !== null || !enLinea

  // Lo que se manda: solo lo de la lista que se está viendo.
  const marcadas: { codigo: string; pct: number; decision: Decision }[] = lista === 'sinDecidir'
    ? filas.filter(f => estaMarcada(f, elec.get(f.v.codigo))).map(f => ({ codigo: f.v.codigo, pct: f.v.pct, decision: decisionDe(f, elec.get(f.v.codigo))! }))
    : yaDecididos.flatMap(({ vale }) => { const e = elec.get(vale.codigo); return e?.marca && e.decision ? [{ codigo: vale.codigo, pct: 0, decision: e.decision }] : [] })
  const parte = marcadas.reduce((s, m) => s + m.pct, 0)

  async function ligar() {
    if (marcadas.length === 0 || !empezar('ligando')) return
    setAviso(null); setNota([]); setRetomadas(0)
    try { await mandar() } finally { terminar() }
  }
  async function mandar() {
    const p0 = borrador().pendiente
    if (p0) {
      // Quedó un lote sin respuesta: primero se mira si entró.
      const que = await revisarPendiente(p0)
      if (que === 'entro') return
      if (que === 'sin_saber') { setAviso({ tipo: 'error', texto: SIN_RESPUESTA }); return }
      setOcupadoAca('ligando')
    }
    // Dos personas a la vez: lo que alguien ligó o cambió desde que se leyó esta lista no se manda.
    const ahora = await leerVinculos(local)
    if (!vivo.current) return   // salió antes de mandar: lo elegido sigue en el borrador
    if (!ahora.ok) { setAviso({ tipo: 'error', texto: `${ahora.error} No se ligó nada.` }); return }
    // Entró justo entre las dos lecturas: es lo nuestro, no de otra persona.
    if (p0 && ahora.dato.lotes.some(x => x.id === p0.lote)) {
      if (await revisarPendiente(p0) !== 'entro') setAviso({ tipo: 'error', texto: SIN_RESPUESTA })
      return
    }
    const { van, cambiados } = separarCambiados(marcadas, d.visto, huellas(ahora.dato.codigos))
    const deOtro = cambiados.length === 0 ? [] : [`Otra persona acaba de decidir ${cambiados.length === 1 ? 'este código, y no se tocó' : 'estos códigos, y no se tocaron'}: ${cambiados.map(nombrador(d)).join(', ')}.`]
    // Se desmarcan: si no, el segundo toque pisaría lo de la otra persona.
    if (cambiados.length > 0) cambiar(lista, m => { for (const c of cambiados) m.delete(c) })
    if (van.length === 0) {
      await cargar()
      setAviso({ tipo: 'error', texto: 'No se ligó nada.', detalles: deOtro })
      return
    }
    // Mientras haya un lote sin respuesta se usa SIEMPRE su id, también si ahora se manda otra cosa: la base acepta un id una
    // sola vez, así que el envío viejo que llega tarde ya no liga (o, si llegó primero, contesta «repetido» con lo suyo).
    const enviar = van.map(m => filaParaLaBase(m.codigo, m.decision))
    const p: Pendiente = { lote: p0?.lote ?? crypto.randomUUID(), filas: enviar,
      mezcla: !!p0 && (p0.mezcla || JSON.stringify(p0.filas) !== JSON.stringify(enviar)), lista, visto: d.visto, deOtro, conDecision: d.salud.conDecision }
    guardar({ pendiente: p })
    const r = await ligarVenta(p.lote, local, p.filas)
    if (!vivo.current) return   // salió mientras ligaba: queda pendiente y se comprueba al volver
    if (!r.ok) {
      if (!r.red) { guardar({ pendiente: null }); setAviso({ tipo: 'error', texto: r.error }); return }
      if (await revisarPendiente(p) !== 'entro') setAviso({ tipo: 'error', texto: SIN_RESPUESTA })
      return
    }
    await contar(r.dato, p, '')
  }
  async function contar(r: ResultadoLote, p: Pendiente, antes: string) {
    const malas = r.filas.filter(f => f.resultado === 'rechazado')
    // Lo ligado sale de la lista; lo que no se ligó queda con su decisión, pero sin marcar.
    for (const l of ['sinDecidir', 'decididos'] as const) cambiar(l, m => { for (const f of r.filas) if (f.resultado !== 'rechazado') m.delete(f.codigo) })
    cambiar(p.lista, m => {
      for (const f of malas) m.set(f.codigo, { decision: m.get(f.codigo)?.decision ?? null, marca: false })
    })
    const despues = await cargar()
    // Recién acá deja de estar pendiente: si la persona salió durante la relectura, se vuelve a contar cuando entre.
    if (!vivo.current) return
    guardar({ pendiente: null })
    const nombre = nombrador(despues ?? datosRef.current)
    const encima = pisados(r.filas, p.visto)
    const anterior = p.mezcla && r.repetido
    const ligados = r.filas.filter(f => f.resultado === 'ligado').map(f => nombre(f.codigo))
    const detalles = [
      ...(anterior && ligados.length > 0 ? [`Quedó ligado: ${ligados.join(', ')}. Miralo en «Ya decididos»: puede no ser lo último que elegiste.`] : []),
      ...p.deOtro,
      ...malas.map(f => `${nombre(f.codigo)}: ${motivoTexto(f)}`),
      ...(encima.length > 0 ? [`Otra persona ligó lo mismo en el mismo momento y quedó lo tuyo: ${encima.map(nombre).join(', ')}. Miralo con ella; «Deshacer» devuelve lo suyo.`] : []),
      ...r.filas.flatMap(f => f.avisos.map(a => `${nombre(f.codigo)}: ${AVISO_LOTE[a] ?? 'quedó ligado, pero falta un dato para costearlo.'}`)),
    ]
    // La respuesta repetida cuenta lo que pasó ENTONCES: si alguien ya lo deshizo, no está ligado.
    if (r.repetido && r.ligados > 0 && despues && !despues.vinculos.lotes.some(l => l.id === r.lote)) {
      setAviso({ tipo: 'error', texto: 'Ese lote se ligó y después alguien lo deshizo: no quedó ligado.' }); return
    }
    setAviso({ tipo: r.ligados > 0 ? 'ok' : 'error', detalles, deshacer: r.ligados > 0 ? r.lote : undefined,
      texto: (anterior ? 'Entró un envío tuyo de antes. ' : antes) + fraseLigados(r, p.conDecision, despues?.salud.conDecision ?? null) + (despues ? '' : ' No se pudo releer la lista: tocá «Reintentar».') })
  }
  async function deshacer(lote: string) {
    if (!empezar('deshaciendo')) return
    setNota([])
    try {
      const r = await deshacerVinculos(lote)
      await cargar()
      setAviso(r.ok ? { tipo: 'ok', texto: fraseDeshecho(r.dato) }
        : { tipo: 'error', texto: r.red ? 'No llegó la respuesta: puede que se haya deshecho o que no. Tocá «Deshacer» de nuevo: no se deshace dos veces.' : r.error, deshacer: r.red ? lote : undefined })
    } finally { terminar() }
  }

  const futurosDe = (codigo: string) => { const x = yaDecididos.find(y => y.vale.codigo === codigo); return x ? [x.vale, ...x.despues].filter(y => (y.desde ?? '') > d.vinculos.hoy) : [] }
  const enHoja = hoja && (lista === 'sinDecidir' ? filas.find(f => f.v.codigo === hoja.codigo)?.v : comoVendido(yaDecididos.find(x => x.vale.codigo === hoja.codigo)?.vale))
  const mismas = filas.filter(f => f.s.seccion === 'mismo_nombre')
  const mismasTodas = mismas.length > 0 && mismas.every(f => estaMarcada(f, elec.get(f.v.codigo)))
  return (
    <div>
      <button type="button" className="sal-btn" disabled={ocupado !== null} onClick={onVolver}>← Salud</button>
      <h2 style={{ fontSize: '1.05rem', margin: '0.75rem 0 0.25rem' }}>Ligar lo que se vende</h2>
      <p className="sal-gris" style={{ margin: '0 0 0.6rem' }}>
        Decí qué ficha es cada cosa que vende el PoS (últimos {d.salud.dias} días). Vale aunque la ficha siga en borrador. Con decisión hoy: <b data-testid="con-decision">{pct(d.salud.conDecision)}</b> de la venta.
      </p>
      <div role="group" aria-label="Lista" className="sal-fila-botones" style={{ marginBottom: '0.6rem' }}>
        <button type="button" className="sal-chip" aria-pressed={lista === 'sinDecidir'} disabled={ocupado !== null} onClick={() => setLista('sinDecidir')}>Sin decidir {d.completa ? filas.length : d.salud.sinDecidirTotal}</button>
        <button type="button" className="sal-chip" aria-pressed={lista === 'decididos'} disabled={ocupado !== null} onClick={() => setLista('decididos')}>Ya decididos {yaDecididos.length}</button>
      </div>
      {!enLinea && <p role="status" className="field-error" style={{ margin: '0 0 0.6rem' }}>Sin señal: ves la última lista. Ligar y deshacer esperan la señal.</p>}
      {error && enLinea && <div role="alert" className="sal-aviso error"><span>{error} Lo que ves es la última lista.</span><button type="button" className="sal-btn" onClick={() => void (borrador().pendiente ? comprobar() : cargar())}>Reintentar</button></div>}
      {retomadas > 0 && <p role="status" data-testid="retomadas" className="sal-gris">Seguís donde habías quedado: tenés {retomadas === 1 ? '1 decisión' : `${retomadas} decisiones`} sin mandar.</p>}
      {nota.length > 0 && <div role="status" data-testid="nota" className="sal-aviso error"><span>{nota.join(' ')}</span></div>}
      {aviso && (
        <div ref={avisoRef} role="status" data-testid="aviso" className={`sal-aviso${aviso.tipo === 'error' ? ' error' : ''}`}>
          <span>{aviso.texto}</span>
          {aviso.deshacer && <button type="button" className="sal-btn" disabled={quieto} onClick={() => void deshacer(aviso.deshacer!)}>Deshacer</button>}
          {aviso.detalles && aviso.detalles.length > 0 && <ul data-testid="detalles" style={{ flex: '1 1 100%', margin: 0, paddingLeft: '1.1rem', fontSize: '0.8rem' }}>{aviso.detalles.map((t, i) => <li key={i}>{t}</li>)}</ul>}
        </div>
      )}

      {lista === 'sinDecidir' && (
        <>
          {!d.completa && <p className="sal-gris">Ves los {filas.length} que más venden; el resto aparece cuando ligues estos.</p>}
          {filas.length === 0 && <p>Todo lo que se vendió en estos días ya tiene su decisión.</p>}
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
                  {fs.map(f => <FilaVenta key={f.v.codigo} f={f} e={elec.get(f.v.codigo)} bloqueada={ocupado !== null} onElegir={elegir} onAbrir={abrir} />)}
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
            <FilaDecidida key={vale.codigo} v={vale} despues={despues} hoy={d.vinculos.hoy} e={elec.get(vale.codigo)} bloqueada={ocupado !== null} onElegir={elegir} onAbrir={abrir} />
          ))}
        </ul>
      )}

      {(lista === 'sinDecidir' ? filas.length > 0 : marcadas.length > 0) && (
        <div className="lig-pie">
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
        <HojaDecidir key={hoja.codigo} v={enHoja} paso={hoja.paso} fichas={d.fichas} productos={d.productos} hoy={d.vinculos.hoy} conFecha={lista === 'decididos'} futuros={futurosDe(hoja.codigo)}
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

const FilaVenta = memo(function FilaVenta({ f, e, bloqueada, onElegir, onAbrir }: {
  f: Fila; e: Eleccion | undefined; bloqueada: boolean; onElegir: AlElegir; onAbrir: AlAbrir
}) {
  const { v, s } = f
  const dec = decisionDe(f, e)
  const marcada = estaMarcada(f, e)
  // Marcar fija lo que se está viendo: si después cambia la sugerencia, lo aceptado sigue siendo esto.
  const aceptar = () => onElegir(v.codigo, { decision: dec, marca: true })
  const esLaSugerida = !e?.decision || (e.decision.tipo === 'receta' && e.decision.recetaId === s.ficha?.id)
  const porque = e?.cambio ? 'la propuesta cambió: miralo antes de marcar' : esLaSugerida && s.porque ? PORQUE[s.porque] : undefined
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
        <span>→ {dec ? decisionTexto(dec) : s.producto ? `¿«${s.producto.nombre}»? Falta decir cuánto lleva` : 'sin ficha: pedila o elegí otra cosa'}
          {porque && <span className="sal-gris"> ({porque})</span>}</span>
        {dec && !marcada && <button type="button" className="sal-btn" disabled={bloqueada} aria-label={`Sí: ${v.nombre}`} onClick={aceptar}>Sí</button>}
        {!dec && s.producto && <button type="button" className="sal-btn" disabled={bloqueada} aria-label={`¿Cuánto lleva? ${v.nombre}`} onClick={() => onAbrir(v.codigo, 'tal_cual')}>¿Cuánto lleva?</button>}
        <button type="button" className="sal-btn" disabled={bloqueada} aria-label={`Otra: ${v.nombre}`} onClick={() => onAbrir(v.codigo, 'menu')}>{dec || s.producto ? 'Otra ▾' : 'Decidir ▾'}</button>
      </div>
    </li>
  )
})

const FilaDecidida = memo(function FilaDecidida({ v, despues, hoy, e, bloqueada, onElegir, onAbrir }: {
  v: Vinculo; despues: Vinculo[]; hoy: string; e: Eleccion | undefined; bloqueada: boolean; onElegir: AlElegir; onAbrir: AlAbrir
}) {
  const baja = e?.decision ? seDanDeBaja([v, ...despues].filter(x => (x.desde ?? '') > hoy), e.decision.desde) : []
  return (
    <li className="sal-grupo-cab" style={{ padding: '0.4rem 0', borderBottom: '1px solid var(--c-linea)', fontSize: '0.85rem' }} data-testid={`decidido-${v.codigo}`}>
      <div>
        <b>{nombreDe(v)}</b> <span className="sal-gris">{v.codigo}</span>
        <div>→ {vinculoTexto(v)}{despues.map(x => <span key={x.id} className="sal-gris"> · después: {vinculoTexto(x)}</span>)}</div>
        {v.cambioDeNombre && <div style={{ color: 'var(--c-oro-texto)', fontSize: '0.78rem' }}>⚠ En el PoS cambió de nombre: antes «{v.nombreAntes ?? '—'}», ahora «{v.nombreHoy ?? '—'}». Si es otra cosa, tocá «Cambiar» y poné desde qué día. Si sigue siendo la misma ficha, dejalo así (el aviso queda).</div>}
        {e?.decision && <div data-testid="cambio">Cambia a: <b>{decisionTexto(e.decision)}</b>{baja.length > 0 && <span className="field-error"> · se da de baja lo programado: {baja.map(vinculoTexto).join('; ')}</span>}</div>}
      </div>
      <div className="sal-fila-botones">
        {e?.decision && <button type="button" className="sal-btn" disabled={bloqueada} onClick={() => onElegir(v.codigo, null)}>No cambiar</button>}
        <button type="button" className="sal-btn" disabled={bloqueada} aria-label={`Cambiar: ${nombreDe(v)}`} onClick={() => onAbrir(v.codigo, 'menu')}>Cambiar</button>
      </div>
    </li>
  )
})
