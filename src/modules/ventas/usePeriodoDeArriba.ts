// El período, la comparación y el local que se eligen arriba, para las secciones de «Equipo» que antes tenían su propio filtro
// (ICP, Cajas y canales, Por línea; rediseño de usabilidad, dic-2026, PR 8). Todo sale de la dirección, con las mismas reglas
// que la pantalla de la pestaña (`VentasEquipo.tsx`): acá no se elige nada.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useAuth } from '../../shared/hooks/useAuth'
import { localPorDefecto } from '../../shared/utils/ordenLocales'
import { basesDe, leerBarra, periodoDeBarra } from './barraVentasV2'
import { PERIODO_DE_VISTA } from './memoriaBarra'
import type { BaseId, PeriodoV2 } from './periodos'
import { getLocalesVentas, type LocalVentas, type ModoLectura } from './resumenV2Datos'
import { useHoyCR } from './useRelojVisible'
import { LOCAL_POR_DEFECTO } from './ventasDiasDesdePos'
import { queHacer } from './queHacer'

export interface PeriodoDeArriba {
  periodo: PeriodoV2
  /** Contra qué se compara, en orden. */
  bases: BaseId[]
  local: string
  nombreLocal: string
  hoy: string
}

export function usePeriodoDeArriba(): PeriodoDeArriba {
  const { profile } = useAuth()
  const role = profile?.role ?? ''
  const [sp] = useSearchParams()
  const { tipo, dia, desde, hasta, comparar, local: pedido } = useMemo(() => leerBarra(sp, PERIODO_DE_VISTA.equipo), [sp])
  const hoy = useHoyCR()
  const { periodo } = useMemo(() => periodoDeBarra({ tipo, dia, desde, hasta }, hoy), [tipo, dia, desde, hasta, hoy])
  const [locales, setLocales] = useState<LocalVentas[]>([])
  useEffect(() => {
    let vivo = true
    getLocalesVentas(role).then(l => { if (vivo) setLocales(l) }).catch(() => { if (vivo) setLocales([]) })
    return () => { vivo = false }
  }, [role])
  const local = locales.length === 0 ? (pedido ?? LOCAL_POR_DEFECTO) : (localPorDefecto(locales, pedido) ?? LOCAL_POR_DEFECTO)
  const bases = useMemo(() => basesDe(comparar), [comparar])
  return { periodo, bases, local, nombreLocal: locales.find(l => l.id === local)?.nombre ?? '', hoy }
}

export interface Leido<T> { d: T | null; error: string | null; releyendo: boolean; reintentar: () => void }

/** Lee cuando cambia `clave`. Lo que llega de una clave anterior no se muestra. `leer` = `null`: todavía no hay que leer. */
export function useLeido<T>(clave: string, leer: ((modo: ModoLectura) => Promise<T>) | null): Leido<T> {
  const [r, setR] = useState<{ clave: string; d: T | null; error: string | null } | null>(null)
  const [vez, setVez] = useState(0)
  const [releyendo, setReleyendo] = useState(false)
  const esReintento = useRef(false)
  useEffect(() => {
    if (!leer) return
    let vivo = true
    const reintento = esReintento.current
    esReintento.current = false
    leer({ reintento, vigente: () => vivo })
      .then(d => { if (vivo) setR({ clave, d, error: null }) }, e => { if (vivo) setR({ clave, d: null, error: queHacer(e) }) })
      .finally(() => { if (vivo) setReleyendo(false) })
    return () => { vivo = false }
  }, [clave, leer, vez])
  const reintentar = useCallback(() => { esReintento.current = true; setReleyendo(true); setVez(v => v + 1) }, [])
  const mio = r?.clave === clave ? r : null
  return { d: mio?.d ?? null, error: mio?.error ?? null, releyendo, reintentar }
}
