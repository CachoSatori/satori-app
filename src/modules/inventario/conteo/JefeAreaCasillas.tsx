// Inventario C2 · casillas «Jefe de Barra» / «Jefe de Cocina» en la ficha del empleado (Admin → Empleados, al editar).
// Las marca solo el owner, local por local (no es un rol nuevo): el jefe configura los lugares y el orden de SU área.
// En pausa con el resto de C2: solo aparecen los locales en los que el owner prendió «Ver pantallas en pausa».
import { useEffect, useState } from 'react'
import { jefeMarcar, jefesDeEmpleado, type JefeArea } from '../../../shared/api/invConteo'
import { getLocalesCorreo } from '../../../shared/api/locales'
import { leerVerPausa, puedeVerPausa } from '../../../shared/pantallasPausa'
import { AREAS, NOMBRE_AREA, type Area } from './conteoLogica'

export function JefeAreaCasillas({ empleado, rol, usuario }: { empleado: string; rol: string; usuario: string | undefined }) {
  const [locales, setLocales] = useState<{ id: string; nombre: string }[]>([])
  const [marcas, setMarcas] = useState<JefeArea[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  useEffect(() => {
    if (!puedeVerPausa(rol)) return
    let vivo = true
    getLocalesCorreo().then(ls => {
      if (vivo) setLocales(ls.filter(l => l.is_active && leerVerPausa(rol, usuario, l.id)).map(l => ({ id: l.id, nombre: l.name })))
    }).catch(() => { if (vivo) setLocales([]) })
    void jefesDeEmpleado(empleado).then(r => { if (vivo) { if (r.ok) setMarcas(r.data); else setError(r.error) } })
    return () => { vivo = false }
  }, [rol, usuario, empleado])

  if (!puedeVerPausa(rol) || locales.length === 0) return null
  const es = (local: string, area: Area) => !!marcas?.some(m => m.local === local && m.area === area)

  async function cambiar(local: string, area: Area, jefe: boolean) {
    setGuardando(true); setError(null)
    const r = await jefeMarcar(empleado, local, area, jefe)
    setGuardando(false)
    if (!r.ok) { setError(r.error); return }
    setMarcas(prev => jefe ? [...(prev ?? []), { local, area }] : (prev ?? []).filter(m => !(m.local === local && m.area === area)))
  }

  return (
    <div style={{ marginTop: 4, fontSize: '0.72rem' }} data-testid={`jefe-area-${empleado}`}>
      {locales.map(l => AREAS.map(a => (
        <label key={`${l.id}-${a}`} style={{ display: 'block' }}>
          <input type="checkbox" disabled={guardando || marcas === null} checked={es(l.id, a)}
            onChange={e => void cambiar(l.id, a, e.target.checked)} />{' '}
          Jefe de {NOMBRE_AREA[a]} · {l.nombre}
        </label>
      )))}
      {error && <div className="field-error">{error}</div>}
    </div>
  )
}
