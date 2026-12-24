// 314 · las respuestas del jefe a las dudas: se anotan en el aparato y salen solas con los mismos disparadores que la cola del conteo.
import { useCallback, useEffect, useRef, useState } from 'react'
import { almacenRespuestas, anotarRespuesta, mandarRespuestas, type RespuestaDuda, type ResultadoRespuesta } from './colaDudas'

export interface Respuestas {
  /** Por duda. `mandada`: ya está en la base (se muestra hasta que se vuelva a mirar). */
  de: ReadonlyMap<string, RespuestaDuda & { mandada?: boolean }>
  responder: (r: RespuestaDuda) => Promise<ResultadoRespuesta | null>
  /** Lo que ya estaba en la base en ese momento (ms) se olvida: la lista que acaba de llegar lo trae. */
  olvidarMandadas: (antesDe: number) => void
  /** Las que la base no aceptó: se muestran con el motivo hasta que alguien las descarta. */
  rechazadas: RespuestaDuda[]
  descartar: (duda: string) => void
}
export function useRespuestasDudas(mandar: ((r: RespuestaDuda) => Promise<ResultadoRespuesta>) | undefined, local: string, cadaMs = 30_000): Respuestas {
  const [alm] = useState(() => almacenRespuestas(local))
  const [cola, setCola] = useState<RespuestaDuda[]>(() => alm.leer())
  const [mandadas, setMandadas] = useState<(RespuestaDuda & { salio: number })[]>([])
  const corrida = useRef<Promise<unknown>>(Promise.resolve())   // de a una: dos corridas mandarían dos veces lo mismo
  const vaciar = useCallback((): Promise<Map<string, ResultadoRespuesta>> => {
    if (!mandar) return Promise.resolve(new Map())
    const p = corrida.current.then(async () => {
      const antes = alm.leer()
      const res = await mandarRespuestas(alm, mandar)
      setCola(alm.leer())
      const salieron = antes.filter(r => res.get(r.duda)?.tipo === 'ok')
      if (salieron.length > 0) setMandadas(m => [...m.filter(x => !salieron.some(y => y.duda === x.duda)), ...salieron.map(r => ({ ...r, salio: Date.now() }))])
      return res
    })
    corrida.current = p.catch(() => undefined)
    return p
  }, [mandar, alm])
  useEffect(() => {
    if (!mandar) return
    const ir = () => { if (alm.leer().some(r => !r.rechazo)) void vaciar() }
    ir()
    window.addEventListener('online', ir)
    const t = cadaMs > 0 ? window.setInterval(ir, cadaMs) : undefined
    return () => { window.removeEventListener('online', ir); if (t) window.clearInterval(t) }
  }, [mandar, alm, vaciar, cadaMs])
  const responder = useCallback(async (r: RespuestaDuda) => {
    anotarRespuesta(alm, r)
    setMandadas(m => m.filter(x => x.duda !== r.duda))
    setCola(alm.leer())
    return (await vaciar()).get(r.duda) ?? null
  }, [alm, vaciar])
  const olvidarMandadas = useCallback((antesDe: number) => setMandadas(m => (m.some(x => x.salio <= antesDe) ? m.filter(x => x.salio > antesDe) : m)), [])
  const descartar = useCallback((duda: string) => { alm.guardar(alm.leer().filter(r => r.duda !== duda)); setCola(alm.leer()) }, [alm])
  return { rechazadas: cola.filter(r => r.rechazo), descartar, de: new Map([...mandadas.map(r => [r.duda, { ...r, mandada: true }] as const), ...cola.map(r => [r.duda, r] as const)]), responder, olvidarMandadas }
}
