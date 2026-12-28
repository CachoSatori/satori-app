// «Qué pedir hoy», arriba en Proveedores (mig 310; hasta el 28-dic, dentro de «Ver conteos»): owner, contador y manager de su local. Elige un proveedor activado (el que tiene
// días de pedido en su ficha), escribe cuánto hay y la base dice cuánto pedir. La app NUNCA manda nada: arma el texto y la
// persona lo copia. «Hay» y «Pedir» viven en este aparato y solo por hoy; no se guarda ningún pedido ni se crea un conteo.
//   · Número escrito solo si es «Aproximado», y solo con el «Hay» que está en pantalla (si cambió, se vuelve a calcular).
//   · «A ojo» y «Sin datos»: casillero vacío y la última compra a la vista.
//   · El último conteo se muestra con su fecha y no se escribe en «Hay»: puede ser viejo. «Copiado» y «mandado» son marcas de
//     este aparato y de hoy; copiar no es mandar (lo confirma una persona) y cambiar el pedido las saca.
//   · Si la pantalla queda abierta, al cambiar el día en Costa Rica y al volver a la app se lee de nuevo. Los que faltan activar se activan en la misma lista (ActivarProveedores).
import { useEffect, useMemo, useRef, useState } from 'react'
import { Aviso, ErrorLectura } from '../../../shared/ui/estandar'
import { pedidoLeer, pedidosLista } from '../../../shared/api/invQuePedir'
import { horaCR } from '../../../shared/utils'
import { useDiaCR } from '../../../shared/hooks/useDiaCR'
import { ConfirmarMandado } from './ConfirmarMandado'
import { ActivarProveedores } from './ActivarProveedores'
import { fechaLarga, numeroTexto } from './conteoLogica'
import {
  avisoAntes, avisoTexto, borrarBorrador, cantidadTexto, claveBorrador, comoLoVende, conteoTexto, corta, criterioVida, cuandoTexto, deHoy, diaCorto, diasTexto, faltaParaCopiar, guardarBorrador,
  hayParaBase, leerBorrador, leerCopiado, marcarCopiado, mensajeWhatsapp, motivoTexto, NO_SE, PALABRA_TEXTO, porque, presentacionTexto, renglon, unidadHay,
  BORRADOR_VACIO, type Borrador, type ListaPedidos, type Pedido, type ProveedorPedido, type Renglon, type UltimoConteo,
} from './quePedirLogica'

const ESPERA_MS = 500
const SOLO_ACA = 'Lo que copiás o das por mandado se ve solo en este teléfono (o compu).'

