/**
 * Ficha única del producto (PR N del plan de compras y stock, 27-dic). Contesta sin salir: cuánto hay y de qué día es el conteo,
 * cuánto cuesta y si saltó, qué se gastó en el último período; y abajo, cerradas, a quién se compra, dónde se cuenta, quién lo usa y
 * qué le falta. Reemplaza el detalle de InvProductos; se abre tocando el nombre del producto (NombreProducto + ConFicha).
 *
 *  · Solo datos que ya existen (shared/api/fichaProducto.ts), con los permisos de hoy: owner, contador y manager de su local.
 *  · El título de cada sección ya contesta, así que ese dato se lee al abrir la ficha, todo a la vez y cada uno por su lado; lo que va
 *    adentro (cada asociación, el historial) se lee al abrir la sección. Una lectura que falla lo dice y se reintenta sola; las otras
 *    siguen. El Recetario y «Consumo» se leen una vez y los comparten las fichas de la misma pantalla (5 minutos).
 *  · «Hay» es el último conteo aprobado de ESE producto, aunque el área haya cerrado a medias; si ese día faltó uno de sus lugares, no
 *    se da por total y dice cuál.
 *  · Nada desconocido es cero: «—» con su motivo, o «sin comprobar». Un conteo viejo dice su fecha y hace cuánto fue.
 *  · «Diferencia»: hoy la base solo sabe cuánto se gastó; cuánto DEBIÓ gastarse llega con la migración 322 (#688). Se dice así.
 *  · Las acciones (FichaAcciones) siguen todas, con el mismo permiso: «Cambiar» una asociación en «Se compra a», «Se cuenta en Barra y
 *    en Cocina» en «Se cuenta en», y el resto en «Cambiar este producto».
 */
import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { getDetalleProducto, type Resultado } from '../../shared/api/invCompras'
import { leerCompras, leerContados, leerConteo, leerLugares, leerSeCuenta, leerUsos, type Compartido } from '../../shared/api/fichaProducto'
import {
  cantidadTexto, conMas, conUnidad, diaTexto, diasEntre, DIAS_CONTEO_VIEJO, haceTexto, llegoDesde, lugaresTexto, porQueSinPrecio, proveedoresDe, queEs, queLeFalta,
  resumenFalta, resumenUsos, saltoDeCosto, ultimoPorLugar, unaUnidad, type Contado, type Conteo, type LugarProducto, type Usos,
} from '../../shared/fe/fichaProducto'
import { puedeEditar } from '../../shared/fe/catalogo'
import { puedeReasignar } from '../../shared/fe/reasignar'
import { baseDeUnidad } from '../../shared/fe/contenidoArticulo'
import { puedeCorregir, textoUnaUnidad } from '../../shared/fe/completarContenido'
import { AREA_TEXTO, costoTexto, FUENTE_TEXTO, type CostoProducto, type CuentaPl, type ProductoCat } from '../../shared/fe/costos'
import { vistaCompra } from '../../shared/fe/productosAsociaciones'
import { cantidadTexto as cantidadReceta } from '../recetario/fichas/fichasLogica'
import { colonesTexto } from './conteo/consumoLogica'
import { NOMBRE_AREA } from './conteo/conteoLogica'
import { Boton, Cifra, Cifras } from '../../shared/ui/estandar'
import { todayCR } from '../../shared/utils'
import { AsociacionCard, ContenidoFicha, CostoYEstado, EditarArticulo, Historial, PasarAOtro, SeCuentaEnLasDos } from './FichaAcciones'
import { LecturasFicha } from './fichaContexto'
import './ficha.css'

const ROLES_CAMBIAR = ['owner', 'contador', 'manager']
const COSTO_A_MANO = ['owner', 'contador']
/** Recetas que se dibujan de entrada en «Lo usan». */
const TOPE_RECETAS = 12
const fx = (v: number) => String(v).replace('.', ',')
const pctTexto = (v: number) => cantidadTexto(Math.abs(v))
const ESTADO_TEXTO: Record<string, string> = { vigente: 'cuenta', a_confirmar: 'a confirmar', reemplazado: 'reemplazada', sin_documento: 'sin foto' }

