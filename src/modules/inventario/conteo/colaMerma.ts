// 316 · la cola de mermas de la tablet. Las mismas garantías que la del conteo (colaConteo): se guarda ANTES de mandar, sale en orden, y reintentar no
// duplica (un id, una merma). Va aparte: una merma no es de un lugar, y no puede trabar un conteo ni un cierre. Una por local: si habilitan la tablet
// para otro local, lo que quedó espera y no sale para el que no es.
//
// «Deshacer»: cada merma espera ESPERA_MS antes de salir. Si no se intentó mandar, se saca y nunca llegó a la base. Si ya se intentó (la respuesta pudo
// perderse), no se sabe: queda «por deshacer» y, con señal, primero se pregunta por ella anulándola. Si estaba, se anula; si no estaba, nunca llegó y se
// saca. No se manda de nuevo: al otro día entraría y ya no la podría anular quien la anotó. Si la base no la deja anular, se dice que quedó anotada.
import type { Area } from './conteoLogica'
import type { FilaMerma, Motivo, MotivoAnular } from './mermaLogica'

export interface ItemMerma {
  id: string; area: Area; empleado: string; producto: string; nombre: string
  /** Lo tecleado; con `enKilos`, en kilos. `cantidad`: en la unidad de conteo, para mostrar. */
  tecleado: number; enKilos: boolean; cantidad: number; unidad: string
  motivo: Motivo; nota: string | null
  /** Reloj de la tablet al anotar. */
  anotada_en: string
  intentos: number
  /** La base no la aceptó: queda a la vista con el motivo hasta que alguien la mande de nuevo o la descarte. */
  rechazo?: string
  /** Rechazada porque la tablet no estaba habilitada: sale sola al habilitarla. */
  porCredencial?: true
  /** Cuándo se intentó mandar por última vez (reloj de la tablet). */
  intento_en?: string
  /** Tocaron «Deshacer» cuando ya se había intentado mandar: falta saber si llegó, y anularla. Con `rechazo`: llegó y no se pudo anular. */
  deshecha?: true
}
export interface AlmacenMermas { leer(): ItemMerma[]; guardar(x: ItemMerma[]): void }
export type Fallo = { tipo: 'red' } | { tipo: 'rechazo'; motivo: string; credencial?: boolean }
export type ResultadoMerma = { tipo: 'ok'; cantidad: number; momento: string } | Fallo
/** `no_esta`: la base no tiene esa merma en este local y área. */
export type ResultadoAnular = { tipo: 'ok' } | { tipo: 'no_esta' } | Fallo
export interface MandarMermas {
  anotar(x: ItemMerma, reloj: Date): Promise<ResultadoMerma>
  anular(area: Area, empleado: string, id: string, motivo: MotivoAnular): Promise<ResultadoAnular>
}
export const ESPERA_MS = 8000
/** Un envío que se dio por perdido todavía puede llegar en estos segundos: antes, «no está» no alcanza para sacarla. */
export const EN_VIAJE_MS = 60_000

export const claveMermas = (local: string) => `inv.merma.cola.v1:${local}`
export function almacenMermas(local: string): AlmacenMermas {
  return {
    leer() { try { const v: unknown = JSON.parse(globalThis.localStorage?.getItem(claveMermas(local)) ?? 'null'); return Array.isArray(v) ? v as ItemMerma[] : [] } catch { return [] } },
    guardar(x) { try { if (x.length > 0) globalThis.localStorage?.setItem(claveMermas(local), JSON.stringify(x)); else globalThis.localStorage?.removeItem(claveMermas(local)) } catch { /* `encolarMerma` lo nota leyendo de vuelta */ } },
  }
}
/** Guarda y confirma leyendo de vuelta. false: la tablet no pudo; quien llama no borra lo tecleado. */
export function encolarMerma(alm: AlmacenMermas, x: ItemMerma): boolean {
  alm.guardar([...alm.leer().filter(y => y.id !== x.id), x])
  return alm.leer().some(y => y.id === x.id)
}
const cambiar = (alm: AlmacenMermas, id: string, f: (x: ItemMerma) => ItemMerma | null) => alm.guardar(alm.leer().flatMap(x => { if (x.id !== id) return [x]; const y = f(x); return y ? [y] : [] }))

/** «Deshacer»: 'sacada' = nunca salió. 'anular' = se intentó mandar y no se sabe si llegó: queda por deshacer. 'tarde' = ya no está en la cola (salió). */
export function deshacerMerma(alm: AlmacenMermas, id: string): 'sacada' | 'anular' | 'tarde' {
  const x = alm.leer().find(y => y.id === id)
  if (!x) return 'tarde'
  if (x.intentos === 0) { cambiar(alm, id, () => null); return 'sacada' }
  cambiar(alm, id, y => ({ ...y, deshecha: true, rechazo: undefined }))
  return 'anular'
}
export const reintentarMerma = (alm: AlmacenMermas, id: string) => cambiar(alm, id, x => ({ ...x, rechazo: undefined, porCredencial: undefined }))
export const descartarMerma = (alm: AlmacenMermas, id: string) => cambiar(alm, id, () => null)
export function reactivarMermas(alm: AlmacenMermas): void { if (alm.leer().some(x => x.porCredencial)) alm.guardar(alm.leer().map(x => (x.porCredencial ? { ...x, porCredencial: undefined, rechazo: undefined } : x))) }

