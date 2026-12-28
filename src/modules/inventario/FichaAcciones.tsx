/**
 * Ficha del producto: las acciones, una por bloque (movidas tal cual desde InvProductos, 27-dic; el orden lo arma FichaProducto).
 *  · «Cambiar» una asociación ya aceptada: el editor de «Por factura» y `inv_linea_resolver` (208), que reemplaza la regla y recalcula
 *    las compras. Antes, «Las N compras de esta línea pasan de X a Y…». A OTRO artículo existente pasa por la guarda única (pieza 2).
 *  · Costo a mano (owner y contador) y «Desactivar»/«Activar» (208) · «Editar artículo…» (229: nombre, área, categoría y si se cuenta;
 *    la unidad y la cuenta del P&L no se editan acá) · «Fusionar con otro artículo…» (224, con el freno de I17) y su historial con
 *    «Deshacer» · cuánto trae (222: owner y contador lo cambian; el manager lo ve) · «Se cuenta en Barra y en Cocina» (304, solo owner).
 * La base vuelve a validar rol y local en cada llamada (42501).
 */
import { useEffect, useMemo, useState } from 'react'
import {
  activarProducto, costoManual, crearProducto, deshacerReasignacion, editarProducto, getEditable, getReasignaciones, reasignarProducto, resolverLinea,
  verReasignar, type DetalleProducto,
} from '../../shared/api/invCompras'
import { cambiosDeEdicion, type DatosEditables } from '../../shared/fe/catalogo'
import {
  destinosPosibles, notaContenidoValida, notaDeshacerValida, textoContenido, textoReasignar, type Reasignacion,
  type VistaReasignar,
} from '../../shared/fe/reasignar'
import {
  AREA_TEXTO, AREAS, CATEGORIA_TEXTO, CATEGORIAS, TOPE_COSTO_CRC, UNIDAD_TEXTO, type CostoProducto, type CuentaPl, type ProductoCat, type Unidad,
} from '../../shared/fe/costos'
import { aceptarEnFila, claveGrupo, type ItemAceptar, type RenglonFe } from '../../shared/fe/porFactura'
import { lineaDeRegla, textoConfirmacion, type Asociacion, type Destino } from '../../shared/fe/productosAsociaciones'
import { aConfirmarPorFactor, factorPara, parecidos, propuestaCompleta, type Propuesta } from '../../shared/fe/sugerencias'
import { Editor } from './InvPorFactura'
import { dateCR } from '../../shared/utils'
import { dudaDeMiles, errorDeNumeros, numeroDe, type DudaMiles } from '../../shared/cuadrosNumericos'
import PreguntaMiles from './PreguntaMiles'
import AvisoGuarda from './AvisoGuarda'
import { guardaDeLinea } from '../../shared/fe/guardaIngesta'
import { guardarContenido } from '../../shared/api/invCompras'
import { baseDeUnidad } from '../../shared/fe/contenidoArticulo'
import { textoUnaUnidad, type Guardar } from '../../shared/fe/completarContenido'
import { EditorOtro } from './InvCompletarContenido'
import { compartidosLeer, compartirProducto } from '../../shared/api/invCompartidos'
import { TEXTO_COMPARTIR, frenoCompartir, type Compartido } from './conteo/compartidosLogica'

const ENVUELVE = { minWidth: 0, overflowWrap: 'anywhere' as const }
const nUnidad = (u: string | null | undefined) => (u && u in UNIDAD_TEXTO ? UNIDAD_TEXTO[u as Unidad] : (u ?? ''))
const fx = (v: number) => String(v).replace('.', ',')

// ── 27-dic: el costo a mano y «Desactivar» (estaban en el catálogo repetido del pie de «Líneas y costos») ────────────
export function CostoYEstado({ p, costoAMano, puedeActivar, onListo }: { p: CostoProducto; costoAMano: boolean; puedeActivar: boolean; onListo: (texto: string) => void }) {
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
export function AsociacionCard({ catalogo, a, p, det, puedeCambiar, productos, cuentas, onListo }: {
  catalogo: CostoProducto[]; a: Asociacion; p: CostoProducto; det: DetalleProducto; puedeCambiar: boolean; productos: ProductoCat[]; cuentas: CuentaPl[]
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
          <Editor key={vueltaEditor} r={r} p={prop} productos={productos} cuentas={cuentas} onPropuesta={setProp} costos={catalogo} parecidos={parecidos(r, { productos, reglas: [] })} etiqueta={`la asociación de ${detalle}`} />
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
export function EditarArticulo({ p, catalogo, onListo }: { p: CostoProducto; catalogo: CostoProducto[]; onListo: (texto: string) => void }) {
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
export function SeCuentaEnLasDos({ p, vuelta, onListo }: { p: CostoProducto; vuelta: number; onListo: (texto: string) => void }) {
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
export function PasarAOtro({ p, catalogo, onListo }: { p: CostoProducto; catalogo: CostoProducto[]; onListo: (texto: string) => void }) {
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
export function Historial({ p, catalogo, reasignar, vuelta, onListo }: {
  p: CostoProducto; catalogo: CostoProducto[]; reasignar: boolean; vuelta: number; onListo: (texto: string) => void
}) {
  const [filas, setFilas] = useState<Reasignacion[]>([])
  const [noLeyo, setNoLeyo] = useState(false)
  const [nota, setNota] = useState<Record<string, string>>({})
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let vivo = true
    void getReasignaciones(p.id).then(r => { if (!vivo) return; if (r.ok) setFilas(r.data); setNoLeyo(!r.ok) })
    return () => { vivo = false }
  }, [p.id, vuelta])
  if (noLeyo) return <p role="alert" style={{ color: 'var(--c-laca)' }}>No se pudo leer si se unió con otro producto.</p>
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
export function ContenidoFicha({ p, corrige, pendiente, onListo }: {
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
