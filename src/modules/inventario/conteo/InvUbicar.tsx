// Inventario · «Ubicar productos» (mig 251), dentro de «Lugares». Pensada para el jefe de Barra o de Cocina en el celular:
//   · Por confirmar: un producto por vez con el lugar propuesto (de la planilla o de un parecido) y tres botones grandes:
//     «✓ Va acá» · «Otro lugar» · «✗ No se guarda en esta área». Un toque y pasa al siguiente; «Deshacer» del último.
//   · Sin ubicar: los productos activos del área que no están en ningún lugar, con los mismos botones (sin sugerencia:
//     primero se elige el lugar).
//   · Buscar: en qué lugar o lugares está cada producto; moverlo, sumarlo a otro lugar o sacarlo.
// La base decide quién puede (owner, manager del local, jefe de ESA área); el contador ve sin botones. Solo nombre,
// unidad y lugares: ni costo, ni stock, ni proveedor.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { lugarCatalogo, type ProductoElegible } from '../../../shared/api/invConteo'
import {
  ubicarDecidir, ubicarDeshacer, ubicarEstado, ubicarProducto,
  type EstadoUbicar, type PorConfirmar, type Resultado, type SinUbicar,
} from '../../../shared/api/invUbicar'
import { NOMBRE_AREA, type Area } from './conteoLogica'

type Vista = 'confirmar' | 'sin' | 'buscar'
interface Hecho { accion: string; texto: string }

export function InvUbicar({ local, area, onVolver }: { local: string; area: Area; onVolver: () => void }) {
  const [estado, setEstado] = useState<EstadoUbicar | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [vista, setVista] = useState<Vista>('confirmar')
  const [ocupado, setOcupado] = useState(false)
  const [ultimo, setUltimo] = useState<Hecho | null>(null)
  const [vuelta, setVuelta] = useState(0)
  const recargar = useCallback(() => setVuelta(n => n + 1), [])

  useEffect(() => {
    let vivo = true
    void ubicarEstado(local, area).then(r => {
      if (!vivo) return
      if (!r.ok) { setError(r.error); setEstado(null); return }
      setError(null); setEstado(r.data)
    })
    return () => { vivo = false }
  }, [local, area, vuelta])

  /** Corre una acción; si sale bien, la deja como «último» (para Deshacer) y recarga. */
  async function hacer(f: () => Promise<Resultado<string>>, texto: string) {
    setOcupado(true); setError(null)
    const r = await f()
    setOcupado(false)
    if (!r.ok) { setError(r.error); recargar(); return false }
    setUltimo({ accion: r.data, texto }); recargar(); return true
  }
  async function deshacer() {
    if (!ultimo) return
    setOcupado(true); setError(null)
    const r = await ubicarDeshacer(ultimo.accion)
    setOcupado(false)
    if (!r.ok) { setError(r.error); return }
    setUltimo(null); recargar()
  }

  const puede = estado?.puede === true
  return (
    <section className="cnt-ubicar" data-testid="inv-ubicar">
      <header className="cnt-encabezado">
        <button type="button" className="cnt-link" onClick={onVolver}>‹ Lugares</button>
        <div><div className="cnt-area">Ubicar productos · {NOMBRE_AREA[area]}</div>
          <div className="cnt-fecha">Confirmá dónde se guarda cada producto</div></div>
      </header>
      <div className="cnt-opciones" role="tablist" aria-label="Qué ubicar">
        {([['confirmar', `Por confirmar${estado ? ` (${estado.por_confirmar.length})` : ''}`],
           ['sin', `Sin ubicar${estado ? ` (${estado.sin_ubicar.length})` : ''}`],
           ['buscar', 'Buscar producto']] as [Vista, string][]).map(([id, txt]) => (
          <button key={id} type="button" role="tab" aria-selected={vista === id}
            className={`cnt-opcion${vista === id ? ' activa' : ''}`} onClick={() => setVista(id)}>{txt}</button>
        ))}
      </div>
      {error && <Aviso tipo="error" titulo={error} />}
      {ultimo && (
        <div className="cnt-deshacer" role="status">
          <span>{ultimo.texto}</span>
          <button type="button" className="cnt-accion" disabled={ocupado} onClick={() => void deshacer()}>Deshacer</button>
        </div>
      )}
      {!estado ? (!error && <p className="cnt-nota">Cargando…</p>) : (
        <>
          {!puede && <p className="cnt-nota">Solo lectura: lo ubican el jefe del área, el manager o el owner.</p>}
          {vista === 'confirmar' && (
            <PorConfirmarLista items={estado.por_confirmar} estado={estado} puede={puede} ocupado={ocupado} area={area}
              onAca={p => hacer(() => ubicarDecidir(p.propuesta_id, 'aca'), `${p.nombre} → ${p.lugar}.`)}
              onOtro={(p, l) => hacer(() => ubicarDecidir(p.propuesta_id, 'otro', l.id), `${p.nombre} → ${l.nombre}.`)}
              onFuera={p => hacer(() => ubicarDecidir(p.propuesta_id, 'fuera'), `${p.nombre}: no se guarda en ${NOMBRE_AREA[area]}.`)} />
          )}
          {vista === 'sin' && (
            <SinUbicarLista items={estado.sin_ubicar} estado={estado} puede={puede} ocupado={ocupado} area={area}
              onAca={(p, l) => hacer(() => ubicarProducto({ local, area, producto: p.producto_id, accion: 'sumar', lugar: l.id }), `${p.nombre} → ${l.nombre}.`)}
              onFuera={p => hacer(() => ubicarProducto({ local, area, producto: p.producto_id, accion: 'fuera' }), `${p.nombre}: no se guarda en ${NOMBRE_AREA[area]}.`)} />
          )}
          {vista === 'buscar' && !puede && <p className="cnt-nota">El buscador para mover productos es del jefe del área, el manager o el owner.</p>}
          {vista === 'buscar' && puede && (
            <Buscador local={local} area={area} estado={estado} ocupado={ocupado} vuelta={vuelta}
              onAccion={(producto, nombre, accion, lugar, desde, texto) =>
                hacer(() => ubicarProducto({ local, area, producto, accion, lugar, desde }), `${nombre}: ${texto}.`)} />
          )}
        </>
      )}
    </section>
  )
}

