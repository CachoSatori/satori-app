// Editar un pago a proveedor YA guardado = reemplazo (hallazgo 252).
//
// Antes: se borraba el movimiento viejo (delete_movement_cascade) y DESPUÉS se creaba el nuevo. Si el alta fallaba,
// el pago quedaba solo como borrador en memoria: al recargar desaparecía y Caja Proveedores quedaba corrida.
//
// Ahora el orden es el inverso y nunca hay un hueco:
//   1. Se crea el nuevo con un id fijado por el cliente (id = client_op_id, UNIQUE en la base, mig 021). Un
//      reintento del MISMO cambio reusa ese id: si el primer intento sí entró, la base rebota el duplicado y se toma
//      como hecho; nunca hay un segundo alta.
//   2. Solo con el nuevo confirmado en la base se borra el viejo (misma RPC, nota y credenciales de siempre).
//   3. Si el nuevo quedó en la cola (sin señal) o el borrado falló, los dos existen un rato. El par {viejo, nuevo}
//      se anota en el aparato (localStorage, por turno) y, mientras el nuevo esté a la vista, el viejo NO se cuenta
//      (`aplicarReemplazos`). La pantalla avisa y ofrece «Terminar el cambio»; el cierre de la Caja Diaria se frena
//      hasta terminarlo.
//   4. Ronda 2 (Menor 1 del verificador): la MISMA regla vale para todo Caja, no solo para la Caja Diaria. CashModule
//      (Movimientos, Proveedores, Pendientes, Resumen) y el Cierre del día leen las anotaciones de TODOS los turnos
//      del aparato (`leerTodosLosReemplazos`) y pasan sus movimientos por `aplicarReemplazos`. El Cierre del día
//      frena la Noche (Fase 2) mientras haya un cambio abierto (MSG_FASE2_CON_REEMPLAZO).
//   5. Ronda 2 (Menor 3): un cambio usa UN id toda su vida, aunque entre intentos cambie el monto. Si el alta rebota
//      por duplicado, se relee la fila por id y se compara con lo tecleado AHORA (`coincidePago`): igual → hecho y se
//      borra el viejo; distinto (el primer intento entró con otros datos) o sin poder releer → NO se borra el viejo,
//      el par se anota (se cuenta una vez) y se avisa con el monto que quedó (estado `distinto`). Un id nuevo nunca
//      se usa: si el primer intento llegara tarde a la base, habría tres pagos.
//
//   6. Mig 200 (de raíz): si la base tiene `reemplazar_pago_caja`, el cambio entero (alta + borrado) es UNA
//      transacción de la base (`atomico`): o quedan las dos cosas o ninguna, y ya no queda nada a medias que anotar.
//      Mismo id del cliente: un reintento devuelve lo mismo. Si la función no está (prod antes del pase), sin red,
//      con la cola pendiente, o la respuesta se pierde (timeout), se sigue por el camino de 1–5, que con el mismo id
//      tampoco duplica. Los errores de la base que dicen «no» (permiso, local, monto, el viejo ya no está) no caen al
//      camino viejo: se devuelven como `sin_cambios` (nada cambió).
//
//   7. Mig 202 · Mn2 del verificador del #373: si el id del cliente choca con un movimiento de OTRO local, la base
//      contesta 42501 «Ese id ya lo usa un movimiento de otro local» y no toca nada (el viejo sigue). Reintentar con
//      el mismo id fallaría siempre, así que vuelve `sin_cambios` con `idOcupado`: quien llama avisa y prepara un id
//      NUEVO para el próximo intento. No duplica: la fila con ese id es de otro local, así que ningún intento nuestro
//      entró con él (el id es único en la base).
//
//   8. Mig 241 (resto del hallazgo 377): en el camino de 1–5, `borrarViejo` (y «Terminar el cambio») ya no es la cascada
//      sola: es `terminarReemplazoPago` (viejo, NUEVO), que en UNA transacción comprueba que el nuevo es el reemplazo,
//      pasa las fotos de la Bandeja del viejo al nuevo (como el F0 de la 238) y borra el viejo con la cascada. Si la
//      función no está en la base, el borrado de siempre.
//
// Sin React ni Supabase: se prueba con dependencias falsas (reemplazoPago.test.ts).

import type { CashMovement } from '../../shared/types/database'

