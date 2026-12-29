// 307 · cómo está el cierre del área, según la base. Sin señal, lo último que se supo (guardado en el aparato): un área cerrada
// sigue cerrada y el botón sigue estando. Una base sin la 307 no contesta: no hay cierre y el conteo sigue como antes.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Area } from './conteoLogica'
import { faltaCerrar, todoVale, type FaltaCerrar, type Anterior, type Cierre, type VerCierre } from './cierreLogica'
import type { FuenteCierre } from './CerrarConteo'

/** `falta`: todos los lugares mandados y sin cerrar. */
type Guardado = Pick<VerCierre, 'disponible' | 'fecha' | 'cierre' | 'anterior'> & { falta?: FaltaCerrar | null }
const clave = (local: string, area: Area) => `inv.conteo.cierre:${local}:${area}`
function leerGuardado(local: string, area: Area): Guardado | null {
  try { const v = JSON.parse(globalThis.localStorage?.getItem(clave(local, area)) ?? 'null') as Guardado | null; return v && typeof v.fecha === 'string' ? v : null } catch { return null }
}
function guardar(local: string, area: Area, v: Guardado | null) {
  try { if (v) globalThis.localStorage?.setItem(clave(local, area), JSON.stringify(v)); else globalThis.localStorage?.removeItem(clave(local, area)) } catch { /* sin storage: solo esta pantalla */ }
}

/** El conteo anterior sin cerrar: ¿gerencia ya aprobó lo que se contó? Si no se puede leer, queda sin saber (nunca «ya vale»). */
async function mirarAnterior(fuente: FuenteCierre, area: Area, anterior: Anterior): Promise<Anterior> {
  const r = await fuente.ver(area, anterior.fecha)
  return r.ok && r.data.disponible ? { fecha: anterior.fecha, yaVale: todoVale(r.data.resumen) } : { fecha: anterior.fecha }
}

/** `fresco`: lo dijo la base ahora; si no, es lo último guardado en el aparato (pudo cambiar). */
export function useCierre(fuente: FuenteCierre | undefined, area: Area | null, local: string) {
  const [estado, setEstado] = useState<{ area: Area; dato: Guardado | null; fresco: boolean } | null>(null)
  const turno = useRef(0)
  const pedidos = useRef(new Set<string>())   // correos que ya se reintentaron solos en esta pantalla
  const comoQuedo = useRef<{ clave: string; anterior: Anterior } | null>(null)   // lo último que se supo del conteo anterior

  const aplicar = useCallback((a: Area, v: Guardado | null) => { guardar(local, a, v); setEstado({ area: a, dato: v, fresco: true }) }, [local])
  const leer = useCallback(async (): Promise<void> => {
    if (!fuente || !area) return
    const mio = ++turno.current
    const poner = (d: VerCierre) => {
      const sabido = d.anterior && comoQuedo.current?.clave === `${local}:${area}:${d.anterior.fecha}` ? comoQuedo.current.anterior : null
      aplicar(area, d.disponible ? { disponible: true, fecha: d.fecha, cierre: d.cierre, anterior: sabido ?? d.anterior, falta: faltaCerrar(d) } : null)
    }
    const r = await fuente.ver(area)
    if (turno.current !== mio) return
    if (!r.ok) { setEstado({ area, dato: r.red ? leerGuardado(local, area) : null, fresco: false }); return }
    const { cierre } = r.data
    poner(r.data)   // el cierre de hoy se ve y se guarda ya; cómo quedó el anterior llega después y nadie lo espera
    const falta = r.data.disponible ? r.data.anterior : null
    if (falta) void mirarAnterior(fuente, area, falta).then(anterior => {
      if (turno.current !== mio) return
      comoQuedo.current = { clave: `${local}:${area}:${falta.fecha}`, anterior }
      setEstado(e => {
        if (e?.area !== area || e.dato?.anterior?.fecha !== falta.fecha) return e
        const dato = { ...e.dato, anterior }
        guardar(local, area, dato)
        return { ...e, dato }
      })
    })
    // se cerró y el correo no llegó a pedirse (se fue la señal justo ahí): se pide una vez, solo
    if (cierre && !cierre.reabierto && cierre.correo.estado === 'pendiente' && !pedidos.current.has(cierre.id)) {
      pedidos.current.add(cierre.id)
      await fuente.correo(cierre.id)
      const otra = await fuente.ver(area)
      if (turno.current === mio && otra.ok && otra.data.disponible) poner(otra.data)
    }
  }, [fuente, area, local, aplicar])
  useEffect(() => {
    const ir = () => { if (document.visibilityState !== 'hidden') void leer() }
    void Promise.resolve().then(ir)
    window.addEventListener('online', ir)
    document.addEventListener('visibilitychange', ir)
    return () => { window.removeEventListener('online', ir); document.removeEventListener('visibilitychange', ir) }
  }, [leer])

  /** Recién cerrado: se muestra ya. El correo lo pide quien cerró. */
  const poner = useCallback((c: Cierre) => {
    if (!area) return
    turno.current++
    pedidos.current.add(c.id)
    setEstado(e => { const v = { disponible: true, fecha: e?.dato?.fecha ?? '', cierre: c, anterior: e?.dato?.anterior ?? null }; guardar(local, area, v); return { area, dato: v, fresco: true } })
  }, [area, local])

  const actual = estado && estado.area === area ? estado : null
  return { dato: actual?.dato ?? null, fresco: actual?.fresco ?? false, leer, poner }
}

/** Para elegir área: qué áreas tienen todo mandado y nadie cerró. Sin señal, lo último que se supo. */
export function useFaltaCerrar(fuente: FuenteCierre | undefined, areas: readonly Area[], local: string, mirar: boolean): { area: Area; fecha: string; falta: FaltaCerrar }[] {
  const [porArea, setPorArea] = useState<Partial<Record<Area, Guardado | null>>>({})
  useEffect(() => {
    if (!fuente || !mirar) return
    let vivo = true
    const leer = () => {
      for (const a of areas) void fuente.ver(a).then(r => {
        if (!vivo) return
        const d = r.ok ? (r.data.disponible ? { disponible: true, fecha: r.data.fecha, cierre: r.data.cierre, anterior: null, falta: faltaCerrar(r.data) } : null) : r.red ? leerGuardado(local, a) : null
        setPorArea(x => ({ ...x, [a]: d }))
      })
    }
    const ir = () => { if (document.visibilityState !== 'hidden') leer() }
    ir()
    window.addEventListener('online', ir)
    document.addEventListener('visibilitychange', ir)
    return () => { vivo = false; window.removeEventListener('online', ir); document.removeEventListener('visibilitychange', ir) }
  }, [fuente, areas, local, mirar])
  return areas.flatMap(a => { const d = porArea[a]; return d?.falta ? [{ area: a, fecha: d.fecha, falta: d.falta }] : [] })
}
