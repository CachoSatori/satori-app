// ── Ventas v2 · 3.2 — «Productos» definitiva (SPEC-ventas-v2 §5.2; SPEC-3.1-catalogo §2.5, §7.3 paso 4, §9.5) ─────
//
// Lee el catálogo por código (`pos_ventas_productos`, mig 198): una lectura del período y una por cada base de
// «Comparar con» (tope de 3 pedidos; no baja líneas). La categoría de cada producto la decide la base; la venta neta,
// la familia de la línea (cierra contra «Resumen» al céntimo). Con la barra global (local, período, comparación).
//
// Muestra: bajada · mix por categoría (participación, cambio en puntos contra cada base, venta, unidades, precio por
// ítem; se abre a familia y producto) · suben y bajan · los más vendidos · sin ventas en el período · popularidad de
// comida (ingeniería de menú, eje de popularidad; owner y manager, §6) · últimos 12 meses (a pedido) · lo que no es
// venta, aparte. Canal: todos, salón, delivery o para llevar. «Mix por persona» (A-001, mig 255): N1–N4 de salón.
//
// Rediseño de usabilidad (dic-2026, PR 6): a la vista, el canal, la bajada, el mix por categoría y «Suben y bajan»; lo demás
// son secciones cerradas. «Mix por persona» y «Últimos 12 meses» leen recién al abrirse. En el celular, listas (`ListaDatos`).
//
// Reemplaza a «Mix» e «Ing. Menú», retirados en el PR 9 del rediseño (decisión del dueño, 25-dic). De ellos vienen el buscador, el
// ticket por ítem, el total de unidades, el % de cada producto en su sección (`itemsDelMix.ts`) y la popularidad de bebidas.
import { Fragment, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useAuth } from '../../shared/hooks/useAuth'
import { getVentasProductos, type VentasProductosRpc } from '../../shared/api/posNdf'
import BarraVentasV2 from './BarraVentasV2'
import PildoraLocal from './PildoraLocal'
import { useHoyCR } from './useRelojVisible'
import { baseConFechas, basesALeer, basesDe, escribirBarra, leerBarra, periodoDeBarra } from './barraVentasV2'
import { fechasCortas, type BaseId } from './periodos'
import { getLocalesVentas, type LocalVentas } from './resumenV2Datos'
import { LOCAL_POR_DEFECTO } from './ventasDiasDesdePos'
import { localPorDefecto } from '../../shared/utils/ordenLocales'
import { fi } from './ventasUtils'
import {
  CANALES_PRODUCTOS, ROLES_INGENIERIA, cambioEnPuntos, categoriaQueMasMovio, masVendidos, mesesPorCategoria, mixDelPeriodo, popularidad,
  rangoDoceMeses, sinVentas, subenYBajan, type CanalProductos, type CategoriaV2, type MixV2, type Popularidad, type ProductoV2,
} from './productosV2'
import { rotuloCategoria } from './catalogoAjustes'
import { buscarProductos, coincide } from './buscarProductos'
import { cambioDeSeccion, itemsDelMix, parteDeSeccion } from './itemsDelMix'
import { cambioPct } from './resumenV2'
import { claseCambio, fmtCambio } from './columnasEquipo'
import MixPorPersonaBloque from './MixPorPersonaBloque'
import { CORTO_BASE } from './cortoBase'
import { FilaDatos, ListaDatos } from './ListaDatos'
import SeccionVentas from './SeccionVentas'
import FalloLectura from './FalloLectura'
import { useAncho } from './useAncho'
import { useBloques, type Bloques } from './useBloques'

const colones = (cts: number) => fi(Math.round(cts / 100))
const pct = (x: number) => `${(x * 100).toFixed(1).replace('.', ',')} %`
const num = (x: number) => Math.round(x).toLocaleString('es-CR')
const puntos = (p: number | null) => {
  if (p === null) return '—'
  if (Math.abs(p) < 0.05) return '0,0 pts'
  return `${p > 0 ? '+' : '−'}${Math.abs(p).toFixed(1).replace('.', ',')} pts`
}
/** «45,2 %»: la parte de un producto en la venta de su sección. */
const deSeccion = (p: ProductoV2, c: CategoriaV2) => { const x = parteDeSeccion(p.montoCts, c.montoCts); return x === null ? '—' : pct(x) }
const claseDelta = (p: number | null) => (p === null || Math.abs(p) < 0.05 ? 'gris' : p > 0 ? 'sube' : 'baja')
const esCanal = (s: string | null): s is CanalProductos => !!s && CANALES_PRODUCTOS.some(c => c.id === s)

type Rango = { desde: string; hasta: string }
interface Lectura { clave: string; periodo: VentasProductosRpc; bases: Partial<Record<BaseId, VentasProductosRpc>> }

