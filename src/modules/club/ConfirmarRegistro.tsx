/**
 * E14 · La única confirmación de la caja con un cupón o una tarjeta vieja: de quién es, la mesa, las personas (ya
 * puestas según el pax, con − y +), qué descuento va en el PoS y qué se va a registrar. Un toque en «Confirmar» registra.
 * `ConfirmarVisita` es la misma para el socio del Local Club: sin personas, y sin adelantar el % (lo dice la base al registrar).
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { ClubError } from '../../shared/api/club'
import { Btn } from './ui'
import './escanear.css'
import { C, inputStyle, labelStyle } from './estilos'
import { esRechazoFinal, SIN_COMPROBAR } from './registroSinConfirmar'
import { pideFactura } from './mesas'
import type { Decile } from './decile'
import { nPersonasTxt, textoAplicar, type BeneficioCaja, type LimitePersonas } from './beneficioCaja'

/** Lo que tarda «Confirmar» en habilitarse al aparecer: el segundo toque de un doble toque en la mesa no confirma (R54). */
export const ESPERA_CONFIRMAR_MS = 400

/** En el teléfono la barra de abajo tapa el final de la pantalla: la confirmación se acomoda arriba de ella. */
const ALTO_BARRA = 90

/** «Aplicá el 10 % en el PoS», en grande: antes de confirmar y en el aviso final. */
export function AplicarEnPos({ beneficio }: { beneficio: BeneficioCaja }) {
  return (
    <div style={{ background: C.ink, color: '#fff', borderRadius: 8, padding: '0.7rem 0.8rem', textAlign: 'center' }}>
      <div style={{ fontSize: '1.45rem', fontWeight: 800, lineHeight: 1.2 }}>{textoAplicar(beneficio)}</div>
    </div>
  )
}

/** En el lugar y con el tamaño del descuento, lo que corresponde cuando NO hay que aplicarlo (todavía). */
function EnVezDelDescuento({ titulo, detalle }: { titulo: string; detalle: string }) {
  return (
    <div role="alert" style={{ background: '#fff', color: C.red, border: `2px solid ${C.red}`, borderRadius: 8, padding: '0.7rem 0.8rem', textAlign: 'center' }}>
      <div style={{ fontSize: '1.45rem', fontWeight: 800, lineHeight: 1.2 }}>{titulo}</div>
      <div style={{ fontSize: '0.9rem', fontWeight: 600, marginTop: 4 }}>{detalle}</div>
    </div>
  )
}

/** La frase para el cliente, lista para leer en voz alta. */
export function DecileCliente({ d }: { d: Decile }) {
  return (
    <div style={{ borderLeft: `4px solid ${C.gold}`, background: C.paper, color: C.ink, borderRadius: '0 8px 8px 0', padding: '0.6rem 0.8rem', marginTop: 10 }}>
      <span style={labelStyle}>Decile</span>
      {d.en && <div lang="en" style={{ fontSize: '1.05rem', fontWeight: 600 }}>«{d.en}»</div>}
      <div style={d.en ? { fontSize: '0.88rem', fontWeight: 500, marginTop: 4 } : { fontSize: '1.05rem', fontWeight: 600 }}>«{d.es}»</div>
    </div>
  )
}

/** Recién aparecido no se deja tocar: el segundo toque de un doble toque caería en lo que quedó debajo del dedo. */
function useRecien(activo: boolean): CSSProperties {
  const [pasado, setPasado] = useState(false)
  useEffect(() => {
    if (!activo) return
    const id = setTimeout(() => setPasado(true), ESPERA_CONFIRMAR_MS)
    return () => { clearTimeout(id); setPasado(false) }
  }, [activo])
  return activo && !pasado ? { pointerEvents: 'none' } : {}
}
export function SinDobleToque({ children }: { children: ReactNode }) {
  return <div style={useRecien(true)}>{children}</div>
}

const marco = (elegido: boolean): CSSProperties => ({ display: 'flex', flexDirection: 'column', gap: 10,
  ...(elegido ? { border: `2px solid ${C.ink}`, borderRadius: 10, padding: '0.8rem', background: C.paper, scrollMarginBottom: ALTO_BARRA } : {}) })

/**
 * La confirmación a la vista. Si no entra entera (letra grande), se muestra desde la mesa: «Confirmar» queda pegado abajo
 * (escanear.css). Con un aviso, el aviso.
 */
