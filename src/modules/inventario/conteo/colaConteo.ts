// Inventario C2 · cola sin señal del conteo (aparato y sesión).
//
// Cada envío se guarda en el aparato ANTES de intentar mandarlo, con su id (uuid que pone el aparato). La base
// trata dos envíos con el mismo id como uno solo (mig 244, `_inv_conteo_guardar`: «repetido»), así que reintentar
// es seguro: dos reenvíos son un solo envío. La cola sale en orden (FIFO): «vale el último» por lugar y fecha, y un
// parcial viejo no puede pisar un completo nuevo del mismo aparato.
//
// Resultado de cada intento:
//   · ok            → sale de la cola.
//   · red           → se frena (sin señal) y queda todo como estaba; sale solo al volver la señal.
//   · lista_vieja   → «un producto no está en este lugar»: se pide la lista nueva, se dejan las líneas de los
//                     productos que siguen en el lugar y se reenvía con el MISMO id (el rechazo no guardó nada).
//   · rechazo       → la base dijo que no (fecha cerrada, aparato revocado…): queda VISIBLE con el motivo hasta que
//                     alguien lo descarte. Nunca se borra solo.
// El núcleo no sabe de red ni de storage: recibe un almacén y un «enviar» (pruebas sin navegador).

import { ajustarALista, type Area, type EnvioConteo, type LugarConteo } from './conteoLogica'

export type ModoConteo = 'aparato' | 'sesion'

export interface ItemCola {
  id: string
  modo: ModoConteo
  /** Local del envío (con sesión lo elige la persona; en el aparato es el de la credencial). */
  local: string
  area: Area
  fecha_catalogo: string
  envio: EnvioConteo
  creado_en: string
  intentos: number
  estado: 'pendiente' | 'rechazado'
  motivo?: string
}

export interface AlmacenCola {
  leer(): ItemCola[]
  guardar(items: ItemCola[]): void
}

export type ResultadoEnvio =
  | { tipo: 'ok'; repetido: boolean; tipo_guardado: string }
  | { tipo: 'red' }
  | { tipo: 'lista_vieja' }
  | { tipo: 'rechazo'; motivo: string }

export type Enviar = (item: ItemCola) => Promise<ResultadoEnvio>
/** Pide la lista actual del lugar (para «lista vieja»). `undefined` = el lugar ya no está; `'red'` = sin señal. */
export type ListaActual = (item: ItemCola) => Promise<LugarConteo | undefined | 'red'>

/** Guarda en la cola. Mismo id: pisa (no duplica). Un completo saca de la cola los parciales SIN mandar de ese lugar. */
export function encolar(alm: AlmacenCola, item: ItemCola): void {
  let items = alm.leer().filter(i => i.id !== item.id)
  if (item.envio.tipo === 'completo') {
    items = items.filter(i => !(i.estado === 'pendiente' && i.envio.tipo === 'parcial' && i.local === item.local
      && i.envio.lugar_id === item.envio.lugar_id && i.fecha_catalogo === item.fecha_catalogo))
  }
  alm.guardar([...items, item])
}

export function descartar(alm: AlmacenCola, id: string): void {
  alm.guardar(alm.leer().filter(i => i.id !== id))
}

export interface ResultadoVaciado { enviados: number; rechazados: number; quedan: number; sinSenal: boolean }

const enCurso = new WeakMap<AlmacenCola, Promise<ResultadoVaciado>>()

/** Manda la cola en orden. Si ya hay un vaciado en curso sobre este almacén, devuelve ese (no manda dos veces). */
export function vaciar(alm: AlmacenCola, enviar: Enviar, lista?: ListaActual): Promise<ResultadoVaciado> {
  const ya = enCurso.get(alm)
  if (ya) return ya
  const p = vaciarUnaVez(alm, enviar, lista).finally(() => enCurso.delete(alm))
  enCurso.set(alm, p)
  return p
}

function actualizar(alm: AlmacenCola, id: string, cambio: (i: ItemCola) => ItemCola | null): void {
  const items: ItemCola[] = []
  for (const i of alm.leer()) {
    if (i.id !== id) { items.push(i); continue }
    const n = cambio(i)
    if (n) items.push(n)
  }
  alm.guardar(items)
}

