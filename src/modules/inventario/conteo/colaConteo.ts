// Inventario C2 · cola sin señal del conteo (aparato y sesión).
//
// Cada envío se guarda en el aparato ANTES de intentar mandarlo, con su id (uuid que pone el aparato). La base
// trata dos envíos con el mismo id como uno solo (mig 244, `_inv_conteo_guardar`: «repetido»), así que reintentar
// es seguro: dos reenvíos son un solo envío. La cola sale en orden (FIFO): «vale el último» por lugar y fecha, y un
// parcial viejo no puede pisar un completo nuevo del mismo aparato.
//
// Resultado de cada intento:
//   · ok            → sale de la cola. Si el servidor responde «a_confirmar» (mig 247: líneas muy distintas a la vez
//                     pasada que salieron sin confirmar, típico sin señal), el envío YA quedó guardado pero queda en la
//                     cola como «confirmar»: la persona dice «Sí, son N» (`confirmarEnCola`, reenvía con el MISMO id) o
//                     lo deja para el encargado (`dejarParaEncargado`). El aviso nunca se pierde: sin confirmar no ancla.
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
  estado: 'pendiente' | 'rechazado' | 'confirmar'
  motivo?: string
  /** Lo que el servidor pide confirmar (estado «confirmar»). */
  a_confirmar?: AConfirmar[]
  /** Rechazado porque el aparato no estaba habilitado: vuelve a pendiente al habilitarlo de nuevo. */
  por_credencial?: boolean
}

export interface AlmacenCola {
  leer(): ItemCola[]
  guardar(items: ItemCola[]): void
}

/** Línea guardada fuera de banda y sin confirmar, con «la vez pasada» (solo de esas líneas). */
export interface AConfirmar { producto_id: string; cantidad: number; fecha: string | null; vez_pasada: number | null }

/** 267 · línea que la base NO guardó porque ya tenía un dato más nuevo de ese producto (otro aparato o envío). */
export interface Descartada { producto_id: string; nombre: string }

/** 267 · aviso «había un dato más nuevo» de un envío que salió: qué lugar y qué productos no se guardaron. */
export interface AvisoDescarte { id: string; local: string; lugar_id: string; fecha_catalogo: string; productos: Descartada[]
  /** 302 · lo que este envío cambió de la respuesta de otra persona o aparato (número ↔ «no está»). */
  cambiadas?: Cambiada[] }
/** 302 · `antes`: el número que había, o null si el otro había dicho «no está». */
export interface Cambiada { producto_id: string; nombre: string; antes: number | null }

export type ResultadoEnvio =
  | { tipo: 'ok'; repetido: boolean; tipo_guardado: string; a_confirmar?: AConfirmar[]; descartadas?: Descartada[]; cambiadas?: Cambiada[] }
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

/**
 * «Sí, son N» de lo que pidió el servidor: marca confirmadas esas líneas (misma cantidad) y vuelve a pendiente para
 * reenviarse con el MISMO id (la base confirma en el envío ya guardado; no duplica).
 */
export function confirmarEnCola(alm: AlmacenCola, id: string): void {
  actualizar(alm, id, i => {
    if (i.estado !== 'confirmar') return i
    const pedir = new Map((i.a_confirmar ?? []).map(a => [a.producto_id, a.cantidad]))
    const lineas = i.envio.lineas.map(l => (pedir.get(l.producto_id) === l.cantidad ? { ...l, fuera_confirmado: true } : l))
    // 302 · ronda 3: lo que pide confirmar y no está en este envío vino de uno anterior (la base lo conservó al fusionar).
    // Va también, confirmado y con el mismo número: el reenvío (mismo id) solo confirma; si no, el aviso volvía siempre.
    const extra = (i.a_confirmar ?? []).filter(a => Number.isFinite(a.cantidad) && !i.envio.lineas.some(l => l.producto_id === a.producto_id))
      .map(a => ({ producto_id: a.producto_id, cantidad: a.cantidad, cerradas: null, fraccion: null, gramos_confirmado: false, fuera_confirmado: true }))
    return { ...i, envio: { ...i.envio, lineas: [...lineas, ...extra] }, estado: 'pendiente', a_confirmar: undefined }
  })
}

/** «Que lo vea el encargado»: sale del aparato. El envío ya está guardado «a confirmar» en la base (no ancla). */
export function dejarParaEncargado(alm: AlmacenCola, id: string): void {
  actualizar(alm, id, i => (i.estado === 'confirmar' ? null : i))
}

export interface ResultadoVaciado {
  enviados: number; rechazados: number; quedan: number; sinSenal: boolean
  /** 267 · lo que la base no guardó porque tenía algo más nuevo (nunca en silencio: la pantalla lo avisa). */
  descartes: AvisoDescarte[]
}

