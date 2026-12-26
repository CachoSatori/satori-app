// Ventas · En vivo (rediseño de usabilidad, dic-2026, PR 7) · los bloques que van en secciones: por turno, qué se vendió, canales y caja, y calidad del
// pax. Reciben el día ya leído: ninguno consulta nada.
import { Cifra } from '../../shared/ui/estandar'
import { aggSalonero, fi, topProds } from './ventasUtils'
import { mixPorCategoria, paxEsConfiable, prodsDelDia, UMBRAL_PAX_CONFIABLE, type SnapshotEnVivo } from './ventasEnVivoTypes'
import { porcentaje, type DiaEnVivo } from './cuentasEnVivo'
import { FilaDatos, ListaDatos } from './ListaDatos'

interface Props { snap: SnapshotEnVivo; d: DiaEnVivo }

export function EnVivoTurnos({ snap, d, ancho }: Props & { ancho: boolean }) {
  const { turnosPoS } = snap
  return (
    <>
      <p className="est-nota">por lote de cierre de caja · ticket prom. = neto ÷ tickets del turno · prom/pax = neto ÷ pax del turno</p>
      {ancho ? (
        <div className="apos-tabla-wrap">
          <table className="apos-tabla">
            <thead>
              <tr>
                <th>Turno</th>
                <th className="r">Venta neta</th>
                <th className="r">% del día</th>
                <th className="r">Tickets</th>
                <th className="r">Ticket prom.</th>
                <th className="r">PAX</th>
                <th className="r">Prom/PAX</th>
              </tr>
            </thead>
            <tbody>
              {d.filasTurno.map(t => (
                <tr key={t.turno ?? '(sin turno)'}>
                  <td>{t.etiqueta}</td>
                  <td className="r">{fi(t.neto)}</td>
                  <td className="r">{porcentaje(t.neto, d.netoTurnos)}</td>
                  <td className="r">{t.tickets.toLocaleString('es-CR')}</td>
                  {/* Ticket promedio DEL TURNO = su neto ÷ sus tickets. */}
                  <td className="r">{t.tickets > 0 ? fi(Math.round(t.neto / t.tickets)) : '—'}</td>
                  <td className="r">{t.pax.toLocaleString('es-CR')}</td>
                  {/* Promedio por comensal DEL TURNO = su neto ÷ su pax. */}
                  <td className="r">{t.pax > 0 ? fi(Math.round(t.neto / t.pax)) : '—'}</td>
                </tr>
              ))}
              <tr>
                <td><strong>Jornada completa</strong></td>
                <td className="r"><strong>{fi(d.netoTurnos)}</strong></td>
                <td className="r">100,0%</td>
                <td className="r"><strong>{d.ticketsTurno.toLocaleString('es-CR')}</strong></td>
                <td className="r">
                  <strong>{d.ticketsTurno > 0 ? fi(Math.round(d.netoTurnos / d.ticketsTurno)) : '—'}</strong>
                </td>
                <td className="r"><strong>{d.paxTurno.toLocaleString('es-CR')}</strong></td>
                <td className="r">
                  <strong>{d.paxTurno > 0 ? fi(Math.round(d.netoTurnos / d.paxTurno)) : '—'}</strong>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      ) : (
        <ListaDatos etiqueta="Por turno" columna="Turno">
          {[...d.filasTurno.map(t => ({ ...t, clave: t.turno ?? '(sin turno)', total: false })),
            { clave: 'jornada', etiqueta: 'Jornada completa', neto: d.netoTurnos, tickets: d.ticketsTurno, pax: d.paxTurno, total: true },
          ].map(t => {
            const parte = t.total ? '100,0%' : porcentaje(t.neto, d.netoTurnos)
            return (
              <FilaDatos key={t.clave} total={t.total} nombre={t.etiqueta} valor={fi(t.neto)} rotulo="Venta neta" corto={`${parte} del día`}
                datos={[
                  { rotulo: '% del día', valor: parte },
                  { rotulo: 'Tickets', valor: t.tickets.toLocaleString('es-CR') },
                  { rotulo: 'Ticket prom.', valor: t.tickets > 0 ? fi(Math.round(t.neto / t.tickets)) : '—' },
                  { rotulo: 'PAX', valor: t.pax.toLocaleString('es-CR') },
                  { rotulo: 'Prom/PAX', valor: t.pax > 0 ? fi(Math.round(t.neto / t.pax)) : '—' },
                ]} />
            )
          })}
        </ListaDatos>
      )}
      {/* La invariante: los turnos son excluyentes y cubren la jornada entera. Si no cuadra, se abre sola y lo dice el titular. */}
      <details className="est vt-calc suelto" open={d.netoTurnos !== d.stats.ventaNeta}>
        <summary>Cómo se calcula</summary>
        <p className="apos-nota">
          {d.filasTurno.map(t => t.etiqueta).join(' + ')} = {fi(d.netoTurnos)}{' '}
          {d.netoTurnos === d.stats.ventaNeta
            ? <span className="apos-estado is-ok">✓ cuadra con el neto del día</span>
            : <span className="apos-estado is-flojo">
                ⚠ no cuadra con el neto del día ({fi(d.stats.ventaNeta)})
              </span>}
          . El turno lo decide el <strong>cajero que cerró la caja</strong>, no el reloj:
          todas las facturas de una misma pasada de caja van juntas. La{' '}
          <strong>fecha de la jornada sale de la apertura</strong> de esa caja (hora de Costa
          Rica): el <code>222</code> que cierra a la 01:00 sigue perteneciendo al día que
          abrió. Ojo: el <em>canal</em> «barra» de cada factura es otra cosa, y no entra en
          esta cuenta.
        </p>
        {/* La otra lectura del mismo día: la que guarda el PoS según qué caja estaba abierta (111 → Mañana · 222 → Tarde). */}
        {turnosPoS && turnosPoS.length > 0 && (
          <p className="apos-nota">
            <strong>Según la caja del PoS</strong> (111 · 222):{' '}
            {turnosPoS.map((t, i) => (
              <span key={t.turno}>
                {i > 0 ? ' · ' : ''}
                {t.turno} {fi(t.neto)} ({t.tickets} {t.tickets === 1 ? 'ticket' : 'tickets'})
              </span>
            ))}
            . Es el mismo día leído por <em>qué caja estaba abierta</em> en vez de por el
            reloj; si las dos lecturas se separan mucho, hay algo que mirar.
          </p>
        )}
      </details>
    </>
  )
}

