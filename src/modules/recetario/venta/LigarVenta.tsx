/**
 * Recetario → Salud → «Ligar lo que se vende» (PR 7, §2.4): qué ficha es cada cosa que vende el PoS. Un toque liga, en UN
 * lote, lo que está marcado; «Deshacer» devuelve lo que había.
 *
 *  · Vienen marcadas solo «mismo nombre» y «no gasta producto» (`estaMarcada`). «Sí» marca una parecida; no liga sola.
 *  · Doble toque: un candado en memoria y el mismo id de lote. Corte de red: el lote sin respuesta se busca en los últimos
 *    lotes y el reintento de lo mismo lleva el mismo id (la 298 contesta «repetido»).
 *  · Dos personas a la vez: antes de mandar se relee lo ligado; lo que otro tocó desde que se leyó la lista no se manda y se
 *    dice. La base no compara con lo visto: si coinciden en el mismo instante vale el último, y acá se avisa (`pisados`).
 *  · Sin señal se ve la última lista y no se liga nada (§2.8).
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { deshacerVinculos, leerCandidatos, leerSalud, leerVendidos, leerVinculos, ligarVenta } from '../../../shared/api/recetarioVinculos'
import type { Salud } from '../salud/saludLogica'
import HojaDecidir from './HojaDecidir'
import { SECCIONES, sugerir, type Ficha, type Porque, type Producto, type Seccion, type Vendido } from './sugerencias'
import {
  AVISO_LOTE, cantidad, decididos, decisionDe, decisionTexto, estaMarcada, filaParaLaBase, fraseDeshecho, fraseLigados, huellas, motivoTexto,
  pct, pisados, separarCambiados, vendidosSinDecidir, type Decision, type Eleccion, type Fila, type ResultadoLote, type Vinculo, type Vinculos,
} from './ventaLogica'

interface Datos { salud: Salud; vinculos: Vinculos; vendidos: Vendido[]; completa: boolean; fichas: Ficha[]; productos: Producto[] }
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
const SIN_TOCAR = { sinDecidir: new Map<string, Eleccion>(), decididos: new Map<string, Eleccion>() }

export default function LigarVenta({ local, rol, empezarEn = 'sinDecidir', onOcupado, onVolver }: {
  local: string; rol: string; empezarEn?: 'sinDecidir' | 'decididos'; onOcupado: (o: boolean) => void; onVolver: () => void
}) {
  const [datos, setDatos] = useState<Datos | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [lista, setLista] = useState<'sinDecidir' | 'decididos'>(empezarEn)
  const [elecciones, setElecciones] = useState<Record<'sinDecidir' | 'decididos', ReadonlyMap<string, Eleccion>>>(SIN_TOCAR)
  const [hoja, setHoja] = useState<{ codigo: string; paso: 'menu' | 'tal_cual' } | null>(null)
  const [aviso, setAviso] = useState<Aviso | null>(null)
  const [ocupado, setOcupadoAca] = useState<'ligando' | 'deshaciendo' | null>(null)
  const [enLinea, setEnLinea] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false))
  const enCurso = useRef(false)
  const pendiente = useRef<{ lote: string; firma: string } | null>(null)
  const vivo = useRef(true)
  // El botón está siempre a mano pero el aviso sale arriba: con 250 filas no se vería qué pasó ni «Deshacer».
  const avisoRef = useRef<HTMLDivElement>(null)
  useEffect(() => { if (aviso) avisoRef.current?.scrollIntoView?.({ block: 'center' }) }, [aviso])

  const empezar = (que: 'ligando' | 'deshaciendo') => {
    if (enCurso.current) return false
    enCurso.current = true; setOcupadoAca(que); onOcupado(true)
    return true
  }
  const terminar = () => { enCurso.current = false; if (vivo.current) setOcupadoAca(null); onOcupado(false) }

  const cargar = useCallback(async (): Promise<Datos | null> => {
    const [s, v, c] = await Promise.all([leerSalud(local), leerVinculos(local), leerCandidatos(local)])
    const mal = [s, v, c].find(r => !r.ok)
    if (!s.ok || !v.ok || !c.ok) { if (vivo.current && mal && !mal.ok) setError(mal.error); return null }
    const ventas = await leerVendidos(local, s.dato.desde, s.dato.hasta)
    const vendidos = vendidosSinDecidir(s.dato.sinDecidir, ventas, new Set(v.dato.codigos.map(x => x.codigo)))
    const d: Datos = { salud: s.dato, vinculos: v.dato, vendidos, completa: ventas !== null || s.dato.sinDecidirTotal <= s.dato.sinDecidir.length, ...c.dato }
    if (vivo.current) { setError(null); setDatos(d) }
    return d
  }, [local])
  useEffect(() => {
    vivo.current = true
    void cargar()
    return () => { vivo.current = false }
  }, [cargar])

  /** Relee y se fija si el lote que quedó sin respuesta sí entró. */
  const revisarPendiente = useCallback(async (): Promise<'entro' | 'no_esta' | 'sin_leer'> => {
    const d = await cargar()
    if (!d) return 'sin_leer'
    const l = d.vinculos.lotes.find(x => x.id === pendiente.current?.lote)
    if (!l) return 'no_esta'
    pendiente.current = null
    setElecciones(SIN_TOCAR)
    setAviso({ tipo: 'ok', texto: `Lo que mandaste sí llegó: ${fraseLigados({ ligados: l.ligados, yaEstaban: 0, rechazados: 0 }, null, null)} Lo que sigue en la lista no se ligó.`,
      deshacer: l.ligados > 0 ? l.id : undefined })
    return 'entro'
  }, [cargar])
  useEffect(() => {
    const on = () => { setEnLinea(true); if (pendiente.current && !enCurso.current) void revisarPendiente() }
    const off = () => setEnLinea(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [revisarPendiente])

  const filas = useMemo<Fila[]>(() => (datos ? datos.vendidos.map(v => ({ v, s: sugerir(v, datos.fichas, datos.productos) })) : []), [datos])
  const yaDecididos = useMemo(() => (datos ? decididos(datos.vinculos)
    .sort((a, b) => Number(b.vale.cambioDeNombre) - Number(a.vale.cambioDeNombre) || nombreDe(a.vale).localeCompare(nombreDe(b.vale), 'es')) : []), [datos])

  const elegir = useCallback((codigo: string, e: Eleccion | null) => setElecciones(x => {
    const m = new Map(x[lista])
    if (e) m.set(codigo, e); else m.delete(codigo)
    return { ...x, [lista]: m }
  }), [lista])
  const abrir = useCallback((codigo: string, paso: 'menu' | 'tal_cual') => setHoja({ codigo, paso }), [])

  if (!datos) {
    return error
      ? <div role="alert" className="sal-aviso error"><span>{error}</span><button type="button" className="sal-btn" onClick={() => { setError(null); void cargar() }}>Reintentar</button></div>
      : <div className="module-loading"><span className="loading-mark">譜</span></div>
  }
  const d = datos
  const elec = elecciones[lista]
  const quieto = ocupado !== null || !enLinea

  // Lo que se manda: solo lo de la lista que se está viendo.
  const marcadas: { codigo: string; pct: number; decision: Decision }[] = lista === 'sinDecidir'
    ? filas.filter(f => estaMarcada(f, elec.get(f.v.codigo))).map(f => ({ codigo: f.v.codigo, pct: f.v.pct, decision: decisionDe(f, elec.get(f.v.codigo))! }))
    : yaDecididos.flatMap(({ vale }) => { const e = elec.get(vale.codigo); return e?.marca && e.decision ? [{ codigo: vale.codigo, pct: 0, decision: e.decision }] : [] })
  const parte = marcadas.reduce((s, m) => s + m.pct, 0)
  const nombres = new Map<string, string>([...d.vinculos.codigos.map(v => [v.codigo, nombreDe(v)] as const), ...d.vendidos.map(v => [v.codigo, v.nombre] as const)])
  const nombre = (c: string) => nombres.get(c) ?? c

  async function ligar() {
    if (marcadas.length === 0 || !empezar('ligando')) return
    setAviso(null)
    try { await mandar() } finally { terminar() }
  }
  async function mandar() {
    const firma = JSON.stringify(marcadas.map(m => filaParaLaBase(m.codigo, m.decision)))
    if (pendiente.current) {
      // Quedó un lote sin respuesta: primero se mira si entró. Si no, y es lo mismo, va con el mismo id.
      const que = await revisarPendiente()
      if (que === 'entro') return
      if (que === 'sin_leer') { setAviso({ tipo: 'error', texto: SIN_RESPUESTA }); return }
      if (pendiente.current.firma !== firma) pendiente.current = null
    }
    // Dos personas a la vez: lo que alguien ligó o cambió desde que se leyó esta lista no se manda.
    const ahora = await leerVinculos(local)
    if (!ahora.ok) { setAviso({ tipo: 'error', texto: `${ahora.error} No se ligó nada.` }); return }
    const visto = huellas(d.vinculos.codigos)
    const { van, cambiados } = separarCambiados(marcadas, visto, huellas(ahora.dato.codigos))
    const deOtro = cambiados.length === 0 ? [] : [`Otra persona acaba de decidir ${cambiados.length === 1 ? 'este código, y no se tocó' : 'estos códigos, y no se tocaron'}: ${cambiados.map(nombre).join(', ')}.`]
    if (van.length === 0) {
      setElecciones(x => ({ ...x, [lista]: new Map() }))
      await cargar()
      setAviso({ tipo: 'error', texto: 'No se ligó nada.', detalles: deOtro })
      return
    }
    const lote = pendiente.current?.lote ?? crypto.randomUUID()
    pendiente.current = { lote, firma }
    const r = await ligarVenta(lote, local, van.map(m => filaParaLaBase(m.codigo, m.decision)))
    if (!r.ok) {
      if (!r.red) { pendiente.current = null; setAviso({ tipo: 'error', texto: r.error }); return }
      if (await revisarPendiente() !== 'entro') setAviso({ tipo: 'error', texto: SIN_RESPUESTA })
      return
    }
    pendiente.current = null
    await contar(r.dato, visto, deOtro)
  }
  async function contar(r: ResultadoLote, visto: ReadonlyMap<string, string>, deOtro: string[]) {
    const malas = r.filas.filter(f => f.resultado === 'rechazado')
    // Lo ligado sale de la lista; lo que no se ligó queda con su decisión, pero sin marcar.
    setElecciones(x => {
      const m = new Map(x[lista])
      for (const f of r.filas) if (f.resultado !== 'rechazado') m.delete(f.codigo)
      for (const f of malas) m.set(f.codigo, { decision: m.get(f.codigo)?.decision ?? null, marca: false })
      return { ...x, [lista]: m }
    })
    const despues = await cargar()
    const encima = pisados(r.filas, visto)
    const detalles = [
      ...deOtro,
      ...malas.map(f => `${nombre(f.codigo)}: ${motivoTexto(f)}`),
      ...(encima.length > 0 ? [`Otra persona ligó lo mismo en el mismo momento y quedó lo tuyo: ${encima.map(nombre).join(', ')}. Miralo con ella; «Deshacer» devuelve lo suyo.`] : []),
      ...r.filas.flatMap(f => f.avisos.map(a => `${nombre(f.codigo)}: ${AVISO_LOTE[a] ?? 'quedó ligado, pero falta un dato para costearlo.'}`)),
    ]
    // La respuesta repetida cuenta lo que pasó ENTONCES: si alguien ya lo deshizo, no está ligado.
    if (r.repetido && r.ligados > 0 && despues && !despues.vinculos.lotes.some(l => l.id === r.lote)) {
      setAviso({ tipo: 'error', texto: 'Ese lote se ligó y después alguien lo deshizo: no quedó ligado.' }); return
    }
    setAviso({ tipo: r.ligados === 0 && malas.length > 0 ? 'error' : 'ok', detalles, deshacer: r.ligados > 0 ? r.lote : undefined,
      texto: fraseLigados(r, d.salud.conDecision, despues?.salud.conDecision ?? null) + (despues ? '' : ' No se pudo releer la lista: tocá «Reintentar».') })
  }
  async function deshacer(lote: string) {
    if (!empezar('deshaciendo')) return
    try {
      const r = await deshacerVinculos(lote)
      await cargar()
      setAviso(r.ok ? { tipo: 'ok', texto: fraseDeshecho(r.dato) }
        : { tipo: 'error', texto: r.red ? 'No llegó la respuesta: puede que se haya deshecho o que no. Tocá «Deshacer» de nuevo: no se deshace dos veces.' : r.error, deshacer: r.red ? lote : undefined })
    } finally { terminar() }
  }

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
      {error && enLinea && <div role="alert" className="sal-aviso error"><span>{error} Lo que ves es la última lista.</span><button type="button" className="sal-btn" onClick={() => void cargar()}>Reintentar</button></div>}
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
                    <button type="button" className="sal-btn" disabled={ocupado !== null} onClick={() => setElecciones(x => {
                      const m = new Map(x.sinDecidir)
                      for (const f of mismas) m.set(f.v.codigo, { decision: m.get(f.v.codigo)?.decision ?? null, marca: !mismasTodas })
                      return { ...x, sinDecidir: m }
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
            <FilaDecidida key={vale.codigo} v={vale} despues={despues} e={elec.get(vale.codigo)} bloqueada={ocupado !== null} onElegir={elegir} onAbrir={abrir} />
          ))}
        </ul>
      )}

      {(lista === 'sinDecidir' ? filas.length > 0 : marcadas.length > 0) && (
        <div className="lig-pie">
          <button type="button" className="sal-btn fuerte" data-testid="ligar" disabled={quieto || marcadas.length === 0} onClick={() => void ligar()}>
            {ocupado === 'ligando' ? 'Ligando…' : marcadas.length === 0 ? 'Ninguno marcado'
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
        <HojaDecidir key={hoja.codigo} v={enHoja} paso={hoja.paso} fichas={d.fichas} productos={d.productos} hoy={d.vinculos.hoy} conFecha={lista === 'decididos'}
          actual={lista === 'sinDecidir' ? decisionDe(filas.find(f => f.v.codigo === hoja.codigo)!, elec.get(hoja.codigo)) : elec.get(hoja.codigo)?.decision ?? null}
          onCerrar={() => setHoja(null)}
          onDecidir={dec => { elegir(hoja.codigo, { marca: true, decision: dec }); setHoja(null) }}
          onDespues={() => { elegir(hoja.codigo, lista === 'sinDecidir' ? { marca: false, decision: null } : null); setHoja(null) }} />
      )}
    </div>
  )
}

