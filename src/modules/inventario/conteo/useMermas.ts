// 316 · la cola de mermas y lo anotado hoy. Vive en el inicio de la tablet: sale sola aunque se esté contando o en otra pantalla.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { dateCR, todayCR } from '../../../shared/utils'
import type { ResultadoCierre } from '../../../shared/api/invCierre'
import type { Area } from './conteoLogica'
import type { FilaMerma, MermaHoy, MotivoAnular } from './mermaLogica'
import { almacenMermas, descartarMerma, deshacerMerma, encolarMerma, ESPERA_MS, guardarHoy, leerHoy, mandarMermas, reintentarMerma, type ItemMerma, type MandarMermas, type ResultadoAnular } from './colaMerma'

export interface FuenteMermas extends MandarMermas { local: string; areas: readonly Area[]; hoy(area: Area): Promise<ResultadoCierre<MermaHoy>> }
/** Lo anotado hoy de un área. `deEstaTablet`: no se pudo leer la base; es solo lo que anotó esta. */
export interface DeHoy { disponible: boolean; hoy: string; siempre: string[]; filas: FilaMerma[]; deEstaTablet: boolean; /** hora de la base − reloj de la tablet, en ms */ desfase: number }
export interface Mermas {
  cola: ItemMerma[]; hoy: ReadonlyMap<Area, DeHoy>; sinSenal: boolean
  anotar(x: ItemMerma): boolean
  deshacer(id: string): 'sacada' | 'anular' | 'tarde'
  anular(area: Area, empleado: string, id: string, motivo: MotivoAnular): Promise<ResultadoAnular>
  reintentar(id: string): void; descartar(id: string): void; /** Estable: se puede poner en un efecto. */
  refrescar(area: Area): Promise<void>
}
const hayRed = () => typeof navigator === 'undefined' || navigator.onLine !== false
const guardado = (local: string, area: Area): DeHoy | null => {
  const g = leerHoy(local, area)
  return g ? { disponible: true, hoy: todayCR(), siempre: g.siempre, filas: g.mias.filter(f => f.dia === todayCR()), deEstaTablet: true, desfase: 0 } : null
}