/** Qué se mira en «Lo que más se vendió». Vive arriba: un refresco, otro día o cerrar la sección no lo cambian. */
export interface VerVendido { por: 'monto' | 'unidades'; tipo: 'general' | 'comidas' | 'bebidas'; quien: string }

export function EnVivoVendido({ snap, d, ver, onVer }: Props & { ver: VerVendido; onVer: (v: VerVendido) => void }) {
  const { dia, pm } = snap
  const { por: prodPor, tipo: prodTipo, quien: salFiltro } = ver
  const mix = mixPorCategoria(dia, pm)
  // General = el día ENTERO (caja y sistema incluidos), que es lo que hace que la suma del top
  // cierre con el mix y con el neto. Con un salonero elegido, sus productos y nada más.
  const prodsBase = salFiltro
    ? aggSalonero(salFiltro, [snap.fecha], d.dias, pm).prods
    : prodsDelDia(dia)
  const prods = topProds(
    prodsBase, prodPor, 10,
    prodTipo === 'general' ? undefined : prodTipo === 'comidas' ? ['comida'] : ['bebida'],
    pm,
  )
  const maxCat  = Math.max(...mix.map(c => c.monto), 1)
  const maxProd = Math.max(...prods.map(p => (prodPor === 'monto' ? p.m : p.q)), 1)
  const opcion = <V extends string>(puesta: V, elegir: (v: V) => void) => ([v, rotulo]: readonly [V, string]) => (
    <button key={v} type="button" aria-pressed={puesta === v} onClick={() => elegir(v)}>{rotulo}</button>
  )
  return (
    <div className="vt-envivo-dos">
      <section>
        <h3>Ventas por categoría</h3>
        <p className="est-nota">en NETO, por familia del PoS · suma el neto del día · sin el artículo PAX</p>
      <ul className="apos-barras">
        {mix.map(c => (
          <li key={c.categoria}>
            <span className="apos-barra-lbl">{c.categoria}</span>
            <span className="apos-barra-pista">
              <span className="apos-barra-fill" style={{ width: `${(c.monto / maxCat) * 100}%` }} />
            </span>
            <span className="apos-barra-val">{fi(c.monto)}</span>
            <span className="apos-barra-pct">{c.pctMix.toFixed(1)}%</span>
            <span className="apos-barra-uds">{c.unidades.toLocaleString('es-CR')} u.</span>
          </li>
        ))}
      </ul>
      </section>
      <section>
        <h3>Lo que más se vendió</h3>
        <div className="vt-ordenar" role="group" aria-label="Filtrar por tipo">
          {([['general', 'General'], ['comidas', 'Comidas'], ['bebidas', 'Bebidas']] as const).map(opcion(prodTipo, tipo => onVer({ ...ver, tipo })))}
        </div>
        <div className="vt-ordenar" role="group" aria-label="Ordenar por">
          {([['monto', 'Por monto'], ['unidades', 'Por unidades']] as const).map(opcion(prodPor, por => onVer({ ...ver, por })))}
        </div>
        {/* El mismo top, acotado a lo que vendió una persona. */}
        <label className="vt-de-quien"><span className="est-etq">De quién</span>
          <select value={salFiltro} onChange={e => onVer({ ...ver, quien: e.target.value })}>
            <option value="">Todo el restaurante</option>
            {[...new Set([...d.sals, ...(salFiltro ? [salFiltro] : [])])].map(nom => <option key={nom} value={nom}>{nom}</option>)}
          </select>
        </label>
      <ul className="apos-barras">
        {prods.map(p => {
          const v = prodPor === 'monto' ? p.m : p.q
          return (
            <li key={p.nombre}>
              <span className="apos-barra-lbl">
                {p.nombre}
                <em className="apos-barra-cat">{pm[p.nombre]?.clasificacion ?? 'SIN CLASIFICAR'}</em>
              </span>
              <span className="apos-barra-pista">
                <span className="apos-barra-fill" style={{ width: `${(v / maxProd) * 100}%` }} />
              </span>
              <span className="apos-barra-val">{fi(p.m)}</span>
              <span className="apos-barra-uds">{p.q.toLocaleString('es-CR')} u.</span>
            </li>
          )
        })}
        {prods.length === 0 && (
          <li><span className="apos-barra-lbl">Sin productos para ese filtro</span></li>
        )}
      </ul>
      </section>
    </div>
  )
}

