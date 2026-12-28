/**
 * InvProductos — «🧮 Líneas y costos» → «Productos» (sin migración). Spec: SPEC-lineas-y-costos-v2 §5 «Corregir», caso 1.
 *
 *  · Lista del catálogo `inv_productos` del local (nombre, unidad, categoría, costo vigente = referencia, último) con
 *    buscador. Sale de `inv_costos` (ya filtrado por rol y local en la base).
 *  · 27-dic: es el ÚNICO catálogo de «Líneas y costos» (antes se repetía entero al pie de la pantalla). Costo a mano (owner y
 *    contador) y «Desactivar»/«Activar», en la ficha. Los inactivos van al final, detrás de «Ver inactivos (N)»; el buscador
 *    los encuentra igual. Filtro «Solo sin precio». Se dibujan 60 y el resto con «Ver todos». Celular: tarjetas con «Abrir».
 *  · Al abrir un producto: sus asociaciones vigentes (proveedor, detalle o código de la línea, unidad, factor, desde
 *    cuándo, qué rol) y sus últimas compras, leídas por RLS (manager: solo su local).
 *  · «Cambiar» en cada asociación: el MISMO editor de «Por factura» (producto del catálogo / producto nuevo / cuenta, con
 *    la pregunta de «1.000» y el tope del factor) y guarda por `inv_linea_resolver` (vía `aceptarEnFila`), que reemplaza
 *    la regla y recalcula las compras. Antes, la confirmación «Las N compras de esta línea pasan de X a Y…».
 *  · Al guardar se relee todo (`onHecho`): los avisos de precio y las compras a confirmar se calculan de nuevo solos.
 *  · Contenido por unidad, pieza 2: pasar la línea a OTRO artículo existente es una elección a mano y pasa por la guarda
 *    única (`guardaDeLinea`, punto «a_mano»). Con aviso, «Guardar cambio» deja lugar a «Es otro artículo» / «Asociar
 *    igual» (segundo toque). Acá no hay línea de factura: «Asociar igual» no deja fila en la bitácora de la 222.
 * Owner, contador y manager (su local) ven «Cambiar»; la base valida rol y local igual (42501).
 *  · Mig 224 (hallazgo 291): «Pasar a otro artículo y desactivar» (owner y contador): elegir un destino activo del
 *    mismo local y unidad, ver qué pasaría (asociaciones, compras, costos que se alejan ×3) y confirmar. El historial de
 *    la ficha muestra cada paso con «Deshacer» (con nota; vuelve exacto o la base frena si algo cambió después).
 *  · Mig 229 (ítem 42): «Editar artículo…» (owner y contador; D6-bis: el manager solo completa vacíos): nombre, área,
 *    categoría y «se cuenta en el inventario»; deja fila en la bitácora. La unidad y la cuenta del P&L no se editan acá.
 *    «Pasar a otro artículo» se llama ahora «Fusionar con otro artículo…»: es la MISMA función de la 224 (con el gancho
 *    de I17: si la base dice que algo frena la baja, lo muestra y no ofrece fusionar).
 *  · Contenido por unidad, pieza 4 (mig 222): filtro «Solo sin contenido» y, en la ficha, el contenido del artículo
 *    («1 botella = 750 ml»). Owner y contador lo cambian, lo quitan o marcan «No va en recetas» (D6-bis); el manager lo ve
 *    de solo lectura (completa desde «Completar contenido»). La base vuelve a validar todo.
 *  · Mig 304: «Se cuenta en Barra y en Cocina» (solo owner): interruptor en la ficha; apagado con el motivo si no se puede.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  activarProducto, costoManual, crearProducto, deshacerReasignacion, editarProducto, getDetalleProducto, getEditable, getReasignaciones, reasignarProducto, resolverLinea,
  verReasignar, type DetalleProducto,
} from '../../shared/api/invCompras'
import { cambiosDeEdicion, puedeEditar, type DatosEditables } from '../../shared/fe/catalogo'
import {
  destinosPosibles, notaContenidoValida, notaDeshacerValida, puedeReasignar, textoContenido, textoReasignar, type Reasignacion,
  type VistaReasignar,
} from '../../shared/fe/reasignar'
import {
  AREA_TEXTO, AREAS, CATEGORIA_TEXTO, CATEGORIAS, costoTexto, FUENTE_TEXTO, TOPE_COSTO_CRC, UNIDAD_TEXTO, type CostoProducto, type CuentaPl, type ProductoCat, type Unidad,
} from '../../shared/fe/costos'
import { aceptarEnFila, claveGrupo, type ItemAceptar, type RenglonFe } from '../../shared/fe/porFactura'
import { filtrarProductos, lineaDeRegla, textoConfirmacion, vistaCompra, type Asociacion, type Destino } from '../../shared/fe/productosAsociaciones'
import { aConfirmarPorFactor, factorPara, propuestaCompleta, type Propuesta } from '../../shared/fe/sugerencias'
import { Editor } from './InvPorFactura'
import { dateCR } from '../../shared/utils'
import { dudaDeMiles, errorDeNumeros, numeroDe, type DudaMiles } from '../../shared/cuadrosNumericos'
import PreguntaMiles from './PreguntaMiles'
import { useAngosto } from './useAngosto'
import AvisoGuarda from './AvisoGuarda'
import { guardaDeLinea } from '../../shared/fe/guardaIngesta'
import { guardarContenido } from '../../shared/api/invCompras'
import { baseDeUnidad } from '../../shared/fe/contenidoArticulo'
import { puedeCorregir, textoUnaUnidad, type Guardar } from '../../shared/fe/completarContenido'
import { EditorOtro } from './InvCompletarContenido'
import { compartidosLeer, compartirProducto } from '../../shared/api/invCompartidos'
import { TEXTO_COMPARTIR, frenoCompartir, type Compartido } from './conteo/compartidosLogica'

const ROLES_CAMBIAR = ['owner', 'contador', 'manager']
const COSTO_A_MANO = ['owner', 'contador']
/** Cuántos productos se dibujan de entrada (el buscador mira todos). */
const TOPE_LISTA = 60
const ENVUELVE = { minWidth: 0, overflowWrap: 'anywhere' as const }
const nUnidad = (u: string | null | undefined) => (u && u in UNIDAD_TEXTO ? UNIDAD_TEXTO[u as Unidad] : (u ?? ''))
const ESTADO_TEXTO: Record<string, string> = { vigente: 'cuenta', a_confirmar: 'a confirmar', reemplazado: 'reemplazada', sin_documento: 'sin foto' }
const fx = (v: number) => String(v).replace('.', ',')

