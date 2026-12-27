// Mig 326 · la cola y lo leído de «Comida del personal y cortesías». En la tablet vive en el inicio: sale sola aunque se esté contando.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Area } from './conteoLogica'
import { almacenFuera, almacenMemoria, anularEnCola, cambiarTurno, borrarLeido, descartar, encolar, guardarLeido, leerLeido, mandarFuera, reintentar, type ItemFuera, type MandarFuera, type ResultadoFuera } from './colaFuera'
import { diaYTurno, menosDias, NO_HUBO, parsearFuera, type Anotada, type DatosFuera, type Motivo } from './fueraLogica'

export type LecturaFuera = { ok: true; data: unknown } | { ok: false; error: string; red?: boolean; falta?: boolean; credencial?: boolean }
export type ComidaNueva = { ok: true; id: string; nombre: string } | { ok: false; error: string }
export interface FuenteFuera extends MandarFuera {
  modo: 'aparato' | 'gerencia'; local: string; areas: readonly Area[]
  leer(area: Area, empleado: string | null): Promise<LecturaFuera>
  comidaNueva(area: Area, empleado: string | null, id: string, nombre: string): Promise<ComidaNueva>
}
export interface LeidoFuera { datos: DatosFuera | null; error: string | null; /** Lo guardado en el aparato: no se pudo leer la base. */ guardado: boolean }
export interface Fuera {
  modo: FuenteFuera['modo']; cola: ItemFuera[]; leido: ReadonlyMap<Area, LeidoFuera>; sinSenal: boolean
  /** Lo de la cola, como una anotación más. */
  propias(area: Area): Anotada[]
  anotar(x: ItemFuera): boolean
  /** «Hoy no hubo comida»: la marca de ese día, si está. */
  sinComida(area: Area, dia: string): { id: string; sinEnviar: boolean } | null
  noHubo(area: Area, id: string): boolean
  anular(area: Area, id: string): Promise<ResultadoFuera>
  /** «Es de anoche» / «Es de hoy» en algo ya anotado. `id`: el de la que la reemplaza, si hace falta. */
  corregir(area: Area, x: Anotada, anoche: boolean, id: string): boolean
  comidaNueva(area: Area, id: string, nombre: string): Promise<ComidaNueva>
  elegirJefe(area: Area, id: string | null): void
  reintentar(id: string): void; descartar(id: string): void; refrescar(area: Area): Promise<void>
}
const hayRed = () => typeof navigator === 'undefined' || navigator.onLine !== false

/** A qué día y turno va algo de la cola. */
function turnoDe(x: ItemFuera, desfase: number) {
  const t = diaYTurno(Date.parse(x.anotada_en) + desfase)
  return x.anoche ? { dia: menosDias(t.dia, 1), turno: 'noche' as const } : x.dia ? { ...t, dia: x.dia } : t
}

