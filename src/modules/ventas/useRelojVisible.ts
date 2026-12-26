// Lo que la entrada de Ventas necesita del reloj: refrescar solo con la pantalla a la vista, y enterarse de que cambió
// el día. La app queda abierta días enteros en el teléfono: al volver, la meta y «hoy» tienen que ser los de hoy.
import { useEffect, useRef, useState } from 'react'
import { todayCR } from '../../shared/utils'

const aLaVista = () => document.visibilityState !== 'hidden'

/**
 * Llama a `fn` cada `ms` mientras la pantalla está a la vista. Escondida no llama nunca; al volver, si ya pasaron `ms`
 * desde la última vez, llama enseguida (con `alVolver` en `true`). La primera llamada la hace quien lo usa (al montar).
 */
export function useCadaVisible(fn: (alVolver: boolean) => void, ms: number): void {
  const ultima = useRef(fn)
  useEffect(() => { ultima.current = fn }, [fn])
  useEffect(() => {
    let desde = Date.now()
    const correr = (alVolver: boolean) => { desde = Date.now(); ultima.current(alVolver) }
    let id: ReturnType<typeof setInterval> | null = null
    const parar = () => { if (id !== null) clearInterval(id); id = null }
    const arrancar = () => { parar(); id = setInterval(() => correr(false), ms) }
    const alCambiar = () => {
      if (!aLaVista()) { parar(); return }
      if (Date.now() - desde >= ms) correr(true)
      arrancar()
    }
    if (aLaVista()) arrancar()
    document.addEventListener('visibilitychange', alCambiar)
    return () => { parar(); document.removeEventListener('visibilitychange', alCambiar) }
  }, [ms])
}

/** El día de hoy en Costa Rica, al día aunque la pantalla quede abierta de un día para el otro. */
export function useHoyCR(): string {
  const [hoy, setHoy] = useState(todayCR)
  useCadaVisible(() => setHoy(todayCR()), 30_000)
  return hoy
}

/** El instante actual, para los «hace 40 s». */
export function useAhora(ms: number): number {
  const [ahora, setAhora] = useState(() => Date.now())
  useCadaVisible(() => setAhora(Date.now()), ms)
  return ahora
}