const nombreDe = (v: Vinculo) => v.nombreHoy ?? v.nombreAntes ?? v.codigo
const comoVendido = (v: Vinculo | undefined): Vendido | undefined => v && { codigo: v.codigo, nombre: nombreDe(v), pct: 0, vendidos: 0, categoria: null }

type AlElegir = (codigo: string, e: Eleccion | null) => void
type AlAbrir = (codigo: string, paso: 'menu' | 'tal_cual') => void

const FilaVenta = memo(function FilaVenta({ f, e, bloqueada, onElegir, onAbrir }: {
  f: Fila; e: Eleccion | undefined; bloqueada: boolean; onElegir: AlElegir; onAbrir: AlAbrir
}) {
  const { v, s } = f
  const dec = decisionDe(f, e)
  const marcada = estaMarcada(f, e)
  const porque = !e?.decision && s.porque ? PORQUE[s.porque] : undefined
  return (
    <li className="lig-fila" data-testid={`fila-${v.codigo}`}>
      <label className="lig-marca">
        <input type="checkbox" aria-label={`Marcar ${v.nombre}`} checked={marcada} disabled={bloqueada || dec === null}
          onChange={x => onElegir(v.codigo, { decision: e?.decision ?? null, marca: x.target.checked })} />
      </label>
      <div className="lig-que">
        <b>{v.nombre}</b> <span className="sal-gris">{v.codigo} · {cantidad(v.vendidos)} {v.vendidos === 1 ? 'vendido' : 'vendidos'} · {pct(v.pct)}</span>
      </div>
      <div className="lig-propuesta">
        <span>→ {dec ? decisionTexto(dec) : s.producto ? `¿«${s.producto.nombre}»? Falta decir cuánto lleva` : 'sin ficha: pedila o elegí otra cosa'}
          {porque && <span className="sal-gris"> ({porque})</span>}</span>
        {dec && !marcada && <button type="button" className="sal-btn" disabled={bloqueada} aria-label={`Sí: ${v.nombre}`} onClick={() => onElegir(v.codigo, { decision: e?.decision ?? null, marca: true })}>Sí</button>}
        {!dec && s.producto && <button type="button" className="sal-btn" disabled={bloqueada} aria-label={`¿Cuánto lleva? ${v.nombre}`} onClick={() => onAbrir(v.codigo, 'tal_cual')}>¿Cuánto lleva?</button>}
        <button type="button" className="sal-btn" disabled={bloqueada} aria-label={`Otra: ${v.nombre}`} onClick={() => onAbrir(v.codigo, 'menu')}>{dec || s.producto ? 'Otra ▾' : 'Decidir ▾'}</button>
      </div>
    </li>
  )
})