/** Selector de lugar del área (excepto `sin`). */
function ElegirLugar({ estado, sin, valor, onCambio, etiqueta }: {
  estado: EstadoUbicar; sin?: string; valor: string; onCambio: (id: string) => void; etiqueta: string
}) {
  return (
    <select className="cnt-select" aria-label={etiqueta} value={valor} onChange={e => onCambio(e.target.value)}>
      <option value="">Elegí el lugar…</option>
      {estado.lugares.filter(l => l.id !== sin).map(l => <option key={l.id} value={l.id}>{l.nombre}</option>)}
    </select>
  )
}

function PorConfirmarLista({ items, estado, puede, ocupado, area, onAca, onOtro, onFuera }: {
  items: PorConfirmar[]; estado: EstadoUbicar; puede: boolean; ocupado: boolean; area: Area
  onAca: (p: PorConfirmar) => Promise<boolean>; onOtro: (p: PorConfirmar, l: { id: string; nombre: string }) => Promise<boolean>
  onFuera: (p: PorConfirmar) => Promise<boolean>
}) {
  const actual = items[0]
  if (!actual) return <p className="cnt-nota cnt-listo">No falta confirmar nada en {NOMBRE_AREA[area]}.</p>
  return (
    <>
      <p className="cnt-faltan">Faltan {items.length}</p>
      <FichaPropuesta key={actual.propuesta_id} actual={actual} estado={estado} puede={puede} ocupado={ocupado}
        onAca={onAca} onOtro={onOtro} onFuera={onFuera} />
      {items.length > 1 && (
        <ol className="cnt-cola" aria-label="Después">
          {items.slice(1, 40).map(p => <li key={p.propuesta_id}><span>{p.nombre}</span><small className="cnt-nota">{p.lugar}</small></li>)}
          {items.length > 41 && <li className="cnt-nota">y {items.length - 41} más…</li>}
        </ol>
      )}
    </>
  )
}

