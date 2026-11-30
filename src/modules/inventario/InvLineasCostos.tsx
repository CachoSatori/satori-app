/**
 * InvLineasCostos — Compras F3-mín (mig 208): línea del proveedor → producto (con factor) o → cuenta, y costos.
 * Owner, contador y manager (su local; también ve costos de su local, §12.1). Spec: SPEC-compras-stock-costos §6, §6.7, §7.4.
 *
 *  · Avisos de precio: suba o baja > 8 % contra las 3 compras anteriores, ordenados por plata (impacto del mes).
 *    «Visto» o «Copiar texto para el proveedor» (la app nunca envía, principio 6).
 *  · Factor a confirmar: compras que se alejan más de 3× del último costo; no cuentan hasta que alguien las confirme.
 *  · Líneas sin asociar: una decisión resuelve todas las líneas iguales (proveedor + código + unidad), también las
 *    pasadas. Producto + factor (con la vista previa del resultado) o cuenta del P&L (servicio o gasto). Se puede
 *    crear el producto ahí mismo: nombre, unidad, área, categoría y cuenta (sin unidad o cuenta no se crea).
 *  · Compras leídas de foto (proveedor sin FE o FE que no llegó): siempre las confirma una persona (§6.4).
 *  · Catálogo con costo: referencia = promedio de 90 días sin IVA, el último al lado; «sin precio» se marca (nunca ₡0).
 *    Owner y contador pueden cargar un costo a mano.
 * Nada de esta pantalla toca la Caja, la Bandeja ni las facturas.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  activarProducto, avisoVisto, confirmarFoto, confirmarMovimiento, costoManual, crearProducto, descartarMovimiento, getAvisosPrecio, getCola, getCostos,
  resolverLinea, sincronizarCompras,
} from '../../shared/api/invCompras'
import { getLocalesCorreo } from '../../shared/api/locales'
import {
  AREA_TEXTO, AREAS, CATEGORIA_TEXTO, CATEGORIAS, convertirLinea, costoTexto, guardaFactor, textoAvisoProveedor, UNIDAD_TEXTO, UNIDADES,
  type AConfirmar, type AvisoPrecio, type Cola, type CostoProducto, type CuentaPl, type FotoCola, type GrupoCola, type ProductoCat,
} from '../../shared/fe/costos'
import { errorDeNumeros, numeroDe } from '../../shared/cuadrosNumericos'
import { fi } from '../../shared/utils'

const COSTO_A_MANO = ['owner', 'contador']
const ENVUELVE = { minWidth: 0, overflowWrap: 'anywhere' as const }
const NUEVO = '__nuevo__'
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

  const leer = useCallback(async (sincronizar: boolean) => {
    // aplicar lo aprendido a las facturas que llegaron (idempotente); si falla, igual se lee lo que hay
    const s = sincronizar ? await sincronizarCompras(null) : null
    const [c, k, a, l] = await Promise.all([getCola(null), getCostos(null), getAvisosPrecio(null, 8), getLocalesCorreo().catch(() => [])])
    return { s, c, k, a, l }
  }, [])
  const aplicar = useCallback((r: Awaited<ReturnType<typeof leer>>) => {
    if (!r.c.ok) { setError(r.c.error); return }
    setError(null)
    setCola(r.c.data)
    if (r.k.ok) setCostos(r.k.data.productos)
    if (r.a.ok) setAvisos(r.a.data)
    setLocales(r.l.map(x => ({ id: x.id, name: x.name })))
    if (r.s && !r.s.ok) setAviso(r.s.error)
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

  const locNombre = useMemo(() => new Map(locales.map(l => [l.id, l.name])), [locales])
  const ultimoDe = useMemo(() => new Map(costos.map(p => [p.id, p.ultimo])), [costos])

  if (!cola && !error) return <div style={{ padding: '2rem', textAlign: 'center', opacity: 0.5 }}>Cargando…</div>
  if (error) return <div className="tips-error" style={{ margin: '0.75rem 0' }}><span>{error}</span></div>
  if (!cola) return null

  const multilocal = new Set([...costos.map(p => p.location_id), ...cola.grupos.map(g => g.location_id)]).size > 1
  const sinPrecio = costos.filter(p => p.activo && p.sin_precio)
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
        <div className={`vt-kpi${cola.grupos.length ? ' red' : ''}`}><div className="vt-kpi-label">Líneas sin asociar</div><div className="vt-kpi-val">{cola.grupos.length}</div></div>
        <div className={`vt-kpi${cola.fotos.length ? ' red' : ''}`}><div className="vt-kpi-label">De foto por confirmar</div><div className="vt-kpi-val">{cola.fotos.length}</div></div>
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

      {/* ── Cola ── */}
      <div className="vt-sl">Líneas sin asociar ({cola.grupos.length})</div>
      {cola.grupos.length === 0 ? <p style={{ opacity: 0.7 }}>Todo asociado. 🎉</p> : cola.grupos.map(g => (
        <GrupoCard key={JSON.stringify([g.location_id, g.proveedor, g.llave])} g={g} local={local(g.location_id)}
          productos={cola.productos.filter(p => p.location_id === g.location_id)} cuentas={cola.cuentas}
          ultimoDe={ultimoDe} ocupado={!!ocupado} correr={correr} />
      ))}
      {cola.sin_cantidad.length > 0 && (
        <p style={{ fontSize: '0.8rem', color: 'var(--c-laca)' }}>
          {cola.sin_cantidad.length} línea(s) asociada(s) sin cantidad o monto legible en la factura: no entran al costo
          ({cola.sin_cantidad.slice(0, 3).map(s => `${s.emisor_nombre ?? s.proveedor} · línea ${s.linea ?? '—'}`).join('; ')}).
        </p>
      )}

      {/* ── Fotos ── */}
      {cola.fotos.length > 0 && (
        <>
          <div className="vt-sl">Compras leídas de foto (sin factura electrónica): confirmá cada línea</div>
          {cola.fotos.map(f => (
            <FotoCard key={JSON.stringify([f.document_id, f.indice, f.item])} f={f} local={local(f.location_id)}
              productos={cola.productos.filter(p => p.location_id === f.location_id)} cuentas={cola.cuentas} ocupado={!!ocupado} correr={correr} />
          ))}
        </>
      )}

      {/* ── Catálogo con costos ── */}
      <Catalogo costos={costos} costoAMano={COSTO_A_MANO.includes(rol)} local={local} ocupado={!!ocupado} correr={correr} />
    </div>
  )
}

