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
//   · rechazo       → la base dijo que no (fecha cerrada, lugar dado de baja…): queda VISIBLE con el motivo hasta que
//                     alguien lo descarte. Nunca se borra solo.
//   · credencial    → rechazo porque el APARATO no está habilitado (revocado o vencido). Queda guardado con la marca
//                     `por_credencial`; al habilitar el aparato con un código nuevo vuelve a pendiente y sale solo, con
//                     el mismo id (`reactivarPorCredencial`). Si entonces la base lo rechaza por otra cosa, queda como
//                     cualquier rechazo, con su motivo y «Descartar».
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
  /** Rechazado porque el aparato no estaba habilitado: vuelve a pendiente al habilitarlo de nuevo. */
  por_credencial?: boolean
}

export interface AlmacenCola {
  leer(): ItemCola[]
  guardar(items: ItemCola[]): void
}

export type ResultadoEnvio =
  | { tipo: 'ok'; repetido: boolean; tipo_guardado: string }
  | { tipo: 'red' }
  | { tipo: 'lista_vieja' }
  | { tipo: 'rechazo'; motivo: string; credencial?: boolean }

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
const otraCorrida = new WeakMap<AlmacenCola, Promise<ResultadoVaciado>>()

/**
 * Manda la cola en orden. Nunca hay dos corridas a la vez sobre el mismo almacén (no se manda dos veces lo mismo):
 * si ya hay una, se encola UNA corrida más que arranca al terminar (así sale lo que se guardó mientras tanto).
 */
export function vaciar(alm: AlmacenCola, enviar: Enviar, lista?: ListaActual): Promise<ResultadoVaciado> {
  const ya = enCurso.get(alm)
  if (ya) {
    const sig = otraCorrida.get(alm)
    if (sig) return sig
    const p = ya.catch(() => undefined).then(() => { otraCorrida.delete(alm); return vaciar(alm, enviar, lista) })
    otraCorrida.set(alm, p)
    return p
  }
  const p = vaciarUnaVez(alm, enviar, lista).finally(() => enCurso.delete(alm))
  enCurso.set(alm, p)
  return p
}

/** El aparato se volvió a habilitar: lo rechazado por credencial vuelve a pendiente (mismo id). Devuelve cuántos. */
export function reactivarPorCredencial(alm: AlmacenCola): number {
  let n = 0
  alm.guardar(alm.leer().map(i => {
    if (i.estado !== 'rechazado' || !i.por_credencial) return i
    n++
    return { ...i, estado: 'pendiente' as const, motivo: undefined, por_credencial: undefined }
  }))
  return n
}

export const TEXTO_POR_CREDENCIAL =
  'Este aparato no está habilitado. Quedó guardado: cuando el gerente lo vuelva a habilitar con un código nuevo, sale solo, sin perder lo tecleado.'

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
    const motivo = r.credencial ? TEXTO_POR_CREDENCIAL : r.motivo
    const porCredencial = r.credencial === true
    actualizar(alm, id, i => ({ ...i, estado: 'rechazado', motivo, por_credencial: porCredencial || undefined, intentos: i.intentos + 1 }))
    rechazados++
  }
  return { enviados, rechazados, quedan: alm.leer().filter(i => i.estado === 'pendiente').length, sinSenal }
}

/** Clasifica un error de supabase-js en red / lista vieja / rechazo. */
export function clasificarError(e: { code?: string; message?: string; status?: number } | null | undefined): ResultadoEnvio {
  const msg = e?.message ?? ''
  if (!e || (!e.code && (/fetch|network|red|timeout|abort/i.test(msg) || !msg))) return { tipo: 'red' }
  if (e.code === '22023' && /no está en este lugar/i.test(msg)) return { tipo: 'lista_vieja' }
  if (e.code === '42501') {
    return { tipo: 'rechazo', motivo: msg || 'Este aparato no está habilitado: avisá al gerente.', credencial: /aparato no está habilitado:/i.test(msg) }
  }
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