function FichaPropuesta({ actual, estado, puede, ocupado, onAca, onOtro, onFuera }: {
  actual: PorConfirmar; estado: EstadoUbicar; puede: boolean; ocupado: boolean
  onAca: (p: PorConfirmar) => Promise<boolean>; onOtro: (p: PorConfirmar, l: { id: string; nombre: string }) => Promise<boolean>
  onFuera: (p: PorConfirmar) => Promise<boolean>
}) {
  const [otro, setOtro] = useState(false)
  const [lugar, setLugar] = useState('')
  const elegido = estado.lugares.find(l => l.id === lugar)
  return (
    <div className="cnt-ficha" data-testid="ubicar-actual">
      <div className="cnt-ficha-nombre">{actual.nombre} <small className="cnt-nota">{actual.unidad}</small></div>
      <div className="cnt-ficha-lugar">¿Se guarda en <strong>{actual.lugar}</strong>?</div>
      {actual.ya_en.length > 0 && <div className="cnt-nota">Hoy está en: {actual.ya_en.join(', ')}</div>}
      {puede && (otro ? (
        <div className="cnt-botones">
          <ElegirLugar estado={estado} sin={actual.lugar_id} valor={lugar} onCambio={setLugar} etiqueta={`Otro lugar para ${actual.nombre}`} />
          <button type="button" className="cnt-boton si" disabled={ocupado || !elegido}
            onClick={() => elegido && void onOtro(actual, elegido)}>Guardar en ese lugar</button>
          <button type="button" className="cnt-link" onClick={() => setOtro(false)}>Cancelar</button>
        </div>
      ) : (
        <div className="cnt-botones">
          <button type="button" className="cnt-boton si" disabled={ocupado || !actual.lugar_activo} onClick={() => void onAca(actual)}>✓ Va acá</button>
          <button type="button" className="cnt-boton" disabled={ocupado} onClick={() => setOtro(true)}>Otro lugar</button>
          <button type="button" className="cnt-boton no" disabled={ocupado} onClick={() => void onFuera(actual)}>✗ No se guarda en esta área</button>
        </div>
      ))}
    </div>
  )
}

function SinUbicarLista({ items, estado, puede, ocupado, area, onAca, onFuera }: {
  items: SinUbicar[]; estado: EstadoUbicar; puede: boolean; ocupado: boolean; area: Area
  onAca: (p: SinUbicar, l: { id: string; nombre: string }) => Promise<boolean>; onFuera: (p: SinUbicar) => Promise<boolean>
}) {
  const actual = items[0]
  if (!actual) return <p className="cnt-nota cnt-listo">Todos los productos de {NOMBRE_AREA[area]} tienen lugar.</p>
  return (
    <>
      <p className="cnt-faltan">Faltan {items.length}</p>
      <FichaSinUbicar key={actual.producto_id} actual={actual} estado={estado} puede={puede} ocupado={ocupado} area={area}
        onAca={onAca} onFuera={onFuera} />
      {items.length > 1 && (
        <ol className="cnt-cola" aria-label="Después">
          {items.slice(1, 40).map(p => <li key={p.producto_id}><span>{p.nombre}</span><small className="cnt-nota">{p.unidad}</small></li>)}
          {items.length > 41 && <li className="cnt-nota">y {items.length - 41} más…</li>}
        </ol>
      )}
    </>
  )
}

function FichaSinUbicar({ actual, estado, puede, ocupado, area, onAca, onFuera }: {
  actual: SinUbicar; estado: EstadoUbicar; puede: boolean; ocupado: boolean; area: Area
  onAca: (p: SinUbicar, l: { id: string; nombre: string }) => Promise<boolean>; onFuera: (p: SinUbicar) => Promise<boolean>
}) {
  const [lugar, setLugar] = useState('')
  const elegido = estado.lugares.find(l => l.id === lugar)
  return (
    <div className="cnt-ficha" data-testid="ubicar-actual">
      <div className="cnt-ficha-nombre">{actual.nombre} <small className="cnt-nota">{actual.unidad}</small></div>
      <div className="cnt-ficha-lugar">No está en ningún lugar. ¿Dónde se guarda?</div>
      {puede && (
        <div className="cnt-botones">
          {estado.lugares.length === 0 ? <p className="cnt-nota">Primero creá un lugar en {NOMBRE_AREA[area]}.</p> : (
            <ElegirLugar estado={estado} valor={lugar} onCambio={setLugar} etiqueta={`Lugar para ${actual.nombre}`} />
          )}
          <button type="button" className="cnt-boton si" disabled={ocupado || !elegido}
            onClick={() => elegido && void onAca(actual, elegido)}>✓ Va acá</button>
          <button type="button" className="cnt-boton no" disabled={ocupado} onClick={() => void onFuera(actual)}>✗ No se guarda en esta área</button>
        </div>
      )}
    </div>
  )
}

