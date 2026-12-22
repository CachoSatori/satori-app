// Inventario · «Ubicar productos» (mig 251), dentro de «Lugares». Pensada para el jefe de Barra o de Cocina, en el
// celular: una lista simple, un producto por fila, con tres botones grandes («✓ Va acá», «Elegir lugares», «✗ No se
// guarda en esta área»); un toque y pasa al siguiente, con «Deshacer» del último guardado. «Elegir lugares» abre casillas
// con los lugares del área en su orden: el producto queda en TODOS los marcados (decisión del dueño, 14-dic: un producto
// puede estar en bodega y en barra a la vez). Sin RPC de lote: una llamada por lugar, en orden. Tres vistas:
//   · Por confirmar: lo que la planilla puso en un lugar y las sugerencias de los «sin mapear», ordenado por lugar.
//   · Sin ubicar: los productos activos del área que no están en ningún lugar (sin sugerencia: se elige «Estoy en…»).
//   · Buscar producto: en qué lugar o lugares está, moverlo, o marcar/desmarcar varios lugares en un guardado.
// La base decide los permisos (tocan owner, manager del local y jefe de ESA área; la gerencia, contador incluido, solo
// mira: «puede» = false → sin botones) y las reglas del área del producto (247). Cada fila dice «También está en: …»
// con los otros lugares del producto. 304: el que el dueño marcó «Se cuenta en Barra y en Cocina» se ubica también acá aunque esté
// en la otra área, y sacarlo de un área pide confirmar (lo que queda cuenta como gastado). Solo nombre, unidad y lugar: ni costo, ni proveedor, ni stock.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import {
  ubicar, ubicarBuscar, ubicarDeshacer, ubicarPendientes,
  type AccionUbicar, type LugarDeProducto, type LugarUbicar, type Pendientes, type ProductoElegible,
} from '../../../shared/api/invConteo'
import { NOMBRE_AREA, type Area } from './conteoLogica'
import { compartidosLeer } from '../../../shared/api/invCompartidos'
import { avisoSacar, enLasDos, marcadosDe, saleDelArea } from './compartidosLogica'

type Vista = 'confirmar' | 'sin' | 'buscar'
/** Un guardado puede tener varias acciones (una por lugar): «Deshacer» las deshace todas, de la última a la primera. */
interface Ultimo { acciones: string[]; texto: string }
/** Una llamada a `inv_ubicar` de un guardado con casillas. */
interface Paso { accion: 'aca' | 'sacar'; de: string | null; a: string | null }

/**
 * De las casillas a las llamadas, en el orden de los lugares: primero las altas («aca», para que el producto nunca quede
 * sin lugar si algo falla a mitad), después las bajas («sacar»). `sugerido` es el lugar que propone la fila de «Por
 * confirmar»: marcado → «aca» de ese lugar (resuelve la propuesta); desmarcado → «sacar» de ese lugar (la descarta).
 */
function pasosDeCasillas(orden: LugarUbicar[], actuales: string[], marcados: string[], sugerido: string | null = null): Paso[] {
  const ids = [...orden].sort((x, y) => x.orden - y.orden).map(l => l.id)
  const altas: Paso[] = []; const bajas: Paso[] = []
  for (const id of ids) {
    const marcado = marcados.includes(id)
    if (id === sugerido) { if (marcado) altas.push({ accion: 'aca', de: id, a: id }); else bajas.push({ accion: 'sacar', de: id, a: null }); continue }
    const esta = actuales.includes(id)
    if (marcado && !esta) altas.push({ accion: 'aca', de: null, a: id })
    else if (!marcado && esta) bajas.push({ accion: 'sacar', de: id, a: null })
  }
  return [...altas, ...bajas]
}

/** «Estante, Heladera, Cámara (Cocina)»: los de otra área llevan el nombre del área. */
function nombresLugares(ls: LugarDeProducto[], area: Area): string {
  return ls.map(l => l.area === area ? l.nombre : `${l.nombre} (${NOMBRE_AREA[l.area]})`).join(', ')
}

