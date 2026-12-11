// Inventario · «Ubicar productos» (mig 251), dentro de «Lugares». Pensada para el jefe de Barra o de Cocina, en el
// celular: una lista simple, un producto por fila, con tres botones grandes («✓ Va acá», «Otro lugar», «✗ No se guarda
// en esta área»); un toque y pasa al siguiente, con «Deshacer» del último. Tres vistas:
//   · Por confirmar: lo que la planilla puso en un lugar y las sugerencias de los «sin mapear», ordenado por lugar.
//   · Sin ubicar: los productos activos del área que no están en ningún lugar (sin sugerencia: se elige «Estoy en…»).
//   · Buscar producto: en qué lugar o lugares está, y moverlo, sumarlo a otro lugar o sacarlo.
// La base decide los permisos (tocan owner, manager del local y jefe de ESA área; la gerencia, contador incluido, solo
// mira: «puede» = false → sin botones) y las reglas del área del producto (247). Cada fila dice «También está en: …»
// con los otros lugares del producto. Solo nombre, unidad y lugar: ni costo, ni proveedor, ni stock.
import { useCallback, useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import {
  ubicar, ubicarBuscar, ubicarDeshacer, ubicarPendientes,
  type AccionUbicar, type LugarDeProducto, type LugarUbicar, type Pendientes, type ProductoElegible,
} from '../../../shared/api/invConteo'
import { NOMBRE_AREA, type Area } from './conteoLogica'

type Vista = 'confirmar' | 'sin' | 'buscar'
interface Ultimo { accion: string; texto: string }

/** «Estante, Heladera, Cámara (Cocina)»: los de otra área llevan el nombre del área. */
export function nombresLugares(ls: LugarDeProducto[], area: Area): string {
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
    setUltimo({ accion: r.data.accion, texto })
    setP(x => x && {
      ...x,
      porConfirmar: x.porConfirmar.filter(f => f.productoId !== producto || (accion !== 'fuera' && f.lugarId !== (de ?? a))),
      sinUbicar: accion === 'sacar' ? x.sinUbicar : x.sinUbicar.filter(f => f.productoId !== producto),
    })
    return true
  }

  async function deshacer() {
    if (!ultimo) return
    setOcupado(true); setError(null)
    const r = await ubicarDeshacer(ultimo.accion)
    setOcupado(false)
    if (!r.ok) { setError(r.error); return }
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
        <PorConfirmarLista p={p} area={area} puede={puede} ocupado={ocupado} onTocar={tocar} />
      ) : vista === 'sin' ? (
        <SinUbicarLista p={p} area={area} puede={puede} ocupado={ocupado} onTocar={tocar} />
      ) : (
        <Buscar key={vueltaBuscar} local={local} area={area} lugares={p.lugares} puede={puede} ocupado={ocupado}
          onTocar={async (...x) => { const ok = await tocar(...x); if (ok) { setVueltaBuscar(n => n + 1); recargar() } return ok }} />
      )}
    </section>
  )
}

type Tocar = (producto: string, nombre: string, accion: AccionUbicar, de: string | null, a: string | null) => Promise<boolean>

function PorConfirmarLista({ p, area, puede, ocupado, onTocar }: { p: Pendientes; area: Area; puede: boolean; ocupado: boolean; onTocar: Tocar }) {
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
              detalle={f.fuente === 'sugerencia' ? `Sugerido · en la planilla: «${f.nombreOrigen ?? ''}»` : 'De la planilla'}
              tambien={f.yaEn}
              pregunta={<>¿Se guarda en <strong>{lugar?.nombre}</strong>?</>}
              lugares={p.lugares} area={area} puede={puede} ocupado={ocupado} sugerido={f.lugarId}
              onAca={() => onTocar(f.productoId, f.nombre, 'aca', f.lugarId, f.lugarId)}
              onOtro={dest => onTocar(f.productoId, f.nombre, 'otro', f.lugarId, dest)}
              onFuera={() => onTocar(f.productoId, f.nombre, 'fuera', f.lugarId, null)} />
          )
        })}
      </ul>
    </>
  )
}

function SinUbicarLista({ p, area, puede, ocupado, onTocar }: { p: Pendientes; area: Area; puede: boolean; ocupado: boolean; onTocar: Tocar }) {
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
            lugares={p.lugares} area={area} puede={puede} ocupado={ocupado} sugerido={aca || null} sinSugerencia={!lugarAca}
            onAca={() => onTocar(f.productoId, f.nombre, 'aca', null, aca)}
            onOtro={dest => onTocar(f.productoId, f.nombre, 'aca', null, dest)}
            onFuera={() => onTocar(f.productoId, f.nombre, 'fuera', null, null)} />
        ))}
      </ul>
    </>
  )
}

