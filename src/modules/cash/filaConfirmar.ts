/**
 * E15a (22-dic): los «Confirmar» de Caja → Pendientes van EN FILA, de a uno, y el cruce se relee UNA vez, cuando la fila se
 * vacía. Motivo: cada confirmación rehace la conciliación en la base (0,7 a 1,4 s sola); 12 toques en 12 segundos, todas
 * juntas, tardaron 15 a 22 s y 8 fallaron por tiempo.
 *
 * Vive en el módulo y no en la pantalla: si se colapsa el proveedor o se sale de Pendientes con la fila a medias, lo que la
 * persona ya tocó se termina igual, y al volver cada botón sigue diciendo cómo va. Si cambia el usuario, lo que esperaba se
 * descarta (`olvidarFilaConfirmar`, desde useAuth): nada queda confirmado a nombre de otro. Sin dependencias a propósito.
 */
export type EstadoFila = { paso: 'espera' | 'confirmando' | 'hecha' } | { paso: 'error'; texto: string }
type Tarea = () => Promise<{ ok: true } | { ok: false; error: string }>
/** Relee el cruce. `conservar`: si falla, dejar lo que se ve. Devuelve si trajo datos nuevos. */
type Releer = (conservar: boolean) => Promise<boolean>

/** La base corta a los 8 s. Si en este tiempo no volvió nada (red colgada), la fila sigue con el próximo. */
export const TOPE_MS = 30_000
export const SIN_RESPUESTA = 'No hubo respuesta. Fijate si quedó unido antes de probar de nuevo.'
const NO_SE_PUDO = 'No se pudo confirmar. Probá de nuevo.'

let estados: ReadonlyMap<string, EstadoFila> = new Map()
let cola: { id: string; tarea: Tarea }[] = []
let corriendo = false
let turno = 0                                   // sube al olvidar: lo que vuelve de un turno anterior no toca nada
let sucia: 'no' | 'confirmo' | 'otra' = 'no'    // qué pide la próxima relectura
let releer: Releer | null = null
const oyentes = new Set<() => void>()

const poner = (nuevos: ReadonlyMap<string, EstadoFila>) => { estados = nuevos; oyentes.forEach(f => f()) }
const marcar = (id: string, e: EstadoFila) => poner(new Map(estados).set(id, e))
const quitarHechas = () => poner(new Map([...estados].filter(([, e]) => e.paso !== 'hecha')))

async function conTope(tarea: Tarea): Promise<{ ok: true } | { ok: false; error: string }> {
  let reloj: ReturnType<typeof setTimeout> | undefined
  const tope = new Promise<{ ok: false; error: string }>(r => { reloj = setTimeout(() => r({ ok: false, error: SIN_RESPUESTA }), TOPE_MS) })
  try {
    return await Promise.race([tarea(), tope])
  } catch {
    return { ok: false, error: NO_SE_PUDO }
  } finally {
    clearTimeout(reloj)
  }
}

async function correr(): Promise<void> {
  if (corriendo) return
  corriendo = true
  const t = turno
  while (cola.length > 0 || sucia !== 'no') {
    const sig = cola.shift()
    if (sig) {
      marcar(sig.id, { paso: 'confirmando' })
      const r = await conTope(sig.tarea)
      if (t !== turno) return
      marcar(sig.id, r.ok ? { paso: 'hecha' } : { paso: 'error', texto: r.error })
      // sin respuesta, pudo haber quedado unido: también se relee
      if ((r.ok || r.error === SIN_RESPUESTA) && sucia === 'no') sucia = 'confirmo'
      continue
    }
    // Fila vacía: una sola relectura. Lo que se toque mientras tanto espera a que termine.
    const conservar = sucia === 'confirmo'
    sucia = 'no'
    // sin pantalla montada no se relee: al volver a entrar, la pantalla lee sola
    const alDia = releer ? await releer(conservar).catch(() => false) : true
    if (t !== turno) return
    // si no se pudo releer, la fila sigue diciendo «✓ Confirmada» (no vuelve a ofrecer el botón)
    if (alDia) quitarHechas()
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
  sucia = 'otra'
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
  sucia = 'no'
  poner(new Map())
}
