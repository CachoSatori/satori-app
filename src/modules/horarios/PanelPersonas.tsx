// El contador por persona (solo gerencia): turnos, dobles, días seguidos y horas planificadas. El personal nunca lo recibe.
import { MIME, type Arrastre } from './GrillaSemana'
import { avisosDe, cuentas, LIMITES_BASE, nombresCortos } from './logica'
import type { Vista } from './tipos'

export default function PanelPersonas({ v, arrastrar }: { v: Vista; arrastrar?: boolean }) {
  const cs = cuentas(v), lim = v.limites ?? LIMITES_BASE, nombres = nombresCortos(v.personas)
  const avisos = new Map<string, string[]>()
  for (const a of avisosDe(v)) avisos.set(a.empleado_id, [...(avisos.get(a.empleado_id) ?? []), a.texto.split(': ').slice(1).join(': ')])
  const pide = new Set(avisosDe(v).filter(a => a.pideMotivo).map(a => a.empleado_id))
  const lista = v.personas.filter(p => p.activo !== false && ((p.puestos?.length ?? 0) > 0 || (cs.get(p.id)?.turnos ?? 0) > 0))
    .sort((a, b) => cs.get(a.id)!.turnos - cs.get(b.id)!.turnos || a.nombre.localeCompare(b.nombre, 'es'))
  return (
    <ul className="hor-panel" aria-label="Personas">
      {lista.map(p => {
        const c = cs.get(p.id)!
        return (
          <li key={p.id} data-estado={pide.has(p.id) ? 'mal' : c.turnos === lim.max_turnos ? 'justo' : c.turnos === 0 ? 'cero' : undefined}
            draggable={arrastrar} onDragStart={e => { e.dataTransfer.setData(MIME, JSON.stringify({ persona: p.id, desde: null } satisfies Arrastre)) }}>
            <span className="hor-panel-n">{nombres.get(p.id)}</span>
            <span className="hor-panel-c"><b>{c.turnos}/{lim.max_turnos}</b>{c.dobles > 0 && ` · ${c.dobles} doble${c.dobles > 1 ? 's' : ''}`} · {Math.round(c.minutos / 60)} h</span>
            {avisos.has(p.id) && <small>{avisos.get(p.id)!.join(' · ')}</small>}
          </li>
        )
      })}
      {lista.length === 0 && <li className="est-nota">Nadie cubre estos puestos todavía: marcalos en «Plantillas y puestos».</li>}
    </ul>
  )
}