/** 267 · el envío con el reloj del aparato en el momento de MANDAR (cada intento). No se guarda en la cola. */
export function conReloj(item: ItemCola, ahora: Date): ItemCola {
  return { ...item, envio: { ...item.envio, reloj_aparato: ahora.toISOString() } }
}

/**
 * 267 · Guarda en la cola y confirma que quedó (leyendo de vuelta). Si el aparato no lo pudo guardar (almacenamiento
 * lleno o bloqueado), devuelve false: quien llama NO vacía el borrador (lo tecleado sigue ahí).
 */
export function encolarSeguro(alm: AlmacenCola, item: ItemCola): boolean {
  try { encolar(alm, item) } catch { return false }
  try { return alm.leer().some(i => i.id === item.id) } catch { return false }
}

/** Varios envíos del MISMO lugar (uno por persona), en una sola escritura: entran todos o ninguno. Como `encolar`: con un completo, los
 *  parciales sin mandar de ese lugar sobran (sus respuestas ya vienen acá, cada una con su autor). */
export function encolarJuntos(alm: AlmacenCola, items: readonly ItemCola[]): boolean {
  const cierra = items.find(i => i.envio.tipo === 'completo')
  try {
    alm.guardar([...alm.leer().filter(i => !items.some(x => x.id === i.id)
      && !(cierra && i.estado === 'pendiente' && i.envio.tipo === 'parcial' && i.local === cierra.local && i.envio.lugar_id === cierra.envio.lugar_id && i.fecha_catalogo === cierra.fecha_catalogo)), ...items])
    const hay = new Set(alm.leer().map(i => i.id))
    return items.every(i => hay.has(i.id))
  } catch { return false }
}

const enCurso = new WeakMap<AlmacenCola, Promise<ResultadoVaciado>>()
const otraCorrida = new WeakMap<AlmacenCola, Promise<ResultadoVaciado>>()

/**
 * Manda la cola en orden. Nunca hay dos corridas a la vez sobre el mismo almacén (no se manda dos veces lo mismo):
 * si ya hay una, se encola UNA corrida más que arranca al terminar (así sale lo que se guardó mientras tanto).
 */
export function vaciar(alm: AlmacenCola, enviar: Enviar, lista?: ListaActual, reloj: () => Date = () => new Date()): Promise<ResultadoVaciado> {
  const ya = enCurso.get(alm)
  if (ya) {
    const sig = otraCorrida.get(alm)
    if (sig) return sig
    const p = ya.catch(() => undefined).then(() => { otraCorrida.delete(alm); return vaciar(alm, enviar, lista, reloj) })
    otraCorrida.set(alm, p)
    return p
  }
  const p = vaciarUnaVez(alm, enviar, lista, reloj).finally(() => enCurso.delete(alm))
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

async function vaciarUnaVez(alm: AlmacenCola, enviar: Enviar, lista: ListaActual | undefined, reloj: () => Date): Promise<ResultadoVaciado> {
  let enviados = 0, rechazados = 0, sinSenal = false
  const descartes: AvisoDescarte[] = []
  const ids = alm.leer().filter(i => i.estado === 'pendiente').map(i => i.id)
  for (const id of ids) {
    const item = alm.leer().find(i => i.id === id && i.estado === 'pendiente')
    if (!item) continue
    let r: ResultadoEnvio
    try { r = await enviar(conReloj(item, reloj())) } catch { r = { tipo: 'red' } }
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
          try { r = await enviar(conReloj(nuevo, reloj())) } catch { r = { tipo: 'red' } }
          if (r.tipo === 'lista_vieja') r = { tipo: 'rechazo', motivo: 'La lista del lugar cambió otra vez: abrí el lugar y volvé a enviar.' }
        }
      }
    } else if (r.tipo === 'lista_vieja') {
      r = { tipo: 'rechazo', motivo: 'Un producto no está en este lugar: actualizá la lista y volvé a enviar.' }
    }
    if (r.tipo === 'ok') {
      const cambiadas = r.cambiadas ?? []
      if ((r.descartadas ?? []).length > 0 || cambiadas.length > 0) {
        descartes.push({ id: item.id, local: item.local, lugar_id: item.envio.lugar_id, fecha_catalogo: item.fecha_catalogo, productos: r.descartadas ?? [],
          ...(cambiadas.length > 0 ? { cambiadas } : {}) })
      }
      const pide = r.a_confirmar ?? []
      actualizar(alm, id, i => (pide.length > 0 ? { ...i, estado: 'confirmar', a_confirmar: pide, intentos: i.intentos + 1 } : null))
      enviados++
      continue
    }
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
  return { enviados, rechazados, quedan: alm.leer().filter(i => i.estado === 'pendiente').length, sinSenal, descartes }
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
