// ── Ventas v2 · «Resumen» (SPEC-ventas-v2 §5.1, fase 2.1) ──────────────────────────────────────
// Barra global + bajada + cuatro cifras con dos bases + gráfico por día + alerta de ayer + detalle
// por día (el de Contabilidad). Lee el PoS por las funciones de la 067 (`resumenV2Datos.ts`); el
// cálculo es `resumenV2.ts`. Convive con las vistas viejas hasta la fase 3.5.
// Fase 2.2: bloque «Meta del mes» (`proyeccion.ts`) y bases con nombre concreto y fechas
// («vs mes anterior a la misma fecha (1–17 oct)», pedido del dueño del 18-nov). Quincenas (2.3), todavía no.
// 3.5.2 (SPEC §5.1 ítems 6, 7 y 10): «Qué explica el cambio» (lo de «Análisis → Prom/PAX explicado»), el
// detalle por día con Prom/PAX, margen bruto y «🖨 Reporte» del mes (lo de «Ventas»), y «Salón en detalle»
// (lo de «Hoy» e «Histórico»). «Hoy», «Ventas» e «Histórico» se retiraron: lo suyo está acá y en «Regalías».
// Rediseño de usabilidad (dic-2026, PR 1): arriba, sin elegir nada, «Meta del mes» (hasta ayer) y «Hoy, en vivo». No
// dependen del período de la barra ni se esperan entre sí.
// PR 4: las cuatro cifras en 2×2 (en fila en la compu) con el cambio en corto y lo demás al tocarlas; un solo aviso de
// personas sin cargar; «Qué explica el cambio», «Detalle por día» y «Salón en detalle» son secciones, que leen al abrirse.
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useAuth } from '../../shared/hooks/useAuth'
import { dayOfWeek, dowLabel, fi } from './ventasUtils'
import BarraVentasV2 from './BarraVentasV2'
import PildoraLocal from './PildoraLocal'
import { baseConFechas, basesDe, escribirBarra, fechasDeBase, leerBarra, nombreBase, periodoDeBarra, rotuloBase } from './barraVentasV2'
import CifraTocable from './CifraTocable'
import FalloLectura from './FalloLectura'
import SeccionVentas from './SeccionVentas'
import { useBloques } from './useBloques'
import { Aviso, Boton } from '../../shared/ui/estandar'
import { BASES, fechasCortas, sumarDias, type BaseId } from './periodos'
import type { DiasMap, HistMap, Meta, ProductMap } from '../../shared/types/ventas'
import { QueExplicaElCambio } from './VentasPromPaxExplicado'
import SalonEnDetalle from './SalonEnDetalle'
import MetaDelMes, { type EstadoMetas } from './MetaDelMes'
import ResumenHoy from './ResumenHoy'
import { useHoyCR } from './useRelojVisible'
import { cargarLineasDeRangos } from './lineasPeriodo'
import { cargarHistEager } from './ventasFuente'
import { csvPorDia, margenDelMes, rangosDelReporte } from './resumenDetalle'
import {
  alertaDeAyer, avisoCalidad, bajada, cifrasDelRango, compararCifras, csvResumen, CIFRAS,
  UMBRAL_SIN_PAX_PCT, type CifrasRango, type Lectura,
} from './resumenV2'
import { cargarLecturaResumen, getLocalesVentas, type LocalVentas } from './resumenV2Datos'
import { LOCAL_POR_DEFECTO } from './ventasDiasDesdePos'
import { localPorDefecto } from '../../shared/utils/ordenLocales'

