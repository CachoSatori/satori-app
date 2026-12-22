/**
 * E14 · La única confirmación de la caja con un cupón o una tarjeta vieja: de quién es, el pedido, las personas (ya
 * puestas según el pax, con − y +), qué descuento va en el PoS y qué se va a registrar. Un toque en «Confirmar» registra.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { ClubError } from '../../shared/api/club'
import { Btn } from './ui'
import { C, inputStyle, labelStyle } from './estilos'
import { esRechazoFinal, SIN_COMPROBAR } from './registroSinConfirmar'
import { MARCA_PROMO, textoAplicar, type BeneficioCaja, type LimitePersonas } from './beneficioCaja'

/** Lo que tarda «Confirmar» en habilitarse al aparecer: el segundo toque de un doble toque en el pedido no confirma (R54). */
export const ESPERA_CONFIRMAR_MS = 400

/** En el teléfono la barra de abajo tapa el final de la pantalla: la confirmación se acomoda arriba de ella. */
const ALTO_BARRA = 90

/** «Aplicá el 10 % en el PoS», en grande: antes de confirmar y en el aviso final. */
export function AplicarEnPos({ beneficio }: { beneficio: BeneficioCaja }) {
  return (
    <div style={{ background: C.ink, color: '#fff', borderRadius: 8, padding: '0.7rem 0.8rem', textAlign: 'center' }}>
      <div style={{ fontSize: '1.45rem', fontWeight: 800, lineHeight: 1.2 }}>{textoAplicar(beneficio)}</div>
      <div style={{ fontSize: '0.82rem', fontWeight: 500, marginTop: 4 }}>y marcá el artículo {MARCA_PROMO} (vale ₡0)</div>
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

export function ConfirmarRegistro({ beneficio, selector, elegido, sinPax, personas, setPersonas, personasOk, limite, registra, enviando, err, previo, onConfirmar, onRevisar }: {
  beneficio: BeneficioCaja
  /** El selector del pedido: con uno elegido queda solo ese, con «Cambiar». */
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
  // También con un error: que «Reintentar» no quede tapado por la barra de abajo.
  useEffect(() => { if (elegido) ref.current?.scrollIntoView?.({ block: 'nearest' }) }, [elegido, err])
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
    <div ref={ref} style={{ display: 'flex', flexDirection: 'column', gap: 10, ...(elegido ? { border: `2px solid ${C.ink}`, borderRadius: 10, padding: '0.8rem', background: C.paper, scrollMarginBottom: ALTO_BARRA } : {}) }}>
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
        <BotonConfirmar disabled={(!personasOk && !sinRespuesta) || enviando} onClick={onConfirmar}>
          {enviando ? 'Guardando…' : sinRespuesta ? 'Reintentar' : 'Confirmar'}
        </BotonConfirmar>
      )}
      {elegido && rechazo && !final && <Btn variant="secondary" onClick={onRevisar}>Revisar y volver a confirmar</Btn>}
    </div>
  )
}

function BotonConfirmar({ disabled, onClick, children }: { disabled: boolean; onClick: () => void; children: ReactNode }) {
  const [listo, setListo] = useState(false)
  useEffect(() => { const id = setTimeout(() => setListo(true), ESPERA_CONFIRMAR_MS); return () => clearTimeout(id) }, [])
  return <Btn big disabled={disabled || !listo} onClick={onClick}>{children}</Btn>
}