export const NOTA_REEMPLAZO = 'Reemplazo por edición de pago a proveedor'

/** Par viejo → nuevo de un cambio de pago que todavía no terminó (el viejo sigue en la base). */
export interface ReemplazoPendiente {
  viejo: string   // id del movimiento que se reemplaza
  nuevo: string   // id (= client_op_id) del movimiento que lo reemplaza
  at:    number   // ms; para podar anotaciones viejas
}

export type ResultadoReemplazo =
  /** Nuevo en la base y viejo borrado. `nuevo` es null si el alta rebotó por duplicado (ya estaba): recargar. */
  | { estado: 'listo'; nuevo: CashMovement | null }
  /** El alta falló: no se tocó nada. El viejo sigue y cuenta. Reintentar con el MISMO id. */
  | { estado: 'sin_cambios'; error: string; sinViejo?: boolean; idOcupado?: boolean; saldoFavor?: boolean; yaResuelto?: boolean }
  /** El nuevo existe (en la base o en la cola) y el viejo todavía no se borró. `error` null = en cola sin señal.
   *  `suelto` (mig 317) = no hay cambio que terminar: al viejo ya lo pagaron o lo rechazaron. Se dice eso y no se anota. */
  | { estado: 'falta_borrar'; nuevo: CashMovement | null; reemplazo: ReemplazoPendiente; error: string | null; suelto?: string; sobra?: string }
  /**
   * El alta rebotó por duplicado y la fila que ya está con ese id NO tiene lo tecleado ahora (un intento anterior
   * entró con otros datos), o no se pudo releer (`guardado` null). El viejo NO se borra; el par queda anotado.
   */
  | { estado: 'distinto'; guardado: CashMovement | null; reemplazo: ReemplazoPendiente }

/** Lo que contesta la RPC de la mig 200 (`reemplazar_pago_caja`). */
export interface RespuestaAtomica {
  estado:    'listo' | 'distinto'
  repetido?: boolean
  nuevo?:    CashMovement
  guardado?: CashMovement
}

export interface DepsReemplazo {
  /**
   * Mig 200: el cambio entero en UNA transacción de la base. Si tira un error con `caer: true` (no está la función,
   * sin red, cola pendiente, timeout), se sigue por el camino de siempre con el MISMO id. Sin esta dependencia, igual.
   */
  atomico?:    (id: string) => Promise<RespuestaAtomica>
  /**
   * Mig 317: antes del camino de siempre (que no pasa por la RPC), ¿el viejo ya se pagó o se rechazó? Devuelve el motivo, o null
   * si se puede seguir (también si ya no está: pudo entrar el intento anterior) o si no se pudo leer.
   */
  revisarViejo?: () => Promise<string | null>
  /** Crea el movimiento nuevo con ESE id (createCashMovement con opts.id). */
  crear:       (id: string) => Promise<CashMovement>
  /** Borra el viejo por la cascada (deleteCashMovement con nota y credenciales). */
  borrarViejo: () => Promise<void>
  /** Tras un duplicado: relee la fila con ese id (getCashMovementById). null = no está a la vista. */
  releer:      (id: string) => Promise<CashMovement | null>
  /** ¿La fila ya guardada tiene los datos de ESTE intento? (coincidePago con lo tecleado ahora) */
  coincide:    (m: CashMovement) => boolean
  ahora?:      () => number
}

const mensaje = (e: unknown) => (e instanceof Error ? e.message : String(e)) || 'sin conexión'

/** El alta rebotó porque ese id/client_op_id ya está en la base (un intento anterior sí entró). */
export const esDuplicado = (e: unknown): boolean => /duplicate key|23505|already exists/i.test(mensaje(e))

/** El error de la RPC deja seguir por el camino de siempre (ErrorRpcReemplazo.caer). */
const caeAlCaminoViejo = (e: unknown): boolean => !!e && typeof e === 'object' && (e as { caer?: unknown }).caer === true
/** La base dijo que el pago viejo ya no está (P0002 de la 200: otro aparato lo cambió o lo borró). */
const esSinViejo = (e: unknown): boolean => !!e && typeof e === 'object' && (e as { code?: unknown }).code === 'P0002'
/**
 * Mig 202 · M1: el id del cliente ya lo usa un movimiento de OTRO local (42501 con ESE texto; los otros 42501 son de
 * permiso y no se reintentan con otro id). Ningún intento nuestro entró con ese id: se puede usar uno nuevo.
 */
