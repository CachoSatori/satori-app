// Inventario C2 · «Lugares»: los lugares de guardado de Barra y Cocina de un local, y qué productos hay en cada uno
// y en qué orden (el de la estantería: así aparecen en el conteo). Configuran el owner, el manager del local y el
// jefe de esa área (marca en la ficha del empleado); la base decide y responde «no podés…» al resto.
// Solo se ve nombre y unidad del producto: ni costo, ni stock, ni proveedor.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import {
  lugarBaja, lugarGuardar, lugarProductos, lugaresLeer, productosDelLocal,
  type LugarConfig, type ProductoElegible, type ProductoLugar,
} from '../../../shared/api/invConteo'
import { AREAS, NOMBRE_AREA, type Area } from './conteoLogica'
import { ListaOrdenable } from './ListaOrdenable'

const GERENCIA = new Set(['owner', 'manager'])

export function InvLugares({ local, rol }: { local: string; rol: string }) {
  const [area, setArea] = useState<Area>('barra')
  const [lugares, setLugares] = useState<LugarConfig[] | null>(null)
  const [otraArea, setOtraArea] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [abierto, setAbierto] = useState<string | null>(null)
  const [nuevo, setNuevo] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const soloLectura = rol === 'contador'

  const [vuelta, setVuelta] = useState(0)
  const cargar = useCallback(() => setVuelta(n => n + 1), [])
  useEffect(() => {
    let vivo = true
    void (async () => {
      const r = await lugaresLeer(local, area)
      if (!vivo) return
      if (!r.ok) { setLugares(null); setError(r.error); return }
      setError(null)
      setLugares(r.data)
      // productos que ya se cuentan en la otra área (la base los rechaza: un producto, un área por local)
      if (GERENCIA.has(rol)) {
        const o = await lugaresLeer(local, area === 'barra' ? 'cocina' : 'barra')
        if (vivo) setOtraArea(new Set(o.ok ? o.data.flatMap(l => l.productos.map(p => p.id)) : []))
      }
    })()
    return () => { vivo = false }
  }, [local, area, rol, vuelta])

  async function hacer<T>(f: () => Promise<{ ok: true; data: T } | { ok: false; error: string }>, hecho: string) {
    setOcupado(true); setMsg(null); setError(null)
    const r = await f()
    setOcupado(false)
    if (!r.ok) { setError(r.error); return false }
    setMsg(hecho); cargar(); return true
  }

  async function reordenarLugares(n: LugarConfig[]) {
    setLugares(n)
    setOcupado(true); setError(null)
    for (let i = 0; i < n.length; i++) {
      if (n[i].orden === i + 1) continue
      const r = await lugarGuardar({ local, area, id: n[i].id, nombre: null, orden: i + 1 })
      if (!r.ok) { setError(r.error); break }
    }
    setOcupado(false)
    cargar()
  }

  const lugarAbierto = lugares?.find(l => l.id === abierto) ?? null

  return (
    <div className="cnt est cnt-config">
      <div className="cnt-opciones" role="tablist" aria-label="Área">
        {AREAS.map(a => (
          <button key={a} type="button" role="tab" aria-selected={a === area}
            className={`cnt-opcion${a === area ? ' activa' : ''}`}
            onClick={() => { if (a !== area) { setLugares(null); setAbierto(null); setError(null); setMsg(null); setArea(a) } }}>{NOMBRE_AREA[a]}</button>
        ))}
      </div>
      {error && <Aviso tipo="error" titulo={error} />}
      {msg && <Aviso tipo="hecho" titulo={msg} />}
      {lugares === null ? (!error && <p className="cnt-nota">Cargando…</p>) : lugarAbierto ? (
        <EditorProductos key={lugarAbierto.id} lugar={lugarAbierto} local={local} rol={rol} hermanos={lugares}
          otraArea={otraArea} soloLectura={soloLectura}
          onVolver={() => setAbierto(null)}
          onGuardar={ids => hacer(() => lugarProductos(lugarAbierto.id, ids), `Guardado: ${lugarAbierto.nombre} con ${ids.length} productos.`)} />
      ) : (
        <>
          <p className="cnt-nota">
            Cada lugar es una estantería, heladera o bodega de {NOMBRE_AREA[area]}. El orden de esta lista es el del recorrido
            al contar. Arrastrá desde ⠿ o usá ▲ ▼.
          </p>
          {lugares.length === 0 ? <p className="cnt-nota">Todavía no hay lugares en {NOMBRE_AREA[area]}.</p> : (
            <ListaOrdenable items={lugares} clave={l => l.id} etiqueta={l => l.nombre} deshabilitada={soloLectura || ocupado}
              onCambio={n => void reordenarLugares(n)}
              render={l => <FilaLugar lugar={l} soloLectura={soloLectura} ocupado={ocupado}
                onAbrir={() => { setAbierto(l.id); setMsg(null) }}
                onRenombrar={nombre => hacer(() => lugarGuardar({ local, area, id: l.id, nombre, orden: null }), `Ahora se llama «${nombre}».`)}
                onBaja={() => hacer(() => lugarBaja(l.id), `«${l.nombre}» se dio de baja.`)} />} />
          )}
          {!soloLectura && (
            <form className="cnt-fila-form" onSubmit={e => {
              e.preventDefault()
              const n = nuevo.trim()
              if (!n) return
              void hacer(() => lugarGuardar({ local, area, id: null, nombre: n, orden: (lugares.length + 1) }), `Lugar «${n}» creado.`)
                .then(ok => { if (ok) setNuevo('') })
            }}>
              <label className="cnt-etq" htmlFor="cnt-nuevo-lugar">Lugar nuevo en {NOMBRE_AREA[area]}</label>
              <input id="cnt-nuevo-lugar" className="tip-input" maxLength={60} value={nuevo} placeholder="Ej.: Heladera de abajo"
                onChange={e => setNuevo(e.target.value)} />
              <button type="submit" className="cnt-accion primaria" disabled={ocupado || !nuevo.trim()}>Crear</button>
            </form>
          )}
        </>
      )}
    </div>
  )
}