export function InvUbicar({ local, area }: { local: string; area: Area }) {
  const [vista, setVista] = useState<Vista>('confirmar')
  const [p, setP] = useState<Pendientes | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [ultimo, setUltimo] = useState<Ultimo | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [vuelta, setVuelta] = useState(0)
  const [vueltaBuscar, setVueltaBuscar] = useState(0)
  const recargar = useCallback(() => setVuelta(n => n + 1), [])

  useEffect(() => {
    let vivo = true
    void ubicarPendientes(local, area).then(r => {
      if (!vivo) return
      if (r.ok) { setP(r.data); setError(null) } else { setP(null); setError(r.error) }
    })
    return () => { vivo = false }
  }, [local, area, vuelta])

  const nombreLugar = useCallback((id: string | null) => p?.lugares.find(l => l.id === id)?.nombre ?? '', [p])

  /** Un toque: guarda en la base; si sale bien, saca la fila de la lista (pasa al siguiente) y deja «Deshacer». */
  async function tocar(producto: string, nombre: string, accion: AccionUbicar, de: string | null, a: string | null) {
    setOcupado(true); setError(null)
    const r = await ubicar({ local, area, producto, accion, de, a })
    setOcupado(false)
    if (!r.ok) { setError(r.error); return false }
    const otros = r.data.lugares.filter(l => l.id !== a)
    const texto = (accion === 'fuera' ? `«${nombre}» no se guarda en ${NOMBRE_AREA[area]}.`
      : accion === 'sacar' ? `«${nombre}» salió de ${nombreLugar(de)}.`
      : `«${nombre}» va en ${nombreLugar(a)}.`) + (otros.length ? ` También está en: ${nombresLugares(otros, area)}.` : '')
    setUltimo({ acciones: [r.data.accion], texto })
    setP(x => x && {
      ...x,
      porConfirmar: x.porConfirmar.filter(f => f.productoId !== producto || (accion !== 'fuera' && f.lugarId !== (de ?? a))),
      sinUbicar: accion === 'sacar' ? x.sinUbicar : x.sinUbicar.filter(f => f.productoId !== producto),
    })
    return true
  }

  /**
   * Guardado con casillas: una llamada por lugar, en orden. Si una falla, se para ahí y el aviso dice en qué lugares
   * quedó guardado y en cuál falló; la fila no se va (y «Deshacer» deshace lo que sí se guardó).
   * Devuelve 'todo' | 'parcial' (algo se guardó) | 'nada'.
   */
  async function guardarVarios(producto: string, nombre: string, pasos: Paso[]): Promise<'todo' | 'parcial' | 'nada'> {
    if (pasos.length === 0) return 'nada'
    setOcupado(true); setError(null)
    const hechas: string[] = []; const hechos: Paso[] = []
    let lugaresFinal: LugarDeProducto[] | null = null
    let falla: { paso: Paso; error: string } | null = null
    for (const paso of pasos) {
      const r = await ubicar({ local, area, producto, accion: paso.accion, de: paso.de, a: paso.a })
      if (!r.ok) { falla = { paso, error: r.error }; break }
      hechas.push(r.data.accion); hechos.push(paso); lugaresFinal = r.data.lugares
    }
    setOcupado(false)
    const verbo = (x: Paso) => x.accion === 'sacar' ? `sacarlo de ${nombreLugar(x.de)}` : `guardarlo en ${nombreLugar(x.a)}`
    const estaEn = lugaresFinal ? (lugaresFinal.length ? `Está en: ${nombresLugares(lugaresFinal, area)}.` : 'No está en ningún lugar.') : ''
    if (hechas.length) setUltimo({ acciones: hechas, texto: `«${nombre}»: ${estaEn}` })
    if (falla) {
      const pendientes = pasos.slice(hechos.length + 1)
      setError(`«${nombre}»: no se pudo ${verbo(falla.paso)} (${falla.error}).`
        + (hechos.length ? ` Sí se hizo: ${hechos.map(verbo).join(', ')}.` : ' No se guardó nada.')
        + (pendientes.length ? ` Falta: ${pendientes.map(verbo).join(', ')}.` : '')
        + (lugaresFinal ? ` ${estaEn}` : ''))
      return hechas.length ? 'parcial' : 'nada'
    }
    const tocados = new Set(pasos.map(x => x.de ?? x.a))
    const queda = (lugaresFinal ?? []).some(l => l.area === area)
    setP(x => x && {
      ...x,
      porConfirmar: x.porConfirmar.filter(f => f.productoId !== producto || !tocados.has(f.lugarId)),
      sinUbicar: queda ? x.sinUbicar.filter(f => f.productoId !== producto) : x.sinUbicar,
    })
    return 'todo'
  }

  async function deshacer() {
    if (!ultimo) return
    setOcupado(true); setError(null)
    const quedan = [...ultimo.acciones]
    while (quedan.length) {
      const r = await ubicarDeshacer(quedan[quedan.length - 1])
      if (!r.ok) {
        setOcupado(false)
        setError(`${r.error}${quedan.length < ultimo.acciones.length ? ' (parte del guardado ya se deshizo)' : ''}`)
        setUltimo({ ...ultimo, acciones: quedan })
        recargar(); setVueltaBuscar(n => n + 1)
        return
      }
      quedan.pop()
    }
    setOcupado(false)
    setUltimo(null)
    recargar()
    setVueltaBuscar(n => n + 1)
  }

  if (!p) return error ? <Aviso tipo="error" titulo={error} /> : <p className="cnt-nota">Cargando…</p>
  const faltan = p.porConfirmar.length
  const puede = p.puede

  return (
    <section className="ubi" data-testid="inv-ubicar">
      <div className="cnt-subnav" role="tablist" aria-label="Ubicar productos">
        <button type="button" role="tab" aria-selected={vista === 'confirmar'} className={`cnt-subtab${vista === 'confirmar' ? ' activa' : ''}`}
          onClick={() => setVista('confirmar')}>Por confirmar · {faltan}</button>
        <button type="button" role="tab" aria-selected={vista === 'sin'} className={`cnt-subtab${vista === 'sin' ? ' activa' : ''}`}
          onClick={() => setVista('sin')}>Sin ubicar · {p.sinUbicar.length}</button>
        <button type="button" role="tab" aria-selected={vista === 'buscar'} className={`cnt-subtab${vista === 'buscar' ? ' activa' : ''}`}
          onClick={() => setVista('buscar')}>Buscar producto</button>
      </div>
      {!puede && <p className="cnt-nota" data-testid="ubi-solo-lectura">Solo lectura: lo ubican el jefe del área, el manager o el owner.</p>}
      {error && <Aviso tipo="error" titulo={error} />}
      {puede && ultimo && (
        <div className="ubi-deshacer" role="status">
          <span>{ultimo.texto}</span>
          <button type="button" className="cnt-accion" disabled={ocupado} onClick={() => void deshacer()}>Deshacer</button>
        </div>
      )}
      {p.lugares.length === 0 ? (
        <p className="cnt-nota">Todavía no hay lugares en {NOMBRE_AREA[area]}: crealos en «Lugares y orden».</p>
      ) : vista === 'confirmar' ? (
        <PorConfirmarLista p={p} area={area} puede={puede} ocupado={ocupado} onTocar={tocar} onVarios={guardarVarios} />
      ) : vista === 'sin' ? (
        <SinUbicarLista p={p} area={area} puede={puede} ocupado={ocupado} onTocar={tocar} onVarios={guardarVarios} />
      ) : (
        <Buscar key={vueltaBuscar} local={local} area={area} lugares={p.lugares} puede={puede} ocupado={ocupado}
          onTocar={async (...x) => { const ok = await tocar(...x); if (ok) { setVueltaBuscar(n => n + 1); recargar() } return ok }}
          onVarios={async (...x) => { const r = await guardarVarios(...x); if (r !== 'nada') { setVueltaBuscar(n => n + 1); recargar() } return r }} />
      )}
    </section>
  )
}

