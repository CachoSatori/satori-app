// Inicio · la fila «Compras, stock y recetas»: pide sus pasos al final de la cola, de a uno, y guarda cada uno 5 minutos. Al volver a la
// app con lo leído vencido se relee; mientras tanto queda lo anterior, con su hora.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { guardarPaso, leerComprasGuardadas, pasosDe, resumirCompras, type Hechos } from '../shared/fe/comprasInicio'
import { ORDEN, pedirTurno } from './colaInicio'

export function useComprasInicio(rol: string, usuario: string, activo: boolean, regreso: unknown) {
  const [hechos, setHechos] = useState<Hechos>(() => (activo ? leerComprasGuardadas(usuario, rol, Date.now()) : {}))
  const [vuelta, setVuelta] = useState(0)
  useEffect(() => {
    if (!activo) return
    let vivo = true
    const guardadas = leerComprasGuardadas(usuario, rol, Date.now())
    const turnos = pasosDe(rol).filter(p => !guardadas[p]).map(paso => {
      const turno = pedirTurno(ORDEN.compras, () => import('./leerCompras').then(m => m.leerPaso(paso, rol)))
      turno.lectura.then(h => {
        if (!vivo) return
        if (!h.renglones.some(r => r.estado === 'sin-comprobar')) guardarPaso(usuario, rol, paso, h)
        setHechos(x => ({ ...x, [paso]: h }))
      }).catch(() => { if (vivo) setHechos(x => ({ ...x, [paso]: 'fallo' })) })
      return turno
    })
    return () => { vivo = false; turnos.forEach(t => t.soltar()) }
  }, [activo, usuario, rol, vuelta, regreso])
  /** Relee solo lo que no se pudo leer: lo bueno sigue guardado. */
  const reintentar = useCallback(() => {
    setHechos(leerComprasGuardadas(usuario, rol, Date.now()))
    setVuelta(v => v + 1)
  }, [usuario, rol])
  return { compras: useMemo(() => resumirCompras(rol, hechos), [rol, hechos]), reintentar }
}
