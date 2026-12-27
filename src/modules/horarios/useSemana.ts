// Horarios · la semana en pantalla: lo leído de la base + los cambios del borrador, que guarda y manda `colas.ts` (también con otra
// pantalla abierta). Sin señal se lee lo último y se sigue armando; armar, publicar y cambiar una publicada piden señal.
// Todo va separado por usuario: en un aparato compartido, el personal no ve el borrador que dejó guardado la gerencia.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { idbGet, idbPut, STORES } from '../../shared/offline/idb'
import { editarSemana, leerSemana, type Res } from '../../shared/api/horarios'
import { cargar, claveVista, escucharVista, estadoDe, mandar as mandarCola, modificar, suscribir, type Donde, type EstadoCola } from './colas'
import { aplicarOps, nuevaOp, trasEnviar, type Espera, type Tope } from './logica'
import type { Op, Turno, Vista } from './tipos'

const leerCache = <T,>(k: string) => idbGet<T>(STORES.cache, k).catch(() => undefined)
const CADA_MS = 60_000
const SIN_COLA: EstadoCola = { ops: [], topes: [], fallo: null, guardada: true }

export interface Edicion { turno: Turno; accion: 'guardar' | 'quitar' }

export function useSemana(usuario: string, local: string, pedida: string | null) {
  const [base, setBase] = useState<Vista | null>(null)
  const [errorLeer, setErrorLeer] = useState<string | null>(null)
  const [viejaDe, setViejaDe] = useState<number | null>(null)   // leída del aparato: cuándo se guardó
  const [sinRedLeer, setSinRedLeer] = useState(false)
  const [ajeno, setAjeno] = useState(false)                      // llegó algo de otra persona desde que se abrió «Publicar»
  const vivo = useRef(true), baseRef = useRef<Vista | null>(null)
  const lunes = base?.lunes ?? null
  const donde = useMemo<Donde | null>(() => (lunes ? { usuario, local, lunes } : null), [usuario, local, lunes])
  const cola = useSyncExternalStore(suscribir, () => (donde ? estadoDe(donde) : SIN_COLA))

  /** `propios` = cuánto pudo subir la revisión por lo que hicimos nosotros; si subió más, hay algo de otro. */
  const recibir = useCallback((v: Vista, propios: number) => {
    const antes = baseRef.current
    if (antes?.lunes === v.lunes && antes.semana && v.semana) {
      if ((v.semana.revision ?? 0) < (antes.semana.revision ?? 0)) return   // una lectura que salió antes y llegó tarde
      if ((v.semana.revision ?? 0) > (antes.semana.revision ?? 0) + propios && vivo.current) setAjeno(true)
    }
    baseRef.current = v
    if (vivo.current) { setBase(v); setViejaDe(null); setErrorLeer(null); setSinRedLeer(false) }
    void idbPut(STORES.cache, { v, ts: Date.now() }, claveVista(usuario, local, v.lunes)).catch(() => undefined)
  }, [usuario, local])
  /** Una semana que devolvió una acción propia (armar, publicar): reemplaza sin comparar. */
  const poner = useCallback((v: Vista) => recibir(v, Infinity), [recibir])

  useEffect(() => (donde ? escucharVista(donde, recibir) : undefined), [donde, recibir])

  const mandar = useCallback((motivo: string | null = null): Promise<boolean> => {
    const v = baseRef.current
    return v ? mandarCola({ usuario, local, lunes: v.lunes }, motivo) : Promise.resolve(true)
  }, [usuario, local])

  const releer = useCallback(async (): Promise<void> => {
    const d = baseRef.current && { usuario, local, lunes: baseRef.current.lunes }
    if (d) { await cargar(d); if (estadoDe(d).ops.length > 0) { await mandar(); return } }
    const r = await leerSemana(local, d?.lunes ?? pedida)
    if (!vivo.current) return
    if (r.ok) { if (!d || estadoDe(d).ops.length === 0) recibir(r.dato, 0); else setSinRedLeer(false) }
    else if (r.red) setSinRedLeer(true)
    else setErrorLeer(r.error)
  }, [usuario, local, pedida, mandar, recibir])

  // Al abrir: lo de la base; si no hay señal, lo último que quedó en el aparato
  useEffect(() => {
    vivo.current = true
    let sigue = true
    void (async () => {
      const r = await leerSemana(local, pedida)
      if (!sigue) return
      let v: Vista | null = null
      if (r.ok) { v = r.dato; poner(v); if (pedida === null) void idbPut(STORES.cache, { lunes: v.lunes }, claveVista(usuario, local, null)).catch(() => undefined) }
      else if (r.red) {
        const l = pedida ?? (await leerCache<{ lunes: string }>(claveVista(usuario, local, null)))?.lunes ?? null
        const c = l ? await leerCache<{ v: Vista; ts: number }>(claveVista(usuario, local, l)) : undefined
        if (!sigue) return
        setSinRedLeer(true)
        if (c) { v = c.v; baseRef.current = v; setBase(v); setViejaDe(c.ts) } else setErrorLeer('Sin señal y sin esta semana guardada en el aparato.')
      } else setErrorLeer(r.error)
      if (!v || v.acceso !== 'edita') return
      const d = { usuario, local, lunes: v.lunes }
      await cargar(d)
      if (r.ok && estadoDe(d).ops.length > 0) void mandarCola(d)
    })()
    return () => { sigue = false; vivo.current = false }
  }, [usuario, local, pedida, poner])

  // Otro aparato puede estar tocando lo mismo: se relee al volver a la pantalla y cada minuto
  useEffect(() => {
    const ya = () => { if (document.visibilityState !== 'hidden') void releer() }
    const t = setInterval(ya, CADA_MS)
    window.addEventListener('online', ya); document.addEventListener('visibilitychange', ya)
    return () => { clearInterval(t); window.removeEventListener('online', ya); document.removeEventListener('visibilitychange', ya) }
  }, [releer])

  const vista = useMemo<Vista | null>(() => (base && cola.ops.length ? { ...base, turnos: aplicarOps(base.turnos, cola.ops) } : base), [base, cola.ops])

  /** Cambios del borrador: se ven ya y se mandan solos. */
  const cambiar = useCallback((eds: readonly Edicion[]) => {
    const v = baseRef.current
    if (!v || eds.length === 0) return
    const d = { usuario, local, lunes: v.lunes }
    const nuevas: Op[] = []
    for (const e of eds) nuevas.push(nuevaOp([...estadoDe(d).ops, ...nuevas], e.turno, e.accion, crypto.randomUUID()))
    void modificar(d, g => ({ ops: [...g.ops, ...nuevas], topes: g.topes.filter(x => !eds.some(e => e.turno.id === x.turno)) }))
    void mandarCola(d)
  }, [usuario, local])

  /** Cambios de una semana publicada: con motivo y con señal, sin cola. */
  const cambiarPublicada = useCallback(async (eds: readonly Edicion[], motivo: string): Promise<Res<Tope[]>> => {
    const v = baseRef.current!
    const ops: Op[] = []
    for (const e of eds) ops.push(nuevaOp(ops, e.turno, e.accion, crypto.randomUUID()))
    const r = await editarSemana(usuario, local, v.lunes, ops, motivo)
    if (!r.ok) return r.red && r.detalle !== 'sesion' ? { ...r, error: 'Se cortó la señal. Cuando vuelva, mirá si el cambio entró antes de repetirlo.' } : r
    const { resultados, ...nueva } = r.dato
    poner(nueva)
    return { ok: true, dato: trasEnviar([], ops, resultados, nueva.turnos).topes }
  }, [usuario, local, poner])

  const quitar = useCallback((f: (t: Tope) => boolean, conOps: boolean) => {
    const v = baseRef.current
    if (v) void modificar({ usuario, local, lunes: v.lunes }, g => ({ ops: conOps ? [] : g.ops, topes: g.topes.filter(t => !f(t)) }))
  }, [usuario, local])
  const descartarPendientes = useCallback(() => quitar(() => true, true), [quitar])
  const quitarTope = useCallback((turno: string) => quitar(t => t.turno === turno, false), [quitar])
  /** La revisión de lo último que confirmó la base: con esa se publica o se rehace. */
  const revision = useCallback(() => baseRef.current?.semana?.revision ?? 0, [])
  const yaLoVi = useCallback(() => setAjeno(false), [])

  const { fallo } = cola, hay = cola.ops.length > 0
  const espera: Espera = !sinRedLeer && (fallo?.detalle === 'sesion' || fallo?.detalle === 'candado') ? fallo.detalle : 'senal'
  return {
    vista, base, pendientes: cola.ops.length, topes: cola.topes, viejaDe, guardada: cola.guardada, ajeno, yaLoVi,
    error: errorLeer ?? (hay && fallo && !fallo.red && fallo.detalle !== 'falta_motivo' ? fallo.error : null),
    sinRed: sinRedLeer || (hay && !!fallo?.red), espera,                    // `espera` = por qué, si `sinRed`
    faltaMotivo: hay && fallo?.detalle === 'falta_motivo',          // otro la publicó mientras había cambios sin mandar
    revision, poner, mandar, releer, cambiar, cambiarPublicada, descartarPendientes, quitarTope,
  }
}
export type SemanaViva = ReturnType<typeof useSemana>