function acomodar(el: HTMLElement | null, conAviso: boolean) {
  if (!el?.scrollIntoView) return
  const arriba = Math.max(0, document.querySelector('.tips-header')?.getBoundingClientRect().bottom ?? 0) + 8
  const meta = conAviso ? el.querySelector<HTMLElement>('[role="alert"]') ?? el : el
  meta.style.scrollMarginTop = `${arriba}px`; meta.style.scrollMarginBottom = `${conAviso ? 2 * ALTO_BARRA : ALTO_BARRA}px`
  meta.scrollIntoView({ block: meta.offsetHeight > window.innerHeight - arriba - ALTO_BARRA ? 'start' : 'nearest' })
}

export function ConfirmarRegistro({ beneficio, selector, elegido, sinPax, personas, setPersonas, personasOk, limite, registra, enviando, err, previo, onConfirmar, onRevisar }: {
  beneficio: BeneficioCaja
  /** El selector de la mesa: con una elegida queda solo esa, con «Me equivoqué de mesa». */
  selector: ReactNode; elegido: boolean
  /** Por qué hay que pedir las personas (el pedido o la factura no las trae); null si ya vinieron. */
  sinPax: string | null
  personas: string; setPersonas: (s: string) => void; personasOk: boolean; limite: LimitePersonas
  registra: string; enviando: boolean; err: ClubError | null
  /** Hora de un registro de esta misma tarjeta que quedó sin respuesta y se está retomando. */
  previo: string | null
  onConfirmar: () => void
  /** Después de un rechazo que se puede corregir: volver a la confirmación. */
  onRevisar: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const recien = useRecien(elegido)
  // También con un error: que «Reintentar» no quede tapado por la barra de abajo.
  useEffect(() => { if (elegido) acomodar(ref.current, !!err) }, [elegido, err])
  // Sin respuesta de la red no se sabe si quedó: se reintenta lo mismo (misma operación), sin cambiar nada.
  const sinRespuesta = !!err?.esRed
  const rechazo = !!err && !sinRespuesta
  const final = rechazo && esRechazoFinal(err.message)
  const fijo = enviando || sinRespuesta || final
  const n = Number(personas) || 0
  // Lo ya enviado se reintenta tal cual, aunque el tope se haya conocido después: decide la base.
  const pasado = n > limite.max && !sinRespuesta
  // El selector va siempre en el mismo lugar del árbol: si se desmontara al elegir, volvería a pedir la lista a la base.
  return (
    <div ref={ref} style={{ ...marco(elegido), ...recien }}>
      {selector}
      {elegido && (
        <div>
          <span style={labelStyle}>Personas</span>
          <div style={{ display: 'flex', gap: 6 }}>
            <Btn variant="secondary" aria-label="Una persona menos" disabled={fijo || n <= 1} onClick={() => setPersonas(String(Math.max(1, Math.min(n - 1, limite.max))))} style={{ width: 56, fontSize: '1.3rem' }}>−</Btn>
            <input value={personas} onChange={e => setPersonas(e.target.value.replace(/\D/g, '').slice(0, 3))} inputMode="numeric" placeholder="?"
              aria-label="Personas" disabled={fijo} style={{ ...inputStyle, textAlign: 'center', fontSize: '1.3rem', fontWeight: 700, minWidth: 0 }} />
            <Btn variant="secondary" aria-label="Una persona más" disabled={fijo || n >= limite.max} onClick={() => setPersonas(String(n + 1))} style={{ width: 56, fontSize: '1.3rem' }}>+</Btn>
          </div>
          {sinPax && !personasOk && !pasado && <div style={{ marginTop: 4, fontSize: '0.85rem', fontWeight: 600, color: C.red }}>{sinPax}</div>}
          {!sinRespuesta && (!sinPax || pasado) && <div style={{ marginTop: 4, fontSize: '0.82rem', color: pasado ? C.red : C.muted, fontWeight: pasado ? 600 : 400 }}>{limite.porque}</div>}
          <div style={{ marginTop: 2, fontSize: '0.82rem', color: C.muted }}>Bajalas si no todos vinieron con {beneficio === 'cupon' ? 'el cupón' : 'la tarjeta'}.</div>
        </div>
      )}
      {elegido && (!err ? <AplicarEnPos beneficio={beneficio} />
        : sinRespuesta ? (
          <EnVezDelDescuento titulo="No sabemos si quedó registrado"
            detalle={`${previo ? `${beneficio === 'cupon' ? 'Este cupón' : 'Esta tarjeta'} tiene un registro sin confirmar (${previo}). ` : 'Se cortó la conexión. '}${err.codigo === SIN_COMPROBAR ? `No se pudo comprobar: ${err.message}. ` : ''}Primero tocá «Reintentar»: no se duplica y no se guarda para después.`} />
        ) : final ? <EnVezDelDescuento titulo="Cobrá la cuenta normal" detalle={err.message} />
        : <EnVezDelDescuento titulo="No quedó registrado" detalle={`Todavía no apliques el descuento. ${err.message}`} />)}
      {elegido && (personasOk || sinRespuesta) && !rechazo && <div style={{ fontWeight: 700, fontSize: '1.02rem' }}>{sinRespuesta ? 'Registro' : 'Se registra'}: {registra}</div>}
      {elegido && !rechazo && (
        <div className="club-confirma-pie"><BotonConfirmar disabled={(!personasOk && !sinRespuesta) || enviando} onClick={onConfirmar} style={{ paddingLeft: '0.3rem', paddingRight: '0.3rem' }}>
          {enviando ? 'Guardando…' : sinRespuesta ? 'Reintentar'
            // Con letra grande el cuadro de personas queda debajo del botón: el número va acá, que es lo que se acredita.
            : personasOk ? <span className="club-confirma-texto">Confirmar · {nPersonasTxt(n)}</span> : 'Confirmar'}
        </BotonConfirmar></div>
      )}
      {elegido && rechazo && !final && !pideFactura(err.message) && <Btn variant="secondary" onClick={onRevisar}>Revisar y volver a confirmar</Btn>}
    </div>
  )
}

/** El socio: mesa → confirmar. Qué aplicar lo dice la base al registrar (el %, si ya lo usó hoy, si va como invitado). */
export function ConfirmarVisita({ selector, elegido, registra, nota, falta, enviando, err, onConfirmar, onRevisar }: {
  selector: ReactNode; elegido: boolean; registra: string; nota: string | null
  /** Qué falta para poder confirmar (la edad, en un alta vieja). */
  falta: string | null
  enviando: boolean; err: ClubError | null; onConfirmar: () => void; onRevisar: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const recien = useRecien(elegido)
  useEffect(() => { if (elegido) acomodar(ref.current, !!err) }, [elegido, err])
  const sinRespuesta = !!err?.esRed
  const rechazo = !!err && !sinRespuesta
  const final = rechazo && esRechazoFinal(err.message)
  return (
    <div ref={ref} style={{ ...marco(elegido), ...recien }}>
      {selector}
      {elegido && (!err ? (
        <div style={{ background: '#fff', border: `2px solid ${C.ink}`, borderRadius: 8, padding: '0.7rem 0.8rem', textAlign: 'center' }}>
          <div style={{ fontSize: '1.15rem', fontWeight: 800, lineHeight: 1.25 }}>Al confirmar te decimos qué aplicar</div>
          <div style={{ fontSize: '0.88rem', marginTop: 2 }}>Todavía no apliques ningún descuento.</div>
        </div>
      ) : sinRespuesta ? (
        <EnVezDelDescuento titulo="No sabemos si quedó registrado"
          detalle={`${err.codigo === SIN_COMPROBAR ? `No se pudo comprobar: ${err.message}. ` : 'Se cortó la conexión. '}Tocá «Reintentar»: no se duplica y no se guarda para después.`} />
      ) : final ? <EnVezDelDescuento titulo="Cobrá la cuenta normal" detalle={err.message} />
        : <EnVezDelDescuento titulo="No quedó registrado" detalle={`Todavía no apliques el descuento. ${err.message}`} />)}
      {elegido && !rechazo && <div style={{ fontWeight: 700, fontSize: '1.02rem' }}>{sinRespuesta ? 'Registro' : 'Se registra'}: {registra}</div>}
      {elegido && !rechazo && nota && <div style={{ fontWeight: 700 }}>{nota}</div>}
      {elegido && !rechazo && falta && <div style={{ fontWeight: 600, color: C.red, fontSize: '0.88rem' }}>{falta}</div>}
      {elegido && !rechazo && (
        <div className="club-confirma-pie"><BotonConfirmar disabled={enviando || falta !== null} onClick={onConfirmar}>
          {enviando ? 'Registrando…' : sinRespuesta ? 'Reintentar' : 'Confirmar'}
        </BotonConfirmar></div>
      )}
      {elegido && rechazo && !final && !pideFactura(err.message) && <Btn variant="secondary" onClick={onRevisar}>Revisar y volver a confirmar</Btn>}
    </div>
  )
}

/** El botón que registra: tarda un instante en habilitarse al aparecer (`ESPERA_CONFIRMAR_MS`). */
export function BotonConfirmar({ disabled, onClick, children, big = true, style }: { disabled: boolean; onClick: () => void; children: ReactNode; big?: boolean; style?: CSSProperties }) {
  const [listo, setListo] = useState(false)
  useEffect(() => { const id = setTimeout(() => setListo(true), ESPERA_CONFIRMAR_MS); return () => clearTimeout(id) }, [])
  return <Btn big={big} disabled={disabled || !listo} onClick={onClick} style={style}>{children}</Btn>
}
