// Ventas · En vivo (rediseño de usabilidad, dic-2026, PR 7) · «Saloneros»: el ranking, por turno y la jornada completa, con tres botones.
// Tabla en la compu, lista en el celular: las mismas cifras con los mismos rótulos.
import type { ReactNode } from 'react'
import { Cifra } from '../../shared/ui/estandar'
import type { Meta } from '../../shared/types/ventas'
import { fi, getMeta, metaColor, ratioCBClass } from './ventasUtils'
import { esSinAsignar } from './ventasEnVivoDatos'
import Delta from './EnVivoDelta'
import { porcentaje, type DiaEnVivo } from './cuentasEnVivo'
import { ORDEN_LABEL, VISTA_LABEL, type OrdenRanking, type VistaSaloneros } from './opcionesSaloneros'
import { FilaDatos, ListaDatos, type Dato } from './ListaDatos'

type Agg = DiaEnVivo['salAggs'][number]
interface Props {
  d: DiaEnVivo
  metas: Meta
  ancho: boolean
  vista: VistaSaloneros
  onVista: (v: VistaSaloneros) => void
  orden: OrdenRanking
  onOrden: (o: OrdenRanking) => void
  /** Ya ordenado por `orden`. */
  ranking: Agg[]
}

/** Un login sin empleado cargado NO desaparece del ranking: se muestra con su número y marcado. */
const SinAsignar = () => (
  <em className="apos-barra-cat" title="Cargá el login del PoS del empleado en Admin → Empleados">sin asignar</em>
)
const NADIE = 'Ninguna factura acreditada a un salonero en esta jornada.'