export function QuePedir({ local, usuario, elegido: pedido, onElegir, ultimoConteo }: {
  local: string; usuario: string
  /** El proveedor abierto, si lo maneja quien la usa (la dirección de la página). */
  elegido?: string | null; onElegir?: (id: string | null) => void
  /** Lee el último conteo de cada producto; null = no se pudo. Sin esto no se muestra. */
  ultimoConteo?: (local: string) => Promise<ReadonlyMap<string, UltimoConteo> | null>
}) {
  const { dia, regreso } = useDiaCR()
  const [leida, setLeida] = useState<{ dia: string; lista: ListaPedidos } | null>(null)
  const lista = leida?.dia === dia ? leida.lista : null   // la de ayer no se muestra: hoy pueden tocar otros
  const [, repintar] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [vuelta, setVuelta] = useState(0)
  const [interno, setInterno] = useState<string | null>(null)
  const elegido = onElegir ? pedido ?? null : interno, setElegido = onElegir ?? setInterno
  useEffect(() => {
    let vivo = true
    void pedidosLista(local).then(r => { if (!vivo) return; if (r.ok) { setLeida({ dia, lista: r.data }); setError(null) } else setError(r.error) })
    return () => { vivo = false }
  }, [local, vuelta, dia, regreso])
  const reintentar = () => { setError(null); setVuelta(v => v + 1) }
  const marca = (id: string) => (lista ? leerCopiado(usuario, local, id, lista.hoy) : null)

  if (elegido) {
    const sigue = lista ? deHoy(lista).find(p => p.id !== elegido && marca(p.id) === null) : undefined
    return <PedidoProveedor key={`${elegido}:${dia}`} local={local} usuario={usuario} proveedor={elegido} volver={() => setElegido(null)} ultimoConteo={ultimoConteo}
      sigue={sigue && { nombre: sigue.nombre, ir: () => setElegido(sigue.id) }} />
  }
  if (error && !lista) return <div className="cnt est"><ErrorLectura titulo={error} onReintentar={reintentar} /></div>
  if (!lista) return <p className="cnt-nota" style={{ padding: '1rem' }}>Cargando…</p>
  const activados = lista.proveedores.filter(p => p.activado), resto = lista.proveedores.filter(p => !p.activado)
  const hoy = deHoy(lista), despues = activados.filter(p => p.pide !== lista.hoy)
  const faltan = hoy.filter(p => marca(p.id)?.mandado == null).length   // copiado sin confirmar sigue faltando
  const como = (p: ProveedorPedido): string => {
    const m = marca(p.id)
    if (m) return m.mandado === null ? `Copiado a las ${horaCR(m.en)} · ¿lo mandaste?` : `Lo diste por mandado a las ${horaCR(m.mandado)}`
    const n = Object.keys(leerBorrador(claveBorrador(usuario, local, p.id), lista.hoy).hay).length
    return n > 0 ? `Empezado: «Hay» en ${n} ${n === 1 ? 'producto' : 'productos'}` : 'Falta escribir cuánto hay'
  }
  const filas = (ps: ProveedorPedido[], conEstado: boolean) => (
    <ul className="cnt-lugares">
      {ps.map(p => (
        <li key={p.id}>
          <button type="button" className="cnt-lugar" onClick={() => setElegido(p.id)}>
            <span className="cnt-lugar-nombre">{p.nombre}</span>
            <span className="cnt-lugar-detalle">
              {conEstado && <><strong data-estado-pedido={!marca(p.id) ? 'falta' : marca(p.id)!.mandado === null ? 'copiado' : 'mandado'}>{como(p)}</strong><br /></>}
              Se le pide {diasTexto(p.dias)}{p.pide && p.pide !== lista.hoy ? ` · próximo, ${cuandoTexto(lista.hoy, p.pide)}` : ''}
              {p.llega ? ` · llega ${cuandoTexto(lista.hoy, p.llega)}` : ''} · {p.productos} {p.productos === 1 ? 'producto' : 'productos'}
            </span>
          </button>
          {conEstado && marca(p.id) && <ConfirmarMandado usuario={usuario} local={local} proveedor={p.id} nombre={p.nombre} hoy={lista.hoy} marca={marca(p.id)!} onCambio={() => repintar(x => x + 1)} />}
        </li>
      ))}
    </ul>
  )
  const n = (k: number) => `${k} ${k === 1 ? 'proveedor' : 'proveedores'}`
  const titular = hoy.length === 0 ? 'Hoy no toca pedirle a ninguno de los activados.'
    : faltan === 0 ? `Hoy tocaba pedir a ${n(hoy.length)}: ${hoy.length === 1 ? 'lo diste por mandado' : 'los diste por mandados'} en este teléfono.`
      : `Hoy toca pedir a ${n(faltan)}${faltan < hoy.length ? ` más, de ${hoy.length}` : ''}.`
  return (
    <div className="cnt est" data-testid="que-pedir">
      {activados.length > 0 && <p className="qp-titular" data-testid="qp-titular">{titular}</p>}
      <p className="cnt-nota">Hoy es {fechaLarga(lista.hoy).toLowerCase()}. La app calcula y arma el texto; el pedido lo mandás vos.</p>
      {error && <Aviso tipo="error" titulo={`La lista puede estar vieja. ${error}`}><button type="button" className="cnt-link" onClick={reintentar}>Reintentar</button></Aviso>}
      {activados.length === 0 && (
        <Aviso tipo="info" titulo="Todavía no hay proveedores activados.">Sin eso la app no sabe a quién toca pedirle. Se activan abajo, con sus días de pedido.</Aviso>
      )}
      {hoy.length > 0 && <p className="cnt-nota" data-testid="qp-solo-aca">{SOLO_ACA} La app no sabe si otra persona ya pidió desde otro.</p>}
      {hoy.length > 0 && <section aria-label="Para pedir hoy">{filas(hoy, true)}</section>}
      {despues.length > 0 && (
        <details className="qp-resto"><summary>Otros días ({despues.length})</summary><section aria-label="Otros días">{filas(despues, false)}</section></details>
      )}
      {resto.length > 0 && (
        <details className="qp-resto"><summary>Activar proveedores ({resto.length})</summary>
          <ActivarProveedores key={local} local={local} proveedores={resto} semanas={lista.semanas} onActivado={() => setVuelta(v => v + 1)} />
        </details>
      )}
    </div>
  )
}

