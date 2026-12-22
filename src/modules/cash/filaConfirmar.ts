/**
 * E15a (22-dic): los «Confirmar» de Caja → Pendientes van EN FILA, de a uno, y el cruce se relee UNA vez, cuando la fila se
 * vacía. Motivo: cada confirmación rehace la conciliación en la base (0,7 a 1,4 s sola); 12 toques en 12 segundos, todas
 * juntas, tardaron 15 a 22 s y 8 fallaron por tiempo.
 *
 * Vive en el módulo y no en la pantalla: si se colapsa el proveedor o se sale de Pendientes con la fila a medias, lo que la
 * persona ya tocó se termina igual, y al volver cada botón sigue diciendo cómo va. Si cambia el usuario, lo que esperaba se
 * descarta (`olvidarFilaConfirmar`, desde useAuth): nada queda confirmado a nombre de otro. Sin dependencias a propósito.
 */
/** `dudosa`: falló, pero pudo haber quedado unida. La relectura decide: si está unida, listo; si no, muestra el error. */
export type EstadoFila = { paso: 'espera' | 'confirmando' | 'hecha' } | { paso: 'dudosa' | 'error'; texto: string }
type Respuesta = { ok: true } | { ok: false; error: string; dudoso?: boolean }
type Tarea = () => Promise<Respuesta>
/** Relee el cruce y devuelve los pagos que quedaron unidos a su factura; null si no se pudo (la pantalla deja lo que se veía). */
type Releer = () => Promise<ReadonlySet<string> | null>

/** La base corta a los 8 s. Si en este tiempo no volvió nada (red colgada), la fila sigue: vale para confirmar y para releer. */
export const TOPE_MS = 30_000
export const SIN_RESPUESTA = 'No hubo respuesta. Fijate si quedó unido antes de probar de nuevo.'
const NO_SE_PUDO = 'No se pudo confirmar. Probá de nuevo.'

let estados: ReadonlyMap<string, EstadoFila> = new Map()
let cola: { id: string; tarea: Tarea }[] = []
let corriendo = false
let turno = 0                                   // sube al olvidar: lo que vuelve de un turno anterior no toca nada
let sucia = false                               // hay que releer cuando la fila se vacíe
let releer: Releer | null = null
const oyentes = new Set<() => void>()

const poner = (nuevos: ReadonlyMap<string, EstadoFila>) => { estados = nuevos; oyentes.forEach(f => f()) }
const marcar = (id: string, e: EstadoFila) => poner(new Map(estados).set(id, e))
const quitarHechas = () => poner(new Map([...estados].filter(([, e]) => e.paso !== 'hecha')))
/** Después de releer: lo unido sale de la fila; lo dudoso que no quedó unido pasa a error. Sin datos nuevos, lo hecho sigue hecho. */
const resolver = (unidos: ReadonlySet<string> | null) => poner(new Map([...estados].flatMap(([id, e]): [string, EstadoFila][] => {
  if (unidos && (unidos.has(id) || e.paso === 'hecha') && e.paso !== 'espera') return []
  return [[id, e.paso === 'dudosa' ? { paso: 'error', texto: e.texto } : e]]
})))

async function conTope<T>(hacer: () => Promise<T>, siVence: T, siFalla: T): Promise<T> {
  let reloj: ReturnType<typeof setTimeout> | undefined
  const tope = new Promise<T>(r => { reloj = setTimeout(() => r(siVence), TOPE_MS) })
  try {
    return await Promise.race([hacer(), tope])
  } catch {
    return siFalla
  } finally {
    clearTimeout(reloj)
  }
}

async function correr(): Promise<void> {
  if (corriendo) return
  corriendo = true
  const t = turno
  while (cola.length > 0 || sucia) {
    const sig = cola.shift()
    if (sig) {
      marcar(sig.id, { paso: 'confirmando' })
      const r = await conTope<Respuesta>(sig.tarea, { ok: false, error: SIN_RESPUESTA, dudoso: true }, { ok: false, error: NO_SE_PUDO, dudoso: true })
      if (t !== turno) return
      marcar(sig.id, r.ok ? { paso: 'hecha' } : { paso: r.dudoso ? 'dudosa' : 'error', texto: r.error })
      if (r.ok || r.dudoso) sucia = true
      continue
    }
    // Fila vacía: una sola relectura. Lo que se toque mientras tanto espera a que termine (o a que venza el tope).
    sucia = false
    // sin pantalla montada no se relee: al volver a entrar, la pantalla lee sola
    const unidos = releer ? await conTope(releer, null, null) : new Set<string>()
    if (t !== turno) return
    resolver(unidos)
  }
  corriendo = false
}

/** Pone una confirmación en la fila. Si ese pago ya está esperando, en curso o confirmado, no hace nada. */
export function encolarConfirmacion(id: string, tarea: Tarea): void {
  const e = estados.get(id)
  if (e && e.paso !== 'error') return
  marcar(id, { paso: 'espera' })
  cola.push({ id, tarea })
  void correr()
}

/** Releer por otro motivo (rechazar, «No es esta factura»): también espera a la fila, y se junta con la relectura del final. */
export function pedirRelectura(): void {
  if (!releer) return
  sucia = true
  void correr()
}

/** La pantalla que se abre dice cómo releer. Devuelve cómo soltarla. */
export function registrarRelectura(f: Releer): () => void {
  releer = f
  if (!corriendo) quitarHechas()   // la pantalla recién abierta lee de cero
  return () => { if (releer === f) releer = null }
}

export const suscribirFila = (f: () => void) => { oyentes.add(f); return () => { oyentes.delete(f) } }
export const estadoDeFila = (id: string): EstadoFila | undefined => estados.get(id)

/** Cambió el usuario (useAuth): lo que esperaba no se manda. La llamada que ya salió, salió con el usuario anterior. */
export function olvidarFilaConfirmar(): void {
  turno++
  cola = []
  corriendo = false
  sucia = false
  poner(new Map())
}
