// ── Ventas v2 · 3.5.4 · «Equipo» (SPEC-ventas-v2 §5.3) ─────────────────────────────────────────
//
// Junta «Saloneros» y «Evaluación» en una tabla por salonero, con la barra global (local, período y comparación:
// la misma de «Resumen» y «Tiempos», en la URL). El cálculo es `equipoV2.ts`; la lectura:
//   · `cargarLineasPeriodo` (el lector de siempre, solo el período): venta, personas, bebidas, comida/bebida,
//     precios por ítem, días y productos de cada salonero (lo mismo que «Saloneros»);
//   · `cargarLecturaResumen` (190, la misma del «Resumen»): la venta por persona D4 y su comparación con las bases;
//   · owner, manager y contador: propinas del período (ICP, regla 5) y, al abrir la ficha, 12 semanas (`cargarLecturaRango`).
// Quién ve qué: los tres roles ven TODO «Equipo» —ranking, columnas de evaluación, ICP y ficha— (D18, decisión del
// dueño 23-nov 22:35 CR: el contador igual que gerencia; `veDetalleEquipo`, SPEC §6).
// Rediseño de usabilidad (dic-2026, PR 5): en el celular, una lista (nombre y la cifra de «Ordenar por»); en la compu, las
// columnas en cuatro grupos. En los dos, tocar a una persona abre su ficha con todas sus cifras (`columnasEquipo.ts`).
// Solo lectura. No arma ninguna fecha: todas salen de `periodos.ts` por la barra.
import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useAuth } from '../../shared/hooks/useAuth'
import { getAllEmployees } from '../../shared/api/admin'
import type { AttendanceRow } from '../../shared/api/tips'
import type { Employee } from '../../shared/types/database'
import type { Meta } from '../../shared/types/ventas'
import { clavesPropinaDeEmpleado, nombresDeEmpleados } from '../../shared/ndf/personasNdf'
import { localPorDefecto } from '../../shared/utils/ordenLocales'
import BarraVentasV2 from './BarraVentasV2'
import PildoraLocal from './PildoraLocal'
import { useHoyCR } from './useRelojVisible'
import { baseConFechas, basesDe, escribirBarra, leerBarra, periodoDeBarra } from './barraVentasV2'
import { PERIODO_DE_VISTA } from './memoriaBarra'
import CifraTocable, { type CambioCifra } from './CifraTocable'
import {
  claseCambio, columnaEquipo, columnasDe, fmtCambio, fmtVpp, gruposPara, lineaDe, pct1,
  type Celda, type ColumnaEquipo, type GrupoEquipo, type PersonaEquipo, type ReglasEquipo, type TotalEquipo,
} from './columnasEquipo'
import HojaVentas from './HojaVentas'
import { useBloques } from './useBloques'
import { useAncho } from './useAncho'
import { useFichaEnHistorial } from './useFichaEnHistorial'
import { Cifra } from '../../shared/ui/estandar'
import {
  armarEquipo, doceSemanas, evaluarEquipo, icpPorNombre, normNombreIcp, ordenarEquipo, ventana12Semanas, vppPorSalonero,
  DIAS_PARA_TENDENCIA, umbralMuestraChica, type Equipo, type FilaEquipo, type OrdenEquipo,
} from './equipoV2'
import { getPropinasRango } from './equipoPropinas'
import { ventaPorPersona, type VentaPorPersona } from './indicadores'
import { cargarLineasPeriodo, fechasDe, type LineasPeriodo } from './lineasPeriodo'
import { electronicTipCrc } from './miRendimientoUtils'
import { fechasCortas, type BaseId, type PeriodoV2 } from './periodos'
import { cambioPct, type Lectura } from './resumenV2'
import { cargarLecturaRango, cargarLecturaResumen, DIAS_PERIODO_LARGO, getLocalesVentas, YaNoSeMira, type LocalVentas } from './resumenV2Datos'
import { veDetalleEquipo } from './ventasTabs'
import { LOCAL_POR_DEFECTO } from './ventasDiasDesdePos'
import { fi } from './ventasUtils'
import { getVentasMix, rangoMixValido } from '../../shared/api/ventasMix'
import FalloLectura from './FalloLectura'
import { conIndicadores, sumar, tapasPorSalonero, VACIO } from './mixPorPersona'