export const esIdDeOtroLocal = (e: unknown): boolean =>
  !!e && typeof e === 'object' && (e as { code?: unknown }).code === '42501' && /id ya lo usa un movimiento de otro local/i.test(mensaje(e))

/**
 * Mig 238 · hallazgo 379: el pago viejo originó un saldo a favor del proveedor que sigue vivo (SA379). La base no deja
 * borrarlo ni cambiarlo hasta que el dueño anule ese saldo: reintentar no sirve. El mensaje de la base se muestra TAL CUAL.
 */
export const esSaldoFavorVivo = (e: unknown): boolean =>
  !!e && typeof e === 'object' && (e as { code?: unknown }).code === 'SA379'

/** Mig 317: el pago viejo ya se pagó o se rechazó; la base no lo cambia. Reintentar no sirve: el mensaje va TAL CUAL. */
export const esYaResuelto = (e: unknown): boolean =>
  !!e && typeof e === 'object' && (e as { code?: unknown }).code === 'SA317'

/**
 * La misma regla que la 317, para no llegar a la base: el pago nuevo de una transferencia nace pendiente, así que cambiar una ya
 * pagada (o cualquier rechazado) la reabría y se podía pagar dos veces. Un pago en efectivo nace pagado: se corrige como siempre.
 */
export function motivoYaResuelto(m: { status?: string | null; method?: string | null }): string | null {
  if (m.status !== 'rechazado' && !(m.method === 'Transferencia' && m.status === 'aprobado')) return null
  return `Ese pago ya figura ${m.status === 'aprobado' ? 'pagado' : 'rechazado'}: no se cambió nada. Para corregirlo, primero volvelo a «Pendiente» en Caja → Movimientos.`
}

export async function reemplazarPago(viejoId: string, nuevoId: string, deps: DepsReemplazo): Promise<ResultadoReemplazo> {
  let nuevo: CashMovement | null
  const reemplazo = (): ReemplazoPendiente => ({ viejo: viejoId, nuevo: nuevoId, at: (deps.ahora ?? Date.now)() })
  if (deps.atomico) {
    try {
      const r = await deps.atomico(nuevoId)
      if (r.estado === 'distinto') return { estado: 'distinto', guardado: r.guardado ?? null, reemplazo: reemplazo() }
      return { estado: 'listo', nuevo: r.repetido ? null : (r.nuevo ?? null) }
    } catch (e) {
      if (!caeAlCaminoViejo(e)) {
        return { estado: 'sin_cambios', error: mensaje(e), ...(esSinViejo(e) ? { sinViejo: true } : {}), ...(esIdDeOtroLocal(e) ? { idOcupado: true } : {}),
                 ...(esSaldoFavorVivo(e) ? { saldoFavor: true } : {}), ...(esYaResuelto(e) ? { yaResuelto: true } : {}) }
      }
      // sigue abajo, por el camino de siempre, con el MISMO id
    }
  }
  let motivo: string | null = null
  try { motivo = await deps.revisarViejo?.() ?? null } catch { /* no se pudo leer: sigue como siempre */ }
  if (motivo) return { estado: 'sin_cambios', error: motivo, yaResuelto: true }
  try {
    nuevo = await deps.crear(nuevoId)
  } catch (e) {
    if (!esDuplicado(e)) return { estado: 'sin_cambios', error: mensaje(e) }
    // Ya estaba en la base: un intento anterior entró. ¿Con los datos de ahora? Solo así se borra el viejo.
    let guardado: CashMovement | null
    try { guardado = await deps.releer(nuevoId) } catch { guardado = null }
    if (!guardado || !deps.coincide(guardado)) return { estado: 'distinto', guardado, reemplazo: reemplazo() }
    nuevo = null
  }
  // En la cola (sin señal): el viejo NO se borra hasta que el nuevo esté en la base. Si la cola lo rechazara, el
  // viejo sigue vivo y vuelve a contar solo (aplicarReemplazos solo lo oculta mientras el nuevo está a la vista).
  if (nuevo?._pending) return { estado: 'falta_borrar', nuevo, reemplazo: reemplazo(), error: null }
  try {
    await deps.borrarViejo()
    return { estado: 'listo', nuevo }
  } catch (e) {
    return { estado: 'falta_borrar', nuevo, reemplazo: reemplazo(), error: mensaje(e), ...(viejoResuelto(e) ? { suelto: mensajeCambioSuelto(e), sobra: pagoQueSobra(e, nuevoId) } : {}) }
  }
}

