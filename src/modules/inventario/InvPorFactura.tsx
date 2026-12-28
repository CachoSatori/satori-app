/**
 * InvPorFactura — «🧮 Líneas y costos» v2, Fase 0 (sin migración). Spec: docs/specs/SPEC-lineas-y-costos-v2.md §2, §3, §8.
 *
 *  · Lista de facturas con líneas por asociar (más nueva primero), con «N de M líneas listas» y filtro por proveedor. En el
 *    celular, una tarjeta por factura con «Abrir» a la vista (en la tabla quedaba fuera de la pantalla; 27-dic).
 *  · Al abrir una: a la izquierda el comprobante DIBUJADO desde los datos (`fe_comprobantes`/`fe_lineas`, por RLS; no
 *    abre Storage), a la derecha las mismas líneas en el mismo orden con su estado: ✓ ya aprendida · 💡 sugerida ·
 *    ✏️ falta un dato. Tocar una línea resalta su renglón en la factura. En teléfono, dos pestañas: «Factura» · «Líneas».
 *  · La sugerencia sale en el cliente (`sugerirLinea`): mismo código con otra unidad → servicio a cuenta → CABYS → nombre
 *    → producto nuevo ya llenado; la conversión, desde `UnidadMedida` (nunca «1» por defecto).
 *  · «Aceptar las N sugeridas» manda EXACTAMENTE lo que está en pantalla. Mig 229 (ítem 42): en UNA transacción
 *    (`inv_lote_aceptar`): entran todas o ninguna, y queda «Deshacer» (un toque) arriba de la lista hasta que se
 *    deshace o se acepta otro lote; el deshacer vuelve exacto lo que nadie cambió después y lo cambiado después no lo
 *    pisa (lo dice). Sin la 229 en la base, en fila por las funciones de la 208, como antes (sin deshacer).
 *    «Cambiar» permite otro producto, otro factor, producto nuevo o «es un gasto» (cuenta).
 *  · Mig 211: una línea de SERVICIO (clasificador único: CABYS primero, unidad exacta) propone CUENTA con su porqué
 *    («por CABYS (servicio)», «por la unidad (Sp)», «cuenta del proveedor»); la división 63 va una por una (D5). Mandarla
 *    a un producto pide confirmar antes («Hacienda la clasifica como servicio…»). La línea de servicio de un proveedor de
 *    servicios confirmado ya tiene cuenta: sale ✓ «cuenta del proveedor».
 *  · Contenido por unidad, pieza 2: toda propuesta a un artículo EXISTENTE (de la cascada o elegida a mano) pasa por la
 *    guarda única (`guardaDePropuesta` → `guardaPresentacion`). Con aviso («otro contenido» o «el nombre no se parece»)
 *    la línea (y todo su grupo) sale del lote y ofrece «Es otro artículo» antes que «Asociar igual» (segundo toque; deja
 *    fila en la bitácora cuando exista la migración 222). Decisión del dueño (ronda 2): «Es ese» ya es el segundo toque
 *    del aviso de NOMBRE: la línea queda con un solo «Aceptar esta», que anota el aviso «nombre». «Otro contenido» sigue
 *    pidiendo el segundo toque.
 * Owner, contador y manager (su local): la base valida rol y local en cada llamada (42501).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  aceptarLote, crearProducto, deshacerLote, getFacturasPorAsociar, LOTE_NO_DISPONIBLE, registrarAsociarIgual, reintentarAsociarIgual, resolverLinea,
  type DatosFacturas,
} from '../../shared/api/invCompras'
import { armarLote, nuevoOp, textoDeshacer, textoLote } from '../../shared/fe/catalogo'
import {
  AREA_TEXTO, AREAS, CATEGORIA_TEXTO, CATEGORIAS, costoTexto, guardaFactor, UNIDAD_TEXTO, UNIDADES,
  type CuentaPl, type GastoEmisor, type GrupoCola, type ProductoCat, type Unidad,
} from '../../shared/fe/costos'
import { aceptarEnFila, conflictosNuevos, itemsGastoFactura, nuevosCompartidos, puedeRecordarGasto, textoSeUne, unificarNombresNuevos, type Factura, type ItemAceptar, type RenglonFe } from '../../shared/fe/porFactura'
// 9-dic: la API de la 217 se carga al usarla (no al montar): así las pantallas y pruebas que no la usan no arman su cliente
const apiGasto = () => import('../../shared/api/feGasto')
import { GastoFactura, RecordadosGasto } from './InvGastoFactura'
import {
  aConfirmarPorDescripcion, aConfirmarPorEmpaque, aConfirmarPorFactor, factorPara, ORIGEN_TEXTO, propuestaCompleta, sugerirLinea, vistaPrevia, type Contexto, type Historial, type Propuesta,
} from '../../shared/fe/sugerencias'
import { aConfirmarPorCodigo, guardaDePropuesta, lineaFe, motivoFueraDeLote, textosGuarda, type GuardaLinea } from '../../shared/fe/guardaIngesta'
import AvisoGuarda from './AvisoGuarda'
import { claseLinea, esDivision63 } from '../../shared/fe/clasificador'
import { dudaDeMiles, errorDeNumeros, numeroDe, type DudaMiles } from '../../shared/cuadrosNumericos'
import PreguntaMiles from './PreguntaMiles'
import NombreProducto from './NombreProducto'
import { useAngosto } from './useAngosto'

const ENVUELVE = { minWidth: 0, overflowWrap: 'anywhere' as const }
const nUnidad = (u: string | null | undefined) => (u && u in UNIDAD_TEXTO ? UNIDAD_TEXTO[u as Unidad] : (u ?? ''))
const TIPO: Record<string, string> = { factura: 'Factura electrónica', tiquete: 'Tiquete electrónico', factura_compra: 'Factura de compra',
                                       nota_credito: 'Nota de crédito', nota_debito: 'Nota de débito' }
/** «2.000», «0,75»: miles con punto y decimales con coma (sin depender del Intl del aparato). */
function num(v: number | null, dec = 2): string {
  if (v === null || !Number.isFinite(v)) return '—'
  const [ent, frac = ''] = Math.abs(v).toFixed(dec).split('.')
  const f = frac.replace(/0+$/, '')
  return `${v < 0 ? '-' : ''}${ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}${f ? `,${f}` : ''}`
}
const plata = (v: number | null, moneda: string) => (v === null ? '—' : costoTexto(v, moneda))

interface Props {
  grupos: GrupoCola[]
  /** mig 214: grupos anteriores al corte; no traen facturas, pero un renglón suyo en una factura que entra sigue pendiente */
  historico?: GrupoCola[]
  productos: ProductoCat[]
  cuentas: CuentaPl[]
  ultimoDe: Map<string, number | null>
  local: (id: string) => string
  /** después de guardar: releer la cola (y con ella, esta lista) */
  onHecho: () => void
  /** 9-dic: rol (de `inv_cola`): owner y contador recuerdan/olvidan un proveedor de gasto (217) */
  rol?: string | null
  /** 217: proveedores recordados como gasto (vigentes) */
  gastosEmisor?: GastoEmisor[]
}

