// «Lugares y orden» en Satori Conteo (mig 270). Para el JEFE del área, en la tablet, con el código del aparato: crear,
// renombrar, ordenar y dar de baja lugares, y en cada lugar ordenar los productos (con el dedo o con ▲ ▼), pasarlos a
// otro lugar o sacarlos. Sumar productos NO va acá (se hace al contar con «Agregar» o con «Ubicar productos nuevos»).
// La base decide quién puede (jefe vigente del área, local y área del aparato) y frena lo que rompería un conteo
// abierto; la pantalla además frena lo que está a medias en ESTA tablet (borrador o cola sin enviar).
import { useCallback, useEffect, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { NOMBRE_AREA, type Area } from './conteoLogica'
import { ListaOrdenable } from './ListaOrdenable'
import type { LugarAparato, LugaresAparato as Lugares, ProductoDelLugar } from './lugaresLogica'

type R<T> = { ok: true; data: T } | { ok: false; error: string; code?: string; red?: boolean }
export interface FuenteLugares {
  /** El personal del local para «¿Quién sos?» (el mismo del conteo). */
  empleados: (area: Area) => Promise<R<{ id: string; nombre: string }[]>>
  leer: (area: Area, empleado: string) => Promise<R<Lugares>>
  guardar: (area: Area, empleado: string, lugar: string | null, nombre: string) => Promise<R<string>>
  ordenarLugares: (area: Area, empleado: string, lugares: string[]) => Promise<R<number>>
  baja: (area: Area, empleado: string, lugar: string) => Promise<R<boolean>>
  ordenarProductos: (area: Area, empleado: string, lugar: string, productos: string[]) => Promise<R<boolean>>
  sacar: (area: Area, empleado: string, lugar: string, producto: string, destino: string | null) => Promise<R<{ yaEstaba: boolean }>>
  /** Lugares con un conteo a medias en este aparato (borrador o cola). */
  aMedias: () => Set<string>
}

type Nota = { tipo: 'hecho' | 'error' | 'atencion'; texto: string } | null

export default function LugaresAparato({ fuente, areas, areaInicial, onSalir }: {
  fuente: FuenteLugares; areas: Area[]; areaInicial: Area | null; onSalir: () => void
}) {
  const [area, setArea] = useState<Area | null>(areaInicial ?? (areas.length === 1 ? areas[0] : null))
  const [empleado, setEmpleado] = useState<{ id: string; nombre: string } | null>(null)

  if (!area) return (
    <section className="cnt est cnt-paso lug" data-testid="lugares">
      <h2 className="cnt-titulo">Lugares y orden</h2>
      <p className="cnt-nota">¿De qué área?</p>
      <div className="cnt-opciones">
        {areas.map(a => <button key={a} type="button" className="cnt-opcion grande" onClick={() => setArea(a)}>{NOMBRE_AREA[a]}</button>)}
      </div>
      <div className="cnt-pie"><button type="button" className="cnt-accion texto" onClick={onSalir}>Salir</button></div>
    </section>
  )
  if (!empleado) return <Quien fuente={fuente} area={area} onElegir={setEmpleado} onSalir={onSalir}
    onOtraArea={areas.length > 1 ? () => setArea(null) : undefined} />
  return <Editor key={`${area}|${empleado.id}`} fuente={fuente} area={area} empleado={empleado}
    onCambiarQuien={() => setEmpleado(null)} onSalir={onSalir} />
}

function Quien({ fuente, area, onElegir, onSalir, onOtraArea }: {
  fuente: FuenteLugares; area: Area; onElegir: (e: { id: string; nombre: string }) => void; onSalir: () => void; onOtraArea?: () => void
}) {
  const [lista, setLista] = useState<{ id: string; nombre: string }[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [vuelta, setVuelta] = useState(0)
  useEffect(() => {
    let vivo = true
    void fuente.empleados(area).then(r => { if (!vivo) return; if (r.ok) setLista(r.data); else setError(r.error) })
    return () => { vivo = false }
  }, [fuente, area, vuelta])
  return (
    <section className="cnt est cnt-paso lug" data-testid="lugares-quien">
      <h2 className="cnt-titulo">Lugares y orden · {NOMBRE_AREA[area]}</h2>
      <p className="cnt-nota">Acá se ordenan los lugares de {NOMBRE_AREA[area]} y los productos de cada uno, en el orden en que se cuentan.
        Solo el jefe de {NOMBRE_AREA[area]} puede cambiarlos.</p>
      <h3 className="cnt-subtitulo">¿Quién sos?</h3>
      {error ? (
        <>
          <Aviso tipo="error" titulo={error} />
          <div className="cnt-pie"><button type="button" className="cnt-accion" onClick={() => { setError(null); setVuelta(v => v + 1) }}>Probar de nuevo</button></div>
        </>
      ) : lista === null ? <p className="cnt-nota" role="status">Cargando…</p> : lista.length === 0 ? (
        <Aviso tipo="atencion" titulo="No hay nombres para este local.">Avisá al gerente.</Aviso>
      ) : (
        <div className="cnt-opciones nombres">
          {lista.map(e => <button key={e.id} type="button" className="cnt-opcion" onClick={() => onElegir(e)}>{e.nombre}</button>)}
        </div>
      )}
      <div className="cnt-pie">
        {onOtraArea && <button type="button" className="cnt-accion texto" onClick={onOtraArea}>‹ Otra área</button>}
        <button type="button" className="cnt-accion texto" onClick={onSalir}>Salir</button>
      </div>
    </section>
  )
}

function Editor({ fuente, area, empleado, onCambiarQuien, onSalir }: {
  fuente: FuenteLugares; area: Area; empleado: { id: string; nombre: string }; onCambiarQuien: () => void; onSalir: () => void
}) {
  const [datos, setDatos] = useState<Lugares | null>(null)
  const [error, setError] = useState<{ texto: string; noJefe: boolean } | null>(null)
  const [nota, setNota] = useState<Nota>(null)
  const [ocupado, setOcupado] = useState(false)
  const [abierto, setAbierto] = useState<string | null>(null)
  const [nuevo, setNuevo] = useState('')
  const [vuelta, setVuelta] = useState(0)
  const [aMedias, setAMedias] = useState<Set<string>>(() => fuente.aMedias())
  const recargar = useCallback(() => { setVuelta(v => v + 1); setAMedias(fuente.aMedias()) }, [fuente])

  useEffect(() => {
    let vivo = true
    void fuente.leer(area, empleado.id).then(r => {
      if (!vivo) return
      if (!r.ok) { setError({ texto: r.error, noJefe: r.code === '42501' && /jefe/i.test(r.error) }); return }
      setError(null); setDatos(r.data)
    })
    return () => { vivo = false }
  }, [fuente, area, empleado.id, vuelta])

  /** Corre una acción; si sale bien, avisa y vuelve a leer de la base (lo que se ve es siempre lo guardado). */
  async function hacer<T>(f: () => Promise<R<T>>, hecho: string | ((d: T) => string)): Promise<boolean> {
    setOcupado(true); setNota(null)
    const r = await f()
    setOcupado(false)
    if (!r.ok) { setNota({ tipo: 'error', texto: r.error }); recargar(); return false }
    setNota({ tipo: 'hecho', texto: typeof hecho === 'string' ? hecho : hecho(r.data) }); recargar(); return true
  }

  const titulo = `Lugares y orden · ${NOMBRE_AREA[area]}`
  const encabezado = (
    <>
      <header className="cnt-encabezado">
        <div className="cnt-area">{titulo}</div>
        <button type="button" className="cnt-link" onClick={onSalir}>Salir</button>
      </header>
      <p className="cnt-quien">Cambia: <strong>{empleado.nombre}</strong>{' '}
        <button type="button" className="cnt-link" onClick={onCambiarQuien}>Cambiar</button></p>
    </>
  )

  if (error) return (
    <section className="cnt est cnt-paso lug" data-testid={error.noJefe ? 'lugares-no-jefe' : 'lugares'}>
      {encabezado}
      <Aviso tipo="error" titulo={error.texto} />
      <div className="cnt-pie">
        {error.noJefe
          ? <button type="button" className="cnt-accion" onClick={onCambiarQuien}>Elegir otro nombre</button>
          : <button type="button" className="cnt-accion" onClick={() => { setError(null); recargar() }}>Probar de nuevo</button>}
        <button type="button" className="cnt-accion texto" onClick={onSalir}>Salir</button>
      </div>
    </section>
  )
  if (!datos) return <p className="cnt-nota" role="status">Cargando los lugares…</p>

  const lugar = datos.lugares.find(l => l.id === abierto) ?? null
  const avisoNota = nota && <Aviso tipo={nota.tipo} titulo={nota.texto} />

  if (lugar) return (
    <section className="cnt est cnt-paso lug" data-testid="lugar-abierto">
      {encabezado}
      <EditorLugar lugar={lugar} otros={datos.lugares.filter(l => l.id !== lugar.id)} aMedias={aMedias.has(lugar.id)}
        ocupado={ocupado} nota={avisoNota} onVolver={() => { setAbierto(null); setNota(null) }}
        onOrdenar={ids => {
          setDatos({ ...datos, lugares: datos.lugares.map(l => l.id === lugar.id
            ? { ...l, productos: ids.map(id => l.productos.find(p => p.id === id)!).filter(Boolean) } : l) })
          return hacer(() => fuente.ordenarProductos(area, empleado.id, lugar.id, ids), 'Orden guardado.')
        }}
        onSacar={(p, destino) => hacer(() => fuente.sacar(area, empleado.id, lugar.id, p.id, destino?.id ?? null),
          d => destino ? (d.yaEstaba ? `«${p.nombre}» ya estaba en «${destino.nombre}»: lo sacamos de «${lugar.nombre}».`
            : `«${p.nombre}» pasó a «${destino.nombre}» (al final).`) : `«${p.nombre}» ya no está en «${lugar.nombre}».`)} />
    </section>
  )

  return (
    <section className="cnt est cnt-paso lug" data-testid="lugares-lista">
      {encabezado}
      <p className="cnt-nota">Cada lugar es una estantería, heladera o bodega. El orden de esta lista es el recorrido al contar.
        Arrastrá desde ⠿ o usá ▲ ▼. Se guarda solo.</p>
      {avisoNota}
      {datos.lugares.length === 0 ? <p className="cnt-nota">Todavía no hay lugares en {NOMBRE_AREA[area]}.</p> : (
        <ListaOrdenable items={datos.lugares} clave={l => l.id} etiqueta={l => l.nombre} deshabilitada={ocupado}
          onCambio={n => { setDatos({ ...datos, lugares: n }); void hacer(() => fuente.ordenarLugares(area, empleado.id, n.map(l => l.id)), 'Orden guardado.') }}
          render={l => <FilaLugar lugar={l} aMedias={aMedias.has(l.id)} ocupado={ocupado}
            onAbrir={() => { setAbierto(l.id); setNota(null); setAMedias(fuente.aMedias()) }}
            onRenombrar={nombre => hacer(() => fuente.guardar(area, empleado.id, l.id, nombre), `Ahora se llama «${nombre}».`)}
            onBaja={() => hacer(() => fuente.baja(area, empleado.id, l.id), `«${l.nombre}» se dio de baja.`)} />} />
      )}
      <form className="cnt-fila-form lug-nuevo" onSubmit={e => {
        e.preventDefault()
        const n = nuevo.trim()
        if (!n) return
        void hacer(() => fuente.guardar(area, empleado.id, null, n), `Lugar «${n}» creado, al final de la lista.`).then(ok => { if (ok) setNuevo('') })
      }}>
        <label className="cnt-etq" htmlFor="lug-nuevo">Lugar nuevo en {NOMBRE_AREA[area]}</label>
        <input id="lug-nuevo" className="tip-input" maxLength={60} value={nuevo} placeholder="Ej.: Heladera de abajo"
          onChange={e => setNuevo(e.target.value)} />
        <button type="submit" className="cnt-accion primaria" disabled={ocupado || !nuevo.trim()}>Crear</button>
      </form>
      <div className="cnt-pie"><button type="button" className="cnt-accion" onClick={onSalir}>Listo, volver al inicio</button></div>
    </section>
  )
}

function FilaLugar({ lugar, aMedias, ocupado, onAbrir, onRenombrar, onBaja }: {
  lugar: LugarAparato; aMedias: boolean; ocupado: boolean
  onAbrir: () => void; onRenombrar: (n: string) => Promise<boolean>; onBaja: () => Promise<boolean>
}) {
  const [modo, setModo] = useState<'ver' | 'renombrar' | 'baja'>('ver')
  const [nombre, setNombre] = useState(lugar.nombre)
  const n = lugar.productos.length
  if (modo === 'renombrar') return (
    <form className="cnt-fila-form" onSubmit={e => { e.preventDefault(); if (nombre.trim()) void onRenombrar(nombre.trim()).then(ok => { if (ok) setModo('ver') }) }}>
      <input className="tip-input" aria-label="Nombre del lugar" maxLength={60} value={nombre} onChange={e => setNombre(e.target.value)} />
      <button type="submit" className="cnt-accion primaria" disabled={ocupado || !nombre.trim()}>Guardar</button>
      <button type="button" className="cnt-accion texto" onClick={() => { setModo('ver'); setNombre(lugar.nombre) }}>Cancelar</button>
    </form>
  )
  if (modo === 'baja') {
    // la regla es de la base; acá se explica antes de intentar
    const freno = n > 0 ? `Primero pasá a otro lugar o sacá sus ${n} ${n === 1 ? 'producto' : 'productos'}.`
      : lugar.conteoAbierto ? 'Tiene un conteo sin aprobar: se puede dar de baja cuando lo aprueben.'
        : aMedias ? 'Hay un conteo sin enviar de este lugar en esta tablet: mandalo primero.' : null
    return (
      <div className="lug-confirmar" data-testid="confirmar-baja">
        <strong>¿Dar de baja «{lugar.nombre}»?</strong>
        {freno ? <p className="cnt-nota">{freno}</p> : <p className="cnt-nota">Ya no va a aparecer al contar. Lo contado antes no se borra.</p>}
        <span className="cnt-acciones-fila">
          {!freno && <button type="button" className="cnt-accion peligro" disabled={ocupado} onClick={() => void onBaja()}>Sí, dar de baja</button>}
          <button type="button" className="cnt-accion texto" onClick={() => setModo('ver')}>{freno ? 'Entendido' : 'No'}</button>
        </span>
      </div>
    )
  }
  return (
    <div className="cnt-fila-lugar lug-fila">
      <button type="button" className="cnt-link fuerte" onClick={onAbrir}>{lugar.nombre}</button>
      <span className="cnt-nota">{n} {n === 1 ? 'producto' : 'productos'}{lugar.conteoAbierto ? ' · contando' : ''}</span>
      <span className="cnt-acciones-fila">
        <button type="button" className="cnt-link" onClick={onAbrir} aria-label={`Abrir ${lugar.nombre}`}>Abrir</button>
        <button type="button" className="cnt-link" onClick={() => setModo('renombrar')}>Renombrar</button>
        <button type="button" className="cnt-link peligro" onClick={() => setModo('baja')}>Dar de baja</button>
      </span>
    </div>
  )
}

function EditorLugar({ lugar, otros, aMedias, ocupado, nota, onVolver, onOrdenar, onSacar }: {
  lugar: LugarAparato; otros: LugarAparato[]; aMedias: boolean; ocupado: boolean; nota: React.ReactNode
  onVolver: () => void; onOrdenar: (ids: string[]) => Promise<boolean>
  onSacar: (p: ProductoDelLugar, destino: LugarAparato | null) => Promise<boolean>
}) {
  const [moviendo, setMoviendo] = useState<ProductoDelLugar | null>(null)
  const [sacando, setSacando] = useState<ProductoDelLugar | null>(null)
  const n = lugar.productos.length
  const trabado = (p: ProductoDelLugar) => p.contado || aMedias

  return (
    <>
      <header className="cnt-encabezado">
        <button type="button" className="cnt-link" onClick={onVolver}>‹ Lugares</button>
        <div><div className="cnt-area">{lugar.nombre}</div><div className="cnt-fecha">{n} {n === 1 ? 'producto' : 'productos'}, en el orden de la estantería</div></div>
      </header>
      {aMedias && (
        <Aviso tipo="atencion" titulo="Hay un conteo sin enviar de este lugar en esta tablet.">
          Podés cambiar el orden. Para pasar o sacar productos, primero mandá ese conteo.
        </Aviso>
      )}
      {lugar.productos.some(p => p.contado) && (
        <p className="cnt-nota">Los marcados «contado» ya se contaron en el conteo abierto: se pueden mover cuando lo aprueben o cuando cierre.</p>
      )}
      {nota}
      {moviendo ? (
        <div className="lug-confirmar" data-testid="mover">
          <strong>¿A dónde pasa «{moviendo.nombre}»?</strong>
          {otros.length === 0 ? <p className="cnt-nota">No hay otro lugar en esta área. Creá uno en la lista de lugares.</p> : (
            <div className="cnt-opciones lug-destinos">
              {otros.map(o => (
                <button key={o.id} type="button" className="cnt-opcion" disabled={ocupado}
                  onClick={() => void onSacar(moviendo, o).then(ok => { if (ok) setMoviendo(null) })}>{o.nombre}</button>
              ))}
            </div>
          )}
          <p className="cnt-nota">Queda al final de ese lugar; después lo podés ordenar.</p>
          <span className="cnt-acciones-fila">
            <button type="button" className="cnt-accion texto" onClick={() => setMoviendo(null)}>Cancelar</button>
          </span>
        </div>
      ) : sacando ? (
        <div className="lug-confirmar" data-testid="sacar">
          <strong>¿Sacar «{sacando.nombre}» de «{lugar.nombre}»?</strong>
          <p className="cnt-nota">Deja de contarse acá. Si no está en otro lugar, queda «sin lugar» hasta que lo ubiquen.
            {' '}Si también se cuenta en la otra área, lo que quede acá cuenta como gastado: primero contalo o pasalo.</p>
          <span className="cnt-acciones-fila">
            <button type="button" className="cnt-accion peligro" disabled={ocupado}
              onClick={() => void onSacar(sacando, null).then(ok => { if (ok) setSacando(null) })}>Sí, sacar</button>
            <button type="button" className="cnt-accion texto" onClick={() => setSacando(null)}>No</button>
          </span>
        </div>
      ) : n === 0 ? (
        <p className="cnt-nota">Este lugar está vacío. Si ya no se usa, lo podés dar de baja desde la lista de lugares.</p>
      ) : (
        <ListaOrdenable items={lugar.productos} clave={p => p.id} etiqueta={p => p.nombre} deshabilitada={ocupado}
          onCambio={nuevo => void onOrdenar(nuevo.map(p => p.id))}
          render={p => (
            <span className="cnt-fila-prod lug-prod">
              <span>{p.nombre} <small className="cnt-nota">{p.unidad}</small>{p.contado && <small className="lug-contado"> contado</small>}</span>
              <span className="cnt-acciones-fila">
                <button type="button" className="cnt-link" disabled={trabado(p) || ocupado} aria-label={`Pasar ${p.nombre} a otro lugar`}
                  onClick={() => setMoviendo(p)}>Pasar a…</button>
                <button type="button" className="cnt-link peligro" disabled={trabado(p) || ocupado} aria-label={`Sacar ${p.nombre}`}
                  onClick={() => setSacando(p)}>Sacar</button>
              </span>
            </span>
          )} />
      )}
      <p className="cnt-nota">Para sumar un producto a este lugar: «Agregar» al contar, o «Ubicar productos nuevos» en el inicio.</p>
      <div className="cnt-pie"><button type="button" className="cnt-accion" onClick={onVolver}>‹ Volver a los lugares</button></div>
    </>
  )
}
