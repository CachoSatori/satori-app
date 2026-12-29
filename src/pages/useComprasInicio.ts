// Inicio · la fila «Compras, stock y recetas»: pide las pesadas al final de la cola, de a una, y guarda cada uno 5 minutos. Al volver a la
// app con lo leído vencido se relee; mientras tanto queda lo anterior, con su hora.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { guardarPaso, leerComprasGuardadas, pasosDe, resumirCompras, type Hechos, type Paso } from '../shared/fe/comprasInicio'
import { ORDEN, pedirLiviana, pedirTurno } from './colaInicio'

const LIVIANAS: readonly Paso[] = ['recetas', 'ingesta', 'contenido']   // 95, 26 y 16 ms la primera vez (scripts/sql/inicio_una_fila_medir.sql)

export function useComprasInicio(rol: string, usuario: string, activo: boolean, regreso: unknown) {
  const [hechos, setHechos] = useState<Hechos>(() => (activo ? leerComprasGuardadas(usuario, rol, Date.now()) : {}))
  const [vuelta, setVuelta] = useState(0)
  useEffect(() => {
    if (!activo) return
    let vivo = true
    const guardadas = leerComprasGuardadas(usuario, rol, Date.now())
    const faltan = pasosDe(rol).filter(p => !guardadas[p])
    if (faltan.length === 0) return
    // El código baja ya, sin esperar el turno. Uno por vuelta: si no bajó, «Reintentar» lo pide de nuevo.
    const modulo = import('./leerCompras')
    modulo.catch(() => {})   // la falla la dice cada paso
    const turnos = faltan.map(paso => {
      const leer = () => modulo.then(m => m.leerPaso(paso, rol))
      const turno = LIVIANAS.includes(paso) ? pedirLiviana(leer) : pedirTurno(paso === 'vencidas' ? ORDEN.vencidas : ORDEN.compras, leer)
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
