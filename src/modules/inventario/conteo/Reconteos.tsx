// 254 y 323 · «Ver conteos» → un lugar: pedir reconteo (qué productos, o todo el lugar) y ver qué dio: antes → después, quién lo pidió y quién
// lo contó. La tablet muestra solo lo pedido y sin el número anterior.
import { useState } from 'react'
import { MOTIVO_MAX, motivoValido, puedePedirReconteo, ROLES_REABREN, type EnvioRevision } from './revisionLogica'
import { abiertos, textoAntes, textoConto, textoDespues, textoPidio, textoResultado, textoSigueAbierta, textoRetiro, type Reconteo } from './reconteoLogica'
import { numeroTexto } from './conteoLogica'
import { Aviso } from '../../../shared/ui/estandar'

export interface ProductoRecontable { id: string; nombre: string; unidad: string; contado: number | null }

/** `reconteos` null: la base todavía no tiene la 323. Se pide como antes: todo el lugar, sin elegir. */
export function PedirReconteo({ rol, envio, productos, reconteos, onPedir }: {
  rol: string; envio: EnvioRevision; productos: readonly ProductoRecontable[]; reconteos: readonly Reconteo[] | null
  onPedir: (e: EnvioRevision, motivo: string, productos?: string[]) => Promise<boolean>
}) {
  const [abierto, setAbierto] = useState(false)
  const [motivo, setMotivo] = useState('')
  const [pidiendo, setPidiendo] = useState(false)
  const [que, setQue] = useState<'algunos' | 'todo' | null>(null)
  const [elegidos, setElegidos] = useState<readonly string[]>([])
  const ya = new Set(abiertos(reconteos ?? []).map(r => r.productoId))
  const sumar = !!envio.reconteo && reconteos !== null && ROLES_REABREN.includes(rol) && envio.estado === 'vigente' && productos.some(p => !ya.has(p.id))
  if (!puedePedirReconteo(rol, envio).ok && !sumar) return null
  const valido = motivoValido(motivo)
  const cuales = elegidos.filter(id => !ya.has(id) && productos.some(p => p.id === id))
  const listo = reconteos === null || que === 'todo' || que === 'algunos' && cuales.length > 0
  // 307: un lugar sin aprobar con un pedido abierto no vale entero, tampoco si el jefe cierra. Se dice antes de pedir, con la salida
  const traba = !envio.aprobado_en && !envio.reconteo
  const cerrar = () => { setAbierto(false); setMotivo(''); setQue(null); setElegidos([]) }
  if (!abierto) {
    return (
      <div className="cnt-pie">
        <button type="button" className="cnt-accion" onClick={() => setAbierto(true)}>{sumar ? 'Pedir reconteo de otros productos' : 'Pedir reconteo'}</button>
        <span className="cnt-nota">{sumar ? 'Se suman a lo que ya pediste.' : envio.aprobado_en && envio.tipo === 'parcial' ? 'Aprobado a medias: pueden seguir contando; el envío nuevo reemplaza a este y se aprueba de nuevo.'
          : envio.aprobado_en ? 'Este lugar ya está aprobado: sin pedido, no se vuelve a contar.' : 'Si el conteo no te cierra, pedí que lo vuelvan a contar.'}</span>
      </div>
    )
  }
  return (
    <form className="cnt-bloque cnt-config" data-testid="form-reconteo" onSubmit={async ev => {
      ev.preventDefault()
      if (!valido || !listo || pidiendo) return
      setPidiendo(true)
      const hecho = await (que === 'algunos' ? onPedir(envio, valido, cuales) : onPedir(envio, valido))
      setPidiendo(false)
      if (hecho) cerrar()
    }}>
      {traba && (
        <div data-testid="aviso-traba"><Aviso tipo="atencion" titulo={`Si lo pedís ahora, ${productos.length > 1 ? `los ${productos.length} productos de ${envio.lugar} no valen` : `${envio.lugar} no vale`} hasta que recuenten lo que pidas.`}>
          Ni siquiera si el jefe cierra: este lugar todavía no está aprobado. Mejor pedilo <strong>después del cierre</strong>: así lo contado sigue valiendo mientras recuentan. Se puede hasta el día siguiente al conteo.
        </Aviso></div>
      )}
      {reconteos !== null && (
        <fieldset className="rec-que">
          <legend className="cnt-etq">¿Qué hay que volver a contar?</legend>
          <label className="rev-no-esta"><input type="radio" name="rec-que" checked={que === 'algunos'} onChange={() => setQue('algunos')} /><span>Solo algunos productos</span></label>
          {que === 'algunos' && (
            <ul className="rec-productos">
              {productos.map(p => (
                <li key={p.id}><label className="rev-no-esta">
                  <input type="checkbox" disabled={ya.has(p.id)} checked={ya.has(p.id) || elegidos.includes(p.id)}
                    onChange={ev => setElegidos(xs => (ev.target.checked ? [...xs, p.id] : xs.filter(x => x !== p.id)))} />
                  <span>{p.nombre} <small className="cnt-nota">{ya.has(p.id) ? 'ya pedido' : p.contado === null ? 'sin número' : `${numeroTexto(p.contado)} ${p.unidad}`}</small></span></label></li>
              ))}
            </ul>
          )}
          <label className="rev-no-esta"><input type="radio" name="rec-que" checked={que === 'todo'} onChange={() => setQue('todo')} /><span>Todo el lugar</span></label>
          <p className="cnt-nota">En la tablet se abre solo lo que pidas, sin el número anterior. Lo demás queda como está.</p>
        </fieldset>
      )}
      <label className="cnt-etq" htmlFor="cnt-reconteo-motivo">Motivo del reconteo (lo ve quien cuenta: no pongas el número)</label>
      <input id="cnt-reconteo-motivo" className="tip-input" maxLength={MOTIVO_MAX} value={motivo} placeholder="Ej.: faltó la heladera de abajo"
        onChange={ev => setMotivo(ev.target.value)} />
      <div className="cnt-pie">
        <button type="submit" className="cnt-accion primaria" disabled={!valido || !listo || pidiendo}>{pidiendo ? 'Pidiendo…' : 'Confirmar reconteo'}</button>
        <button type="button" className="cnt-accion texto" onClick={cerrar}>Cancelar</button>
      </div>
      {!listo && <p className="cnt-nota" role="note">Elegí qué hay que volver a contar.</p>}
      {!valido && <p className="cnt-nota" role="note">Escribí el motivo (al menos 3 letras).</p>}
    </form>
  )
}