function Buscador({ local, area, estado, ocupado, vuelta, onAccion }: {
  local: string; area: Area; estado: EstadoUbicar; ocupado: boolean; vuelta: number
  onAccion: (producto: string, nombre: string, accion: 'sumar' | 'mover' | 'sacar', lugar: string | null, desde: string | null, texto: string) => Promise<boolean>
}) {
  const [busca, setBusca] = useState('')
  const [cat, setCat] = useState<ProductoElegible[] | null>(null)
  const [errorCat, setErrorCat] = useState<string | null>(null)
  const [abierto, setAbierto] = useState<string | null>(null)

  useEffect(() => {
    let vivo = true
    void lugarCatalogo(local, area).then(r => {
      if (!vivo) return
      if (r.ok) { setCat(r.data); setErrorCat(null) } else { setCat([]); setErrorCat(r.error) }
    })
    return () => { vivo = false }
  }, [local, area, vuelta])

  const lista = useMemo(() => {
    const q = busca.trim().toLowerCase()
    if (!q) return []
    return (cat ?? []).filter(p => p.nombre.toLowerCase().includes(q)).slice(0, 30)
  }, [cat, busca])

  return (
    <div className="cnt-agregar">
      <label className="cnt-etq" htmlFor="cnt-ubicar-buscar">Buscar producto</label>
      <input id="cnt-ubicar-buscar" className="tip-input" value={busca} placeholder="Ej.: limón" onChange={e => setBusca(e.target.value)} />
      {errorCat && <Aviso tipo="error" titulo={errorCat} />}
      {cat === null ? <p className="cnt-nota">Cargando productos…</p> : busca.trim() === '' ? null : (
        <ul className="cnt-resultados">
          {lista.map(p => (
            <ResultadoProducto key={p.id} p={p} area={area} estado={estado} ocupado={ocupado}
              abierto={abierto === p.id} onAbrir={() => setAbierto(abierto === p.id ? null : p.id)} onAccion={onAccion} />
          ))}
          {lista.length === 0 && <li className="cnt-nota">Nada con esa búsqueda en {NOMBRE_AREA[area]}.</li>}
        </ul>
      )}
    </div>
  )
}

function ResultadoProducto({ p, area, estado, ocupado, abierto, onAbrir, onAccion }: {
  p: ProductoElegible; area: Area; estado: EstadoUbicar; ocupado: boolean; abierto: boolean; onAbrir: () => void
  onAccion: (producto: string, nombre: string, accion: 'sumar' | 'mover' | 'sacar', lugar: string | null, desde: string | null, texto: string) => Promise<boolean>
}) {
  const [destino, setDestino] = useState('')
  const aca = p.lugares.filter(l => l.area === area)
  const otraArea = p.lugares.filter(l => l.area !== area)
  const nombreDe = (id: string) => estado.lugares.find(l => l.id === id)?.nombre ?? ''
  const libres = estado.lugares.filter(l => !aca.some(x => x.id === l.id))
  return (
    <li className="cnt-resultado">
      <button type="button" className="cnt-resultado-cab" aria-expanded={abierto} onClick={onAbrir}>
        <span>{p.nombre} <small className="cnt-nota">{p.unidad}</small></span>
        <small className="cnt-nota">{p.lugares.length === 0 ? 'Sin lugar' : p.lugares.map(l => l.nombre).join(', ')}</small>
      </button>
      {abierto && (otraArea.length > 0 ? (
        <p className="cnt-nota">Se cuenta en {NOMBRE_AREA[otraArea[0].area]}: se mueve desde ahí.</p>
      ) : (
        <div className="cnt-botones">
          {aca.map(l => (
            <div key={l.id} className="cnt-fila-mover">
              <span>En <strong>{l.nombre}</strong></span>
              <button type="button" className="cnt-boton no chico" disabled={ocupado}
                onClick={() => void onAccion(p.id, p.nombre, 'sacar', null, l.id, `sale de ${l.nombre}`)}>Sacar</button>
              {destino && libres.some(x => x.id === destino) && (
                <button type="button" className="cnt-boton chico" disabled={ocupado}
                  onClick={() => void onAccion(p.id, p.nombre, 'mover', destino, l.id, `de ${l.nombre} a ${nombreDe(destino)}`)}>Mover a {nombreDe(destino)}</button>
              )}
            </div>
          ))}
          {libres.length > 0 && (
            <>
              <select className="cnt-select" aria-label={`Lugar para ${p.nombre}`} value={destino} onChange={e => setDestino(e.target.value)}>
                <option value="">Elegí un lugar…</option>
                {libres.map(l => <option key={l.id} value={l.id}>{l.nombre}</option>)}
              </select>
              <button type="button" className="cnt-boton si" disabled={ocupado || !destino}
                onClick={() => void onAccion(p.id, p.nombre, 'sumar', destino, null, `también en ${nombreDe(destino)}`)}>
                {aca.length === 0 ? 'Guardar acá' : 'Sumar a ese lugar'}</button>
            </>
          )}
        </div>
      ))}
    </li>
  )
}