const casiCero = (x: number) => Math.abs(x) < 0.05
const fmtPct = (x: number) => casiCero(x) ? '0,0 %' : `${x > 0 ? '+' : '−'}${Math.abs(x).toFixed(1).replace('.', ',')} %`
const fmtNum = (x: number) => Math.round(x).toLocaleString('es-CR')
/** «Sin 2 mesas de dueños ni 1 regalía total.» Solo lo que hay. */
function fueraTxt(duenos: number, regalias: number): string {
  const partes = [
    duenos > 0 ? `${duenos} ${duenos === 1 ? 'mesa' : 'mesas'} de dueños` : null,
    regalias > 0 ? `${regalias} ${regalias === 1 ? 'regalía total' : 'regalías totales'}` : null,
  ].filter(Boolean)
  return partes.length ? ` Sin ${partes.join(' ni ')}.` : ''
}
const fmtCifra = (id: string, v: number | null) =>
  v === null ? '—' : id === 'personas' ? fmtNum(v) : fi(Math.round(v))

// El reporte mensual imprimible (el «🖨 Reporte» de la vieja «Ventas»), sin cambios: se carga al tocarlo.
const ReporteMensual = lazy(() => import('./ReporteMensual'))

interface Props {
  metas?: Meta
  estadoMetas?: EstadoMetas
  onReintentarMetas?: () => void
}

export default function VentasResumen({ metas, estadoMetas, onReintentarMetas }: Props = {}) {
  const { profile } = useAuth()
  const role = profile?.role ?? ''
  const [sp, setSp] = useSearchParams()
  const estado = useMemo(() => leerBarra(sp), [sp])
  // El período depende solo de tipo y fechas: cambiar «Comparar con» no lo rehace ni vuelve a leer.
  const { tipo, dia, desde, hasta } = estado
  const hoyCR = useHoyCR()
  const { periodo, aviso } = useMemo(() => periodoDeBarra({ tipo, dia, desde, hasta }, hoyCR), [tipo, dia, desde, hasta, hoyCR])

  const [locales, setLocales] = useState<LocalVentas[]>([])
  const [localesListos, setLocalesListos] = useState(false)
  useEffect(() => {
    let vivo = true
    getLocalesVentas(role).then(l => { if (vivo) setLocales(l) }).catch(() => { if (vivo) setLocales([]) })
      .finally(() => { if (vivo) setLocalesListos(true) })
    return () => { vivo = false }
  }, [role])
  // D16: el elegido en la URL si lo ve; si no, Santa Teresa; si no, el primero que ve. Antes de que lleguen los
  // locales se respeta la URL y, sin URL, Santa Teresa.
  const local = locales.length === 0
    ? (estado.local ?? LOCAL_POR_DEFECTO)
    : (localPorDefecto(locales, estado.local) ?? LOCAL_POR_DEFECTO)

  const [lectura, setLectura] = useState<{ clave: string; l: Lectura } | null>(null)
  const [fallo, setFallo] = useState<{ clave: string; error: unknown } | null>(null)
  const [intento, setIntento] = useState(0)
  const clave = `${local}|${periodo.tipo}|${periodo.desde}|${periodo.hasta}`
  // Las secciones que la persona abrió o cerró: se mantienen al cambiar de período. «Detalle por día» abre sola para el contador.
  const [tocadas, setTocadas] = useState<Partial<Record<Bloque, boolean>>>({})
  const abiertas: Record<Bloque, boolean> = { explica: false, detalle: role === 'contador', salon: false, ...tocadas }
  useEffect(() => {
    const p = periodo
    if (p.tipo === 'hoy') return
    let vivo = true
    cargarLecturaResumen(local, p)
      .then(l => { if (vivo) setLectura({ clave, l }) })
      .catch(e => { if (vivo) setFallo({ clave, error: e }) })
    return () => { vivo = false }
  }, [clave, local, periodo, intento])

  const error = fallo && fallo.clave === clave ? fallo : null
  const cambiar = (e: typeof estado) => setSp(escribirBarra(sp, e))

  const datos = useMemo(() => {
    if (!lectura || lectura.clave !== clave) return null
    const p = cifrasDelRango(lectura.l, periodo)
    const bases = Object.fromEntries(BASES.map(id => {
      const b = periodo.bases[id]
      return [id, b ? cifrasDelRango(lectura.l, b) : null]
    })) as Record<BaseId, CifrasRango | null>
    return { p, bases, alerta: alertaDeAyer(lectura.l, periodo) }
  }, [lectura, clave, periodo])

  const irA = (tab: string) => {
    const n = new URLSearchParams(sp)
    n.set('tab', tab); n.delete('v')
    // «En vivo» tiene su propio local por defecto: se le dice siempre cuál se está mirando.
    if (tab === 'envivo') n.set('local', local)
    setSp(n)
  }
  const nombreLocal = locales.find(l => l.id === local)?.nombre ?? local
  // El manager puede ser de otro local: hasta saber cuál es el suyo, la entrada no lee nada.
  const esperando = role === 'manager' && !localesListos
  const entrada = (
    <>
    <PildoraLocal estado={estado} locales={locales} onCambio={cambiar} />
    <div className="est vt-entrada">
      <MetaDelMes local={local} N={periodo.N} metas={metas} estadoMetas={estadoMetas} onReintentarMetas={onReintentarMetas}
        esperando={esperando} puedeCargar={role !== 'contador'} onCargarMeta={() => irA('ajustes')} />
      <ResumenHoy local={local} nombreLocal={nombreLocal} N={periodo.N} esperando={esperando} onVerEnVivo={() => irA('envivo')} />
    </div>
    </>
  )
  const barra = <BarraVentasV2 estado={estado} periodo={periodo} local={local} aviso={aviso} onCambio={cambiar} />

  if (periodo.tipo === 'hoy') {
    return (
      <div className="vt-section">
        {entrada}
        {barra}
        <div className="vt2-hoy">
          Hoy está en curso y no entra en las comparaciones. El servicio de hoy, contra la misma hora, se mira en «En vivo».
          {' '}<button type="button" className="vt-period-btn active"
            onClick={() => irA('envivo')}>Ir a En vivo →</button>
        </div>
      </div>
    )
  }

  return (
    <div className="vt-section">
      {entrada}
      {barra}
      {error && <FalloLectura error={error.error} onReintentar={() => { setFallo(null); setIntento(i => i + 1) }} />}
      {!datos && !error && (
        <div className="vt2-cargando" role="status">
          Leyendo las ventas del PoS{periodo.dias > 62 ? ' (período largo: puede tardar unos segundos)' : ''}…
        </div>
      )}
      {datos && <Contenido periodo={periodo} datos={datos} bases={basesDe(estado.comparar)}
        nombres={lectura?.l.nombres ?? {}} abiertas={abiertas} onAlternar={b => setTocadas(t => ({ ...t, [b]: !abiertas[b] }))} local={local}
        nombreLocal={nombreLocal} metas={metas} />}
    </div>
  )
}

