// Solo para pruebas: una «base» en memoria que hace lo mismo que la 267 con los envíos del conteo (fusiona el parcial
// con el vigente, una línea más nueva no la pisa un envío más viejo y la devuelve en «descartadas», el mismo id es
// «repetido») y devuelve el catálogo con lo ya contado hoy. Datos e ids ficticios.
// Hora del dato (267, ronda 3): con `relojServidor(iso)` fijado, es la del servidor menos lo que esperó en el aparato
// (reloj_aparato − enviado_en), como la base; sin fijarlo, el enviado_en (pruebas de antes, reloj del aparato = servidor).
import { parsearCatalogo, type CatalogoConteo, type LineaEnvio } from './conteoLogica'
import type { ItemCola, ResultadoEnvio } from './colaConteo'

interface LugarCrudo { id: string; productos: { id: string }[]; envio?: unknown; [k: string]: unknown }
interface Vigente { tipo: 'parcial' | 'completo'; lineas: Map<string, LineaEnvio & { en: string }>; noEsta?: Map<string, string>; aprobado?: boolean }
/** 323: un pedido abierto. Las respuestas esperan acá hasta que está todo. */
interface Pedido { id: string; motivo: string; productos: string[]; resp: Map<string, { linea?: LineaEnvio; en: number }> }

export function servidorFalso(crudo: { lugares: LugarCrudo[]; [k: string]: unknown }) {
  const vigentes = new Map<string, Vigente>()
  const ids = new Set<string>()
  const pedidos = new Map<string, Pedido>()
  let nPedido = 0
  const recibidos: ItemCola[] = []
  let sinSenal = false
  let ahoraSrv: number | null = null
  const horaDe = (e: ItemCola['envio']): number => {
    const env = Date.parse(e.enviado_en)
    if (ahoraSrv === null) return env
    if (!e.reloj_aparato) return Math.min(env, ahoraSrv)
    return ahoraSrv - Math.max(0, Date.parse(e.reloj_aparato) - env)
  }
  const nombreDe = (lugar: LugarCrudo, p: string) => String((lugar.productos.find(x => x.id === p) as { nombre?: string } | undefined)?.nombre ?? '')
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
    /** 323: gerencia pide recontar unos productos de un lugar ya contado. */
    pedidos,
    pedir(lugar: string, productos: string[], motivo = 'no cierra') {
      const p = pedidos.get(lugar) ?? { id: `ped-${++nPedido}`, motivo, productos: [], resp: new Map() }
      pedidos.set(lugar, { ...p, productos: [...new Set([...p.productos, ...productos])] })
    },
    /** Fija el reloj del servidor (ISO). */
    relojServidor(iso: string) { ahoraSrv = Date.parse(iso) },
    async catalogo(): Promise<{ ok: true; data: CatalogoConteo } | { ok: false; error: string; red: true }> {
      if (sinSenal) return { ok: false, error: 'sin señal', red: true }
      return { ok: true, data: parsearCatalogo({ ...crudo, lugares: crudo.lugares.map(l => {
        const v = vigentes.get(l.id)
        // como la 302: «aprobado» solo si está completo, y de un aprobado completo NO vienen los números
        const cerrado = !!v?.aprobado && v.tipo !== 'parcial'
        const p = pedidos.get(l.id)      // 323: de lo pedido no viaja ningún número; el motivo de siempre lleva el aviso para la app vieja
        return v ? { ...l, envio: { tipo: v.tipo, aprobado: cerrado, reconteo: !!p, reconteo_motivo: p ? `${p.motivo} · Para recontar, actualizá la app` : null,
          ...(p ? { pedido: { id: p.id, motivo: p.motivo, contados: p.resp.size, productos: p.productos.filter(x => !p.resp.has(x)), tapados: p.productos } } : {}),
          no_esta: [...(v.noEsta?.keys() ?? [])].filter(x => !p?.productos.includes(x)),
          lineas: (cerrado ? [] : [...v.lineas.values()]).filter(x => !p?.productos.includes(x.producto_id)).map(x => ({ ...x, en: undefined })) } } : l
      }) })! }
    },
    async enviar(item: ItemCola): Promise<ResultadoEnvio> {
      recibidos.push(item)
      if (sinSenal) return { tipo: 'red' }
      if (ids.has(item.id)) return { tipo: 'ok', repetido: true, tipo_guardado: 'parcial' }
      ids.add(item.id)
      const lugar = crudo.lugares.find(l => l.id === item.envio.lugar_id)!
      const prev = vigentes.get(lugar.id)
      const marca = item.envio.reconteo
      if (marca && 'pedido' in marca) {
        const p = pedidos.get(lugar.id)
        const resp = [...item.envio.lineas.map(l => ({ id: l.producto_id, linea: l })), ...(item.envio.no_esta ?? []).map(id => ({ id, linea: undefined }))]
        if (p?.id !== marca.pedido) return { tipo: 'ok', repetido: false, tipo_guardado: 'parcial', descartadas: resp.map(r => ({ producto_id: r.id, nombre: nombreDe(lugar, r.id), motivo: 'ya_recontado' as const })) }
        for (const r of resp) p.resp.set(r.id, { linea: r.linea, en: horaDe(item.envio) })
        if (p.productos.every(x => p.resp.has(x)) && prev) {
          for (const [id, r] of p.resp) { prev.lineas.delete(id); prev.noEsta?.delete(id); if (r.linea) prev.lineas.set(id, { ...r.linea, en: new Date(r.en).toISOString() }); else (prev.noEsta ??= new Map()).set(id, new Date(r.en).toISOString()) }
          prev.aprobado = false; pedidos.delete(lugar.id)
        }
        return { tipo: 'ok', repetido: false, tipo_guardado: 'parcial', descartadas: [] }
      }
      const lineas = new Map(prev?.lineas ?? [])
      const noEsta = new Map(prev?.noEsta ?? [])   // 302
      const hora = horaDe(item.envio)
      const descartadas: { producto_id: string; nombre: string }[] = []
      for (const l of item.envio.lineas) {
        const vieja = lineas.get(l.producto_id)
        if (vieja && Date.parse(vieja.en) > hora) { descartadas.push({ producto_id: l.producto_id, nombre: nombreDe(lugar, l.producto_id) }); continue }   // 267: no pisa una más nueva
        if (Date.parse(noEsta.get(l.producto_id) ?? '') > hora) { descartadas.push({ producto_id: l.producto_id, nombre: nombreDe(lugar, l.producto_id) }); continue }
        lineas.set(l.producto_id, { ...l, en: new Date(hora).toISOString() })
        noEsta.delete(l.producto_id)
      }
      for (const id of item.envio.no_esta ?? []) {
        const vieja = lineas.get(id)
        if (vieja && Date.parse(vieja.en) > hora) { descartadas.push({ producto_id: id, nombre: nombreDe(lugar, id) }); continue }
        lineas.delete(id)
        noEsta.set(id, new Date(hora).toISOString())
      }
      // 338: lo que en esa fecha no toca no hace falta
      const libres = new Set((crudo.no_tocan as { fecha: string; productos: { id: string }[] }[] | undefined)?.find(f => f.fecha === crudo.fecha_conteo)?.productos.map(x => x.id))
      const todos = lugar.productos.every(p => lineas.has(p.id) || noEsta.has(p.id) || libres.has(p.id))
      const tipo = todos && (item.envio.tipo === 'completo' || prev?.tipo === 'completo') ? 'completo' : 'parcial'
      vigentes.set(lugar.id, { tipo, lineas, noEsta })
      return { tipo: 'ok', repetido: false, tipo_guardado: tipo, descartadas }
    },
  }
}