export function useMermas(f: FuenteMermas, cadaMs = 30_000): Mermas {
  const alm = useMemo(() => almacenMermas(f.local), [f.local])
  const [cola, setCola] = useState<ItemMerma[]>(() => alm.leer())
  const [hoy, setHoy] = useState<ReadonlyMap<Area, DeHoy>>(() => new Map(f.areas.flatMap(a => { const g = guardado(f.local, a); return g ? [[a, g] as const] : [] })))
  const [sinSenal, setSinSenal] = useState(() => !hayRed())
  const vivo = useRef(true)
  useEffect(() => { vivo.current = true; return () => { vivo.current = false } }, [])

  const poner = useCallback((area: Area, cambio: (x: DeHoy | undefined) => DeHoy) => { if (vivo.current) setHoy(m => new Map(m).set(area, cambio(m.get(area)))) }, [])
  const turno = useRef(new Map<Area, number>())   // si se pidió dos veces, vale la última: una respuesta vieja no pisa a la nueva
  const refrescar = useCallback(async (area: Area) => {
    const t = (turno.current.get(area) ?? 0) + 1
    turno.current.set(area, t)
    await Promise.resolve()
    // la tablet queda abierta días: si cambió el día, lo de ayer deja de ser «hoy» ya, sin esperar la respuesta (con la hora de la base)
    if (vivo.current) setHoy(m => { const x = m.get(area); const dia = x && dateCR(Date.now() + x.desfase); return x && dia && x.hoy < dia ? new Map(m).set(area, { ...x, hoy: dia }) : m })
    let r: ResultadoCierre<MermaHoy>
    try { r = await f.hoy(area) } catch { r = { ok: false, red: true, error: '' } }
    if (turno.current.get(area) !== t) return
    if (r.ok) {
      const { data } = r
      guardarHoy(f.local, area, { hoy: data.hoy, siempre: data.siempre, mias: leerHoy(f.local, area)?.mias.filter(x => x.dia === data.hoy).map(x => data.mermas.find(y => y.id === x.id) ?? x) ?? [] })
      const base = Date.parse(data.ahora)
      poner(area, () => ({ disponible: data.disponible, hoy: data.hoy, siempre: data.siempre, filas: data.mermas, deEstaTablet: false, desfase: Number.isFinite(base) ? base - Date.now() : 0 }))
    } else if (r.falta) poner(area, () => ({ disponible: false, hoy: todayCR(), siempre: [], filas: [], deEstaTablet: true, desfase: 0 }))
    else poner(area, x => (x && !x.disponible ? x : guardado(f.local, area) ?? { disponible: true, hoy: todayCR(), siempre: x?.siempre ?? [], filas: [], deEstaTablet: true, desfase: x?.desfase ?? 0 }))
  }, [f, poner])
  useEffect(() => { for (const a of f.areas) void refrescar(a) }, [f, refrescar])

  const corrida = useRef<Promise<unknown>>(Promise.resolve())   // de a una: dos corridas mandarían dos veces lo mismo
  const vaciar = useCallback(() => {
    if (!alm.leer().some(x => !x.rechazo)) return
    if (!hayRed()) { setSinSenal(true); return }                // sin red ni se intenta: así «Deshacer» sabe que nunca salió
    corrida.current = corrida.current.then(async () => {
      const r = await mandarMermas(alm, f)
      if (!vivo.current) return
      setCola(alm.leer()); if (r.sinSenal || r.filas.length > 0) setSinSenal(r.sinSenal)
      for (const area of new Set(r.filas.map(x => x.item.area))) {
        const nuevas: FilaMerma[] = r.filas.filter(x => x.item.area === area).map(({ item, cantidad, momento, anulada }) => ({ id: item.id, producto_id: item.producto, nombre: item.nombre, cantidad, unidad: item.unidad,
          kilos: item.enKilos ? item.tecleado : null, motivo: item.motivo, nota: item.nota, momento, dia: dateCR(momento), anulada }))
        const g = leerHoy(f.local, area)
        guardarHoy(f.local, area, { hoy: todayCR(), siempre: g?.siempre ?? [], mias: [...nuevas, ...(g?.mias ?? []).filter(x => x.dia === todayCR() && !nuevas.some(y => y.id === x.id))] })
        poner(area, x => ({ ...(x ?? { disponible: true, hoy: todayCR(), siempre: [], deEstaTablet: true, desfase: 0 }), filas: [...nuevas, ...(x?.filas ?? []).filter(y => !nuevas.some(z => z.id === y.id))] }))
        void refrescar(area)
      }
    }).catch(() => undefined)
  }, [alm, f, poner, refrescar])
  useEffect(() => {
    void Promise.resolve().then(vaciar)
    const volvio = () => { setSinSenal(false); vaciar(); for (const a of f.areas) void refrescar(a) }
    const seFue = () => setSinSenal(true)
    window.addEventListener('online', volvio); window.addEventListener('offline', seFue)
    const t = cadaMs > 0 ? window.setInterval(vaciar, cadaMs) : undefined
    return () => { window.removeEventListener('online', volvio); window.removeEventListener('offline', seFue); if (t) window.clearInterval(t) }
  }, [vaciar, refrescar, f, cadaMs])

  const relojes = useRef(new Set<number>())
  useEffect(() => { const r = relojes.current; return () => { for (const t of r) window.clearTimeout(t) } }, [])
  return {
    cola, hoy, sinSenal,
    anotar: x => {
      const quedo = encolarMerma(alm, x)
      setCola(alm.leer())
      if (quedo) { const t = window.setTimeout(() => { relojes.current.delete(t); setCola(alm.leer()); vaciar() }, ESPERA_MS + 50); relojes.current.add(t) }
      return quedo
    },
    deshacer: id => { const r = deshacerMerma(alm, id); setCola(alm.leer()); if (r === 'anular') vaciar(); return r },
    anular: async (area, empleado, id, motivo) => {
      let r: ResultadoAnular
      try { r = await f.anular(area, empleado, id, motivo) } catch { r = { tipo: 'red' } }
      if (r.tipo === 'ok') {
        turno.current.set(area, (turno.current.get(area) ?? 0) + 1)   // una lectura de antes de anular ya no vale
        const g = leerHoy(f.local, area)
        if (g) guardarHoy(f.local, area, { ...g, mias: g.mias.map(x => (x.id === id ? { ...x, anulada: true } : x)) })
        poner(area, x => ({ ...(x as DeHoy), filas: (x?.filas ?? []).map(y => (y.id === id ? { ...y, anulada: true } : y)) }))
      }
      void refrescar(area)
      return r
    },
    reintentar: id => { reintentarMerma(alm, id); setCola(alm.leer()); vaciar() },
    descartar: id => { descartarMerma(alm, id); setCola(alm.leer()) },
    refrescar,
  }
}