// ── Una lectura que puede fallar sola ────────────────────────────────────────────────────────────────────────────
interface Lectura<T> { dato: T | undefined; error: string | null; reintentar: () => void }
/** `leer` null = todavía no toca. Al volver a leer se sigue viendo lo anterior; si la nueva falla, manda el error. */
function useLectura<T>(leer: (() => Promise<Resultado<T>>) | null): Lectura<T> {
  const [r, setR] = useState<{ dato?: T; error: string | null }>({ error: null })
  const [vez, setVez] = useState(0)
  useEffect(() => {
    if (!leer) return
    let vivo = true
    leer().then(x => { if (vivo) setR(x.ok ? { dato: x.data, error: null } : { error: x.error }) },
      () => { if (vivo) setR({ error: 'No se pudo leer.' }) })
    return () => { vivo = false }
  }, [leer, vez])
  return { dato: r.dato, error: r.error, reintentar: useCallback(() => { setR({ error: null }); setVez(v => v + 1) }, []) }
}
const llego = (l: Lectura<unknown>) => l.dato !== undefined || l.error !== null

type Clave = 'compra' | 'cuenta' | 'usan' | 'falta' | 'cambiar'

export default function FichaProducto({ p, catalogo, productos, cuentas, rol, pendiente, local, volver = 'Volver', abierta = null, onVolver, onHecho }: {
  p: CostoProducto
  /** todos los productos (para unir y para no repetir un nombre) */
  catalogo: CostoProducto[]
  /** los activos: lo que ofrece «Cambiar» */
  productos: ProductoCat[]
  cuentas: CuentaPl[]
  rol: string
  /** ¿falta cuánto trae? null = no se pudo leer */
  pendiente: boolean | null
  local: (id: string) => string
  volver?: string
  /** sección abierta de entrada */
  abierta?: Clave | null
  onVolver: () => void
  /** después de guardar: releer costos y avisos */
  onHecho: () => void
}) {
  const [hoy] = useState(todayCR)
  const [vuelta, setVuelta] = useState(0)
  const [aviso, setAviso] = useState<string | null>(null)
  const [abiertas, setAbiertas] = useState<ReadonlySet<Clave>>(() => new Set(abierta ? [abierta] : []))
  const titulo = useRef<HTMLHeadingElement>(null)
  const avisoRef = useRef<HTMLDivElement>(null)
  useEffect(() => { titulo.current?.focus({ preventScroll: true }); titulo.current?.closest('.ficha')?.scrollIntoView?.({ block: 'start' }) }, [])
  // el aviso está arriba y el botón que lo trajo, abajo: sin esto, en el celular no se ve
  useEffect(() => { if (aviso) avisoRef.current?.scrollIntoView?.({ block: 'nearest' }) }, [aviso, vuelta])

  const [id, sede] = [p.id, p.location_id]
  // `vuelta` rehace las funciones: después de guardar algo se relee todo lo que está a la vista
  const compras = useLectura(useCallback(() => { void vuelta; return leerCompras(id) }, [id, vuelta]))
  const lugares = useLectura(useCallback(() => { void vuelta; return leerLugares(id) }, [id, vuelta]))
  const datos = useLectura(useCallback(() => { void vuelta; return leerSeCuenta(id) }, [id, vuelta]))
  const contados = useLectura(useCallback(() => { void vuelta; return leerContados(id) }, [id, vuelta]))
  // Consumo y el Recetario sirven para muchos productos: los comparten las fichas de la misma pantalla. Después de guardar, se releen
  const dePantalla = useContext(LecturasFicha)
  const [propio] = useState<Compartido>(() => new Map())
  const compartido = dePantalla ?? propio
  const [cs, ls] = [contados.dato, lugares.dato]
  const leerC = useCallback(() => leerConteo(compartido, sede, id, cs ?? [], ls ?? [], hoy), [compartido, sede, id, cs, ls, hoy])
  const conteo = useLectura(cs && ls ? leerC : null)
  const usos = useLectura(useCallback(() => { void vuelta; return leerUsos(compartido, sede, id) }, [compartido, sede, id, vuelta]))

  const listo = useCallback((texto: string) => { setAviso(texto); compartido.clear(); setVuelta(v => v + 1); onHecho() }, [onHecho, compartido])
  const unidad = p.unidad
  const fija = baseDeUnidad(p.unidad)
  const trae = !fija && p.unidad_base && p.contenido_base ? textoUnaUnidad(p.unidad, p.unidad_base, p.contenido_base) : null
  const salto = compras.dato ? saltoDeCosto(compras.dato.compras) : null
  const provs = compras.dato ? proveedoresDe(compras.dato.compras) : []
  const faltas = queLeFalta({
    activo: p.activo, sinPrecio: p.sin_precio, categoria: p.categoria, contenido: fija || p.unidad_base ? false : pendiente,
    noVaEnRecetas: !fija && !p.unidad_base && pendiente === false, inventariable: datos.dato, lugares: lugares.dato,
    comprasAConfirmar: compras.dato?.aConfirmar, usos: usos.dato,
  })
  const leyendo = (ls: Lectura<unknown>[]) => ls.some(l => !llego(l))
  const alternar = (c: Clave) => setAbiertas(a => { const x = new Set(a); if (!x.delete(c)) x.add(c); return x })
  const seccion = (clave: Clave, t: string, resumen: ReactNode, error: string | null, contenido: () => ReactNode) => (
    <Seccion clave={clave} titulo={t} resumen={resumen} falla={!!error} abierta={abiertas.has(clave)} onAlternar={() => alternar(clave)}>{contenido}</Seccion>
  )
  const puede = ROLES_CAMBIAR.includes(rol)
  const seCuenta = datos.dato

  return (
    <div className="est ficha" data-ficha-producto={p.id}>
      <Boton variante="texto" onClick={onVolver}>‹ {volver}</Boton>
      <h2 ref={titulo} tabIndex={-1} className="est-titulo">{p.nombre}{local(p.location_id)}{p.activo ? '' : ' (inactivo)'}</h2>
      <p className="est-nota" data-bloque="ficha-sub">Se cuenta por {unaUnidad(unidad)} · {AREA_TEXTO[p.area as keyof typeof AREA_TEXTO] ?? p.area}{trae ? ` · ${trae}` : ''}</p>
      {aviso && <div ref={avisoRef} className="est-aviso hecho" role="status">{aviso}</div>}

      <Cifras>
        <CifraHay {...{ hoy, unidad }} lugares={lugares} contados={contados} conteo={conteo} seCuenta={seCuenta}
          llego={conteo.dato?.hay && compras.dato ? llegoDesde(compras.dato.compras, conteo.dato.hay.fecha, compras.dato.cortada) : null} />
        <div data-cifra="cuesta">
          <Cifra etiqueta="Último costo" valor={p.ultimo === null ? (p.sin_precio ? 'sin precio' : '—') : costoTexto(p.ultimo)}
            nota={<>
              {p.ultimo !== null ? <>por {unaUnidad(unidad)}, sin IVA{p.ultimo_fecha ? ` · ${diaTexto(p.ultimo_fecha, hoy)}` : ''}</>
                : p.sin_precio ? porQueSinPrecio(compras.dato) : `Sin compras; costo a mano ${costoTexto(p.costo_manual)}.`}
              {salto && <span data-salto className="est-cifra-nota" data-tono={salto.pct > 0 ? 'laca' : 'musgo'}>
                {salto.pct > 0 ? '▲ subió' : '▼ bajó'} {pctTexto(salto.pct)} % {salto.contra}</span>}
              {compras.error && <span className="est-cifra-nota" data-tono="laca">No se pudo comprobar si saltó. <Reintentar l={compras} /></span>}
              {!p.sin_precio && p.ultimo !== null && <span className="est-cifra-nota">costo vigente {costoTexto(p.referencia)}{p.fuente ? ` (${FUENTE_TEXTO[p.fuente]})` : ''}</span>}
            </>} />
        </div>
        <CifraDiferencia {...{ hoy, unidad }} falla={lugares.error ?? contados.error ?? conteo.error} conteo={conteo} />
      </Cifras>

      {seccion('compra', 'Se compra a', compras.error ? 'no se pudo leer' : !compras.dato ? '…' : conMas(provs) || 'ninguna compra que cuente', compras.error,
        () => <SeCompraA p={p} rol={rol} hoy={hoy} vuelta={vuelta} catalogo={catalogo} productos={productos} cuentas={cuentas} onListo={listo} />)}
      {seccion('cuenta', 'Se cuenta en', lugares.error ? 'no se pudo leer' : !lugares.dato ? '…'
        : lugares.dato.length ? lugaresTexto(lugares.dato) : seCuenta === false ? 'no se cuenta en el inventario' : 'ningún lugar', lugares.error,
      () => (
        <>
          {lugares.error ? <Falla l={lugares} /> : lugares.dato && <SeCuentaEn unidad={unidad} hoy={hoy} lugares={lugares.dato} contados={contados} />}
          {rol === 'owner' && <SeCuentaEnLasDos p={p} vuelta={vuelta} onListo={listo} />}
        </>
      ))}
      {seccion('usan', 'Lo usan', usos.error ? 'no se pudo leer' : !usos.dato ? '…' : resumenUsos(usos.dato), usos.error,
        () => usos.error ? <Falla l={usos} /> : !usos.dato ? <Leyendo /> : <LoUsan u={usos.dato} />)}
      {seccion('falta', 'Qué le falta', !p.activo ? 'está inactivo' : leyendo([lugares, datos, compras, usos]) ? '…' : resumenFalta(faltas), null, () => (
        !p.activo ? <p className="est-nota">Está inactivo: no se cuenta ni se ofrece. Se vuelve a activar en «Cambiar este producto».</p>
          : faltas.length === 0 ? <p className="est-nota">No le falta nada.</p> : (
            <ul className="ficha-lista">
              {faltas.map(f => <li key={f.clave} data-falta={f.clave}>{f.estado === 'sin_comprobar' && <strong data-tono="oro">Sin comprobar: </strong>}{f.texto}
                {f.clave === 'precio' && COSTO_A_MANO.includes(rol) || f.clave === 'contenido' && f.estado === 'falta' && puedeCorregir(rol)
                  ? <> <button type="button" className="ficha-enlace" onClick={() => setAbiertas(a => new Set([...a, 'cambiar']))}>Completarlo abajo</button></> : null}</li>)}
            </ul>
          )
      ))}
      {seccion('cambiar', 'Cambiar este producto', acciones(rol), null, () => (
        <>
          <ContenidoFicha p={p} corrige={puedeCorregir(rol)} pendiente={pendiente} onListo={listo} />
          <CostoYEstado p={p} costoAMano={COSTO_A_MANO.includes(rol)} puedeActivar={puede} onListo={listo} />
          {puedeEditar(rol) && <EditarArticulo key={vuelta} p={p} catalogo={catalogo} onListo={listo} />}
          {puedeReasignar(rol) && p.activo && <PasarAOtro p={p} catalogo={catalogo} onListo={listo} />}
          <Historial p={p} catalogo={catalogo} reasignar={puedeReasignar(rol)} vuelta={vuelta} onListo={listo} />
        </>
      ))}
    </div>
  )
}
/** Lo que ese rol puede hacer, en el título: nada que después no esté adentro. */
const acciones = (rol: string) => [puedeEditar(rol) && 'editar', COSTO_A_MANO.includes(rol) && 'costo a mano', puedeCorregir(rol) ? 'cuánto trae' : null,
  puedeReasignar(rol) && 'fusionar', ROLES_CAMBIAR.includes(rol) && 'desactivar'].filter(Boolean).join(', ')

