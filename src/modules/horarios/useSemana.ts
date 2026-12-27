// Horarios · la semana en pantalla: lo leído de la base + la cola de cambios del borrador, que vive en el aparato (IndexedDB) hasta
// que la base la confirma. Sin señal se lee lo último y se sigue armando; armar, publicar y cambiar una publicada piden señal.
// Todo va separado por usuario: en un aparato compartido, el personal no ve el borrador que dejó guardado la gerencia.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { idbDelete, idbGet, idbPut, STORES } from '../../shared/offline/idb'
import { editarSemana, leerSemana, type Res } from '../../shared/api/horarios'
import { aplicarOps, nuevaOp, trasEnviar, type Tope } from './logica'
import type { Op, Turno, Vista } from './tipos'

const claveVista = (u: string, local: string, lunes: string | null) => `hor:vista:${u}:${local}:${lunes ?? 'inicial'}`
const claveCola = (u: string, local: string, lunes: string) => `hor:cola:${u}:${local}:${lunes}`
const leerCache = <T,>(k: string) => idbGet<T>(STORES.cache, k).catch(() => undefined)
const CADA_MS = 60_000, REINTENTO_MS = 15_000, POR_TANDA = 200

export interface Edicion { turno: Turno; accion: 'guardar' | 'quitar' }

