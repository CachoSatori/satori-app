// Historial → «✏ Editar»: el puesto de ese turno no quedó guardado (o la persona no estaba, o dejó de cubrir otro) y, con esta corrección, decide cuánto le toca a cada persona.
// Ninguna opción viene marcada: la sugerida (casi siempre, el puesto de hoy) va primero, pero la confirma quien corrige.
import { ROL_LABELS } from '../../shared/utils/tipCalculations'
import type { UserRole } from '../../shared/types/database'
import type { PuestoPorConfirmar } from './repartoCongelado'

export default function PuestosPorConfirmar({ personas, onElegir, deshabilitado }: {
  personas: PuestoPorConfirmar[]
  onElegir: (employeeId: string, rol: UserRole) => void
  deshabilitado: boolean
}) {
  if (!personas.length) return null
  return (
    <section aria-label="Puestos por confirmar" data-testid="puestos-por-confirmar"
      style={{ marginTop: '0.9rem', padding: '0.75rem', borderLeft: '3px solid var(--c-laca)', background: 'var(--c-panel)', fontSize: '0.84rem', lineHeight: 1.45 }}>
      <p style={{ margin: 0 }}><strong>¿En qué puesto estaban ese turno?</strong> No quedó guardado, y con este cambio decide cuánto le toca a cada persona.</p>
      {personas.map(p => (
        <fieldset key={p.employeeId} disabled={deshabilitado} style={{ border: 'none', margin: '0.6rem 0 0', padding: 0 }}>
          <legend style={{ fontWeight: 700, padding: 0 }}>{p.nombre}</legend>
          <div style={{ display: 'flex', flexWrap: 'wrap', columnGap: '1.2rem' }}>
            {p.opciones.map(rol => (
              <label key={rol} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', minHeight: 40, cursor: 'pointer' }}>
                <input type="radio" name={`puesto-${p.employeeId}`} checked={p.elegido === rol} onChange={() => onElegir(p.employeeId, rol)} style={{ width: 18, height: 18, flexShrink: 0 }} />
                {ROL_LABELS[rol]}{rol === p.hoy && ' (su puesto de hoy)'}
              </label>
            ))}
          </div>
        </fieldset>
      ))}
    </section>
  )
}