// ── Piezas ───────────────────────────────────────────────────────────────────────────────────────────────────────
function Seccion({ clave, titulo, resumen, falla, abierta, onAlternar, children }: {
  clave: string; titulo: string; resumen: ReactNode; falla: boolean; abierta: boolean; onAlternar: () => void; children: () => ReactNode
}) {
  return (
    <section className="ficha-sec" data-seccion={clave}>
      <button type="button" aria-expanded={abierta} onClick={onAlternar}><span className="t">{titulo}</span><span className={`r${falla ? ' falla' : ''}`}>{resumen}</span></button>
      {abierta && <div className="ficha-sec-c">{children()}</div>}
    </section>
  )
}
const Leyendo = () => <p className="est-nota" role="status">Leyendo…</p>
const Reintentar = ({ l }: { l: Pick<Lectura<unknown>, 'reintentar'> }) => <button type="button" className="ficha-enlace" onClick={l.reintentar}>Reintentar</button>
const Falla = ({ l }: { l: Lectura<unknown> }) => <div className="est-aviso error" role="alert"><strong>{l.error}</strong> Lo demás de la ficha sigue. <Reintentar l={l} /></div>

/** Lo contado en el último conteo aprobado, con su día. Nunca se le suma lo que llegó: lo que se gastó desde entonces no se sabe. */
function CifraHay({ hoy, unidad, lugares, contados, conteo, seCuenta, llego: entro }: {
  hoy: string; unidad: string; lugares: Lectura<LugarProducto[]>; contados: Lectura<Contado[]>; conteo: Lectura<Conteo>; seCuenta: boolean | undefined; llego: number | null
}) {
  const falla = [lugares, contados, conteo].find(l => l.error) ?? null
  const h = conteo.dato?.hay
  const dias = h ? diasEntre(h.fecha, hoy) : 0
  return (
    <div data-cifra="hay" className="est-cifra principal">
      <Cifra etiqueta={!h ? 'Cuánto hay' : h.faltan.length ? 'Contado en parte de sus lugares' : 'Hay, según el conteo'} principal
        valor={falla ? '—' : !conteo.dato ? '…' : h ? conUnidad(h.cantidad, unidad) : '—'}
        nota={falla ? <span data-tono="laca">{falla.error} <Reintentar l={falla} /></span> : !conteo.dato ? null : (
          <>
            {h ? <span data-tono={dias > DIAS_CONTEO_VIEJO ? 'laca' : undefined}>Conteo del {diaTexto(h.fecha, hoy)}, {haceTexto(dias)}</span>
              : seCuenta === false ? 'No se cuenta en el inventario.' : lugares.dato?.length === 0 ? 'Hoy no tiene lugar de conteo.' : 'Ningún conteo aprobado lo tiene.'}
            {h?.faltan.map(x => <span key={`${x.area}:${x.nombre}`} data-falta-lugar className="est-cifra-nota" data-tono="laca">Falta {x.nombre} ({NOMBRE_AREA[x.area]}):{' '}
              {x.ultimo ? `su último número es ${conUnidad(x.ultimo.cantidad, unidad)}, del ${diaTexto(x.ultimo.fecha, hoy)}` : 'nunca se contó ahí'}.</span>)}
            {conteo.dato.pendiente && <span className="est-cifra-nota">{conteo.dato.pendiente}</span>}
            {h && entro !== null && entro !== 0 && <span className="est-cifra-nota">Desde ese día {entro > 0 ? `entraron ${cantidadTexto(entro)} más` : `se devolvieron ${cantidadTexto(-entro)}`}; lo gastado desde entonces no se sabe.</span>}
          </>
        )} />
    </div>
  )
}
function CifraDiferencia({ hoy, unidad, falla, conteo }: { hoy: string; unidad: string; falla: string | null; conteo: Lectura<Conteo> }) {
  const x = conteo.dato?.periodo
  return (
    <div data-cifra="diferencia">
      <Cifra etiqueta="Diferencia del último período" valor={!falla && !conteo.dato ? '…' : '—'}
        nota={falla ? 'No se pudo leer el conteo.' : !conteo.dato ? null : x ? (
          <>
            {x.negativo ? <span data-tono="laca">Del {diaTexto(x.desde, hoy)} al {diaTexto(x.hasta, hoy)} da negativo: falta una compra o un conteo.</span>
              : <>Se gastó {conUnidad(x.seGasto, unidad)}{x.colones !== null ? ` (${colonesTexto(x.colones).replace(' ', '\u00a0')})` : ''} del {diaTexto(x.desde, hoy)} al {diaTexto(x.hasta, hoy)}.</>}
            <span className="est-cifra-nota">Cuánto debió gastarse según las recetas todavía no se calcula.</span>
          </>
        ) : conteo.dato.sinPeriodo ? `${conteo.dato.sinPeriodo[0].toUpperCase()}${conteo.dato.sinPeriodo.slice(1).replace(/\.$/, '')}.` : null} />
    </div>
  )
}