interface Props {
  costos: CostoProducto[]
  /** catálogo activo (de la cola): lo que ofrece el editor */
  productos: ProductoCat[]
  cuentas: CuentaPl[]
  rol: string
  local: (id: string) => string
  /** después de guardar: releer cola, costos y avisos */
  onHecho: () => void
  /** pieza 4: abrir de entrada la ficha de este artículo («Pasar a otro…» desde «Completar contenido») */
  abrir?: string | null
  /** 27-dic: entrar con «Solo sin precio» marcado (desde «Por factura») */
  soloSinPrecio?: boolean
  /** pieza 4: ids de los artículos activos sin contenido (de `inv_contenido_pendientes`); null si el rol no la lee */
  sinContenido?: ReadonlySet<string> | null
  /** ronda 2: la lista de pendientes no se pudo leer: un artículo sin contenido queda «sin comprobar» (sin acciones) */
  contenidoSinComprobar?: boolean
}

export default function InvProductos({ costos, productos, cuentas, rol, local, onHecho, abrir = null, soloSinPrecio = false, sinContenido = null, contenidoSinComprobar = false }: Props) {
  const [q, setQ] = useState('')
  const [abierto, setAbierto] = useState<string | null>(abrir)
  const [soloSin, setSoloSin] = useState(false)
  const [sinPrecio, setSinPrecio] = useState(soloSinPrecio)
  const [verInactivos, setVerInactivos] = useState(false)
  const [verTodos, setVerTodos] = useState(false)
  const angosto = useAngosto()
  const nSinPrecio = costos.filter(p => p.activo && p.sin_precio).length
  const nInactivos = costos.filter(p => !p.activo).length
  // activos primero; un inactivo sale si se pidió verlos o si se busca por su nombre
  const lista = useMemo(() => filtrarProductos([...costos].sort((a, b) => Number(b.activo) - Number(a.activo) || a.nombre.localeCompare(b.nombre) || a.id.localeCompare(b.id))
    .filter(p => (!soloSin || !!sinContenido?.has(p.id)) && (!sinPrecio || (p.activo && p.sin_precio)) && (p.activo || verInactivos || q.trim() !== '')), q),
  [costos, q, soloSin, sinContenido, sinPrecio, verInactivos])
  const visibles = verTodos ? lista : lista.slice(0, TOPE_LISTA)
  const actual = abierto ? costos.find(p => p.id === abierto) ?? null : null

  if (actual) {
    return <FichaProducto key={actual.id} p={actual} productos={productos} cuentas={cuentas} puedeCambiar={ROLES_CAMBIAR.includes(rol)} costoAMano={COSTO_A_MANO.includes(rol)}
      catalogo={costos} reasignar={puedeReasignar(rol)} comparte={rol === 'owner'} editar={puedeEditar(rol)} corrige={puedeCorregir(rol)} pendiente={contenidoSinComprobar ? null : !!sinContenido?.has(actual.id)}
      local={local} onVolver={() => setAbierto(null)} onHecho={onHecho} />
  }
  return (
    <div data-bloque="productos">
      <label style={{ fontSize: '0.85rem' }}>Buscar{' '}
        <input aria-label="Buscar producto" type="search" value={q} placeholder="Nombre del producto" onChange={e => setQ(e.target.value)} />
      </label>
      <span style={{ fontSize: '0.8rem', color: 'var(--c-gris)', margin: '0 0.75rem 0 0.5rem' }}>{lista.length} de {costos.length}</span>
      {sinContenido && (
        <label style={{ fontSize: '0.85rem', marginRight: '0.75rem', whiteSpace: 'nowrap', display: 'inline-block' }}>
          <input type="checkbox" checked={soloSin} onChange={e => setSoloSin(e.target.checked)} /> Solo sin contenido ({sinContenido.size})
        </label>
      )}
      {(nSinPrecio > 0 || sinPrecio) && (
        <label style={{ fontSize: '0.85rem', marginRight: '0.75rem', whiteSpace: 'nowrap', display: 'inline-block' }}>
          <input type="checkbox" checked={sinPrecio} onChange={e => setSinPrecio(e.target.checked)} /> Solo sin precio ({nSinPrecio})
        </label>
      )}
      {sinPrecio && (
        <p style={{ fontSize: '0.8rem', color: 'var(--c-gris)', margin: '0.3rem 0' }}>
          No se valorizan en cero: el precio se carga al llegar la primera compra{COSTO_A_MANO.includes(rol) ? ' o a mano, con «Abrir»' : ''}.
        </p>
      )}
      {costos.length === 0 ? <p style={{ opacity: 0.7 }}>Todavía no hay productos en el catálogo: se crean al aceptar las líneas de una factura.</p>
        : lista.length === 0 ? <p style={{ opacity: 0.7 }}>{q.trim() ? `Ningún producto con «${q}».` : 'Ningún producto para mostrar.'}</p> : angosto ? (
          <div data-bloque="productos-tarjetas" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '0.5rem' }}>
            {visibles.map(p => (
              <div key={p.id} data-fila-producto={p.id} className="cd-prov-card"
                style={{ padding: '0.5rem 0.75rem', fontSize: '0.85rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', ...(p.activo ? {} : { opacity: 0.6 }) }}>
                <div style={ENVUELVE}>
                  <strong>{p.nombre}{local(p.location_id)}{p.activo ? '' : ' (inactivo)'}</strong>
                  <div style={{ fontSize: '0.75rem', color: 'var(--c-gris)' }}>{nUnidad(p.unidad)} · {CATEGORIA_TEXTO[p.categoria as keyof typeof CATEGORIA_TEXTO] ?? p.categoria}</div>
                  <div>{p.sin_precio ? <span style={{ color: 'var(--c-laca)' }}>sin precio</span> : costoTexto(p.referencia)} · último {p.ultimo === null ? '—' : costoTexto(p.ultimo)}</div>
                </div>
                <button className="tips-btn-ghost" style={{ flexShrink: 0 }} aria-label={`Abrir ${p.nombre}`} onClick={() => setAbierto(p.id)}>Abrir</button>
              </div>
            ))}
          </div>
        ) : (
          <div className="vt-tbl-wrap"><table className="vt-tbl" aria-label="Productos del catálogo">
            <thead><tr><th>Producto</th><th>Unidad</th><th>Categoría</th><th className="r">Costo vigente</th><th className="r">Último</th><th></th></tr></thead>
            <tbody>{visibles.map(p => (
              <tr key={p.id} data-fila-producto={p.id} style={p.activo ? undefined : { opacity: 0.5 }}>
                <td style={ENVUELVE}>{p.nombre}{local(p.location_id)}{p.activo ? '' : ' (inactivo)'}</td>
                <td>{nUnidad(p.unidad)}</td>
                <td>{CATEGORIA_TEXTO[p.categoria as keyof typeof CATEGORIA_TEXTO] ?? p.categoria}</td>
                <td className="r">{p.sin_precio ? <span style={{ color: 'var(--c-laca)' }}>sin precio</span> : costoTexto(p.referencia)}</td>
                <td className="r">{p.ultimo === null ? '—' : costoTexto(p.ultimo)}</td>
                <td><button className="tips-btn-ghost" onClick={() => setAbierto(p.id)}>Abrir</button></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.6rem' }}>
        {lista.length > visibles.length && (
          <button className="tips-btn-ghost" onClick={() => setVerTodos(true)}>Ver todos ({lista.length})</button>
        )}
        {nInactivos > 0 && (
          <button type="button" role="switch" aria-checked={verInactivos} data-interruptor="ver-inactivos" className="tips-btn-ghost" onClick={() => setVerInactivos(v => !v)}>
            {verInactivos ? `Ocultar inactivos (${nInactivos})` : `Ver inactivos (${nInactivos})`}
          </button>
        )}
      </div>
    </div>
  )
}

// ── Un producto abierto: asociaciones y últimas compras ───────────────────────────────────────────────────────────
function FichaProducto({ p, productos, cuentas, puedeCambiar, costoAMano, catalogo, reasignar, comparte = false, editar = false, corrige, pendiente, local, onVolver, onHecho }: {
  p: CostoProducto; productos: ProductoCat[]; cuentas: CuentaPl[]; puedeCambiar: boolean; costoAMano: boolean; catalogo: CostoProducto[]; reasignar: boolean
  comparte?: boolean
  editar?: boolean
  corrige: boolean; pendiente: boolean | null; local: (id: string) => string; onVolver: () => void; onHecho: () => void
}) {
  const [det, setDet] = useState<DetalleProducto | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [vuelta, setVuelta] = useState(0)
  useEffect(() => {
    let vivo = true
    void getDetalleProducto(p.id).then(r => {
      if (!vivo) return
      if (r.ok) { setDet(r.data); setError(null) } else setError(r.error)
    })
    return () => { vivo = false }
  }, [p.id, vuelta])
  const listo = useCallback((texto: string) => { setAviso(texto); setVuelta(v => v + 1); onHecho() }, [onHecho])

  return (
    <div data-ficha-producto={p.id}>
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '0.5rem' }}>
        <button className="tips-btn-ghost" onClick={onVolver}>← Productos</button>
        <strong style={ENVUELVE}>{p.nombre}{local(p.location_id)}{p.activo ? '' : ' (inactivo)'}</strong>
        <span style={{ color: 'var(--c-gris)', fontSize: '0.85rem' }}>
          · {nUnidad(p.unidad)} · costo vigente {p.sin_precio ? 'sin precio' : costoTexto(p.referencia)}{!p.sin_precio && p.fuente ? ` (${FUENTE_TEXTO[p.fuente]})` : ''}
          {' '}· último {p.ultimo === null ? '—' : costoTexto(p.ultimo)}{p.ultimo_fecha ? ` del ${p.ultimo_fecha}` : ''}{p.ultimo_proveedor ? ` · ${p.ultimo_proveedor}` : ''}
        </span>
      </div>
      {aviso && <div className="tips-error" role="status" style={{ margin: '0.5rem 0' }}><span>{aviso}</span></div>}
      <CostoYEstado p={p} costoAMano={costoAMano} puedeActivar={puedeCambiar} onListo={listo} />
      {editar && <EditarArticulo key={vuelta} p={p} catalogo={catalogo} onListo={listo} />}
      {comparte && <SeCuentaEnLasDos p={p} vuelta={vuelta} onListo={listo} />}
      <ContenidoFicha p={p} corrige={corrige} pendiente={pendiente} onListo={listo} />
      {error ? <div className="tips-error"><span>{error}</span></div> : !det ? <div style={{ opacity: 0.5 }}>Cargando…</div> : (
        <>
          <div className="vt-sl">Líneas de proveedor asociadas a este producto</div>
          {det.asociaciones.length === 0
            ? <p style={{ opacity: 0.7 }}>Ninguna línea de factura apunta a este producto hoy.</p>
            : det.asociaciones.map(a => (
              <AsociacionCard key={a.id} a={a} p={p} det={det} puedeCambiar={puedeCambiar} cuentas={cuentas}
                productos={productos.filter(x => x.location_id === a.location_id)} onListo={listo} />
            ))}
          {reasignar && p.activo && <PasarAOtro p={p} catalogo={catalogo} onListo={listo} />}
          <Historial p={p} catalogo={catalogo} reasignar={reasignar} vuelta={vuelta} onListo={listo} />
          <div className="vt-sl">Últimas compras</div>
          {det.compras.length === 0 ? <p style={{ opacity: 0.7 }}>Sin compras registradas.</p> : (
            <div className="vt-tbl-wrap"><table className="vt-tbl" aria-label="Últimas compras del producto">
              <thead><tr><th>Fecha</th><th>Proveedor</th><th className="r">Factura</th><th className="r">Cantidad</th><th className="r">Costo c/u</th><th>Estado</th></tr></thead>
              <tbody>{det.compras.map(c => (
                <tr key={c.id} data-compra={c.id} style={c.estado === 'reemplazado' ? { opacity: 0.5, textDecoration: vistaCompra(c).tachada ? 'line-through' : undefined } : undefined}>
                  <td>{c.fecha}</td>
                  <td style={ENVUELVE}>{c.proveedor_nombre ?? c.proveedor}{c.origen === 'foto' ? ' · foto' : ''}
                    {vistaCompra(c).etiqueta && <> · <strong>{vistaCompra(c).etiqueta}</strong></>}
                    {vistaCompra(c).nota && <div data-anulada style={{ fontSize: '0.72rem' }}>{vistaCompra(c).nota}</div>}</td>
                  <td className="r">{c.cantidad_original ?? '—'} {c.unidad_original ?? ''} × {fx(c.factor_usado)}</td>
                  <td className="r">{fx(c.cantidad)} {nUnidad(p.unidad)}</td>
                  <td className="r">{costoTexto(c.costo_crc)}</td>
                  <td>{ESTADO_TEXTO[c.estado] ?? c.estado}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </>
      )}
    </div>
  )
}

// ── 27-dic: el costo a mano y «Desactivar» (estaban en el catálogo repetido del pie de «Líneas y costos») ────────────
function CostoYEstado({ p, costoAMano, puedeActivar, onListo }: { p: CostoProducto; costoAMano: boolean; puedeActivar: boolean; onListo: (texto: string) => void }) {
  const [valor, setValor] = useState('')
  const [duda, setDuda] = useState<DudaMiles | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const errDe = (v: string) => (v ? errorDeNumeros([{ nombre: `Costo de ${p.nombre}`, valor: v, mayorQue: 0, max: TOPE_COSTO_CRC }]) : null)
  const err = errDe(valor)
  async function correr(accion: () => Promise<{ ok: boolean; error?: string }>, listo: string) {
    setOcupado(true); setError(null)
    const r = await accion()
    setOcupado(false)
    if (!r.ok) { setError(r.error ?? 'No se pudo guardar.'); return }
    setValor('')
    onListo(listo)
  }
  const guardar = (v: string) => {
    const d = dudaDeMiles(v)
    if (d) { setDuda(d); return }
    setDuda(null)
    if (!v || errDe(v)) return
    void correr(() => costoManual(p.id, numeroDe(v)), `Listo: costo a mano de ${p.nombre}.`)
  }
  if (!costoAMano && !puedeActivar) return null
  return (
    <div data-bloque="costo-y-estado" style={{ fontSize: '0.85rem', margin: '0.25rem 0 0.5rem' }}>
      <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', flexWrap: 'wrap' }}>
        {costoAMano && (
          <>
            <label>Costo a mano{' '}
              <input aria-label={`Costo a mano de ${p.nombre}`} type="text" inputMode="decimal" size={7} disabled={ocupado}
                placeholder={p.costo_manual !== null ? String(p.costo_manual) : '₡ sin IVA'} value={valor}
                onChange={e => { setValor(e.target.value); setDuda(null) }} /></label>
            <button className="tips-btn-ghost" disabled={ocupado || !valor || !!err || !!duda} onClick={() => guardar(valor)}>Guardar costo</button>
            {p.costo_manual !== null && (
              <button className="tips-btn-ghost" disabled={ocupado} onClick={() => void correr(() => costoManual(p.id, null), `Listo: se quitó el costo a mano de ${p.nombre}.`)}>Quitar costo a mano</button>
            )}
          </>
        )}
        {puedeActivar && (
          <button className="tips-btn-ghost" disabled={ocupado}
            onClick={() => void correr(() => activarProducto(p.id, !p.activo), p.activo ? `${p.nombre} quedó inactivo (no se borra).` : `${p.nombre} volvió a estar activo.`)}>
            {p.activo ? 'Desactivar' : 'Activar'}</button>
        )}
      </div>
      {duda && <PreguntaMiles nombre={`Costo de ${p.nombre}`} d={duda} ocupado={ocupado} onElegir={t => { setValor(t); guardar(t) }} />}
      {err && <div style={{ color: 'var(--c-laca)', fontSize: '0.75rem' }}>{err}</div>}
      {error && <div className="tips-error" style={{ marginTop: '0.3rem' }}><span>{error}</span></div>}
    </div>
  )
}

// ── Una asociación con «Cambiar» ────────────────────────────────────────────────────────────────────────────────
function AsociacionCard({ a, p, det, puedeCambiar, productos, cuentas, onListo }: {
  a: Asociacion; p: CostoProducto; det: DetalleProducto; puedeCambiar: boolean; productos: ProductoCat[]; cuentas: CuentaPl[]
  onListo: (texto: string) => void
}) {
  const [editando, setEditando] = useState(false)
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const linea = lineaDeRegla(a)
  const detalle = a.detalle_norm ?? a.codigo_comercial ?? a.llave
  const proveedor = det.nombreProveedor.get(a.proveedor) ?? a.proveedor
  const n = det.comprasPorRegla.get(a.id) ?? 0
  // la línea vista como un renglón de factura: lo que necesita el editor (factor sugerido por la unidad de la llave)
  const r: RenglonFe = {
    location_id: a.location_id, proveedor: a.proveedor, numero_linea: 0, codigo: a.codigo_comercial, cabys: a.cabys, detalle: a.detalle_norm,
    unidad: a.unidad, unidad_comercial: null, cantidad: null, precio_unitario: null, descuento: null, subtotal: null, monto_total: null,
    impuesto_tarifa: null, impuesto_monto: null, total_linea: null, unidad_llave: a.unidad, llave: a.llave,
    grupo: claveGrupo(a.location_id, a.proveedor, a.llave), pendiente: true,
  }
  // ronda 2: «Cambiar» arranca SIEMPRE con el factor vigente; si la descripción dice otro («cerveza 330ml 1x24» en × 1),
  // se ofrece «Leído: …; ¿usarlo?» (un clic no recalcula todas las compras sin querer)
  const inicial: Propuesta = { tipo: 'producto', producto_id: a.producto_id, factor: a.factor, origen: 'manual' }
  const leida = factorPara(r, p.unidad, { ultimo: p.ultimo, tipoCambio: null })
  const [prop, setProp] = useState<Propuesta>(inicial)
  const [vueltaEditor, setVueltaEditor] = useState(0)
  const ofrecerLeida = leida.factor !== null && !!leida.leido?.texto && leida.factor !== a.factor
    && prop.tipo === 'producto' && prop.producto_id === a.producto_id && prop.factor !== leida.factor
  const igual = prop.tipo === 'producto' && prop.producto_id === a.producto_id && prop.factor === a.factor
  const completo = propuestaCompleta(prop) && !igual
  // ronda 2: un cambio NUEVO cuyo factor contradice la medida de la descripción avisa (no bloquea; lo guardado no se toca)
  const dudaFactor = editando && !igual ? aConfirmarPorFactor(r, prop, id => productos.find(x => x.id === id)?.unidad) : null
  // pieza 2: a OTRO artículo existente, la guarda de presentación (elección a mano)
  const guarda = editando && prop.tipo === 'producto' && prop.producto_id && prop.producto_id !== a.producto_id
    ? guardaDeLinea('a_mano', r, productos.find(x => x.id === prop.producto_id), prop.factor) : null

  async function guardar() {
    if (!linea || !completo) return
    let destino: Destino
    let item: ItemAceptar
    const base = { grupo: r.grupo, numero_linea: 0, linea }
    if (prop.tipo === 'producto') {
      destino = { tipo: 'producto', nombre: productos.find(x => x.id === prop.producto_id)?.nombre ?? 'producto', factor: prop.factor as number }
      item = { ...base, decision: { tipo: 'producto', producto_id: prop.producto_id, factor: prop.factor as number } }
    } else if (prop.tipo === 'nuevo') {
      destino = { tipo: 'nuevo', nuevo: prop.nuevo, factor: prop.factor as number }
      item = { ...base, decision: { tipo: 'nuevo', nuevo: prop.nuevo, factor: prop.factor as number } }
    } else if (prop.tipo === 'cuenta') {
      destino = { tipo: 'cuenta', nombre: cuentas.find(c => c.id === prop.cuenta)?.nombre ?? prop.cuenta }
      item = { ...base, decision: { tipo: 'cuenta', cuenta: prop.cuenta } }
    } else return
    if (!window.confirm(textoConfirmacion(n, { nombre: p.nombre, factor: a.factor }, destino))) return
    setOcupado(true); setError(null)
    const res = await aceptarEnFila([item], { crearProducto, resolverLinea })
    setOcupado(false)
    if (res.frenoEn) {
      setError(res.frenoEn.error)
      if (res.creados > 0) onListo('Se creó el producto nuevo pero no se pudo reasociar la línea: probá de nuevo eligiéndolo del catálogo.')
      return
    }
    setEditando(false)
    onListo(`Listo: «${detalle}» quedó reasociada; la asociación vieja quedó reemplazada y el costo se recalculó.`)
  }

  return (
    <div data-asociacion={a.id} className="cd-prov-card" style={{ padding: '0.5rem 0.75rem', marginBottom: '0.5rem', fontSize: '0.85rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
        <span style={ENVUELVE}>
          <strong>{proveedor}</strong> · «{detalle}»{a.codigo_comercial ? ` · código ${a.codigo_comercial}` : ''} · 1 «{a.unidad}» = {fx(a.factor)} {nUnidad(p.unidad)}
        </span>
        {puedeCambiar && linea && (
          <button className="tips-btn-ghost" disabled={ocupado} onClick={() => { setEditando(e => !e); setProp(inicial); setError(null) }}>
            {editando ? 'Cancelar' : 'Cambiar'}
          </button>
        )}
      </div>
      <div style={{ color: 'var(--c-gris)', fontSize: '0.8rem' }}>
        desde {a.creado_en.slice(0, 10)} · la asoció: {a.creado_rol} · {n === 1 ? '1 compra cuenta' : `${n} compras cuentan`} con esta asociación
      </div>
      {puedeCambiar && !linea && (
        <div style={{ color: 'var(--c-laca)', fontSize: '0.8rem' }}>Esta asociación no se puede cambiar desde acá (la llave guardada no se reproduce): avisale al equipo técnico.</div>
      )}
      {editando && (
        <div data-bloque="cambiar-asociacion">
          {ofrecerLeida && (
            <div data-bloque="leido-sugerencia" style={{ fontSize: '0.8rem', marginTop: '0.4rem' }}>
              Leído de la descripción: {leida.leido?.texto}; ¿usarlo?{' '}
              <button className="tips-btn-ghost" onClick={() => {
                setProp({ ...inicial, factor: leida.factor, leidoDelNombre: true, ...(leida.leido ? { leido: leida.leido } : {}) })
                setVueltaEditor(v => v + 1)   // el cuadro del factor se rearma con el leído
              }}>Usarlo</button>
            </div>
          )}
          <Editor key={vueltaEditor} r={r} p={prop} productos={productos} cuentas={cuentas} onPropuesta={setProp} etiqueta={`la asociación de ${detalle}`} />
          {dudaFactor && <div data-bloque="factor-descripcion" style={{ fontSize: '0.8rem', marginTop: '0.4rem', color: 'var(--c-laca)' }}>A confirmar: {dudaFactor}. Revisalo antes de guardar.</div>}
          {guarda?.fueraDeLote ? (
            <AvisoGuarda guarda={guarda} ocupado={ocupado} textoEsOtro="Elegir otro artículo"
              onEsOtro={() => {
                setProp({ tipo: 'producto', producto_id: '', factor: null, origen: 'manual' }); setVueltaEditor(v => v + 1)
                // ronda 2: el foco va a la elección del artículo
                requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-asociacion="${a.id}"] [data-bloque="cambiar-asociacion"] select`)?.focus())
              }}
              onAsociarIgual={completo ? () => void guardar() : null} />
          ) : (
            <button className="tips-btn" style={{ marginTop: '0.4rem' }} disabled={ocupado || !completo} onClick={() => void guardar()}>
              {ocupado ? 'Guardando…' : 'Guardar cambio'}
            </button>
          )}
          {igual && <span style={{ fontSize: '0.8rem', color: 'var(--c-gris)', marginLeft: '0.5rem' }}>Elegí otro producto, otro factor o una cuenta.</span>}
        </div>
      )}
      {error && <div className="tips-error" style={{ marginTop: '0.4rem' }}><span>{error}</span></div>}
    </div>
  )
}

// ── Mig 229: editar nombre, área, categoría e inventariable (owner y contador) ─────────────────────────────────────
function EditarArticulo({ p, catalogo, onListo }: { p: CostoProducto; catalogo: CostoProducto[]; onListo: (texto: string) => void }) {
  const [abierto, setAbierto] = useState(false)
  const [actual, setActual] = useState<DatosEditables | null>(null)
  const [form, setForm] = useState<DatosEditables | null>(null)
  const [nota, setNota] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const otros = useMemo(() => catalogo.filter(x => x.location_id === p.location_id && x.id !== p.id).map(x => x.nombre), [catalogo, p])
  const calc = actual && form ? cambiosDeEdicion(actual, form, otros) : null

  async function abrir() {
    setAbierto(true); setError(null); setOcupado(true)
    const r = await getEditable(p.id)
    setOcupado(false)
    if (!r.ok) { setError(r.error); return }
    setActual(r.data); setForm(r.data)
  }
  async function guardar() {
    if (!calc || !calc.hay || calc.error) return
    setOcupado(true); setError(null)
    const r = await editarProducto(p.id, calc.cambios, nota)
    setOcupado(false)
    if (!r.ok) { setError(r.error); return }
    setAbierto(false)
    onListo(`Listo: «${calc.cambios.nombre ?? actual?.nombre ?? p.nombre}» quedó guardado (queda anotado quién lo cambió).`)
  }

  if (!abierto) {
    return (
      <div data-bloque="editar-articulo" style={{ margin: '0.25rem 0' }}>
        <button className="tips-btn-ghost" onClick={() => void abrir()}>Editar artículo…</button>
      </div>
    )
  }
  return (
    <div data-bloque="editar-articulo" className="cd-prov-card" style={{ padding: '0.5rem 0.75rem', margin: '0.25rem 0 0.5rem', fontSize: '0.85rem' }}>
      <div className="vt-sl">Editar artículo</div>
      {!form ? <div style={{ opacity: 0.6 }}>{ocupado ? 'Cargando…' : ''}</div> : (
        <>
          <label style={{ display: 'block' }}>Nombre{' '}
            <input aria-label="Nombre del artículo" type="text" maxLength={120} value={form.nombre} disabled={ocupado}
              onChange={e => setForm({ ...form, nombre: e.target.value })} />
          </label>
          <label>Área{' '}
            <select aria-label="Área del artículo" value={form.area} disabled={ocupado} onChange={e => setForm({ ...form, area: e.target.value })}>
              {AREAS.map(a => <option key={a} value={a}>{AREA_TEXTO[a]}</option>)}
            </select>
          </label>{' '}
          <label>Categoría{' '}
            <select aria-label="Categoría del artículo" value={form.categoria} disabled={ocupado} onChange={e => setForm({ ...form, categoria: e.target.value })}>
              {CATEGORIAS.map(c => <option key={c} value={c}>{CATEGORIA_TEXTO[c]}</option>)}
            </select>
          </label>
          <label style={{ display: 'block' }}>
            <input type="checkbox" aria-label="Se cuenta en el inventario" checked={form.inventariable} disabled={ocupado}
              onChange={e => setForm({ ...form, inventariable: e.target.checked })} /> Se cuenta en el inventario físico
          </label>
          <label style={{ display: 'block' }}>Nota (opcional){' '}
            <input aria-label="Nota de la edición" type="text" maxLength={500} value={nota} disabled={ocupado} onChange={e => setNota(e.target.value)} />
          </label>
          <div style={{ color: 'var(--c-gris)', fontSize: '0.8rem' }}>
            La unidad y la cuenta del P&amp;L no se cambian acá. Para un duplicado, usá «Fusionar con otro artículo…».
          </div>
          {calc?.error && <div data-bloque="error-edicion" style={{ color: 'var(--c-laca)' }}>{calc.error}</div>}
          <button className="tips-btn" style={{ marginTop: '0.3rem' }} disabled={ocupado || !calc?.hay || !!calc?.error} onClick={() => void guardar()}>
            {ocupado ? 'Guardando…' : 'Guardar'}
          </button>{' '}
        </>
      )}
      <button className="tips-btn-ghost" disabled={ocupado} onClick={() => { setAbierto(false); setError(null) }}>Cancelar</button>
      {error && <div className="tips-error" style={{ marginTop: '0.3rem' }}><span>{error}</span></div>}
    </div>
  )
}

// ── Mig 304: contarlo en Barra y en Cocina (solo owner; la base lo vuelve a exigir) ────────────────────────────────────
function SeCuentaEnLasDos({ p, vuelta, onListo }: { p: CostoProducto; vuelta: number; onListo: (texto: string) => void }) {
  const [leido, setLeido] = useState<{ c: Compartido | null } | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let vivo = true
    void compartidosLeer(p.location_id).then(lista => {
      if (!vivo) return
      if (lista.ok) { setLeido({ c: lista.data.find(x => x.productoId === p.id) ?? null }); setError(null) } else { setLeido(null); setError(lista.error) }
    })
    return () => { vivo = false }
  }, [p.id, p.location_id, vuelta])
  const marcado = leido?.c?.marcado === true
  const freno = leido ? frenoCompartir(p, leido.c) : null

  async function cambiar() {
    setOcupado(true); setError(null)
    const r = await compartirProducto(p.location_id, p.id, !marcado)
    setOcupado(false)
    if (!r.ok) { setError(r.error); return }
    onListo(marcado ? `Listo: «${p.nombre}» vuelve a contarse en una sola área.`
      : `Listo: «${p.nombre}» se puede contar en Barra y en Cocina. Falta ponerlo en un lugar de cada área, en «Lugares».`)
  }

  return (
    <div data-bloque="se-cuenta-en-las-dos" style={{ fontSize: '0.85rem', margin: '0.25rem 0 0.5rem', maxWidth: 640 }}>
      <label style={{ display: 'inline-flex', gap: '0.5rem', alignItems: 'center', minHeight: 44 }}>
        <input type="checkbox" role="switch" checked={marcado} disabled={!leido || !!freno || ocupado}
          aria-describedby={`compartir-${p.id}`} onChange={() => void cambiar()} />
        <strong>Se cuenta en Barra y en Cocina</strong>
      </label>
      <div id={`compartir-${p.id}`} style={{ color: 'var(--c-gris)', fontSize: '0.8rem' }}>
        {TEXTO_COMPARTIR}
        {freno && <div data-freno-compartir style={{ color: 'var(--c-laca)' }}>{freno}</div>}
      </div>
      {error && <div className="tips-error" style={{ marginTop: '0.3rem' }}><span>{error}</span></div>}
    </div>
  )
}

// ── Mig 224: pasar este artículo a otro y desactivarlo ──────────────────────────────────────────────────────────────
function PasarAOtro({ p, catalogo, onListo }: { p: CostoProducto; catalogo: CostoProducto[]; onListo: (texto: string) => void }) {
  const [abierto, setAbierto] = useState(false)
  const [destino, setDestino] = useState('')
  const [vista, setVista] = useState<VistaReasignar | null>(null)
  const [nota, setNota] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // D-291-4: con contenidos distintos, «Pasar y desactivar» abre un segundo toque que pide la nota
  const [segundo, setSegundo] = useState(false)
  const opciones = useMemo(() => destinosPosibles(p, catalogo), [p, catalogo])
  const nombreDestino = opciones.find(x => x.id === destino)?.nombre ?? ''
  const distinto = vista?.contenidoDistinto === true

  async function ver(id: string) {
    setDestino(id); setVista(null); setError(null); setSegundo(false)
    if (!id) return
    setOcupado(true)
    const r = await verReasignar(p.id, id)
    setOcupado(false)
    if (r.ok) setVista(r.data); else setError(r.error)
  }
  async function aplicar(confirmarContenido: boolean) {
    if (!vista || !destino) return
    if (distinto && !confirmarContenido) { setSegundo(true); return }
    if (confirmarContenido && !notaContenidoValida(nota)) return
    if (!window.confirm(textoReasignar(p.nombre, nombreDestino, vista))) return
    setOcupado(true); setError(null)
    const r = await reasignarProducto(p.id, destino, nota, confirmarContenido)
    setOcupado(false)
    if (!r.ok) { setError(r.error); return }
    const conf = Number(r.data.a_confirmar ?? 0)
    const lejos = r.data.lejos_x3 === true
    onListo(`Listo: «${p.nombre}» se fusionó con «${nombreDestino}» y quedó inactivo.`
      + `${lejos ? ' Los costos de los dos se alejaban más de 3 veces.' : ''}`
      + `${conf > 0 ? ` ${conf} compra(s) quedaron «a confirmar» en «${nombreDestino}».` : ''}`)
  }

  return (
    <div data-bloque="pasar-a-otro" style={{ margin: '0.75rem 0' }}>
      {!abierto ? (
        <button className="tips-btn-ghost" onClick={() => setAbierto(true)}>Fusionar con otro artículo…</button>
      ) : (
        <div className="cd-prov-card" style={{ padding: '0.5rem 0.75rem', fontSize: '0.85rem' }}>
          <div className="vt-sl">Fusionar con otro artículo</div>
          <p style={{ margin: '0.25rem 0', color: 'var(--c-gris)' }}>
            Para un duplicado (por ejemplo, uno con el código del proveedor en el nombre) o un artículo mal creado: sus asociaciones
            pasan al que queda con el mismo factor, sus compras se recalculan ahí y este queda inactivo (no se borra; se puede deshacer).
            Solo artículos activos del mismo local y la misma unidad ({p.unidad}).
          </p>
          {opciones.length === 0 ? <p style={{ opacity: 0.7 }}>No hay otro artículo activo de este local con la misma unidad.</p> : (
            <label>Fusionar con{' '}
              <select aria-label="Artículo de destino" value={destino} disabled={ocupado} onChange={e => void ver(e.target.value)}>
                <option value="">Elegí el artículo que queda…</option>
                {opciones.map(o => <option key={o.id} value={o.id}>{o.nombre}</option>)}
              </select>
            </label>
          )}
          {vista && (
            <div data-bloque="vista-reasignar" style={{ marginTop: '0.4rem', color: vista.lejosX3 ? 'var(--c-laca)' : undefined }}>
              {textoReasignar(p.nombre, nombreDestino, vista)}
            </div>
          )}
          {vista?.freno && (
            <div data-bloque="freno-fusion" style={{ marginTop: '0.4rem', color: 'var(--c-laca)' }}>
              No se puede fusionar «{p.nombre}»: {vista.freno}.
            </div>
          )}
          {vista && !vista.freno && (
            <div style={{ marginTop: '0.4rem' }}>
              <label>{distinto ? 'Por qué se pasa igual (obligatorio)' : 'Nota (opcional)'}{' '}
                <input aria-label="Nota de la reasignación" type="text" maxLength={500} value={nota} onChange={e => setNota(e.target.value)} />
              </label>{' '}
              {!segundo && (
                <button className="tips-btn" disabled={ocupado} onClick={() => void aplicar(false)}>{ocupado ? 'Fusionando…' : 'Fusionar y desactivar'}</button>
              )}
            </div>
          )}
          {vista && !vista.freno && segundo && vista.contenidoOrigen && vista.contenidoDestino && (
            <div data-bloque="confirmar-contenido" style={{ marginTop: '0.4rem', color: 'var(--c-laca)' }}>
              <div>
                «{p.nombre}» trae {textoContenido(vista.contenidoOrigen)} y «{nombreDestino}» trae {textoContenido(vista.contenidoDestino)}.
                {' '}¿Seguro que es el mismo artículo? Escribí arriba por qué se pasa igual (de 3 a 500 caracteres); queda anotado.
              </div>
              <button className="tips-btn" style={{ marginTop: '0.3rem' }} disabled={ocupado || !notaContenidoValida(nota)}
                onClick={() => void aplicar(true)}>{ocupado ? 'Fusionando…' : 'Sí, fusionar igual'}</button>{' '}
              <button className="tips-btn-ghost" disabled={ocupado} onClick={() => setSegundo(false)}>No</button>
            </div>
          )}
          <button className="tips-btn-ghost" style={{ marginTop: '0.4rem' }} disabled={ocupado}
            onClick={() => { setAbierto(false); setDestino(''); setVista(null); setError(null); setSegundo(false) }}>Cancelar</button>
          {error && <div className="tips-error" style={{ marginTop: '0.4rem' }}><span>{error}</span></div>}
        </div>
      )}
    </div>
  )
}

// ── Mig 224: historial de reasignaciones del artículo, con «Deshacer» ────────────────────────────────────────────
function Historial({ p, catalogo, reasignar, vuelta, onListo }: {
  p: CostoProducto; catalogo: CostoProducto[]; reasignar: boolean; vuelta: number; onListo: (texto: string) => void
}) {
  const [filas, setFilas] = useState<Reasignacion[]>([])
  const [nota, setNota] = useState<Record<string, string>>({})
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let vivo = true
    void getReasignaciones(p.id).then(r => { if (vivo && r.ok) setFilas(r.data) })
    return () => { vivo = false }
  }, [p.id, vuelta])
  if (filas.length === 0) return null
  const nombre = (id: string) => catalogo.find(x => x.id === id)?.nombre ?? 'otro artículo'

  async function deshacer(r: Reasignacion) {
    const t = nota[r.id] ?? ''
    if (!notaDeshacerValida(t)) return
    if (!window.confirm(`Se deshace: las asociaciones vuelven a «${nombre(r.origen_id)}» y sus compras quedan como estaban. ¿Seguir?`)) return
    setOcupado(true); setError(null)
    const res = await deshacerReasignacion(r.id, t)
    setOcupado(false)
    if (!res.ok) { setError(res.error); return }
    onListo(`Listo: se deshizo; «${nombre(r.origen_id)}» volvió a como estaba.`)
  }

  return (
    <div data-bloque="historial-reasignaciones" style={{ margin: '0.5rem 0', fontSize: '0.85rem' }}>
      <div className="vt-sl">Pasado a otro artículo</div>
      {filas.map(r => (
        <div key={r.id} data-reasignacion={r.id} style={{ marginBottom: '0.4rem' }}>
          {r.origen_id === p.id ? `Pasó a «${nombre(r.destino_id)}»` : `Recibió de «${nombre(r.origen_id)}»`}
          {' '}· {dateCR(r.en)} · {r.rol} · {r.reglas === 1 ? '1 asociación' : `${r.reglas} asociaciones`}
          {r.nota ? ` · ${r.nota}` : ''}
          {!r.vigente && <strong> · deshecho {dateCR(r.deshecho_en)}</strong>}
          {reasignar && r.vigente && (
            <span style={{ marginLeft: '0.5rem' }}>
              <input aria-label={`Por qué se deshace ${r.id}`} type="text" placeholder="Por qué se deshace" maxLength={500} size={18}
                value={nota[r.id] ?? ''} onChange={e => setNota({ ...nota, [r.id]: e.target.value })} />{' '}
              <button className="tips-btn-ghost" disabled={ocupado || !notaDeshacerValida(nota[r.id] ?? '')} onClick={() => void deshacer(r)}>Deshacer</button>
            </span>
          )}
        </div>
      ))}
      {error && <div className="tips-error"><span>{error}</span></div>}
    </div>
  )
}

// ── Pieza 4: el contenido del artículo en la ficha (owner y contador lo cambian; el resto lo ve) ────────────────────
function ContenidoFicha({ p, corrige, pendiente, onListo }: {
  p: CostoProducto; corrige: boolean; pendiente: boolean | null; onListo: (texto: string) => void
}) {
  const [editando, setEditando] = useState(false)
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fija = baseDeUnidad(p.unidad)
  const texto = fija ? `${textoUnaUnidad(p.unidad, fija.base, fija.contenido)} (fijo)`
    : p.unidad_base && p.contenido_base ? textoUnaUnidad(p.unidad, p.unidad_base, p.contenido_base)
      : !p.activo ? 'sin contenido' : pendiente === null ? 'sin comprobar (no se pudo cargar lo pendiente)' : pendiente ? 'sin contenido' : 'no va en recetas'
  const tiene = !fija && (!!p.unidad_base || (pendiente === false && p.activo))
  // sin comprobar y sin contenido cargado: no se ofrece ninguna acción basada en ese dato
  const sinComprobar = pendiente === null && !p.unidad_base

  async function guardar(g: Pick<Guardar, 'base' | 'contenido' | 'origen'>, listo: string) {
    setOcupado(true); setError(null)
    const r = await guardarContenido(p.id, g.base, g.contenido, g.origen, null)
    setOcupado(false)
    if (!r.ok) { setError(r.error); return }
    setEditando(false)
    onListo(listo)
  }

  return (
    <div data-bloque="contenido-ficha" style={{ fontSize: '0.85rem', margin: '0.25rem 0 0.5rem' }}>
      Contenido: <strong data-contenido>{texto}</strong>
      {corrige && !fija && p.activo && !editando && !sinComprobar && (
        <>
          {' '}<button className="tips-btn-ghost" disabled={ocupado} onClick={() => setEditando(true)}>{tiene ? 'Cambiar contenido' : 'Completar contenido'}</button>
          {pendiente && (
            <>{' '}<button className="tips-btn-ghost" disabled={ocupado}
              onClick={() => void guardar({ base: null, contenido: null, origen: 'no_aplica' }, `Listo: «${p.nombre}» no va en recetas.`)}>No va en recetas</button></>
          )}
          {tiene && (
            <>{' '}<button className="tips-btn-ghost" disabled={ocupado} onClick={() => {
              if (!window.confirm(`¿Quitar el contenido de «${p.nombre}»? Vuelve a la lista «Completar contenido»; queda registrado.`)) return
              void guardar({ base: null, contenido: null, origen: null }, `Listo: «${p.nombre}» quedó sin contenido.`)
            }}>Quitar</button></>
          )}
        </>
      )}
      {editando && (
        <EditorOtro articulo={p} ocupado={ocupado} onCancelar={() => setEditando(false)}
          onListo={g => void guardar(g, `Listo: el contenido de «${p.nombre}» quedó guardado.`)} />
      )}
      {error && <div className="tips-error" style={{ marginTop: '0.3rem' }}><span>{error}</span></div>}
    </div>
  )
}
