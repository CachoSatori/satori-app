// Inicio · la fila «Compras, stock y recetas»: pide las pesadas al final de la cola, de a una, y guarda cada una 5 minutos. Al volver a la
// app con lo leído vencido se relee; mientras tanto queda lo anterior, con su hora, y si la relectura falla queda lo rojo.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { epocaCompras, guardarPaso, leerComprasGuardadas, pasosDe, resumirCompras, ultimoGuardado, type Hecho, type Hechos, type Paso } from '../shared/fe/comprasInicio'
import { conTope, ORDEN, pedirLiviana, pedirTurno } from './colaInicio'

const LIVIANAS: readonly Paso[] = ['recetas', 'ingesta', 'contenido']   // 95, 26 y 16 ms la primera vez (scripts/sql/inicio_una_fila_medir.sql)

/** Lo que ya salió hacia la base y todavía no contestó. Salir del Inicio no lo corta allá: quien vuelve lo espera, no lo pide otra vez. */
const enVuelo = new Map<string, { epoca: number; lectura: Promise<Hecho> }>()

function pedirPaso(usuario: string, rol: string, paso: Paso, modulo: Promise<typeof import('./leerCompras')>): { lectura: Promise<Hecho>; soltar: () => void } {
  const clave = `${usuario}|${rol}|${paso}`
  const ya = enVuelo.get(clave)
  if (ya?.epoca === epocaCompras()) return { lectura: ya.lectura, soltar: () => {} }
  const leer = () => {
    const epoca = epocaCompras()
    const lectura = conTope(() => modulo.then(m => m.leerPaso(paso, rol))).then(h => {
      // Se guarda aunque ya no haya nadie mirando, salvo que en el medio se haya resuelto algo.
      if (epoca === epocaCompras() && !h.renglones.some(r => r.estado === 'sin-comprobar')) guardarPaso(usuario, rol, paso, h)
      return h
    })
    const yo = { epoca, lectura }
    enVuelo.set(clave, yo)
    const listo = () => { if (enVuelo.get(clave) === yo) enVuelo.delete(clave) }
    lectura.then(listo, listo)
    return lectura
  }
  return LIVIANAS.includes(paso) ? pedirLiviana(leer) : pedirTurno(paso === 'vencidas' ? ORDEN.vencidas : ORDEN.compras, leer)
}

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
      const turno = pedirPaso(usuario, rol, paso, modulo)
      turno.lectura.then(h => { if (vivo) setHechos(x => ({ ...x, [paso]: h })) }).catch(() => {
        if (!vivo) return
        setHechos(x => {
          const antes = x[paso]
          const h = antes && antes !== 'fallo' ? antes : ultimoGuardado(usuario, rol, paso, Date.now())
          return { ...x, [paso]: h ? { ...h, viejo: 'fallo' } : 'fallo' }
        })
      })
      return turno
    })
    return () => { vivo = false; turnos.forEach(t => t.soltar()) }
  }, [activo, usuario, rol, vuelta, regreso])
  /** Relee solo lo que no se pudo leer: lo bueno sigue guardado, y lo rojo de antes no se va mientras tanto. */
  const reintentar = useCallback(() => {
    setHechos(x => {
      const buenas = leerComprasGuardadas(usuario, rol, Date.now())
      const viejas = pasosDe(rol).flatMap(p => { const h = x[p]; return !buenas[p] && h && h !== 'fallo' && h.viejo ? [[p, { ...h, viejo: 'releyendo' }]] : [] })
      return { ...buenas, ...Object.fromEntries(viejas) }
    })
    setVuelta(v => v + 1)
  }, [usuario, rol])
  return { compras: useMemo(() => resumirCompras(rol, hechos), [rol, hechos]), reintentar }
}
