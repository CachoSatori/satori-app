/**
 * InvLineasCostos — Compras F3-mín (mig 208): línea del proveedor → producto (con factor) o → cuenta, y costos.
 * Owner, contador y manager (su local; también ve costos de su local, §12.1). Spec: SPEC-compras-stock-costos §6, §6.7, §7.4.
 *
 *  · Avisos de precio: suba o baja > 8 % contra las 3 compras anteriores, ordenados por plata (impacto del mes).
 *    «Visto» o «Copiar texto para el proveedor» (la app nunca envía, principio 6).
 *  · Factor a confirmar: compras que se alejan más de 3× del último costo; no cuentan hasta que alguien las confirme.
 *  · Mig 214 (D6): «Por factura» trae solo lo de desde el corte FE; lo anterior va aparte, plegado y solo para ver.
 *  · v2 Fase 0 (SPEC-lineas-y-costos-v2, D1–D5 del 30-nov): las líneas sin asociar se ven POR FACTURA, con el
 *    comprobante dibujado al lado, la sugerencia ya puesta y «Aceptar las N sugeridas» (InvPorFactura). Una decisión
 *    sigue resolviendo todas las líneas iguales (proveedor + código + unidad), también las pasadas.
 *  · Compras leídas de foto (D4/D5; la 209 ya está en main): solo las de proveedores que NO emiten FE («recibo sin FE»),
 *    de los últimos 45 días (lo anterior detrás de «Ver anteriores»). Las «falta FE» no se ofrecen: su costo sale de la FE.
 *  · Catálogo con costo: referencia = promedio de 90 días sin IVA, el último al lado; «sin precio» se marca (nunca ₡0).
 *    Owner y contador pueden cargar un costo a mano.
 *  · «Productos» (InvProductos, sin migración): catálogo con buscador; al abrir uno, sus asociaciones vigentes y
 *    últimas compras, y «Cambiar» para corregir una asociación ya aceptada (inv_linea_resolver la reemplaza).
 *  · AUD-262: «1.250» escrito a mano (Cantidad, Costo, Factor, TC, Costo a mano) no se guarda sin elegir miles o decimal
 *    (`dudaDeMiles`, R40); topes de costo y cantidad en `errorDeNumeros`.
 *  · Contenido por unidad, pieza 2: la línea de foto elegida a un artículo pasa por la guarda única (punto «foto»).
 *  · Mig 242: «Factor solo para esta compra» en «Compras a confirmar» (un bulto distinto al habitual: esa compra cuenta con
 *    otro factor y la regla sigue igual) y «Es producto, está bien» en «Servicios asociados a un producto» (sale de la lista,
 *    sin pasar a cuenta). Las dos dejan rastro en la base (quién, cuándo).
 *  · Mig 262: las líneas de foto van JUNTAS por proveedor, con «Todo lo de este proveedor va a…» (una cuenta de gasto o
 *    «No es compra» para planilla): con una confirmación que dice cuántas líneas, resuelve todas las pendientes de ese
 *    proveedor y las que lleguen después (la pantalla aplica las reglas al cargar). «Proveedores que no son inventario»
 *    lista las reglas con «Deshacer» (las líneas vuelven a la lista). Rastro en la base (quién, cuándo, regla).
 *  · Pieza 4 (mig 222): franja «Completar contenido · faltan N» (owner, contador; manager su local) que abre la lista en el
 *    mismo lugar (InvCompletarContenido, sin pestaña nueva). El catálogo que usan las guardas lleva la base y el contenido
 *    de `inv_costos` (`conContenido`): la guarda compara contra el contenido real, no contra el nombre.
 * Nada de esta pantalla toca la Caja, la Bandeja ni las facturas.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  activarProducto, aplicarReglasFoto, avisoVisto, confirmarFoto, crearReglaFoto, quitarReglaFoto, confirmarMovimiento, costoManual, descartarMovimiento, factorSoloCompra, getAvisosPrecio, getCola,
  getContenidoPendientes, getCostos, resolverLinea, servicioProductoRevisado, sincronizarCompras,
} from '../../shared/api/invCompras'
import { sincronizarLlegadas } from '../../shared/api/invLlegadas'
import { aplicarCambio, puedeCompletar, puedeCorregir, type CambioContenido, type Pendientes } from '../../shared/fe/completarContenido'
import InvCompletarContenido from './InvCompletarContenido'
import { getLocalesCorreo } from '../../shared/api/locales'
import {
  CATEGORIA_TEXTO, conContenido, costoTexto, textoAvisoProveedor, UNIDAD_TEXTO,
  type AConfirmar, type AvisoPrecio, type AvisoReglaFoto, type Cola, type CostoProducto, type CuentaPl, type FotoCola, type ProductoCat,
  type ReglaFoto, type ServicioAProducto,
} from '../../shared/fe/costos'
import { cuentasDeGasto, DIAS_FOTOS, fotosDeCostos } from '../../shared/fe/porFactura'
import { agruparFotos, lineasDelProveedor, NO_COMPRA, TEXTO_NO_COMPRA, textoConfirmar, textoRegla } from '../../shared/fe/reglaFoto'
import { factorUnidad } from '../../shared/fe/sugerencias'
import InvPorFactura from './InvPorFactura'
import InvProductos from './InvProductos'
import PreguntaMiles from './PreguntaMiles'
import AvisoGuarda from './AvisoGuarda'
import { useAngosto } from './useAngosto'
import { guardaDeLinea } from '../../shared/fe/guardaIngesta'
import { dudaDeMiles, errorDeNumeros, numeroDe, type DudaMiles } from '../../shared/cuadrosNumericos'
import { fi, todayCR } from '../../shared/utils'

const COSTO_A_MANO = ['owner', 'contador']

// AUD-262: topes de los cuadros que se escriben a mano (el factor ya tenía 100 000). Un costo por unidad de compra de
// inventario (caja, kilo, botella) no llega a ₡2 000 000; en otra moneda (USD/EUR), a 5000. Cantidad: 100 000 (ronda 2,
// verificador sobre prod, 1-dic, solo agregados: el máximo de una línea legítima es ~35 000 en factura y ~20 500 en
// foto, con percentil 99 de 50 y 130; 10 000 frenaba compras reales). Tipo de cambio: colones por USD/EUR, hasta 2000.
// Más que eso es un cero de más: se avisa nombrando el cuadro y no se guarda (R35).
const TOPE_COSTO_CRC = 2_000_000
const TOPE_COSTO_OTRA_MONEDA = 5_000
const TOPE_CANTIDAD = 100_000
const TOPE_TIPO_CAMBIO = 2_000
const TOPE_FACTOR = 100_000

// pieza 4: la lista de contenido nunca frena el resto de la pantalla (si falla, sin franja)
async function leerPendientes(): Promise<Awaited<ReturnType<typeof getContenidoPendientes>>> {
  try { return await getContenidoPendientes(null) } catch { return { ok: false, error: 'No se pudo leer la lista de contenido.' } }
}

const ENVUELVE = { minWidth: 0, overflowWrap: 'anywhere' as const }
const FUENTE: Record<string, string> = { promedio_90: 'promedio 90 d', ultimo: 'último (sin compras en 90 d)', manual: 'a mano' }
const nUnidad = (u: string | null | undefined) => (u && u in UNIDAD_TEXTO ? UNIDAD_TEXTO[u as keyof typeof UNIDAD_TEXTO] : (u ?? ''))

type Correr = (clave: string, accion: () => Promise<{ ok: boolean; error?: string }>, listo: string) => Promise<boolean>


export default function InvLineasCostos({ rol = '' }: { rol?: string }) {
  const [cola, setCola] = useState<Cola | null>(null)
  const [costos, setCostos] = useState<CostoProducto[]>([])
  const [avisos, setAvisos] = useState<AvisoPrecio[]>([])
  const [locales, setLocales] = useState<{ id: string; name: string }[]>([])
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [verAnteriores, setVerAnteriores] = useState(false)
  const [verHistorico, setVerHistorico] = useState(false)
  const [vista, setVista] = useState<'factura' | 'productos'>('factura')
  // pieza 4: la lista «Completar contenido» (null: el rol no la ve o la base no la pudo leer → sin franja)
  const [pendientes, setPendientes] = useState<Pendientes | null>(null)
  // ronda 2: la lista no se pudo leer → la franja lo dice («Reintentar») y la ficha no afirma nada del contenido vacío
  const [pendientesFallo, setPendientesFallo] = useState(false)
  const [verContenido, setVerContenido] = useState(false)
  const [abrirProducto, setAbrirProducto] = useState<string | null>(null)
  const completa = puedeCompletar(rol)

  const leer = useCallback(async (sincronizar: boolean) => {
    // aplicar lo aprendido a las facturas que llegaron (idempotente); si falla, igual se lee lo que hay
    const s = sincronizar ? await sincronizarCompras(null) : null
    // 262: las reglas por proveedor resuelven las fotos que llegaron (idempotente); si falla, igual se lee lo que hay
    const rf = sincronizar ? await aplicarReglasFoto(null) : null
    // 336: después de cargar las compras y a la par de las lecturas: ningún costo depende de cuándo llegó
    const [ll, c, k, a, l, pc] = await Promise.all([sincronizar ? sincronizarLlegadas(null) : Promise.resolve(null), getCola(null), getCostos(null), getAvisosPrecio(null, 8), getLocalesCorreo().catch(() => []),
      completa ? leerPendientes() : Promise.resolve(null)])
    return { s, rf, ll, c, k, a, l, pc }
  }, [completa])
  const aplicar = useCallback((r: Awaited<ReturnType<typeof leer>>) => {
    if (!r.c.ok) { setError(r.c.error); return }
    setError(null)
    setCola(r.c.data)
    if (r.k.ok) setCostos(r.k.data.productos)
    if (r.a.ok) setAvisos(r.a.data)
    setLocales(r.l.map(x => ({ id: x.id, name: x.name })))
    setPendientes(r.pc && r.pc.ok ? r.pc.data : null)
    setPendientesFallo(r.pc === null ? false : !r.pc.ok)
    if (r.s && !r.s.ok) setAviso(r.s.error)
    else if (r.rf && !r.rf.ok) setAviso(r.rf.error)
    else if (r.ll && !r.ll.ok) setAviso(r.ll.error)
  }, [])
  const cargar = useCallback((sincronizar = false) => { void leer(sincronizar).then(aplicar) }, [leer, aplicar])
  useEffect(() => {
    let vivo = true
    void leer(true).then(r => { if (vivo) aplicar(r) })
    return () => { vivo = false }
  }, [leer, aplicar])

  const correr: Correr = useCallback(async (clave, accion, listo) => {
    setOcupado(clave); setAviso(null)
    const r = await accion()
    setOcupado(null)
    setAviso(r.ok ? listo : (r as { error: string }).error)
    if (r.ok) cargar(false)
    return r.ok
  }, [cargar])

  // pieza 4: después de un toque en «Completar contenido», solo la lista y los costos (no toda la pantalla)
  // ronda 2: un toque cambia el ítem en el lugar (no se vuelve a bajar la lista entera); los costos sí se releen
  const cambioContenido = useCallback((c: CambioContenido) => {
    setPendientes(p => (p ? aplicarCambio(p, c) : p))
    void getCostos(null).then(k => { if (k.ok) setCostos(k.data.productos) })
  }, [])
  const reintentarPendientes = useCallback(() => {
    void leerPendientes().then(pc => {
      setPendientesFallo(!pc?.ok)
      setPendientes(pc?.ok ? pc.data : null)
    })
  }, [])

  // residual de 312/314: el catálogo de la cola con el contenido real de cada artículo (de inv_costos)
  const productos = useMemo(() => conContenido(cola?.productos ?? [], costos), [cola, costos])
  const sinContenido = useMemo(() => new Set((pendientes?.productos ?? []).map(p => p.id)), [pendientes])
  const locNombre = useMemo(() => new Map(locales.map(l => [l.id, l.name])), [locales])
  const ultimoDe = useMemo(() => new Map(costos.map(p => [p.id, p.ultimo])), [costos])

  if (!cola && !error) return <div style={{ padding: '2rem', textAlign: 'center', opacity: 0.5 }}>Cargando…</div>
  if (error) return <div className="tips-error" style={{ margin: '0.75rem 0' }}><span>{error}</span></div>
  if (!cola) return null

  const multilocal = new Set([...costos.map(p => p.location_id), ...cola.grupos.map(g => g.location_id), ...cola.productos.map(p => p.location_id)]).size > 1
  const sinPrecio = costos.filter(p => p.activo && p.sin_precio)
  const fotos = fotosDeCostos(cola.fotos, cola.hoy)
  const local = (id: string) => (multilocal ? ` · ${locNombre.get(id) ?? id}` : '')

  return (
    <div className="vt-section">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
        <div className="vt-sl" style={{ margin: 0 }}>🧮 Líneas y costos · factura → producto o cuenta</div>
        <button className="vt-range-btn" onClick={() => cargar(true)} disabled={!!ocupado}>Actualizar</button>
      </div>
      <p style={{ fontSize: '0.78rem', color: 'var(--c-gris)', margin: '0.4rem 0 0' }}>
        Costos sin IVA. Referencia = promedio de 90 días; el último va al lado. Nada de esta pantalla toca la Caja ni la Bandeja.
      </p>
      {aviso && <div className="tips-error" role="status" style={{ margin: '0.75rem 0' }}><span>{aviso}</span></div>}

      <div className="vt-kpi-grid" style={{ margin: '1rem 0' }}>
        <div className={`vt-kpi${avisos.length ? ' red' : ''}`}><div className="vt-kpi-label">Avisos de precio</div><div className="vt-kpi-val">{avisos.length}</div></div>
        <div className={`vt-kpi${sinPrecio.length ? ' red' : ''}`}><div className="vt-kpi-label">Productos sin precio</div><div className="vt-kpi-val">{sinPrecio.length}</div></div>
      </div>

      {/* ── Avisos de precio, por plata ── */}
      {avisos.length > 0 && (
        <div data-bloque="avisos-precio" style={{ border: '1px solid var(--c-laca-borde)', borderRadius: 8, padding: '0.75rem 1rem', margin: '0 0 1rem' }}>
          <div className="vt-sl" style={{ marginTop: 0 }}>↑ Cambios de precio (ordenados por impacto del mes)</div>
          {avisos.map(a => (
            <div key={a.movimiento_id} data-aviso={a.movimiento_id} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', fontSize: '0.85rem', marginBottom: '0.4rem' }}>
              <span style={ENVUELVE}>
                {a.sentido === 'suba' ? '↑' : '↓'} <strong>{a.producto ?? '—'}</strong> · {a.proveedor_nombre ?? a.proveedor ?? '—'}{local(a.location_id)}: {costoTexto(a.antes)} → {costoTexto(a.despues)} por {nUnidad(a.unidad)}
                {a.pct !== null ? ` (${a.pct > 0 ? '+' : ''}${String(a.pct).replace('.', ',')} %)` : ''} · impacto del mes {fi(a.impacto_mensual)}
              </span>
              <button className="tips-btn-ghost" disabled={!!ocupado} onClick={() => void correr(`v${a.movimiento_id}`, () => avisoVisto(a.movimiento_id), 'Listo: marcado como visto.')}>Visto</button>
              <button className="tips-btn-ghost" onClick={() => {
                void navigator.clipboard?.writeText(textoAvisoProveedor(a)).then(() => setAviso('Texto copiado: pegalo vos en el chat del proveedor.'), () => setAviso('No se pudo copiar.'))
              }}>Copiar texto para el proveedor</button>
            </div>
          ))}
        </div>
      )}

      {/* ── Factor a confirmar ── */}
      {cola.a_confirmar.length > 0 && (
        <>
          <div className="vt-sl">⚠ Compras a confirmar (no cuentan hasta que alguien las mire)</div>
          {cola.a_confirmar.map(m => <AConfirmarCard key={m.id} m={m} local={local(m.location_id)} decide={COSTO_A_MANO.includes(rol)} ocupado={!!ocupado} correr={correr} />)}
        </>
      )}

      {/* ── Pieza 4: «Completar contenido» (franja; abre la lista acá mismo, sin pestaña nueva) ── */}
      {completa && pendientesFallo && (
        <div data-franja="completar-contenido-error" role="alert" className="tips-error" style={{ margin: '0 0 0.75rem' }}>
          <span>No se pudo cargar lo pendiente de «Completar contenido».</span>{' '}
          <button className="tips-btn-ghost" onClick={reintentarPendientes}>Reintentar</button>
        </div>
      )}
      {completa && pendientes && !verContenido && pendientes.productos.length > 0 && (
        <button data-franja="completar-contenido" className="tips-btn-ghost" style={{ width: '100%', textAlign: 'left', margin: '0 0 0.75rem' }}
          onClick={() => setVerContenido(true)}>
          Completar contenido · faltan {pendientes.productos.length} (cuánto trae cada botella, paquete o unidad)
        </button>
      )}
      {completa && pendientes && verContenido && (
        <InvCompletarContenido datos={pendientes} hoy={pendientes.hoy ?? cola.hoy ?? todayCR()} rol={rol} local={local}
          onCambio={cambioContenido} onCerrar={() => setVerContenido(false)}
          onPasarAOtro={puedeCorregir(rol) ? id => { setVerContenido(false); setVista('productos'); setAbrirProducto(id) } : null} />
      )}

      {/* ── Por factura (v2 Fase 0) · Productos (corregir una asociación ya aceptada) ── */}
      <div className="vt-nav-tabs" role="tablist" aria-label="Vista de líneas" style={{ marginTop: '0.5rem' }}>
        {(['factura', 'productos'] as const).map(v => (
          <button key={v} role="tab" aria-selected={vista === v} className={`vt-nav-tab ${vista === v ? 'active' : ''}`} onClick={() => { setVista(v); setAbrirProducto(null) }}>
            {v === 'factura' ? 'Por factura' : 'Productos'}
          </button>
        ))}
      </div>
      {vista === 'factura' ? (
        <>
          <div className="vt-sl">Facturas con líneas por asociar</div>
          <InvPorFactura grupos={cola.grupos} historico={cola.historico} productos={productos} cuentas={cola.cuentas} ultimoDe={ultimoDe} local={local}
            onHecho={() => cargar(false)} rol={cola.rol || rol} gastosEmisor={cola.gastos_emisor} />
          {cola.historico.length > 0 && (
            <Historico grupos={cola.historico} abierto={verHistorico} onAlternar={() => setVerHistorico(v => !v)} local={local} />
          )}
        </>
      ) : (
        <>
          <div className="vt-sl">Productos del catálogo y sus líneas de proveedor</div>
          <InvProductos key={abrirProducto ?? ''} costos={costos} productos={productos} cuentas={cola.cuentas} rol={rol} local={local}
            abrir={abrirProducto} sinContenido={completa && pendientes ? sinContenido : null} contenidoSinComprobar={completa && !pendientes} onHecho={() => cargar(false)} />
        </>
      )}
      {/* 211 (M2): FE sin fecha legible con regla: no entran al costo */}
      {cola.sin_fecha.length > 0 && (
        <p data-bloque="sin-fecha" style={{ fontSize: '0.8rem', color: 'var(--c-laca)' }}>
          {new Set(cola.sin_fecha.map(x => x.clave_fin)).size} factura(s) sin fecha legible: no entran al costo hasta corregirlas
          ({cola.sin_fecha.slice(0, 3).map(x => `${x.emisor_nombre ?? x.proveedor} · …${x.clave_fin ?? ''}`).join('; ')}).
        </p>
      )}
      {/* 211 (hallazgo 265): costo por unidad que redondea a 0 con el factor de la regla */}
      {cola.costo_cero.length > 0 && (
        <p data-bloque="costo-cero" style={{ fontSize: '0.8rem', color: 'var(--c-laca)' }}>
          {cola.costo_cero.length} línea(s) con un costo por unidad que da cero con el factor guardado: no entran al costo. Revisá el factor
          ({cola.costo_cero.slice(0, 3).map(x => `${x.emisor_nombre ?? x.proveedor} · línea ${x.linea ?? '—'} · factor ${x.factor ?? '—'}`).join('; ')}).
        </p>
      )}
      {/* 211 (D11): reglas a producto sobre líneas que Hacienda clasifica como servicio; nada cambia solo */}
      {COSTO_A_MANO.includes(rol) && cola.servicios_producto.length > 0 && (
        <>
          <div className="vt-sl">Servicios asociados a un producto ({cola.servicios_producto.length})</div>
          <p style={{ fontSize: '0.78rem', color: 'var(--c-gris)', margin: '0 0 0.4rem' }}>
            Hacienda clasifica estas líneas como servicio pero están asociadas a un producto del inventario. Si es un gasto, pasala a una
            cuenta; si de verdad es producto (por ejemplo, una cerveza), tocá «Es producto, está bien» y sale de esta lista.
          </p>
          {cola.servicios_producto.map(x => (
            <ServicioAProductoCard key={JSON.stringify([x.location_id, x.proveedor, x.regla])} x={x} local={local(x.location_id)}
              cuentas={cola.cuentas} ocupado={!!ocupado} correr={correr} />
          ))}
        </>
      )}
      {cola.sin_cantidad.length > 0 && (
        <p style={{ fontSize: '0.8rem', color: 'var(--c-laca)' }}>
          {cola.sin_cantidad.length} línea(s) asociada(s) sin cantidad o monto legible en la factura: no entran al costo
          ({cola.sin_cantidad.slice(0, 3).map(s => `${s.emisor_nombre ?? s.proveedor} · línea ${s.linea ?? '—'}`).join('; ')}).
        </p>
      )}

      {/* ── Fotos (D4/D5, ronda 2: la 209 ya está): solo «recibo sin FE», últimos 45 días; lo anterior detrás de «Ver anteriores» ── */}
      {(fotos.recientes.length > 0 || fotos.anteriores.length > 0) && (
        <>
          <div className="vt-sl">Compras sin factura electrónica (proveedores que no emiten FE): confirmá cada línea</div>
          {agruparFotos([...fotos.recientes, ...(verAnteriores ? fotos.anteriores : [])]).map(g => (
            <div key={g.clave} data-grupo-proveedor={g.supplier_id ?? ''} style={{ margin: '0 0 0.75rem' }}>
              {g.supplier_id && (
                <ReglaProveedor proveedor={g.proveedor} local={g.location_id} localTexto={local(g.location_id)} supplierId={g.supplier_id}
                  lineas={lineasDelProveedor(cola.fotos, g.location_id, g.supplier_id)} cuentas={cola.cuentas} ocupado={!!ocupado} correr={correr} />
              )}
              {g.fotos.map(f => (
                <FotoCard key={JSON.stringify([f.document_id, f.indice, f.item])} f={f} local={local(f.location_id)}
                  productos={productos.filter(p => p.location_id === f.location_id)} cuentas={cola.cuentas} ocupado={!!ocupado} correr={correr} />
              ))}
            </div>
          ))}
          {fotos.anteriores.length > 0 && (
            <button className="tips-btn-ghost" onClick={() => setVerAnteriores(v => !v)}>
              {verAnteriores ? 'Ocultar anteriores' : `Ver anteriores (${fotos.anteriores.length}, de más de ${DIAS_FOTOS} días o sin fecha)`}
            </button>
          )}
        </>
      )}
      {/* 262: reglas vigentes por proveedor, con «Deshacer»; avisos de la unión de proveedores */}
      {((cola.reglas_foto ?? []).length > 0 || (cola.reglas_foto_avisos ?? []).length > 0) && (
        <ReglasFoto reglas={cola.reglas_foto ?? []} avisos={cola.reglas_foto_avisos ?? []} cuentas={cola.cuentas} local={local} ocupado={!!ocupado} correr={correr} />
      )}
      {fotos.esperanFe > 0 && (
        <p data-bloque="fotos-esperan-fe" style={{ fontSize: '0.8rem', color: 'var(--c-gris)' }}>
          {fotos.esperanFe} línea(s) de fotos esperan la factura electrónica del proveedor: no se confirman acá; el costo sale de esa
          factura cuando llega. Si el proveedor no emite FE, marcalo así en la ficha de «🔗 Cruce de compras» y sus compras pasan a esta lista.
        </p>
      )}

      {/* ── Catálogo con costos ── */}
      <Catalogo costos={costos} costoAMano={COSTO_A_MANO.includes(rol)} local={local} ocupado={!!ocupado} correr={correr} />
    </div>
  )
}

