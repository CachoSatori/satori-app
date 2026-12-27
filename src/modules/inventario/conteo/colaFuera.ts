// Mig 326 · la cola de «Comida del personal y cortesías». Las garantías de la del conteo (colaConteo): se guarda ANTES de mandar, sale en orden y
// reintentar no duplica (un id, una anotación). Va aparte: no puede trabar un conteo ni un cierre. Una por local.
//
// Anular algo que todavía no salió: si nunca se intentó mandar, se saca y listo. Si ya se intentó, la respuesta pudo perderse y no se sabe si llegó:
// se manda de nuevo (el mismo id es la misma fila) y enseguida se anula. Así siempre termina en una sola fila, anulada.
import type { Area } from './conteoLogica'
// Anular una corrección («Es de anoche») que no salió: la original puede estar en la base. Se saca la corrección y se pide anular la original.
import type { Cosa, DatosFuera, Motivo, PorQue } from './fueraLogica'

export interface ItemFuera extends Cosa {
  id: string; area: Area; empleado: string | null; motivo: Motivo | 'sin_comida'; cantidad: number; porQue: PorQue | null; nota: string | null
  /** La cortesía genérica del PoS que detalla. */
  factura: string | null; codigo: string | null
  /** Solo gerencia. */
  dia: string | null
  /** Es del turno de la noche anterior a `anotada_en`. */
  anoche?: boolean
  /** La anotación que esta reemplaza: la base la anula en la misma operación. */
  corrige?: string
  /** Reloj del aparato al anotar. */
  anotada_en: string
  intentos: number
  rechazo?: string
  /** Rechazada porque la tablet no estaba habilitada: sale sola al habilitarla. */
  porCredencial?: true
  anular?: true
  /** No es una anotación: solo pide anular la `id`, que ya está en la base. */
  soloAnular?: true
}
export interface AlmacenFuera { leer(): ItemFuera[]; guardar(x: ItemFuera[]): void }
export type ResultadoFuera = { tipo: 'ok' } | { tipo: 'red' } | { tipo: 'rechazo'; motivo: string; credencial?: boolean }
export interface MandarFuera { anotar(x: ItemFuera, reloj: Date): Promise<ResultadoFuera>; anular(area: Area, empleado: string | null, id: string): Promise<ResultadoFuera> }

export const claveFuera = (local: string) => `inv.fuera.cola.v1:${local}`
export function almacenFuera(local: string): AlmacenFuera {
  return {
    leer() { try { const v: unknown = JSON.parse(globalThis.localStorage?.getItem(claveFuera(local)) ?? 'null'); return Array.isArray(v) ? v as ItemFuera[] : [] } catch { return [] } },
    guardar(x) { try { if (x.length > 0) globalThis.localStorage?.setItem(claveFuera(local), JSON.stringify(x)); else globalThis.localStorage?.removeItem(claveFuera(local)) } catch { /* `encolar` lo nota leyendo de vuelta */ } },
  }
}
/** Gerencia: vive lo que vive la pantalla (otra persona puede entrar después en la misma computadora). */
export function almacenMemoria(): AlmacenFuera { let xs: ItemFuera[] = []; return { leer: () => xs, guardar: x => { xs = x } } }

/** Guarda y confirma leyendo de vuelta. false: el aparato no pudo; quien llama no borra lo que se eligió. */
export function encolar(alm: AlmacenFuera, x: ItemFuera): boolean {
  alm.guardar([...alm.leer().filter(y => y.id !== x.id), x])
  return alm.leer().some(y => y.id === x.id)
}
const cambiar = (alm: AlmacenFuera, id: string, f: (x: ItemFuera) => ItemFuera | null) => alm.guardar(alm.leer().flatMap(x => { if (x.id !== id) return [x]; const y = f(x); return y ? [y] : [] }))
/** Sacar una corrección no alcanza: lo que se quiere anulado es también la original. Si sigue en la cola, se anula ahí; si no, se le pide a la base. */
function sacar(alm: AlmacenFuera, x: ItemFuera): void {
  if (!x.corrige) { cambiar(alm, x.id, () => null); return }
  const original: ItemFuera = { ...x, id: x.corrige, corrige: undefined, anoche: false, anular: true, soloAnular: true, intentos: 0, rechazo: undefined, porCredencial: undefined }
  if (alm.leer().some(y => y.id === x.corrige)) { cambiar(alm, x.id, () => null); anularEnCola(alm, x.corrige) } else cambiar(alm, x.id, () => original)
}
/** true: estaba en la cola (se sacó, o queda para anular apenas haya señal). false: ya salió; hay que anularla en la base. */
export function anularEnCola(alm: AlmacenFuera, id: string): boolean {
  const x = alm.leer().find(y => y.id === id)
  if (!x) return false
  if (x.intentos === 0 && !x.soloAnular) sacar(alm, x)
  else cambiar(alm, id, y => ({ ...y, anular: true, rechazo: undefined, porCredencial: undefined }))
  return true
}
/** Cambiar el turno de algo que nunca se intentó mandar: es la misma anotación. false: ya salió, o no se sabe; se corrige con otra que la reemplaza. */
export function cambiarTurno(alm: AlmacenFuera, id: string, anoche: boolean): boolean {
  if (alm.leer().find(y => y.id === id)?.intentos !== 0) return false
  cambiar(alm, id, y => ({ ...y, anoche }))
  return true
}
export const reintentar = (alm: AlmacenFuera, id: string) => cambiar(alm, id, x => ({ ...x, rechazo: undefined, porCredencial: undefined }))
export const descartar = (alm: AlmacenFuera, id: string) => cambiar(alm, id, () => null)
/** Al habilitar de nuevo la tablet: lo que esperaba por eso vuelve a salir. */
export function reactivarFuera(alm: AlmacenFuera): void { if (alm.leer().some(x => x.porCredencial)) alm.guardar(alm.leer().map(x => (x.porCredencial ? { ...x, porCredencial: undefined, rechazo: undefined } : x))) }