/** ¿Todavía está en los segundos de «Deshacer»? Un reloj que saltó para atrás no la frena para siempre. */
export const enEspera = (x: ItemMerma, ahora: number): boolean => { const d = ahora - Date.parse(x.anotada_en); return x.intentos === 0 && d >= 0 && d < ESPERA_MS }

export interface Salieron { filas: ItemMermaEnviada[]; sinSenal: boolean }
export interface ItemMermaEnviada { item: ItemMerma; cantidad: number; momento: string; anulada: boolean }
/** Manda lo pendiente, en orden. Sin señal se frena y queda todo. Quien llama cuida que no haya dos corridas a la vez. */
export async function mandarMermas(alm: AlmacenMermas, m: MandarMermas, reloj: () => Date = () => new Date()): Promise<Salieron> {
  const filas: ItemMermaEnviada[] = []
  for (const { id } of alm.leer().filter(x => !x.rechazo && !enEspera(x, reloj().getTime()))) {
    const x = alm.leer().find(y => y.id === id)
    if (!x || x.rechazo) continue                              // la deshicieron o la descartaron mientras salían las de antes
    let llego = { cantidad: x.cantidad, momento: x.anotada_en }
    if (!x.deshecha) {
      const en = reloj().toISOString()
      cambiar(alm, id, y => ({ ...y, intentos: y.intentos + 1, intento_en: en }))   // antes de mandar: si la app se cierra en el medio, ya no se sabe si llegó
      let r: ResultadoMerma
      try { r = await m.anotar(x, reloj()) } catch { r = { tipo: 'red' } }
      if (r.tipo === 'red') return { filas, sinSenal: true }
      if (r.tipo === 'rechazo') {
        const { motivo, credencial } = r
        cambiar(alm, id, y => (y.deshecha && !credencial ? null : { ...y, rechazo: motivo, porCredencial: credencial || undefined }))   // deshecha y no aceptada: no hay nada que anular
        continue
      }
      llego = r
    }
    const deshecha = alm.leer().find(y => y.id === id)?.deshecha === true      // también si la deshicieron mientras salía
    if (deshecha) {
      let z: ResultadoAnular
      try { z = await m.anular(x.area, x.empleado, id, 'deshecha') } catch { z = { tipo: 'red' } }
      if (z.tipo === 'red') return { filas, sinSenal: true }
      if (z.tipo === 'no_esta') {
        const hace = reloj().getTime() - Date.parse(x.intento_en ?? x.anotada_en)
        if (hace < 0 || hace >= EN_VIAJE_MS) cambiar(alm, id, () => null)       // nunca llegó; si es de recién, se vuelve a preguntar
        continue
      }
      if (z.tipo === 'rechazo') { const { motivo, credencial } = z; cambiar(alm, id, y => ({ ...y, rechazo: motivo, porCredencial: credencial || undefined })); continue }
    }
    cambiar(alm, id, () => null)
    filas.push({ item: x, ...llego, anulada: deshecha })
  }
  return { filas, sinSenal: false }
}
/** Lo que la tablet tiene sin resolver, para decirlo en el inicio. En los segundos de «Deshacer» no se cuenta. */
export function sinResolver(cola: readonly ItemMerma[], sinSenal: boolean) {
  const cuenta = (f: (x: ItemMerma) => boolean) => cola.filter(f).length
  return {
    noGuardadas: cuenta(x => !!x.rechazo && !x.porCredencial && !x.deshecha),
    noDeshechas: cuenta(x => !!x.rechazo && !x.porCredencial && !!x.deshecha),
    porHabilitar: cuenta(x => !!x.porCredencial),
    porMandar: cuenta(x => !x.rechazo && !x.deshecha && (x.intentos > 0 || sinSenal)),
    porDeshacer: cuenta(x => !x.rechazo && !!x.deshecha),
  }
}

// ── Lo que se guarda para verlo sin señal: «lo de siempre» y lo que ESTA tablet anotó hoy ──
export interface GuardadoHoy { hoy: string; siempre: string[]; mias: FilaMerma[] }
const claveHoy = (local: string, area: Area) => `inv.merma.hoy.v1:${local}:${area}`
export function leerHoy(local: string, area: Area): GuardadoHoy | null {
  try { const v = JSON.parse(globalThis.localStorage?.getItem(claveHoy(local, area)) ?? 'null') as GuardadoHoy | null; return v && Array.isArray(v.siempre) && Array.isArray(v.mias) ? v : null } catch { return null }
}
export function guardarHoy(local: string, area: Area, g: GuardadoHoy): void { try { globalThis.localStorage?.setItem(claveHoy(local, area), JSON.stringify(g)) } catch { /* solo se pierde el atajo */ } }