export function useSemana(usuario: string, local: string, pedida: string | null) {
  const [base, setBase] = useState<Vista | null>(null)
  const [cola, setColaEstado] = useState<Op[]>([])
  const [topes, setTopes] = useState<Tope[]>([])
  const [error, setError] = useState<string | null>(null)
  const [viejaDe, setViejaDe] = useState<number | null>(null)   // leída del aparato: cuándo se guardó
  const [sinRed, setSinRed] = useState(false)
  const [faltaMotivo, setFaltaMotivo] = useState(false)          // otro la publicó mientras había cambios sin mandar
  const [guardada, setGuardada] = useState(true)                 // ¿la cola quedó escrita en el aparato?
  const colaRef = useRef<Op[]>([]), enviando = useRef<Promise<boolean> | null>(null), vivo = useRef(true), baseRef = useRef<Vista | null>(null)

  const poner = useCallback((v: Vista) => {
    baseRef.current = v
    if (vivo.current) { setBase(v); setViejaDe(null); setError(null) }
    void idbPut(STORES.cache, { v, ts: Date.now() }, claveVista(usuario, local, v.lunes)).catch(() => undefined)
  }, [usuario, local])
  const setCola = useCallback((ops: Op[], lunes: string) => {
    colaRef.current = ops
    if (vivo.current) setColaEstado(ops)
    const k = claveCola(usuario, local, lunes)
    void (ops.length ? idbPut(STORES.cache, ops, k) : idbDelete(STORES.cache, k)).then(() => vivo.current && setGuardada(true), () => vivo.current && setGuardada(false))
  }, [usuario, local])

  /** Manda lo pendiente. true = no quedó nada por mandar. Uno a la vez. */
  const mandar = useCallback((motivo: string | null = null): Promise<boolean> => {
    if (enviando.current) return enviando.current   // la tanda en curso sigue hasta vaciar la cola
    const tarea = async (): Promise<boolean> => {
      while (colaRef.current.length > 0 && baseRef.current) {
        const lunes = baseRef.current.lunes, tanda = colaRef.current.slice(0, POR_TANDA)
        const r = await editarSemana(local, lunes, tanda, motivo)
        if (!r.ok) {
          if (vivo.current) { setSinRed(r.red); setFaltaMotivo(r.detalle === 'falta_motivo'); if (!r.red && r.detalle !== 'falta_motivo') setError(r.error) }
          return false
        }
        const { resultados, ...v } = r.dato
        const q = trasEnviar(colaRef.current, tanda, resultados, v.turnos)
        poner(v); setCola(q.cola, lunes)
        if (vivo.current) { setSinRed(false); setFaltaMotivo(false); if (q.topes.length) setTopes(t => [...t.filter(x => !q.topes.some(y => y.turno === x.turno)), ...q.topes]) }
      }
      return true
    }
    const p = tarea().finally(() => { enviando.current = null })
    enviando.current = p
    return p
  }, [local, poner, setCola])

  const releer = useCallback(async (): Promise<void> => {
    if (colaRef.current.length > 0) { await mandar(); return }
    const r = await leerSemana(local, baseRef.current?.lunes ?? pedida)
    if (!vivo.current) return
    if (r.ok) { setSinRed(false); if (colaRef.current.length === 0 && !enviando.current) poner(r.dato) }
    else if (r.red) setSinRed(true)
    else setError(r.error)
  }, [local, pedida, mandar, poner])

  // Al abrir: lo del aparato al instante si no hay señal; si no, lo de la base
  useEffect(() => {
    vivo.current = true
    let sigue = true
    void (async () => {
      const r = await leerSemana(local, pedida)
      if (!sigue) return
      let v: Vista | null = null
      if (r.ok) { v = r.dato; poner(v); if (pedida === null) void idbPut(STORES.cache, { lunes: v.lunes }, claveVista(usuario, local, null)).catch(() => undefined) }
      else if (r.red) {
        const lunes = pedida ?? (await leerCache<{ lunes: string }>(claveVista(usuario, local, null)))?.lunes ?? null
        const c = lunes ? await leerCache<{ v: Vista; ts: number }>(claveVista(usuario, local, lunes)) : undefined
        if (!sigue) return
        setSinRed(true)
        if (c) { v = c.v; baseRef.current = v; setBase(v); setViejaDe(c.ts) } else setError('Sin señal y sin esta semana guardada en el aparato.')
      } else setError(r.error)
      if (!v || v.acceso !== 'edita') return
      const pend = await leerCache<Op[]>(claveCola(usuario, local, v.lunes))
      if (!sigue || !pend?.length) return
      colaRef.current = pend; setColaEstado(pend)
      if (r.ok) void mandar()
    })()
    return () => { sigue = false; vivo.current = false }
  }, [usuario, local, pedida, poner, mandar])

  // Otro aparato puede estar tocando lo mismo: se relee al volver a la pantalla y cada minuto; con cambios sin mandar, se reintenta
  useEffect(() => {
    const ya = () => { if (document.visibilityState !== 'hidden') void releer() }
    const t = setInterval(ya, cola.length > 0 && sinRed ? REINTENTO_MS : CADA_MS)
    window.addEventListener('online', ya); document.addEventListener('visibilitychange', ya)
    return () => { clearInterval(t); window.removeEventListener('online', ya); document.removeEventListener('visibilitychange', ya) }
  }, [releer, cola.length, sinRed])

  const vista = useMemo<Vista | null>(() => (base && cola.length ? { ...base, turnos: aplicarOps(base.turnos, cola) } : base), [base, cola])

  /** Cambios del borrador: se ven ya y se mandan solos. */
  const cambiar = useCallback((eds: readonly Edicion[]) => {
    const v = baseRef.current
    if (!v || eds.length === 0) return
    let c = colaRef.current
    for (const e of eds) c = [...c, nuevaOp(c, e.turno, e.accion, crypto.randomUUID())]
    setTopes(t => t.filter(x => !eds.some(e => e.turno.id === x.turno)))
    setCola(c, v.lunes)
    void mandar()
  }, [mandar, setCola])

  /** Cambios de una semana publicada: con motivo y con señal, sin cola. */
  const cambiarPublicada = useCallback(async (eds: readonly Edicion[], motivo: string): Promise<Res<Tope[]>> => {
    const v = baseRef.current!
    let ops: Op[] = []
    for (const e of eds) ops = [...ops, nuevaOp(ops, e.turno, e.accion, crypto.randomUUID())]
    const r = await editarSemana(local, v.lunes, ops, motivo)
    if (!r.ok) return r.red ? { ...r, error: 'Se cortó la señal. Cuando vuelva, mirá si el cambio entró antes de repetirlo.' } : r
    const { resultados, ...nueva } = r.dato
    poner(nueva)
    return { ok: true, dato: trasEnviar([], ops, resultados, nueva.turnos).topes }
  }, [local, poner])

  const descartarPendientes = useCallback(() => { const v = baseRef.current; if (v) { setCola([], v.lunes); setFaltaMotivo(false); setError(null) } }, [setCola])
  /** La revisión de lo último que confirmó la base: con esa se publica o se rehace. */
  const revision = useCallback(() => baseRef.current?.semana?.revision ?? 0, [])
  const quitarTope = useCallback((turno: string) => setTopes(t => t.filter(x => x.turno !== turno)), [])

  return { vista, base, pendientes: cola.length, topes, error, viejaDe, sinRed, faltaMotivo, guardada, revision, poner, mandar, releer, cambiar, cambiarPublicada, descartarPendientes, quitarTope }
}
export type SemanaViva = ReturnType<typeof useSemana>