function PedidoProveedor({ local, usuario, proveedor, volver, sigue, ultimoConteo }: {
  local: string; usuario: string; proveedor: string; volver: () => void
  sigue?: { nombre: string; ir: () => void }
  ultimoConteo?: (local: string) => Promise<ReadonlyMap<string, UltimoConteo> | null>
}) {
  const clave = claveBorrador(usuario, local, proveedor)
  const [leido, setLeido] = useState<{ pedido: Pedido; hay: Record<string, number> } | null>(null)
  const [borrador, setBorrador] = useState<Borrador>(BORRADOR_VACIO)
  const [error, setError] = useState<string | null>(null)
  const [vuelta, setVuelta] = useState(0)
  const pedido = leido?.pedido ?? null
  const [, repintar] = useState(0)
  // Referencia al lado de «Hay». undefined = sin leer; null = no se pudo (se dice)
  const [conteos, setConteos] = useState<ReadonlyMap<string, UltimoConteo> | null | undefined>(undefined)
  useEffect(() => {
    if (!ultimoConteo) return
    let vivo = true
    void ultimoConteo(local).catch(() => null).then(m => { if (vivo) setConteos(m) })
    return () => { vivo = false }
  }, [ultimoConteo, local])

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
  const escribir = (que: 'hay' | 'pedir', id: string, v: string | null) => setBorrador(b => {
    const parte = { ...b[que] }
    if (v === null) delete parte[id]; else parte[id] = v
    const nuevo = { ...b, [que]: parte }
    guardarBorrador(clave, pedido.hoy, nuevo)
    return nuevo
  })
  const marca = leerCopiado(usuario, local, proveedor, pedido.hoy)
  const marcar = (en: number | null) => { marcarCopiado(usuario, local, proveedor, pedido.hoy, en === null ? null : { en, mandado: null }); repintar(x => x + 1) }
  const cambiar = (que: 'hay' | 'pedir', id: string, v: string | null) => { marcar(null); escribir(que, id, v) }   // lo copiado ya no es esto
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
        <Aviso tipo="info" titulo="No hay productos para mostrar.">Salen los que este proveedor facturó en los últimos 90 días y ya tienen producto (se elige en Inventario → «Pendientes»).</Aviso>
      )}
      {conteos === null && <p className="cnt-nota qp-aviso" role="status">No se pudo leer el último conteo: escribí «Hay» mirando el estante.</p>}
      {con.length > 0 && <h3 className="cnt-subtitulo">Con número</h3>}
      <ul className="qp-lista">{con.map(r => <Fila key={r.p.id} r={r} ped={pedido} hay={borrador.hay[r.p.id]} cambiar={cambiar} conteo={conteos ? conteoTexto(r.p, conteos.get(r.p.id), pedido.hoy) : null} />)}</ul>
      {sin.length > 0 && <><h3 className="cnt-subtitulo">A ojo</h3><p className="cnt-nota">Escribí solo lo que vas a pedir. Ahí «Hay» también es obligatorio.</p></>}
      <ul className="qp-lista">{sin.map(r => <Fila key={r.p.id} r={r} ped={pedido} hay={borrador.hay[r.p.id]} cambiar={cambiar} conteo={conteos ? conteoTexto(r.p, conteos.get(r.p.id), pedido.hoy) : null} />)}</ul>
      {pedido.vinosAfuera > 0 && <p className="cnt-nota">Vinos y sakes todavía no salen acá ({pedido.vinosAfuera}).</p>}
      {pedido.deOtro.length > 0 && <p className="cnt-nota">También le comprás, pero casi siempre a otro proveedor: {pedido.deOtro.join(', ')}.</p>}
      {error && <Aviso tipo="error" titulo={error}><button type="button" className="cnt-link" onClick={() => { setError(null); setVuelta(v => v + 1) }}>Volver a calcular</button></Aviso>}
      {falta ? <p className="cnt-nota" role="status" data-testid="qp-falta">{falta}</p>
        : <Mensaje key={mensajeWhatsapp(pedido, rs)} texto={mensajeWhatsapp(pedido, rs)} onCopiado={() => marcar(Date.now())} />}
      {marca && (
        <div className="cnt-nota" data-testid="qp-marca" role="status">
          <strong>{marca.mandado === null ? `Copiado a las ${horaCR(marca.en)} · ¿lo mandaste?` : `Lo diste por mandado a las ${horaCR(marca.mandado)}.`}</strong> Esto se ve solo en este
          teléfono (o compu): en otro sigue por pedir. Avisale a quien también pide.
          <ConfirmarMandado usuario={usuario} local={local} proveedor={proveedor} nombre={pedido.proveedor.nombre} hoy={pedido.hoy} marca={marca} onCambio={() => repintar(x => x + 1)} />
        </div>
      )}
      {marca && (sigue ? <button type="button" className="cnt-accion" onClick={sigue.ir}>Seguir con {sigue.nombre}</button>
        : <button type="button" className="cnt-accion" onClick={volver}>Volver a Proveedores</button>)}
      {!falta && vacios.length > 0 && <p className="cnt-nota">No van en el texto, sin cantidad: {vacios.map(r => r.p.nombre).join(', ')}.</p>}
      {(Object.keys(borrador.hay).length > 0 || Object.keys(borrador.pedir).length > 0) && (
        <button type="button" className="cnt-link" onClick={() => { if (window.confirm('¿Borrar lo que escribiste en este pedido?')) { marcar(null); borrarBorrador(clave); setBorrador(BORRADOR_VACIO) } }}>Empezar de nuevo</button>
      )}
    </div>
  )
}

function Fila({ r, ped, hay, cambiar, conteo }: {
  conteo: string | null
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
      {conteo && <p className="cnt-nota" data-testid="qp-conteo">{conteo}</p>}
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

function Mensaje({ texto, onCopiado }: { texto: string; onCopiado: () => void }) {
  const caja = useRef<HTMLTextAreaElement>(null)
  const [estado, setEstado] = useState<'copiado' | 'a_mano' | null>(null)
  const copiar = async () => {
    try { await navigator.clipboard.writeText(caja.current?.value ?? texto); setEstado('copiado'); onCopiado() }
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