type Tocar = (producto: string, nombre: string, accion: AccionUbicar, de: string | null, a: string | null) => Promise<boolean>
type Varios = (producto: string, nombre: string, pasos: Paso[]) => Promise<'todo' | 'parcial' | 'nada'>

function PorConfirmarLista({ p, area, puede, ocupado, onTocar, onVarios }: { p: Pendientes; area: Area; puede: boolean; ocupado: boolean; onTocar: Tocar; onVarios: Varios }) {
  if (p.porConfirmar.length === 0) return <Aviso tipo="hecho" titulo="No falta nada por confirmar." />
  return (
    <>
      <p className="ubi-faltan" aria-live="polite">Faltan {p.porConfirmar.length}</p>
      <ul className="ubi-lista">
        {p.porConfirmar.map((f, i) => {
          const lugar = p.lugares.find(l => l.id === f.lugarId)
          const cabecera = f.lugarId !== p.porConfirmar[i - 1]?.lugarId ? <li className="ubi-grupo" aria-hidden="true">{lugar?.nombre}</li> : null
          return (
            <FilaUbicar key={`${f.productoId}|${f.lugarId}`} cabecera={cabecera} nombre={f.nombre} unidad={f.unidad}
              detalle={f.fuente === 'sugerencia' ? `Sugerido · en la planilla: «${f.nombreOrigen ?? ''}»`
                : f.fuente === 'aparato' ? ['Agregado desde el aparato', f.agregado?.por, f.agregado?.aparato].filter(Boolean).join(' · ')   // 265
                : 'De la planilla'}
              tambien={f.yaEn}
              avisoFuera={(f.fuente !== 'sugerencia' || f.yaEn.some(l => l.area === area)) && f.yaEn.some(l => l.area !== area) ? avisoSacar(area) : null}
              pregunta={<>¿Se guarda en <strong>{lugar?.nombre}</strong>?</>}
              lugares={p.lugares} area={area} puede={puede} ocupado={ocupado} sugerido={f.lugarId}
              actuales={f.yaEn.filter(l => l.area === area && l.id !== f.lugarId).map(l => l.id)}
              onAca={() => onTocar(f.productoId, f.nombre, 'aca', f.lugarId, f.lugarId)}
              onVarios={pasos => onVarios(f.productoId, f.nombre, pasos)}
              onFuera={() => onTocar(f.productoId, f.nombre, 'fuera', f.lugarId, null)} />
          )
        })}
      </ul>
    </>
  )
}