/** Los campos de plata y de a quién se pagó que lleva el alta de un cambio de pago. */
export interface DatosPago {
  amount_crc:    number
  amount_usd:    number
  supplier_id:   string | null
  method:        string
  caja_origen:   string
  description:   string
  attachments:   string[]
}

/** ¿La fila guardada tiene ESTOS datos? (monto ₡ y $, proveedor, método, caja, nota y fotos, sin importar el orden). */
export function coincidePago(m: Partial<CashMovement> & { attachments?: unknown }, d: DatosPago): boolean {
  const fotos = (x: unknown) => (Array.isArray(x) ? x.map(String) : []).slice().sort().join('|')
  return Number(m.amount_crc ?? 0) === Number(d.amount_crc)
    && Number(m.amount_usd ?? 0) === Number(d.amount_usd)
    && (m.supplier_id || null) === (d.supplier_id || null)
    && (m.method ?? '') === d.method
    && (m.caja_origen ?? '') === d.caja_origen
    && (m.description ?? '') === d.description
    && fotos(m.attachments) === fotos(d.attachments)
}

/**
 * Quita de la lista los movimientos viejos de un cambio sin terminar, SOLO si su reemplazo está en la misma lista
 * (en la base o en la cola). Así nunca se cuenta doble y nunca se pierde: si el nuevo no está a la vista, el viejo
 * cuenta como siempre.
 */
export function aplicarReemplazos<M extends { id: string }>(movs: M[], reemplazos: ReemplazoPendiente[]): M[] {
  if (!reemplazos.length) return movs
  const ids = new Set(movs.map(m => m.id))
  const ocultar = new Set(reemplazos.filter(r => ids.has(r.nuevo) && ids.has(r.viejo)).map(r => r.viejo))
  return ocultar.size ? movs.filter(m => !ocultar.has(m.id)) : movs
}

/**
 * ¿Este movimiento es el viejo o el nuevo de un cambio abierto? Editarlo o borrarlo antes de terminar el cambio
 * rompe el par (ronda 3, Importante del verificador): al reemplazar el nuevo, la anotación dejaba de ocultar al viejo
 * y los dos contaban (₡40.000 en vez de ₡25.000). Se frena con MSG_PAGO_EN_CAMBIO.
 */
export const enCambioAbierto = (id: string | null | undefined, abiertos: ReemplazoPendiente[]): boolean =>
  !!id && abiertos.some(r => r.viejo === id || r.nuevo === id)

/** Cambios sin terminar que importan ahora: el viejo y el nuevo están los dos a la vista. */
export function reemplazosAbiertos(movs: { id: string }[], reemplazos: ReemplazoPendiente[]): ReemplazoPendiente[] {
  const ids = new Set(movs.map(m => m.id))
  return reemplazos.filter(r => ids.has(r.viejo) && ids.has(r.nuevo))
}

/**
 * Anotaciones que siguen haciendo falta. Se suelta una cuando el viejo ya no está y el nuevo sí (terminado), o
 * cuando tiene más de 7 días. Con la lista vacía (cargando) no se suelta nada.
 */
export function podarReemplazos(movs: { id: string }[], reemplazos: ReemplazoPendiente[], ahora = Date.now()): ReemplazoPendiente[] {
  const SIETE_DIAS = 7 * 24 * 3600 * 1000
  const ids = new Set(movs.map(m => m.id))
  return reemplazos.filter(r => ahora - r.at < SIETE_DIAS && !(movs.length > 0 && !ids.has(r.viejo) && ids.has(r.nuevo)))
}

// ── Anotación en el aparato (por turno) ───────────────────────────────────────────────────────────────────────────
// localStorage puede faltar o tirar (modo privado, datos borrados): todo va en try/catch y sin él la pantalla
// funciona igual (el riesgo vuelve a ser el de contar doble tras recargar, nunca el de perder un pago).
const PREFIJO_CLAVE = 'satori:caja:reemplazos:'
export const claveReemplazos = (sessionId: string) => `${PREFIJO_CLAVE}${sessionId}`
/** Evento del aparato: avisa a las otras pantallas de Caja que cambió una anotación (useReemplazosAparato). */
export const EVENTO_REEMPLAZOS = 'satori:caja:reemplazos'