function FilaLugar({ lugar, soloLectura, ocupado, onAbrir, onRenombrar, onBaja }: {
  lugar: LugarConfig; soloLectura: boolean; ocupado: boolean
  onAbrir: () => void; onRenombrar: (n: string) => Promise<boolean>; onBaja: () => Promise<boolean>
}) {
  const [editando, setEditando] = useState(false)
  const [nombre, setNombre] = useState(lugar.nombre)
  const [baja, setBaja] = useState(false)
  if (editando) {
    return (
      <form className="cnt-fila-form" onSubmit={e => { e.preventDefault(); if (nombre.trim()) void onRenombrar(nombre.trim()).then(ok => { if (ok) setEditando(false) }) }}>
        <input className="tip-input" aria-label="Nombre del lugar" maxLength={60} value={nombre} onChange={e => setNombre(e.target.value)} />
        <button type="submit" className="cnt-accion primaria" disabled={ocupado}>Guardar</button>
        <button type="button" className="cnt-accion texto" onClick={() => { setEditando(false); setNombre(lugar.nombre) }}>Cancelar</button>
      </form>
    )
  }
  return (
    <div className="cnt-fila-lugar">
      <button type="button" className="cnt-link fuerte" onClick={onAbrir}>{lugar.nombre}</button>
      <span className="cnt-nota">{lugar.productos.length} productos</span>
      {!soloLectura && (baja ? (
        <span>¿Dar de baja «{lugar.nombre}»? Sus productos dejan de contarse acá; los conteos viejos no cambian.{' '}
          <button type="button" className="cnt-link peligro" disabled={ocupado} onClick={() => void onBaja()}>Sí, dar de baja</button>{' '}
          <button type="button" className="cnt-link" onClick={() => setBaja(false)}>No</button></span>
      ) : (
        <span className="cnt-acciones-fila">
          <button type="button" className="cnt-link" onClick={() => setEditando(true)}>Renombrar</button>
          <button type="button" className="cnt-link peligro" onClick={() => setBaja(true)}>Dar de baja</button>
        </span>
      ))}
    </div>
  )
}

