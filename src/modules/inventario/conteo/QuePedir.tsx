// «Stock y conteos → Qué pedir» (mig 310): owner, contador y manager de su local. Elige un proveedor activado (el que tiene
// días de pedido en su ficha), escribe cuánto hay y la base dice cuánto pedir. La app NUNCA manda nada: arma el texto y la
// persona lo copia. «Hay» y «Pedir» viven en este aparato y solo por hoy; no se guarda ningún pedido ni se crea un conteo.
//   · Número escrito solo si es «Aproximado», y solo con el «Hay» que está en pantalla (si cambió, se vuelve a calcular).
//   · «A ojo» y «Sin datos»: casillero vacío y la última compra a la vista.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Aviso, ErrorLectura } from '../../../shared/ui/estandar'
import { pedidoLeer, pedidosLista } from '../../../shared/api/invQuePedir'
import { fechaLarga, numeroTexto } from './conteoLogica'
import {
  avisoAntes, avisoTexto, borrarBorrador, cantidadTexto, claveBorrador, comoLoVende, corta, criterioVida, cuandoTexto, diaCorto, diasTexto, faltaParaCopiar, guardarBorrador,
  hayParaBase, leerBorrador, mensajeWhatsapp, motivoTexto, NO_SE, PALABRA_TEXTO, porque, presentacionTexto, renglon, unidadHay,
  BORRADOR_VACIO, type Borrador, type ListaPedidos, type Pedido, type ProveedorPedido, type Renglon,
} from './quePedirLogica'

const ESPERA_MS = 500