export function EnVivoCanales({ snap, d }: Props) {
  const { canales } = snap
  const { stats, gen, cobrado } = d
  const salon = canales ? canales.salon : gen.total + gen.cajSalon
  const delivery = canales ? canales.delivery : gen.cajDelivery
  const porCanal = canales ? ' · por canal de la factura' : ''
  return (
    <>
      <p className="est-nota">
        la venta oficial de la jornada (cuentas con la caja cerrada), en neto
        {cobrado.cuentasCajaAbierta > 0 ? ` · sin las ${cobrado.cuentasCajaAbierta} con la caja abierta` : ''}
      </p>
      <div className="vt-cifras-bloque">
        <Cifra etiqueta="Venta total restaurante" valor={fi(stats.ventaNeta)} nota="salón + delivery + caja + sistema" />
        <Cifra etiqueta="Salón" valor={fi(salon)} nota={`${porcentaje(salon, stats.ventaNeta)}${porCanal}`} />
        <Cifra etiqueta="Delivery" valor={fi(delivery)} nota={`${porcentaje(delivery, stats.ventaNeta)}${porCanal}`} />
        {/* La bruta es el dato del PoS (Σ medios de pago − vuelto). El IVA se muestra PENDIENTE cuando el PoS lo informa en
            cero: NO se deriva de neta × 0,13. */}
        <Cifra etiqueta="Venta bruta" valor={fi(snap.bruto ?? stats.ventaBruta)} nota={<>
          venta oficial + IVA {snap.ivaPendiente ? <em>pendiente</em> : fi(snap.iva ?? stats.iva)}{' '}+ serv. {fi(snap.servicio ?? stats.serv)}
        </>} />
      </div>
      {/* Caja y sistema: línea aparte. No son meseros y no compiten en el ranking, pero su venta es del restaurante. */}
      {d.cajAggs.length > 0 && (
        <details className="apos-detalle">
          <summary>
            <strong>Caja y sistema</strong> · {fi(d.cajAggs.reduce((a, c) => a + c.total, 0))}{' '}
            en {d.cajAggs.reduce((a, c) => a + c.ordenes, 0).toLocaleString('es-CR')} facturas
            {' '}— no se le acreditan a ningún mesero
          </summary>
          <p className="apos-nota">
            <strong>Caja</strong> = lo cobró un cajero de turno (<code>111</code> mañana ·{' '}
            <code>222</code> tarde) sin mesero asignado: delivery, para llevar, o una cuenta
            que pasó directo por caja. <strong>Sistema</strong> = el PoS facturando solo
            (<code>002</code> cocina express, <code>01</code>/<code>02</code> bajas).
            Las dos <strong>suman al total del restaurante</strong> y quedan fuera del
            ranking de saloneros.
          </p>
          <div className="apos-tabla-wrap">
            <table className="apos-tabla">
              <thead>
                <tr>
                  <th>Línea</th>
                  <th className="r">Ventas</th>
                  <th className="r">Tickets</th>
                  <th className="r">Ticket prom.</th>
                  <th className="r">Salón</th>
                  <th className="r">Delivery</th>
                </tr>
              </thead>
              <tbody>
                {d.cajAggs.map(c => (
                  <tr key={c.nombre}>
                    <td>{c.nombre}</td>
                    <td className="r">{fi(c.total)}</td>
                    <td className="r">{c.ordenes.toLocaleString('es-CR')}</td>
                    <td className="r">{c.ordenes > 0 ? fi(c.ticketProm) : '—'}</td>
                    <td className="r">{fi(c.salon)}</td>
                    <td className="r">{fi(c.delivery)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
      {/* A-01: sin cifra. La proyección real es una fase posterior. */}
      <p className="est-nota" data-testid="kpi-sin-proyeccion"><strong>Cierre:</strong> Todavía no hay proyección de cierre</p>
    </>
  )
}

export function EnVivoCalidad({ calidadPax }: { calidadPax: SnapshotEnVivo['calidadPax'] }) {
  return (
    <>
      <p className="est-nota">no mide ventas: mide si se puede confiar en el Prom/PAX</p>
      <p className="apos-nota">
        El pax de esta pantalla sale del <strong>artículo PAX</strong> del PoS, no del
        campo nativo de comensales: el nativo no es obligatorio y hoy llega sin cargar en buena
        parte de las mesas. Los dos <strong>nunca se suman</strong>. Por debajo de{' '}
        {UMBRAL_PAX_CONFIABLE}% de mesas con pax nativo cargado, el Prom/PAX de ese mesero
        tiene el denominador con huecos — se muestra igual (arriba, en el ranking), pero acá se
        ve cuánto pesa la duda.
      </p>
      <div className="apos-tabla-wrap">
        <table className="apos-tabla">
          <thead>
            <tr>
              <th>Salonero</th>
              <th className="r">Mesas</th>
              <th className="r">Pax nativo cargado</th>
              <th className="r">Match artículo vs nativo</th>
              <th>Estado</th>
            </tr>
          </thead>
          <tbody>
            {calidadPax.map(c => {
              const ok = paxEsConfiable(c)
              return (
                <tr key={c.salonero}>
                  <td>{c.salonero}</td>
                  <td className="r">{c.mesas}</td>
                  <td className="r">{c.pctPaxNativoCargado.toFixed(0)}%</td>
                  <td className="r">{c.matchArticuloVsNativo.toFixed(0)}%</td>
                  <td>
                    <span className={`apos-estado ${ok ? 'is-ok' : 'is-flojo'}`}>
                      {ok ? '✓ confiable' : '⚠ con huecos'}
                    </span>
                  </td>
                </tr>
              )
            })}
            {calidadPax.length === 0 && (
              <tr><td colSpan={5}>Sin mesas de salonero en esta jornada.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  )
}