function SinUbicarLista({ p, area, puede, ocupado, onTocar, onVarios }: { p: Pendientes; area: Area; puede: boolean; ocupado: boolean; onTocar: Tocar; onVarios: Varios }) {
  const [aca, setAca] = useState('')
  if (p.sinUbicar.length === 0) return <Aviso tipo="hecho" titulo={`Todos los productos de ${NOMBRE_AREA[area]} tienen lugar.`} />
  const lugarAca = p.lugares.find(l => l.id === aca)
  return (
    <>
      {puede && (
        <label className="ubi-estoy">Estoy en{' '}
          <select value={aca} onChange={e => setAca(e.target.value)}>
            <option value="">Elegí el lugar</option>
            {p.lugares.map(l => <option key={l.id} value={l.id}>{l.nombre}</option>)}
          </select>
        </label>
      )}
      <p className="ubi-faltan">Faltan {p.sinUbicar.length}</p>
      <ul className="ubi-lista">
        {p.sinUbicar.map(f => (
          <FilaUbicar key={f.productoId} nombre={f.nombre} unidad={f.unidad} detalle="Sin lugar"
            pregunta={!puede ? null : lugarAca ? <>¿Se guarda en <strong>{lugarAca.nombre}</strong>?</> : <>Elegí arriba en qué lugar estás.</>}
            lugares={p.lugares} area={area} puede={puede} ocupado={ocupado} sugerido={null} premarcado={aca || null} sinSugerencia={!lugarAca}
            actuales={[]}
            onAca={() => onTocar(f.productoId, f.nombre, 'aca', null, aca)}
            onVarios={pasos => onVarios(f.productoId, f.nombre, pasos)}
            onFuera={() => onTocar(f.productoId, f.nombre, 'fuera', null, null)} />
        ))}
      </ul>
    </>
  )
}