/** Las secciones de «Resumen». */
type Bloque = 'explica' | 'detalle' | 'salon'

interface ContenidoProps {
  periodo: ReturnType<typeof periodoDeBarra>['periodo']
  datos: { p: CifrasRango; bases: Record<BaseId, CifrasRango | null>; alerta: ReturnType<typeof alertaDeAyer> }
  /** Las bases que se muestran (una o las dos), en orden. */
  bases: BaseId[]
  nombres: Record<string, string>
  abiertas: Record<Bloque, boolean>
  onAlternar: (b: Bloque) => void
  local: string
  nombreLocal: string
  metas?: Meta
}

function Contenido({ periodo, datos, bases: visibles, nombres, abiertas, onAlternar, local, nombreLocal, metas }: ContenidoProps) {
  const { p, bases, alerta } = datos
  const cmps = visibles.map(id => ({ id, cmp: compararCifras(p, bases[id]) }))
  const valores = compararCifras(p, null)
  // El gráfico dibuja la última base elegida (con «Los dos», la del año pasado, como antes).
  const baseGrafico = visibles[visibles.length - 1]
  const enFrase = (id: BaseId) => ({ id, cifras: bases[id], nombre: { ...nombreBase(periodo, id), fechas: fechasDeBase(periodo, id) } })
  const calidad = avisoCalidad(p)
  const tocadas = useBloques<string>()
  // «Qué explica el cambio» contra la primera base elegida (con «Los dos», el período anterior).
  const baseExplica = periodo.bases[visibles[0]]
  const esMes = periodo.tipo === 'mes' || periodo.tipo === 'mesALaFecha'
  const ym = periodo.desde.slice(0, 7)
  const margen = esMes ? margenDelMes(metas, ym, p.totales.ventaBruta) : null
  const fechasPeriodo = fechasCortas(periodo, Number(periodo.ancla.slice(0, 4)))
  const rangoSalon = useMemo(() => ({ desde: periodo.desde, hasta: periodo.hasta }), [periodo.desde, periodo.hasta])
  const maxNeta = Math.max(0, ...p.dias.map(d => d.ventaNeta))
  const minNeta = Math.min(...p.dias.map(d => d.ventaNeta))

  const exportar = () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([csvResumen(periodo, p, bases)], { type: 'text/csv;charset=utf-8' }))
    a.download = `satori_resumen_${periodo.desde}_${periodo.hasta}.csv`
    a.click()
  }
  // El «⬇ CSV» por día de la vieja «Ventas» (el del contador), con las mismas columnas.
  const exportarPorDia = () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([csvPorDia(p.dias)], { type: 'text/csv;charset=utf-8' }))
    a.download = `satori_ventas_${periodo.desde}_${periodo.hasta}.csv`
    a.click()
  }

  return (
    <>
      <p className="vt2-bajada">{bajada(p, enFrase(visibles[0]), visibles[1] ? enFrase(visibles[1]) : undefined)}</p>

      <div className="est vt-cifras">
        {CIFRAS.map((c, i) => (
          <CifraTocable key={c.id} id={c.id} label={c.label} valor={fmtCifra(c.id, valores[i].valor)} principal={c.id === 'ventaNeta'} periodo={periodo}
            abierta={tocadas.abierta(c.id)} onTocar={() => tocadas.alternar(c.id)}
            cambios={cmps.map(({ id, cmp: todas }) => {
              const cmp = todas[i]
              const gris = cmp.cambio === null || cmp.muestraChica || casiCero(cmp.cambio)
              return {
                id, base: fmtCifra(c.id, cmp.base),
                clase: gris ? 'gris' : cmp.cambio! >= 0 ? 'sube' : 'baja',
                cambio: cmp.cambio === null ? 'sin comparación' : `${gris ? '' : cmp.cambio >= 0 ? '▲ ' : '▼ '}${fmtPct(cmp.cambio)}`,
              }
            })}>
            {c.id === 'ventaPorPersona' && (
              <p>
                Neta de salón ÷ personas de salón; incluye {p.vpp.pctEstimado.toFixed(1).replace('.', ',')} % estimado.
                {fueraTxt(p.vpp.mesasDuenos, p.vpp.regaliasTotales)}
              </p>
            )}
            {c.id === 'personas' && <p>PAX cargado (como Contabilidad).</p>}
            {c.id === 'cuentaPromedio' && <p>{fmtNum(p.facturas)} facturas</p>}
            {c.id === 'ventaNeta' && p.ventaPorDiaAbierto !== null && (
              <p>{fi(Math.round(p.ventaPorDiaAbierto))} por día abierto ({p.diasAbiertos} días)</p>
            )}
          </CifraTocable>
        ))}
      </div>

      {/* Lo que hay que saber de cada base, una vez: por qué falta o que los largos difieren, con cualquier cifra abierta; que es
          otra temporada (se mira la dirección, no el nivel), siempre: cambia cómo se lee la flecha. */}
      {visibles.map(id => (periodo.bases[id]?.nota || (CIFRAS.some(c => tocadas.abierta(c.id)) && (!periodo.bases[id] || periodo.bases[id]?.notaLargo))) && (
        <div key={id} className="vt2-nota" data-nota-base={id}>
          {rotuloBase(periodo, id)}: {periodo.bases[id]
            ? [periodo.bases[id]!.notaLargo, periodo.bases[id]!.nota].filter(Boolean).join(' · ')
            : periodo.motivos[id]}
        </div>
      ))}

      <AvisoPersonas calidad={calidad} alerta={alerta} nombres={nombres} dia={periodo.N} />

      <Grafico p={p} base={bases[baseGrafico]} desdeBase={periodo.bases[baseGrafico]?.desde ?? null} rotuloBase={baseConFechas(periodo, baseGrafico)} />

      <div className="vt-secciones adentro">
      <SeccionVentas id="explica" nombre="Qué explica el cambio" titular="Más o menos gente, más o menos gasto por persona"
        abierta={abiertas.explica} onAlternar={() => onAlternar('explica')}>
        <QueExplicaElCambio local={local} actual={{ desde: periodo.desde, hasta: periodo.hasta }}
          base={baseExplica ? { desde: baseExplica.desde, hasta: baseExplica.hasta } : null}
          nombreBase={baseConFechas(periodo, visibles[0])} />
      </SeccionVentas>

      <SeccionVentas id="detalle" nombre="Detalle por día" titular="Igual que Contabilidad · con CSV"
        abierta={abiertas.detalle} onAlternar={() => onAlternar('detalle')}>
        <div className="vt-table-actions">
          <button type="button" className="vt-period-btn" onClick={exportarPorDia}>⬇ CSV por día</button>
          <button type="button" className="vt-period-btn" onClick={exportar}>⬇ CSV (con las tres bases)</button>
          {esMes && metas && <ReporteDelMes local={local} ym={ym} metas={metas} />}
        </div>
        <div className="vt-tabla-caja corrida">
          <table className="vt-tbl" aria-label="Detalle por día">
            <thead><tr><th>Fecha</th><th>Día</th><th>Bruta</th><th>IVA</th><th>Servicio</th><th>Neta</th><th>Salón</th><th>Delivery</th><th>PAX</th><th title="Salón ÷ PAX cargado, como Contabilidad">Prom/PAX</th></tr></thead>
            <tbody>
              {p.dias.map(d => (
                <tr key={d.fecha} className={p.dias.length > 1 && d.ventaNeta === maxNeta && maxNeta > 0 ? 'tr-best'
                  : p.dias.length > 1 && d.ventaNeta === minNeta && minNeta > 0 && minNeta !== maxNeta ? 'tr-worst' : ''}>
                  <td>{d.fecha}</td><td>{dowLabel(dayOfWeek(d.fecha))}</td>
                  <td>{fi(d.ventaBruta)}</td><td>{fi(d.iva)}</td><td>{fi(d.serv)}</td><td>{fi(d.ventaNeta)}</td>
                  <td>{fi(d.salon)}</td><td>{fi(d.delivery)}</td><td>{d.pax}</td><td>{fi(d.promPax)}</td>
                </tr>
              ))}
              <tr className="vt2-total" data-fila="total">
                <td>TOTAL</td><td />
                <td>{fi(p.totales.ventaBruta)}</td><td>{fi(p.totales.iva)}</td><td>{fi(p.totales.serv)}</td>
                <td>{fi(p.totales.ventaNeta)}</td><td>{fi(p.totales.salon)}</td><td>{fi(p.totales.delivery)}</td>
                <td>{p.totales.pax}</td><td>{fi(p.totales.promPax)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        {margen && (
          <p className="vt2-nota" data-fila="margen">
            Margen bruto (contador) de {fechasPeriodo}: {margen.pct.toFixed(1).replace('.', ',')} % de la venta bruta del
            período ({fi(p.totales.ventaBruta)}) = <strong>{fi(margen.crc)}</strong>. El % se carga en «Ajustes» → «Metas».
          </p>
        )}
        <p className="vt2-nota">
          Prom/PAX de esta tabla = salón ÷ PAX cargado, como Contabilidad. La «Venta por persona» de arriba estima las mesas
          sin pax (incluye {p.vpp.pctEstimado.toFixed(1).replace('.', ',')} % estimado) y deja afuera las mesas de dueños y las
          regalías totales: por eso no da igual.
        </p>
      </SeccionVentas>

      <SeccionVentas id="salon" nombre="Salón en detalle" titular="Platos, bebidas y lo más vendido"
        abierta={abiertas.salon} onAlternar={() => onAlternar('salon')}>
        <SalonEnDetalle local={local} nombreLocal={nombreLocal} periodo={rangoSalon}
          rotulo={periodo.rotulo} metas={metas}
          personas={{ total: p.vpp.personasCargadas + p.vpp.personasEstimadas, pctEstimado: p.vpp.pctEstimado }} />
      </SeccionVentas>
      </div>
    </>
  )
}

