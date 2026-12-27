// Compu: la grilla de siempre, puestos × días. Tocar una celda elige; también se arrastra un nombre (del panel o de otra celda) a una celda.
import { useState } from 'react'
import CurvaDia from './CurvaDia'
import type { PropsGrilla } from './ListaDias'
import { diaCorto, diasDe, esManana, horario, letraDia, rotuloFila, sinCubrir } from './logica'
import type { Turno } from './tipos'

/** Lo que se arrastra: la persona y, si salió de una celda, ese turno. */
export const MIME = 'application/x-satori-horario'
export interface Arrastre { persona: string; desde: string | null }

export default function GrillaSemana({ v, filas, nombres, curva, conAviso, onCelda, onAgregar, onSoltar }: PropsGrilla & { onSoltar?: (a: Arrastre, t: Turno) => void }) {
  const dias = diasDe(v.lunes), gerencia = v.acceso !== 'personal'
  const [sobre, setSobre] = useState<string | null>(null)
  const soltar = (t: Turno) => (onSoltar ? {
    onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes(MIME)) { e.preventDefault(); setSobre(t.id) } },
    onDragLeave: () => setSobre(s => (s === t.id ? null : s)),
    onDrop: (e: React.DragEvent) => { e.preventDefault(); setSobre(null); const x = e.dataTransfer.getData(MIME); if (x) onSoltar(JSON.parse(x) as Arrastre, t) },
  } : {})
  return (
    <div className="hor-tabla-caja">
      <table className="hor-tabla">
        <thead><tr><th scope="col">Puesto</th>{dias.map((d, i) => <th scope="col" key={d} data-hoy={d === v.hoy || undefined}>{letraDia(d)} {+d.slice(8)}{gerencia && <CurvaDia horas={curva?.dias[i + 1]} corta />}</th>)}</tr></thead>
        {[true, false].map(manana => {
          const g = filas.filter(f => esManana(f) === manana)
          return g.length > 0 && (
            <tbody key={String(manana)}>
              <tr className="hor-tabla-franja"><th scope="rowgroup" colSpan={8}>{manana ? 'Mañana' : 'Tarde y noche'}</th></tr>
              {g.map(f => (
                <tr key={f.clave}>
                  <th scope="row">{rotuloFila(f)} <b>{horario(f)}</b></th>
                  {f.celdas.map((t, i) => {
                    if (!t) return <td key={dias[i]} className="hor-nada" />
                    const n = t.empleado_id ? nombres.get(t.empleado_id) ?? '—' : null
                    const dentro = <>{n ?? (onCelda ? '+' : '—')}{t.empleado_id && conAviso.has(t.empleado_id) && <span className="hor-ojo" role="img" aria-label="pasa una regla"> ⚠</span>}</>
                    return (
                      <td key={dias[i]} data-sobre={sobre === t.id || undefined} {...soltar(t)}>
                        {onCelda
                          ? <button type="button" className="hor-celda" data-vacia={!n || undefined} aria-label={`${rotuloFila(f)} ${horario(f)}, ${diaCorto(t.dia)}: ${n ?? 'sin cubrir'}`} title={t.era ? `Era ${t.era}, que ya no está activa` : undefined}
                              draggable={!!t.empleado_id && !!onSoltar} onDragStart={e => { e.dataTransfer.setData(MIME, JSON.stringify({ persona: t.empleado_id, desde: t.id } satisfies Arrastre)) }} onClick={() => onCelda(f, t)}>{dentro}</button>
                          : <span className="hor-celda">{dentro}</span>}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          )
        })}
        {gerencia && (
          <tfoot><tr><th scope="row">Sin cubrir</th>{dias.map(d => { const n = sinCubrir(v.turnos.filter(t => t.dia === d)).length; return <td key={d} data-falta={n > 0 || undefined}>{n}</td> })}</tr>
            {onAgregar && <tr><th scope="row">Agregar turno</th>{dias.map(d => <td key={d}><button type="button" className="hor-celda" aria-label={`Agregar turno el ${diaCorto(d)}`} onClick={() => onAgregar(d)}>+</button></td>)}</tr>}
          </tfoot>
        )}
      </table>
    </div>
  )
}
