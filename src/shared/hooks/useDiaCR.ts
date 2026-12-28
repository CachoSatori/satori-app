// El día de Costa Rica, vivo: una pantalla que queda abierta de un día para el otro se entera del cambio, y al volver a la app
// (desbloquear el teléfono, cambiar de pestaña) `regreso` sube para que quien la usa vuelva a leer.
import { useEffect, useState } from 'react'
import { todayCR } from '../utils'

const CADA_MS = 60_000
export function useDiaCR(): { dia: string; regreso: number } {
  const [estado, setEstado] = useState(() => ({ dia: todayCR(), regreso: 0 }))
  useEffect(() => {
    const mirar = () => setEstado(e => { const dia = todayCR(); return dia === e.dia ? e : { ...e, dia } })
    const volver = () => { if (document.visibilityState === 'visible') setEstado(e => ({ dia: todayCR(), regreso: e.regreso + 1 })) }
    const reloj = setInterval(mirar, CADA_MS)
    document.addEventListener('visibilitychange', volver)
    return () => { clearInterval(reloj); document.removeEventListener('visibilitychange', volver) }
  }, [])
  return estado
}
