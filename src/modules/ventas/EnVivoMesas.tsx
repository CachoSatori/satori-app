// Ventas · En vivo · las mesas abiertas (rediseño de usabilidad, dic-2026, PR 7). Tabla en la compu, lista en el celular: las
// mismas cifras con los mismos rótulos. Lo que se lista acá YA tiene excluidas las mesas que se cobraron: entre lectura y
// lectura una mesa recién cerrada vive en `pos_ndf_open` y en `pos_ndf_tickets` a la vez.
import { Fragment, useCallback, useState, type ReactNode } from 'react'
import { fi } from './ventasUtils'
import { promPorPaxDe, type SnapshotEnVivo } from './ventasEnVivoTypes'
import { FilaDatos, ListaDatos } from './ListaDatos'

/**
 * El texto del «—» de plata. Es la explicación que el encargado ve al pasar el mouse, y la
 * razón por la que acá NUNCA va un ₡0: cero significaría «no consumió», y lo cierto es que
 * el PoS no lo manda.
 */
const MONTO_PENDIENTE =
  'El agente no pudo estimar esta mesa: el pedido no trae líneas con catálogo, o esta ' +
  'instalación no expone el detalle del pedido. Mostrar ₡0 diría que no consumió nada, que es falso.'

/** El rótulo del estimado. Es un cálculo por catálogo mientras la mesa sigue abierta. */
const MONTO_ESTIMADO =
  'ESTIMADO por catálogo: cantidad × precio de lista − descuento, más IVA y servicio según el ' +
  'canal. No es venta: el cobro real sale al cerrar. Nunca entra en la neta ni en el cuadre.'

/** Cero de verdad: hay líneas en el pedido pero ninguna con valor servido (una cortesía). */
const MONTO_CERO_REAL =
  'El pedido tiene líneas pero ninguna con valor servido: cortesía, dueños o solo pax.'

/** El rótulo del promedio por pax de una mesa abierta: sale del estimado, hereda sus límites. */
const PROM_PAX_ESTIMADO =
  'ESTIMADO: monto estimado por catálogo ÷ pax del pedido. Mientras la mesa siga abierta es ' +
  'una lectura de ritmo, no un ticket promedio. Nunca entra en la neta ni en el cuadre.'

/** El desplegable de productos: qué hay comandado en la mesa. Lista, no plata. */
const PRODUCTOS_COMANDADOS =
  'Lo comandado en la mesa hasta el último poll, agrupado por producto. Incluye cortesías; ' +
  'no incluye los marcadores de pax. Es informativo: no lleva ₡ y no entra en ninguna cifra.'

/**
 * La marca de la mesa arrastrada de otra jornada. Se explica en el `title` porque la fila NO se
 * esconde: el operador tiene que poder decidir si es un olvido del personal o basura del puente.
 */
const REVISAR_JORNADA =
  'Esta mesa figura abierta desde una jornada anterior. Un servicio no cruza jornadas: o quedó ' +
  'sin cerrar en el PoS, o el puente la sigue reportando abierta cuando ya se cobró. No afecta ' +
  'las cifras del día, que salen de las facturas cerradas.'

/**
 * El «—» del tiempo abierta, cuando no se puede afirmar la semántica de `updated_at`. Con una
 * sola mesa ya no es el caso normal: se afirma sola pasada una ventana de poll. Queda para el
 * feed viejo, el primer minuto de una mesa recién abierta, y la instalación sin hora de pedido.
 */
const TIEMPO_PENDIENTE =
  'Todavía no se puede confirmar desde cuándo está abierta: el feed del PoS está viejo, la mesa ' +
  'se abrió hace menos de un minuto, o esta instalación no manda la hora de apertura del pedido.'

/**
 * Cuánto tiempo pasó, en horas y minutos. `haceCuanto` corta en minutos y sirve para el latido
 * de la pantalla; una mesa puede llevar tres horas abierta y «hace 187 min» no se lee.
 */
function duracion(iso: string, ahora: number): string {
  const min = Math.max(0, Math.round((ahora - new Date(iso).getTime()) / 60_000))
  if (min < 1)  return 'recién'
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  const r = min % 60
  return r === 0 ? `${h} h` : `${h} h ${r} min`
}

type Mesa = NonNullable<SnapshotEnVivo['mesasDetalle']>[number]