/** «Retirar pedido»: los mismos que lo piden. También cuando la fecha ya cerró y nadie lo contó: es la única salida. */
export function RetirarPedido({ rol, envio, reconteos, reabierta, onRetirar }: { rol: string; envio: EnvioRevision; reconteos: readonly Reconteo[] | null
  /** El área que quedó abierta de nuevo (pedir un reconteo la reabre): retirar no la vuelve a cerrar. */
  reabierta?: string; onRetirar: (e: EnvioRevision) => Promise<boolean> }) {
  const [seguro, setSeguro] = useState(false)
  const [retirando, setRetirando] = useState(false)
  if (!envio.reconteo || reconteos === null || !ROLES_REABREN.includes(rol) || envio.estado !== 'vigente') return null
  const hechos = abiertos(reconteos).filter(r => r.estado === 'contado').length
  if (!seguro) return <div className="cnt-pie"><button type="button" className="cnt-accion texto" onClick={() => setSeguro(true)}>Retirar pedido</button></div>
  return (
    <div className="cnt-bloque" role="group" aria-label="Retirar pedido" data-testid="retirar-pedido">
      <p><strong>¿Retirar el pedido de reconteo de {envio.lugar}?</strong></p>
      <p className="cnt-nota">Valen los números que estaban.{hechos > 0 && ` Lo que ya recontaron (${hechos === 1 ? '1 producto' : `${hechos} productos`}) no entra.`} {envio.aprobado_en ? 'El lugar sigue aprobado.' : 'El lugar se puede aprobar.'} Queda anotado que lo retiraste.</p>
      {reabierta && <p className="cnt-nota" data-testid="retirar-reabierta"><strong>{textoSigueAbierta(reabierta)}</strong></p>}
      <div className="cnt-pie">
        <button type="button" className="cnt-accion primaria" disabled={retirando} onClick={() => { setRetirando(true); void onRetirar(envio).then(hecho => { setRetirando(false); if (hecho) setSeguro(false) }) }}>{retirando ? 'Retirando…' : 'Sí, retirar'}</button>
        <button type="button" className="cnt-accion texto" disabled={retirando} onClick={() => setSeguro(false)}>Cancelar</button>
      </div>
    </div>
  )
}

/** Lo recontado de un lugar ese día: antes → después. */
export function ReconteosLugar({ reconteos }: { reconteos: readonly Reconteo[] }) {
  if (reconteos.length === 0) return null
  const faltan = reconteos.filter(r => r.estado === 'pendiente').length
  return (
    <details className="cnt-bloque" data-testid="reconteos-lugar" open>
      <summary className="cnt-link">Reconteos <span className="cnt-nota">({faltan > 0 ? `${faltan === 1 ? 'falta contar 1' : `faltan contar ${faltan}`} de ${reconteos.length}` : reconteos.length})</span></summary>
      <ul className="rec-lista">
        {reconteos.map(r => (
          <li key={`${r.pedido}:${r.productoId}`} data-testid={`reconteo-${r.productoId}`}>
            <p><strong>{r.nombre}</strong> <span className="rec-cambio">{textoAntes(r)} → <strong>{textoDespues(r)}</strong></span> <small className="cnt-nota">{r.unidad}</small> {textoResultado(r)}</p>
            <p className="cnt-nota">Pidió: {textoPidio(r)} · Contó: {textoConto(r)}{textoRetiro(r)} · «{r.motivo}»</p>
          </li>
        ))}
      </ul>
    </details>
  )
}
