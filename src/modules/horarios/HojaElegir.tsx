// Tocar una celda: a quién poner. Primero a quien le faltan turnos; el que no conviene dice por qué; el que se pisa no se puede (o se
// pasa acá de un toque). Con «También» se pone a la misma persona varios días de la misma fila: es la forma rápida de llenar una semana.
import { useMemo, useState } from 'react'
import { Boton } from '../../shared/ui/estandar'
import Hoja from './Hoja'
import HojaTurno from './HojaTurno'
import { candidatos, diaCorto, horario, letraDia, nombresCortos, rotuloFila, type Candidato, type Fila } from './logica'
import type { Edicion } from './useSemana'
import type { Turno, Vista } from './tipos'

const VISIBLES = 8

export default function HojaElegir({ v, fila, turno, onCambiar, onCerrar }: { v: Vista; fila: Fila; turno: Turno; onCambiar: (e: Edicion[]) => void; onCerrar: () => void }) {
  const [dias, setDias] = useState<ReadonlySet<string>>(new Set([turno.id]))
  const [editando, setEditando] = useState(false)
  const [todos, setTodos] = useState(false)
  const celdas = useMemo(() => fila.celdas.filter((c): c is Turno => !!c && dias.has(c.id)), [fila, dias])
  const lista = useMemo(() => candidatos(v, celdas), [v, celdas])
  const nombres = useMemo(() => nombresCortos(v.personas), [v.personas])
  const varios = celdas.length > 1
  const poner = (c: Candidato | null) => {
    const ops: Edicion[] = c?.pasar ? [{ turno: { ...c.pasar, empleado_id: null }, accion: 'guardar' }] : []
    onCambiar([...ops, ...celdas.filter(t => t.empleado_id !== (c?.persona.id ?? null) || t.era).map((t): Edicion => ({ turno: { ...t, empleado_id: c?.persona.id ?? null, era: null }, accion: 'guardar' }))])
  }
  if (editando) return <HojaTurno v={v} celdas={celdas} onCambiar={onCambiar} onCerrar={onCerrar} />
  const ver = todos ? lista : lista.slice(0, VISIBLES)
  return (
    <Hoja titulo={`${rotuloFila(fila)} ${horario(fila)} · ${varios ? `${celdas.length} días` : diaCorto(celdas[0]?.dia ?? turno.dia)}`} onCerrar={onCerrar}
      pie={<>
        <Boton onClick={() => poner(null)} disabled={celdas.every(c => !c.empleado_id && !c.era)}>Dejar sin cubrir</Boton>
        <Boton onClick={() => setEditando(true)}>Horario o puesto</Boton>
        <Boton variante="peligro" onClick={() => onCambiar(celdas.map(t => ({ turno: t, accion: 'quitar' })))}>{varios ? 'Quitar los turnos' : 'Quitar el turno'}</Boton>
      </>}>
      {fila.celdas.filter(Boolean).length > 1 && (
        <div className="hor-tambien" role="group" aria-label="Días">
          <span className="est-etq">Días</span>
          {fila.celdas.map(c => c && (
            <button type="button" key={c.id} className="hor-dia-chip" aria-pressed={dias.has(c.id)} aria-label={diaCorto(c.dia)}
              onClick={() => setDias(s => { const n = new Set(s); if (n.has(c.id)) { if (n.size > 1) n.delete(c.id) } else n.add(c.id); return n })}>{letraDia(c.dia)}</button>
          ))}
        </div>
      )}
      <ul className="hor-lista">
        {ver.map(c => {
          const puesto = celdas.length > 0 && celdas.every(t => t.empleado_id === c.persona.id)
          return (
            <li key={c.persona.id}>
              <button type="button" className="hor-persona" data-estado={c.estado} disabled={c.estado === 'pisa' && !c.pasar} aria-pressed={puesto} onClick={() => poner(c)}>
                <span className="hor-punto" aria-hidden>{c.estado === 'bien' ? '●' : c.estado === 'ojo' ? '○' : '✕'}</span>
                <span className="hor-persona-n">{nombres.get(c.persona.id)}{puesto && ' ✓'}</span>
                <span className="hor-persona-nota">{c.nota}</span>
                {c.pasar && <span className="hor-pasar">Pasar acá</span>}
              </button>
            </li>
          )
        })}
      </ul>
      {!todos && lista.length > VISIBLES && <Boton variante="texto" onClick={() => setTodos(true)}>Ver a los otros {lista.length - VISIBLES}</Boton>}
      {lista.length === 0 && <p className="est-nota">No hay personas activas en este local. Se cargan en Admin → Empleados.</p>}
    </Hoja>
  )
}