const paxDe = (m: Mesa): number | null => (m.paxPedido !== null ? m.paxPedido : m.pax > 0 ? m.pax : null)
function Abierta({ m, ahora }: { m: Mesa; ahora: number }) {
  return m.abiertaDesde === null
    ? <span className="apos-pendiente" title={TIEMPO_PENDIENTE}>—</span>
    : <>{duracion(m.abiertaDesde, ahora)}</>
}
/** El ESTIMADO por catálogo. Sin total → «sin total», nunca «₡0» (se leería como «no consumió nada»). */
function Pedido({ m }: { m: Mesa }) {
  return m.montoEstimado === null
    ? <span className="apos-pendiente apos-sin-dato" title={MONTO_PENDIENTE}>sin total</span>
    : m.montoEstimado === 0
      ? <span className="apos-pendiente apos-sin-dato" title={MONTO_CERO_REAL}>₡0 · cortesía</span>
      : <span className="apos-estimado" title={MONTO_ESTIMADO}>≈ {fi(m.montoEstimado)} <small>estimado</small></span>
}
function PromPax({ m }: { m: Mesa }) {
  const prom = promPorPaxDe(m.montoEstimado, m.paxPedido)
  return prom === null
    ? <span className="apos-pendiente" title={MONTO_PENDIENTE}>—</span>
    : <span className="apos-estimado" title={PROM_PAX_ESTIMADO}>≈ {fi(prom)} <small>/pax estimado</small></span>
}
const Revisar = () => <span className="apos-revisar" title={REVISAR_JORNADA}>⚠ revisar</span>
function Productos({ m }: { m: Mesa }) {
  return (
    <ul className="apos-detalle-productos" title={PRODUCTOS_COMANDADOS}>
      {m.productos!.map(p => (
        <li key={p.nombre}>
          {/* «Nombre ×N» es UNA unidad: la cantidad va pegada, sin espacio que la separe. */}
          <span className="apos-detalle-nombre">{p.nombre}</span>
          <span className="apos-detalle-cant">×{p.cantidad}</span>
        </li>
      ))}
    </ul>
  )
}
const conDetalle = (m: Mesa) => m.productos !== null && m.productos.length > 0

/** El celular: un renglón por mesa. Al tocarlo, el resto de sus datos y lo comandado. */
function MesasEnLista({ mesas, ahora }: { mesas: Mesa[]; ahora: number }) {
  return (
    <ListaDatos etiqueta="Mesas abiertas" columna="Mesa">
      {mesas.map(m => {
        const pax = paxDe(m)
        const corto: ReactNode[] = [m.salonero, pax !== null && `${pax} ${pax === 1 ? 'persona' : 'personas'}`,
          m.abiertaDesde !== null && duracion(m.abiertaDesde, ahora)].filter(Boolean)
        return (
          <FilaDatos key={m.clave} data-mesa={m.clave}
            nombre={m.mesa === null ? '—' : /^\d+$/.test(m.mesa) ? `Mesa ${m.mesa}` : m.mesa}
            sub={m.deJornadaAnterior && <Revisar />} corto={corto.join(' · ')}
            valor={<Pedido m={m} />} rotulo="Pedido ₡ (con IVA y serv.)"
            datos={[
              { rotulo: 'Salonero', valor: m.salonero },
              { rotulo: 'Canal', valor: m.canal ?? '—' },
              { rotulo: 'PAX', valor: pax ?? '—' },
              { rotulo: 'Abierta', valor: <Abierta m={m} ahora={ahora} /> },
              { rotulo: 'Prom/pax', valor: <PromPax m={m} /> },
            ]}>
            {conDetalle(m) && <Productos m={m} />}
          </FilaDatos>
        )
      })}
    </ListaDatos>
  )
}

