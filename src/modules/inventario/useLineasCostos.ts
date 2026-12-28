// Lo que leen y guardan «Líneas y costos», «Pendientes», «Productos» y «Controles»: una sola vez escrito, los mismos números en todas.
// Salió de InvLineasCostos.tsx (28-dic) sin cambiar ninguna cuenta; lo nuevo es `fallas`, que dice QUÉ no se pudo leer: la pantalla
// vieja callaba si fallaban los costos o los avisos de precio, y en «Pendientes» eso sería un cero que miente.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { aplicarReglasFoto, avisoVisto, getAvisosPrecio, getCola, getContenidoPendientes, getCostos, sincronizarCompras } from '../../shared/api/invCompras'
import { getLocalesCorreo } from '../../shared/api/locales'
import { aplicarCambio, puedeCompletar, type CambioContenido, type Pendientes } from '../../shared/fe/completarContenido'
import { conContenido, type AvisoPrecio, type Cola, type CostoProducto } from '../../shared/fe/costos'

export type Correr = (clave: string, accion: () => Promise<{ ok: boolean; error?: string }>, listo: string) => Promise<boolean>

/** El motivo de cada lectura que no salió; null = salió bien. `sync`: no se aplicó lo aprendido a las facturas o fotos que llegaron. */
export interface FallasLineas { sync: string | null; cola: string | null; costos: string | null; avisos: string | null; contenido: string | null }
const SIN_FALLAS: FallasLineas = { sync: null, cola: null, costos: null, avisos: null, contenido: null }

// pieza 4: la lista de contenido nunca frena el resto de la pantalla (si falla, sin franja)
async function leerPendientes(): Promise<Awaited<ReturnType<typeof getContenidoPendientes>>> {
  try { return await getContenidoPendientes(null) } catch { return { ok: false, error: 'No se pudo leer la lista de contenido.' } }
}