/**
 * El «🖨 Reporte» del mes, el mismo de la vieja «Ventas» (`ReporteMensual`, sin cambios). Sus datos se leen
 * al tocarlo: el mes, el anterior y el mismo mes del año pasado (contra los que compara), más el histórico
 * viejo de `ventas_hist` (antes del PoS).
 */
function ReporteDelMes({ local, ym, metas }: { local: string; ym: string; metas?: Meta }) {
  const [abierto, setAbierto] = useState(false)
  const [d, setD] = useState<{ ym: string; dias: DiasMap; hist: HistMap; pm: ProductMap } | null>(null)
  const [fallo, setFallo] = useState<{ error: unknown } | null>(null)
  useEffect(() => {
    if (!abierto) return
    let vivo = true
    Promise.all([cargarLineasDeRangos(local, rangosDelReporte(ym)), cargarHistEager()])
      .then(([l, hist]) => { if (vivo) setD({ ym, dias: l.dias, hist, pm: l.pm }) })
      .catch(e => { if (vivo) { setFallo({ error: e }); setAbierto(false) } })
    return () => { vivo = false }
  }, [abierto, local, ym])
  const listo = abierto && d && d.ym === ym
  return (
    <>
      <button type="button" className="tips-btn-teal" style={{ fontSize: '0.8rem' }} onClick={() => { setFallo(null); setAbierto(true) }} disabled={abierto && !listo}>
        {abierto && !listo ? 'Armando el reporte…' : '🖨 Reporte'}
      </button>
      {fallo && <FalloLectura titulo="No se pudo armar el reporte." error={fallo.error} onReintentar={() => { setFallo(null); setAbierto(true) }} />}
      {listo && metas && (
        <Suspense fallback={null}>
          <ReporteMensual ym={ym} dias={d.dias} hist={d.hist} pm={d.pm} metas={metas} onClose={() => setAbierto(false)} />
        </Suspense>
      )}
    </>
  )
}

