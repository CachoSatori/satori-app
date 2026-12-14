// Solo para pruebas: una «base» en memoria que hace lo mismo que la 267 con los envíos del conteo (fusiona el parcial
// con el vigente, una línea más nueva no la pisa un envío más viejo, el mismo id es «repetido») y devuelve el catálogo con
// lo ya contado hoy. Datos e ids ficticios.
import { parsearCatalogo, type CatalogoConteo, type LineaEnvio } from './conteoLogica'
import type { ItemCola, ResultadoEnvio } from './colaConteo'

interface LugarCrudo { id: string; productos: { id: string }[]; envio?: unknown; [k: string]: unknown }
interface Vigente { tipo: 'parcial' | 'completo'; lineas: Map<string, LineaEnvio & { en: string }> }

export function servidorFalso(crudo: { lugares: LugarCrudo[]; [k: string]: unknown }) {
  const vigentes = new Map<string, Vigente>()
  const ids = new Set<string>()
  const recibidos: ItemCola[] = []
  let sinSenal = false
  return {
    recibidos,
    vigentes,
    /** Otro aparato corrige un producto (más nuevo que todo lo de este). */
    corregirDesdeOtro(lugar: string, producto: string, cantidad: number, en = '2099-01-01T00:00:00Z') {
      const v = vigentes.get(lugar) ?? { tipo: 'parcial' as const, lineas: new Map() }
      v.lineas.set(producto, { producto_id: producto, cantidad, cerradas: null, fraccion: null, gramos_confirmado: false, fuera_confirmado: false, en })
      vigentes.set(lugar, v)
    },
    senal(hay: boolean) { sinSenal = !hay },
    async catalogo(): Promise<{ ok: true; data: CatalogoConteo } | { ok: false; error: string; red: true }> {
      if (sinSenal) return { ok: false, error: 'sin señal', red: true }
      return { ok: true, data: parsearCatalogo({ ...crudo, lugares: crudo.lugares.map(l => {
        const v = vigentes.get(l.id)
        return v ? { ...l, envio: { tipo: v.tipo, aprobado: false, reconteo: false, reconteo_motivo: null,
          lineas: [...v.lineas.values()].map(x => ({ ...x, en: undefined })) } } : l
      }) })! }
    },
    async enviar(item: ItemCola): Promise<ResultadoEnvio> {
      recibidos.push(item)
      if (sinSenal) return { tipo: 'red' }
      if (ids.has(item.id)) return { tipo: 'ok', repetido: true, tipo_guardado: 'parcial' }
      ids.add(item.id)
      const lugar = crudo.lugares.find(l => l.id === item.envio.lugar_id)!
      const prev = vigentes.get(lugar.id)
      const lineas = new Map(prev?.lineas ?? [])
      for (const l of item.envio.lineas) {
        const vieja = lineas.get(l.producto_id)
        if (vieja && vieja.en > item.envio.enviado_en) continue          // 267 · A3: no pisa una línea más nueva
        lineas.set(l.producto_id, { ...l, en: item.envio.enviado_en })
      }
      const todos = lugar.productos.every(p => lineas.has(p.id))
      const tipo = todos && (item.envio.tipo === 'completo' || prev?.tipo === 'completo') ? 'completo' : 'parcial'
      vigentes.set(lugar.id, { tipo, lineas })
      return { tipo: 'ok', repetido: false, tipo_guardado: tipo }
    },
  }
}
