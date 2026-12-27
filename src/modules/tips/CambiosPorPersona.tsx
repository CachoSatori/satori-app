// Historial → «✏ Editar»: cuánto se le pagó a cada persona y cuánto le va a quedar, antes de guardar.
// Marca a quien le cambia sin que lo hayan tocado: el pozo es uno solo, y lo que se mueve en una fila mueve a las demás.
import { formatCRC } from '../../shared/utils/tipCalculations'
import type { CambioPersona } from './repartoCongelado'

const ID = 'cambios-por-persona'

const GOLD = 'var(--c-oro-texto)', BORDER = 'var(--c-linea)', MUTED = 'var(--c-gris)'
const num = { textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', padding: '0.4rem 0 0.4rem 0.6rem', verticalAlign: 'top' } as const

const cambia = (c: CambioPersona) => c.antes !== c.despues
const diferencia = (c: CambioPersona) => (c.despues ?? 0) - (c.antes ?? 0)

export default function CambiosPorPersona({ cambios, avisos }: { cambios: CambioPersona[]; avisos: string[] }) {
  const sinTocar = cambios.filter(c => cambia(c) && !c.tocada).length
  return (
    <section id={ID} tabIndex={-1} aria-label="Cómo queda la propina de cada persona" data-testid="cambios-por-persona" style={{ marginTop: '0.9rem', fontSize: '0.84rem', lineHeight: 1.4 }}>
      <p style={{ margin: 0 }}>
        <strong>Cómo queda cada persona.</strong>{' '}
        {!cambios.some(cambia) ? 'No cambia la propina de nadie.'
          : sinTocar === 0 ? 'Solo cambia la de quienes tocaste.'
          : `También le cambia a ${sinTocar === 1 ? '1 persona que no tocaste' : `${sinTocar} personas que no tocaste`}, porque el pozo se reparte entre todos.`}
      </p>
      {avisos.map(a => <p key={a} data-testid="aviso-puntos-hoy" style={{ margin: '0.4rem 0 0', paddingLeft: '0.6rem', borderLeft: `2px solid ${GOLD}` }}>⚠ {a}</p>)}
      <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: '0.4rem' }}>
        <thead>
          <tr style={{ color: MUTED, fontSize: '0.74rem' }}>
            <th style={{ textAlign: 'left', fontWeight: 600 }}>Persona</th>
            <th style={{ ...num, fontWeight: 600 }}>Antes</th>
            <th style={{ ...num, fontWeight: 600 }}>Después</th>
          </tr>
        </thead>
        <tbody>
          {cambios.map(c => {
            const dif = diferencia(c)
            return (
              <tr key={c.employeeId} data-testid={`cambio-${c.employeeId}`} style={{ borderTop: `1px solid ${BORDER}` }}>
                <td style={{ padding: '0.4rem 0', verticalAlign: 'top' }}>
                  {c.nombre}
                  {cambia(c) && !c.tocada && <div style={{ color: GOLD, fontWeight: 700, fontSize: '0.74rem' }}>Le cambia y no lo tocaste</div>}
                </td>
                <td style={num}>{c.antes === null ? 'No estaba' : formatCRC(c.antes)}</td>
                <td style={{ ...num, fontWeight: cambia(c) ? 700 : 400 }}>
                  {c.despues === null ? 'Sale del turno' : formatCRC(c.despues)}
                  {cambia(c) && c.antes !== null && c.despues !== null && <div style={{ color: MUTED, fontWeight: 400, fontSize: '0.74rem' }}>{dif > 0 ? '+' : '−'}{formatCRC(Math.abs(dif))}</div>}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </section>
  )
}

/** Una línea al lado de «Guardar cambios»: la tabla queda debajo de toda la lista y en el teléfono no se ve. Tocarla lleva ahí. */
export function ResumenCambios({ cambios }: { cambios: CambioPersona[] }) {
  const con = cambios.filter(cambia)
  if (!con.length) return <div data-testid="resumen-cambios" style={{ flexBasis: '100%', fontSize: '0.8rem', color: MUTED }}>No cambia la propina de nadie.</div>
  const mayor = con.reduce((m, c) => Math.abs(diferencia(c)) > Math.abs(diferencia(m)) ? c : m)
  const dif = diferencia(mayor)
  const ir = () => { const t = document.getElementById(ID); t?.scrollIntoView({ block: 'start' }); t?.focus({ preventScroll: true }) }
  return (
    <button type="button" data-testid="resumen-cambios" onClick={ir}
      style={{ flexBasis: '100%', minHeight: 40, padding: 0, border: 'none', background: 'none', font: 'inherit', fontSize: '0.8rem', lineHeight: 1.35, textAlign: 'left', color: 'var(--c-tinta)', cursor: 'pointer' }}>
      <strong>{con.length === 1 ? 'Le cambia a 1 persona.' : `Les cambia a ${con.length} personas.`}</strong>{' '}
      La mayor diferencia: {mayor.nombre}, {dif > 0 ? '+' : '−'}{formatCRC(Math.abs(dif))}.{' '}
      <span style={{ color: 'var(--c-teal)', textDecoration: 'underline' }}>Ver a cada uno</span>
    </button>
  )
}
