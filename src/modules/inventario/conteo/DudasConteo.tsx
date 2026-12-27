// 314 · «Para mirar antes de cerrar»: lo raro del conteo, para el jefe del área, con el producto enfrente. Recontar o contestar en la misma
// tarjeta. Nada de acá frena el cierre ni cambia un número por su cuenta: «Hay cero» y «No está acá» son líneas del conteo que toca el jefe.
import { useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { Teclado } from './Teclado'
import { alAbrir, conTecla, numeroQueSeVe, type Tecleo } from './tecleo'
import { coincide, type ProductoConteo } from './conteoLogica'
import { CAUSAS, FALTA_MANDAR, TEXTO_CAUSA, horaTexto, textoCeros, textoDuda, textoReparto, textoRespuesta, textoSerie, tituloBloque, tituloDuda, type Causa, type Duda, type VerDudas } from './dudasLogica'
import { respuestaDe, type RespuestaDuda } from './colaDudas'
import type { Respuestas } from './useRespuestasDudas'

export interface ProductoArea { id: string; nombre: string; unidad: string }
/** `reconteo`: gerencia pidió contar ese lugar de nuevo. Ahí no se ofrece «Hay cero» ni «No está acá»: un toque lo daría por hecho. */
export interface LugarParaContar { id: string; nombre: string; reconteo: boolean
  /** 323: la tablet ya sabe qué productos pidieron recontar ahí (`reconteo` dice si es este). */
  conPedido?: boolean }
/** Los lugares donde se puede recontar esa duda. Ninguno: el producto ya no está en ese lugar, el lugar está aprobado o la fecha cerró. */
export type DondeContar = (d: Duda) => LugarParaContar[]
export interface AccionesDuda {
  donde: DondeContar
  /** `deNuevo`: ya tiene número en ese lugar. Se recuenta a ciegas y solo ese producto (323). */
  contar: (lugar: string, producto: string, deNuevo: boolean) => void
  /** «Hay cero» / «No está acá»: una línea más del conteo, a nombre del jefe. */
  anotar: (lugar: string, producto: string, que: 'cero' | 'no_esta') => void
  responder: (r: Pick<RespuestaDuda, 'causa' | 'cantidad' | 'otro'>, d: Duda) => void
  productos: () => Promise<{ ok: true; data: ProductoArea[] } | { ok: false; error: string; red?: boolean }>
}

export function DudasConteo({ ver, hoy, respuestas, acciones, ocupado }: { ver: VerDudas; hoy: string; respuestas: Respuestas['de']; acciones: AccionesDuda; ocupado: boolean }) {
  if (ver.dudas.length === 0) return null
  return (
    <section className="dud" data-testid="dudas" aria-label="Para mirar antes de cerrar">
      <h3 className="dud-titulo">{tituloBloque(ver.dudas.length)}</h3>
      <ul className="dud-lista">
        {ver.dudas.map(d => <Tarjeta key={`${d.id}:${d.huella}`} d={d} ver={ver} hoy={hoy} dada={respuestaDe(d, respuestas)} acciones={acciones} ocupado={ocupado} />)}
      </ul>
      {ver.ceros > 0 && <p className="cnt-nota" data-testid="dudas-ceros">{textoCeros(ver.ceros)}</p>}
    </section>
  )
}

type Paso = 'ver' | 'causas' | 'cantidad' | 'otro'
function Tarjeta({ d, ver, hoy, dada, acciones, ocupado }: { d: Duda; ver: VerDudas; hoy: string; dada: (RespuestaDuda & { mandada?: boolean }) | null; acciones: AccionesDuda; ocupado: boolean }) {
  const [paso, setPaso] = useState<Paso>('ver')
  const [cambiando, setCambiando] = useState(false)
  const donde = acciones.donde(d)
  const lugar = donde[0]
  const pedidos = donde.filter(l => l.reconteo)
  const titulo = <p className="dud-nombre"><strong>{d.nombre}</strong> · {tituloDuda(d)}</p>
  const dar = (causa: Causa, extra: { cantidad?: number; otro?: ProductoArea } = {}) => {
    acciones.responder({ causa, cantidad: extra.cantidad ?? null, otro: extra.otro ? { id: extra.otro.id, nombre: extra.otro.nombre } : null }, d)
    setPaso('ver'); setCambiando(false)
  }
  const texto = dada ? textoRespuesta({ causa: dada.causa, cantidad: dada.cantidad, otroProducto: dada.otro?.nombre ?? null }) : d.causa ? textoRespuesta({ causa: d.causa, cantidad: d.cantidad, otroProducto: d.otroProducto }) : null
  if (texto && !cambiando) return (
    <li className="dud-tarjeta contestada" data-testid={`duda-${d.id}`}>
      <p className="dud-nombre"><strong>{d.nombre}</strong> · {texto} · <span data-testid="duda-quien">{dada && !dada.mandada ? dada.rechazo ? 'no se pudo guardar' : FALTA_MANDAR : `${dada?.quien ?? d.contesto ?? 'Jefe'}, ${horaTexto(dada?.en ?? d.contestadaEn)}`}</span>{' · '}
        <button type="button" className="cnt-link" aria-label={`Cambiar: ${d.nombre}`} onClick={() => { setCambiando(true); setPaso('causas') }}>Cambiar</button></p>
      {dada?.rechazo && <Aviso tipo="error" titulo={dada.rechazo} />}
    </li>
  )
  return (
    <li className="dud-tarjeta" data-testid={`duda-${d.id}`}>
      {titulo}
      <p>{textoDuda(d, ver, hoy)}</p>
      {textoSerie(d, ver.fecha, hoy) && <p className="dud-serie">{textoSerie(d, ver.fecha, hoy)}</p>}
      {textoReparto(d) && <p className="dud-serie">{textoReparto(d)}</p>}
      {paso === 'ver' && pedidos.length > 0 && <p className="cnt-nota">Pidieron contar de nuevo {pedidos.map(l => l.nombre).join(' y ')}{pedidos.some(l => l.conPedido) ? '' : ': contalo entero'}.</p>}
      {paso === 'ver' && (d.clase === 'lugar_sin_numero' && lugar ? (
        <div className="dud-botones">
          <button type="button" className="cnt-accion" disabled={ocupado} onClick={() => acciones.contar(lugar.id, d.productoId, false)}>Contarlo</button>
          {!lugar.reconteo && <button type="button" className="cnt-accion" disabled={ocupado} onClick={() => acciones.anotar(lugar.id, d.productoId, 'cero')}>Hay cero</button>}
          {!lugar.reconteo && <button type="button" className="cnt-accion" disabled={ocupado} onClick={() => acciones.anotar(lugar.id, d.productoId, 'no_esta')}>No está acá</button>}
        </div>
      ) : (
        <div className="dud-botones">
          {d.clase !== 'lugar_sin_numero' && donde.map(l => <button key={l.id} type="button" className="cnt-accion" disabled={ocupado} onClick={() => acciones.contar(l.id, d.productoId, true)}>Contarlo de nuevo en {l.nombre}</button>)}
          <button type="button" className="cnt-accion" onClick={() => setPaso('causas')}>{d.clase === 'lugar_sin_numero' ? '¿Qué pasó?' : 'Está bien: ¿qué pasó?'}</button>
        </div>
      ))}
      {paso === 'causas' && (
        <div className="dud-botones causas" role="group" aria-label={`¿Qué pasó con ${d.nombre}?`}>
          {CAUSAS[d.clase].map(c => <button key={c} type="button" className="cnt-accion" onClick={() => (c === 'se_rompio' ? setPaso('cantidad') : c === 'otro_producto' ? setPaso('otro') : dar(c))}>{TEXTO_CAUSA[c]}</button>)}
          <button type="button" className="cnt-accion texto" onClick={() => { setPaso('ver'); setCambiando(false) }}>Volver</button>
        </div>
      )}
      {paso === 'cantidad' && <Cantidad d={d} onListo={n => dar('se_rompio', { cantidad: n })} onVolver={() => setPaso('causas')} />}
      {paso === 'otro' && <OtroProducto d={d} productos={acciones.productos} onElegir={p => dar('otro_producto', { otro: p })} onVolver={() => setPaso('causas')} />}
    </li>
  )
}

/** «Se rompió o se tiró»: cuánto, con el teclado de números del conteo. */
function Cantidad({ d, onListo, onVolver }: { d: Duda; onListo: (n: number) => void; onVolver: () => void }) {
  const p: ProductoConteo = { id: d.productoId, nombre: d.nombre, unidad: d.unidad, orden: 0 }
  const [t, setT] = useState<Tecleo>(() => alAbrir(p, undefined))
  const n = numeroQueSeVe(t, p).cantidad
  return (
    <div className="dud-cantidad" role="group" aria-label={`Cuánto se rompió o se tiró: ${d.nombre}`}>
      <p className="cnt-etq">¿Cuánto se rompió o se tiró?</p>
      <Teclado texto={t.texto} fraccion={null} conFraccion={false} unidad={d.unidad} onTecla={k => setT(x => conTecla(x, k))} onFraccion={() => {}}
        onVaciar={() => setT(alAbrir(p, undefined))} onListo={() => { if (n !== null && n > 0) onListo(n) }} />
      <button type="button" className="cnt-accion texto" onClick={onVolver}>Volver</button>
    </div>
  )
}

/** «Es otro producto»: el buscador de productos del área (el catálogo de la 265). Es una sugerencia para gerencia: no une nada. */
function OtroProducto({ d, productos, onElegir, onVolver }: { d: Duda; productos: AccionesDuda['productos']; onElegir: (p: ProductoArea) => void; onVolver: () => void }) {
  const [lista, setLista] = useState<ProductoArea[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busca, setBusca] = useState('')
  const pedir = async () => {
    if (lista) return
    setError(null)
    const r = await productos()
    if (r.ok) setLista(r.data); else setError(r.red ? 'Sin señal: para elegir otro producto hace falta señal. Probá cuando vuelva o tocá otra respuesta.' : r.error)
  }
  const hallados = lista && busca.trim() ? lista.filter(p => p.id !== d.productoId && coincide(p.nombre, busca)).slice(0, 8) : []
  return (
    <div className="dud-otro">
      <input type="search" className="cnt-buscar-campo" aria-label="¿Cuál es el producto?" placeholder="Buscá por nombre…" autoFocus autoComplete="off" autoCorrect="off" spellCheck={false}
        value={busca} onFocus={() => void pedir()} onChange={e => { setBusca(e.target.value); void pedir() }} />
      {error && <Aviso tipo="error" titulo={error} />}
      {busca.trim() !== '' && lista && hallados.length === 0 && <p className="cnt-nota" role="status">Ningún producto de tu área coincide con «{busca.trim()}».</p>}
      <ul>{hallados.map(p => <li key={p.id}><button type="button" className="cnt-agregar-opcion" onClick={() => onElegir(p)}><span>{p.nombre}</span></button></li>)}</ul>
      <button type="button" className="cnt-accion texto" onClick={onVolver}>Volver</button>
    </div>
  )
}