const FilaDecidida = memo(function FilaDecidida({ v, despues, e, bloqueada, onElegir, onAbrir }: {
  v: Vinculo; despues: Vinculo[]; e: Eleccion | undefined; bloqueada: boolean; onElegir: AlElegir; onAbrir: AlAbrir
}) {
  const que = (x: Vinculo) => `${x.destino === 'no_gasta' ? 'no gasta producto' : x.receta ?? 'una ficha'}${x.porciones !== 1 ? ` · ${cantidad(x.porciones)} porciones` : ''}${x.desde ? ` · desde el ${x.desde.split('-').reverse().join('/')}` : ''}`
  return (
    <li className="sal-grupo-cab" style={{ padding: '0.4rem 0', borderBottom: '1px solid var(--c-linea)', fontSize: '0.85rem' }} data-testid={`decidido-${v.codigo}`}>
      <div>
        <b>{nombreDe(v)}</b> <span className="sal-gris">{v.codigo}</span>
        <div>→ {que(v)}{despues.map(x => <span key={x.id} className="sal-gris"> · después: {que(x)}</span>)}</div>
        {v.cambioDeNombre && <div style={{ color: 'var(--c-oro-texto)', fontSize: '0.78rem' }}>⚠ En el PoS cambió de nombre: antes «{v.nombreAntes ?? '—'}», ahora «{v.nombreHoy ?? '—'}». Si es otra cosa, tocá «Cambiar» y poné desde qué día. Si sigue siendo la misma ficha, dejalo así (el aviso queda).</div>}
        {e?.decision && <div data-testid="cambio">Cambia a: <b>{decisionTexto(e.decision)}</b></div>}
      </div>
      <div className="sal-fila-botones">
        {e?.decision && <button type="button" className="sal-btn" disabled={bloqueada} onClick={() => onElegir(v.codigo, null)}>No cambiar</button>}
        <button type="button" className="sal-btn" disabled={bloqueada} aria-label={`Cambiar: ${nombreDe(v)}`} onClick={() => onAbrir(v.codigo, 'menu')}>Cambiar</button>
      </div>
    </li>
  )
})