const personasD4 = (v: VentaPorPersona) => v.personasCargadas + v.personasEstimadas

const ORDENES: { id: OrdenEquipo; label: string }[] = [
  { id: 'vpp', label: 'Venta por persona' },
  { id: 'venta', label: 'Venta' },
  { id: 'personas', label: 'Personas' },
  { id: 'promPax', label: 'Prom/PAX cargado' },
  { id: 'ticketItem', label: 'Ticket/ítem' },
  { id: 'bebPax', label: 'Bebidas por persona' },
  { id: 'ratioCB', label: 'Comida/bebida' },
  { id: 'dias', label: 'Días' },
]

interface Datos {
  clave:    string
  lectura:  Lectura
  lineas:   LineasPeriodo
  /** Owner, manager y contador (D18). `null` = no se pudieron leer (la columna dice «—»). */
  propinas: AttendanceRow[] | null
  empleados: Employee[] | null
}

export default function VentasEquipo({ metas }: { metas: Meta }) {
  const { profile } = useAuth()
  const role = profile?.role ?? ''
  const detalle = veDetalleEquipo(role)
  const [sp, setSp] = useSearchParams()
  const estado = useMemo(() => leerBarra(sp, PERIODO_DE_VISTA.equipo), [sp])
  const { tipo, dia, desde, hasta, comparar } = estado
  const hoyCR = useHoyCR()
  const { periodo, aviso } = useMemo(() => periodoDeBarra({ tipo, dia, desde, hasta }, hoyCR), [tipo, dia, desde, hasta, hoyCR])
  const bases = basesDe(comparar)

  const [locales, setLocales] = useState<LocalVentas[]>([])
  useEffect(() => {
    let vivo = true
    getLocalesVentas(role).then(l => { if (vivo) setLocales(l) }).catch(() => { if (vivo) setLocales([]) })
    return () => { vivo = false }
  }, [role])
  // D16: el elegido en la URL si lo ve; si no, Santa Teresa; si no, el primero que ve (igual que «Resumen»).
  const local = locales.length === 0
    ? (estado.local ?? LOCAL_POR_DEFECTO)
    : (localPorDefecto(locales, estado.local) ?? LOCAL_POR_DEFECTO)

  const clave = `${local}|${periodo.tipo}|${periodo.desde}|${periodo.hasta}|${detalle ? 'd' : 'r'}`
  const [datos, setDatos] = useState<Datos | null>(null)
  const [fallo, setFallo] = useState<{ clave: string; error: unknown } | null>(null)
  const [intento, setIntento] = useState(0)
  // A-001 (mig 255 + 263): tapas y postres por salonero (N5–N9). Lectura aparte: si falla, esas columnas dicen «—».
  const [mix, setMix] = useState<{ clave: string; rpc: Awaited<ReturnType<typeof getVentasMix>> | null } | null>(null)
  const reintentar = () => { setFallo(null); setIntento(i => i + 1) }
  useEffect(() => {
    const p = periodo
    if (p.tipo === 'hoy') return
    let vivo = true
    const extra = detalle
      ? Promise.all([getPropinasRango(p.desde, p.hasta, local), getAllEmployees()]).then(([t, e]) => ({ t, e }), () => ({ t: null, e: null }))
      : Promise.resolve({ t: null, e: null })
    // En un período largo, de a una cosa por vez: el resumen (ver `trasElResumen`), las líneas y al final las tapas, que si compiten
    // con las líneas atrasan todo y la base las corta. Lo que sigue no se pide si lo anterior falló (la pantalla ya dice que no se
    // pudo leer) ni si el período dejó de estar a la vista.
    const largo = p.dias > DIAS_PERIODO_LARGO
    const siSeMira = <T,>(leer: () => Promise<T>) => (): Promise<T> => vivo ? leer() : Promise.reject(new YaNoSeMira())
    const pedirLineas = siSeMira(() => cargarLineasPeriodo(local, p))
    // Más de 401 días: sin columnas de tapas («—»).
    const pedirTapas = siSeMira(async () => rangoMixValido(p.desde, p.hasta) ? getVentasMix(local, p.desde, p.hasta) : null)
    const resumen = cargarLecturaResumen(local, p)
    const lineas = largo ? resumen.then(pedirLineas) : pedirLineas()
    Promise.all([resumen, lineas, extra])
      .then(([lectura, lineas, { t, e }]) => { if (vivo) setDatos({ clave, lectura, lineas, propinas: t, empleados: e }) })
      .catch(err => { if (vivo) setFallo({ clave, error: err }) })
    const tapas = largo ? lineas.then(pedirTapas) : pedirTapas()
    tapas.then(rpc => { if (vivo) setMix({ clave, rpc }) }, () => { if (vivo) setMix({ clave, rpc: null }) })
    return () => { vivo = false }
  }, [clave, local, periodo, detalle, intento])

  const cambiar = (e: typeof estado) => setSp(escribirBarra(sp, e))
  const barra = (
    <>
      <PildoraLocal estado={estado} locales={locales} onCambio={cambiar} />
      <BarraVentasV2 estado={estado} periodo={periodo} local={local} aviso={aviso} onCambio={cambiar} />
    </>
  )

  if (periodo.tipo === 'hoy') {
    return (
      <div className="vt-section">
        {barra}
        <div className="vt2-hoy">
          Hoy está en curso: el ranking de hoy, mientras se vende, se mira en «En vivo». Elegí «Ayer» u otro período.
        </div>
      </div>
    )
  }

  const error = fallo && fallo.clave === clave ? fallo : null
  const d = datos && datos.clave === clave ? datos : null
  return (
    <div className="vt-section">
      {barra}
      {error && <FalloLectura error={error.error} onReintentar={reintentar} />}
      {!d && !error && (
        <div className="vt2-cargando" role="status">
          Leyendo las ventas del equipo en el PoS{periodo.dias > DIAS_PERIODO_LARGO ? ' (período largo: puede tardar unos segundos)' : ''}…
        </div>
      )}
      {d && <Contenido d={d} periodo={periodo} bases={bases} metas={metas} detalle={detalle} local={local}
        mix={mix && mix.clave === clave ? mix.rpc : undefined} />}
    </div>
  )
}