type Almacen = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
type AlmacenListable = Pick<Storage, 'getItem' | 'key' | 'length'>
const almacen = (): Almacen | null => { try { return globalThis.localStorage ?? null } catch { return null } }

export function leerReemplazos(sessionId: string, st: Almacen | null = almacen()): ReemplazoPendiente[] {
  try {
    const raw = st?.getItem(claveReemplazos(sessionId))
    if (!raw) return []
    const arr: unknown = JSON.parse(raw)
    if (!Array.isArray(arr)) return []
    return arr.filter((r): r is ReemplazoPendiente =>
      !!r && typeof r.viejo === 'string' && typeof r.nuevo === 'string' && typeof r.at === 'number')
  } catch { return [] }
}

/**
 * Anota (o suelta) un cambio partiendo de lo ÚLTIMO guardado en el aparato, no de la lista del último render (ronda 3,
 * Menor del verificador): dos anotaciones seguidas antes de un render ya no se pisan. Sin almacenamiento usa `memoria`.
 * Devuelve la lista nueva (ya podada) y la guarda.
 */
export function anotarEnAparato(
  sessionId: string, memoria: ReemplazoPendiente[], fn: (prev: ReemplazoPendiente[]) => ReemplazoPendiente[],
  movs: { id: string }[], st: Almacen | null = almacen(), ahora = Date.now(),
): ReemplazoPendiente[] {
  let base = memoria
  try { if (st) { st.getItem(claveReemplazos(sessionId)); base = leerReemplazos(sessionId, st) } } catch { base = memoria }
  const lista = podarReemplazos(movs, fn(base), ahora)
  guardarReemplazos(sessionId, lista, st)
  return lista
}

export function guardarReemplazos(sessionId: string, lista: ReemplazoPendiente[], st: Almacen | null = almacen()): void {
  try {
    if (lista.length) st?.setItem(claveReemplazos(sessionId), JSON.stringify(lista))
    else st?.removeItem(claveReemplazos(sessionId))
  } catch { /* sin almacenamiento: queda solo en memoria */ }
  try { globalThis.dispatchEvent?.(new Event(EVENTO_REEMPLAZOS)) } catch { /* sin eventos: se relee al renderizar */ }
}

/**
 * Las anotaciones de TODOS los turnos de este aparato (Movimientos, Proveedores, Pendientes, Resumen y el Cierre del
 * día no tienen un turno abierto propio). Mismo formato y mismo filtro de basura que `leerReemplazos`.
 */
export function leerTodosLosReemplazos(st: AlmacenListable | null = almacen() as AlmacenListable | null): ReemplazoPendiente[] {
  const out: ReemplazoPendiente[] = []
  try {
    if (!st) return out
    const claves: string[] = []
    for (let i = 0; i < st.length; i++) { const k = st.key(i); if (k?.startsWith(PREFIJO_CLAVE)) claves.push(k) }
    for (const k of claves.sort()) out.push(...leerReemplazos(k.slice(PREFIJO_CLAVE.length), st as unknown as Almacen))
  } catch { /* almacenamiento que tira: sin anotaciones */ }
  return out
}

/**
 * Suelta la anotación de ESE pago viejo en todos los turnos del aparato (el cambio terminó, se descartó o se resolvió
 * solo). Avisa a las otras pantallas de Caja con el mismo evento.
 */
export function soltarReemplazo(viejo: string, st: (Almacen & AlmacenListable) | null = almacen() as (Almacen & AlmacenListable) | null): void {
  try {
    if (!st) return
    const claves: string[] = []
    for (let i = 0; i < st.length; i++) { const k = st.key(i); if (k?.startsWith(PREFIJO_CLAVE)) claves.push(k) }
    for (const k of claves) {
      const sid = k.slice(PREFIJO_CLAVE.length)
      const antes = leerReemplazos(sid, st)
      const despues = antes.filter(r => r.viejo !== viejo)
      if (despues.length !== antes.length) {
        if (despues.length) st.setItem(k, JSON.stringify(despues)); else st.removeItem(k)
      }
    }
  } catch { /* almacenamiento que tira: queda como estaba */ }
  try { globalThis.dispatchEvent?.(new Event(EVENTO_REEMPLAZOS)) } catch { /* sin eventos */ }
}