async function vaciarUnaVez(alm: AlmacenCola, enviar: Enviar, lista?: ListaActual): Promise<ResultadoVaciado> {
  let enviados = 0, rechazados = 0, sinSenal = false
  const ids = alm.leer().filter(i => i.estado === 'pendiente').map(i => i.id)
  for (const id of ids) {
    const item = alm.leer().find(i => i.id === id && i.estado === 'pendiente')
    if (!item) continue
    let r: ResultadoEnvio
    try { r = await enviar(item) } catch { r = { tipo: 'red' } }
    if (r.tipo === 'lista_vieja' && lista) {
      let actual: LugarConteo | undefined | 'red'
      try { actual = await lista(item) } catch { actual = 'red' }
      if (actual === 'red') { r = { tipo: 'red' } } else {
        const ajustado = ajustarALista(item.envio, actual)
        if (!ajustado) {
          r = { tipo: 'rechazo', motivo: 'Ese lugar ya no tiene los productos que contaste: avisá al encargado.' }
        } else {
          const nuevo: ItemCola = { ...item, envio: ajustado, intentos: item.intentos + 1 }
          actualizar(alm, id, () => nuevo)
          try { r = await enviar(nuevo) } catch { r = { tipo: 'red' } }
          if (r.tipo === 'lista_vieja') r = { tipo: 'rechazo', motivo: 'La lista del lugar cambió otra vez: abrí el lugar y volvé a enviar.' }
        }
      }
    } else if (r.tipo === 'lista_vieja') {
      r = { tipo: 'rechazo', motivo: 'Un producto no está en este lugar: actualizá la lista y volvé a enviar.' }
    }
    if (r.tipo === 'ok') { actualizar(alm, id, () => null); enviados++; continue }
    if (r.tipo === 'red') {
      actualizar(alm, id, i => ({ ...i, intentos: i.intentos + 1 }))
      sinSenal = true
      break                                     // en orden: lo que sigue espera
    }
    const motivo = r.motivo
    actualizar(alm, id, i => ({ ...i, estado: 'rechazado', motivo, intentos: i.intentos + 1 }))
    rechazados++
  }
  return { enviados, rechazados, quedan: alm.leer().filter(i => i.estado === 'pendiente').length, sinSenal }
}

/** Clasifica un error de supabase-js en red / lista vieja / rechazo. */
export function clasificarError(e: { code?: string; message?: string; status?: number } | null | undefined): ResultadoEnvio {
  const msg = e?.message ?? ''
  if (!e || (!e.code && (/fetch|network|red|timeout|abort/i.test(msg) || !msg))) return { tipo: 'red' }
  if (e.code === '22023' && /no está en este lugar/i.test(msg)) return { tipo: 'lista_vieja' }
  if (e.code === '42501') return { tipo: 'rechazo', motivo: msg || 'Este aparato no está habilitado: avisá al gerente.' }
  if (/^(08|57|53|PGRST0)/.test(e.code ?? '')) return { tipo: 'red' }
  return { tipo: 'rechazo', motivo: msg || 'La base no aceptó el envío.' }
}

// ── Almacén en localStorage (el aparato) ────────────────────────────────────────────────────────────────────────────
export function almacenLocal(clave: string): AlmacenCola {
  return {
    leer() {
      try {
        const v = globalThis.localStorage?.getItem(clave)
        const a = v ? JSON.parse(v) : []
        return Array.isArray(a) ? a as ItemCola[] : []
      } catch { return [] }
    },
    guardar(items) {
      try { globalThis.localStorage?.setItem(clave, JSON.stringify(items)) } catch { /* sin storage: queda en memoria del intento */ }
    },
  }
}

export function almacenMemoria(inicial: ItemCola[] = []): AlmacenCola & { items: ItemCola[] } {
  const a = { items: [...inicial], leer: () => a.items.map(i => ({ ...i })), guardar: (x: ItemCola[]) => { a.items = x.map(i => ({ ...i })) } }
  return a
}

export const CLAVE_COLA = 'inv.conteo.cola.v1'