export function useFuera(f: FuenteFuera, cadaMs = 30_000): Fuera {
  const alm = useMemo(() => (f.modo === 'aparato' ? almacenFuera(f.local) : almacenMemoria()), [f.modo, f.local])
  const guardado = useCallback((a: Area): LeidoFuera | null => { const g = f.modo === 'aparato' ? leerLeido(f.local, a) : null; return g ? { datos: g, error: null, guardado: true } : null }, [f])
  const [cola, setCola] = useState<ItemFuera[]>(() => alm.leer())
  const [leido, setLeido] = useState<ReadonlyMap<Area, LeidoFuera>>(() => new Map(f.areas.flatMap(a => { const g = guardado(a); return g ? [[a, g] as const] : [] })))
  const [sinSenal, setSinSenal] = useState(() => !hayRed())
  const jefe = useRef(new Map<Area, string>())
  const vivo = useRef(true)
  useEffect(() => { vivo.current = true; return () => { vivo.current = false } }, [])

  const turno = useRef(new Map<Area, number>())      // vale la última lectura que se pidió: una vieja no pisa a la nueva
  const refrescar = useCallback(async (area: Area) => {
    const t = (turno.current.get(area) ?? 0) + 1
    turno.current.set(area, t)
    let r: LecturaFuera
    try { r = await f.leer(area, jefe.current.get(area) ?? null) } catch { r = { ok: false, red: true, error: '' } }
    if (!vivo.current || turno.current.get(area) !== t) return
    if (r.ok) {
      const datos = parsearFuera(r.data)
      if (f.modo === 'aparato' && datos.listas) guardarLeido(f.local, area, datos)
      setLeido(m => new Map(m).set(area, { datos, error: null, guardado: false }))
      return
    }
    if (r.credencial) borrarLeido(f.local)
    const { error, red } = r
    setLeido(m => new Map(m).set(area, red ? { datos: m.get(area)?.datos ?? guardado(area)?.datos ?? null, error: 'Sin señal y sin la lista guardada en esta tablet: conectate una vez.', guardado: true } : { datos: null, error, guardado: false }))
  }, [f, guardado])
  useEffect(() => { for (const a of f.areas) void Promise.resolve().then(() => refrescar(a)) }, [f, refrescar])

  const corrida = useRef<Promise<unknown>>(Promise.resolve())      // de a una
  const vaciar = useCallback(() => {
    if (!alm.leer().some(x => !x.rechazo)) return
    if (!hayRed()) { setSinSenal(true); return }                   // sin red ni se intenta: así anular sabe que nunca salió
    corrida.current = corrida.current.then(async () => {
      const antes = alm.leer().filter(x => !x.rechazo).map(x => x.area)
      const r = await mandarFuera(alm, f)
      if (!vivo.current) return
      setSinSenal(r.sinSenal)
      // primero se lee la base y después se saca de la vista lo que salió: no desaparece ni sale dos veces
      await Promise.all([...new Set(antes)].map(a => refrescar(a)))
      if (vivo.current) setCola(alm.leer())
    }).catch(() => undefined)
  }, [alm, f, refrescar])
  useEffect(() => {
    void Promise.resolve().then(vaciar)
    const volvio = () => { setSinSenal(false); vaciar(); for (const a of f.areas) void refrescar(a) }
    const seFue = () => setSinSenal(true)
    window.addEventListener('online', volvio); window.addEventListener('offline', seFue)
    const t = cadaMs > 0 ? window.setInterval(vaciar, cadaMs) : undefined
    return () => { window.removeEventListener('online', volvio); window.removeEventListener('offline', seFue); if (t) window.clearInterval(t) }
  }, [vaciar, refrescar, f, cadaMs])

  return {
    modo: f.modo, cola, leido, sinSenal, refrescar,
    propias: area => { const enBase = new Set(leido.get(area)?.datos?.listas?.anotado.map(x => x.id)); const d = leido.get(area)?.datos?.desfase ?? 0
      return cola.filter((x): x is ItemFuera & { motivo: Motivo } => x.area === area && x.motivo !== 'sin_comida' && !x.rechazo && !x.soloAnular && !enBase.has(x.id)).map(x => ({ ...x, delPos: !!x.factura, momento: x.anotada_en, anulada: !!x.anular, ...turnoDe(x, d) })).reverse() },
    anotar: x => { const quedo = encolar(alm, x); setCola(alm.leer()); if (quedo) vaciar(); return quedo },
    sinComida: (area, dia) => {
      const d = leido.get(area)?.datos
      const enCola = cola.find(x => x.area === area && x.motivo === 'sin_comida' && !x.rechazo && !x.anular && turnoDe(x, d?.desfase ?? 0).dia === dia)
      if (enCola) return { id: enCola.id, sinEnviar: true }
      const id = d?.hoy === dia ? d.listas?.sinComida : null
      return id && !cola.some(x => x.id === id && x.anular) ? { id, sinEnviar: false } : null
    },
    noHubo: (area, id) => {
      const quedo = encolar(alm, { ...NO_HUBO, id, area, empleado: jefe.current.get(area) ?? leido.get(area)?.datos?.jefe ?? null, motivo: 'sin_comida', cantidad: 0, porQue: null, nota: null, factura: null, codigo: null, dia: null, anotada_en: new Date().toISOString(), intentos: 0 })
      setCola(alm.leer()); if (quedo) vaciar()
      return quedo
    },
    corregir: (area, x, anoche, id) => {
      if (cambiarTurno(alm, x.id, anoche)) { setCola(alm.leer()); vaciar(); return true }
      const quedo = encolar(alm, { id, area, empleado: jefe.current.get(area) ?? leido.get(area)?.datos?.jefe ?? null, receta: x.receta, producto: x.producto, nombre: x.nombre, unidad: x.unidad, motivo: x.motivo, cantidad: x.cantidad, porQue: x.porQue, nota: x.nota,
        factura: null, codigo: null, dia: null, anoche, corrige: x.id, anotada_en: new Date().toISOString(), intentos: 0 })
      setCola(alm.leer()); if (quedo) vaciar()
      return quedo
    },
    anular: async (area, id) => {
      if (anularEnCola(alm, id)) { setCola(alm.leer()); vaciar(); return { tipo: 'ok' } }
      let r: ResultadoFuera
      try { r = await f.anular(area, jefe.current.get(area) ?? leido.get(area)?.datos?.jefe ?? null, id) } catch { r = { tipo: 'red' } }
      await refrescar(area)
      return r
    },
    comidaNueva: async (area, id, nombre) => { const r = await f.comidaNueva(area, jefe.current.get(area) ?? leido.get(area)?.datos?.jefe ?? null, id, nombre); if (r.ok) await refrescar(area); return r },
    elegirJefe: (area, id) => { if (id) jefe.current.set(area, id); else jefe.current.delete(area); void refrescar(area) },
    reintentar: id => { reintentar(alm, id); setCola(alm.leer()); vaciar() },
    descartar: id => { descartar(alm, id); setCola(alm.leer()) },
  }
}