function EditorProductos({ lugar, local, rol, hermanos, otraArea, soloLectura, onVolver, onGuardar }: {
  lugar: LugarConfig; local: string; rol: string; hermanos: LugarConfig[]; otraArea: Set<string>; soloLectura: boolean
  onVolver: () => void; onGuardar: (ids: string[]) => Promise<boolean>
}) {
  const [lista, setLista] = useState<ProductoLugar[]>(lugar.productos)
  const [cambios, setCambios] = useState(false)
  const [busca, setBusca] = useState('')
  const [delLocal, setDelLocal] = useState<ProductoElegible[] | null>(null)
  const gerencia = GERENCIA.has(rol)

  useEffect(() => {
    if (!gerencia || soloLectura) return
    let vivo = true
    void productosDelLocal(local).then(r => { if (vivo) setDelLocal(r.ok ? r.data : []) })
    return () => { vivo = false }
  }, [local, gerencia, soloLectura])

  // Candidatos: gerencia, los productos activos del local que no se cuentan en la otra área; el jefe del área, los
  // que ya están en otro lugar de su área (para leer el catálogo entero hace falta la gerencia).
  const candidatos = useMemo<ProductoElegible[]>(() => {
    const ya = new Set(lista.map(p => p.id))
    const base: ProductoElegible[] = gerencia
      ? (delLocal ?? []).filter(p => !otraArea.has(p.id))
      : Array.from(new Map(hermanos.filter(h => h.id !== lugar.id).flatMap(h => h.productos).map(p => [p.id, p])).values())
    const q = busca.trim().toLowerCase()
    return base.filter(p => !ya.has(p.id) && (!q || p.nombre.toLowerCase().includes(q))).slice(0, 30)
  }, [lista, gerencia, delLocal, otraArea, hermanos, lugar.id, busca])

  const cambiar = (n: ProductoLugar[]) => { setLista(n); setCambios(true) }

  return (
    <section>
      <header className="cnt-encabezado">
        <button type="button" className="cnt-link" onClick={onVolver}>‹ Lugares</button>
        <div><div className="cnt-area">{lugar.nombre}</div><div className="cnt-fecha">{lista.length} productos, en el orden de la estantería</div></div>
      </header>
      {lista.length === 0 ? <p className="cnt-nota">Este lugar no tiene productos todavía.</p> : (
        <ListaOrdenable items={lista} clave={p => p.id} etiqueta={p => p.nombre} deshabilitada={soloLectura} onCambio={cambiar}
          render={p => (
            <span className="cnt-fila-prod">
              <span>{p.nombre} <small className="cnt-nota">{p.unidad}</small></span>
              {!soloLectura && <button type="button" className="cnt-link peligro" aria-label={`Sacar ${p.nombre}`}
                onClick={() => cambiar(lista.filter(x => x.id !== p.id))}>Sacar</button>}
            </span>
          )} />
      )}
      {!soloLectura && (
        <div className="cnt-agregar">
          <label className="cnt-etq" htmlFor="cnt-buscar">Agregar producto</label>
          <input id="cnt-buscar" className="tip-input" value={busca} placeholder="Buscar por nombre" onChange={e => setBusca(e.target.value)} />
          {!gerencia && <p className="cnt-nota">Podés traer productos que ya están en otro lugar de tu área. Un producto nuevo lo suma el gerente.</p>}
          {gerencia && delLocal === null ? <p className="cnt-nota">Cargando productos…</p> : (
            <ul className="cnt-candidatos">
              {candidatos.map(p => (
                <li key={p.id}><button type="button" className="cnt-link" onClick={() => cambiar([...lista, { id: p.id, nombre: p.nombre, unidad: p.unidad, orden: lista.length + 1 }])}>
                  + {p.nombre} <small className="cnt-nota">{p.unidad}</small></button></li>
              ))}
              {candidatos.length === 0 && <li className="cnt-nota">Nada para agregar{busca ? ' con esa búsqueda' : ''}.</li>}
            </ul>
          )}
          <div className="cnt-pie">
            <button type="button" className="cnt-accion primaria" disabled={!cambios}
              onClick={() => void onGuardar(lista.map(p => p.id)).then(ok => { if (ok) setCambios(false) })}>Guardar lista y orden</button>
          </div>
        </div>
      )}
    </section>
  )
}