// ── Una llave de la cola ───────────────────────────────────────────────────────────────────────────────────────────
interface PropsGrupo {
  g: GrupoCola
  local: string
  productos: ProductoCat[]
  cuentas: CuentaPl[]
  ultimoDe: Map<string, number | null>
  ocupado: boolean
  correr: Correr
}
function GrupoCard({ g, local, productos, cuentas, ultimoDe, ocupado, correr }: PropsGrupo) {
  const [destino, setDestino] = useState<'' | 'producto' | 'cuenta'>('')
  const [producto, setProducto] = useState('')
  const [factor, setFactor] = useState(g.antecedentes.length ? '' : '1')
  const [cuenta, setCuenta] = useState('')
  const [nuevo, setNuevo] = useState({ nombre: '', unidad: '', area: '', categoria: '', cuenta: '' })
  const nombre = g.detalle ?? g.codigo ?? 'Línea sin detalle'
  const prod = productos.find(p => p.id === producto)
  const unidadProd = producto === NUEVO ? nuevo.unidad : prod?.unidad
  const f = numeroDe(factor)
  const prev = f !== null && Number.isFinite(f) ? convertirLinea(1, g.costo_linea, f) : null
  const crc = prev && g.tipo_cambio ? prev.costoUnitario * g.tipo_cambio : null
  const ultimo = producto && producto !== NUEVO ? (ultimoDe.get(producto) ?? null) : null
  const frenado = crc !== null && guardaFactor(crc, ultimo) === 'a_confirmar'
  const errFactor = destino === 'producto' ? errorDeNumeros([{ nombre: 'Factor', valor: factor, mayorQue: 0, max: 100000, ejemplo: '24' }]) : null

  async function guardar() {
    const linea = { local: g.location_id, proveedor: g.proveedor, codigo: g.codigo, cabys: g.cabys, detalle: g.detalle, unidad: g.unidad }
    if (destino === 'cuenta') {
      void correr(g.llave, () => resolverLinea(linea, 'cuenta', null, null, cuenta), `Listo: «${nombre}» va a la cuenta elegida (también las ${g.lineas} línea(s) iguales).`)
      return
    }
    if (errFactor || f === null) return
    let id = producto
    if (producto === NUEVO) {
      const r = await crearProducto({ local: g.location_id, ...nuevo, nombre: nuevo.nombre.trim() })
      if (!r.ok) { void correr(g.llave, async () => r, ''); return }
      id = String(r.data.id ?? '')
    }
    void correr(g.llave, () => resolverLinea(linea, 'producto', id, f, null),
      `Listo: «${nombre}» asociada (${g.lineas} línea(s), también las pasadas).`)
  }
  const listo = destino === 'cuenta' ? !!cuenta
    : destino === 'producto' && !errFactor && (producto === NUEVO
      ? nuevo.nombre.trim().length >= 2 && !!nuevo.unidad && !!nuevo.area && !!nuevo.categoria && !!nuevo.cuenta
      : !!producto)

  return (
    <div data-grupo={g.llave} className="cd-prov-card" style={{ padding: '0.75rem 1rem', marginBottom: '0.75rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
        <strong style={ENVUELVE}>{nombre}</strong>
        <span style={{ fontSize: '0.8rem' }}>{g.emisor_nombre ?? g.proveedor}{local} · {g.lineas} línea(s) · última {g.ultima_fecha ?? '—'}</span>
      </div>
      <div style={{ fontSize: '0.8rem', color: 'var(--c-gris)' }}>
        {g.codigo ? `código ${g.codigo} · ` : ''}viene por «{g.unidad}» a {costoTexto(g.costo_linea, g.moneda)} sin IVA
      </div>
      {g.antecedentes.map(a => (
        <div key={a.unidad + a.producto_id} style={{ fontSize: '0.8rem', color: 'var(--c-laca)' }}>
          Antes: «{a.unidad}» × {a.factor ?? '—'} → {a.producto ?? '—'}. Unidad nueva: revisá el factor (no se usa el viejo).
        </div>
      ))}
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.5rem', alignItems: 'center' }}>
        <select aria-label={`Destino de ${nombre}`} value={destino} disabled={ocupado} onChange={e => setDestino(e.target.value as typeof destino)}>
          <option value="">¿Qué es?</option>
          <option value="producto">Producto del inventario</option>
          <option value="cuenta">No es de inventario (servicio o gasto)</option>
        </select>
        {destino === 'producto' && (
          <>
            <select aria-label={`Producto para ${nombre}`} value={producto} disabled={ocupado} onChange={e => setProducto(e.target.value)}>
              <option value="">Elegí el producto…</option>
              {productos.map(p => <option key={p.id} value={p.id}>{p.nombre} ({nUnidad(p.unidad)})</option>)}
              <option value={NUEVO}>+ Crear producto nuevo…</option>
            </select>
            <label style={{ fontSize: '0.8rem' }}>1 «{g.unidad}» ={' '}
              <input aria-label={`Factor de ${nombre}`} type="text" inputMode="decimal" value={factor} disabled={ocupado} size={6}
                onChange={e => setFactor(e.target.value)} /> {nUnidad(unidadProd) || 'unidades del producto'}
            </label>
          </>
        )}
        {destino === 'cuenta' && (
          <select aria-label={`Cuenta para ${nombre}`} value={cuenta} disabled={ocupado} onChange={e => setCuenta(e.target.value)}>
            <option value="">Elegí la cuenta…</option>
            {cuentas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
        )}
      </div>
      {destino === 'producto' && producto === NUEVO && (
        <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginTop: '0.4rem' }}>
          <input aria-label="Nombre del producto nuevo" placeholder="Nombre" value={nuevo.nombre} onChange={e => setNuevo({ ...nuevo, nombre: e.target.value })} />
          <select aria-label="Unidad del producto nuevo" value={nuevo.unidad} onChange={e => setNuevo({ ...nuevo, unidad: e.target.value })}>
            <option value="">Unidad…</option>{UNIDADES.map(u => <option key={u} value={u}>{UNIDAD_TEXTO[u]}</option>)}
          </select>
          <select aria-label="Área del producto nuevo" value={nuevo.area} onChange={e => setNuevo({ ...nuevo, area: e.target.value })}>
            <option value="">Área…</option>{AREAS.map(a => <option key={a} value={a}>{AREA_TEXTO[a]}</option>)}
          </select>
          <select aria-label="Categoría del producto nuevo" value={nuevo.categoria} onChange={e => setNuevo({ ...nuevo, categoria: e.target.value })}>
            <option value="">Categoría…</option>{CATEGORIAS.map(c => <option key={c} value={c}>{CATEGORIA_TEXTO[c]}</option>)}
          </select>
          <select aria-label="Cuenta del producto nuevo" value={nuevo.cuenta} onChange={e => setNuevo({ ...nuevo, cuenta: e.target.value })}>
            <option value="">Cuenta…</option>{cuentas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
        </div>
      )}
      {destino === 'producto' && (
        <div data-bloque="vista-previa" style={{ fontSize: '0.8rem', marginTop: '0.4rem' }}>
          {errFactor ? <span style={{ color: 'var(--c-laca)' }}>{errFactor}</span>
            : prev ? <>Resultado: 1 «{g.unidad}» = {prev.cantidad} {nUnidad(unidadProd)} a {costoTexto(prev.costoUnitario, g.moneda)} c/u
                {frenado ? <strong style={{ color: 'var(--c-laca)' }}> · ⚠ se aleja más de 3 veces del último ({costoTexto(ultimo)}): va a quedar «a confirmar»</strong> : null}</>
            : <span style={{ color: 'var(--c-gris)' }}>La factura no trae monto legible: se asocia igual, pero sin costo hasta que llegue uno.</span>}
        </div>
      )}
      {destino && (
        <button className="tips-btn" style={{ marginTop: '0.5rem' }} disabled={ocupado || !listo} onClick={() => void guardar()}>
          {destino === 'cuenta' ? 'Guardar cuenta' : 'Asociar'}
        </button>
      )}
    </div>
  )
}

// ── Un movimiento frenado por la guarda del factor ────────────────────────────────────────────────────────────────
function AConfirmarCard({ m, local, decide, ocupado, correr }: { m: AConfirmar; local: string; decide: boolean; ocupado: boolean; correr: Correr }) {
  const [factor, setFactor] = useState('')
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
  const err = factor ? errorDeNumeros([{ nombre: 'Factor correcto', valor: factor, mayorQue: 0, max: 100000, ejemplo: '1' }]) : null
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
                onChange={e => setFactor(e.target.value)} /> {nUnidad(m.unidad)}</label>
            <button className="tips-btn-ghost" disabled={ocupado || !factor || !!err} onClick={() => {
              const r = m.regla
              if (!r) return
              void correr(m.id, () => resolverLinea({ local: m.location_id, ...r }, 'producto', m.producto_id, numeroDe(factor), null),
                'Listo: factor corregido; el movimiento viejo quedó reemplazado.')
            }}>Corregir factor</button>
          </>
        )}
      </div>
      {err && <div style={{ color: 'var(--c-laca)', fontSize: '0.8rem' }}>{err}</div>}
    </div>
  )
}