export default function VentasProductos() {
  const { profile } = useAuth()
  const role = profile?.role ?? ''
  const [sp, setSp] = useSearchParams()
  const estado = useMemo(() => leerBarra(sp), [sp])
  const { tipo, dia, desde, hasta } = estado
  const hoyCR = useHoyCR()
  const { periodo, aviso } = useMemo(() => periodoDeBarra({ tipo, dia, desde, hasta }, hoyCR), [tipo, dia, desde, hasta, hoyCR])
  const canalUrl = sp.get('canal')
  const canal: CanalProductos = esCanal(canalUrl) ? canalUrl : 'todos'

  const [locales, setLocales] = useState<LocalVentas[]>([])
  useEffect(() => {
    let vivo = true
    getLocalesVentas(role).then(l => { if (vivo) setLocales(l) }).catch(() => { if (vivo) setLocales([]) })
    return () => { vivo = false }
  }, [role])
  // D16: el de la URL si lo ve; si no, Santa Teresa; si no, el primero que ve (igual que «Resumen»).
  const local = locales.length === 0
    ? (estado.local ?? LOCAL_POR_DEFECTO)
    : (localPorDefecto(locales, estado.local) ?? LOCAL_POR_DEFECTO)

  // Qué se lee: el período y las bases de «Comparar con» que existen (una base sin datos es null y no se pide).
  const aLeer = useMemo(() => {
    const ids = [...new Set(basesALeer(estado.comparar))]
    return ids.flatMap(id => {
      const b = periodo.bases[id]
      return b ? [{ id, r: { desde: b.desde, hasta: b.hasta } as Rango }] : []
    })
  }, [estado.comparar, periodo])
  const clave = `${local}|${periodo.desde}|${periodo.hasta}|${aLeer.map(b => `${b.id}:${b.r.desde}:${b.r.hasta}`).join(',')}`

  const [lectura, setLectura] = useState<Lectura | null>(null)
  const [fallo, setFallo] = useState<{ clave: string; error: unknown } | null>(null)
  const [intento, setIntento] = useState(0)
  const reintentar = () => { setFallo(null); setIntento(i => i + 1) }
  useEffect(() => {
    if (periodo.tipo === 'hoy') return
    let vivo = true
    Promise.all([
      getVentasProductos(local, periodo.desde, periodo.hasta),
      ...aLeer.map(b => getVentasProductos(local, b.r.desde, b.r.hasta)),
    ])
      .then(([p, ...bs]) => {
        if (!vivo) return
        setLectura({ clave, periodo: p, bases: Object.fromEntries(aLeer.map((b, i) => [b.id, bs[i]])) })
      })
      .catch(e => { if (vivo) setFallo({ clave, error: e }) })
    return () => { vivo = false }
  }, [clave, local, periodo, aLeer, intento])

  const cambiarCanal = (c: CanalProductos) => {
    const n = new URLSearchParams(sp)
    if (c === 'todos') n.delete('canal'); else n.set('canal', c)
    setSp(n)
  }

  const bloques = useBloques<BloqueProductos>()
  // Vive acá para que lo escrito siga al cambiar de período, de canal o de local.
  const [busca, setBusca] = useState('')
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
        <div className="vt2-hoy">Hoy está en curso: los productos del día se miran cuando cierra (o en «En vivo»). Elegí «Ayer» u otro período.</div>
      </div>
    )
  }

  const error = fallo && fallo.clave === clave ? fallo : null
  const l = lectura && lectura.clave === clave ? lectura : null
  return (
    <div className="vt-section" data-vista="productos-v2">
      {barra}
      <div className="est vt-chips canal" role="group" aria-label="Canal">
        {CANALES_PRODUCTOS.map(c => (
          <button key={c.id} type="button" aria-pressed={canal === c.id} onClick={() => cambiarCanal(c.id)}>{c.label}</button>
        ))}
      </div>
      {error && <FalloLectura error={error.error} onReintentar={reintentar} />}
      {!l && !error && (
        <div className="vt2-cargando" role="status">
          Leyendo los productos del PoS{periodo.dias > 62 ? ' (período largo: puede tardar unos segundos)' : ''}…
        </div>
      )}
      {l && <Contenido l={l} periodo={periodo} bases={basesDe(estado.comparar)} canal={canal} local={local}
        veIngenieria={ROLES_INGENIERIA.includes(role)} bloques={bloques} busca={busca} onBusca={setBusca} />}
    </div>
  )
}

type Periodo = ReturnType<typeof periodoDeBarra>['periodo']

type BloqueProductos = 'mix-persona' | 'popularidad' | 'mas-vendidos' | 'sin-ventas' | 'doce-meses'

