/**
 * ¿En qué mesa está? · La mesa es el botón (rediseño del Club, mejora 4, parte 1). Grilla de los pedidos abiertos del local
 * (puente, ~75 s), por área y en orden. Un toque elige; el servidor guarda el pedido y la hora del escaneo: lo que viaja a
 * la base es lo mismo que con la lista de antes (`posDePedido` / `posDeFactura`).
 *  · Con una elegida queda solo esa, en grande, con «Me equivoqué de mesa»: vuelve a la grilla (recién leída) sin registrar nada.
 *  · Dos pedidos en la misma mesa son dos botones, con su número y su monto. Sin número de mesa: por número de pedido.
 *  · Plan B («Ya pagó»): la lista de facturas cobradas de las últimas 2 h (hora, total, mesa si tiene; S0b: también las que
 *    esperan el cierre de caja, marcadas). Con el PoS atrasado se abre sola y lo dice; sin señal no se adivina: «Reintentar».
 * `modoTarjeta` (SOLO la tarjeta física del referente, mig 174, decisión del dueño 15-nov): la lista trae las cobradas
 * HOY (día CR), se busca por los últimos dígitos del tiquete hasta 3 días CR atrás (para cargar al día siguiente una
 * tarjeta de anoche) y una factura que ya tiene tarjeta o cupón se muestra marcada y no se elige (la base también la
 * frena). Cupón, canje y visita de socio siguen con las últimas 2 h.
 * `set` recibe además el pax del pedido (una factura no lo trae) y si había otro pedido en esa mesa; no viajan a la base.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  aClubError, buscarFacturas, describirFactura, digitosTiquete, fmtColones, getFacturasRecientes, getPedidosAbiertos, marcaFactura,
  MIN_DIGITOS_TIQUETE, MSG_TIQUETE_NO_APARECE, posDeFactura, posDePedido, type FacturaReciente, type PedidoAbierto, type PosRef,
} from '../../shared/api/club'
import { dateCR, todayCR } from '../../shared/utils'
import { Aviso, Btn } from './ui'
import { C, inputStyle, labelStyle } from './estilos'
import { nombreArea } from './areasPos'
import { claveDe, diaPedido, lineaFactura, MSG_FACTURA_USADA, nombreBoton, nombreMesa, parecidas, sectores, sinMesa, type BotonMesa } from './mesas'

const horaCR = (d: Date) => d.toLocaleTimeString('es-CR', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Costa_Rica' })
const total = (p: PedidoAbierto) => p.total_crc == null ? null : fmtColones(Number(p.total_crc))
const pers = (n: number | null | undefined) => n ? `${n} ${n === 1 ? 'persona' : 'personas'}` : null

export function SelectorMesa({ v, set, modoTarjeta = false, fijo = false, cerrado = false }: {
  v: PosRef | null; set: (p: PosRef | null, pax?: number | null, repetida?: boolean) => void; modoTarjeta?: boolean
  /** Enviando, sin respuesta o con un rechazo definitivo: la mesa no se cambia. */
  fijo?: boolean
  /** La base contestó que ese pedido ya no se puede elegir: se ofrece la factura. */
  cerrado?: boolean
}) {
  const [pedidos, setPedidos] = useState<PedidoAbierto[] | null>(null)
  const [leida, setLeida] = useState('')
  const [facturas, setFacturas] = useState<FacturaReciente[] | null>(null)
  const [err, setErr] = useState<'red' | 'atrasado' | 'otro' | false>(false)
  const [errB, setErrB] = useState<string | false>(false)
  const [tiquete, setTiquete] = useState('')
  /** null = la lista de hoy; si no, los dígitos buscados */
  const [buscado, setBuscado] = useState<string | null>(null)
  const [planB, setPlanB] = useState(v?.modo === 'factura')
  const turno = useRef(0)   // una respuesta vieja no cambia la grilla debajo del dedo
  const cargar = useCallback(() => {
    const t = ++turno.current
    setErr(false); setPedidos(null)
    getPedidosAbiertos().then(p => {
      if (t !== turno.current) return
      setPedidos(p); setLeida(horaCR(new Date())); if (p.length === 0) setPlanB(true)
    }).catch(e => {
      if (t !== turno.current) return
      const ce = aClubError(e)
      setPedidos([])
      if (ce.esRed) { setErr('red'); return }
      // CLUB-AUD-27: sin puente al día, la lista no es confiable → plan B con el motivo.
      setErr(/puente sin datos/i.test(ce.message) ? 'atrasado' : 'otro'); setPlanB(true)
    })
  }, [])
  const cargarB = useCallback((q: string | null = null) => {
    setErrB(false); setFacturas(null); setBuscado(q)
    ;(modoTarjeta ? buscarFacturas(q) : getFacturasRecientes()).then(setFacturas).catch(e => {
      setErrB(q ? aClubError(e).message : 'No se pudo cargar la lista de facturas. Probá «Actualizar».'); setFacturas([])
    })
  }, [modoTarjeta])
  const digitos = digitosTiquete(tiquete)
  const buscarTiquete = () => { if (digitos.length >= MIN_DIGITOS_TIQUETE) cargarB(digitos) }
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { cargar() }, [cargar])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { if (planB) cargarB() }, [planB, cargarB])

  const volverALasMesas = () => { setPlanB(false); set(null); cargar() }

  if (v !== null) {
    // El número de pedido se reinicia cada día: puede haber dos abiertos con el mismo. Los distingue la clave.
    const p = v.modo === 'pedido' ? pedidos?.find(x => v.clave ? v.clave === x.clave : v.pedido === x.pedido) : undefined
    const f = v.modo === 'factura' ? facturas?.find(x => x.numero_factura === v.numero_factura) : undefined
    const ojo = parecidas(v, pedidos)
    const detalle = v.modo === 'pedido'
      ? [sinMesa(v.mesa) ? null : `Pedido ${v.pedido}`, diaPedido(v.clave), p?.salonero, v.total == null ? null : fmtColones(v.total)]
      : [`Factura de las ${describirFactura({ hora: v.hora, total_crc: v.total, mesa: null, consecutivo_fe: f?.consecutivo_fe })}`]
    return (
      <div role="group" aria-label="Mesa elegida">
        <span style={labelStyle}>{v.modo === 'factura' ? 'Factura (plan B)' : 'Mesa'}</span>
        <div style={{ fontSize: '1.9rem', fontWeight: 800, lineHeight: 1.1 }}>{nombreMesa(v)}</div>
        <div style={{ fontSize: '1rem', fontWeight: 600, marginTop: 2 }}>
          {[sinMesa(v.mesa) ? 'Sin número de mesa en el PoS' : null, pers(p?.pax)].filter(Boolean).join(' · ')}
        </div>
        <div style={{ fontSize: '0.85rem', color: C.muted }}>{detalle.filter(Boolean).join(' · ')}</div>
        {ojo && <div style={{ fontSize: '0.88rem', fontWeight: 700, color: C.red, marginTop: 4 }}>{ojo}</div>}
        {cerrado && !fijo
          ? <Btn onClick={() => { set(null); setPlanB(true) }} style={{ marginTop: 8, width: '100%' }}>Elegir la factura</Btn>
          : null}
        <Btn variant="secondary" disabled={fijo} style={{ marginTop: 8, width: '100%' }}
          onClick={() => { if (v.modo === 'pedido') volverALasMesas(); else set(null) }}>
          {v.modo === 'factura' ? 'Me equivoqué de factura' : 'Me equivoqué de mesa'}
        </Btn>
      </div>
    )
  }

  if (!planB) {
    return (
      <div>
        <h2 style={{ fontSize: '1.15rem', fontWeight: 700, margin: 0, color: C.ink }}>¿En qué mesa está?</h2>
        {pedidos === null && <div role="status" style={{ color: C.muted, padding: '0.6rem 0' }}>Buscando las mesas abiertas…</div>}
        {err === 'red' && (
          <div style={{ marginTop: 6, display: 'grid', gap: 8 }}>
            <Aviso tono="error">
              Sin conexión: no se ven las mesas ni se puede registrar. No quedó nada registrado.
              <div style={{ marginTop: 4, fontWeight: 500 }}>
                Cuando vuelva la señal, tocá «Reintentar». Si para entonces ya pagaron, se registra igual con «Ya pagó»{' '}
                {modoTarjeta ? '(las cobradas hoy, o por número de tiquete).' : '(hasta 2 horas después de cobrar).'}
              </div>
            </Aviso>
            <Btn onClick={cargar}>Reintentar</Btn>
          </div>
        )}
        {pedidos !== null && pedidos.length > 0 && (
          <>
            <div style={{ fontSize: '0.8rem', color: C.muted }}>Tocá la mesa. Son las abiertas en el PoS a las {leida}.</div>
            {sectores(pedidos).map((s, i) => {
              const sueltos = s.mesas.some(m => sinMesa(m.pedido.mesa))
              return (
                <section key={s.titulo ?? i} aria-label={s.titulo ?? 'Mesas'} style={{ marginTop: 8 }}>
                  {s.titulo && <span style={labelStyle}>{s.titulo}</span>}
                  {sueltos && <div style={{ fontSize: '0.8rem', color: C.muted, marginBottom: 4 }}>El PoS no dice la mesa (por ejemplo, delivery o para llevar): fijate en el número de pedido.</div>}
                  <div style={{ display: 'grid', gap: 7, gridTemplateColumns: `repeat(auto-fill, minmax(${sueltos ? 130 : 70}px, 1fr))` }}>
                    {s.mesas.map(m => <Mesa key={m.clave} m={m} onElegir={() => set(posDePedido(m.pedido), m.pedido.pax, m.repetida)} />)}
                  </div>
                </section>
              )
            })}
          </>
        )}
        {pedidos !== null && err !== 'red' && (
          <div style={{ marginTop: 12 }}>
            <span style={labelStyle}>¿No está la mesa?</span>
            <div style={{ display: 'flex', gap: 6 }}>
              <Btn variant="secondary" onClick={cargar} style={{ flex: 1 }}>Actualizar</Btn>
              <Btn variant="secondary" onClick={() => setPlanB(true)} style={{ flex: 1 }}>Ya pagó</Btn>
            </div>
          </div>
        )}
      </div>
    )
  }

  return (
    <div>
      <span style={labelStyle}>Factura (plan B)</span>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ fontSize: '0.85rem', color: err ? C.red : C.muted, fontWeight: err ? 600 : 400 }}>
          {err === 'atrasado' ? 'El PoS está atrasado: no se sabe qué mesas están abiertas ahora. Si ya pagaron, elegí'
            : err ? 'No se pudo cargar la lista de mesas. Si ya pagaron, elegí'
            : pedidos?.length === 0 ? 'No hay mesas abiertas en el PoS. Elegí' : 'Si ya pagaron, elegí'}{' '}
          {modoTarjeta ? 'la factura de la lista (cobradas hoy) o buscala por número de tiquete.' : 'la factura de la lista (cobradas en las últimas 2 horas).'}
        </div>
        {modoTarjeta && <form onSubmit={e => { e.preventDefault(); buscarTiquete() }} style={{ display: 'flex', gap: 6, alignItems: 'flex-end' }}>
          <label style={{ flex: 1 }}>
            <span style={labelStyle}>Buscar por número de tiquete</span>
            <input value={tiquete} onChange={e => setTiquete(e.target.value)} inputMode="numeric" autoComplete="off"
              placeholder={`Últimos dígitos (mínimo ${MIN_DIGITOS_TIQUETE})`} style={inputStyle} />
          </label>
          <Btn type="submit" variant="secondary" disabled={digitos.length < MIN_DIGITOS_TIQUETE}>Buscar</Btn>
        </form>}
        {buscado && (
          <div style={{ fontSize: '0.85rem', color: C.muted }}>
            Tiquetes que terminan en {buscado} (hoy y los 3 días anteriores).
          </div>
        )}
        {facturas === null && <div style={{ color: C.muted }}>Cargando facturas…</div>}
        {errB && <div style={{ color: C.red, fontSize: '0.85rem' }}>{errB}</div>}
        {facturas?.length === 0 && !errB && (
          <div style={{ color: C.muted, fontSize: '0.85rem' }}>
            {buscado ? MSG_TIQUETE_NO_APARECE
              : modoTarjeta ? 'No hay facturas cobradas hoy en este local. Cobrá la cuenta en el PoS y tocá «Actualizar»; si es de otro día, buscala por número de tiquete.'
              : 'No hay facturas cobradas en las últimas 2 horas. Cobrá la cuenta en el PoS y tocá «Actualizar».'}
          </div>
        )}
        {facturas?.map(f => {
          const bloqueada = modoTarjeta && !!f.usada
          const dia = modoTarjeta ? dateCR(f.hora) : ''
          return (
            <button key={f.numero_factura} type="button" onClick={() => { if (!bloqueada) set(posDeFactura(f)) }} disabled={bloqueada}
              style={{ textAlign: 'left', minHeight: 52, borderRadius: 8, padding: '0.6rem 0.8rem', border: `2px solid ${C.border}`, background: '#fff', color: C.ink, fontFamily: 'inherit',
                       cursor: bloqueada ? 'not-allowed' : 'pointer', opacity: bloqueada ? 0.6 : 1 }}>
              <div style={{ fontSize: '1.05rem', fontWeight: 700 }}>
                {dia && dia !== todayCR() ? `${dia.slice(8, 10)}/${dia.slice(5, 7)} · ` : ''}{lineaFactura(f)}
              </div>
              {bloqueada && <div style={{ fontSize: '0.8rem', color: C.red, fontWeight: 600 }}>{MSG_FACTURA_USADA}</div>}
              {marcaFactura(f) && <div style={{ fontSize: '0.8rem', color: C.muted }}>{marcaFactura(f)}</div>}
            </button>
          )
        })}
        <div style={{ display: 'flex', gap: 6 }}>
          {buscado
            ? <Btn variant="secondary" onClick={() => { setTiquete(''); cargarB(null) }} style={{ flex: 1 }}>Ver las de hoy</Btn>
            : <Btn variant="secondary" onClick={() => cargarB(null)} style={{ flex: 1 }}>Actualizar</Btn>}
          <Btn variant="secondary" onClick={volverALasMesas} style={{ flex: 1 }}>Volver a las mesas</Btn>
        </div>
      </div>
    </div>
  )
}