const pct1 = (x: number) => x.toFixed(1).replace('.', ',')

/**
 * Un solo aviso de personas sin cargar: junta el «dato incompleto» del período y las mesas de ayer. El detalle (cuántas,
 * de quién, las de la caja y las internas) sale con «Ver cuáles».
 */
function AvisoPersonas({ calidad, alerta, nombres, dia }: {
  calidad: ReturnType<typeof avisoCalidad>; alerta: ReturnType<typeof alertaDeAyer>; nombres: Record<string, string>; dia: string
}) {
  const [abierto, setAbierto] = useState(false)
  const conFalta = alerta.porSalonero.filter(s => s.sinPax > 0)
  const { sinPax, facturasSalon, pct } = alerta.total
  const desdeCaja = alerta.sinSalonero.facturasSalon
  const hayAyer = facturasSalon > 0
  if (!hayAyer && !calidad.supera) return null
  const hayDetalle = hayAyer && (sinPax > 0 || desdeCaja > 0 || alerta.mesasInternas > 0)
  const mal = sinPax > 0 || calidad.supera
  return (
    <div className="est vt-aviso-personas" data-bloque="alerta-ayer">
      <Aviso tipo={mal ? 'atencion' : 'info'} titulo={sinPax > 0
        ? `${sinPax === 1 ? '1 mesa' : `${sinPax} mesas`} de ayer sin personas cargadas.`
        : calidad.supera ? 'Faltan personas por cargar en el período.' : 'Todas las mesas de salón de ayer tienen personas cargadas.'}>
        {calidad.supera
          ? <span className="vt-aviso-periodo">Dato incompleto: {pct1(calidad.pctSinPax)} % de las mesas de salón del período no tienen pax (umbral {UMBRAL_SIN_PAX_PCT} %). La venta por persona las estima.</span>
          : mal && 'La venta por persona las estima.'}
        {hayDetalle && (
          <Boton variante="texto" aria-expanded={abierto} onClick={() => setAbierto(a => !a)}>{abierto ? 'Ocultar' : sinPax > 0 ? 'Ver cuáles' : 'Ver el detalle'}</Boton>
        )}
        {hayDetalle && abierto && (
          <div data-bloque="cuales">
            <div className="vt-sl">Ayer ({dia}): mesas sin pax</div>
            <p>
              {sinPax === 0
                ? 'Todas las mesas de salón de ayer tienen pax.'
                : `${sinPax} de ${facturasSalon} mesas de salón sin pax (${pct1(pct)} %).`}
              {' '}{desdeCaja > 0 && `${desdeCaja === 1 ? '1 mesa se cargó entera' : `${desdeCaja} mesas se cargaron enteras`} desde la caja (sin salonero)${alerta.sinSalonero.sinPax > 0 ? `, ${alerta.sinSalonero.sinPax} sin pax` : ''}.`}
              {alerta.mesasInternas > 0 && ` No cuenta ${alerta.mesasInternas === 1 ? '1 factura de mesa interna' : `${alerta.mesasInternas} facturas de mesas internas`} (Ajustes): ahí no se cargan personas.`}
            </p>
            {conFalta.length > 0 && (
              <ul>
                {conFalta.map(s => (
                  <li key={s.salonero_login}>{nombres[s.salonero_login] ?? s.salonero_login}: {s.sinPax} de {s.facturasSalon}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Aviso>
    </div>
  )
}

function Grafico({ p, base, desdeBase, rotuloBase }: { p: CifrasRango; base: CifrasRango | null; desdeBase: string | null; rotuloBase: string }) {
  if (p.dias.length < 2) return null
  const fechas: string[] = []
  for (let d = p.rango.desde; d <= p.rango.hasta; d = sumarDias(d, 1)) fechas.push(d)
  const porFecha = new Map(p.dias.map(d => [d.fecha, d.ventaNeta]))
  const porFechaBase = new Map((base?.dias ?? []).map(d => [d.fecha, d.ventaNeta]))
  const vals = fechas.map(f => porFecha.get(f) ?? 0)
  const valsBase = desdeBase ? fechas.map((_, i) => porFechaBase.get(sumarDias(desdeBase, i)) ?? null) : []
  const max = Math.max(1, ...vals, ...valsBase.map(v => v ?? 0))
  const W = 640, H = 160, ancho = W / fechas.length
  const y = (v: number) => H - (v / max) * (H - 10)
  const linea = valsBase.map((v, i) => (v === null ? null : `${(i + 0.5) * ancho},${y(v)}`)).filter(Boolean).join(' ')
  return (
    <figure className="est vt2-grafico" aria-label="Venta neta por día">
      <h2 className="est-titulo-bloque">Día por día</h2>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} role="img">
        {vals.map((v, i) => (
          <rect key={fechas[i]} x={i * ancho + 1} y={y(v)} width={Math.max(1, ancho - 2)} height={H - y(v)} fill="var(--c-oro)">
            <title>{`${fechas[i]}: ${fi(v)}`}</title>
          </rect>
        ))}
        {linea && <polyline points={linea} fill="none" stroke="var(--c-azul)" strokeWidth={2} />}
      </svg>
      <figcaption>Barras: venta neta por día. Línea: {rotuloBase}, alineada día por día.</figcaption>
    </figure>
  )
}