// ── Mig 214 (D6): líneas anteriores al corte sin asociar, plegadas y solo para ver ─────────────────────────────────
function Historico({ grupos, abierto, onAlternar, local }: { grupos: Cola['historico']; abierto: boolean; onAlternar: () => void; local: (id: string) => string }) {
  const lineas = grupos.reduce((s, g) => s + g.lineas, 0)
  return (
    <div data-bloque="historico" style={{ margin: '0.75rem 0' }}>
      <button className="tips-btn-ghost" aria-expanded={abierto} onClick={onAlternar}>
        {abierto ? 'Ocultar anteriores al corte' : `Ver anteriores al corte (${grupos.length} artículo(s), ${lineas} línea(s))`}
      </button>
      {abierto && (
        <>
          <p style={{ fontSize: '0.78rem', color: 'var(--c-gris)', margin: '0.4rem 0' }}>
            Líneas de facturas anteriores al corte del 1-nov que nunca se asociaron. No son pendientes: quedan para la historia de precios.
          </p>
          <div className="vt-tbl-wrap"><table className="vt-tbl" aria-label="Líneas anteriores al corte sin asociar">
            <thead><tr><th>Proveedor</th><th>Artículo</th><th className="r">Líneas</th><th>Última</th></tr></thead>
            <tbody>{grupos.map(g => (
              <tr key={JSON.stringify([g.location_id, g.proveedor, g.llave])}>
                <td style={ENVUELVE}>{g.emisor_nombre ?? g.proveedor}{local(g.location_id)}</td>
                <td style={ENVUELVE}>{g.detalle ?? g.codigo ?? '—'}{g.codigo && g.detalle ? ` · ${g.codigo}` : ''}</td>
                <td className="r">{g.lineas}</td>
                <td>{g.ultima_fecha ?? '—'}</td>
              </tr>
            ))}</tbody>
          </table></div>
        </>
      )}
    </div>
  )
}

