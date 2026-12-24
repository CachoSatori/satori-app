/**
 * Mig 290 · Tarjeta «Invitaciones grupales» del Tablero y del reporte mensual del Club (owner, manager de sus locales y
 * contador). Se pide aparte, como «Beneficio de cumpleaños»: si la base no tiene la 290 o la lectura falla, no se muestra.
 */
import { useEffect, useState } from 'react'
import { getInvitacionesMes, type InvitacionesMes } from '../../shared/api/club'
import { Card } from './ui'
import { C } from './estilos'
import { lineasInvitacion } from './invitacionesFormato'
import type { LectoresClub } from './resultadosMemoria'

/** `leer`: la lectura compartida de Resultados (deja una sola fila de rastro); sin ella, la lee sola. */
export function InvitacionesMesTarjeta({ mes, local, leer }: { mes: string; local: string | null; leer?: LectoresClub['invitaciones'] }) {
  const [r, setR] = useState<InvitacionesMes | null>(null)
  useEffect(() => {
    if (!local) return
    let vivo = true
    ;(leer ? leer(mes, local) : getInvitacionesMes(`${mes}-01`, local)).then(x => { if (vivo) setR(x) }).catch(() => { if (vivo) setR(null) })
    return () => { vivo = false }
  }, [mes, local, leer])
  if (!r) return null
  const l = lineasInvitacion(r)
  return (
    <Card>
      <h3 style={{ margin: '0 0 6px', fontSize: '1rem' }}>Invitaciones grupales (meta del equipo)</h3>
      {l.vacio
        ? <div data-testid="invitaciones-mes" style={{ fontSize: '0.9rem', color: C.muted }}>Ningún negocio ganó ni usó una invitación grupal este mes.</div>
        : (
          <div data-testid="invitaciones-mes" style={{ fontSize: '0.9rem' }}>
            <div style={{ fontWeight: 700 }}>{l.titulo}</div>
            <div>{l.uso}</div>
            <div style={{ marginTop: 4 }}>{l.venta}</div>
            {l.avisos.map(a => <div key={a} role="status" style={{ color: C.muted, fontSize: '0.85rem', marginTop: 2 }}>{a}</div>)}
          </div>
        )}
      <div style={{ color: C.muted, fontSize: '0.8rem', marginTop: 4 }}>{l.nota}</div>
    </Card>
  )
}