// ── Ronda 3 (I1 del verificador): que un cambio a medias nunca trabe la Noche sin salida ─────────────────────────
// Antes, el único botón para terminarlo estaba en la Caja Diaria del turno abierto. Si OTRO aparato cerraba ese turno,
// en este aparato quedaba la anotación (sin vencer), el Cierre del día frenaba la Noche y el botón ya no estaba en
// ninguna pantalla. Ahora: (a) cada cambio abierto se revisa contra la BASE (no contra la lista cargada) y se suelta
// solo si el viejo ya no existe; (b) el aviso del Cierre del día trae «Terminar el cambio» (y «Descartar el cambio»
// si el nuevo no existe en la base); (c) el freno de la Noche mira solo los cambios de ESE día.

/**
 * Cómo está un cambio abierto en la base:
 *  - `resuelto`: el viejo ya no existe Y el nuevo sí (otro aparato lo terminó) → la anotación se suelta sola.
 *  - `terminable`: están los dos y el nuevo está confirmado → «Terminar el cambio» (borra el viejo).
 *  - `en_cola`: el nuevo todavía está en la cola de este aparato → esperar a que se sincronice.
 *  - `sin_nuevo`: el viejo está y el nuevo NO existe en la base ni en la cola → «Descartar el cambio» (el viejo
 *    vuelve a contar, que es lo que de verdad hay en la base).
 *  - `desconocido`: no se pudo consultar (sin señal), o la base no devolvió NINGUNO de los dos. Ronda 4 (Menor 2 del
 *    verificador): con la sesión vencida, PostgREST responde 200 vacío por RLS, sin error; leerlo como «el viejo ya
 *    no existe» soltaba la anotación y, al volver la sesión, el pago contaba doble. Se deja como está.
 */
export type EstadoCambio = 'resuelto' | 'terminable' | 'en_cola' | 'sin_nuevo' | 'desconocido'

export async function revisarCambioEnBase(
  r: ReemplazoPendiente,
  movs: { id: string; _pending?: boolean }[],
  releer: (id: string) => Promise<{ id: string } | null>,
): Promise<EstadoCambio> {
  try {
    if (!(await releer(r.viejo))) return (await releer(r.nuevo)) ? 'resuelto' : 'desconocido'
    if (movs.some(m => m.id === r.nuevo && m._pending)) return 'en_cola'
    return (await releer(r.nuevo)) ? 'terminable' : 'sin_nuevo'
  } catch { return 'desconocido' }
}

/**
 * Los cambios abiertos que frenan la Noche del día `fecha`: los de ese día o de un día ANTERIOR (por el turno del pago
 * viejo o del nuevo). Ronda 4 (Menor 1 del verificador): el pozo es acumulado (`basePozoParaCierre` suma hasta
 * `fecha`), así que un par abierto de ayer también entra en el «debería» de hoy; sellarlo con el par a medias deja el
 * ancla atada a una anotación del aparato. La salida está en la misma pantalla («Terminar el cambio» / «Descartar»).
 * Solo un cambio de un día POSTERIOR no frena. Si no se sabe el día de ninguno de los dos (turno no cargado), cuenta.
 */
export function reemplazosDelDia(
  abiertos: ReemplazoPendiente[],
  movs: { id: string; session_id?: string | null }[],
  sessions: { id: string; session_date: string }[],
  fecha: string,
): ReemplazoPendiente[] {
  const diaDeSesion = new Map(sessions.map(s => [s.id, s.session_date]))
  const sesionDe = new Map(movs.map(m => [m.id, m.session_id ?? null]))
  const dia = (id: string) => { const s = sesionDe.get(id); return s ? diaDeSesion.get(s) ?? null : null }
  return abiertos.filter(r => {
    const dv = dia(r.viejo), dn = dia(r.nuevo)
    return (dv == null && dn == null) || (dv != null && dv <= fecha) || (dn != null && dn <= fecha)
  })
}