function SeCompraA({ p, rol, hoy, vuelta, catalogo, productos, cuentas, onListo }: {
  p: CostoProducto; rol: string; hoy: string; vuelta: number; catalogo: CostoProducto[]; productos: ProductoCat[]; cuentas: CuentaPl[]; onListo: (texto: string) => void
}) {
  const l = useLectura(useCallback(() => { void vuelta; return getDetalleProducto(p.id) }, [p.id, vuelta]))
  if (l.error) return <Falla l={l} />
  const det = l.dato
  if (!det) return <Leyendo />
  return (
    <>
      <div className="vt-sl">Líneas de proveedor asociadas a este producto</div>
      {det.asociaciones.length === 0 ? <p className="est-nota">Ninguna línea de factura apunta a este producto hoy.</p>
        : det.asociaciones.map(a => (
          <AsociacionCard key={a.id} catalogo={catalogo} a={a} p={p} det={det} puedeCambiar={ROLES_CAMBIAR.includes(rol)} cuentas={cuentas}
            productos={productos.filter(x => x.location_id === a.location_id)} onListo={onListo} />
        ))}
      <div className="vt-sl">Últimas compras</div>
      {det.compras.length === 0 ? <p className="est-nota">Sin compras registradas.</p> : (
        <ul className="ficha-lista" aria-label="Últimas compras del producto">
          {det.compras.map(c => {
            const v = vistaCompra(c)
            return (
              <li key={c.id} data-compra={c.id} className="ficha-par" style={c.estado === 'reemplazado' ? { opacity: 0.5, textDecoration: v.tachada ? 'line-through' : undefined } : undefined}>
                <div><strong>{c.proveedor_nombre ?? c.proveedor}</strong>{c.origen === 'foto' ? ' · foto' : ''}{v.etiqueta && <> · <strong>{v.etiqueta}</strong></>}
                  <span className="est-nota">{diaTexto(c.fecha, hoy)} · {c.cantidad_original ?? '—'} {c.unidad_original ?? ''} × {fx(c.factor_usado)} = {conUnidad(c.cantidad, p.unidad)}</span>
                  {v.nota && <span data-anulada className="est-nota">{v.nota}</span>}</div>
                <div className="der">{costoTexto(c.costo_crc)}<span className="est-nota">{ESTADO_TEXTO[c.estado] ?? c.estado}</span></div>
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}

function SeCuentaEn({ unidad, hoy, lugares, contados: l }: { unidad: string; hoy: string; lugares: LugarProducto[]; contados: Lectura<Contado[]> }) {
  if (!lugares.length) return <p className="est-nota">Hoy no se cuenta en ningún lugar.</p>
  const por = l.dato ? ultimoPorLugar(l.dato) : null
  return (
    <>
      {l.error && <Falla l={l} />}
      {lugares.map(x => {
        const c = por?.get(x.id)
        return (
          <div key={x.id} className="ficha-par" data-lugar={x.id}>
            <strong>{NOMBRE_AREA[x.area]} · {x.nombre}</strong>
            <div className="der">{!l.dato ? (l.error ? '—' : '…') : c ? conUnidad(c.cantidad, unidad) : '—'}
              {l.dato && <span className="est-nota">{c ? diaTexto(c.fecha, hoy) : 'sin conteo aprobado'}</span>}</div>
          </div>
        )
      })}
      <p className="est-nota">Los lugares los cambia el jefe en la tablet.</p>
    </>
  )
}

function LoUsan({ u }: { u: Usos }) {
  const [todas, setTodas] = useState(false)
  if (!u.ingredientes.length) return <p className="est-nota">Ningún ingrediente del Recetario está ligado a este producto: no se sabe si alguna receta lo usa.</p>
  const lista = todas ? u.recetas : u.recetas.slice(0, TOPE_RECETAS)
  return (
    <>
      {u.ingredientes.map(i => (
        <p key={i.insumoId} className="est-nota" data-ingrediente={i.insumoId}>En las recetas se llama <strong>«{i.insumo}»</strong>.
          {' '}Se aprovecha el {cantidadTexto(i.rendimiento * 100)} %{i.revisado ? '' : ', sin revisar'}.</p>
      ))}
      {u.recetas.length === 0 ? <p className="est-nota">Ninguna receta lo lleva todavía.</p> : (
        <ul className="ficha-lista" aria-label="Recetas que lo usan">
          {lista.map(r => (
            <li key={r.id} className="ficha-par" data-receta={r.id}>
              <div><strong>{r.nombre}</strong><span className="est-nota">{queEs(r)}{r.publicada ? '' : ' · en borrador'}</span></div>
              <div className="der">{r.por ? <span className="est-nota">por «{r.por}»</span> : r.lleva.map(l => cantidadReceta(l.cantidad, l.unidad)).join(' + ')}</div>
            </li>
          ))}
        </ul>
      )}
      {u.recetas.length > lista.length && <Boton variante="texto" onClick={() => setTodas(true)}>Ver las {u.recetas.length}</Boton>}
    </>
  )
}