interface ContenidoProps {
  d:       Datos
  periodo: PeriodoV2
  bases:   BaseId[]
  metas:   Meta
  detalle: boolean
  local:   string
  /** Lectura de la 255: `undefined` = todavía no llegó; `null` = falló (las columnas de tapas dicen «—»). */
  mix?:    Awaited<ReturnType<typeof getVentasMix>> | null
}

function Contenido({ d, periodo, bases, metas, detalle, local, mix }: ContenidoProps) {
  const { lectura, lineas } = d
  const fechas = useMemo(() => fechasDe(lineas.dias, periodo), [lineas, periodo])
  const vpp = useMemo(() => vppPorSalonero(lectura.facturas, lectura.nombres, periodo), [lectura, periodo])
  const equipo: Equipo = useMemo(() => armarEquipo(lineas.dias, lineas.pm, fechas, vpp.porNombre, umbralMuestraChica(periodo.dias)), [lineas, fechas, vpp, periodo.dias])
  const evaluacion = useMemo(
    () => detalle ? evaluarEquipo(equipo.filas.map(f => f.nombre), fechas, lineas.dias, lineas.pm, metas) : null,
    [detalle, equipo, fechas, lineas, metas],
  )
  const icp = useMemo(() => {
    if (!detalle || !d.propinas || !d.empleados) return null
    const sals = equipo.filas.map(f => f.nombre)
    const nombresEmp = nombresDeEmpleados(d.empleados)
    const venta = new Map(equipo.filas.map(f => [f.nombre, f.venta]))
    return icpPorNombre(d.propinas, d.empleados, periodo, sals, n => venta.get(n) ?? 0,
      (emp, s) => clavesPropinaDeEmpleado(emp, nombresEmp, s, normNombreIcp), electronicTipCrc)
  }, [detalle, d.propinas, d.empleados, equipo, periodo])

  // N5–N9 (tapas y postres) por salonero, con el mismo nombre que el resto de la fila (`nombreSalonero`, login + día).
  const tapas = useMemo(() => (mix ? tapasPorSalonero(mix, lectura.nombres) : null), [mix, lectura])
  const tapasEquipo = useMemo(() => tapas ? conIndicadores([...tapas.values()].reduce(sumar, VACIO)) : null, [tapas])

  const [orden, setOrden] = useState<OrdenEquipo>('vpp')
  const [grupo, setGrupo] = useState<GrupoEquipo>('venta')
  /** A quién se le abrió la ficha; `EQUIPO` = la del equipo (en el celular, donde no hay fila de totales). */
  const { abierta: ficha, abrir: abrirFicha, cerrar: cerrarFicha } = useFichaEnHistorial('fichaEquipo')
  const ancho = useAncho()
  const tocadas = useBloques<string>()
  const cifra = (id: string) => ({ id, abierta: tocadas.abierta(id), onTocar: () => tocadas.alternar(id) })
  const filas = useMemo(() => ordenarEquipo(equipo.filas, orden), [equipo, orden])
  const fechasPeriodo = fechasCortas(periodo, Number(periodo.ancla.slice(0, 4)))

  // Las cifras del equipo contra cada base (la venta por persona D4 del equipo: la misma del «Resumen»).
  const cifrasBase = bases.map(id => {
    const r = periodo.bases[id]
    return { id, v: r ? ventaPorPersona(lectura.facturas, r) : null }
  })
  const eq = vpp.equipo
  const mejor = filas.find(f => !f.muestraChica) ?? null

  if (equipo.filas.length === 0) {
    return <div className="vt2-hoy" role="status">En {fechasPeriodo} no hay ventas de saloneros en el PoS.</div>
  }

  const reglas: ReglasEquipo = { metas, umbralMesas: umbralMuestraChica(periodo.dias) }
  const persona = (f: FilaEquipo): PersonaEquipo => ({
    f, ev: evaluacion?.get(f.nombre) ?? null, icp: icp ? icp.get(f.nombre) ?? null : undefined, tapas: tapas ? tapas.get(f.nombre) ?? null : undefined,
  })
  const total: TotalEquipo = { general: equipo.general, vpp: eq, tapas: tapasEquipo }
  const cambio = (id: BaseId, actual: number | null, base: number | null, txt: string, chica = false): CambioCifra => {
    const x = periodo.bases[id] ? cambioPct(actual, base) : null
    return { id, cambio: fmtCambio(x), clase: claseCambio(x, chica), base: txt }
  }
  // Ordenar por una cifra muestra el grupo donde está: si no, la tabla queda en un orden que no se entiende.
  const ordenar = (o: OrdenEquipo) => {
    setOrden(o)
    const g = columnaEquipo(o).grupo
    if (gruposPara(detalle).some(x => x.id === g)) setGrupo(g)
  }
  const abierta = ficha === null ? undefined : equipo.filas.find(x => x.nombre === ficha)

  return (
    <>
      <p className="vt2-bajada" data-testid="equipo-bajada">
        {`En ${fechasPeriodo}: ${equipo.filas.length} ${equipo.filas.length === 1 ? 'salonero' : 'saloneros'} con ventas; venta por persona del equipo ${fmtVpp(eq.valor)}.`}
        {mejor && mejor.vpp?.vpp.valor != null ? ` La más alta (con muestra suficiente): ${mejor.nombre}, ${fmtVpp(mejor.vpp.vpp.valor)}.` : ''}
      </p>

      <div className="est vt-cifras tres">
        <CifraTocable {...cifra('vpp')} label="Venta por persona del equipo" valor={fmtVpp(eq.valor)} principal periodo={periodo}
          cambios={cifrasBase.map(c => cambio(c.id, eq.valor, c.v?.valor ?? null, fmtVpp(c.v?.valor), personasD4(eq) < umbralMuestraChica(periodo.dias)))}>
          <p>Neta de salón ÷ personas de salón; incluye {pct1(eq.pctEstimado)} estimado (como «Resumen»).</p>
        </CifraTocable>
        <CifraTocable {...cifra('personas')} label="Personas (cargadas + estimadas)" valor={personasD4(eq).toLocaleString('es-CR')} periodo={periodo}
          cambios={cifrasBase.map(c => {
            const b = c.v && c.v.facturasSalon > 0 ? personasD4(c.v) : null
            return cambio(c.id, personasD4(eq), b, b === null ? '—' : b.toLocaleString('es-CR'))
          })} />
        <CifraTocable {...cifra('venta')} label="Venta de saloneros" valor={fi(equipo.general.venta)} periodo={periodo}>
          <p>{fechas.length} {fechas.length === 1 ? 'día' : 'días'} · por factura, como «Saloneros»</p>
        </CifraTocable>
      </div>

      <div className="est vt-ranking">
        <div className="vt-ranking-cab">
          <h2 className="est-titulo-bloque">Ranking</h2>
          <label>
            <span className="est-etq">Ordenar por</span>
            <select aria-label="Ordenar por" value={orden} onChange={e => ordenar(e.target.value as OrdenEquipo)}>
              {ORDENES.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </label>
        </div>
        {ancho
          ? <TablaEquipo filas={filas.map(persona)} reglas={reglas} total={total} sinMesero={equipo.sinMesero} detalle={detalle}
              grupo={grupo} onGrupo={setGrupo} abierta={ficha} onAbrir={abrirFicha} />
          : <ListaEquipo filas={filas.map(persona)} reglas={reglas} total={total} sinMesero={equipo.sinMesero} columna={columnaEquipo(orden)}
              abierta={ficha} onAbrir={abrirFicha} />}
        {(detalle || !ancho) && <span className="est-nota">Tocá una persona para ver todas sus cifras{detalle ? ' y su evolución por semana' : ''}.</span>}
        <details className="vt-calc">
          <summary>Cómo se calcula</summary>
          {/* Un solo texto, en tres renglones: el mismo que estaba al pie de la tabla. */}
          <p className="est-nota vt-calc-texto">
            Venta por persona: neta de salón de SUS mesas ÷ sus personas, con las mesas sin pax estimadas (como «Resumen»).
            «Prom/PAX cargado» es la cifra de antes, solo con personas cargadas. «vs equipo de su turno»: contra la venta por
            persona del equipo en los mismos turnos de caja que trabajó. En gris: menos de {umbralMuestraChica(periodo.dias)} personas en el
            período (muestra chica; 10 por día, hasta 30).{' '}
            <span>Tapas (de la caja, sin dueños, regalías totales ni menú cerrado): «cada 10 productos» = de cada 10 productos de comida
            de sus mesas, cuántos fueron tapas; «en su venta» = neta de tapas ÷ neta de comida; «mesas con tapa» = % de sus mesas con al
            menos una tapa. Postres, igual: «cada 10 productos» = de cada 10 productos de comida de sus mesas, cuántos fueron postres;
            «mesas con postre» = % de sus mesas con al menos un postre. No usan personas; en gris con menos
            de {umbralMuestraChica(periodo.dias)} mesas.</span>
            {detalle && <>{' '}<span>ICP = propina electrónica declarada ÷ neta de sus mesas (sin el 10 % de servicio; barra: no aplica).
            Consistencia = % de sus días sobre el Prom/PAX del restaurante ese día. Tendencia = últimos 7 días trabajados contra
            los 7 anteriores (hace falta {DIAS_PARA_TENDENCIA} días trabajados en el período). Racha = días seguidos sobre su meta de Prom/PAX.</span></>}
          </p>
        </details>
      </div>

      {abierta && (
        <HojaVentas titulo={abierta.nombre} ancha onCerrar={cerrarFicha}>
          <div data-testid="ficha-salonero" className="vt-ficha">
            <span className="est-nota">{fechasPeriodo} · {lineaDe(abierta)}</span>
            {gruposPara(detalle).map(g => (
              <GrupoFicha key={g.id} nombre={g.nombre} cifras={columnasDe(g.id).map(c => ({ c, celda: c.celda(persona(abierta), reglas) }))} />
            ))}
            {detalle && <Ficha f={abierta} periodo={periodo} bases={bases} lectura={lectura} local={local} />}
          </div>
        </HojaVentas>
      )}
      {ficha === EQUIPO && (
        <HojaVentas titulo="Equipo" ancha onCerrar={cerrarFicha}>
          <div data-testid="ficha-equipo" className="vt-ficha">
            <span className="est-nota">{fechasPeriodo} · todos los saloneros</span>
            {gruposPara(false).map(g => (
              <GrupoFicha key={g.id} nombre={g.nombre} cifras={columnasDe(g.id).flatMap(c => c.total ? [{ c, celda: c.total(total) }] : [])} />
            ))}
          </div>
        </HojaVentas>
      )}
    </>
  )
}

const EQUIPO = '*equipo*'

interface RankingProps {
  filas: PersonaEquipo[]; reglas: ReglasEquipo; total: TotalEquipo; sinMesero: Equipo['sinMesero']
  abierta: string | null
  onAbrir: (quien: string) => void
}

/** Celular: una persona por renglón, con la cifra por la que se ordena. Todo lo demás, en su ficha. */
function ListaEquipo({ filas, reglas, total, sinMesero, columna, abierta, onAbrir }: RankingProps & { columna: ColumnaEquipo }) {
  const renglon = (quien: string, n: string, nombre: string, abajo: string | null, celda: Celda, gris = false) => (
    <li key={quien} data-salonero={quien === EQUIPO ? undefined : quien} data-fila={quien === EQUIPO ? 'general' : undefined} data-muestra-chica={gris ? 'si' : undefined}>
      <button type="button" aria-haspopup="dialog" aria-expanded={abierta === quien} onClick={() => onAbrir(quien)}>
        <span className="n">{n}</span>
        <span className="t"><b>{nombre}</b>{abajo && <small>{abajo}</small>}</span>
        <span className="v"><b data-col={columna.id}>{celda.txt}</b><small>{columna.nombre}</small></span>
        <i className="vt-seccion-flecha" aria-hidden="true" />
      </button>
    </li>
  )
  return (
    <ol className="vt-lista-equipo" aria-label="Equipo">
      {filas.map((p, i) => renglon(p.f.nombre, String(i + 1), p.f.nombre, lineaDe(p.f), columna.celda(p, reglas), p.f.muestraChica))}
      {sinMesero.total !== 0 && (
        <li data-fila="sin-mesero" className="quieto">
          <span className="n">—</span>
          <span className="t"><b>Salón sin mesero</b><small>{NOTA_SIN_MESERO}</small></span>
          <span className="v"><b>{fi(sinMesero.total)}</b><small>Venta</small><small>{sinMesero.ordenes} órdenes</small></span>
        </li>
      )}
      {renglon(EQUIPO, '', 'EQUIPO', null, columna.total?.(total) ?? { txt: '—' })}
    </ol>
  )
}

const NOTA_SIN_MESERO = 'la factura no se la acredita a nadie · no compite en el ranking · quién comandó se ve en «Por línea»'

/** Compu: las columnas de un grupo por vez, con el nombre fijo. */
function TablaEquipo({ filas, reglas, total, sinMesero, detalle, grupo, onGrupo, abierta, onAbrir }: RankingProps & {
  detalle: boolean; grupo: GrupoEquipo; onGrupo: (g: GrupoEquipo) => void
}) {
  const cols = columnasDe(grupo)
  const td = (c: ColumnaEquipo, celda: Celda | undefined) => (
    <td key={c.id} className={`r ${celda?.clase ?? ''}`} data-col={c.id} style={celda?.color ? { color: celda.color } : undefined}>
      {celda?.txt}{celda?.sub && <span className="vt2-sub">{celda.sub}</span>}
    </td>
  )
  return (
    <>
      <div className="vt-chips" role="group" aria-label="Columnas de la tabla">
        {gruposPara(detalle).map(g => (
          <button key={g.id} type="button" aria-pressed={g.id === grupo} onClick={() => onGrupo(g.id)}>{g.nombre}</button>
        ))}
      </div>
      <div className="vt-tabla-equipo" style={{ overflowX: 'auto' }}>
        <table className="vt-tbl" aria-label="Equipo">
          <thead>
            <tr>
              <th>#</th>
              <th className="fija">Salonero</th>
              {cols.map(c => <th key={c.id} className="r" title={c.ayuda}>{c.nombre}</th>)}
            </tr>
          </thead>
          <tbody>
            {filas.map((p, i) => (
              // Muestra chica: la fila entera atenuada (las celdas traen su propio color, así que no alcanza con `color`).
              <tr key={p.f.nombre} data-salonero={p.f.nombre} data-muestra-chica={p.f.muestraChica ? 'si' : undefined}
                className={`${detalle ? 'se-toca' : ''}${abierta === p.f.nombre ? ' tr-best' : ''}`} onClick={detalle ? () => onAbrir(p.f.nombre) : undefined}>
                <td>{i + 1}</td>
                <td className="fija">
                  {detalle
                    ? <button type="button" aria-haspopup="dialog" aria-expanded={abierta === p.f.nombre} onClick={e => { e.stopPropagation(); onAbrir(p.f.nombre) }}>{p.f.nombre}</button>
                    : <b>{p.f.nombre}</b>}
                  <span className="vt2-sub">{lineaDe(p.f)}</span>
                </td>
                {cols.map(c => td(c, c.celda(p, reglas)))}
              </tr>
            ))}
          </tbody>
          <tfoot>
            {sinMesero.total !== 0 && grupo === 'venta' && (
              <tr data-fila="sin-mesero">
                <td>—</td>
                <td className="fija">Salón sin mesero<span className="vt2-sub">{NOTA_SIN_MESERO}</span></td>
                <td className="r">{fi(sinMesero.total)}</td>
                <td className="r" colSpan={cols.length - 1}>{sinMesero.ordenes} órdenes</td>
              </tr>
            )}
            {cols.some(c => c.total) && (
              <tr className="vt-tbl-footer" data-fila="general">
                <td colSpan={2} className="fija">EQUIPO</td>
                {cols.map(c => td(c, c.total?.(total)))}
              </tr>
            )}
          </tfoot>
        </table>
      </div>
    </>
  )
}

function GrupoFicha({ nombre, cifras }: { nombre: string; cifras: { c: ColumnaEquipo; celda: Celda }[] }) {
  return (
    <section className="vt-ficha-grupo" aria-label={nombre}>
      <h3>{nombre}</h3>
      <div>
        {cifras.map(({ c, celda }) => (
          <div key={c.id} data-col={c.id}>
            <Cifra etiqueta={c.nombre} valor={<span className={celda.clase} style={celda.color ? { color: celda.color } : undefined}>{celda.txt}</span>} nota={celda.sub} />
          </div>
        ))}
      </div>
    </section>
  )
}

/** Lo de siempre de la ficha: contra cada base, sus productos y sus 12 semanas (que se leen al abrirla). */
function Ficha({ f, periodo, bases, lectura, local }: {
  f: FilaEquipo; periodo: PeriodoV2; bases: BaseId[]; lectura: Lectura; local: string
}) {
  const ventana = useMemo(() => ventana12Semanas(periodo.hasta), [periodo.hasta])
  const claveV = `${local}|${ventana.desde}|${ventana.hasta}`
  const [doce, setDoce] = useState<{ clave: string; l: Lectura } | null>(null)
  // El error lleva la clave de su ventana, como `doce`: al cambiar de período no queda a la vista el de la ventana
  // anterior, y `vivo` impide que una respuesta tardía de esa ventana lo reponga. Cada ficha se
  // monta de nuevo al abrirla y vuelve a leer: la caché de `cargarLecturaRango` no guarda los fallos.
  const [fallo, setFallo] = useState<{ clave: string; error: unknown } | null>(null)
  const [intento, setIntento] = useState(0)
  const reintentar = () => { setFallo(null); setIntento(i => i + 1) }
  const falloV = fallo && fallo.clave === claveV ? fallo : null
  useEffect(() => {
    let vivo = true
    cargarLecturaRango(local, ventana)
      .then(l => { if (vivo) setDoce({ clave: claveV, l }) })
      .catch(e => { if (vivo) setFallo({ clave: claveV, error: e }) })
    return () => { vivo = false }
  }, [claveV, local, ventana, intento])
  const semanas = useMemo(
    () => doce && doce.clave === claveV ? doceSemanas(doce.l.facturas, doce.l.nombres, f.nombre, periodo.hasta) : null,
    [doce, claveV, f.nombre, periodo.hasta],
  )
  const contraBases = bases.map(id => {
    const r = periodo.bases[id]
    const suya = r ? vppPorSalonero(lectura.facturas, lectura.nombres, r).porNombre.get(f.nombre)?.vpp ?? null : null
    return { id, r, suya }
  })
  const actual = f.vpp?.vpp ?? null
  const maxSem = semanas ? Math.max(1, ...semanas.map(s => Math.max(s.suya ?? 0, s.equipo ?? 0))) : 1
  return (
    <section data-bloque="ficha-de-siempre" aria-label="Contra cada base, productos y 12 semanas">
      <div className="vt-kpi-grid" style={{ marginTop: '0.5rem' }}>
        <div className="vt-kpi" data-cifra="ficha-vpp">
          <div className="vt-kpi-label">Venta por persona</div>
          <div className="vt-kpi-val">{fmtVpp(actual?.valor)}</div>
          {contraBases.map(c => {
            const cambio = cambioPct(actual?.valor, c.suya?.valor)
            return (
              <div key={c.id} className={`vt-kpi-delta vt2-delta ${claseCambio(cambio, f.muestraChica)}`}>
                {c.r ? fmtCambio(cambio) : 'sin comparación'}
                <span className="vt2-delta-base"> vs {baseConFechas(periodo, c.id)}: {fmtVpp(c.suya?.valor)}</span>
              </div>
            )
          })}
        </div>
        <div className="vt-kpi" data-cifra="ficha-personas">
          <div className="vt-kpi-label">Personas (cargadas + estimadas)</div>
          <div className="vt-kpi-val">{actual ? personasD4(actual) : '—'}</div>
          {contraBases.map(c => {
            const cambio = cambioPct(actual ? personasD4(actual) : null, c.suya ? personasD4(c.suya) : null)
            return (
              <div key={c.id} className={`vt-kpi-delta vt2-delta ${claseCambio(cambio)}`}>
                {c.r ? fmtCambio(cambio) : 'sin comparación'}
                <span className="vt2-delta-base"> vs {baseConFechas(periodo, c.id)}: {c.suya ? personasD4(c.suya) : '—'}</span>
              </div>
            )
          })}
        </div>
        <div className="vt-kpi">
          <div className="vt-kpi-label">Prom/plato · Prom/bebida</div>
          <div className="vt-kpi-val" style={{ fontSize: '0.95rem' }}>{f.promPlato > 0 ? fi(f.promPlato) : '—'} · {f.promBebida > 0 ? fi(f.promBebida) : '—'}</div>
        </div>
      </div>

      <div className="vt-sl" style={{ marginTop: '1rem' }}>Sus productos del período (los 5 de más venta)</div>
      {f.productos.length === 0 ? <div className="vt2-sub">Sin productos en el período.</div> : (
        <table className="vt-tbl" aria-label={`Productos de ${f.nombre}`}>
          <tbody>
            {f.productos.map(p => (
              <tr key={p.nombre}><td>{p.nombre}</td><td className="r">{p.q} uds</td><td className="r">{fi(p.m)}</td></tr>
            ))}
          </tbody>
        </table>
      )}

      <div className="vt-sl" style={{ marginTop: '1rem' }}>Venta por persona — 12 semanas que terminan el {fechasCortas({ desde: periodo.hasta, hasta: periodo.hasta }, Number(periodo.ancla.slice(0, 4)))}</div>
      {falloV && <FalloLectura error={falloV.error} onReintentar={reintentar} />}
      {!semanas && !falloV && <div className="vt2-cargando" role="status">Leyendo las 12 semanas…</div>}
      {semanas && (
        <table className="vt-tbl" aria-label={`12 semanas de ${f.nombre}`} data-testid="doce-semanas">
          <thead><tr><th>Semana</th><th className="r">{f.nombre}</th><th className="r">Equipo</th><th style={{ width: '40%' }} /></tr></thead>
          <tbody>
            {semanas.map(s => (
              <tr key={s.desde}>
                <td>{fechasCortas(s, Number(periodo.ancla.slice(0, 4)))}</td>
                <td className="r">{fmtVpp(s.suya)}</td>
                <td className="r" style={{ color: 'var(--c-gris)' }}>{fmtVpp(s.equipo)}</td>
                <td>
                  <div style={{ height: 6, background: 'var(--c-oro)', width: `${((s.suya ?? 0) / maxSem) * 100}%`, borderRadius: 1 }} />
                  <div style={{ height: 3, marginTop: 2, background: 'var(--c-gris-claro)', width: `${((s.equipo ?? 0) / maxSem) * 100}%`, borderRadius: 1 }} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}
