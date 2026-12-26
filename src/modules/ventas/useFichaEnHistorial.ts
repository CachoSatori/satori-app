// Una ficha que se cierra con el «Atrás» del teléfono (rediseño de usabilidad, dic-2026, PR 5).
//
// Abrirla suma un paso con la MISMA dirección; quién es va en el estado de ese paso, que no viaja en un enlace: compartir la
// dirección abre la pestaña, nunca una ficha. Cerrarla con «Listo», «Escape» o tocando afuera vuelve ese paso atrás, así que
// no queda ninguno de más.
import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

export function useFichaEnHistorial(clave: string) {
  const { state, pathname, search, key } = useLocation()
  const navigate = useNavigate()
  const guardado: unknown = state && typeof state === 'object' ? (state as Record<string, unknown>)[clave] : null
  const abierta = typeof guardado === 'string' ? guardado : null
  // Dos toques seguidos (en el renglón o en «Listo») no pueden sumar ni sacar dos pasos: uno por paso del historial.
  const enCamino = useRef<string | null>(null)
  useEffect(() => { enCamino.current = null }, [key])
  const unaVez = (hacer: () => void) => {
    if (enCamino.current === key) return
    enCamino.current = key
    hacer()
  }
  const abrir = (quien: string) => { if (abierta === null) unaVez(() => navigate(pathname + search, { state: { [clave]: quien } })) }
  const cerrar = () => { if (abierta !== null) unaVez(() => navigate(-1)) }
  return { abierta, abrir, cerrar }
}