function Contenido({ l, periodo, bases, canal, local, veIngenieria, bloques, busca, onBusca }: {
  l: Lectura; periodo: Periodo; bases: BaseId[]; canal: CanalProductos; local: string; veIngenieria: boolean
  bloques: Bloques<BloqueProductos>; busca: string; onBusca: (t: string) => void
}) {
  const mix = useMemo(() => mixDelPeriodo(l.periodo, canal), [l, canal])
  const mixBases = useMemo(() => Object.fromEntries(bases.map(id => {
    const r = l.bases[id]
    return [id, r ? mixDelPeriodo(r, canal) : null]
  })) as Record<BaseId, MixV2 | null>, [l, bases, canal])
  const fechas = fechasCortas(periodo, Number(periodo.ancla.slice(0, 4)))
  const ancho = useAncho()
  const [abiertas, setAbiertas] = useState<Set<string>>(new Set())
  const alternar = (k: string) => setAbiertas(s => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n })

  const vacio = mix.categorias.length === 0 && mix.sinDetalleCts === 0 && mix.fueraDeVenta.length === 0
  if (vacio) {
    return <div className="vt2-hoy" data-testid="productos-vacio">En {fechas} no hay ventas registradas en el PoS{canal !== 'todos' ? ' para este canal' : ''}.</div>
  }

  const base0 = bases[0]
  const mix0 = base0 ? mixBases[base0] : null
  const movio = categoriaQueMasMovio(mix, mix0)
  const rpcBase0 = base0 ? l.bases[base0] ?? null : null
  const sube = rpcBase0 ? subenYBajan(l.periodo, rpcBase0, canal) : null
  const sin = sinVentas(l.periodo, periodo.desde)
  // Comida y bebida por separado: cada una con su umbral.
  const pops = veIngenieria ? (['comida', 'bebida'] as const).map(c => popularidad(l.periodo, c, canal)).filter(p => p.productos.length > 0) : []

  return (
    <>
      <p className="vt2-bajada" data-testid="productos-bajada">
        {movio.categoria
          ? movio.puntos !== null && base0
            ? `${movio.categoria.rotulo} es la que más movió el mix: ${pct(movio.categoria.participacion)} de la venta, ${puntos(movio.puntos)} contra ${baseConFechas(periodo, base0)}.`
            : `${movio.categoria.rotulo} es la mayor parte de la venta: ${pct(movio.categoria.participacion)} en ${fechas}.`
          : `En ${fechas} no hay venta de carta.`}
      </p>

      <h2 className="vt-titulo-bloque">Mix por categoría</h2>
      {!ancho && <MixEnLista mix={mix} mixBases={mixBases} bases={bases} periodo={periodo} />}
      {ancho && <div className="vt-tabla-caja">
        <table className="vt-tbl" aria-label="Mix por categoría">
          <thead>
            <tr>
              <th>Categoría</th>
              <th className="r">% de la venta</th>
              {bases.map(id => <th key={id} className="r" data-base={id}>vs {baseConFechas(periodo, id)}</th>)}
              <th className="r">Venta</th>
              <th className="r">Unidades</th>
              <th className="r">Precio por ítem</th>
            </tr>
          </thead>
          <tbody>
            {mix.categorias.map(c => {
              const kc = `c:${c.categoria}`
              const abierta = abiertas.has(kc)
              return (
                <Fragment key={kc}>
                  <tr data-categoria={c.categoria}>
                    <td>
                      <button type="button" aria-expanded={abierta} style={{ minHeight: 44, background: 'none', border: 0, padding: 0, color: 'inherit', cursor: 'pointer', textAlign: 'left' }}
                        onClick={() => alternar(kc)}>{abierta ? '▾' : '▸'} <strong>{c.rotulo}</strong></button>
                    </td>
                    <td className="r">{pct(c.participacion)}</td>
                    {bases.map(id => {
                      const p = cambioEnPuntos(mix, mixBases[id], c.categoria)
                      return <td key={id} className="r"><span className={`vt2-delta ${claseDelta(p)}`}>{puntos(p)}</span></td>
                    })}
                    <td className="r">{colones(c.montoCts)}</td>
                    <td className="r">{num(c.unidades)}{c.unidadesCero > 0 && <span className="vt2-sub">{num(c.unidadesCero)} incluidas en ₡0</span>}</td>
                    <td className="r">{c.precioItemCts === null ? 'incluido' : colones(c.precioItemCts)}</td>
                  </tr>
                  {abierta && c.familias.map(f => {
                    const kf = `${kc}|f:${f.familia}`
                    const af = abiertas.has(kf)
                    return (
                      <Fragment key={kf}>
                        <tr data-familia={f.familia ?? 'sin'} className="vt2-sub-fila">
                          <td style={{ paddingLeft: '1.25rem' }}>
                            <button type="button" aria-expanded={af} style={{ minHeight: 44, background: 'none', border: 0, padding: 0, color: 'inherit', cursor: 'pointer', textAlign: 'left' }}
                              onClick={() => alternar(kf)}>{af ? '▾' : '▸'} {f.nombre}</button>
                          </td>
                          <td className="r">{mix.netaCts ? pct(f.montoCts / mix.netaCts) : '—'}</td>
                          {bases.map(id => <td key={id} />)}
                          <td className="r">{colones(f.montoCts)}</td>
                          <td className="r">{num(f.unidades)}</td>
                          <td />
                        </tr>
                        {af && f.productos.map(p => (
                          <tr key={`${kf}|${p.clave}`} data-producto={p.codigo ?? p.nombre}>
                            <td style={{ paddingLeft: '2.5rem' }}>{p.nombre}{p.rinde > 1 && <span className="vt2-sub">rinde {p.rinde}</span>}</td>
                            <td className="r">{mix.netaCts ? pct(p.montoCts / mix.netaCts) : '—'}<span className="vt2-sub vt-de-seccion">{deSeccion(p, c)} de {c.rotulo}</span></td>
                            {bases.map(id => {
                              const x = cambioDeSeccion(p, c, mixBases[id])
                              return <td key={id} className="r"><span className="vt-de-seccion"><span className={`vt2-delta ${claseDelta(x)}`}>{puntos(x)}</span><span className="vt2-sub">de {c.rotulo}</span></span></td>
                            })}
                            <td className="r">{colones(p.montoCts)}</td>
                            <td className="r">{num(p.unidades)}{p.unidadesCero > 0 && <span className="vt2-sub">{num(p.unidadesCero)} en ₡0</span>}</td>
                            <td className="r">{p.precioItemCts === null ? 'incluido' : colones(p.precioItemCts)}</td>
                          </tr>
                        ))}
                      </Fragment>
                    )
                  })}
                </Fragment>
              )
            })}
            {mix.sinDetalleCts !== 0 && (
              <tr data-categoria="sin-detalle">
                <td>Facturas sin detalle<span className="vt2-sub">facturas que llegaron sin líneas: su valor servido</span></td>
                <td className="r">{pct(mix.netaCts ? mix.sinDetalleCts / mix.netaCts : 0)}</td>
                {bases.map(id => <td key={id} />)}
                <td className="r">{colones(mix.sinDetalleCts)}</td>
                <td /><td />
              </tr>
            )}
            <tr className="vt2-total" data-categoria="total">
              <td>Venta neta</td>
              <td className="r">{mix.netaCts ? '100,0 %' : '—'}</td>
              {bases.map(id => <td key={id} />)}
              <td className="r" data-testid="productos-neta">{colones(mix.netaCts)}</td>
              <td /><td />
            </tr>
          </tbody>
        </table>
      </div>}
      <TicketPorItem mix={mix} mixBases={mixBases} bases={bases} />
      {!mix.cierra && <div className="vt2-aviso" role="alert">Las categorías no cierran contra la venta neta: avisá al equipo técnico.</div>}
      <details className="est vt-calc suelto"><summary>Cómo se calcula</summary><p className="est-nota">
        La venta neta es la misma de «Resumen» ({fechas}{canal !== 'todos' ? `, ${CANALES_PRODUCTOS.find(c => c.id === canal)?.label.toLowerCase()}` : ''}).
        La categoría de cada producto sale de su familia del PoS o de «Ajustes → Catálogo»; nunca cambia la venta.
        Las unidades en ₡0 (pasos de un menú cerrado, invitaciones) se cuentan aparte y no bajan el precio por ítem.
        {canal !== 'todos' && ' Con un canal elegido no entran las facturas sin detalle.'}
      </p><p className="est-nota">
        El ticket por ítem es ese precio para todas las categorías juntas, sin las facturas sin detalle. «Unidades» suma su columna:
        también lo que va incluido sin cobrar y lo que el PoS carga como Dueños; no las regalías ni el consumo del personal. Ninguna de las
        dos cuenta la fila «Pax»: ni el artículo de personas ni el empaque, que el PoS carga ahí.
      </p></details>
      {mix.fueraDeVenta.some(f => f.montoCts > 0 || f.unidades > 0) && (
        <p className="vt2-nota" data-bloque="fuera-de-venta">
          Fuera de la venta (no suma): {mix.fueraDeVenta.map(f => `${f.rotulo} ${colones(f.montoCts)} (${num(f.unidades)} uds)`).join(' · ')}. El detalle está en «Regalías».
        </p>
      )}

      <h2 className="vt-titulo-bloque">Suben y bajan</h2>
      {!sube || !base0 ? (
        <p className="vt2-nota" data-bloque="suben-sin-base">Sin comparación para este período: elegí otra base en «Comparar con».</p>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(280px,1fr))', gap: '0.75rem' }} data-bloque="suben-y-bajan">
          {([['suben', 'Los que más ganaron', sube.suben], ['bajan', 'Los que más perdieron', sube.bajan]] as const).map(([id, titulo, lista]) => (
            <div key={id} data-lista={id}>
              <div className="vt2-nota"><strong>{titulo}</strong> · vs {baseConFechas(periodo, base0)}</div>
              {lista.length === 0 ? <div className="vt2-nota">Ninguno.</div> : !ancho ? (
                <ListaDatos etiqueta={titulo}>
                  {lista.map(m => (
                    <FilaDatos key={m.clave} nombre={m.nombre} sub={rotuloCategoria(m.categoria)}
                      valor={colones(m.actualCts)} pie={<>antes {colones(m.baseCts)}</>}
                      cambio={<span className={`vt2-delta ${m.deltaCts > 0 ? 'sube' : 'baja'}`}>{m.deltaCts > 0 ? '+' : '−'}{colones(Math.abs(m.deltaCts))}</span>} />
                  ))}
                </ListaDatos>
              ) : (
                <table className="vt-tbl" aria-label={titulo}>
                  <tbody>
                    {lista.map(m => (
                      <tr key={m.clave}>
                        <td>{m.nombre}<span className="vt2-sub">{rotuloCategoria(m.categoria)}</span></td>
                        <td className="r">{colones(m.actualCts)}<span className="vt2-sub">antes {colones(m.baseCts)}</span></td>
                        <td className="r"><span className={`vt2-delta ${m.deltaCts > 0 ? 'sube' : 'baja'}`}>{m.deltaCts > 0 ? '+' : '−'}{colones(Math.abs(m.deltaCts))}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="vt-secciones adentro">
        {/* A-001: cuánto pide cada mesa (solo salón, cualquiera sea el canal elegido arriba). */}
        <SeccionVentas id="mix-persona" nombre="Mix por persona" titular="Cuánto pide cada mesa: tapas, rolls, platos y postres"
          abierta={bloques.abierta('mix-persona')} onAlternar={() => bloques.alternar('mix-persona')}>
          <MixPorPersonaBloque local={local} periodo={periodo} bases={bases} />
        </SeccionVentas>
        {pops.length > 0 && (
        <SeccionVentas id="popularidad" nombre="Ingeniería de menú" titular={titularPopularidad(pops)}
          abierta={bloques.abierta('popularidad')} onAlternar={() => bloques.alternar('popularidad')}>
          {pops.map(p => <BloquePopularidad key={p.categoria} pop={p} />)}
        </SeccionVentas>
        )}
        <SeccionVentas id="mas-vendidos" nombre="Los más vendidos" titular="Venta, unidades y precio por ítem · buscá cualquier producto"
          abierta={bloques.abierta('mas-vendidos')} onAlternar={() => bloques.alternar('mas-vendidos')}>
          <MasVendidos rpc={l.periodo} canal={canal} sin={sin} busca={busca} onBusca={onBusca} />
        </SeccionVentas>
        <SeccionVentas id="sin-ventas" nombre="Sin ventas en el período" titular={`${sin.length} ${sin.length === 1 ? 'producto' : 'productos'}`}
          abierta={bloques.abierta('sin-ventas')} onAlternar={() => bloques.alternar('sin-ventas')}>
          <div data-bloque="sin-ventas">
          <p className="vt2-nota">Productos de la carta vistos en el PoS desde 90 días antes de {fechas} que no vendieron nada en el período.</p>
          {sin.length === 0 ? <div className="vt2-nota">Todos los productos activos vendieron.</div> : !ancho ? (
            <ListaDatos etiqueta="Sin ventas en el período" columna="Producto">
              {sin.map(s => <FilaDatos key={s.codigo} nombre={s.nombre} sub={<>{rotuloCategoria(s.categoria)} · {s.familiaNombre}</>} valor={s.vistoHasta} rotulo="Última vez" />)}
            </ListaDatos>
          ) : (
          <div className="vt-tabla-caja">
            <table className="vt-tbl" aria-label="Sin ventas en el período">
              <thead><tr><th>Producto</th><th>Familia</th><th className="r">Última vez</th></tr></thead>
              <tbody>
                {sin.map(s => (
                  <tr key={s.codigo}><td>{s.nombre}<span className="vt2-sub">{rotuloCategoria(s.categoria)}</span></td><td>{s.familiaNombre}</td><td className="r">{s.vistoHasta}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
          </div>
        </SeccionVentas>
        <SeccionVentas id="doce-meses" nombre="Últimos 12 meses por categoría" titular="% de la venta de cada mes"
          abierta={bloques.abierta('doce-meses')} onAlternar={() => bloques.alternar('doce-meses')}>
          <DoceMeses local={local} hasta={periodo.hasta} canal={canal} />
        </SeccionVentas>
      </div>

      <p className="vt2-nota" data-bloque="productos-falta">
        Todavía no se ve acá: el segundo nivel de bebida (cervezas, vinos, cocteles), que todavía no llega del PoS; las
        bebidas por persona siguen en «Resumen → Salón en detalle».
      </p>
    </>
  )
}

/** Ticket por ítem y total de unidades, contra las mismas bases que el mix. */
function TicketPorItem({ mix, mixBases, bases }: { mix: MixV2; mixBases: Record<BaseId, MixV2 | null>; bases: BaseId[] }) {
  const x = itemsDelMix(mix)
  const cifra = (rotulo: string, actual: number | null, fmt: (n: number) => string, de: (id: BaseId) => number | null, nota?: string) => (
    <div>
      <dt>{rotulo}</dt>
      <dd>
        <strong>{actual === null ? '—' : fmt(actual)}</strong>{nota && <small>{nota}</small>}
        {bases.map(id => {
          const b = de(id), c = cambioPct(actual, b)
          return (
            <small key={id} data-base={id}>
              <span className={`vt2-delta ${claseCambio(c)}`}>{fmtCambio(c)}</span> {CORTO_BASE[id]} ({b === null ? '—' : fmt(b)})
            </small>
          )
        })}
      </dd>
    </div>
  )
  return (
    <dl className="vt-items" data-bloque="ticket-item">
      {cifra('Ticket por ítem', x.ticketCts, colones, id => itemsDelMix(mixBases[id]).ticketCts)}
      {cifra('Unidades', x.unidades, num, id => itemsDelMix(mixBases[id]).unidades, x.unidadesCero > 0 ? `${num(x.unidadesCero)} en ₡0` : undefined)}
    </dl>
  )
}

const DE_QUE = { comida: ['comida', 'Plato', 'platos'], bebida: ['bebida', 'Bebida', 'bebidas'] } as const
const deQue = (p: Popularidad) => DE_QUE[p.categoria as keyof typeof DE_QUE]
const titularPopularidad = ([una, otra]: Popularidad[]) =>
  `Popularidad de ${deQue(una)[0]} · ${una.productos.filter(p => p.popular).length} de ${una.productos.length} populares${otra ? ` · y de ${deQue(otra)[0]}` : ''}`

/** Popularidad de los productos de una categoría, contra los de esa misma categoría. */
function BloquePopularidad({ pop }: { pop: Popularidad }) {
  const ancho = useAncho()
  const [nombre, columna, varios] = deQue(pop)
  const titulo = `Popularidad de ${nombre}`
  return (
    <div data-bloque={pop.categoria === 'comida' ? 'popularidad' : `popularidad-${pop.categoria}`}>
      <h3 className="vt2-subtitulo">{titulo}</h3>
      <p className="vt2-nota">
        Popular = su parte de las unidades servidas pasa de 0,70 ÷ {pop.productos.length} {varios} ({pct(pop.umbral)}). Cuenta todo lo
        servido, también lo incluido en ₡0, y el «rinde». El eje de margen llega con los costos por código (Inventario).
      </p>
      {!ancho ? (
        <ListaDatos etiqueta={titulo} columna={columna}>
          {pop.productos.map(p => (
            <FilaDatos key={p.clave} data-popular={p.popular ? 'si' : 'no'} nombre={p.nombre} sub={p.incluido && 'incluido (₡0)'} corto={<>Popular: {p.popular ? 'Sí' : 'No'}</>}
              valor={num(p.servidas)} rotulo="Servidas" datos={[{ rotulo: '% de unidades', valor: pct(p.participacionUnidades) }]} />
          ))}
        </ListaDatos>
      ) : (
        <div className="vt-tabla-caja">
          <table className="vt-tbl" aria-label={titulo}>
            <thead><tr><th>{columna}</th><th className="r">Servidas</th><th className="r">% de unidades</th><th>Popular</th></tr></thead>
            <tbody>
              {pop.productos.map(p => (
                <tr key={p.clave} data-popular={p.popular ? 'si' : 'no'}>
                  <td>{p.nombre}{p.incluido && <span className="vt2-sub">incluido (₡0)</span>}</td>
                  <td className="r">{num(p.servidas)}</td>
                  <td className="r">{pct(p.participacionUnidades)}</td>
                  <td>{p.popular ? 'Sí' : 'No'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

/** Hasta cuántos productos encontrados se dibujan. */
const MAX_BUSCADOS = 50

/** Los diez más vendidos; con algo escrito en el buscador, cualquier producto de venta del período. */
function MasVendidos({ rpc, canal, sin, busca, onBusca }: {
  rpc: VentasProductosRpc; canal: CanalProductos; sin: ReturnType<typeof sinVentas>; busca: string; onBusca: (t: string) => void
}) {
  const encontrados = useMemo(() => buscarProductos(rpc, canal, busca), [rpc, canal, busca])
  const quietos = sin.filter(s => coincide(s, busca))
  const sobran = encontrados.length > MAX_BUSCADOS
  return (
    <>
      <label className="est vt-buscar"><span>Buscar un producto</span>
        <input type="search" placeholder="Nombre o código" value={busca} onChange={e => onBusca(e.target.value)} />
      </label>
      {!busca.trim() ? <TablaProductos etiqueta="Los más vendidos" productos={masVendidos(rpc, canal)} /> : (
        <>
          <p className="vt2-nota" role="status">
            {encontrados.length === 0
              ? `Ningún producto vendido en el período${canal !== 'todos' ? ' por este canal' : ''} coincide. Las cortesías y el consumo del personal están en «Regalías».`
              : `${encontrados.length} ${encontrados.length === 1 ? 'producto' : 'productos'}${sobran ? `: se ven los ${MAX_BUSCADOS} de más venta; escribí más letras` : ''}.`}
            {quietos.length > 0 && ` Sin ventas en el período: ${quietos.slice(0, 5).map(s => s.nombre).join(' · ')}${quietos.length > 5 ? ` y ${quietos.length - 5} más` : ''}.`}
          </p>
          {encontrados.length > 0 && <TablaProductos etiqueta="Productos encontrados" productos={encontrados.slice(0, MAX_BUSCADOS)} />}
        </>
      )}
    </>
  )
}

function TablaProductos({ etiqueta, productos }: { etiqueta: string; productos: ProductoV2[] }) {
  const ancho = useAncho()
  const precio = (p: ProductoV2) => (p.precioItemCts === null ? 'incluido' : colones(p.precioItemCts))
  if (!ancho) {
    return (
      <ListaDatos etiqueta={etiqueta} columna="Producto">
        {productos.map(p => (
          <FilaDatos key={`${p.clave}|${p.categoria}`} nombre={p.nombre} sub={rotuloCategoria(p.categoria)} valor={colones(p.montoCts)} rotulo="Venta"
            datos={[{ rotulo: 'Unidades', valor: num(p.unidades) }, { rotulo: 'Precio por ítem', valor: precio(p) }]} />
        ))}
      </ListaDatos>
    )
  }
  return (
    <div className="vt-tabla-caja">
      <table className="vt-tbl" aria-label={etiqueta}>
        <thead><tr><th>Producto</th><th className="r">Venta</th><th className="r">Unidades</th><th className="r">Precio por ítem</th></tr></thead>
        <tbody>
          {productos.map(p => (
            <tr key={`${p.clave}|${p.categoria}`}>
              <td>{p.nombre}<span className="vt2-sub">{rotuloCategoria(p.categoria)}</span></td>
              <td className="r">{colones(p.montoCts)}</td>
              <td className="r">{num(p.unidades)}</td>
              <td className="r">{precio(p)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Los últimos 12 meses por categoría (D5): un pedido más, solo al abrir la sección. */
function DoceMeses({ local, hasta, canal }: { local: string; hasta: string; canal: CanalProductos }) {
  const rango = useMemo(() => rangoDoceMeses(hasta), [hasta])
  const clave = `${local}|${rango.desde}|${rango.hasta}`
  const [datos, setDatos] = useState<{ clave: string; rpc: VentasProductosRpc } | null>(null)
  const [fallo, setFallo] = useState<{ clave: string; error: unknown } | null>(null)
  const [intento, setIntento] = useState(0)
  const reintentar = () => { setFallo(null); setIntento(i => i + 1) }
  useEffect(() => {
    let vivo = true
    getVentasProductos(local, rango.desde, rango.hasta)
      .then(rpc => { if (vivo) setDatos({ clave, rpc }) })
      .catch(e => { if (vivo) setFallo({ clave, error: e }) })
    return () => { vivo = false }
  }, [clave, local, rango, intento])
  const d = datos && datos.clave === clave ? datos.rpc : null
  const error = fallo && fallo.clave === clave ? fallo : null
  const meses = d ? mesesPorCategoria(d, canal) : []
  const cats = [...new Set(meses.flatMap(m => Object.keys(m.porCategoria)))]
  const orden = ['comida', 'bebida', 'menu_especial', 'extras', 'otros', 'merch', 'giftcard', 'pax', 'duenos']
  cats.sort((a, b) => orden.indexOf(a) - orden.indexOf(b))
  return (
    <div data-bloque="doce-meses">
      {error && <FalloLectura error={error.error} onReintentar={reintentar} />}
      {!d && !error && <div className="vt2-cargando" role="status">Leyendo 12 meses del PoS…</div>}
      {d && (
        <>
          <div className="vt-tabla-caja"><table className="vt-tbl" aria-label="Últimos 12 meses por categoría">
            <thead><tr><th>Mes</th>{cats.map(c => <th key={c} className="r">{rotuloCategoria(c)}</th>)}<th className="r">Venta del mes</th></tr></thead>
            <tbody>
              {meses.map(m => (
                <tr key={m.mes}>
                  <td>{m.mes}</td>
                  {cats.map(c => <td key={c} className="r">{m.netaCts ? pct((m.porCategoria[c] ?? 0) / m.netaCts) : '—'}</td>)}
                  <td className="r">{colones(m.netaCts)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
          <p className="vt2-nota">Del {rango.desde} al {rango.hasta}. % de la venta de cada mes, sin las facturas sin detalle.</p>
        </>
      )}
    </div>
  )
}

/** El mix por categoría en el celular: categoría → familias → productos, cada nivel al tocar. Los mismos datos de la tabla. */
function MixEnLista({ mix, mixBases, bases, periodo }: {
  mix: MixV2; mixBases: Record<BaseId, MixV2 | null>; bases: BaseId[]; periodo: Periodo
}) {
  const parte = (cts: number) => (mix.netaCts ? pct(cts / mix.netaCts) : '—')
  return (
    <ListaDatos etiqueta="Mix por categoría" columna="Categoría">
      {mix.categorias.map(c => {
        const cambios = bases.map(id => ({ id, p: cambioEnPuntos(mix, mixBases[id], c.categoria) }))
        return (
          <FilaDatos key={c.categoria} data-categoria={c.categoria} nombre={c.rotulo} barra={c.participacion}
            corto={<>{pct(c.participacion)} de la venta{cambios[0] && <> · <span className={`vt2-delta ${claseDelta(cambios[0].p)}`}>{puntos(cambios[0].p)}</span> {CORTO_BASE[cambios[0].id]}</>}</>}
            valor={colones(c.montoCts)} rotulo="Venta"
            datos={[
              { rotulo: '% de la venta', valor: pct(c.participacion) },
              ...cambios.map(({ id, p }) => ({ rotulo: `vs ${baseConFechas(periodo, id)}`, valor: <span className={`vt2-delta ${claseDelta(p)}`}>{puntos(p)}</span> })),
              { rotulo: 'Unidades', valor: <>{num(c.unidades)}{c.unidadesCero > 0 && <small>{num(c.unidadesCero)} incluidas en ₡0</small>}</> },
              { rotulo: 'Precio por ítem', valor: c.precioItemCts === null ? 'incluido' : colones(c.precioItemCts) },
            ]}>
            <ListaDatos etiqueta={`Familias de ${c.rotulo}`}>
              {c.familias.map(f => (
                <FilaDatos key={f.familia ?? 'sin'} data-familia={String(f.familia ?? 'sin')} nombre={f.nombre} corto={`${parte(f.montoCts)} de la venta`}
                  valor={colones(f.montoCts)} rotulo="Venta" datos={[{ rotulo: '% de la venta', valor: parte(f.montoCts) }, { rotulo: 'Unidades', valor: num(f.unidades) }]}>
                  <ListaDatos etiqueta={`Productos de ${f.nombre}`}>
                    {f.productos.map(p => (
                      <FilaDatos key={p.clave} data-producto={p.codigo ?? p.nombre} nombre={p.nombre}
                        sub={p.rinde > 1 && `rinde ${p.rinde}`} corto={`${parte(p.montoCts)} de la venta`} valor={colones(p.montoCts)} rotulo="Venta"
                        datos={[
                          { rotulo: '% de la venta', valor: parte(p.montoCts) },
                          { rotulo: `% de ${c.rotulo}`, valor: <span className="vt-de-seccion">{deSeccion(p, c)}</span> },
                          ...bases.map(id => {
                            const x = cambioDeSeccion(p, c, mixBases[id])
                            return { rotulo: `% de ${c.rotulo} vs ${baseConFechas(periodo, id)}`, valor: <span className="vt-de-seccion"><span className={`vt2-delta ${claseDelta(x)}`}>{puntos(x)}</span></span> }
                          }),
                          { rotulo: 'Unidades', valor: <>{num(p.unidades)}{p.unidadesCero > 0 && <small>{num(p.unidadesCero)} en ₡0</small>}</> },
                          { rotulo: 'Precio por ítem', valor: p.precioItemCts === null ? 'incluido' : colones(p.precioItemCts) },
                        ]} />
                    ))}
                  </ListaDatos>
                </FilaDatos>
              ))}
            </ListaDatos>
          </FilaDatos>
        )
      })}
      {mix.sinDetalleCts !== 0 && (
        <FilaDatos data-categoria="sin-detalle" nombre="Facturas sin detalle" sub="facturas que llegaron sin líneas: su valor servido"
          corto={`${parte(mix.sinDetalleCts)} de la venta`} datos={[{ rotulo: '% de la venta', valor: parte(mix.sinDetalleCts) }]}
          valor={colones(mix.sinDetalleCts)} rotulo="Venta" />
      )}
      <FilaDatos total data-categoria="total" nombre="Venta neta" datos={[{ rotulo: '% de la venta', valor: mix.netaCts ? '100,0 %' : '—' }]}
        valor={<span data-testid="productos-neta">{colones(mix.netaCts)}</span>} rotulo="Venta" />
    </ListaDatos>
  )
}