function Mesa({ m, onElegir }: { m: BotonMesa; onElegir: () => void }) {
  const p = m.pedido, suelto = sinMesa(p.mesa), dia = diaPedido(p.clave)
  const chico = { fontSize: '0.74rem', lineHeight: 1.25, color: C.muted, overflowWrap: 'anywhere' as const }
  return (
    <button type="button" data-pedido={claveDe(p)} onClick={onElegir} aria-label={nombreBoton(p, total(p))}
      style={{ minHeight: 62, borderRadius: 10, border: `2px solid ${C.border}`, background: '#fff', color: C.ink, fontFamily: 'inherit', cursor: 'pointer', padding: '0.35rem 0.2rem',
               display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', touchAction: 'manipulation', minWidth: 0 }}>
      <span style={{ fontSize: suelto ? '1.05rem' : '1.5rem', fontWeight: 800, lineHeight: 1.1 }}>{suelto ? `Pedido ${p.pedido}` : p.mesa}</span>
      {m.otraArea && <span style={{ ...chico, color: C.ink, fontWeight: 700 }}>{nombreArea(p.area) ?? 'Sin área'}</span>}
      <span style={chico}>{p.pax ? `${p.pax} pers.` : 'sin pers.'}</span>
      {m.repetida && !suelto && <span style={{ ...chico, color: C.ink, fontWeight: 700 }}>Pedido {p.pedido}</span>}
      {suelto && p.salonero && <span style={chico}>{p.salonero}</span>}
      {(m.repetida || suelto) && total(p) && <span style={{ ...chico, color: C.ink }}>{total(p)}</span>}
      {dia && <span style={{ ...chico, color: C.red, fontWeight: 700 }}>{dia}</span>}
    </button>
  )
}