// ── Una línea de foto ──────────────────────────────────────────────────────────────────────────────────────────────
function FotoCard({ f, local, productos, cuentas, ocupado, correr }: {
  f: FotoCola; local: string; productos: ProductoCat[]; cuentas: CuentaPl[]; ocupado: boolean; correr: Correr
}) {
  const [destino, setDestino] = useState<'' | 'producto' | 'cuenta'>('')
  const [producto, setProducto] = useState('')
  const [factor, setFactor] = useState('1')
  const [cantidad, setCantidad] = useState(f.cantidad !== null ? String(f.cantidad) : '')
  const [costo, setCosto] = useState(f.precio_unitario !== null ? String(f.precio_unitario) : '')
  const [tc, setTc] = useState('')
  const [cuenta, setCuenta] = useState('')
  const otraMoneda = f.moneda !== 'CRC'
  const err = destino === 'producto' ? errorDeNumeros([
    { nombre: 'Factor', valor: factor, mayorQue: 0, max: 100000, ejemplo: '24' },
    { nombre: 'Cantidad', valor: cantidad, mayorQue: 0 },
    { nombre: 'Costo sin IVA', valor: costo, mayorQue: 0 },
    ...(otraMoneda ? [{ nombre: 'Tipo de cambio', valor: tc, mayorQue: 0 }] : []),
  ]) : null
  const nombre = f.descripcion ?? 'Línea sin detalle'
  const listo = destino === 'cuenta' ? !!cuenta : destino === 'producto' && !!producto && !err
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
            <select aria-label={`Producto de la foto ${nombre}`} value={producto} onChange={e => setProducto(e.target.value)}>
              <option value="">Elegí el producto…</option>{productos.map(p => <option key={p.id} value={p.id}>{p.nombre} ({nUnidad(p.unidad)})</option>)}
            </select>
            <label>Cantidad <input aria-label="Cantidad de la foto" type="text" inputMode="decimal" size={5} value={cantidad} onChange={e => setCantidad(e.target.value)} /></label>
            <label>Costo sin IVA c/u <input aria-label="Costo de la foto" type="text" inputMode="decimal" size={7} value={costo} onChange={e => setCosto(e.target.value)} /></label>
            <label>Factor <input aria-label="Factor de la foto" type="text" inputMode="decimal" size={4} value={factor} onChange={e => setFactor(e.target.value)} /></label>
            {otraMoneda && <label>Tipo de cambio <input aria-label="Tipo de cambio de la foto" type="text" inputMode="decimal" size={6} value={tc} onChange={e => setTc(e.target.value)} /></label>}
          </>
        )}
        {destino === 'cuenta' && (
          <select aria-label={`Cuenta de la foto ${nombre}`} value={cuenta} onChange={e => setCuenta(e.target.value)}>
            <option value="">Elegí la cuenta…</option>{cuentas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
        )}
        {destino && <button className="tips-btn" disabled={ocupado || !listo} onClick={() => {
          if (destino === 'cuenta') { void correr(`f${f.document_id}${f.item}`, () => confirmarFoto(f, 'cuenta', null, null, null, null, cuenta), 'Listo: línea de foto a la cuenta.'); return }
          void correr(`f${f.document_id}${f.item}`, () => confirmarFoto(f, 'producto', producto, numeroDe(factor), numeroDe(cantidad), numeroDe(costo), null,
            otraMoneda ? numeroDe(tc) : null), 'Listo: compra de foto confirmada.')
        }}>Confirmar</button>}
      </div>
      {err && <div style={{ color: 'var(--c-laca)', fontSize: '0.8rem' }}>{err}</div>}
    </div>
  )
}