// ── 211 (D11): una regla a producto sobre una línea de servicio → «Cambiar a cuenta» (inv_linea_resolver) ──────────
function ServicioAProductoCard({ x, local, cuentas, ocupado, correr }: { x: ServicioAProducto; local: string; cuentas: CuentaPl[]; ocupado: boolean; correr: Correr }) {
  const [cuenta, setCuenta] = useState(cuentas.some(c => c.id === 'servicios') ? 'servicios' : '')
  return (
    <div data-servicio-producto={x.producto_id} className="cd-prov-card" style={{ padding: '0.5rem 1rem', marginBottom: '0.5rem', fontSize: '0.85rem' }}>
      <div style={ENVUELVE}><strong>{x.producto ?? '—'}</strong> · {x.emisor_nombre ?? x.proveedor}{local} · {x.lineas} línea(s) · {x.regla.codigo ?? x.regla.detalle ?? '—'}</div>
      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center', marginTop: '0.3rem' }}>
        <select aria-label={`Cuenta para ${x.producto ?? x.proveedor}`} value={cuenta} onChange={e => setCuenta(e.target.value)} disabled={ocupado}>
          <option value="">Elegí la cuenta…</option>{cuentas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
        </select>
        <button className="tips-btn-ghost" disabled={ocupado || !cuenta} onClick={() => {
          if (!window.confirm(`¿Pasar estas líneas de «${x.producto ?? 'producto'}» a la cuenta elegida? Dejan de entrar al inventario; queda registrado.`)) return
          void correr(`sp${x.producto_id}${x.regla.codigo ?? ''}`, () => resolverLinea({ local: x.location_id, ...x.regla }, 'cuenta', null, null, cuenta),
                      'Listo: pasó a cuenta.')
        }}>Cambiar a cuenta</button>
        {x.regla_id && (
          <button className="tips-btn-ghost" disabled={ocupado} onClick={() => {
            if (!window.confirm(`¿«${x.producto ?? 'Este producto'}» es de verdad un producto del inventario, aunque Hacienda lo marque como servicio?\n\nSale de esta lista y sigue asociado como está. Queda registrado quién y cuándo.`)) return
            void correr(`spr${x.regla_id}`, () => servicioProductoRevisado(x.regla_id as string), 'Listo: quedó como producto; salió de la lista.')
          }}>Es producto, está bien</button>
        )}
      </div>
    </div>
  )
}

// ── Un movimiento frenado por la guarda del factor ────────────────────────────────────────────────────────────────
function AConfirmarCard({ m, local, decide, ocupado, correr }: { m: AConfirmar; local: string; decide: boolean; ocupado: boolean; correr: Correr }) {
  const [factor, setFactor] = useState('')
  const [duda, setDuda] = useState<DudaMiles | null>(null)
  // 242: qué toque quedó esperando la respuesta de «¿miles o decimal?»: cambiar la regla o solo esta compra
  const [pendiente, setPendiente] = useState<'regla' | 'compra'>('regla')
  if (m.estado === 'sin_documento') {
    return (
      <div data-a-confirmar={m.id} data-estado="sin_documento" className="cd-prov-card" style={{ padding: '0.6rem 1rem', marginBottom: '0.5rem', fontSize: '0.85rem' }}>
        <div style={ENVUELVE}><strong>{m.producto ?? '—'}</strong> · {m.proveedor_nombre ?? '—'} · {m.fecha ?? '—'}{local}</div>
        <div>La foto de esta compra se borró en Caja (se borró el pago). {m.cantidad ?? '—'} {nUnidad(m.unidad)} a {costoTexto(m.costo_crc)} c/u: no cuenta para el costo hasta decidir.</div>
        {decide ? (
          <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.3rem', flexWrap: 'wrap' }}>
            <button className="tips-btn-ghost" disabled={ocupado} onClick={() => {
              if (!window.confirm('¿La compra existió igual? Vuelve a contar para el costo, sin foto.')) return
              void correr(m.id, () => confirmarMovimiento(m.id), 'Listo: la compra se mantiene.')
            }}>Mantener la compra</button>
            <button className="tips-btn-ghost" disabled={ocupado} onClick={() => {
              if (!window.confirm('¿Descartar esta compra? No se borra: queda registrada como descartada.')) return
              void correr(m.id, () => descartarMovimiento(m.id), 'Listo: compra descartada.')
            }}>Descartar</button>
          </div>
        ) : <div style={{ color: 'var(--c-gris)' }}>Lo deciden el owner o el contador.</div>}
      </div>
    )
  }
  const errDe = (v: string) => (v ? errorDeNumeros([{ nombre: 'Factor correcto', valor: v, mayorQue: 0, max: TOPE_FACTOR, ejemplo: '1' }]) : null)
  const err = errDe(factor)
  const corregir = (v: string) => {
    const r = m.regla
    const d = dudaDeMiles(v)
    if (d) { setDuda(d); setPendiente('regla'); return }
    setDuda(null)
    if (!r || !v || errDe(v)) return
    void correr(m.id, () => resolverLinea({ local: m.location_id, ...r }, 'producto', m.producto_id, numeroDe(v), null),
      'Listo: factor corregido; el movimiento viejo quedó reemplazado.')
  }
  // 242: solo ESTA compra (un bulto distinto al habitual); la regla sigue con su factor para las demás
  const soloEsta = m.origen === 'fe' && !!m.regla
  const corregirCompra = (v: string) => {
    const d = dudaDeMiles(v)
    if (d) { setDuda(d); setPendiente('compra'); return }
    setDuda(null)
    const n = v && !errDe(v) ? numeroDe(v) : null
    if (n === null) return
    if (!window.confirm(`¿Confirmar ESTA compra con 1 «${m.regla?.unidad ?? m.unidad_original ?? ''}» = ${v} ${nUnidad(m.unidad)}?\n\n`
      + `La regla sigue en ${m.factor ?? '—'} para las demás compras. Queda registrado quién y cuándo.`)) return
    void correr(m.id, () => factorSoloCompra(m.id, n), 'Listo: esta compra cuenta con su factor; la regla no cambió.')
  }
  return (
    <div data-a-confirmar={m.id} className="cd-prov-card" style={{ padding: '0.6rem 1rem', marginBottom: '0.5rem', fontSize: '0.85rem' }}>
      <div style={ENVUELVE}><strong>{m.producto ?? '—'}</strong> · {m.proveedor_nombre ?? '—'} · {m.fecha ?? '—'}{local}</div>
      <div>{m.cantidad_original ?? '—'} {m.unidad_original ?? ''} × {m.factor ?? '—'} = {m.cantidad ?? '—'} {nUnidad(m.unidad)} a {costoTexto(m.costo_crc)} c/u · el último fue {costoTexto(m.ultimo_crc)}</div>
      <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.3rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <button className="tips-btn-ghost" disabled={ocupado} onClick={() => {
          if (!window.confirm('¿El factor está bien y el costo es correcto? Desde ahora cuenta para el costo.')) return
          void correr(m.id, () => confirmarMovimiento(m.id), 'Listo: confirmado.')
        }}>El factor está bien</button>
        {m.regla && (
          <>
            <label>Factor correcto: 1 «{m.regla.unidad}» ={' '}
              <input aria-label={`Factor correcto de ${m.producto ?? ''}`} type="text" inputMode="decimal" size={5} value={factor}
                onChange={e => { setFactor(e.target.value); setDuda(null) }} /> {nUnidad(m.unidad)}</label>
            <button className="tips-btn-ghost" disabled={ocupado || !factor || !!err || !!duda} onClick={() => corregir(factor)}>Corregir factor</button>
            {soloEsta && (
              <button className="tips-btn-ghost" disabled={ocupado || !factor || !!err || !!duda} onClick={() => corregirCompra(factor)}>Factor solo para esta compra</button>
            )}
          </>
        )}
      </div>
      {soloEsta && (
        <div style={{ fontSize: '0.75rem', color: 'var(--c-gris)', marginTop: '0.2rem' }}>
          «Corregir factor» cambia la regla para todas las compras de esta línea; «Factor solo para esta compra» deja la regla como está.
        </div>
      )}
      {duda && <PreguntaMiles nombre="Factor correcto" d={duda} ocupado={ocupado}
        onElegir={t => { setFactor(t); if (pendiente === 'compra') corregirCompra(t); else corregir(t) }} />}
      {err && <div style={{ color: 'var(--c-laca)', fontSize: '0.8rem' }}>{err}</div>}
    </div>
  )
}

// ── 262: «Todo lo de este proveedor va a…» (cabecera de cada grupo de fotos) ─────────────────────────────────────────
function ReglaProveedor({ proveedor, local, localTexto, supplierId, lineas, cuentas, ocupado, correr }: {
  proveedor: string; local: string; localTexto: string; supplierId: string; lineas: number; cuentas: CuentaPl[]; ocupado: boolean; correr: Correr
}) {
  const [destino, setDestino] = useState('')
  const gasto = cuentasDeGasto(cuentas)
  return (
    <div data-regla-proveedor={supplierId} style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center', fontSize: '0.85rem', margin: '0 0 0.35rem' }}>
      <strong style={ENVUELVE}>{proveedor}{localTexto}</strong>
      <span style={{ color: 'var(--c-gris)' }}>· {lineas} línea{lineas === 1 ? '' : 's'}</span>
      <select aria-label={`Todo lo de ${proveedor} va a`} value={destino} disabled={ocupado} onChange={e => setDestino(e.target.value)}>
        <option value="">Todo lo de este proveedor va a…</option>
        {gasto.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
        <option value={NO_COMPRA}>{TEXTO_NO_COMPRA}</option>
      </select>
      {destino && (
        <button className="tips-btn" disabled={ocupado} onClick={() => {
          if (!window.confirm(textoConfirmar(proveedor, lineas, destino, cuentas))) return
          void correr(`r${supplierId}`, async () => {
            const r = await crearReglaFoto(local, supplierId, destino)
            if (r.ok) setDestino('')
            return r
          }, `Listo: lo de ${proveedor} ya no se confirma línea por línea.`)
        }}>Aplicar a todo</button>
      )}
    </div>
  )
}

function ReglasFoto({ reglas, avisos, cuentas, local, ocupado, correr }: {
  reglas: ReglaFoto[]; avisos: AvisoReglaFoto[]; cuentas: CuentaPl[]; local: (id: string) => string; ocupado: boolean; correr: Correr
}) {
  return (
    <div data-bloque="reglas-foto" style={{ margin: '0.5rem 0 1rem' }}>
      <div className="vt-sl">Proveedores que no son inventario ({reglas.length})</div>
      <p style={{ fontSize: '0.78rem', color: 'var(--c-gris)', margin: '0 0 0.4rem' }}>
        Sus fotos no se confirman línea por línea: van solas a la cuenta (o salen como «no es compra»), también las que lleguen después.
        «Deshacer» las devuelve a la lista de arriba.
      </p>
      {avisos.map(a => (
        <p key={a.id} data-aviso-regla={a.id} style={{ fontSize: '0.8rem', color: 'var(--c-laca)', margin: '0 0 0.3rem' }}>
          ⚠ {a.proveedor ?? '—'}{local(a.location_id)}: {a.nota_baja ?? 'la regla se dio de baja al unir proveedores'}. Revisá que la regla que quedó sea la correcta.
        </p>
      ))}
      {reglas.map(r => (
        <div key={r.id} data-regla={r.id} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', fontSize: '0.85rem', marginBottom: '0.3rem' }}>
          <span style={ENVUELVE}>{textoRegla(r, cuentas)}{local(r.location_id)}</span>
          <button className="tips-btn-ghost" disabled={ocupado} onClick={() => {
            if (!window.confirm(`¿Deshacer la regla de ${r.proveedor ?? 'este proveedor'}?\n\nSus ${r.lineas} línea(s) vuelven a «Compras sin factura electrónica» para confirmarlas una por una. Queda con tu nombre y la hora.`)) return
            void correr(`q${r.id}`, () => quitarReglaFoto(r.id), 'Listo: la regla se deshizo y sus líneas volvieron a la lista.')
          }}>Deshacer</button>
        </div>
      ))}
    </div>
  )
}

type ClaveFoto = 'factor' | 'cantidad' | 'costo' | 'tc'
type ValoresFoto = Record<ClaveFoto, string>

// ── Una línea de foto ──────────────────────────────────────────────────────────────────────────────────────────────
function FotoCard({ f, local, productos, cuentas, ocupado, correr }: {
  f: FotoCola; local: string; productos: ProductoCat[]; cuentas: CuentaPl[]; ocupado: boolean; correr: Correr
}) {
  const [destino, setDestino] = useState<'' | 'producto' | 'cuenta'>('')
  const [producto, setProducto] = useState('')
  // ronda 3: nunca «1» por defecto; sale de la unidad de la foto y la del producto (tabla §2.2), si no, vacío y obligatorio
  const [factor, setFactor] = useState('')
  // lo que puso la app (foto o unidad conocida) es un número, no algo tecleado: no se pregunta «¿miles o decimal?»
  const [factorAuto, setFactorAuto] = useState<string | null>(null)
  const cantidadFoto = f.cantidad !== null ? String(f.cantidad) : ''
  const costoFoto = f.precio_unitario !== null ? String(f.precio_unitario) : ''
  const [cantidad, setCantidad] = useState(cantidadFoto)
  const [costo, setCosto] = useState(costoFoto)
  const [tc, setTc] = useState('')
  const [cuenta, setCuenta] = useState('')
  const [duda, setDuda] = useState<{ clave: ClaveFoto; nombre: string; d: DudaMiles } | null>(null)
  const otraMoneda = f.moneda !== 'CRC'
  const vals: ValoresFoto = { factor, cantidad, costo, tc }
  const errDe = (v: ValoresFoto) => errorDeNumeros([
    { nombre: 'Factor', valor: v.factor, mayorQue: 0, max: TOPE_FACTOR, ejemplo: '24' },
    { nombre: 'Cantidad', valor: v.cantidad, mayorQue: 0, max: TOPE_CANTIDAD },
    { nombre: 'Costo sin IVA', valor: v.costo, mayorQue: 0, max: otraMoneda ? TOPE_COSTO_OTRA_MONEDA : TOPE_COSTO_CRC },
    ...(otraMoneda ? [{ nombre: 'Tipo de cambio', valor: v.tc, mayorQue: 0, max: TOPE_TIPO_CAMBIO }] : []),
  ])
  const err = destino === 'producto' ? errDe(vals) : null
  const nombre = f.descripcion ?? 'Línea sin detalle'
  const listo = destino === 'cuenta' ? !!cuenta : destino === 'producto' && !!producto && !err
  // pieza 2: la guarda única de presentación (punto «foto»), con el artículo y el factor elegidos. Sin línea de FE:
  // «Asociar igual» no deja fila en la bitácora de la 222.
  const guarda = destino === 'producto' && producto
    ? guardaDeLinea('foto', { detalle: f.descripcion, codigo: f.codigo, unidad: f.unidad, unidad_comercial: null, cabys: null },
                    productos.find(p => p.id === producto), numeroDe(factor))
    : null
  const poner: Record<ClaveFoto, (t: string) => void> = { factor: setFactor, cantidad: setCantidad, costo: setCosto, tc: setTc }
  const escribir = (clave: ClaveFoto) => (e: { target: { value: string } }) => { poner[clave](e.target.value); setDuda(null) }
  const guardarProducto = (v: ValoresFoto) => {
    const campos: [ClaveFoto, string, string | null][] = [
      ['cantidad', 'Cantidad', cantidadFoto], ['costo', 'Costo sin IVA', costoFoto], ['factor', 'Factor', factorAuto],
      ...(otraMoneda ? [['tc', 'Tipo de cambio', null] as [ClaveFoto, string, null]] : []),
    ]
    for (const [clave, nom, auto] of campos) {
      const d = v[clave] === auto ? null : dudaDeMiles(v[clave])
      if (d) { setDuda({ clave, nombre: nom, d }); return }
    }
    setDuda(null)
    if (!producto || errDe(v)) return
    void correr(`f${f.document_id}${f.item}`, () => confirmarFoto(f, 'producto', producto, numeroDe(v.factor), numeroDe(v.cantidad), numeroDe(v.costo), null,
      otraMoneda ? numeroDe(v.tc) : null), 'Listo: compra de foto confirmada.')
  }
  return (
    <div data-foto={`${f.document_id}|${f.indice}|${f.item}`} className="cd-prov-card" style={{ padding: '0.6rem 1rem', marginBottom: '0.5rem', fontSize: '0.85rem' }}>
      <div style={ENVUELVE}><strong>{nombre}</strong> · {f.proveedor ?? '—'} · {f.fecha ?? '—'}{local} · leído de foto
        ({f.estado === 'recibo_sin_fe' ? 'proveedor sin FE' : 'la FE no llegó'})</div>
      <div style={{ color: 'var(--c-gris)' }}>La foto dice: {f.cantidad ?? '—'} {f.unidad ?? ''} a {costoTexto(f.precio_unitario, f.moneda)} · total {costoTexto(f.total, f.moneda)}</div>
      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginTop: '0.4rem', alignItems: 'center' }}>
        <select aria-label={`Destino de la foto ${nombre}`} value={destino} disabled={ocupado} onChange={e => setDestino(e.target.value as typeof destino)}>
          <option value="">¿Qué es?</option><option value="producto">Producto del inventario</option><option value="cuenta">No es de inventario</option>
        </select>
        {destino === 'producto' && (
          <>
            <select aria-label={`Producto de la foto ${nombre}`} value={producto} onChange={e => {
              setProducto(e.target.value)
              const f0 = factorUnidad(f.unidad, productos.find(p => p.id === e.target.value)?.unidad)
              setFactor(f0 !== null ? String(f0) : '')
              setFactorAuto(f0 !== null ? String(f0) : null)
              setDuda(null)
            }}>
              <option value="">Elegí el producto…</option>{productos.map(p => <option key={p.id} value={p.id}>{p.nombre} ({nUnidad(p.unidad)})</option>)}
            </select>
            <label>Cantidad <input aria-label="Cantidad de la foto" type="text" inputMode="decimal" size={5} value={cantidad} onChange={escribir('cantidad')} /></label>
            <label>Costo sin IVA c/u <input aria-label="Costo de la foto" type="text" inputMode="decimal" size={7} value={costo} onChange={escribir('costo')} /></label>
            <label>Factor <input aria-label="Factor de la foto" type="text" inputMode="decimal" size={4} value={factor} onChange={escribir('factor')} /></label>
            {otraMoneda && <label>Tipo de cambio <input aria-label="Tipo de cambio de la foto" type="text" inputMode="decimal" size={6} value={tc} onChange={escribir('tc')} /></label>}
          </>
        )}
        {destino === 'cuenta' && (
          <select aria-label={`Cuenta de la foto ${nombre}`} value={cuenta} onChange={e => setCuenta(e.target.value)}>
            <option value="">Elegí la cuenta…</option>{cuentas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
        )}
        {destino && !(destino === 'producto' && guarda?.fueraDeLote) && <button className="tips-btn" disabled={ocupado || !listo || (destino === 'producto' && !!duda)} onClick={() => {
          if (destino === 'cuenta') { void correr(`f${f.document_id}${f.item}`, () => confirmarFoto(f, 'cuenta', null, null, null, null, cuenta), 'Listo: línea de foto a la cuenta.'); return }
          guardarProducto(vals)
        }}>Confirmar</button>}
      </div>
      {/* pieza 2: con aviso, «Confirmar» deja lugar a «Es otro artículo» / «Asociar igual» (segundo toque) */}
      {destino === 'producto' && guarda?.fueraDeLote && (
        <AvisoGuarda guarda={guarda} ocupado={ocupado}
          onEsOtro={() => {
            setProducto(''); setFactor(''); setFactorAuto(null); setDuda(null)
            requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-foto="${f.document_id}|${f.indice}|${f.item}"] select[aria-label^="Producto de la foto"]`)?.focus())
          }}
          onAsociarIgual={listo && !duda ? () => guardarProducto(vals) : null} />
      )}
      {destino === 'producto' && duda && <PreguntaMiles nombre={duda.nombre} d={duda.d} ocupado={ocupado} onElegir={t => {
        poner[duda.clave](t)
        guardarProducto({ ...vals, [duda.clave]: t })
      }} />}
      {err && <div style={{ color: 'var(--c-laca)', fontSize: '0.8rem' }}>{err}</div>}
    </div>
  )
}

// ── Catálogo con costos (§7.4 «sin precio») ───────────────────────────────────────────────────────────────────────
function Catalogo({ costos, costoAMano, local, ocupado, correr }: {
  costos: CostoProducto[]; costoAMano: boolean; local: (id: string) => string; ocupado: boolean; correr: Correr
}) {
  const [manual, setManual] = useState<Record<string, string>>({})
  const [duda, setDuda] = useState<{ id: string; d: DudaMiles } | null>(null)
  // 9-dic (celular): los inactivos no se mezclan con los activos; van al final, detrás de «Ver inactivos (N)»
  const [verInactivos, setVerInactivos] = useState(false)
  const angosto = useAngosto()
  const errDe = (p: CostoProducto, v: string) => (v ? errorDeNumeros([{ nombre: `Costo de ${p.nombre}`, valor: v, mayorQue: 0, max: TOPE_COSTO_CRC }]) : null)
  const guardar = (p: CostoProducto, v: string) => {
    const d = dudaDeMiles(v)
    if (d) { setDuda({ id: p.id, d }); return }
    setDuda(null)
    if (!v || errDe(p, v)) return
    void correr(`m${p.id}`, () => costoManual(p.id, numeroDe(v)), `Listo: costo a mano de ${p.nombre}.`)
  }
  if (!costos.length) return <p style={{ opacity: 0.7 }}>Todavía no hay productos en el catálogo: se crean al aceptar las líneas de una factura.</p>
  const sin = costos.filter(p => p.activo && p.sin_precio)
  const activos = costos.filter(p => p.activo)
  const inactivos = costos.filter(p => !p.activo)
  const visibles = verInactivos ? [...activos, ...inactivos] : activos

  // lo mismo en la tabla (compu) y en la tarjeta (celular): un solo lugar para cada cuadro y botón
  const referencia = (p: CostoProducto) => (p.sin_precio
    ? <span data-sin-precio style={{ color: 'var(--c-laca)', fontWeight: 600 }}>sin precio</span>
    : <>{costoTexto(p.referencia)}</>)
  const costoAManoDe = (p: CostoProducto) => {
    const v = manual[p.id] ?? ''
    const err = errDe(p, v)
    const dudaFila = duda?.id === p.id ? duda.d : null
    return (
      <>
        <span style={{ display: 'inline-flex', gap: '0.4rem', alignItems: 'center', flexWrap: 'wrap' }}>
          <input aria-label={`Costo a mano de ${p.nombre}`} type="text" inputMode="decimal" size={7}
            placeholder={p.costo_manual !== null ? String(p.costo_manual) : '₡ sin IVA'} value={v}
            onChange={e => { setManual({ ...manual, [p.id]: e.target.value }); setDuda(null) }} />
          <button className="tips-btn-ghost" disabled={ocupado || !v || !!err || !!dudaFila} onClick={() => guardar(p, v)}>Guardar</button>
          {p.costo_manual !== null && <button className="tips-btn-ghost" disabled={ocupado}
            onClick={() => void correr(`m${p.id}`, () => costoManual(p.id, null), `Listo: se quitó el costo a mano de ${p.nombre}.`)}>Quitar</button>}
        </span>
        {dudaFila && <PreguntaMiles nombre={`Costo de ${p.nombre}`} d={dudaFila} ocupado={ocupado} onElegir={t => {
          setManual({ ...manual, [p.id]: t })
          guardar(p, t)
        }} />}
        {err && <div style={{ color: 'var(--c-laca)', fontSize: '0.75rem' }}>{err}</div>}
      </>
    )
  }
  const activar = (p: CostoProducto) => (
    <button className="tips-btn-ghost" disabled={ocupado}
      onClick={() => void correr(`a${p.id}`, () => activarProducto(p.id, !p.activo), p.activo ? `${p.nombre} quedó inactivo (no se borra).` : `${p.nombre} volvió a estar activo.`)}>
      {p.activo ? 'Desactivar' : 'Activar'}</button>
  )
  const categoria = (p: CostoProducto) => CATEGORIA_TEXTO[p.categoria as keyof typeof CATEGORIA_TEXTO] ?? p.categoria
  const GRIS = { fontSize: '0.75rem', color: 'var(--c-gris)' }

  return (
    <>
      <div className="vt-sl">Catálogo con costo de referencia</div>
      {sin.length > 0 && (
        <p data-bloque="sin-precio" style={{ fontSize: '0.8rem', color: 'var(--c-laca)' }}>
          Sin precio ({sin.length}): {sin.map(p => p.nombre).join(', ')}. No se valorizan en cero: se cargan al llegar la primera compra{costoAMano ? ' o a mano' : ''}.
        </p>
      )}
      {angosto ? (
        // celular: una tarjeta por artículo (mismo criterio que Caja → Movimientos); nada se corta fuera de la pantalla
        <div data-bloque="catalogo-tarjetas" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          {visibles.map(p => (
            <div key={p.id} data-producto={p.id} className="cd-prov-card"
              style={{ padding: '0.7rem 0.9rem', fontSize: '0.85rem', ...(p.activo ? {} : { opacity: 0.6 }) }}>
              <div style={{ ...ENVUELVE, fontWeight: 600, color: 'var(--c-tinta)' }}>{p.nombre}{local(p.location_id)}{p.activo ? '' : ' (inactivo)'}</div>
              <div style={GRIS}>{nUnidad(p.unidad)} · {categoria(p)}</div>
              <div data-renglon="costos" style={{ display: 'flex', gap: '0.25rem 0.9rem', flexWrap: 'wrap', marginTop: '0.35rem', fontVariantNumeric: 'tabular-nums' }}>
                <span><span style={GRIS}>Ref. </span>{referencia(p)}{!p.sin_precio && p.fuente ? <span style={GRIS}> · {FUENTE[p.fuente]}</span> : null}</span>
                <span><span style={GRIS}>Último </span>{p.ultimo === null ? '—' : costoTexto(p.ultimo)}{p.ultimo_fecha ? <span style={GRIS}> · {p.ultimo_fecha}</span> : null}</span>
              </div>
              <div style={{ ...ENVUELVE, ...GRIS, marginTop: '0.15rem' }}>Proveedor: {p.ultimo_proveedor ?? '—'}</div>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between',
                marginTop: '0.5rem', paddingTop: '0.5rem', borderTop: '1px solid var(--c-linea)' }}>
                {costoAMano && <div data-celda="costo-a-mano" style={{ minWidth: 0 }}>{costoAManoDe(p)}</div>}
                <div style={{ marginLeft: 'auto' }}>{activar(p)}</div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="vt-tbl-wrap"><table className="vt-tbl" data-bloque="catalogo-tabla">
          <thead><tr><th>Producto</th><th>Unidad</th><th>Categoría</th><th className="r">Referencia</th><th className="r">Último</th><th>Proveedor</th>
            {costoAMano && <th>Costo a mano</th>}<th></th></tr></thead>
          <tbody>{visibles.map(p => (
            <tr key={p.id} data-producto={p.id} style={p.activo ? undefined : { opacity: 0.5 }}>
              <td style={ENVUELVE}>{p.nombre}{local(p.location_id)}{p.activo ? '' : ' (inactivo)'}</td>
              <td>{nUnidad(p.unidad)}</td>
              <td>{categoria(p)}</td>
              <td className="r">{referencia(p)}{!p.sin_precio && <div style={{ fontSize: '0.7rem', color: 'var(--c-gris)' }}>{p.fuente ? FUENTE[p.fuente] : ''}</div>}</td>
              <td className="r">{p.ultimo === null ? '—' : costoTexto(p.ultimo)}<div style={{ fontSize: '0.7rem', color: 'var(--c-gris)' }}>{p.ultimo_fecha ?? ''}</div></td>
              <td style={ENVUELVE}>{p.ultimo_proveedor ?? '—'}</td>
              {costoAMano && <td style={{ whiteSpace: 'nowrap' }}>{costoAManoDe(p)}</td>}
              <td>{activar(p)}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {inactivos.length > 0 && (
        <button type="button" role="switch" aria-checked={verInactivos} data-interruptor="ver-inactivos" className="tips-btn-ghost"
          style={{ marginTop: '0.6rem' }} onClick={() => setVerInactivos(v => !v)}>
          {verInactivos ? `Ocultar inactivos (${inactivos.length})` : `Ver inactivos (${inactivos.length})`}
        </button>
      )}
    </>
  )
}
