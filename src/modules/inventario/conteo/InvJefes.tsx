// Inventario · «Tablets y jefes» → «Jefes» (solo el owner): quién es «Jefe de Barra» y «Jefe de Cocina» en este local. No es un rol
// nuevo: el jefe arma los lugares de SU área y cierra el conteo en la tablet. Se guarda al marcar; la base solo se lo permite al
// owner (`inv_jefe_area_marcar`). Hasta el 28-dic estaba en Admin → Empleados → «Editar», detrás de «Ver pantallas en pausa».
import { useEffect, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { jefeMarcar, jefesDelLocal, type EmpleadoJefe } from '../../../shared/api/invConteo'
import { AREAS, NOMBRE_AREA, type Area } from './conteoLogica'

export function InvJefes({ local }: { local: string }) {
  const [gente, setGente] = useState<EmpleadoJefe[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  useEffect(() => {
    let vivo = true
    void jefesDelLocal(local).then(r => { if (!vivo) return; if (r.ok) { setGente(r.data); setError(null) } else setError(r.error) })
    return () => { vivo = false }
  }, [local])

  async function cambiar(id: string, area: Area, jefe: boolean) {
    setGuardando(true); setError(null)
    const r = await jefeMarcar(id, local, area, jefe)
    setGuardando(false)
    if (!r.ok) { setError(r.error); return }
    setGente(prev => (prev ?? []).map(e => e.id === id ? { ...e, areas: AREAS.filter(a => a === area ? jefe : e.areas.includes(a)) } : e))
  }

  return (
    <div className="cnt est cnt-config" data-testid="inv-jefes">
      <p className="cnt-nota">El jefe arma los lugares de su área y cierra el conteo en la tablet. Se guarda al marcar.</p>
      {error && <Aviso tipo="error" titulo={error} />}
      {gente === null ? (!error && <p className="cnt-nota">Cargando…</p>) : (
        <>
          {AREAS.map(a => (
            <p key={a} data-testid={`jefes-${a}`}><strong>{NOMBRE_AREA[a]}:</strong> {gente.filter(e => e.areas.includes(a)).map(e => e.nombre).join(', ') || 'sin jefe'}</p>
          ))}
          <ul className="cnt-aparatos">
            {gente.map(e => (
              <li key={e.id}>
                <strong>{e.nombre}</strong>
                <div className="cnt-jefe-casillas">
                  {AREAS.map(a => (
                    <label key={a} className="cnt-check"><input type="checkbox" aria-label={`${e.nombre}: jefe de ${NOMBRE_AREA[a]}`} disabled={guardando}
                      checked={e.areas.includes(a)} onChange={ev => void cambiar(e.id, a, ev.target.checked)} /> Jefe de {NOMBRE_AREA[a]}</label>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