function MesasEnTabla({ mesas, ahora }: { mesas: Mesa[]; ahora: number }) {
  // Qué mesas están desplegadas (por `clave`): sobrevive al refresco porque la clave es estable.
  const [desplegadas, setDesplegadas] = useState<ReadonlySet<string>>(() => new Set())
  const alternar = useCallback((clave: string) => setDesplegadas(prev => {
    const next = new Set(prev)
    if (!next.delete(clave)) next.add(clave)
    return next
  }), [])
  return (
    <div className="apos-tabla-wrap">
      <table className="apos-tabla apos-tabla-abiertas">
        <thead>
          <tr>
            <th scope="col">Mesa</th>
            <th scope="col">Salonero</th>
            <th scope="col">Canal</th>
            <th scope="col" className="r">PAX</th>
            <th scope="col" className="r">Abierta</th>
            <th scope="col" className="r" title="Estimado con IVA y servicio">Pedido ₡ (con IVA y serv.)</th>
            <th scope="col" className="r">Prom/pax</th>
          </tr>
        </thead>
        <tbody>
          {mesas.map(m => {
            const abierta = conDetalle(m) && desplegadas.has(m.clave)
            return (
              <Fragment key={m.clave}>
                <tr className={[m.deJornadaAnterior ? 'is-revisar' : '', abierta ? 'is-abierta' : ''].filter(Boolean).join(' ') || undefined}>
                  <td>
                    {/* Sin detalle no hay botón: la fila se ve igual que siempre. */}
                    {conDetalle(m) && (
                      <button type="button" className="apos-desplegar" aria-expanded={abierta} aria-controls={`apos-detalle-${m.clave}`}
                        aria-label={`Lo comandado en la mesa ${m.mesa ?? '—'}`} title={PRODUCTOS_COMANDADOS} onClick={() => alternar(m.clave)}>
                        {abierta ? '▾' : '▸'}
                      </button>
                    )}
                    {m.mesa ?? '—'}
                    {m.deJornadaAnterior && <>{' '}<Revisar /></>}
                  </td>
                  <td>{m.salonero}</td>
                  <td>{m.canal ?? '—'}</td>
                  <td className="r">{paxDe(m) ?? '—'}</td>
                  <td className="r"><Abierta m={m} ahora={ahora} /></td>
                  <td className="r"><Pedido m={m} /></td>
                  <td className="r"><PromPax m={m} /></td>
                </tr>
                {abierta && (
                  <tr className="apos-detalle-row" id={`apos-detalle-${m.clave}`}><td colSpan={7}><Productos m={m} /></td></tr>
                )}
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export default function EnVivoMesas({ snap, ahora, ancho }: { snap: SnapshotEnVivo; ahora: number; ancho: boolean }) {
  const { mesasDetalle, abiertasPorSalonero, mesasJornadaAnterior, frescura } = snap
  const cuantas = snap.mesasAbiertas ?? 0
  const pos = frescura && (frescura.ultimoPollAt === null ? 'sin lecturas del PoS' : `PoS leído ${duracion(frescura.ultimoPollAt, ahora)} atrás`)
  if (cuantas === 0) {
    return <p className="est-nota">{frescura === undefined || frescura.desactualizado ? 'No se sabe si hay mesas abiertas: el PoS no está mandando lecturas.' : 'No hay mesas abiertas en este momento.'}</p>
  }
  return (
    <>
      <p className="est-nota vt-mesas-nota">
        <span>{cuantas} {cuantas === 1 ? 'mesa abierta' : 'mesas abiertas'}</span>
        <span>{snap.paxAbierto ? `${snap.paxAbierto} pax sentados · ` : ''}todavía sin cobrar: entran solo en «Abierto ≈»</span>
        {pos && <span>{pos}</span>}
      </p>
      {/* Mesas arrastradas de otra jornada: van arriba y no se filtran. Si el puente está metiendo pedidos ya cerrados como
          abiertos, la pantalla tiene que delatarlo. */}
      {mesasJornadaAnterior !== undefined && mesasJornadaAnterior > 0 && (
        <p className="apos-revisar-nota" role="status">
          <span className="apos-revisar" aria-hidden="true">⚠</span>{' '}
          {mesasJornadaAnterior === 1
            ? '1 mesa lleva abierta desde una jornada anterior'
            : `${mesasJornadaAnterior} mesas llevan abiertas desde una jornada anterior`}
          {' — revisar en el PoS'}
        </p>
      )}
      {abiertasPorSalonero && abiertasPorSalonero.length > 0 && (
        <ul className="apos-abiertas-lista">
          {abiertasPorSalonero.map(a => (
            <li key={a.salonero}>
              <span className="apos-abiertas-quien">{a.salonero}</span>
              <span className="apos-abiertas-dato">
                {a.mesas} {a.mesas === 1 ? 'mesa' : 'mesas'}
              </span>
              {a.pax > 0 && <span className="apos-abiertas-dato">{a.pax} pax</span>}
            </li>
          ))}
        </ul>
      )}
      {mesasDetalle && mesasDetalle.length > 0 && (ancho
        ? <MesasEnTabla mesas={mesasDetalle} ahora={ahora} />
        : <MesasEnLista mesas={mesasDetalle} ahora={ahora} />)}
    </>
  )
}