function FilaUbicar({ cabecera, nombre, unidad, detalle, tambien, avisoFuera = null, pregunta, lugares, area, puede, ocupado, sugerido, premarcado, actuales, sinSugerencia, onAca, onVarios, onFuera }: {
  cabecera?: ReactNode; nombre: string; unidad: string; detalle: string; tambien?: LugarDeProducto[]; avisoFuera?: string | null; pregunta: ReactNode
  lugares: LugarUbicar[]; area: Area; puede: boolean; ocupado: boolean; sugerido: string | null; premarcado?: string | null
  actuales: string[]; sinSugerencia?: boolean
  onAca: () => Promise<boolean>; onVarios: (pasos: Paso[]) => Promise<'todo' | 'parcial' | 'nada'>; onFuera: () => Promise<boolean>
}) {
  const [eligiendo, setEligiendo] = useState(false)
  const [sacando, setSacando] = useState(false)
  const iniciales = [...actuales, ...(sugerido ? [sugerido] : []), ...(premarcado && !actuales.includes(premarcado) ? [premarcado] : [])]
  return (
    <>
      {cabecera}
      <li className="ubi-fila">
        <div className="ubi-nombre">{nombre} <small className="cnt-nota">{unidad}</small></div>
        <div className="ubi-detalle">{detalle}</div>
        {tambien && tambien.length > 0 && <div className="ubi-detalle">También está en: {nombresLugares(tambien, area)}</div>}
        {puede && !eligiendo && <div className="ubi-pregunta">{pregunta}</div>}
        {!puede ? null : eligiendo ? (
          <CasillasLugares nombre={nombre} lugares={lugares} iniciales={iniciales} ocupado={ocupado} vacioOk={false}
            onGuardar={async marcados => { await onVarios(pasosDeCasillas(lugares, actuales, marcados, sugerido)) }}
            onCancelar={() => setEligiendo(false)} />
        ) : sacando && avisoFuera ? (
          <ConfirmarSacar nombre={nombre} aviso={avisoFuera} ocupado={ocupado} onSi={() => { setSacando(false); void onFuera() }} onNo={() => setSacando(false)} />
        ) : (
          <div className="ubi-botones">
            <button type="button" className="ubi-boton si" aria-label={`Va acá: ${nombre}`} disabled={ocupado || !!sinSugerencia}
              onClick={() => void onAca()}>✓ Va acá</button>
            <button type="button" className="ubi-boton" aria-label={`Elegir lugares: ${nombre}`} disabled={ocupado}
              onClick={() => setEligiendo(true)}>Elegir lugares</button>
            <button type="button" className="ubi-boton no" aria-label={`No se guarda en ${NOMBRE_AREA[area]}: ${nombre}`} disabled={ocupado}
              onClick={() => { if (avisoFuera) setSacando(true); else void onFuera() }}>✗ No se guarda en {NOMBRE_AREA[area]}</button>
          </div>
        )}
      </li>
    </>
  )
}

/** 304: sacar un compartido de un área pide un segundo toque. */
function ConfirmarSacar({ nombre, aviso, ocupado, onSi, onNo }: { nombre: string; aviso: string; ocupado: boolean; onSi: () => void; onNo: () => void }) {
  return (
    <div role="group" aria-label={`Sacar ${nombre}`} data-testid="confirmar-sacar">
      <Aviso tipo="atencion" titulo={aviso} />
      <div className="ubi-casillas-botones">
        <button type="button" className="ubi-boton no" disabled={ocupado} onClick={onSi}>Sacarlo igual</button>
        <button type="button" className="cnt-accion texto" onClick={onNo}>Cancelar</button>
      </div>
    </div>
  )
}