export default function InvPorFactura({ grupos, historico = [], productos, cuentas, ultimoDe, local, onHecho, rol = null, gastosEmisor = [] }: Props) {
  const [datos, setDatos] = useState<DatosFacturas | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [abierta, setAbierta] = useState<string | null>(null)
  const [proveedor, setProveedor] = useState('')
  // mig 229: el último lote aceptado en esta pantalla, con su «Deshacer» (un toque)
  const [lote, setLote] = useState<{ id: string; hechas: number } | null>(null)
  const [avisoLote, setAvisoLote] = useState<string | null>(null)
  const [deshaciendo, setDeshaciendo] = useState(false)
  const angosto = useAngosto()
  const firma = useMemo(() => JSON.stringify([grupos.map(g => [g.location_id, g.proveedor, g.llave]),
                                               historico.map(g => [g.location_id, g.proveedor, g.llave])]), [grupos, historico])

  useEffect(() => {
    let vivo = true
    const [pend, hist] = JSON.parse(firma) as [string, string, string][][]
    const aObj = ([location_id, proveedor, llave]: [string, string, string]) => ({ location_id, proveedor, llave })
    // al recargar: si la función de «Asociar igual» no existía, se vuelve a probar (puede haber entrado la migración)
    reintentarAsociarIgual()
    void getFacturasPorAsociar(pend.map(aObj), hist.map(aObj)).then(r => {
      if (!vivo) return
      if (r.ok) { setDatos(r.data); setError(null) } else setError(r.error)
    })
    return () => { vivo = false }
  }, [firma])

  if (error) return <div className="tips-error" style={{ margin: '0.75rem 0' }}><span>{error}</span></div>
  if (!datos) return <div style={{ padding: '1rem', textAlign: 'center', opacity: 0.5 }}>Cargando facturas…</div>

  const provs = [...new Map(datos.facturas.map(f => [f.proveedor, f.emisor_nombre ?? f.proveedor])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0]))
  const lista = datos.facturas.filter(f => !proveedor || f.proveedor === proveedor)
  const actual = abierta ? datos.facturas.find(f => f.id === abierta) ?? null : null

  async function deshacer() {
    if (!lote) return
    setDeshaciendo(true)
    const r = await deshacerLote(lote.id)
    setDeshaciendo(false)
    if (!r.ok) { setAvisoLote(r.error); return }
    setLote(null)
    setAvisoLote(textoDeshacer(r.data))
    onHecho()
  }

  return (
    <div data-bloque="por-factura">
      {(lote || avisoLote) && (
        <div data-bloque="ultimo-lote" className="cd-prov-card" role="status" style={{ padding: '0.5rem 0.75rem', margin: '0.5rem 0', fontSize: '0.85rem' }}>
          {avisoLote && <span>{avisoLote} </span>}
          {lote && (
            <button className="tips-btn-ghost" disabled={deshaciendo} onClick={() => void deshacer()}>
              {deshaciendo ? 'Deshaciendo…' : `Deshacer el lote (${lote.hechas} línea${lote.hechas === 1 ? '' : 's'})`}
            </button>
          )}
        </div>
      )}
      <div className="vt-kpi-grid" style={{ margin: '0.5rem 0 1rem' }}>
        <div className={`vt-kpi${datos.facturas.length ? ' red' : ''}`}>
          <div className="vt-kpi-label">Facturas con líneas por asociar</div><div className="vt-kpi-val">{datos.facturas.length}</div>
        </div>
      </div>
      {actual ? (
        <VistaFactura key={actual.id} f={actual} datos={datos} productos={productos} cuentas={cuentas} ultimoDe={ultimoDe} local={local}
          onVolver={() => setAbierta(null)}
          onSiguiente={() => {
            const i = lista.findIndex(x => x.id === actual.id)
            const sig = lista.slice(i + 1).concat(lista.slice(0, Math.max(i, 0))).find(x => x.id !== actual.id)
            setAbierta(sig ? sig.id : null)
          }}
          onHecho={onHecho}
          onLote={(id, hechas, texto) => { setLote(id ? { id, hechas } : null); setAvisoLote(texto) }}
          onNota={t => setAvisoLote(a => (a ? `${a} ${t}` : t))}
          puedeRecordar={puedeRecordarGasto(rol)}
          recordada={gastosEmisor.find(g => g.location_id === actual.location_id && g.proveedor === actual.proveedor)?.cuenta ?? null} />
      ) : (
        <>
          {provs.length > 1 && (
            <label style={{ fontSize: '0.85rem' }}>Proveedor{' '}
              <select aria-label="Filtrar por proveedor" value={proveedor} onChange={e => setProveedor(e.target.value)}>
                <option value="">Todos</option>
                {provs.map(([id, nombre]) => <option key={id} value={id}>{nombre}</option>)}
              </select>
            </label>
          )}
          {lista.length === 0 ? <p style={{ opacity: 0.7 }}>Todo asociado. 🎉</p> : angosto ? (
            <div data-bloque="facturas-tarjetas" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '0.5rem' }}>
              {lista.map(f => (
                <div key={f.id} data-factura={f.id} className="cd-prov-card" style={{ padding: '0.5rem 0.75rem', fontSize: '0.85rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                  <div style={ENVUELVE}>
                    <strong>{f.emisor_nombre ?? f.proveedor}{local(f.location_id)}{f.tipo === 'nota_credito' ? ' · NC' : ''}</strong>
                    <div>{plata(f.total_comprobante, f.moneda)} · {f.fecha ?? '—'} · …{(f.consecutivo ?? f.clave).slice(-6)}</div>
                    <div style={{ color: 'var(--c-gris)' }}>{f.renglones.length - f.pendientes} de {f.renglones.length} líneas listas</div>
                  </div>
                  <button className="tips-btn-ghost" style={{ flexShrink: 0 }} aria-label={`Abrir ${f.emisor_nombre ?? f.proveedor} ${(f.consecutivo ?? f.clave).slice(-6)}`} onClick={() => setAbierta(f.id)}>Abrir</button>
                </div>
              ))}
            </div>
          ) : (
            <div className="vt-tbl-wrap"><table className="vt-tbl" aria-label="Facturas con líneas por asociar">
              <thead><tr><th>Proveedor</th><th>Fecha</th><th>N.º</th><th className="r">Total</th><th>Avance</th><th></th></tr></thead>
              <tbody>{lista.map(f => (
                <tr key={f.id} data-factura={f.id}>
                  <td style={ENVUELVE}>{f.emisor_nombre ?? f.proveedor}{local(f.location_id)}{f.tipo === 'nota_credito' ? ' · NC' : ''}</td>
                  <td>{f.fecha ?? '—'}</td>
                  <td>…{(f.consecutivo ?? f.clave).slice(-6)}</td>
                  <td className="r">{plata(f.total_comprobante, f.moneda)}</td>
                  <td>{f.renglones.length - f.pendientes} de {f.renglones.length} líneas listas</td>
                  <td><button className="tips-btn-ghost" onClick={() => setAbierta(f.id)}>Abrir</button></td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </>
      )}
      {!actual && (
        <RecordadosGasto gastos={gastosEmisor} cuentas={cuentas} local={local} puedeOlvidar={puedeRecordarGasto(rol)}
          onOlvidar={async (id, nota) => {
            const r = await apiGasto().then(m => m.deshacerGastoEmisor(id, nota), () => ({ ok: false as const, error: 'No se pudo olvidar: sin conexión.' }))
            if (!r.ok) return r.error
            setAvisoLote('Proveedor olvidado: sus líneas sin asociar vuelven a «Por factura».')
            onHecho()
            return null
          }} />
      )}
      {datos.sinFactura > 0 && (
        <p style={{ fontSize: '0.8rem', color: 'var(--c-gris)' }}>
          {datos.sinFactura} grupo(s) de líneas pendientes están en facturas más viejas que no se cargaron: aparecen al ir resolviendo estas.
        </p>
      )}
    </div>
  )
}

// ── Una factura abierta: comprobante a la izquierda, líneas a la derecha ──────────────────────────────────────────
interface PropsVista {
  f: Factura
  datos: DatosFacturas
  productos: ProductoCat[]
  cuentas: CuentaPl[]
  ultimoDe: Map<string, number | null>
  local: (id: string) => string
  onVolver: () => void
  onSiguiente: () => void
  onHecho: () => void
  /** mig 229: se aceptó un lote (id null: sin deshacer, p. ej. «sin cambios») */
  onLote?: (id: string | null, hechas: number, texto: string) => void
  /** 9-dic: un texto más para el aviso de arriba de la lista (p. ej. «quedó recordado el proveedor») */
  onNota?: (texto: string) => void
  /** 9-dic: owner o contador (recordar el proveedor como gasto, 217) */
  puedeRecordar?: boolean
  /** 9-dic: la cuenta ya recordada para este proveedor en este local */
  recordada?: string | null
}
function VistaFactura({ f, datos, productos, cuentas, ultimoDe, local, onVolver, onSiguiente, onHecho, onLote, onNota, puedeRecordar = false, recordada = null }: PropsVista) {
  const angosto = useAngosto()
  const [pestana, setPestana] = useState<'factura' | 'lineas'>('lineas')
  const [resaltada, setResaltada] = useState<number | null>(null)
  const [cambios, setCambios] = useState<Record<string, Propuesta>>({})
  const [editando, setEditando] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [aviso, setAviso] = useState<string | null>(null)
  // ronda 2 (decisión del dueño): «Es ese» confirma el aviso de NOMBRE de ese artículo en ese grupo (grupo → artículo)
  const [esEse, setEsEse] = useState<Record<string, string>>({})

  const ctx: Contexto = useMemo(() => ({
    productos, reglas: datos.reglas, reglasCuenta: datos.reglasCuenta, ultimoDe, tipoCambio: f.tipo_cambio, emisores: datos.emisores,
    cuentaServicios: cuentas.some(c => c.id === 'servicios') ? 'servicios' : null,
  }), [productos, datos, ultimoDe, f.tipo_cambio, cuentas])
  const sugeridas = useMemo(() => {
    const m = new Map<string, Propuesta>()
    for (const r of f.renglones) if (r.pendiente && !m.has(r.grupo)) m.set(r.grupo, sugerirLinea(r, ctx))
    return m
  }, [f, ctx])
  const propuestaDe = useCallback((g: string): Propuesta => cambios[g] ?? sugeridas.get(g) ?? { tipo: 'nada' }, [cambios, sugeridas])
  const prodPorId = useMemo(() => new Map(productos.map(p => [p.id, p])), [productos])

  // ronda 2: dos productos NUEVOS con el mismo nombre y distinta unidad no se aceptan: quedan ✏️ hasta decidir
  const conflictos = conflictosNuevos(f.renglones.filter(r => r.pendiente).map(r => ({ r, p: propuestaDe(r.grupo) }))
    .flatMap(({ r, p }) => (p.tipo === 'nuevo' && p.nuevo.unidad ? [{ grupo: r.grupo, local: r.location_id, nombre: p.nuevo.nombre, unidad: p.nuevo.unidad }] : [])))
  // cola (7): mismo nombre y MISMA unidad en otra línea → al aceptar se crea un solo artículo; la tarjeta lo dice
  const compartidos = nuevosCompartidos(f.renglones.filter(r => r.pendiente).map(r => ({ r, p: propuestaDe(r.grupo) }))
    .flatMap(({ r, p }) => (p.tipo === 'nuevo' && p.nuevo.unidad ? [{ grupo: r.grupo, local: r.location_id, nombre: p.nuevo.nombre, unidad: p.nuevo.unidad, numero_linea: r.numero_linea }] : [])))
  const itemDe = (r: RenglonFe): ItemAceptar | null => {
    const p = propuestaDe(r.grupo)
    if (!r.pendiente || conflictos.has(r.grupo) || !propuestaCompleta(p)) return null
    const linea = { local: r.location_id, proveedor: r.proveedor, codigo: r.codigo, cabys: r.cabys, detalle: r.detalle, unidad: r.unidad_llave }
    if (p.tipo === 'producto') return { grupo: r.grupo, numero_linea: r.numero_linea, linea, decision: { tipo: 'producto', producto_id: p.producto_id, factor: p.factor as number } }
    if (p.tipo === 'nuevo') return { grupo: r.grupo, numero_linea: r.numero_linea, linea, decision: { tipo: 'nuevo', nuevo: p.nuevo, factor: p.factor as number } }
    if (p.tipo === 'cuenta') return { grupo: r.grupo, numero_linea: r.numero_linea, linea, decision: { tipo: 'cuenta', cuenta: p.cuenta } }
    return null
  }
  const soloUno = (g: string) => { const p = propuestaDe(g); return (p.tipo === 'producto' || p.tipo === 'cuenta') && !!p.soloUnoPorUno }
  // pieza 2: LA guarda de presentación, para lo que propone la cascada y para lo elegido a mano (con el factor de ahora)
  const guardaDe = (r: RenglonFe): GuardaLinea | null => (r.pendiente ? guardaDePropuesta(r, propuestaDe(r.grupo), id => prodPorId.get(id)) : null)
  // ronda 2: un grupo (renglones iguales, una sola decisión) con CUALQUIER renglón con aviso queda entero fuera del lote
  const grupoConAviso = new Set(f.renglones.filter(r => guardaDe(r)?.fueraDeLote).map(r => r.grupo))
  const nombreConfirmado = (r: RenglonFe) => {
    const p = propuestaDe(r.grupo)
    return guardaDe(r)?.aviso === 'nombre' && p.tipo === 'producto' && esEse[r.grupo] === p.producto_id
  }
  // lo que se manda en bloque: los grupos pendientes completos, sin conflicto y sin ningún motivo para ir uno por uno
  // (solo uno por uno, factor a confirmar, «¿O es X?» sin resolver, aviso de la guarda), en el orden de la factura
  const aAceptar: ItemAceptar[] = []
  const vistos = new Set<string>()
  for (const r of f.renglones) {
    if (!r.pendiente || vistos.has(r.grupo)) continue
    vistos.add(r.grupo)
    const it = itemDe(r)
    if (it && !grupoConAviso.has(r.grupo) && !motivoFueraDeLote(r, propuestaDe(r.grupo), id => prodPorId.get(id)?.unidad, guardaDe(r))) aAceptar.push(it)
  }

  // mig 229: el mismo op en un reintento sin señal (la base no duplica); se renueva después de una respuesta de la base
  const opRef = useRef<string | null>(null)
  async function aceptarTodas(items: ItemAceptar[]): Promise<boolean> {
    const armado = armarLote(unificarNombresNuevos(items))
    if ('error' in armado) { setAviso(armado.error); return false }
    setOcupado(true); setAviso(null)
    const op = opRef.current ?? nuevoOp()
    opRef.current = op
    const r = await aceptarLote(armado.local, armado.items, op)
    if (!r.ok && r.error === LOTE_NO_DISPONIBLE) {
      // la base todavía no tiene la 229: como antes (en fila, sin deshacer)
      opRef.current = null
      setOcupado(false)
      return aceptar(items)
    }
    setOcupado(false)
    if (!r.ok) {
      // un error de la base (permiso, dato) no se reintenta con el mismo op; uno de red sí
      if (!r.error.startsWith('No se pudo aceptar')) opRef.current = null
      setAviso(r.error)
      return false
    }
    opRef.current = null
    const texto = textoLote(r.data)
    if (onLote) onLote(r.data.resultado === 'sin_cambios' ? null : r.data.id, r.data.hechas, texto)
    else setAviso(texto)
    if (r.data.hechas > 0) onHecho()
    return true
  }

  // 9-dic (D3): «Es gasto o equipo → a una cuenta»: toda la factura (lo pendiente) a UNA cuenta por el mismo lote; si se
  // pidió, además el proveedor queda recordado (217). El lote va primero: si falla, no se recuerda nada.
  async function mandarAGasto(cuenta: string, recordar: boolean) {
    const { items } = itemsGastoFactura(f, cuenta)
    if (!items.length) return
    const ok = await aceptarTodas(items)
    if (!ok || !recordar) return
    setOcupado(true)
    const r = await apiGasto().then(m => m.confirmarGastoEmisor(f.location_id, f.proveedor, cuenta), () => ({ ok: false as const, error: 'sin conexión' }))
    setOcupado(false)
    const nombre = cuentas.find(c => c.id === cuenta)?.nombre ?? cuenta
    const texto = r.ok
      ? `Quedó recordado: lo que llegue de este proveedor va a ${nombre}. «Deshacer el lote» no lo olvida: eso, en «Proveedores que van solos a una cuenta de gasto».`
      : `Las líneas quedaron en ${nombre}, pero no se pudo recordar el proveedor: ${r.error}`
    if (onNota) onNota(texto); else setAviso(texto)
    if (r.ok) onHecho()
  }

  async function aceptar(items: ItemAceptar[], igual?: { linea: string; producto: string; aviso: NonNullable<GuardaLinea['aviso']> }): Promise<boolean> {
    setOcupado(true); setAviso(null)
    const r = await aceptarEnFila(items, { crearProducto, resolverLinea })
    // «Asociar igual» (D10): la fila de la bitácora, solo si la asociación entró. Sin la 222 no deja fila y no frena nada.
    const reg = igual && !r.frenoEn && r.hechas > 0 ? await registrarAsociarIgual(igual.linea, igual.producto, igual.aviso) : null
    setOcupado(false)
    setAviso(r.frenoEn
      ? `Se frenó en la línea ${r.frenoEn.numero_linea}: ${r.frenoEn.error}${r.hechas ? ` Las ${r.hechas} anteriores quedaron guardadas.` : ''}`
      : `Listo: ${r.hechas} asociada(s). Las facturas siguientes del mismo proveedor entran solas.${reg?.registrado ? ' Quedó anotado que se asoció igual.' : ''}`
        + `${reg?.fallo ? ' No se pudo anotar que se asoció igual (la asociación sí quedó).' : ''}`)
    // si se creó un producto y después se frenó, el reintento tiene que ver el catálogo nuevo (si no, choca con el nombre)
    if (r.creados > 0 && r.frenoEn) setCambios(c => Object.fromEntries(Object.entries(c).filter(([, p]) => p.tipo !== 'nuevo')))
    if (r.hechas > 0 || r.creados > 0) onHecho()
    return !r.frenoEn
  }

  const verFactura = !angosto || pestana === 'factura'
  const verLineas = !angosto || pestana === 'lineas'
  return (
    <div data-factura-abierta={f.id}>
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '0.5rem' }}>
        <button className="tips-btn-ghost" onClick={onVolver}>← Facturas</button>
        <strong style={ENVUELVE}>{f.emisor_nombre ?? f.proveedor}{local(f.location_id)} · {f.fecha ?? '—'}</strong>
        <GastoFactura f={f} cuentas={cuentas} puedeRecordar={puedeRecordar} recordada={recordada} ocupado={ocupado}
          onMandar={(cuenta, recordar) => void mandarAGasto(cuenta, recordar)} />
      </div>
      {angosto && (
        <div className="vt-nav-tabs" role="tablist">
          {(['factura', 'lineas'] as const).map(p => (
            <button key={p} role="tab" aria-selected={pestana === p} className={`vt-nav-tab ${pestana === p ? 'active' : ''}`} onClick={() => setPestana(p)}>
              {p === 'factura' ? 'Factura' : 'Líneas'}
            </button>
          ))}
        </div>
      )}
      {aviso && <div className="tips-error" role="status" style={{ margin: '0.5rem 0' }}><span>{aviso}</span></div>}
      <div style={{ display: 'grid', gridTemplateColumns: angosto ? '1fr' : 'minmax(0, 1fr) minmax(0, 1fr)', gap: '1rem', alignItems: 'start' }}>
        {verFactura && <Comprobante f={f} resaltada={resaltada} />}
        {verLineas && (
          <div data-bloque="lineas-factura">
            {f.renglones.map(r => (
              <LineaCard key={r.numero_linea} r={r} f={f} p={r.pendiente ? propuestaDe(r.grupo) : null} datos={datos} prodPorId={prodPorId}
                productos={productos.filter(p => p.location_id === r.location_id)} cuentas={cuentas} ultimoDe={ultimoDe}
                resaltada={resaltada === r.numero_linea} editando={editando === r.grupo && r.pendiente}
                conflicto={conflictos.has(r.grupo)} seUneCon={conflictos.has(r.grupo) ? null : (compartidos.get(r.grupo) ?? null)} soloUno={r.pendiente && soloUno(r.grupo)} guarda={guardaDe(r)} ocupado={ocupado}
                nombreConfirmado={nombreConfirmado(r)} otraLineaAvisa={grupoConAviso.has(r.grupo) && !guardaDe(r)?.fueraDeLote}
                onEsEse={id => setEsEse(m => ({ ...m, [r.grupo]: id }))}
                onAceptarEsta={(() => { const it = itemDe(r); return it && !ocupado ? () => void aceptar([it]) : null })()}
                onAsociarIgual={(() => {
                  const it = itemDe(r); const g = guardaDe(r); const p = propuestaDe(r.grupo)
                  if (!it || !g?.aviso || p.tipo !== 'producto') return null
                  const igual = { linea: lineaFe(f.clave, r.numero_linea), producto: p.producto_id, aviso: g.aviso }
                  return () => void aceptar([it], igual)
                })()}
                onTocar={() => setResaltada(r.numero_linea)}
                onCambiar={() => setEditando(editando === r.grupo ? null : r.grupo)}
                onPropuesta={p => setCambios(c => ({ ...c, [r.grupo]: p }))} />
            ))}
          </div>
        )}
      </div>
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.75rem' }}>
        <button className="tips-btn" disabled={ocupado || aAceptar.length === 0} onClick={() => void aceptarTodas(aAceptar)}>
          {ocupado ? 'Guardando…' : `Aceptar las ${aAceptar.length} sugeridas`}
        </button>
        <button className="tips-btn-ghost" disabled={ocupado} onClick={onSiguiente}>Siguiente factura</button>
      </div>
    </div>
  )
}

// ── El comprobante dibujado desde los datos ───────────────────────────────────────────────────────────────────────
function Comprobante({ f, resaltada }: { f: Factura; resaltada: number | null }) {
  return (
    <div data-bloque="comprobante" className="cd-prov-card" style={{ padding: '0.75rem 1rem', fontSize: '0.8rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
        <strong style={ENVUELVE}>{f.emisor_nombre ?? '—'}</strong><span>{TIPO[f.tipo] ?? f.tipo}</span>
      </div>
      <div style={{ color: 'var(--c-gris)' }}>Fecha {f.fecha ?? '—'} · consecutivo {f.consecutivo ?? '—'} · clave …{f.clave.slice(-10)} · {f.moneda}</div>
      <div className="vt-tbl-wrap" style={{ marginTop: '0.5rem' }}><table className="vt-tbl" aria-label="Detalle de la factura">
        <thead><tr><th>#</th><th>Código</th><th>Detalle</th><th className="r">Cant.</th><th>Unid.</th><th className="r">Precio</th>
          <th className="r">Desc.</th><th className="r">IVA</th><th className="r">Total</th></tr></thead>
        <tbody>{f.renglones.map(r => (
          <tr key={r.numero_linea} data-renglon={r.numero_linea} data-resaltado={resaltada === r.numero_linea ? 'si' : undefined}
            style={resaltada === r.numero_linea ? { background: 'var(--c-oro-suave, rgba(201,162,39,0.18))' } : undefined}>
            <td>{r.numero_linea}</td><td style={ENVUELVE}>{r.codigo ?? '—'}</td><td style={ENVUELVE}>{r.detalle ?? '—'}</td>
            <td className="r">{num(r.cantidad, 3)}</td><td>{r.unidad_comercial ?? r.unidad ?? '—'}</td>
            <td className="r">{plata(r.precio_unitario, f.moneda)}</td><td className="r">{r.descuento ? plata(r.descuento, f.moneda) : '—'}</td>
            <td className="r">{r.impuesto_tarifa !== null ? `${num(r.impuesto_tarifa)} %` : '—'}</td>
            <td className="r">{plata(r.total_linea ?? r.subtotal, f.moneda)}</td>
          </tr>
        ))}</tbody>
      </table></div>
      <div style={{ textAlign: 'right', marginTop: '0.4rem' }}>
        <div>Venta neta {plata(f.total_venta_neta, f.moneda)}{f.total_descuentos ? ` · descuentos ${plata(f.total_descuentos, f.moneda)}` : ''}</div>
        <div>IVA {plata(f.total_impuesto, f.moneda)}</div>
        <div><strong>Total {plata(f.total_comprobante, f.moneda)}</strong></div>
      </div>
    </div>
  )
}

// ── Una línea con su estado y su propuesta ───────────────────────────────────────────────────────────────────────
interface PropsLinea {
  r: RenglonFe
  f: Factura
  p: Propuesta | null
  datos: DatosFacturas
  prodPorId: Map<string, ProductoCat>
  productos: ProductoCat[]
  cuentas: CuentaPl[]
  ultimoDe: Map<string, number | null>
  resaltada: boolean
  editando: boolean
  /** otra línea propone un producto nuevo con el mismo nombre y otra unidad */
  conflicto: boolean
  /** cola (7): otras líneas de esta factura que proponen el mismo producto nuevo con la misma unidad, y el nombre que queda */
  seUneCon: { otras: number[]; nombre: string } | null
  /** 💡 que no entra en bloque (CABYS con nombre muy distinto): se acepta acá */
  soloUno: boolean
  /** pieza 2: la guarda de presentación de la propuesta (null si no propone un artículo existente) */
  guarda: GuardaLinea | null
  ocupado: boolean
  onAceptarEsta: (() => void) | null
  /** segundo toque de «Asociar igual»; null si todavía falta un dato */
  onAsociarIgual: (() => void) | null
  /** ronda 2: el aviso de nombre ya se confirmó con «Es ese» (un solo «Aceptar esta», que lo anota) */
  nombreConfirmado: boolean
  /** ronda 2: otro renglón del mismo grupo tiene aviso: se decide en ése */
  otraLineaAvisa: boolean
  onEsEse: (productoId: string) => void
  onTocar: () => void
  onCambiar: () => void
  onPropuesta: (p: Propuesta) => void
}
function LineaCard({ r, f, p, datos, prodPorId, productos, cuentas, ultimoDe, resaltada, editando, conflicto, seUneCon, soloUno, guarda, ocupado, onAceptarEsta, onAsociarIgual,
                    nombreConfirmado, otraLineaAvisa, onEsEse, onTocar, onCambiar, onPropuesta }: PropsLinea) {
  // ronda 2: «Es otro artículo» abre el editor y le pone el foco (también si ya estaba abierto)
  const editorRef = useRef<HTMLDivElement>(null)
  const [enfocar, setEnfocar] = useState(0)
  useEffect(() => { if (enfocar && editando) editorRef.current?.querySelector<HTMLElement>('select, input')?.focus() }, [enfocar, editando])
  const nombre = r.detalle ?? r.codigo ?? `Línea ${r.numero_linea}`
  const cuentaTxt = (id: string) => cuentas.find(c => c.id === id)?.nombre ?? id
  let estado: 'aprendida' | 'sugerida' | 'falta'
  let texto: React.ReactNode
  if (!p) {
    estado = 'aprendida'
    const rp = datos.reglas.find(x => x.location_id === r.location_id && x.proveedor === r.proveedor && x.llave === r.llave)
    const rc = datos.reglasCuenta.find(x => x.location_id === r.location_id && x.proveedor === r.proveedor && x.llave === r.llave)
    // 211: línea de servicio de un proveedor de servicios confirmado (no división 63): toma la cuenta del proveedor
    const em = !rp && !rc && claseLinea(r.cabys, r.unidad) && !esDivision63(r.cabys)
      ? (datos.emisores ?? []).find(x => x.location_id === r.location_id && x.cedula === r.proveedor && x.es_servicio && x.cuenta_pl) : undefined
    texto = rp ? <>ya aprendida → <NombreProducto id={rp.producto_id} nombre={prodPorId.get(rp.producto_id)?.nombre ?? 'producto'} /> (× {num(rp.factor, 6)})</>
      : rc ? <>ya aprendida → cuenta {cuentaTxt(rc.cuenta_pl)}</>
      : em?.cuenta_pl ? <>servicio → cuenta {cuentaTxt(em.cuenta_pl)} · cuenta del proveedor</> : <>ya aprendida</>
  } else {
    estado = propuestaCompleta(p) && !conflicto ? 'sugerida' : 'falta'
    texto = <>
      <Resumen r={r} f={f} p={p} prodPorId={prodPorId} cuentaTxt={cuentaTxt} ultimoDe={ultimoDe} />
      {conflicto && <div data-bloque="conflicto">Otra línea de esta factura propone un producto nuevo con el mismo nombre y otra unidad: elegí con «Cambiar» (otro nombre o el producto).</div>}
      {p.tipo === 'nuevo' && seUneCon && <div data-bloque="se-une">{textoSeUne(seUneCon.nombre, seUneCon.otras)}</div>}
      {(() => {
        // ronda 2: el factor (propuesto o escrito a mano) contradice la medida de la descripción: a confirmar, sin bloquear
        const duda = aConfirmarPorFactor(r, p, id => prodPorId.get(id)?.unidad)
        if (!duda) return null
        return <div data-bloque="factor-descripcion">A confirmar: {duda}. Revisá el factor y aceptala en esta línea (no entra en «Aceptar las N sugeridas»).</div>
      })()}
      {(() => {
        // hallazgos 403 y 286: «Unid» con unidad comercial de empaque y factor 1 (puede ser 1 de verdad: se acepta en su línea)
        const empaque = aConfirmarPorEmpaque(r, p, id => prodPorId.get(id)?.unidad)
        if (!empaque) return null
        return <div data-bloque="empaque-factor-1">A confirmar: {empaque}. Revisá cuántas unidades trae y aceptala en esta línea (no entra en «Aceptar las N sugeridas»).</div>
      })()}
      {/* pieza 2 (reemplaza la «otra presentación» de AUD-286): otro contenido o un nombre que no se parece; nunca en lote */}
      {guarda?.fueraDeLote && (nombreConfirmado ? (
        <div data-bloque="guarda-presentacion" data-aviso="nombre" data-confirmado="es-ese">
          {textosGuarda(guarda).join(' ')} Lo confirmaste con «Es ese»: aceptala en esta línea (no entra en «Aceptar las N sugeridas»).
        </div>
      ) : (
        <AvisoGuarda guarda={guarda} ocupado={ocupado} onAsociarIgual={onAsociarIgual}
          onEsOtro={() => { if (!editando) onCambiar(); setEnfocar(n => n + 1) }} />
      ))}
      {(() => {
        // ronda 2 del #482: coincide solo por el nombre limpio y se quitó un código de modelo: a confirmar, fuera del lote
        const porque = aConfirmarPorCodigo(p)
        // menores del #482: un artículo nuevo cuyo nombre quedó solo el código: se le pone nombre con «Cambiar»
        const sigue = p.tipo === 'nuevo' ? 'Ponele nombre con «Cambiar» y aceptala en esta línea' : 'Aceptala en esta línea si es el mismo'
        return porque ? <div data-bloque="codigo-quitado">A confirmar: {porque} {sigue} (no entra en «Aceptar las N sugeridas»).</div> : null
      })()}
      {otraLineaAvisa && <div data-bloque="grupo-con-aviso">Otra línea igual de esta factura tiene un aviso: se decide en esa (no entra en «Aceptar las N sugeridas»).</div>}
      {(() => {
        const porque = aConfirmarPorDescripcion(p)
        if (!porque) return null
        return (p.tipo === 'producto' || p.tipo === 'nuevo') && p.factor !== null
          ? <div data-bloque="a-confirmar">A confirmar: {porque}. Revisá el factor y aceptala en esta línea (no entra en «Aceptar las N sugeridas»).</div>
          : <div data-bloque="a-confirmar">No se propone el factor desde la descripción: {porque}.</div>
      })()}
      {(() => {
        // paso 4 sin propuesta: el único producto del mismo CABYS con un nombre distinto se ofrece, no se propone
        const alt = (p.tipo === 'producto' || p.tipo === 'nuevo') && p.alternativa ? prodPorId.get(p.alternativa) : undefined
        if (!alt) return null
        const usar = () => {
          // elegido a mano: la guarda la corre la tarjeta sobre la propuesta (guardaDePropuesta, punto «a_mano»)
          const { factor, leidoDelNombre, leido } = factorPara(r, alt.unidad, { ultimo: ultimoDe.get(alt.id) ?? null, tipoCambio: f.tipo_cambio })
          onPropuesta({ tipo: 'producto', producto_id: alt.id, factor, origen: 'manual', leidoDelNombre, ...(leido ? { leido } : {}) })
          onEsEse(alt.id)
        }
        const nuevo = () => { if (p.tipo === 'producto' || p.tipo === 'nuevo') onPropuesta({ ...p, alternativa: undefined }) }
        return (
          <div data-bloque="alternativa">
            ¿O es «{alt.nombre}»? Tiene el mismo CABYS, pero el nombre no se parece: no se propone. Elegí antes de aceptar (no entra en «Aceptar las N sugeridas»).{' '}
            <button className="tips-btn-ghost" onClick={e => { e.stopPropagation(); usar() }}>Es ese</button>{' '}
            <button className="tips-btn-ghost" onClick={e => { e.stopPropagation(); nuevo() }}>{p.tipo === 'nuevo' ? 'Producto nuevo' : 'No, es lo propuesto'}</button>
          </div>
        )
      })()}
      {soloUno && (p?.tipo === 'cuenta'
        ? <div data-bloque="solo-uno">Comida o bebida servida (CABYS 63): puede ser para revender. Revisala y aceptala en esta línea (no entra en «Aceptar las N sugeridas»).</div>
        : <div data-bloque="solo-uno">Mismo CABYS pero el nombre no se parece: revisala y aceptala en esta línea (no entra en «Aceptar las N sugeridas»).</div>)}
    </>
  }
  const icono = estado === 'aprendida' ? '✓' : estado === 'sugerida' ? '💡' : '✏️'
  return (
    <div data-linea={r.numero_linea} data-estado={estado} className="cd-prov-card" onClick={onTocar}
      style={{ padding: '0.5rem 0.75rem', marginBottom: '0.5rem', fontSize: '0.82rem', cursor: 'pointer',
               outline: resaltada ? '2px solid var(--c-oro)' : undefined, opacity: estado === 'aprendida' ? 0.75 : 1 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem' }}>
        <span style={ENVUELVE}><span aria-label={estado}>{icono}</span> <strong>{r.numero_linea}. {nombre}</strong></span>
        <span style={{ display: 'flex', gap: '0.3rem' }}>
          {p && onAceptarEsta && !guarda?.fueraDeLote && !otraLineaAvisa && <button className="tips-btn-ghost" onClick={e => { e.stopPropagation(); onAceptarEsta() }}>Aceptar esta</button>}
          {p && nombreConfirmado && guarda?.fueraDeLote && onAsociarIgual && !ocupado && <button className="tips-btn-ghost" onClick={e => { e.stopPropagation(); onAsociarIgual() }}>Aceptar esta</button>}
          {p && <button className="tips-btn-ghost" onClick={e => { e.stopPropagation(); onCambiar() }}>{editando ? 'Listo' : 'Cambiar'}</button>}
        </span>
      </div>
      <div style={{ color: estado === 'falta' ? 'var(--c-laca)' : 'var(--c-gris)' }}>{texto}</div>
      {editando && p && (
        <div ref={editorRef} onClick={e => e.stopPropagation()}>
          <Editor r={r} p={p} productos={productos} cuentas={cuentas} onPropuesta={onPropuesta}
            historial={id => ({ ultimo: ultimoDe.get(id) ?? null, tipoCambio: f.tipo_cambio })} />
        </div>
      )}
    </div>
  )
}

function Resumen({ r, f, p, prodPorId, cuentaTxt, ultimoDe }: {
  r: RenglonFe; f: Factura; p: Propuesta; prodPorId: Map<string, ProductoCat>; cuentaTxt: (id: string) => string; ultimoDe: Map<string, number | null>
}) {
  if (p.tipo === 'nada') return <>Falta elegir qué es (producto o cuenta).</>
  const origen = ` · ${ORIGEN_TEXTO[p.origen]}`
  if (p.tipo === 'cuenta') {
    if (p.motivo) return <span data-bloque="servicio">Servicio → cuenta {p.cuenta ? <strong>{cuentaTxt(p.cuenta)}</strong> : <em>falta elegir la cuenta</em>} · {p.motivo}{p.origen === 'emisor' ? ' · cuenta del proveedor' : ''}</span>
    return <>→ cuenta {cuentaTxt(p.cuenta)}{origen}</>
  }
  const unidad = p.tipo === 'producto' ? prodPorId.get(p.producto_id)?.unidad ?? '' : p.nuevo.unidad
  const quien = p.tipo === 'producto'
    ? <>→ <NombreProducto id={p.producto_id} nombre={prodPorId.get(p.producto_id)?.nombre ?? 'producto'} /></>
    : <>→ nuevo: «{p.nuevo.nombre || '(sin nombre)'}»{p.nuevo.categoria ? ` · ${CATEGORIA_TEXTO[p.nuevo.categoria as keyof typeof CATEGORIA_TEXTO] ?? p.nuevo.categoria}` : ' · falta la categoría'}{p.nuevo.cuenta ? '' : ' · falta la cuenta'}</>
  const prev = vistaPrevia(r, p.factor, f.tipo_cambio)
  const ultimo = p.tipo === 'producto' ? ultimoDe.get(p.producto_id) ?? null : null
  const frenado = prev?.costoCrc != null && guardaFactor(prev.costoCrc, ultimo) === 'a_confirmar'
  return (
    <span data-bloque="propuesta">
      {quien}{origen}
      {p.factor === null
        ? <> · falta el factor: 1 «{r.unidad ?? r.unidad_llave}» = ¿cuántos {nUnidad(unidad) || 'del producto'}?</>
        : prev
          ? <> · {num(r.cantidad, 3)} {r.unidad} → {num(prev.cantidad, 3)} {nUnidad(unidad)} a {prev.costoCrc !== null ? costoTexto(prev.costoCrc) : '—'}/{unidad}</>
          : <> · 1 {r.unidad} = {num(p.factor, 6)} {nUnidad(unidad)} (sin monto legible: sin costo por ahora)</>}
      {p.leido?.texto ? <span data-bloque="leido-descripcion"> · Leído de la descripción: {p.leido.texto}</span> : p.leidoDelNombre ? ' · leído del nombre' : ''}
      {frenado ? <strong style={{ color: 'var(--c-laca)' }}> · ⚠ se aleja más de 3 veces del último ({costoTexto(ultimo)}): va a quedar «a confirmar»</strong> : null}
    </span>
  )
}

// ── «Cambiar»: otro producto, otro factor, producto nuevo o cuenta ────────────────────────────────────────────────
// Exportado: «Productos» (InvProductos) lo reusa para «Cambiar» una asociación ya aceptada. `etiqueta` solo cambia los
// nombres accesibles de los cuadros («de la línea N» por defecto, igual que antes).
export function Editor({ r, p, productos, cuentas, onPropuesta, etiqueta, historial }: {
  r: RenglonFe; p: Propuesta; productos: ProductoCat[]; cuentas: CuentaPl[]; onPropuesta: (p: Propuesta) => void; etiqueta?: string
  /** último costo del producto elegido y tipo de cambio: la guarda ×3 de la confianza alta del factor leído de la descripción */
  historial?: (productoId: string) => Historial
}) {
  const nombre = r.detalle ?? r.codigo ?? `Línea ${r.numero_linea}`
  const de = etiqueta ?? `la línea ${r.numero_linea}`
  const [factorTxt, setFactorTxt] = useState(p.tipo === 'producto' || p.tipo === 'nuevo' ? (p.factor !== null ? String(p.factor) : '') : '')
  // AUD-262: «1.000» tecleado (la pestaña muestra «1 Kg = 1.000 g») no se lee como 1: el factor queda vacío (✏️, fuera de
  // «Aceptar esta» y de «Aceptar las N») hasta elegir mil o uno. Lo que propone la app no pregunta (no pasa por onChange).
  const [duda, setDuda] = useState<DudaMiles | null>(null)
  const destino = p.tipo === 'nada' ? '' : p.tipo
  const errFactor = (p.tipo === 'producto' || p.tipo === 'nuevo')
    ? errorDeNumeros([{ nombre: 'Factor', valor: factorTxt, mayorQue: 0, max: 100000, ejemplo: '1000' }]) : null
  const leerFactor = (txt: string) => {
    const v = numeroDe(txt)
    return v !== null && Number.isFinite(v) && v > 0 && v <= 100000 ? v : null
  }
  // el factor que pone la app (tabla o leído de la descripción) es un número, no algo tecleado: no pregunta «¿mil o uno?»
  const conFactor = (unidad: string, base: Propuesta, productoId?: string) => {
    const { factor, leidoDelNombre, leido } = factorPara(r, unidad, productoId && historial ? historial(productoId) : undefined)
    setFactorTxt(factor !== null ? String(factor) : '')
    setDuda(null)
    return { ...base, factor, leidoDelNombre, leido } as Propuesta
  }
  const nuevoBase = { nombre: '', unidad: '' as const, area: 'general', categoria: '', cuenta: '' }
  return (
    <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginTop: '0.4rem', alignItems: 'center' }}>
      <select aria-label={`Qué es ${nombre}`} value={destino} onChange={e => {
        const d = e.target.value
        // 211: Hacienda la clasifica como servicio → se pregunta antes (uno por uno); «No» la deja como gasto
        if ((d === 'producto' || d === 'nuevo') && claseLinea(r.cabys, r.unidad)
            && !window.confirm('Hacienda la clasifica como servicio. ¿Seguro que es un producto que se cuenta en inventario?\n\nAceptar = Sí, es un producto · Cancelar = No, dejarla como gasto')) return
        if (d === 'cuenta') onPropuesta({ tipo: 'cuenta', cuenta: '', origen: 'manual' })
        else if (d === 'nuevo') onPropuesta({ tipo: 'nuevo', nuevo: p.tipo === 'nuevo' ? p.nuevo : nuevoBase, factor: null, origen: 'manual' })
        else if (d === 'producto') onPropuesta({ tipo: 'producto', producto_id: '', factor: null, origen: 'manual' })
      }}>
        <option value="" disabled>¿Qué es?</option>
        <option value="producto">Producto del catálogo</option>
        <option value="nuevo">Producto nuevo</option>
        <option value="cuenta">Es un gasto, no un producto</option>
      </select>
      {p.tipo === 'producto' && (
        <select aria-label={`Producto para ${nombre}`} value={p.producto_id} onChange={e => {
          const prod = productos.find(x => x.id === e.target.value)
          // elegido a mano: la guarda de presentación la corre quien muestra la propuesta (guardaDePropuesta, punto «a_mano»)
          onPropuesta(prod ? conFactor(prod.unidad, { tipo: 'producto', producto_id: prod.id, factor: null, origen: 'manual' }, prod.id)
                           : { tipo: 'producto', producto_id: '', factor: null, origen: 'manual' })
        }}>
          <option value="">Elegí el producto…</option>
          {productos.map(x => <option key={x.id} value={x.id}>{x.nombre} ({nUnidad(x.unidad)})</option>)}
        </select>
      )}
      {p.tipo === 'nuevo' && (
        <>
          <input aria-label={`Nombre del producto nuevo de ${de}`} placeholder="Nombre" value={p.nuevo.nombre}
            onChange={e => onPropuesta({ ...p, nuevo: { ...p.nuevo, nombre: e.target.value }, origen: 'manual' })} />
          <select aria-label={`Unidad del producto nuevo de ${de}`} value={p.nuevo.unidad}
            onChange={e => onPropuesta(conFactor(e.target.value, { ...p, nuevo: { ...p.nuevo, unidad: e.target.value as Unidad }, origen: 'manual' }))}>
            <option value="">Unidad…</option>{UNIDADES.map(u => <option key={u} value={u}>{UNIDAD_TEXTO[u]}</option>)}
          </select>
          <select aria-label={`Área del producto nuevo de ${de}`} value={p.nuevo.area}
            onChange={e => onPropuesta({ ...p, nuevo: { ...p.nuevo, area: e.target.value }, origen: 'manual' })}>
            {AREAS.map(a => <option key={a} value={a}>{AREA_TEXTO[a]}</option>)}
          </select>
          <select aria-label={`Categoría del producto nuevo de ${de}`} value={p.nuevo.categoria}
            onChange={e => onPropuesta({ ...p, nuevo: { ...p.nuevo, categoria: e.target.value }, origen: 'manual' })}>
            <option value="">Categoría…</option>{CATEGORIAS.map(c => <option key={c} value={c}>{CATEGORIA_TEXTO[c]}</option>)}
          </select>
          <select aria-label={`Cuenta del producto nuevo de ${de}`} value={p.nuevo.cuenta}
            onChange={e => onPropuesta({ ...p, nuevo: { ...p.nuevo, cuenta: e.target.value }, origen: 'manual' })}>
            <option value="">Cuenta…</option>{cuentas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
        </>
      )}
      {(p.tipo === 'producto' || p.tipo === 'nuevo') && (
        <label>1 «{r.unidad ?? r.unidad_llave}» ={' '}
          <input aria-label={`Factor de ${de}`} type="text" inputMode="decimal" size={7} value={factorTxt}
            onChange={e => {
              const d = dudaDeMiles(e.target.value)
              setFactorTxt(e.target.value); setDuda(d)
              onPropuesta({ ...p, factor: d ? null : leerFactor(e.target.value), leidoDelNombre: false, leido: undefined, origen: 'manual' })
            }} />
        </label>
      )}
      {(p.tipo === 'producto' || p.tipo === 'nuevo') && p.leido && (
        <div data-bloque="leido-editor" style={{ width: '100%', fontSize: '0.8rem', color: p.leido.confianza === 'alta' ? 'var(--c-gris)' : 'var(--c-laca)' }}>
          {p.leido.texto && p.factor !== null
            ? <>Leído de la descripción: {p.leido.texto}{p.leido.confianza !== 'alta' ? ` · a confirmar: ${p.leido.porque}` : ''}</>
            : <>No se propone el factor desde la descripción: {p.leido.porque}</>}
        </div>
      )}
      {(p.tipo === 'producto' || p.tipo === 'nuevo') && duda && (
        <div style={{ width: '100%' }}>
          <PreguntaMiles nombre="Factor" d={duda} ocupado={false} onElegir={t => {
            setFactorTxt(t); setDuda(null)
            onPropuesta({ ...p, factor: leerFactor(t), leidoDelNombre: false, leido: undefined, origen: 'manual' })
          }} />
        </div>
      )}
      {p.tipo === 'cuenta' && (
        <select aria-label={`Cuenta para ${nombre}`} value={p.cuenta} onChange={e => onPropuesta({ tipo: 'cuenta', cuenta: e.target.value, origen: 'manual' })}>
          <option value="">Elegí la cuenta…</option>{cuentas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
        </select>
      )}
      {errFactor && factorTxt !== '' && <div style={{ color: 'var(--c-laca)', fontSize: '0.8rem', width: '100%' }}>{errFactor}</div>}
    </div>
  )
}