function FilaUbicar({ cabecera, nombre, unidad, detalle, tambien, pregunta, lugares, area, puede, ocupado, sugerido, sinSugerencia, onAca, onOtro, onFuera }: {
  cabecera?: ReactNode; nombre: string; unidad: string; detalle: string; tambien?: LugarDeProducto[]; pregunta: ReactNode
  lugares: LugarUbicar[]; area: Area; puede: boolean; ocupado: boolean; sugerido: string | null; sinSugerencia?: boolean
  onAca: () => Promise<boolean>; onOtro: (lugar: string) => Promise<boolean>; onFuera: () => Promise<boolean>
}) {
  const [eligiendo, setEligiendo] = useState(false)
  const idOtro = useId()
  return (
    <>
      {cabecera}
      <li className="ubi-fila">
        <div className="ubi-nombre">{nombre} <small className="cnt-nota">{unidad}</small></div>
        <div className="ubi-detalle">{detalle}</div>
        {tambien && tambien.length > 0 && <div className="ubi-detalle">También está en: {nombresLugares(tambien, area)}</div>}
        {puede && <div className="ubi-pregunta">{pregunta}</div>}
        {!puede ? null : eligiendo ? (
          <div className="ubi-otro">
            <label className="cnt-etq" htmlFor={idOtro}>¿Dónde se guarda?</label>
            <select id={idOtro} aria-label={`Otro lugar para ${nombre}`} defaultValue="" disabled={ocupado}
              onChange={e => { const v = e.target.value; if (v) void onOtro(v).then(ok => { if (!ok) setEligiendo(false) }) }}>
              <option value="">Elegí el lugar</option>
              {lugares.filter(l => l.id !== sugerido).map(l => <option key={l.id} value={l.id}>{l.nombre}</option>)}
            </select>
            <button type="button" className="cnt-accion texto" onClick={() => setEligiendo(false)}>Cancelar</button>
          </div>
        ) : (
          <div className="ubi-botones">
            <button type="button" className="ubi-boton si" aria-label={`Va acá: ${nombre}`} disabled={ocupado || !!sinSugerencia}
              onClick={() => void onAca()}>✓ Va acá</button>
            <button type="button" className="ubi-boton" aria-label={`Otro lugar: ${nombre}`} disabled={ocupado}
              onClick={() => setEligiendo(true)}>Otro lugar</button>
            <button type="button" className="ubi-boton no" aria-label={`No se guarda en ${NOMBRE_AREA[area]}: ${nombre}`} disabled={ocupado}
              onClick={() => void onFuera()}>✗ No se guarda en {NOMBRE_AREA[area]}</button>
          </div>
        )}
      </li>
    </>
  )
}

function Buscar({ local, area, lugares, puede, ocupado, onTocar }: {
  local: string; area: Area; lugares: LugarUbicar[]; puede: boolean; ocupado: boolean; onTocar: Tocar
}) {
  const [cat, setCat] = useState<ProductoElegible[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [q, setQ] = useState('')
  useEffect(() => {
    let vivo = true
    void ubicarBuscar(local, area).then(r => {
      if (!vivo) return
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
          {lista.map(p => <ResultadoBuscar key={p.id} p={p} area={area} lugares={lugares} puede={puede} ocupado={ocupado} onTocar={onTocar} />)}
        </ul>
      )}
    </div>
  )
}

function ResultadoBuscar({ p, area, lugares, puede, ocupado, onTocar }: {
  p: ProductoElegible; area: Area; lugares: LugarUbicar[]; puede: boolean; ocupado: boolean; onTocar: Tocar
}) {
  const [mover, setMover] = useState<string | null>(null)   // id del lugar de origen, o '' para sumar
  const deAca = p.lugares.filter(l => l.area === area)
  const deOtra = p.lugares.filter(l => l.area !== area)
  const libres = lugares.filter(l => !deAca.some(x => x.id === l.id))
  return (
    <li className="ubi-fila">
      <div className="ubi-nombre">{p.nombre} <small className="cnt-nota">{p.unidad}</small></div>
      {deOtra.length > 0 ? (
        <div className="ubi-detalle">También está en: {nombresLugares(deOtra, area)}. Se cuenta en {NOMBRE_AREA[deOtra[0].area]}: se cambia desde esa área.</div>
      ) : !puede ? (
        <div className="ubi-detalle">{deAca.length ? `Está en: ${deAca.map(l => l.nombre).join(', ')}` : 'No está en ningún lugar.'}</div>
      ) : (
        <>
          <div className="ubi-detalle">{deAca.length ? `Está en: ${deAca.map(l => l.nombre).join(', ')}` : 'No está en ningún lugar.'}</div>
          <ul className="ubi-donde">
            {deAca.map(l => (
              <li key={l.id}>
                <span>{l.nombre}</span>
                <button type="button" className="ubi-boton chico" disabled={ocupado || libres.length === 0} onClick={() => setMover(l.id)}
                  aria-label={`Mover ${p.nombre} de ${l.nombre}`}>Mover</button>
                <button type="button" className="ubi-boton chico no" disabled={ocupado} aria-label={`Sacar ${p.nombre} de ${l.nombre}`}
                  onClick={() => void onTocar(p.id, p.nombre, 'sacar', l.id, null)}>Sacar</button>
              </li>
            ))}
          </ul>
          {mover !== null ? (
            <div className="ubi-otro">
              <select aria-label={mover ? `Mover ${p.nombre} a` : `Sumar ${p.nombre} a`} defaultValue="" disabled={ocupado}
                onChange={e => { const v = e.target.value; if (v) void onTocar(p.id, p.nombre, mover ? 'otro' : 'aca', mover || null, v) }}>
                <option value="">{mover ? 'Mover a…' : 'Sumar a…'}</option>
                {libres.map(l => <option key={l.id} value={l.id}>{l.nombre}</option>)}
              </select>
              <button type="button" className="cnt-accion texto" onClick={() => setMover(null)}>Cancelar</button>
            </div>
          ) : libres.length > 0 && (
            <button type="button" className="ubi-boton" disabled={ocupado} onClick={() => setMover('')}>
              {deAca.length ? 'Sumar a otro lugar' : 'Ubicar en un lugar'}</button>
          )}
        </>
      )}
    </li>
  )
}