export function QuePedir({ local, usuario }: { local: string; usuario: string }) {
  const [lista, setLista] = useState<ListaPedidos | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [vuelta, setVuelta] = useState(0)
  const [elegido, setElegido] = useState<string | null>(null)
  useEffect(() => {
    let vivo = true
    void pedidosLista(local).then(r => { if (!vivo) return; if (r.ok) { setLista(r.data); setError(null) } else setError(r.error) })
    return () => { vivo = false }
  }, [local, vuelta])

  if (elegido) return <PedidoProveedor key={elegido} local={local} usuario={usuario} proveedor={elegido} volver={() => setElegido(null)} />
  if (error) return <div className="cnt est"><ErrorLectura titulo={error} onReintentar={() => { setError(null); setVuelta(v => v + 1) }} /></div>
  if (!lista) return <p className="cnt-nota" style={{ padding: '1rem' }}>Cargando…</p>
  const activados = lista.proveedores.filter(p => p.activado), resto = lista.proveedores.filter(p => !p.activado)
  const deHoy = activados.filter(p => p.pide === lista.hoy), despues = activados.filter(p => p.pide !== lista.hoy)
  const grupo = (titulo: string, ps: ProveedorPedido[]) => ps.length > 0 && (
    <section aria-label={titulo}>
      <h3 className="cnt-subtitulo">{titulo}</h3>
      <ul className="cnt-lugares">
        {ps.map(p => (
          <li key={p.id}>
            <button type="button" className="cnt-lugar" onClick={() => setElegido(p.id)}>
              <span className="cnt-lugar-nombre">{p.nombre}</span>
              <span className="cnt-lugar-detalle">
                Se le pide {diasTexto(p.dias)}{p.pide && p.pide !== lista.hoy ? ` · próximo, ${cuandoTexto(lista.hoy, p.pide)}` : ''}
                {p.llega ? ` · llega ${cuandoTexto(lista.hoy, p.llega)}` : ''} · {p.productos} {p.productos === 1 ? 'producto' : 'productos'}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
  return (
    <div className="cnt est" data-testid="que-pedir">
      <p className="cnt-nota">Hoy es {fechaLarga(lista.hoy).toLowerCase()}. La app calcula y arma el texto; el pedido lo mandás vos.</p>
      {activados.length === 0 && (
        <Aviso tipo="info" titulo="Todavía no hay proveedores activados.">Se activan al cargarles los días de pedido en su ficha.</Aviso>
      )}
      {grupo('Para pedir hoy', deHoy)}
      {grupo('Otros días', despues)}
      {resto.length > 0 && (
        <details className="qp-resto" open={activados.length === 0}>
          <summary>Sin activar ({resto.length})</summary>
          <ul className="cnt-lugares">
            {resto.map(p => (
              <li key={p.id} className="qp-sin-activar">
                <span><strong>{p.nombre}</strong><br />
                  <small>{p.propuesta.length > 0 ? `Según sus facturas: ${diasTexto(p.propuesta)}` : 'Factura sin día fijo'} · {p.productos} {p.productos === 1 ? 'producto' : 'productos'}</small></span>
                <Link className="cnt-link" to={`/proveedores?p=${p.id}`}>Cargar días</Link>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

function PedidoProveedor({ local, usuario, proveedor, volver }: { local: string; usuario: string; proveedor: string; volver: () => void }) {
  const clave = claveBorrador(usuario, local, proveedor)
  const [leido, setLeido] = useState<{ pedido: Pedido; hay: Record<string, number> } | null>(null)
  const [borrador, setBorrador] = useState<Borrador>(BORRADOR_VACIO)
  const [error, setError] = useState<string | null>(null)
  const [vuelta, setVuelta] = useState(0)
  const pedido = leido?.pedido ?? null

  // Primera lectura (sin «Hay»): trae los productos y el día; recién ahí se recupera lo que quedó escrito hoy en el aparato.
  useEffect(() => {
    if (leido) return
    let vivo = true
    void pedidoLeer(local, proveedor, {}).then(r => {
      if (!vivo) return
      if (!r.ok) { setError(r.error); return }
      setError(null); setBorrador(leerBorrador(clave, r.data.hoy)); setLeido({ pedido: r.data, hay: {} })
    })
    return () => { vivo = false }
  }, [local, proveedor, clave, leido, vuelta])

  // Cada cambio de «Hay» vuelve a pedir la cuenta: la hace la base, una sola (nada se guarda ahí).
  const hayTexto = pedido ? JSON.stringify(hayParaBase(pedido.productos, borrador)) : null
  const hayLeido = leido ? JSON.stringify(leido.hay) : null
  useEffect(() => {
    if (hayTexto === null || hayTexto === hayLeido) return
    let vivo = true                  // solo vale la última respuesta pedida
    const espera = setTimeout(() => {
      const hay = JSON.parse(hayTexto) as Record<string, number>
      void pedidoLeer(local, proveedor, hay).then(r => {
        if (!vivo) return
        if (r.ok) { setError(null); setLeido({ pedido: r.data, hay }) } else setError(r.error)
      })
    }, ESPERA_MS)
    return () => { vivo = false; clearTimeout(espera) }
  }, [hayTexto, hayLeido, local, proveedor, vuelta])

  const rs = useMemo(() => leido ? leido.pedido.productos.map(p => renglon(p, borrador, leido.hay)) : [], [leido, borrador])
  if (!pedido) {
    return (
      <div className="cnt est">
        <button type="button" className="cnt-link qp-volver" onClick={volver}>← Proveedores</button>
        {error ? <ErrorLectura titulo={error} onReintentar={() => { setError(null); setVuelta(v => v + 1) }} /> : <p className="cnt-nota">Cargando…</p>}
      </div>
    )
  }
  const cambiar = (que: 'hay' | 'pedir', id: string, v: string | null) => setBorrador(b => {
    const parte = { ...b[que] }
    if (v === null) delete parte[id]; else parte[id] = v
    const nuevo = { ...b, [que]: parte }
    guardarBorrador(clave, pedido.hoy, nuevo)
    return nuevo
  })
  const con = rs.filter(r => r.p.palabra === 'aproximado'), sin = rs.filter(r => r.p.palabra !== 'aproximado')
  const falta = faltaParaCopiar(rs)
  const vacios = con.filter(r => r.contestado && !r.calculando && r.cantidad === null)
  return (
    <div className="cnt est" data-testid="que-pedir-pedido">
      <button type="button" className="cnt-link qp-volver" onClick={volver}>← Proveedores</button>
      <div>
        <h2 className="cnt-titulo">{pedido.proveedor.nombre}</h2>
        <p className="cnt-nota">
          {pedido.pide !== pedido.hoy && <>Se le pide {cuandoTexto(pedido.hoy, pedido.pide)} · </>}Llega {cuandoTexto(pedido.hoy, pedido.llega)} ·
          tiene que alcanzar hasta que llegue el siguiente, {cuandoTexto(pedido.hoy, pedido.llegaSiguiente)}
        </p>
        <p className="cnt-nota" data-testid="qp-personas">Personas esperadas: {pedido.personas.map(x => `${diaCorto(x.fecha, pedido.hoy)}, ${numeroTexto(Math.round(x.personas))}`).join(' · ')}</p>
      </div>
      {con.length > 0 && criterioVida(pedido) && <p className="cnt-nota" data-testid="qp-criterio">{criterioVida(pedido)}</p>}
      {!pedido.ventasAlDia && (
        <Aviso tipo="atencion" titulo="Faltan ventas del PoS de estos días.">Sin saber cuánta gente vino no hay números: hoy se pide a ojo.</Aviso>
      )}
      {pedido.productos.length === 0 && (
        <Aviso tipo="info" titulo="No hay productos para mostrar.">Salen los que este proveedor facturó en los últimos 90 días y ya tienen producto en «Líneas y costos».</Aviso>
      )}
      {con.length > 0 && <h3 className="cnt-subtitulo">Con número</h3>}
      <ul className="qp-lista">{con.map(r => <Fila key={r.p.id} r={r} ped={pedido} hay={borrador.hay[r.p.id]} cambiar={cambiar} />)}</ul>
      {sin.length > 0 && <><h3 className="cnt-subtitulo">A ojo</h3><p className="cnt-nota">Escribí solo lo que vas a pedir. Ahí «Hay» también es obligatorio.</p></>}
      <ul className="qp-lista">{sin.map(r => <Fila key={r.p.id} r={r} ped={pedido} hay={borrador.hay[r.p.id]} cambiar={cambiar} />)}</ul>
      {pedido.vinosAfuera > 0 && <p className="cnt-nota">Vinos y sakes todavía no salen acá ({pedido.vinosAfuera}).</p>}
      {pedido.deOtro.length > 0 && <p className="cnt-nota">También le comprás, pero casi siempre a otro proveedor: {pedido.deOtro.join(', ')}.</p>}
      {error && <Aviso tipo="error" titulo={error}><button type="button" className="cnt-link" onClick={() => { setError(null); setVuelta(v => v + 1) }}>Volver a calcular</button></Aviso>}
      {falta ? <p className="cnt-nota" role="status" data-testid="qp-falta">{falta}</p>
        : <Mensaje key={mensajeWhatsapp(pedido, rs)} texto={mensajeWhatsapp(pedido, rs)} />}
      {!falta && vacios.length > 0 && <p className="cnt-nota">No van en el texto, sin cantidad: {vacios.map(r => r.p.nombre).join(', ')}.</p>}
      {(Object.keys(borrador.hay).length > 0 || Object.keys(borrador.pedir).length > 0) && (
        <button type="button" className="cnt-link" onClick={() => { if (window.confirm('¿Borrar lo que escribiste en este pedido?')) { borrarBorrador(clave); setBorrador(BORRADOR_VACIO) } }}>Empezar de nuevo</button>
      )}
    </div>
  )
}

function Fila({ r, ped, hay, cambiar }: {
  r: Renglon; ped: Pedido; hay: string | undefined; cambiar: (que: 'hay' | 'pedir', id: string, v: string | null) => void
}) {
  const { p } = r
  const [abierto, setAbierto] = useState(false)
  const uh = unidadHay(p), noSe = hay === NO_SE
  const aviso = r.sugerido !== null || (r.contestado && !r.calculando && !noSe) ? avisoTexto(p, ped) : null
  const antes = r.contestado && !r.calculando && !noSe ? avisoAntes(p, ped) : null
  const conCuenta = p.cuenta !== null && !r.calculando && r.contestado && !noSe
  return (
    <li className="qp-fila" data-testid={`qp-${p.id}`}>
      <strong className="qp-nombre">{p.nombre}</strong>
      <div className="qp-casillas">
        <label><span className="cnt-etq">Hay</span>
          <span className="qp-casilla"><input type="text" inputMode="decimal" autoComplete="off" aria-label={`Hay de ${p.nombre}`} disabled={noSe} aria-invalid={r.hayMal || undefined}
            value={noSe ? '' : hay ?? ''} onChange={e => cambiar('hay', p.id, e.target.value.trim() === '' ? null : e.target.value)} /> {corta(uh.texto)}</span></label>
        <label className="qp-nose"><input type="checkbox" checked={noSe} aria-label={`No sé cuánto hay de ${p.nombre}`}
          onChange={e => cambiar('hay', p.id, e.target.checked ? NO_SE : null)} /> No sé</label>
        <label><span className="cnt-etq">Pedir</span>
          <span className="qp-casilla"><input type="text" inputMode="decimal" autoComplete="off" aria-label={`Pedir de ${p.nombre}`} aria-invalid={Number.isNaN(r.cantidad ?? 0) || undefined}
            value={r.texto} onChange={e => cambiar('pedir', p.id, e.target.value)} /> {corta(presentacionTexto(p))}</span></label>
      </div>
      <p className="cnt-nota" data-testid="qp-palabra">
        <strong>{PALABRA_TEXTO[p.palabra]}</strong>{p.palabra !== 'sin_datos' && ' · por compras'}
        {r.calculando && ' · calculando…'}
        {conCuenta && p.pedir === 0 && (p.despues ? ' · hoy no entra más' : ' · no hace falta pedir')}
        {conCuenta && p.pedir !== null && p.pedir > 0 && <> · {numeroTexto(p.pedir)} {presentacionTexto(p, p.pedir)}{p.rango && p.rango[0] !== p.rango[1] && ` (entre ${numeroTexto(p.rango[0])} y ${numeroTexto(p.rango[1])})`}</>}
        {p.palabra === 'aproximado' && !r.contestado && ' · escribí cuánto hay para ver el número'}
        {p.palabra === 'aproximado' && noSe && ' · sin saber cuánto hay no hay número'}
        {conCuenta && <> · <button type="button" className="cnt-link" aria-expanded={abierto} onClick={() => setAbierto(x => !x)}>El porqué</button></>}
        {r.aMano && r.sugerido !== null && r.cantidad !== r.sugerido && <> · <button type="button" className="cnt-link" onClick={() => cambiar('pedir', p.id, null)}>Volver a {numeroTexto(r.sugerido)}</button></>}
      </p>
      {p.palabra !== 'aproximado' && <p className="cnt-nota">{motivoTexto(p)}</p>}
      {antes && <p className="cnt-nota qp-aviso" data-testid="qp-antes">{antes}</p>}
      {aviso && <p className={`cnt-nota${p.pedir === null || p.aviso === 'tope_corto' ? ' qp-aviso' : ''}`} data-testid="qp-aviso">{aviso}</p>}
      {p.ultima && <p className="cnt-nota" data-testid="qp-ultima">La última vez: {comoLoVende(p, p.ultima.cantidad)}, el {fechaLarga(p.ultima.fecha).toLowerCase()}.</p>}
      {p.recientes.length > 0 && (
        <p className="cnt-nota qp-reciente" data-testid="qp-reciente">Facturado hace poco, confirmá si llegó: {p.recientes.map(x => `${cantidadTexto(p, x.cantidad)} el ${diaCorto(x.fecha, ped.hoy)}`).join(' · ')}. Si no llegó, descontalo de lo que pedís.</p>
      )}
      {abierto && conCuenta && <ul className="qp-porque" data-testid="qp-porque">{porque(p, ped).map(t => <li key={t}>{t}</li>)}</ul>}
    </li>
  )
}

function Mensaje({ texto }: { texto: string }) {
  const caja = useRef<HTMLTextAreaElement>(null)
  const [estado, setEstado] = useState<'copiado' | 'a_mano' | null>(null)
  const copiar = async () => {
    try { await navigator.clipboard.writeText(caja.current?.value ?? texto); setEstado('copiado') }
    catch { caja.current?.focus(); caja.current?.select(); setEstado('a_mano') }
  }
  return (
    <section className="qp-mensaje" aria-label="Texto para el proveedor">
      <h3 className="cnt-subtitulo">Texto para el proveedor</h3>
      <textarea ref={caja} defaultValue={texto} rows={texto.split('\n').length + 1} aria-label="Texto del pedido" onChange={() => setEstado(null)} />
      <button type="button" className="cnt-accion primaria" onClick={() => void copiar()}>Copiar para WhatsApp</button>
      <p className="cnt-nota" role="status">
        {estado === 'copiado' ? '✓ Copiado. Pegalo en el chat del proveedor: la app no lo manda.'
          : estado === 'a_mano' ? 'No se pudo copiar solo. El texto quedó seleccionado: mantenelo apretado y tocá «Copiar».'
            : 'Revisalo antes de copiar. La app no lo manda ni lo guarda.'}
      </p>
    </section>
  )
}