/**
 * Ronda 4 (Menor 3 del verificador): «Terminar el cambio» vuelve a revisar la base DESPUÉS de la autorización y borra
 * el viejo solo si da `terminable`. Si otro aparato borró el nuevo mientras tanto, borrar el viejo dejaba el pago sin
 * ningún registro (el hueco original del 252). Este es el aviso de cada caso que no deja terminar.
 */
export function mensajeNoTerminable(e: Exclude<EstadoCambio, 'terminable'>): string {
  switch (e) {
    case 'resuelto':  return '✓ El pago anterior ya no estaba en la base: el cambio ya estaba terminado.'
    case 'en_cola':   return 'El pago nuevo todavía no se sincronizó. No se borró nada: esperá la señal y volvé a tocar «Terminar el cambio».'
    case 'sin_nuevo': return 'El pago nuevo ya no está en la base. No se borró el anterior (si no, el pago desaparecía): vuelve a contar. Revisá el pago en la lista.'
    default:          return 'No se pudo revisar el cambio en la base (sin señal o con la sesión vencida). No se borró nada: reintentá con internet.'
  }
}

/**
 * Mig 241 (ronda 2 del #495): la base dice que ese pago nuevo NO es el reemplazo del anterior (otro proveedor, otro
 * local u otro turno, o ya reemplazó a otro pago): 22023 de terminar_reemplazo_pago. Reintentar no sirve: la pantalla
 * suelta el cambio (los dos pagos quedan a la vista y cuentan) y el encargado borra el que sobra con «Borrar».
 */
export const esParInvalido = (e: unknown): boolean =>
  !!e && typeof e === 'object' && (e as { code?: unknown }).code === '22023'

export const MSG_PAR_INVALIDO =
  'No se terminó el cambio: el pago nuevo no corresponde al anterior (otro proveedor u otro turno). No se borró nada. Ahora se ven los dos pagos: revisalos y borrá con «Borrar» el que sobra.'

/** Mig 317: «Terminar el cambio» encontró al pago anterior ya pagado o rechazado. No borró nada. */
const viejoResuelto = (e: unknown): boolean => esParInvalido(e) && (e as { detalle?: unknown }).detalle === 'SA317'

/** El pago nuevo que sobra: solo si al anterior ya lo pagaron (si lo rechazaron, puede que el nuevo sí se pague). */
export const pagoQueSobra = (e: unknown, nuevo: string): string | undefined =>
  viejoResuelto(e) && /ya figura pagado/.test(mensaje(e)) ? nuevo : undefined

/** Lo que se dice al soltar un cambio que la base no deja terminar: por qué, y qué hacer con el pago que quedó a medias. */
export function mensajeCambioSuelto(e: unknown): string {
  if (!viejoResuelto(e)) return MSG_PAR_INVALIDO
  return /ya figura rechazado/.test(mensaje(e))
    ? 'El pago anterior ya figura rechazado: no se terminó el cambio y no se borró nada. Quedó cargado aparte el pago nuevo: si tampoco hay que pagarlo, rechazalo en Caja → Pendientes.'
    : 'El pago anterior ya figura pagado: no se terminó el cambio y no se borró nada. Quedó cargado aparte el pago nuevo: hay que rechazarlo, o se paga dos veces. Se hace acá o en Caja → Pendientes; si no sale ahí, borralo con «×» en Movimientos. Si el dato correcto era el nuevo, después volvé el pagado a «Pendiente» y corregilo.'
}

/** Mn2 #373: el id chocó con un pago de otro local. Nada cambió y el próximo «Guardar cambios» va con otro id. */
export const MSG_ID_DE_OTRO_LOCAL =
  'No se guardó el cambio: el número interno del pago nuevo coincidió con uno de otro local. El pago anterior sigue igual. Ya se preparó otro número: tocá «Guardar cambios» de nuevo.'

export const MSG_PAGO_EN_CAMBIO =
  'Este pago tiene un cambio sin terminar. Primero tocá «Terminar el cambio» en el aviso rojo; cuando el aviso desaparezca, ya lo podés editar o borrar.'

export const MSG_FASE2_CON_REEMPLAZO =
  'Antes de cerrar la Noche, terminá el cambio de pago que quedó a medias (aviso rojo arriba, «Terminar el cambio»).'

export const MSG_CIERRE_CON_REEMPLAZO =
  'Antes de cerrar, terminá el cambio de pago que quedó a medias (aviso rojo arriba, «Terminar el cambio»).'
