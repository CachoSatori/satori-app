// Inventario · «quedó sin enviar» de cuando se contaba con sesión. Sin nada guardado no muestra nada. Lo pendiente sale solo
// con las mismas reglas de la cola (mismo id, en orden); lo que la base rechaza y lo tecleado sin guardar se ve con sus números
// hasta que la persona lo descarte. Nunca se borra solo. Lo tecleado sin guardar lo ve quien contó (su ficha de empleado) y owner o
// manager; a otra persona solo se le dice que hay algo, sin números ni «Descartar».
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { conteoCatalogo, conteoEnviar, misEmpleados } from '../../../shared/api/invConteo'
import { almacenLocal, confirmarEnCola, dejarParaEncargado, descartar, vaciar, type ItemCola } from './colaConteo'
import { borrarBorrador, guardarDescartes, leerDescartes } from './almacenAparato'
import { fechaLarga, numeroTexto, valorTexto } from './conteoLogica'
import { borradoresSesion, claveColaSesion, nombresGuardados } from './colaSesion'
import './conteo.css'

const CADA_MS = 30_000

export function ColaSesion({ usuario, rol }: { usuario: string; rol: string }) {
  const almacen = useMemo(() => almacenLocal(claveColaSesion(usuario)), [usuario])
  const leer = useCallback(() => ({ cola: almacen.leer(), borradores: borradoresSesion(), descartes: leerDescartes('sesion') }), [almacen])
  const [dato, setDato] = useState(leer)
  const [salieron, setSalieron] = useState(0)
  const releer = useCallback(() => setDato(leer()), [leer])

  const mandar = useCallback(async () => {
    if (!almacen.leer().some(i => i.estado === 'pendiente')) return
    const r = await vaciar(almacen, item => conteoEnviar(item.local, item.envio), async item => {
      const c = await conteoCatalogo(item.local, item.area)
      if (!c.ok) return c.red ? 'red' : undefined
      return c.data.local === item.local ? c.data.lugares.find(l => l.id === item.envio.lugar_id) : undefined
    })
    if (r.descartes.length > 0) guardarDescartes('sesion', [...leerDescartes('sesion').filter(d => !r.descartes.some(x => x.id === d.id)), ...r.descartes])
    setSalieron(n => n + r.enviados)
    releer()
  }, [almacen, releer])

  useEffect(() => {
    const ir = () => { void mandar() }
    ir()
    window.addEventListener('online', ir)
    const t = window.setInterval(ir, CADA_MS)
    return () => { window.removeEventListener('online', ir); window.clearInterval(t) }
  }, [mandar])

  const gerencia = rol === 'owner' || rol === 'manager'
  const hayBorradores = dato.borradores.length > 0
  const [fichas, setFichas] = useState<string[] | null>(null)   // null: todavía no se sabe
  useEffect(() => {
    if (gerencia || !hayBorradores) return
    let vivo = true
    void misEmpleados(usuario).then(r => { if (vivo) setFichas(r.ok ? r.data : []) })
    return () => { vivo = false }
  }, [gerencia, hayBorradores, usuario])

  const { cola, descartes } = dato
  const borradores = dato.borradores.filter(b => gerencia || (!!b.empleado && !!fichas?.includes(b.empleado)))
  const ajenos = !gerencia && fichas !== null && borradores.length < dato.borradores.length
  if (cola.length + dato.borradores.length + descartes.length + salieron === 0) return null
  const n = nombresGuardados()
  const pendientes = cola.filter(i => i.estado === 'pendiente')
  const numeros = (i: ItemCola) => (
    <ul className="cnt-candidatos">
      {i.envio.lineas.map(l => { const p = n.producto(l.producto_id); return <li key={l.producto_id}>{p.nombre}: <strong>{numeroTexto(l.cantidad)} {p.unidad}</strong></li> })}
      {(i.envio.no_esta ?? []).map(id => <li key={id}>{n.producto(id).nombre}: <strong>no está en este lugar</strong></li>)}
    </ul>
  )
  return (
    <div className="cnt est cnt-cola" data-testid="cola-sesion">
      {salieron > 0 && <Aviso tipo="hecho" titulo={salieron === 1 ? 'Salió un envío que había quedado guardado.' : `Salieron ${salieron} envíos que habían quedado guardados.`} />}
      {pendientes.length > 0 && (
        <Aviso tipo="atencion" titulo={`${pendientes.length === 1 ? 'Un conteo tuyo espera' : `${pendientes.length} conteos tuyos esperan`} señal en este aparato.`}>
          Salen solos con esta pantalla abierta. <button type="button" className="cnt-link" onClick={() => void mandar()}>Probar ahora</button>
        </Aviso>
      )}
      {cola.filter(i => i.estado === 'confirmar').map(i => (
        <div key={i.id} className="cnt-rechazado" role="alert">
          <Aviso tipo="atencion" titulo={`${n.lugar(i.envio.lugar_id)}: hay números muy distintos a la vez pasada.`}>Quedó enviado, pero no cuenta hasta que alguien lo confirme.</Aviso>
          <ul className="cnt-candidatos">
            {(i.a_confirmar ?? []).map(a => { const p = n.producto(a.producto_id); return (
              <li key={a.producto_id}>{p.nombre}: <strong>{numeroTexto(a.cantidad)} {p.unidad}</strong>
                {a.vez_pasada !== null && <> · la vez pasada{a.fecha ? ` (${fechaLarga(a.fecha)})` : ''}: {numeroTexto(a.vez_pasada)} {p.unidad}</>}</li>
            ) })}
          </ul>
          <div className="cnt-pie">
            <button type="button" className="cnt-accion primaria" onClick={() => { confirmarEnCola(almacen, i.id); releer(); void mandar() }}>Sí, están bien</button>
            <button type="button" className="cnt-accion texto" onClick={() => { dejarParaEncargado(almacen, i.id); releer() }}>Que lo vea el encargado</button>
          </div>
        </div>
      ))}
      {cola.filter(i => i.estado === 'rechazado').map(i => (
        <div key={i.id} className="cnt-rechazado" role="alert">
          <Aviso tipo="error" titulo={`No se pudo enviar ${n.lugar(i.envio.lugar_id)} (${fechaLarga(i.fecha_catalogo)}).`}>{i.motivo ?? ''} Si todavía sirve, contalo en la tablet.</Aviso>
          {numeros(i)}
          <Descartar texto="Descartar este envío" onSi={() => { descartar(almacen, i.id); releer() }} />
        </div>
      ))}
      {descartes.map(d => (
        <div key={d.id} className="cnt-rechazado" role="alert">
          {d.productos.length > 0 && <Aviso tipo="atencion" titulo={`${n.lugar(d.lugar_id)}: había un dato más nuevo y quedó ese.`}>{d.productos.map(p => p.nombre || n.producto(p.producto_id).nombre).join(', ')}</Aviso>}
          {(d.cambiadas ?? []).length > 0 && <Aviso tipo="atencion" titulo={`${n.lugar(d.lugar_id)}: tu respuesta cambió la de otra persona.`}>{(d.cambiadas ?? []).map(p => p.nombre || n.producto(p.producto_id).nombre).join(', ')}</Aviso>}
          <div className="cnt-pie"><button type="button" className="cnt-accion" onClick={() => { guardarDescartes('sesion', leerDescartes('sesion').filter(x => x.id !== d.id)); releer() }}>Entendido</button></div>
        </div>
      ))}
      {ajenos && <Aviso tipo="atencion" titulo="En este aparato hay números de un conteo que no se enviaron.">No figuran a tu nombre. Avisá al gerente: los ve entrando acá con su usuario.</Aviso>}
      {borradores.map(b => (
        <div key={`${b.local}:${b.lugar}:${b.fecha}`} className="cnt-rechazado" role="alert">
          <Aviso tipo="atencion" titulo={`${b.nombre} (${fechaLarga(b.fecha)}): números tecleados en este aparato que no se enviaron.`}>No salen solos. Si todavía sirven, pasalos a la tablet.</Aviso>
          <ul className="cnt-candidatos">{b.valores.map((v, k) => <li key={k}>{v.nombre}: <strong>{valorTexto(v.valor)} {v.valor.no_esta ? '' : v.unidad}</strong></li>)}</ul>
          <Descartar texto="Descartar estos números" onSi={() => { borrarBorrador('sesion', b.local, b.lugar, b.fecha); releer() }} />
        </div>
      ))}
    </div>
  )
}

function Descartar({ texto, onSi }: { texto: string; onSi: () => void }) {
  const [seguro, setSeguro] = useState(false)
  if (!seguro) return <button type="button" className="cnt-link" onClick={() => setSeguro(true)}>{texto}</button>
  return (
    <span className="cnt-pie">¿Seguro? Se borran de este aparato.{' '}
      <button type="button" className="cnt-link peligro" onClick={onSi}>Sí, descartar</button>{' '}
      <button type="button" className="cnt-link" onClick={() => setSeguro(false)}>No</button>
    </span>
  )
}
