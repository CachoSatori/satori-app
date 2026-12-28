// Inventario · lo que un aparato pudo haber dejado sin enviar cuando se contaba con sesión (hasta el 28-dic). Ya no se cuenta
// así: se cuenta en la tablet. Esto solo lee y vacía lo que quedó guardado; nada nuevo entra a esta cola.
import { esArea, resuelto, type ValorLinea } from './conteoLogica'
import { leerBorrador, leerCatalogo } from './almacenAparato'

/** Cola del conteo con sesión: aparte de la del aparato sin sesión, por usuario. La clave no cambia: hay aparatos con ella. */
export const claveColaSesion = (usuario: string) => `inv.conteo.cola.sesion.v1:${usuario}`

export interface BorradorSesion { /** Quien se eligió en «¿Quién cuenta?». El aparato nunca guardó con qué usuario se tecleó. */ empleado: string | null; local: string; lugar: string; fecha: string; nombre: string; valores: { nombre: string; unidad: string; valor: ValorLinea }[] }

const PREFIJO = 'inv.conteo.borrador:sesion:'
const PREFIJO_LISTA = 'inv.conteo.catalogo:sesion:'
const claves = (prefijo: string): string[] => {
  try {
    const s = globalThis.localStorage
    return Array.from({ length: s.length }, (_, i) => s.key(i) ?? '').filter(k => k.startsWith(prefijo))
  } catch { return [] }
}

/** Nombres de lugares y productos, de las listas guardadas del conteo con sesión (sin pedirle nada a la base). */
export function nombresGuardados() {
  const lugares = new Map<string, string>()
  const productos = new Map<string, { nombre: string; unidad: string }>()
  for (const k of claves(PREFIJO_LISTA)) {
    const [local, area] = k.slice(PREFIJO_LISTA.length).split(':')
    if (!esArea(area)) continue
    for (const l of leerCatalogo('sesion', local, area)?.lugares ?? []) {
      lugares.set(l.id, l.nombre)
      for (const p of l.productos) productos.set(p.id, { nombre: p.nombre, unidad: p.unidad })
    }
  }
  return {
    lugar: (id: string) => lugares.get(id) ?? 'Un lugar',
    producto: (id: string) => productos.get(id) ?? { nombre: 'Un producto', unidad: '' },
  }
}

/** Lo tecleado con sesión que nunca se guardó: no salía solo y no puede salir solo ahora. Se muestra para pasarlo a mano. */
export function borradoresSesion(): BorradorSesion[] {
  const n = nombresGuardados()
  return claves(PREFIJO).flatMap(k => {
    const [local, lugar, fecha] = k.slice(PREFIJO.length).split(':')
    const b = local && lugar && fecha ? leerBorrador('sesion', local, lugar, fecha) : null
    const valores = Object.entries(b?.valores ?? {}).filter(([, v]) => resuelto(v)).map(([id, valor]) => ({ ...n.producto(id), valor }))
    return valores.length > 0 ? [{ empleado: b?.empleado_id ?? null, local, lugar, fecha, nombre: n.lugar(lugar), valores }] : []
  }).sort((a, b) => a.fecha.localeCompare(b.fecha))
}