/** `soloCatalogo`: «Productos» y «Controles» no ordenan nada al abrir ni necesitan los avisos de precio. */
export function useLineasCostos(rol: string, soloCatalogo = false) {
  const [cola, setCola] = useState<Cola | null>(null)
  const [costos, setCostos] = useState<CostoProducto[]>([])
  const [avisos, setAvisos] = useState<AvisoPrecio[]>([])
  const [locales, setLocales] = useState<{ id: string; name: string }[]>([])
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [listo, setListo] = useState(false)
  const [fallas, setFallas] = useState<FallasLineas>(SIN_FALLAS)
  // pieza 4: la lista «Completar contenido» (null: el rol no la ve o la base no la pudo leer → sin franja)
  const [pendientes, setPendientes] = useState<Pendientes | null>(null)
  // ronda 2: la lista no se pudo leer → la franja lo dice («Reintentar») y la ficha no afirma nada del contenido vacío
  const pendientesFallo = fallas.contenido !== null
  const completa = puedeCompletar(rol)

  const leer = useCallback(async (sincronizar: boolean) => {
    // aplicar lo aprendido a las facturas que llegaron (idempotente); si falla, igual se lee lo que hay
    const s = sincronizar ? await sincronizarCompras(null) : null
    // 262: las reglas por proveedor resuelven las fotos que llegaron (idempotente); si falla, igual se lee lo que hay
    const rf = sincronizar ? await aplicarReglasFoto(null) : null
    const [c, k, a, l, pc] = await Promise.all([getCola(null), getCostos(null), soloCatalogo ? Promise.resolve(null) : getAvisosPrecio(null, 8),
      getLocalesCorreo().catch(() => []), completa ? leerPendientes() : Promise.resolve(null)])
    return { s, rf, c, k, a, l, pc }
  }, [completa, soloCatalogo])
  const aplicar = useCallback((r: Awaited<ReturnType<typeof leer>>) => {
    const motivo = (x: { ok: boolean; error?: string } | null) => (x && !x.ok ? x.error ?? 'No se pudo leer.' : null)
    setListo(true)
    setFallas(f => ({ sync: r.s || r.rf ? motivo(r.s) ?? motivo(r.rf) : f.sync, cola: motivo(r.c), costos: motivo(r.k), avisos: motivo(r.a), contenido: motivo(r.pc) }))
    setError(motivo(r.c))
    if (r.c.ok) setCola(r.c.data)
    if (r.k.ok) setCostos(r.k.data.productos)
    if (r.a?.ok) setAvisos(r.a.data)
    setLocales(r.l.map(x => ({ id: x.id, name: x.name })))
    setPendientes(r.pc && r.pc.ok ? r.pc.data : null)
    if (r.s && !r.s.ok) setAviso(r.s.error)
    else if (r.rf && !r.rf.ok) setAviso(r.rf.error)
  }, [])
  const cargar = useCallback((sincronizar = false) => leer(sincronizar).then(aplicar), [leer, aplicar])
  useEffect(() => {
    let vivo = true
    void leer(!soloCatalogo).then(r => { if (vivo) aplicar(r) })
    return () => { vivo = false }
  }, [leer, aplicar, soloCatalogo])

  const correr: Correr = useCallback(async (clave, accion, textoListo) => {
    setOcupado(clave); setAviso(null)
    const r = await accion()
    setOcupado(null)
    setAviso(r.ok ? textoListo : (r as { error: string }).error)
    if (r.ok) void cargar(false)
    return r.ok
  }, [cargar])

  // 27-dic: «Marcar vistos» los chicos, por el mismo camino que «Visto» (208), en fila. Si uno falla, para y dice cuántos quedaron
  const marcarVistos = useCallback(async (chicos: AvisoPrecio[]) => {
    if (!window.confirm(`¿Marcar como vistos los ${chicos.length} cambios de precio de la lista?\n\nVale para todos: dejan de salirle también al dueño, al contador y al encargado. No se puede deshacer. No cambia ningún costo; queda con tu nombre y la hora.`)) return
    setOcupado('vistos'); setAviso(null)
    let hechos = 0
    let falla: string | null = null
    for (const a of chicos) {
      const r = await avisoVisto(a.movimiento_id)
      if (!r.ok) { falla = r.error; break }
      hechos += 1
    }
    setOcupado(null)
    setAviso(falla === null ? `Listo: ${hechos} marcados como vistos.` : `Se marcaron ${hechos} de ${chicos.length}; los demás siguen en la lista. ${falla}`)
    if (hechos > 0) void cargar(false)
  }, [cargar])

  // pieza 4: después de un toque en «Completar contenido», solo la lista y los costos (no toda la pantalla)
  // ronda 2: un toque cambia el ítem en el lugar (no se vuelve a bajar la lista entera); los costos sí se releen
  const cambioContenido = useCallback((c: CambioContenido) => {
    setPendientes(p => (p ? aplicarCambio(p, c) : p))
    void getCostos(null).then(k => { if (k.ok) setCostos(k.data.productos) })
  }, [])
  const reintentarPendientes = useCallback(() => leerPendientes().then(pc => {
    setFallas(f => ({ ...f, contenido: pc?.ok ? null : pc?.error ?? 'No se pudo leer la lista de contenido.' }))
    setPendientes(pc?.ok ? pc.data : null)
  }), [])

  // residual de 312/314: el catálogo de la cola con el contenido real de cada artículo (de inv_costos)
  const productos = useMemo(() => conContenido(cola?.productos ?? [], costos), [cola, costos])
  const sinContenido = useMemo(() => new Set((pendientes?.productos ?? []).map(p => p.id)), [pendientes])
  const locNombre = useMemo(() => new Map(locales.map(l => [l.id, l.name])), [locales])
  const ultimoDe = useMemo(() => new Map(costos.map(p => [p.id, p.ultimo])), [costos])

  return { cola, costos, avisos, error, aviso, setAviso, ocupado, listo, fallas, pendientes, pendientesFallo, completa,
    cargar, correr, marcarVistos, cambioContenido, reintentarPendientes, productos, sinContenido, locNombre, ultimoDe }
}
export type LineasCostos = ReturnType<typeof useLineasCostos>