function Ranking({ d, metas, ancho, orden, onOrden, ranking }: Omit<Props, 'vista' | 'onVista'>) {
  /** Las mismas celdas de la tabla, para la lista: la elegida en «Ordenar por» va a la vista; el resto, al tocar. */
  const celdas = (s: Agg): (Dato & { orden?: OrdenRanking })[] => [
    { orden: 'pax', rotulo: 'PAX', valor: s.pax.toLocaleString('es-CR') },
    { orden: 'total', rotulo: 'Ventas', valor: <span style={{ color: metaColor(s.total, getMeta(metas, s.nombre, 'ventas')) }}>{fi(s.total)}</span> },
    { orden: 'promPax', rotulo: 'Prom/PAX', valor: <span style={{ color: metaColor(s.promPax, getMeta(metas, s.nombre, 'promPax')) }}>{s.pax > 0 ? fi(s.promPax) : '—'}</span> },
    { orden: 'ticket', rotulo: 'Ticket/ítem', valor: s.promTicket > 0 ? fi(s.promTicket) : '—' },
    { rotulo: 'Beb/PAX', valor: <span style={{ color: metaColor(s.bebPax, getMeta(metas, s.nombre, 'bebPax')) }}>{s.pax > 0 ? s.bebPax.toFixed(2) : '—'}</span> },
    { rotulo: 'Ratio C/B', valor: <span className={ratioCBClass(s.ratioCB)}>{s.ratioCB > 0 ? `${s.ratioCB.toFixed(2)}:1` : '—'}</span> },
    { rotulo: 'vs general', valor: d.gen.promPax > 0 && s.pax > 0
      ? <Delta actual={s.promPax} referencia={d.gen.promPax} />
      : <span className="apos-delta is-nulo">sin referencia</span> },
  ]
  return (
    <>
      <div className="vt-ordenar" role="group" aria-label="Ordenar el ranking por">
        <span className="est-etq">Ordenar por</span>
        {(Object.keys(ORDEN_LABEL) as OrdenRanking[]).map(k => (
          <button key={k} type="button" aria-pressed={orden === k} onClick={() => onOrden(k)}>{ORDEN_LABEL[k]}</button>
        ))}
      </div>
      {ancho ? (
        <div className="apos-tabla-wrap">
          <table className="apos-tabla">
            <thead>
              <tr>
                <th className="r">#</th>
                <th>Salonero</th>
                <th className="r">PAX</th>
                <th className="r">Ventas</th>
                <th className="r">Prom/PAX</th>
                <th className="r">Ticket/ítem</th>
                <th className="r">Beb/PAX</th>
                <th className="r">Ratio C/B</th>
                <th className="r">vs general</th>
              </tr>
            </thead>
            <tbody>
              {ranking.map((s, i) => (
                <tr key={s.nombre}>
                  <td className="r">{i + 1}</td>
                  <td>
                    {s.nombre}
                    {/* Un login sin empleado cargado NO desaparece del ranking: se muestra con
                        su número y marcado, para que se vea que falta el mapeo. */}
                    {esSinAsignar(s.nombre) && (
                      <em className="apos-barra-cat" title="Cargá el login del PoS del empleado en Admin → Empleados">
                        sin asignar
                      </em>
                    )}
                  </td>
                  <td className="r">{s.pax.toLocaleString('es-CR')}</td>
                  <td className="r" style={{ color: metaColor(s.total, getMeta(metas, s.nombre, 'ventas')) }}>
                    {fi(s.total)}
                  </td>
                  <td className="r" style={{ color: metaColor(s.promPax, getMeta(metas, s.nombre, 'promPax')) }}>
                    {s.pax > 0 ? fi(s.promPax) : '—'}
                  </td>
                  <td className="r">{s.promTicket > 0 ? fi(s.promTicket) : '—'}</td>
                  <td className="r" style={{ color: metaColor(s.bebPax, getMeta(metas, s.nombre, 'bebPax')) }}>
                    {s.pax > 0 ? s.bebPax.toFixed(2) : '—'}
                  </td>
                  <td className={`r ${ratioCBClass(s.ratioCB)}`}>
                    {s.ratioCB > 0 ? `${s.ratioCB.toFixed(2)}:1` : '—'}
                  </td>
                  <td className="r">
                    {d.gen.promPax > 0 && s.pax > 0
                      ? <Delta actual={s.promPax} referencia={d.gen.promPax} />
                      : <span className="apos-delta is-nulo">sin referencia</span>}
                  </td>
                </tr>
              ))}
              {ranking.length === 0 && (
                <tr><td colSpan={9}>Ninguna factura acreditada a un salonero en esta jornada.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      ) : ranking.length === 0 ? <p className="est-nota">{NADIE}</p> : (
        <ListaDatos etiqueta="Ranking del día" columna="Salonero">
          {ranking.map((s, i) => {
            const todas = celdas(s), cara = todas.find(c => c.orden === orden)!
            return (
              <FilaDatos key={s.nombre} puesto={i + 1} nombre={s.nombre} sub={esSinAsignar(s.nombre) && <SinAsignar />}
                valor={cara.valor} rotulo={cara.rotulo} datos={todas.filter(c => c !== cara)} />
            )
          })}
        </ListaDatos>
      )}
        <p className="apos-nota">
          «vs general» compara el Prom/PAX del mesero contra el del salón ({fi(d.gen.promPax)}).
          El pax sale del <strong>artículo PAX</strong> del PoS — mirá la calidad del pax al pie
          antes de usar estos promedios para decidir algo.
        </p>
    </>
  )
}

/** El encargado cierra por turno, no por jornada: un mesero que solo trabajó la tarde aparece solo en la tarde. */
function PorTurno({ d, ancho }: Pick<Props, 'd' | 'ancho'>) {
  if (d.saloneroPorTurno.length === 0) return <p className="est-nota">{NADIE}</p>
  return (
    <>
      <p className="est-nota">cada mesero en el turno que trabajó · ticket prom. = su neto ÷ sus órdenes</p>
      {d.saloneroPorTurno.map(t => (
        <div key={t.turno ?? '(sin turno)'} className="apos-turno-bloque">
          <h4 className="apos-subtitulo">
            {t.etiqueta}
            <span className="apos-subtitulo-dato">
              {fi(t.netoMeseros)} · {t.filas.length}{' '}
              {t.filas.length === 1 ? 'mesero' : 'meseros'}
            </span>
          </h4>
          {ancho ? (
          <div className="apos-tabla-wrap">
            <table className="apos-tabla">
              <thead>
                <tr>
                  <th>Mesero</th>
                  <th className="r">Ventas</th>
                  <th className="r">% del turno</th>
                  <th className="r">Órdenes</th>
                  <th className="r">Ticket prom.</th>
                  <th className="r">PAX</th>
                  <th className="r">Prom/PAX</th>
                </tr>
              </thead>
              <tbody>
                {t.filas.map(f => (
                  <tr key={f.nombre}>
                    <td>{f.nombre}</td>
                    <td className="r">{fi(f.total)}</td>
                    <td className="r">{porcentaje(f.total, t.netoMeseros)}</td>
                    <td className="r">{f.ordenes.toLocaleString('es-CR')}</td>
                    <td className="r">{f.ticketProm > 0 ? fi(f.ticketProm) : '—'}</td>
                    <td className="r">{f.pax.toLocaleString('es-CR')}</td>
                    <td className="r">{f.pax > 0 ? fi(Math.round(f.promPax)) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          ) : (
            <ListaDatos etiqueta={`Saloneros · ${t.etiqueta}`} columna="Mesero">
              {t.filas.map(f => (
                <FilaDatos key={f.nombre} nombre={f.nombre} valor={fi(f.total)} rotulo="Ventas"
                  corto={`${porcentaje(f.total, t.netoMeseros)} del turno`}
                  datos={[
                    { rotulo: '% del turno', valor: porcentaje(f.total, t.netoMeseros) },
                    { rotulo: 'Órdenes', valor: f.ordenes.toLocaleString('es-CR') },
                    { rotulo: 'Ticket prom.', valor: f.ticketProm > 0 ? fi(f.ticketProm) : '—' },
                    { rotulo: 'PAX', valor: f.pax.toLocaleString('es-CR') },
                    { rotulo: 'Prom/PAX', valor: f.pax > 0 ? fi(Math.round(f.promPax)) : '—' },
                  ]} />
              ))}
            </ListaDatos>
          )}
        </div>
      ))}
    </>
  )
}

function Jornada({ d, metas }: Pick<Props, 'd' | 'metas'>) {
  return (
    <>
      <p className="est-nota">solo piso · caja y sistema van aparte, en «Canales y caja»</p>
      <div className="vt-cifras-bloque">
        <Cifra etiqueta="Ventas salón" valor={fi(d.gen.total)} nota={<>{porcentaje(d.gen.total, d.stats.ventaNeta)} del restaurante</>} />
        <Cifra etiqueta="Ticket promedio salón" valor={d.ticketPromSalon > 0 ? fi(d.ticketPromSalon) : '—'} nota={<>mesero · neto ÷ órdenes · {d.ordenesSalon.toLocaleString('es-CR')} órdenes</>} />
        <Cifra etiqueta="PAX" valor={d.gen.pax.toLocaleString('es-CR')} nota={<>comensales atendidos</>} />
        <Cifra etiqueta="Prom/PAX" valor={<span style={{ color: metaColor(d.gen.promPax, getMeta(metas, '', 'promPax')) }}>{d.gen.pax > 0 ? fi(d.gen.promPax) : '—'}</span>} nota={<>venta de salón / pax</>} />
        <Cifra etiqueta="Prom/plato" valor={d.gen.iCom > 0 ? fi(d.promPlato) : '—'} nota={<>{d.gen.iCom.toLocaleString('es-CR')} platos</>} />
        <Cifra etiqueta="Prom/bebida" valor={d.gen.iBeb > 0 ? fi(d.promBebida) : '—'} nota={<>{d.gen.iBeb.toLocaleString('es-CR')} bebidas</>} />
        <Cifra etiqueta="Bebidas/PAX" valor={<span style={{ color: metaColor(d.gen.bebPax, getMeta(metas, '', 'bebPax')) }}>{d.gen.pax > 0 ? d.gen.bebPax.toFixed(2) : '—'}</span>} nota={<>unidades por comensal</>} />
        <Cifra etiqueta="Ratio comida/bebida" valor={<span className={ratioCBClass(d.gen.ratioCB)}>{d.gen.ratioCB > 0 ? `${d.gen.ratioCB.toFixed(2)}:1` : '—'}</span>} nota={<>en plata</>} />
        <Cifra etiqueta="Comidas" valor={fi(d.com)} nota={<>{d.gen.iCom.toLocaleString('es-CR')} platos</>} />
        <Cifra etiqueta="Bebidas" valor={fi(d.beb)} nota={<>{d.gen.iBeb.toLocaleString('es-CR')} bebidas</>} />
      </div>
    </>
  )
}

export default function EnVivoSaloneros(p: Props): ReactNode {
  return (
    <>
      <div className="est vt-chips" role="group" aria-label="Qué ver de los saloneros">
        {(Object.keys(VISTA_LABEL) as VistaSaloneros[]).map(v => (
          <button key={v} type="button" aria-pressed={p.vista === v} onClick={() => p.onVista(v)}>{VISTA_LABEL[v]}</button>
        ))}
      </div>
      <div data-vista-saloneros={p.vista}>
        {p.vista === 'ranking' ? <Ranking {...p} /> : p.vista === 'turno' ? <PorTurno {...p} /> : <Jornada {...p} />}
      </div>
    </>
  )
}