// ── Catálogo con costos (§7.4 «sin precio») ───────────────────────────────────────────────────────────────────────
function Catalogo({ costos, costoAMano, local, ocupado, correr }: {
  costos: CostoProducto[]; costoAMano: boolean; local: (id: string) => string; ocupado: boolean; correr: Correr
}) {
  const [manual, setManual] = useState<Record<string, string>>({})
  if (!costos.length) return <p style={{ opacity: 0.7 }}>Todavía no hay productos en el catálogo: se crean desde una línea de la cola.</p>
  const sin = costos.filter(p => p.activo && p.sin_precio)
  return (
    <>
      <div className="vt-sl">Catálogo con costo de referencia</div>
      {sin.length > 0 && (
        <p data-bloque="sin-precio" style={{ fontSize: '0.8rem', color: 'var(--c-laca)' }}>
          Sin precio ({sin.length}): {sin.map(p => p.nombre).join(', ')}. No se valorizan en cero: se cargan al llegar la primera compra{costoAMano ? ' o a mano' : ''}.
        </p>
      )}
      <div className="vt-tbl-wrap"><table className="vt-tbl">
        <thead><tr><th>Producto</th><th>Unidad</th><th>Categoría</th><th className="r">Referencia</th><th className="r">Último</th><th>Proveedor</th>
          {costoAMano && <th>Costo a mano</th>}<th></th></tr></thead>
        <tbody>{costos.map(p => {
          const v = manual[p.id] ?? ''
          const err = v ? errorDeNumeros([{ nombre: `Costo de ${p.nombre}`, valor: v, mayorQue: 0 }]) : null
          return (
            <tr key={p.id} data-producto={p.id} style={p.activo ? undefined : { opacity: 0.5 }}>
              <td style={ENVUELVE}>{p.nombre}{local(p.location_id)}{p.activo ? '' : ' (inactivo)'}</td>
              <td>{nUnidad(p.unidad)}</td>
              <td>{CATEGORIA_TEXTO[p.categoria as keyof typeof CATEGORIA_TEXTO] ?? p.categoria}</td>
              <td className="r">{p.sin_precio
                ? <span data-sin-precio style={{ color: 'var(--c-laca)', fontWeight: 600 }}>sin precio</span>
                : <>{costoTexto(p.referencia)}<div style={{ fontSize: '0.7rem', color: 'var(--c-gris)' }}>{p.fuente ? FUENTE[p.fuente] : ''}</div></>}</td>
              <td className="r">{p.ultimo === null ? '—' : costoTexto(p.ultimo)}<div style={{ fontSize: '0.7rem', color: 'var(--c-gris)' }}>{p.ultimo_fecha ?? ''}</div></td>
              <td style={ENVUELVE}>{p.ultimo_proveedor ?? '—'}</td>
              {costoAMano && (
                <td style={{ whiteSpace: 'nowrap' }}>
                  <input aria-label={`Costo a mano de ${p.nombre}`} type="text" inputMode="decimal" size={7}
                    placeholder={p.costo_manual !== null ? String(p.costo_manual) : '₡ sin IVA'} value={v}
                    onChange={e => setManual({ ...manual, [p.id]: e.target.value })} />{' '}
                  <button className="tips-btn-ghost" disabled={ocupado || !v || !!err}
                    onClick={() => void correr(`m${p.id}`, () => costoManual(p.id, numeroDe(v)), `Listo: costo a mano de ${p.nombre}.`)}>Guardar</button>
                  {p.costo_manual !== null && <button className="tips-btn-ghost" disabled={ocupado}
                    onClick={() => void correr(`m${p.id}`, () => costoManual(p.id, null), `Listo: se quitó el costo a mano de ${p.nombre}.`)}>Quitar</button>}
                  {err && <div style={{ color: 'var(--c-laca)', fontSize: '0.75rem' }}>{err}</div>}
                </td>
              )}
              <td><button className="tips-btn-ghost" disabled={ocupado}
                onClick={() => void correr(`a${p.id}`, () => activarProducto(p.id, !p.activo), p.activo ? `${p.nombre} quedó inactivo (no se borra).` : `${p.nombre} volvió a estar activo.`)}>
                {p.activo ? 'Desactivar' : 'Activar'}</button></td>
            </tr>
          )
        })}</tbody>
      </table></div>
    </>
  )
}
