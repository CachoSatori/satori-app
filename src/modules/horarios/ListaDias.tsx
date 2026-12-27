// Teléfono: los siete días uno abajo del otro. La tira de días salta; bajar con el dedo no cuesta toques.
import { useEffect, useRef, useState } from 'react'
import CurvaDia from './CurvaDia'
import { diaCorto, diasDe, esManana, horario, letraDia, rotuloFila, sinCubrir, type Fila } from './logica'
import type { Curva, Turno, Vista } from './tipos'

export interface PropsGrilla {
  v: Vista; filas: Fila[]; nombres: Map<string, string>; curva: Curva | null
  /** Personas con un aviso de los que piden motivo. */
  conAviso: ReadonlySet<string>
  onCelda?: (f: Fila, t: Turno) => void
  onAgregar?: (dia: string) => void
}

export default function ListaDias({ v, filas, nombres, curva, conAviso, onCelda, onAgregar }: PropsGrilla) {
  const dias = diasDe(v.lunes)
  const [activo, setActivo] = useState(dias.includes(v.hoy) ? v.hoy : dias[0])
  const secciones = useRef(new Map<string, HTMLElement>())
  const gerencia = v.acceso !== 'personal'
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) setActivo((e.target as HTMLElement).dataset.dia!) }, { rootMargin: '-25% 0px -70% 0px' })
    for (const el of secciones.current.values()) io.observe(el)
    return () => io.disconnect()
  }, [v.lunes])
  // El personal, al abrir la semana de hoy, cae en hoy
  useEffect(() => { if (!gerencia && dias.includes(v.hoy) && v.hoy !== dias[0]) secciones.current.get(v.hoy)?.scrollIntoView?.({ block: 'start' }) }, [])   // eslint-disable-line react-hooks/exhaustive-deps -- solo al abrir
  return (
    <>
      <nav className="hor-tira" aria-label="Días de la semana">
        {dias.map(d => {
          const n = gerencia ? sinCubrir(v.turnos.filter(t => t.dia === d)).length : 0
          return (
            <button type="button" key={d} aria-current={activo === d ? 'date' : undefined} aria-label={`${diaCorto(d)}${n ? `, ${n} sin cubrir` : ''}`} data-hoy={d === v.hoy || undefined}
              onClick={() => { setActivo(d); secciones.current.get(d)?.scrollIntoView?.({ block: 'start', behavior: 'smooth' }) }}>
              <span>{letraDia(d)}</span><strong>{+d.slice(8)}</strong><i data-falta={n > 0 || undefined} />
            </button>
          )
        })}
      </nav>
      {dias.map((d, i) => {
        const suyas = filas.filter(f => f.celdas[i])
        const falta = gerencia ? sinCubrir(suyas.map(f => f.celdas[i]!)).length : 0
        return (
          <section key={d} className="hor-dia" data-dia={d} aria-label={diaCorto(d)} ref={el => { if (el) secciones.current.set(d, el); else secciones.current.delete(d) }}>
            <header><h2>{diaCorto(d)}{d === v.hoy && <em> hoy</em>}</h2>{gerencia && <CurvaDia horas={curva?.dias[i + 1]} />}{falta > 0 && <span className="hor-falta-n">faltan {falta}</span>}</header>
            {[true, false].map(manana => {
              const g = suyas.filter(f => esManana(f) === manana)
              return g.length > 0 && (
                <div key={String(manana)}>
                  <h3 className="hor-franja">{manana ? 'Mañana' : 'Tarde y noche'}</h3>
                  {g.map(f => {
                    const t = f.celdas[i]!, n = t.empleado_id ? nombres.get(t.empleado_id) ?? '—' : null
                    const dentro = <>
                      <span className="hor-fila-p">{rotuloFila(f)} <b>{horario(f)}</b></span>
                      <span className="hor-fila-n" data-vacia={!n || undefined}>{n ?? (onCelda ? '+ elegir' : 'sin cubrir')}{t.empleado_id && conAviso.has(t.empleado_id) && <span className="hor-ojo" role="img" aria-label="pasa una regla"> ⚠</span>}{t.era && <small> era {t.era.split(' ')[0]}</small>}</span>
                    </>
                    return onCelda
                      ? <button type="button" key={f.clave} className="hor-fila" onClick={() => onCelda(f, t)}>{dentro}<span aria-hidden className="hor-flecha">›</span></button>
                      : <div key={f.clave} className="hor-fila">{dentro}</div>
                  })}
                </div>
              )
            })}
            {suyas.length === 0 && <p className="est-nota">Sin turnos.</p>}
            {onAgregar && <button type="button" className="hor-agregar" onClick={() => onAgregar(d)}>+ Agregar turno</button>}
          </section>
        )
      })}
    </>
  )
}