/** Casillas con los lugares del área en su orden + «Guardar». Guardar solo se habilita si algo cambió. */
function CasillasLugares({ nombre, lugares, iniciales, ocupado, vacioOk, onGuardar, onCancelar }: {
  nombre: string; lugares: LugarUbicar[]; iniciales: string[]; ocupado: boolean; vacioOk: boolean
  onGuardar: (marcados: string[]) => Promise<void>; onCancelar: () => void
}) {
  const [marcados, setMarcados] = useState<string[]>(iniciales)
  const ordenados = useMemo(() => [...lugares].sort((x, y) => x.orden - y.orden), [lugares])
  const cambio = marcados.length !== iniciales.length || marcados.some(id => !iniciales.includes(id))
  const invertir = (id: string) => setMarcados(m => m.includes(id) ? m.filter(x => x !== id) : [...m, id])
  return (
    <fieldset className="ubi-casillas" aria-label={`Lugares de ${nombre}`}>
      <legend className="cnt-etq">¿En qué lugares se guarda? (podés marcar varios)</legend>
      {ordenados.map(l => (
        <label key={l.id} className="ubi-casilla">
          <input type="checkbox" checked={marcados.includes(l.id)} disabled={ocupado} onChange={() => invertir(l.id)}
            aria-label={`${l.nombre} · ${nombre}`} />
          <span>{l.nombre}</span>
        </label>
      ))}
      <div className="ubi-casillas-botones">
        <button type="button" className="ubi-boton si" aria-label={`Guardar lugares de ${nombre}`}
          disabled={ocupado || !cambio || (!vacioOk && marcados.length === 0)} onClick={() => void onGuardar(marcados)}>Guardar</button>
        <button type="button" className="cnt-accion texto" onClick={onCancelar}>Cancelar</button>
      </div>
    </fieldset>
  )
}