/** Manda lo pendiente, en orden. Sin señal se frena y queda todo. Quien llama cuida que no haya dos corridas a la vez. */
export async function mandarFuera(alm: AlmacenFuera, m: MandarFuera, reloj: () => Date = () => new Date()): Promise<{ salieron: ItemFuera[]; sinSenal: boolean }> {
  const salieron: ItemFuera[] = []
  const vistas = new Set<string>()
  for (;;) {                                                                // se mira de nuevo cada vez: pudieron anularla, descartarla o agregar otra mientras salían las de antes
    const id = alm.leer().find(y => !y.rechazo && !vistas.has(y.id))?.id
    if (id === undefined) return { salieron, sinSenal: false }
    vistas.add(id)
    cambiar(alm, id, y => ({ ...y, intentos: y.intentos + 1 }))             // antes de mandar: si la app se cierra en el medio, ya no se sabe si llegó
    const x = alm.leer().find(y => y.id === id)!
    let r: ResultadoFuera = { tipo: 'ok' }
    if (!x.soloAnular) try { r = await m.anotar(x, reloj()) } catch { r = { tipo: 'red' } }
    if (r.tipo === 'red') return { salieron, sinSenal: true }
    if (r.tipo === 'rechazo') {
      const { motivo, credencial } = r
      const y = alm.leer().find(z => z.id === id)
      if (y?.anular && !credencial) sacar(alm, y)                           // no entró y no la querían: no queda nada; si corregía a otra, falta anular esa
      else cambiar(alm, id, z => ({ ...z, rechazo: motivo, porCredencial: credencial || undefined }))
      continue
    }
    if (alm.leer().find(y => y.id === id)?.anular) {                        // también si la anularon mientras salía
      let z: ResultadoFuera
      try { z = await m.anular(x.area, x.empleado, id) } catch { z = { tipo: 'red' } }
      if (z.tipo === 'red') return { salieron, sinSenal: true }
      if (z.tipo === 'rechazo') { const { motivo, credencial } = z; cambiar(alm, id, y => ({ ...y, rechazo: motivo, porCredencial: credencial || undefined })); continue }
    }
    cambiar(alm, id, () => null)
    salieron.push(x)
  }
}

// ── Lo último que se leyó, para anotar sin señal: nombres de fichas y productos del área, nunca plata ──
const claveLeido = (local: string, area: Area) => `inv.fuera.leido.v1:${local}:${area}`
export function leerLeido(local: string, area: Area): DatosFuera | null { try { const v = JSON.parse(globalThis.localStorage?.getItem(claveLeido(local, area)) ?? 'null') as DatosFuera | null; return v && Array.isArray(v.jefes) && Array.isArray(v.listas?.anotado) ? v : null } catch { return null } }
/** Se guarda lo ya filtrado (nunca la respuesta cruda). El desfase del reloj, no: era de ese momento. */
export function guardarLeido(local: string, area: Area, d: DatosFuera): void { try { globalThis.localStorage?.setItem(claveLeido(local, area), JSON.stringify({ ...d, desfase: 0 })) } catch { /* solo se pierde poder abrir sin señal */ } }
/** Aparato revocado: se borran las fichas guardadas para leer (§3.6). Lo anotado sin mandar no se borra. */
export function borrarLeido(local: string): void { for (const area of ['barra', 'cocina'] as const) try { globalThis.localStorage?.removeItem(claveLeido(local, area)) } catch { /* nada */ } }