function Buscar({ local, area, lugares, puede, ocupado, onTocar, onVarios }: {
  local: string; area: Area; lugares: LugarUbicar[]; puede: boolean; ocupado: boolean; onTocar: Tocar; onVarios: Varios
}) {
  const [cat, setCat] = useState<ProductoElegible[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [q, setQ] = useState('')
  // 304 · null = no se sabe (el jefe de área no lee la lista): ahí la base decide al guardar
  const [marcados, setMarcados] = useState<ReadonlySet<string> | null>(null)
  useEffect(() => {
    let vivo = true
    void Promise.all([ubicarBuscar(local, area), compartidosLeer(local)]).then(([r, c]) => {
      if (!vivo) return
      setMarcados(c.ok ? marcadosDe(c.data) : null)
      if (r.ok) { setCat(r.data); setError(null) } else { setCat([]); setError(r.error) }
    })
    return () => { vivo = false }
  }, [local, area])
  const lista = useMemo(() => {
    const t = q.trim().toLowerCase()
    return t.length < 2 ? [] : (cat ?? []).filter(p => p.nombre.toLowerCase().includes(t)).slice(0, 20)
  }, [cat, q])

  return (
    <div className="ubi-buscar">
      <label className="cnt-etq" htmlFor="ubi-q">Buscar producto</label>
      <input id="ubi-q" className="tip-input" value={q} placeholder="Escribí parte del nombre" autoComplete="off"
        onChange={e => setQ(e.target.value)} />
      {error && <Aviso tipo="error" titulo={error} />}
      {cat === null ? <p className="cnt-nota">Cargando productos…</p> : q.trim().length < 2 ? (
        <p className="cnt-nota">Escribí al menos 2 letras.</p>
      ) : lista.length === 0 ? <p className="cnt-nota">Nada con ese nombre en {NOMBRE_AREA[area]}.</p> : (
        <ul className="ubi-lista">
          {lista.map(p => <ResultadoBuscar key={p.id} p={p} marcado={marcados === null ? null : marcados.has(p.id)} area={area} lugares={lugares} puede={puede} ocupado={ocupado} onTocar={onTocar} onVarios={onVarios} />)}
        </ul>
      )}
    </div>
  )
}

function ResultadoBuscar({ p, marcado, area, lugares, puede, ocupado, onTocar, onVarios }: {
  p: ProductoElegible; marcado: boolean | null; area: Area; lugares: LugarUbicar[]; puede: boolean; ocupado: boolean; onTocar: Tocar; onVarios: Varios
}) {
  const [mover, setMover] = useState<string | null>(null)   // id del lugar de origen
  const [eligiendo, setEligiendo] = useState(false)
  const deAca = p.lugares.filter(l => l.area === area)
  const deOtra = p.lugares.filter(l => l.area !== area)
  // 304: lo que se va a hacer si confirma sacar el compartido de esta área
  const [sacando, setSacando] = useState<(() => void) | null>(null)
  const siSale = (quedan: string[], hacer: () => void) => { if (saleDelArea(p.lugares, area, quedan)) setSacando(() => hacer); else hacer() }
  const compartido = marcado === true || enLasDos(p.lugares)
  const libres = lugares.filter(l => !deAca.some(x => x.id === l.id))
  const donde = (deAca.length ? `Está en: ${deAca.map(l => l.nombre).join(', ')}` : deOtra.length ? `No está en ningún lugar de ${NOMBRE_AREA[area]}.` : 'No está en ningún lugar.')
    + (deOtra.length ? `${deAca.length ? '.' : ''} También está en: ${nombresLugares(deOtra, area)}.` : '')
  return (
    <li className="ubi-fila">
      <div className="ubi-nombre">{p.nombre} <small className="cnt-nota">{p.unidad}</small></div>
      {deOtra.length > 0 && !compartido && !(marcado === null && puede) ? (
        <div className="ubi-detalle">También está en: {nombresLugares(deOtra, area)}. Se cuenta en {NOMBRE_AREA[deOtra[0].area]}: se cambia desde esa área.</div>
      ) : !puede ? (
        <div className="ubi-detalle">{donde}</div>
      ) : sacando ? (
        <ConfirmarSacar nombre={p.nombre} aviso={avisoSacar(area)} ocupado={ocupado} onSi={() => { const f = sacando; setSacando(null); f() }} onNo={() => setSacando(null)} />
      ) : (
        <>
          <div className="ubi-detalle">{donde}</div>
          {deOtra.length > 0 && !compartido && (
            <div className="ubi-detalle">Solo entra acá si el dueño lo marcó para contarse en Barra y en Cocina.</div>
          )}
          <ul className="ubi-donde">
            {deAca.map(l => (
              <li key={l.id}>
                <span>{l.nombre}</span>
                <button type="button" className="ubi-boton chico" disabled={ocupado || libres.length === 0} onClick={() => setMover(l.id)}
                  aria-label={`Mover ${p.nombre} de ${l.nombre}`}>Mover</button>
                <button type="button" className="ubi-boton chico no" disabled={ocupado} aria-label={`Sacar ${p.nombre} de ${l.nombre}`}
                  onClick={() => siSale(deAca.filter(x => x.id !== l.id).map(x => x.id), () => void onTocar(p.id, p.nombre, 'sacar', l.id, null))}>Sacar</button>
              </li>
            ))}
          </ul>
          {mover !== null ? (
            <div className="ubi-otro">
              <select aria-label={`Mover ${p.nombre} a`} defaultValue="" disabled={ocupado}
                onChange={e => { const v = e.target.value; if (v) void onTocar(p.id, p.nombre, 'otro', mover, v) }}>
                <option value="">Mover a…</option>
                {libres.map(l => <option key={l.id} value={l.id}>{l.nombre}</option>)}
              </select>
              <button type="button" className="cnt-accion texto" onClick={() => setMover(null)}>Cancelar</button>
            </div>
          ) : eligiendo ? (
            <CasillasLugares nombre={p.nombre} lugares={lugares} iniciales={deAca.map(l => l.id)} ocupado={ocupado} vacioOk
              onGuardar={async m => { siSale(m, () => void onVarios(p.id, p.nombre, pasosDeCasillas(lugares, deAca.map(l => l.id), m))) }}
              onCancelar={() => setEligiendo(false)} />
          ) : (
            <button type="button" className="ubi-boton" disabled={ocupado} aria-label={`Elegir lugares: ${p.nombre}`}
              onClick={() => setEligiendo(true)}>{deAca.length ? 'Sumar o sacar lugares' : 'Ubicar en uno o varios lugares'}</button>
          )}
        </>
      )}
    </li>
  )
}
