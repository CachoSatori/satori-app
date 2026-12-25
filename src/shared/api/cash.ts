import { supabase } from './supabase'
import { payloadProveedor, mensajeErrorProveedor, type ParamsProveedor } from '../utils/proveedorDatosPago'
import type { CashSession, CashMovement, Supplier, MovementType, MovementStatus } from '../types/database'
import type { Database } from '../types/supabase.gen'
import { cachedFetch } from '../offline/cache'
import { enqueue, pendingOps } from '../offline/outbox'
import { debeEncolarAhora, estadoFilaAhora, cashKey, BORRAR_PENDIENTE, BORRAR_RECHAZADA, BORRAR_SIN_ORDEN } from '../offline/ordenEscrituras'
import { parseTraspaso } from '../../modules/cash/pozo'
import { planBorradoDia, type MovimientoBorrable, type PlanBorradoDia } from '../../modules/cash/borrarDia'
import { validarMovimiento, type ContextoValidacion } from '../../modules/cash/validarMovimiento'

type Tables = Database['public']['Tables']

// ── Offline (FASE A/B — ver OFFLINE.md) ─────────────────────
const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false
// Solo fallos de red REALES. "se cortó la conexión" salió: era el timeout de escritura
// disfrazado de red (encolaba falso-offline teniendo red — el "sin guardar" fantasma).
const NETWORK_ERR = /failed to fetch|networkerror|load failed|fetch failed|timeout de red/i
const isNetErr = (e: unknown) => isOffline() || NETWORK_ERR.test(e instanceof Error ? e.message : String(e))

// Proyección local-first: aplica la cola pendiente sobre las filas leídas
// (insert pendiente → aparece con _pending; update → se pisa; delete → se quita).
// Así los ítems encolados se ven en las listas aun tras cerrar y reabrir la app.
async function applyPendingCash(rows: CashMovement[]): Promise<CashMovement[]> {
  let ops
  try { ops = await pendingOps() } catch { return rows }
  const cashOps = ops.filter(o => o.table === 'cash_movements')
  if (!cashOps.length) return rows
  let out = rows.slice()
  for (const o of cashOps) {
    if (o.op === 'insert') {
      const row = o.payload as unknown as CashMovement
      if (!out.some(r => r.id === row.id)) out = [{ ...row, _pending: true } as CashMovement, ...out]
    } else if (o.op === 'update') {
      const { match, updates } = o.payload as { match: { id: string }; updates: Partial<CashMovement> }
      out = out.map(r => r.id === match.id ? ({ ...r, ...updates, _pending: true } as CashMovement) : r)
    } else if (o.op === 'delete') {
      const { match } = o.payload as { match: { id: string } }
      out = out.filter(r => r.id !== match.id)
    }
  }
  return out
}

// Red de seguridad para escrituras críticas: si una operación se cuelga (token venciendo
// + refresh inline sin timeout, reconexión tras suspensión, red intermitente), falla VISIBLE
// en vez de quedar "pensando" para siempre. La cura de fondo es el refresh proactivo en foco
// (useAuth) — esto es el cinturón. Solo para ops idempotentes o que el usuario reintenta a mano.
const WRITE_TIMEOUT_MS = 15000
function withWriteTimeout<T>(
  run: (signal: AbortSignal) => PromiseLike<T>,
  ms = WRITE_TIMEOUT_MS,
): Promise<T> {
  const controller = new AbortController()
  return Promise.race([
    Promise.resolve(run(controller.signal)),
    new Promise<T>((_, reject) =>
      setTimeout(() => {
        // No alcanza con dejar de esperar: el fetch colgado sigue vivo ocupando el socket
        // TCP zombi del pool, y el retry podría reusar ESE socket muerto. abort() cierra el
        // socket (RST/FIN) → lo saca del pool → el retry abre una conexión TCP fresca.
        controller.abort()
        // Marcado DISTINGUIBLE: un timeout NO es "sin red". isTimeout deja que el caller
        // reintente una vez en vez de encolar un falso "sin guardar".
        const err = new Error('La operación tardó demasiado. Reintentá.')
        ;(err as { isTimeout?: boolean }).isTimeout = true
        reject(err)
      }, ms)),
  ])
}

// ── Sesiones ────────────────────────────────────────────────

export async function getOpenCashSession(): Promise<CashSession | null> {
  return cachedFetch('cash:open-session', async () => {
    const { data, error } = await supabase
      .from('cash_sessions')
      .select('*')
      .eq('status', 'open')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (error) throw new Error(error.message)
    return data as CashSession | null
  })
}

export async function getCashSessions(limit = 3000): Promise<CashSession[]> {
  return cachedFetch(`cash:sessions:${limit}`, async () => {
    const { data, error } = await supabase
      .from('cash_sessions')
      .select('*')
      .order('session_date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(limit)
    if (error) throw new Error(error.message)
    return data as CashSession[]
  })
}

export async function createCashSession(params: {
  session_date: string
  shift_type: string
  opened_by: string
  cajero_name: string
  initial_cash_crc: number
  initial_cash_usd: number
  initial_suppliers_crc?: number
  notes?: string
}): Promise<CashSession> {
  const { data, error } = await withWriteTimeout(signal => supabase
    .from('cash_sessions')
    .insert({
      session_date:          params.session_date,
      shift_type:            params.shift_type,
      opened_by:             params.opened_by,
      cajero_name:           params.cajero_name,
      status:                'open',
      initial_cash_crc:      params.initial_cash_crc,
      initial_cash_usd:      params.initial_cash_usd,
      initial_service_crc:   params.initial_cash_crc,         // mirror to legacy field
      initial_suppliers_crc: params.initial_suppliers_crc ?? 0,
      notes:                 params.notes ?? null,
    })
    .select()
    .abortSignal(signal)
    .single())
  if (error) throw new Error(error.message)
  return data as CashSession
}

// Check de proveedores a mediodía: registra el "visto" (quién + cuándo) SIN cerrar la
// caja. Columnas de la mig. 018 — el cast vía unknown evita el error de tipos hasta que
// se regeneren los tipos; si la migración no corrió aún, el update falla y se avisa arriba.
export async function updateMiddayCheck(sessionId: string, profileId: string): Promise<void> {
  const { error } = await supabase
    .from('cash_sessions')
    .update({ midday_check_by: profileId, midday_check_at: new Date().toISOString() } as unknown as Tables['cash_sessions']['Update'])
    .eq('id', sessionId)
  if (error) throw new Error(error.message)
}

export async function closeCashSession(
  sessionId: string,
  finalData: {
    // null en turnos nuevos (05/11): el cierre de turno ya no pide efectivo — el «debería» de un
    // solo cajón quedaba incompleto por diseño del pozo y el control real es el cierre del día.
    final_cash_crc: number | null
    final_cash_usd: number | null
    final_safe_crc?: number
    final_bank_crc?: number
    notes?: string
  },
  closedBy: string,
): Promise<void> {
  const { error } = await withWriteTimeout(signal => supabase
    .from('cash_sessions')
    .update({
      status:         'closed',
      closed_by:      closedBy,
      final_cash_crc: finalData.final_cash_crc,
      final_cash_usd: finalData.final_cash_usd,
      final_safe_crc: finalData.final_safe_crc ?? null,
      final_bank_crc: finalData.final_bank_crc ?? null,
      ...(finalData.notes ? { notes: finalData.notes } : {}),
    })
    .eq('id', sessionId)
    .abortSignal(signal))
  if (error) throw new Error(error.message)
}

// ── Movimientos ─────────────────────────────────────────────

export async function getCashMovements(sessionId: string): Promise<CashMovement[]> {
  const rows = await cachedFetch(`cash:movements:${sessionId}`, async () => {
    const { data, error } = await supabase
      .from('cash_movements')
      .select('*')
      .eq('session_id', sessionId)
      .order('created_at', { ascending: true })
    if (error) throw new Error(error.message)
    return data as CashMovement[]
  })
  return (await applyPendingCash(rows)).filter(r => r.session_id === sessionId)
}

// PERF FIX: filter by date range instead of hard limit

/**
 * Tamaño de página. Tiene que ser <= al `max_rows` de PostgREST del proyecto MÁS CHICO:
 * hoy staging está en 1.000 y prod en 10.000. Con 500 el paginado funciona en ambos.
 */
const PAGINA_MOVIMIENTOS = 500

/**
 * Lee TODOS los movimientos desde `sinceStr`, paginando hasta agotar.
 *
 * ⚠️ POR QUÉ EXISTE ESTO (bug real, medido en staging el 2026-07-22):
 * la versión anterior hacía un `select` sin `.range()` ni `.limit()`. PostgREST corta en
 * `max_rows` y devuelve esa página **sin avisar**: con 1.425 filas y `max_rows=1.000`, la app
 * veía solo las 1.000 más recientes y la tarjeta "Caja Fuerte" mostraba un número inventado.
 *
 * ⚠️ EL DESEMPATE NO ES COSMÉTICO. Ordenar solo por `created_at` es inseguro acá: 1.242 de
 * 1.425 filas comparten timestamp con otra (166 grupos), porque las cargas históricas entraron
 * con la hora en 12:00:00. Sin un segundo criterio ÚNICO:
 *   · el borde de la ventana es arbitrario — la tarjeta cambiaba sin que se registrara nada
 *     (medido: una fila salía y otra entraba, Δ −₡114.351,18 / −$7.048), y
 *   · el propio paginado saltearía y duplicaría filas entre páginas.
 * Por eso se ordena por `created_at` **y** por `id`.
 */
async function leerTodosLosMovimientos(sinceStr: string): Promise<CashMovement[]> {
  const filas: CashMovement[] = []
  for (let desde = 0; ; desde += PAGINA_MOVIMIENTOS) {
    const { data, error } = await supabase
      .from('cash_movements')
      .select('*')
      .gte('created_at', sinceStr + 'T00:00:00Z')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })   // desempate ÚNICO: sin esto el paginado es inseguro
      .range(desde, desde + PAGINA_MOVIMIENTOS - 1)
    if (error) throw new Error(error.message)
    const lote = (data ?? []) as CashMovement[]
    filas.push(...lote)
    if (lote.length < PAGINA_MOVIMIENTOS) return filas
    // Cinturón: si algo raro pasara con el paginado, mejor romper que devolver datos mudos.
    if (filas.length > 200_000) {
      throw new Error('getAllCashMovements: el paginado superó 200.000 filas — abortado por seguridad')
    }
  }
}

/**
 * Un movimiento por id, directo de la base (sin caché ni cola). null = no está o el permiso no lo deja ver.
 * Hallazgo 252: tras un alta que rebota por duplicado, se relee la fila para saber con qué datos quedó.
 */
export async function getCashMovementById(id: string): Promise<CashMovement | null> {
  const { data, error } = await supabase.from('cash_movements').select('*').eq('id', id).maybeSingle()
  if (error) throw new Error(error.message)
  return (data as CashMovement | null) ?? null
}

export async function getAllCashMovements(days = 1000): Promise<CashMovement[]> {
  const since = new Date()
  since.setDate(since.getDate() - days)
  const sinceStr = since.toISOString().slice(0, 10)

  const rows = await cachedFetch(`cash:all-movements:${days}`, async () => {
    return leerTodosLosMovimientos(sinceStr)
  })
  return applyPendingCash(rows)
}

export async function createCashMovement(movement: {
  session_id: string
  created_by: string
  movement_type: MovementType
  amount_crc: number
  amount_usd: number
  currency: 'CRC' | 'USD'
  exchange_rate: number | null
  description: string
  subcategory?: string
  supplier_id?: string | null
  supplier_name?: string
  employee_name?: string
  method: string
  shift?: string
  caja_origen: string
  account_id?: string | null
  status?: 'aprobado' | 'pendiente' | 'rechazado'   // override; por defecto se deriva del método
  attachments?: string[]                            // fotos de factura ya subidas al bucket 'facturas' (mig 026)
  // Unificación Bandeja↔Caja (040-043): la Bandeja marca los egresos de mercadería para que el
  // trigger del server cree la tarea de Revisión de inventario. Opcionales → fluyen por ...movement.
  classification?: string
  suggested_classification?: string
  suggested_confidence?: number
}, opts?: { id?: string }): Promise<CashMovement> {
  // Montos (20-nov, ex #73): se valida ANTES de escribir y ANTES de encolar sin conexión.
  assertMontosValidos(movement.movement_type, movement.amount_crc, movement.amount_usd, 'alta')
  // id y client_op_id se generan en el CLIENTE: así el replay offline es
  // idempotente (021: client_op_id UNIQUE) y las ediciones/borrados encolados
  // después referencian un id que será el mismo en el servidor.
  // `opts.id` (hallazgo 252): quien reintenta la MISMA alta pasa el mismo id → si el primer intento sí entró,
  // la base rebota el duplicado (23505) en vez de crear otro movimiento.
  const id = opts?.id ?? crypto.randomUUID()
  const now = new Date().toISOString()
  const row = {
    id,
    client_op_id:  id,
    ...movement,   // la clave `status` de abajo pisa el status del spread
    subcategory:   movement.subcategory   ?? '',
    supplier_id:   movement.supplier_id   ?? null,
    supplier_name: movement.supplier_name ?? '',
    employee_name: movement.employee_name ?? '',
    shift:         movement.shift         ?? '',
    account_id:    movement.account_id    ?? null,
    attachments:   movement.attachments   ?? [],
    status:        movement.status ?? (movement.method === 'Transferencia' ? 'pendiente' : 'aprobado'),
    created_at:    now,
    updated_at:    now,
  }
  const queueAndReturn = async (kick = false): Promise<CashMovement> => {
    await enqueue({ client_op_id: id, table: 'cash_movements', op: 'insert', payload: row, created_at: now }, kick ? { kick } : undefined)
    return { ...row, _pending: true } as unknown as CashMovement
  }
  if (isOffline()) return queueAndReturn()
  // A01: con cola pendiente, lo nuevo va DETRÁS de la cola (no se adelanta a lo que se guardó sin señal).
  if (await debeEncolarAhora()) return queueAndReturn(true)
  try {
    const { data, error } = await withWriteTimeout(signal => supabase
      .from('cash_movements')
      .insert(row as unknown as Tables['cash_movements']['Insert'])
      .select()
      .abortSignal(signal)
      .single())
    if (error) throw new Error(error.message)
    return data as CashMovement
  } catch (e) {
    const timedOut = (e as { isTimeout?: boolean })?.isTimeout === true
                  || (e as { name?: string })?.name === 'AbortError'
    if (timedOut) {
      // El socket pudo despertar zombi y colgar la 1ª op. Reintentar UNA vez:
      // el heartbeatCallback ya está reconectando en paralelo. El reintento usa el MISMO
      // row (mismo id/client_op_id) → si la 1ª sí entró pese al timeout, la 2ª rebota con
      // 23505 (idempotente, no duplica plata); si no, recién ahí decidimos.
      try {
        const { data, error } = await withWriteTimeout(signal => supabase
          .from('cash_movements')
          .insert(row as unknown as Tables['cash_movements']['Insert'])
          .select()
          .abortSignal(signal)
          .single())
        if (error) throw new Error(error.message)
        return data as CashMovement
      } catch (e2) {
        // Zombi tras suspensión: navigator.onLine MIENTE (=true) con la red muerta. Si el reintento
        // también venció o es error de red, NUNCA abandonar → encolar (durable + idempotente por
        // client_op_id). Solo errores reales del server suben.
        const timedOut2 = (e2 as { isTimeout?: boolean })?.isTimeout === true
                       || (e2 as { name?: string })?.name === 'AbortError'
        if (timedOut2 || isNetErr(e2)) return queueAndReturn()
        throw e2                                   // error real del server, NO falso "sin guardar"
      }
    }
    if (isNetErr(e)) return queueAndReturn()
    throw e
  }
}

// Encola una mutación de caja (update/delete) si no hay red o la red falló.
async function queueCashMutation(op: 'update' | 'delete', payload: Record<string, unknown>, kick = false): Promise<void> {
  await enqueue({ client_op_id: crypto.randomUUID(), table: 'cash_movements', op, payload, created_at: new Date().toISOString() }, kick ? { kick } : undefined)
}

// ── Guard de dirección de traspaso (ítem 1a) ────────────────────────────────────────────────
// Un movimiento con movement_type='traspaso' DEBE tener subcategory que parsee 'A → B'
// (parseTraspaso, en pozo.ts). Sin dirección legible el pozo no puede decidir si suma, resta o es
// interno → se rechaza en el BORDE de escritura (además de que la UI ya no ofrece 'traspaso' en el
// select inline). El traspaso del SISTEMA (recordCierreRetiro, 'Caja Fuerte → Banco') es legible y
// además NO pasa por acá (insert directo) → intacto.
export const TRASPASO_SIN_DIRECCION =
  'No se puede guardar un traspaso sin dirección legible. Elegí origen → destino (ej. "Caja Fuerte → Banco").'

// ── Guard de montos (20-nov, rehace lo útil del #73) ────────────────────────────────────────
// Misma regla que las pantallas (validarMovimiento.ts). Corre al principio de createCashMovement,
// createDayMovement y updateCashMovement: antes de escribir y antes de encolar sin conexión, así la cola
// nunca recibe un movimiento inválido. Las altas automáticas del cierre (ventas, retiro, ajuste, apertura)
// insertan directo y no pasan por acá: su lógica no se toca.
function assertMontosValidos(tipo: string | null | undefined, crc: unknown, usd: unknown, contexto: ContextoValidacion): void {
  const v = validarMovimiento({ tipo, crc, usd }, contexto)
  if (!v.ok) throw new Error(v.error)
}

/** Tipo y montos de un movimiento guardado: base para validar un cambio de tipo o de un solo monto. */
export type MontosActuales = Pick<CashMovement, 'movement_type' | 'amount_crc' | 'amount_usd'>

export const MONTO_SIN_BASE =
  'No se pudo validar el cambio de monto o de tipo: recargá la pantalla y reintentá.'

/**
 * Un update que toca el TIPO o un MONTO se valida con el movimiento COMPLETO que quedaría:
 *   · si trae los tres campos, con eso;
 *   · si trae una parte, sobre `actual` (lo que la pantalla tiene de esa fila, ya con la cola aplicada);
 *   · sin `actual` y con conexión, sobre la fila leída de la base; sin `actual` y sin conexión (o si la fila
 *     no se encuentra), se rechaza: a la cola no entra un cambio que no se pudo validar entero.
 * Los updates de otros campos (estado, método, caja, descripción…) no pasan por acá.
 */
async function assertUpdateMontos(id: string, updates: CambiosMovimiento, actual?: MontosActuales): Promise<void> {
  const campos = ['movement_type', 'amount_crc', 'amount_usd'] as const
  if (!campos.some(k => k in updates)) return
  let base: Partial<MontosActuales> | null = actual ?? null
  if (!base && !campos.every(k => k in updates)) {
    if (isOffline()) throw new Error(MONTO_SIN_BASE)
    const { data, error } = await supabase
      .from('cash_movements').select('movement_type, amount_crc, amount_usd').eq('id', id).single()
    if (error || !data) throw new Error(MONTO_SIN_BASE)
    base = data as MontosActuales
  }
  const de = <K extends typeof campos[number]>(k: K) => (k in updates ? updates[k] : base?.[k])
  assertMontosValidos(de('movement_type'), de('amount_crc'), de('amount_usd'), 'edicion')
}

function assertTraspasoLegible(
  movement_type: string | null | undefined,
  subcategory: string | null | undefined,
): void {
  if (movement_type === 'traspaso' && !parseTraspaso(subcategory)) {
    throw new Error(TRASPASO_SIN_DIRECCION)
  }
}

/** Todo menos el ESTADO: ese se cambia solo con resolverPendiente / cambiarEstadoVisto, que comprueban cómo está antes. */
export type CambiosMovimiento = Partial<Omit<CashMovement, 'status'>> & { status?: never }

export async function updateCashMovement(
  id: string,
  updates: CambiosMovimiento,
  actual?: MontosActuales,   // tipo y montos que la pantalla tiene de esa fila (para validar un cambio parcial)
): Promise<void> {
  // Guard de dirección (ítem 1a): si el update toca el tipo y/o la subcategoría, validar el ESTADO
  // RESULTANTE. Atajo: si el tipo final NO es traspaso, no hay nada que validar (ni se lee la fila →
  // las ediciones inline offline de otros campos no se ven afectadas). Solo si hace falta un dato del
  // estado final que el update no trae, se lee la fila actual.
  if ('movement_type' in updates || 'subcategory' in updates) {
    let finalType: string | null | undefined =
      'movement_type' in updates ? (updates.movement_type as string | null | undefined) : undefined
    if (!('movement_type' in updates) || finalType === 'traspaso') {
      let finalSub: string | null | undefined =
        'subcategory' in updates ? (updates.subcategory as string | null | undefined) : undefined
      if (finalType === undefined || finalSub === undefined) {
        const { data, error } = await supabase
          .from('cash_movements').select('movement_type, subcategory').eq('id', id).single()
        if (error) throw new Error(error.message)
        const row = data as { movement_type: string | null; subcategory: string | null } | null
        if (finalType === undefined) finalType = row?.movement_type
        if (finalSub === undefined) finalSub = row?.subcategory
      }
      assertTraspasoLegible(finalType, finalSub)
    }
  }

  // Montos (20-nov, ex #73): el movimiento completo que quedaría, antes de escribir o de encolar.
  await assertUpdateMontos(id, updates, actual)

  // _pending es un flag SOLO de cliente (proyección de la cola) — nunca viaja a la DB.
  const { _pending, ...clean } = updates
  void _pending
  if (isOffline()) return queueCashMutation('update', { match: { id }, updates: clean })
  // A01: con cola pendiente (o la fila en rechazadas), la edición va detrás de la cola: si su creación
  // todavía no entró, un update directo tocaría 0 filas y respondería «ok» sin efecto.
  if (await debeEncolarAhora(cashKey(id))) return queueCashMutation('update', { match: { id }, updates: clean }, true)
  try {
    const { error } = await withWriteTimeout(signal => supabase
      .from('cash_movements')
      .update(clean as unknown as Tables['cash_movements']['Update'])
      .eq('id', id)
      .abortSignal(signal))
    if (error) throw new Error(error.message)
  } catch (e) {
    const timedOut = (e as { isTimeout?: boolean })?.isTimeout === true
                  || (e as { name?: string })?.name === 'AbortError'
    if (timedOut) {
      // Reintento único (socket zombi tras suspensión). El update por id es idempotente.
      try {
        const { error } = await withWriteTimeout(signal => supabase
          .from('cash_movements')
          .update(clean as unknown as Tables['cash_movements']['Update'])
          .eq('id', id)
          .abortSignal(signal))
        if (error) throw new Error(error.message)
        return
      } catch (e2) {
        // Zombi tras suspensión: navigator.onLine MIENTE (=true) con la red muerta. Si el reintento
        // también venció o es error de red, NUNCA abandonar → encolar (durable + idempotente).
        // Solo errores reales del server suben.
        const timedOut2 = (e2 as { isTimeout?: boolean })?.isTimeout === true
                       || (e2 as { name?: string })?.name === 'AbortError'
        if (timedOut2 || isNetErr(e2)) return queueCashMutation('update', { match: { id }, updates: clean })
        throw e2
      }
    }
    if (isNetErr(e)) return queueCashMutation('update', { match: { id }, updates: clean })
    throw e
  }
}

/**
 * (E11) Qué pasó con UN pendiente al pagarlo o rechazarlo. Nunca se da por hecho lo que la base no confirmó:
 *  · hecho         → la base cambió la fila en ESTE intento (solo esto se cuenta como pagado y manda correo)
 *  · ya_resuelto   → ya no estaba pendiente. NO dice quién: si la respuesta se pierde, el navegador reenvía solo el mismo
 *                    pedido y ese reenvío cambia 0 filas, igual que si lo hubiera pagado otro aparato (medido en Chrome, r2).
 *                    En la fila no queda marca del intento, así que no se puede probar de quién fue.
 *  · sin_confirmar → no se pudo leer cómo quedó
 *  · fallo         → sigue pendiente (o no se tocó)
 */
export type ResultadoPendiente =
  | { estado: 'hecho' }
  | { estado: 'ya_resuelto'; quedo: 'aprobado' | 'rechazado' | 'borrado'; avisado: boolean }   // avisado = el comprobante ya salió (sello)
  | { estado: 'sin_confirmar' }
  | { estado: 'fallo'; motivo: string; sinReintento?: boolean }
type NoPagable = Exclude<ResultadoPendiente, { estado: 'hecho' }>
/** Lo mismo para un cambio que también puede volver a «Pendiente»: ahí «ya cambió» puede ser que ya esté pendiente. */
export type ResultadoEstado = Exclude<ResultadoPendiente, { estado: 'ya_resuelto' }>
  | { estado: 'ya_resuelto'; quedo: MovementStatus | 'borrado'; avisado: boolean }

/** Cómo está el movimiento en la base. `updated_at` lo pone la base en cada cambio: sirve de versión de la fila. */
export interface PendienteEnBase {
  id: string; status: string; amount_crc: number; amount_usd: number | null; supplier_id: string | null
  updated_at: string; proveedor_notificado_at: string | null
}
export interface CreditoEnBase { credit_id: string; applied_to_movement_id: string | null; amount_applied: number; reversed: boolean }

export const PENDIENTE_SIN_SENAL = 'No hay señal. No se guardó nada para después: volvé a intentarlo cuando vuelva.'
export const PENDIENTE_EN_COLA = 'Este movimiento tiene cambios de este aparato que todavía no se subieron. Esperá a que se sincronicen y volvé a intentarlo.'
export const PENDIENTE_RECHAZADO_ACA = 'El servidor rechazó un cambio que este aparato le hizo a este movimiento. Resolvelo primero desde el aviso rojo, en «Ver detalle».'
export const PENDIENTE_SIN_PERMISO = 'Sigue pendiente: tu usuario no tiene permiso para cambiarlo.'
export const PENDIENTE_CORTE = 'Se cortó la señal y sigue pendiente.'
export const PENDIENTE_CAMBIO = 'Lo cambiaron justo en ese momento: no se pagó. Con «Reintentar» ves cómo quedó.'
export const VISTO_SIN_LEER = 'No se pudo leer cómo está ahora: no se cambió nada. Volvé a intentarlo.'
export const VISTO_CAMBIO = 'Le cambiaron el monto o el proveedor desde que abriste la lista: no se cambió nada. Revisalo y volvé a intentarlo.'
export const VISTO_CON_CREDITO = 'Tiene un saldo a favor aplicado: falta pagar menos que el total. No se cambió nada: pagalo desde Caja → Pendientes, que dice cuánto falta.'

/** Lo que frena por estar a medias en ESTE aparato. Solo lo que está en la cola se arregla esperando. */
async function frenoDelAparato(id: string): Promise<NoPagable | null> {
  const enAparato = await estadoFilaAhora(cashKey(id))
  if (!enAparato) return null
  return { estado: 'fallo', motivo: enAparato === 'pendiente' ? PENDIENTE_EN_COLA : enAparato === 'rechazada' ? PENDIENTE_RECHAZADO_ACA : BORRAR_SIN_ORDEN }
}

/** Lee de la base, sin caché ni cola. La fila que no viene ya no existe. Lanza si no se pudo leer. */
async function leerEnBase(ids: string[]): Promise<Map<string, PendienteEnBase>> {
  const { data, error } = await withWriteTimeout(signal => supabase
    .from('cash_movements')
    .select('id, status, amount_crc, amount_usd, supplier_id, updated_at, proveedor_notificado_at')
    .in('id', ids).abortSignal(signal))
  if (error) throw new Error(error.message)
  return new Map(((data ?? []) as PendienteEnBase[]).map(m => [m.id, m]))
}

/** Créditos aplicados a esos pagos, directo de la base. Lanza si no se pudo leer. */
const leerCreditos = async (ids: string[]): Promise<CreditoEnBase[]> => {
  const { data, error } = await withWriteTimeout(signal => supabase
    .from('credit_applications').select('credit_id, applied_to_movement_id, amount_applied, reversed')
    .in('applied_to_movement_id', ids).abortSignal(signal))
  if (error) throw new Error(error.message)
  return (data ?? []) as CreditoEnBase[]
}

const yaResuelto = (m: PendienteEnBase | undefined): NoPagable => ({
  estado: 'ya_resuelto', quedo: (m?.status ?? 'borrado') as 'aprobado' | 'rechazado' | 'borrado', avisado: !!m?.proveedor_notificado_at,
})

/**
 * (E11 r2) Antes de pagar: cómo está cada uno AHORA en la base, con su crédito aplicado (un crédito parcial de otro aparato
 * no toca `cash_movements`, así que la lista de la pantalla no se entera). Lanza si no se pudo leer: sin esto no se paga.
 */
export async function revisarPendientes(ids: string[]): Promise<{
  filas: Map<string, { estado: 'pendiente'; mov: PendienteEnBase } | NoPagable>; creditos: CreditoEnBase[]
}> {
  if (isOffline()) throw new Error(PENDIENTE_SIN_SENAL)
  const frenos = await Promise.all(ids.map(frenoDelAparato))
  const [movs, creditos] = await Promise.all([leerEnBase(ids), leerCreditos(ids)])
  return {
    creditos,
    filas: new Map(ids.map((id, i) => {
      const mov = movs.get(id)
      return [id, frenos[i] ?? (mov?.status === 'pendiente' ? { estado: 'pendiente' as const, mov } : yaResuelto(mov))] as const
    })),
  }
}

type CambioEstado<E extends MovementStatus> = { status: E; method?: string; caja_origen?: string }
/** Lo que la persona tenía en pantalla del movimiento cuando tocó. */
export type MovimientoVisto = Pick<CashMovement, 'id' | 'status' | 'amount_crc' | 'amount_usd' | 'supplier_id'>

/**
 * (E11, regla en Movimientos y Bandeja) Cambia el estado de UN movimiento solo si en la base sigue como la persona lo vio:
 * mismo estado, monto y proveedor y, si se va a pagar, sin saldo a favor aplicado (esas pantallas no lo muestran). Lee,
 * compara y escribe con resolverPendiente atado a ESA lectura. Se compara lo visto y no el `updated_at` de la lista: ese
 * cambia también con cosas que no importan acá (la descripción, el sello del correo). No lanza ni guarda para después.
 */
export async function cambiarEstadoVisto(visto: MovimientoVisto, cambios: CambioEstado<MovementStatus>): Promise<ResultadoEstado> {
  if (isOffline()) return { estado: 'fallo', motivo: PENDIENTE_SIN_SENAL }
  const freno = await frenoDelAparato(visto.id)
  if (freno) return freno
  let mov: PendienteEnBase | undefined, creditos: CreditoEnBase[]
  try {
    const [movs, cs] = await Promise.all([leerEnBase([visto.id]), cambios.status === 'aprobado' ? leerCreditos([visto.id]) : []])
    mov = movs.get(visto.id); creditos = cs
  } catch { return { estado: 'fallo', motivo: VISTO_SIN_LEER } }
  if (mov?.status !== visto.status) return yaResuelto(mov)
  const n = (v: number | null | undefined) => Number(v) || 0
  if (n(mov.amount_crc) !== n(visto.amount_crc) || n(mov.amount_usd) !== n(visto.amount_usd)
    || (mov.supplier_id ?? null) !== (visto.supplier_id ?? null)) return { estado: 'fallo', motivo: VISTO_CAMBIO }
  if (creditos.some(c => !c.reversed && n(c.amount_applied) > 0)) return { estado: 'fallo', motivo: VISTO_CON_CREDITO }
  return resolverPendiente(visto.id, cambios, mov.updated_at, visto.status)
}

/**
 * (E11) Paga o rechaza un pendiente SOLO SI SIGUE PENDIENTE: el `status = 'pendiente'` va en el mismo UPDATE, así que con
 * dos aparatos a la vez Postgres deja pasar a uno y el otro cambia 0 filas. A diferencia de updateCashMovement, NUNCA va a
 * la cola: un pago guardado para después saldría cuando ya nadie lo está mirando. No lanza: siempre dice qué pasó.
 * `version`: el `updated_at` de lo que la persona confirmó; si la fila cambió después de esa lectura, no se paga.
 * `desde`: el estado que tiene que seguir teniendo. Sin él, «pendiente»; con otro es volver atrás (ver cambiarEstadoVisto).
 */
export async function resolverPendiente(id: string, cambios: CambioEstado<'aprobado' | 'rechazado'>, version?: string): Promise<ResultadoPendiente>
export async function resolverPendiente(id: string, cambios: CambioEstado<MovementStatus>, version: string, desde: MovementStatus): Promise<ResultadoEstado>
export async function resolverPendiente(
  id: string, cambios: CambioEstado<MovementStatus>, version?: string, desde: MovementStatus = 'pendiente',
): Promise<ResultadoEstado> {
  if (isOffline()) return { estado: 'fallo', motivo: PENDIENTE_SIN_SENAL }
  const freno = await frenoDelAparato(id)
  if (freno) return freno

  let cortado = false
  try {
    const { data, error, status } = await withWriteTimeout(signal => {
      const q = supabase
        .from('cash_movements')
        .update(cambios as Tables['cash_movements']['Update'])
        .eq('id', id)
        .eq('status', desde)
      return (version ? q.eq('updated_at', version) : q).select('id').abortSignal(signal)
    })
    // 4xx: la base contestó que no. Cualquier otro error (sin respuesta, 5xx del camino) no dice si entró.
    if (error && status >= 400 && status < 500) return { estado: 'fallo', motivo: error.message }
    if (error) cortado = true
    else if (data && data.length > 0) return { estado: 'hecho' }
  } catch { cortado = true }

  // 0 filas o corte: se relee la fila para decir la verdad.
  let mov: PendienteEnBase | undefined
  try { mov = (await leerEnBase([id])).get(id) } catch { return { estado: 'sin_confirmar' } }
  if (mov?.status !== desde) return yaResuelto(mov)
  return { estado: 'fallo', motivo: cortado ? PENDIENTE_CORTE : version && mov.updated_at !== version ? PENDIENTE_CAMBIO : PENDIENTE_SIN_PERMISO }
}

/**
 * (E11 r2) «Enviar comprobante» a mano, de UN proveedor, para pagos que figuran pagados sin que esta pantalla sepa si el
 * correo salió. Nunca dos: mira el sello en la base justo antes y manda solo lo que está pagado y sin sello. Devuelve los
 * ids cuyo comprobante ya salió (recién o de antes); los demás no salieron. No lanza.
 */
export async function enviarComprobanteFaltante(ids: string[]): Promise<string[]> {
  let movs: Map<string, PendienteEnBase>
  try { movs = await leerEnBase(ids) } catch { return [] }
  const sellados = ids.filter(id => movs.get(id)?.proveedor_notificado_at)
  const faltan = ids.filter(id => movs.get(id)?.status === 'aprobado' && !sellados.includes(id))
  // Con tope: una red colgada no deja la pantalla esperando. Si vence no se sabe si salió: el próximo intento vuelve a mirar el sello.
  const salio = faltan.length > 0 && await withWriteTimeout(() => sendPagoProveedorEmail(faltan)).catch(() => false)
  return salio ? [...sellados, ...faltan] : sellados
}

// Edición de SOLO metadatos de un movimiento desde la Revisión de inventario (F4 unificación).
// Acotada POR TIPOS: el llamador no puede tocar amount_crc/amount_usd/method/caja_origen/status/
// classification (plata o disparadores del trigger). Reusa el plumbing offline-safe de updateCashMovement.
export async function updateMovementMetadata(
  id: string,
  meta: { supplier_id?: string | null; supplier_name?: string; description?: string },
): Promise<void> {
  return updateCashMovement(id, meta)
}

// Inserta un movimiento a nivel día (sin turno) — para movimientos manuales
// administrativos: Banco→Caja Fuerte, retiros, gastos sin foto, etc.
export async function createDayMovement(m: {
  created_by: string
  movement_type: string
  amount_crc: number
  amount_usd?: number
  description: string
  subcategory?: string
  supplier_id?: string | null
  supplier_name?: string
  method: string
  caja_origen: string
  status?: 'aprobado' | 'pendiente'
  account_id?: string | null
  fecha?: string | null
  // Unificación Bandeja↔Caja (040-043): clasificación que dispara la tarea de Revisión en el server.
  classification?: string
  suggested_classification?: string
  suggested_confidence?: number
}): Promise<string> {
  // Guard de dirección (ítem 1a): no crear un traspaso sin dirección legible.
  assertTraspasoLegible(m.movement_type, m.subcategory)
  // Montos (20-nov, ex #73): se valida ANTES de escribir y ANTES de encolar sin conexión.
  assertMontosValidos(m.movement_type, m.amount_crc, m.amount_usd ?? 0, 'alta')
  // ts = fecha del MOVIMIENTO (puede venir backdateada al mediodía). NO confundir con el
  // created_at del SOBRE de la cola, que debe ser el reloj real para ordenar bien el outbox.
  const ts = m.fecha ? `${m.fecha}T12:00:00Z` : new Date().toISOString()
  const now = new Date().toISOString()
  // id y client_op_id en el CLIENTE → replay offline idempotente (021: client_op_id UNIQUE).
  const id = crypto.randomUUID()
  const row = {
    id,
    client_op_id: id,
    session_id: null, created_by: m.created_by, movement_type: m.movement_type,
    amount_crc: m.amount_crc, amount_usd: m.amount_usd ?? 0, currency: 'CRC',
    description: m.description, subcategory: m.subcategory ?? '',
    supplier_id: m.supplier_id ?? null, supplier_name: m.supplier_name ?? '',
    method: m.method, caja_origen: m.caja_origen, status: m.status ?? 'aprobado',
    account_id: m.account_id ?? null, created_at: ts, updated_at: ts,
    // Solo se incluyen cuando la Bandeja los pasa (egreso_mercaderia) → los demás callers van sin clasificación.
    ...(m.classification ? { classification: m.classification } : {}),
    ...(m.suggested_classification ? { suggested_classification: m.suggested_classification } : {}),
    ...(m.suggested_confidence != null ? { suggested_confidence: m.suggested_confidence } : {}),
  }
  const queueAndReturn = async (kick = false): Promise<string> => {
    await enqueue({ client_op_id: id, table: 'cash_movements', op: 'insert', payload: row, created_at: now }, kick ? { kick } : undefined)
    return id
  }
  if (isOffline()) return queueAndReturn()
  if (await debeEncolarAhora()) return queueAndReturn(true)   // A01: detrás de la cola
  try {
    const { error } = await withWriteTimeout(signal => supabase
      .from('cash_movements')
      .insert(row as unknown as Tables['cash_movements']['Insert'])
      .abortSignal(signal))
    if (error) throw new Error(error.message)
    return id
  } catch (e) {
    const timedOut = (e as { isTimeout?: boolean })?.isTimeout === true
                  || (e as { name?: string })?.name === 'AbortError'
    if (timedOut) {
      // El socket pudo despertar zombi y colgar la 1ª op. Reintento único con el MISMO row
      // (mismo id/client_op_id) → si la 1ª entró pese al timeout, la 2ª rebota con 23505
      // (idempotente, no duplica plata).
      try {
        const { error } = await withWriteTimeout(signal => supabase
          .from('cash_movements')
          .insert(row as unknown as Tables['cash_movements']['Insert'])
          .abortSignal(signal))
        if (error) throw new Error(error.message)
        return id
      } catch (e2) {
        // Zombi: navigator.onLine MIENTE (=true) con la red muerta. Si el reintento también
        // venció o es error de red, NUNCA abandonar → encolar. Solo errores reales del server suben.
        const timedOut2 = (e2 as { isTimeout?: boolean })?.isTimeout === true
                       || (e2 as { name?: string })?.name === 'AbortError'
        if (timedOut2 || isNetErr(e2)) return queueAndReturn()
        throw e2
      }
    }
    if (isNetErr(e)) return queueAndReturn()
    throw e
  }
}

// Borrar un movimiento de caja NO es un delete plano: arrastra el inventario ligado y deja
// auditoría, todo en UNA transacción vía la RPC delete_movement_cascade (mig 039). Antes era
// un `.delete()` directo y, con inventory_movements.cash_movement_id ON DELETE SET NULL (mig
// 017), la entrada de inventario quedaba HUÉRFANA → inventario inflado + asientos duplicados.
//
// A DIFERENCIA del resto de mutaciones de caja, esto NO se encola offline: es una CORRECCIÓN
// de integridad, no una escritura operativa. Encolar un borrado sin poder correr la cascada
// dejaría exactamente el inventario huérfano que esto arregla → si no hay red, se BLOQUEA con
// mensaje claro. La RPC es idempotente (si el movimiento ya no existe, no hace nada) → el
// reintento único tras un socket zombi es seguro. `note` (motivo) es obligatorio para la auditoría.
export async function deleteCashMovement(id: string, note: string, managerEmail?: string, managerPassword?: string): Promise<void> {
  if (isOffline()) {
    throw new Error('El borrado requiere conexión: arrastra el inventario ligado y no puede encolarse a medias. Reintentá con internet.')
  }
  // A01: si el movimiento todavía está en la cola o lo rechazó el servidor, en el servidor no existe:
  // la RPC sería un no-op y después la cola (o «Reintentar») lo haría aparecer. Se frena con aviso.
  const enAparato = await estadoFilaAhora(cashKey(id))
  if (enAparato === 'pendiente') throw new Error(BORRAR_PENDIENTE)
  if (enAparato === 'rechazada') throw new Error(BORRAR_RECHAZADA)
  if (enAparato === 'desconocido') throw new Error(BORRAR_SIN_ORDEN)
  // Credenciales de gerencia (mig 044): el cajero las valida en el modal y la RPC las re-verifica
  // server-side. owner/manager logueado no las pasa (la RPC autoriza por su rol). NO se persisten.
  const args: Record<string, unknown> = { p_movement_id: id, p_note: note }
  if (managerEmail && managerPassword) { args.p_manager_email = managerEmail; args.p_manager_password = managerPassword }
  // Cast acotado (mismo patrón que FacturaVerify con mark_factura_verified). Termina en
  // .abortSignal(signal) para que withWriteTimeout pueda cancelar el fetch colgado.
  const runCascade = (signal: AbortSignal) => (supabase.rpc as unknown as (
    fn: string,
    args: Record<string, unknown>,
  ) => { abortSignal: (s: AbortSignal) => PromiseLike<{ error: { message: string } | null }> })(
    'delete_movement_cascade', args,
  ).abortSignal(signal)
  try {
    const { error } = await withWriteTimeout(runCascade)
    if (error) throw new Error(error.message)
  } catch (e) {
    const timedOut = (e as { isTimeout?: boolean })?.isTimeout === true
                  || (e as { name?: string })?.name === 'AbortError'
    if (timedOut) {
      // Reintento único (socket zombi tras suspensión). La RPC es idempotente.
      const { error } = await withWriteTimeout(runCascade)
      if (error) throw new Error(error.message)
      return
    }
    // Red caída o error real del server → NO encolar (sería un borrado parcial sin cascada);
    // se propaga para que la UI avise y el usuario reintente con red.
    throw e
  }
}

// ── Terminar un cambio de pago por el camino sin la RPC atómica (mig 241, resto del hallazgo 377) ──
// Cuando el cambio no pudo ir por `reemplazar_pago_caja` (sin señal, cola pendiente, respuesta perdida) o queda a
// medias («Terminar el cambio»), el viejo se borraba con la cascada sola y su foto de la Bandeja quedaba sin pago. La
// RPC `terminar_reemplazo_pago` comprueba que el nuevo es el reemplazo del viejo, pasa las fotos del viejo al nuevo y
// borra el viejo con la cascada (misma nota, misma autorización), en UNA transacción. Si la función todavía no está en
// la base (PGRST202 / 42883), se borra como siempre (deleteCashMovement). Mismas trabas que el borrado: sin red no
// corre (no se encola) y el viejo no puede estar en la cola del aparato.
export async function terminarReemplazoPago(
  viejoId: string, nuevoId: string, nota: string, managerEmail?: string, managerPassword?: string,
): Promise<void> {
  if (isOffline()) {
    throw new Error('El borrado requiere conexión: arrastra el inventario ligado y no puede encolarse a medias. Reintentá con internet.')
  }
  const enAparato = await estadoFilaAhora(cashKey(viejoId))
  if (enAparato === 'pendiente') throw new Error(BORRAR_PENDIENTE)
  if (enAparato === 'rechazada') throw new Error(BORRAR_RECHAZADA)
  if (enAparato === 'desconocido') throw new Error(BORRAR_SIN_ORDEN)
  const args: Record<string, unknown> = { p_viejo: viejoId, p_nuevo: nuevoId }
  if (managerEmail && managerPassword) { args.p_manager_email = managerEmail; args.p_manager_password = managerPassword }
  const run = (signal: AbortSignal) => rpcConSignal()('terminar_reemplazo_pago', args).abortSignal(signal)
  let res: { error: { message: string; code?: string; details?: string | null } | null }
  try {
    res = await withWriteTimeout(run)
  } catch (e) {
    const timedOut = (e as { isTimeout?: boolean })?.isTimeout === true || (e as { name?: string })?.name === 'AbortError'
    if (!timedOut) throw e
    res = await withWriteTimeout(run)   // reintento único: si el primero entró, el viejo ya no está → «sin_viejo»
  }
  if (!res.error) return
  const code = res.error.code ?? null
  if (code === 'PGRST202' || code === '42883' || /could not find the function.*terminar_reemplazo_pago/i.test(res.error.message)) {
    return deleteCashMovement(viejoId, nota, managerEmail, managerPassword)   // la 241 todavía no está: el borrado de siempre
  }
  // Con el código de la base: 22023 = el par no es legítimo (esParInvalido) y la pantalla suelta el cambio.
  // detalle SA317 (mig 317) = al anterior ya lo pagaron o lo rechazaron (mensajeCambioSuelto).
  throw Object.assign(new Error(res.error.message), { code, detalle: res.error.details ?? null })
}

// ── Cambio de pago en UNA transacción (mig 200, `reemplazar_pago_caja`; hallazgo 252, R36) ──
// La base crea el nuevo (id fijado por el cliente) y borra el viejo por la cascada en la misma transacción.
// Sin red, con la cola pendiente (A01: lo nuevo no se adelanta), o si la función no está (prod antes del pase),
// tira `ErrorRpcReemplazo` con `caer = true` y quien llama sigue por el camino de siempre (#361): alta + borrado.
export interface RespuestaRpcReemplazo {
  estado:    'listo' | 'distinto'
  repetido?: boolean
  nuevo?:    CashMovement
  guardado?: CashMovement
}
export class ErrorRpcReemplazo extends Error {
  readonly code: string | null
  readonly caer: boolean
  constructor(message: string, code: string | null, caer: boolean, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause }); this.code = code; this.caer = caer
  }
}
/** ¿Este error de la RPC deja seguir por el camino viejo sin riesgo? (no está la función, red, timeout o duplicado) */
export function rpcReemplazoCae(code: string | null, message: string): boolean {
  return code === 'PGRST202' || code === '42883' || code === '23505'
    || /could not find the function|schema cache|does not exist.*reemplazar_pago_caja/i.test(message)
    || NETWORK_ERR.test(message)
}
/** Estado y método del pago viejo, directo de la base y con tope corto. null = no está. Lanza si no se pudo leer. */
export async function leerPagoViejo(id: string): Promise<{ status: string; method: string | null } | null> {
  const { data, error } = await withWriteTimeout(signal =>
    supabase.from('cash_movements').select('status, method').eq('id', id).abortSignal(signal).maybeSingle(), 6000)
  if (error) throw new Error(error.message)
  return data
}
export async function reemplazarPagoEnBase(
  viejoId: string, nuevo: Record<string, unknown> & { id: string }, managerEmail?: string, managerPassword?: string,
): Promise<RespuestaRpcReemplazo> {
  if (isOffline()) throw new ErrorRpcReemplazo('sin conexión', null, true)
  if (await debeEncolarAhora()) throw new ErrorRpcReemplazo('cola pendiente', null, true)
  const args: Record<string, unknown> = { p_viejo: viejoId, p_nuevo: nuevo }
  if (managerEmail && managerPassword) { args.p_manager_email = managerEmail; args.p_manager_password = managerPassword }
  const run = (signal: AbortSignal) => (supabase.rpc as unknown as (
    fn: string, args: Record<string, unknown>,
  ) => { abortSignal: (s: AbortSignal) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }> })(
    'reemplazar_pago_caja', args,
  ).abortSignal(signal)
  let res: { data: unknown; error: { message: string; code?: string } | null }
  try { res = await withWriteTimeout(run) }
  catch (e) {
    // Timeout o red: no se sabe si entró. El camino viejo reusa el MISMO id (23505 → relee y compara): nunca duplica.
    throw new ErrorRpcReemplazo(e instanceof Error ? e.message : String(e), null, true, e)
  }
  if (res.error) {
    const code = res.error.code ?? null
    throw new ErrorRpcReemplazo(res.error.message, code, rpcReemplazoCae(code, res.error.message))
  }
  const r = res.data as RespuestaRpcReemplazo | null
  if (!r || (r.estado !== 'listo' && r.estado !== 'distinto')) throw new ErrorRpcReemplazo('respuesta inesperada de la base', null, false)
  return r
}

// Descartar un turno (apertura por error, fecha equivocada): borra sus movimientos y la
// sesión. Empezás de cero. Los movimientos van UNO POR UNO por la cascada (RPC
// delete_movement_cascade) — igual que el borrado por movimiento y que discardDiaCompleto —
// para NO dejar accounting_entries huérfanos ni inventory_review_task colgadas. La sesión
// (no toca el libro) va por `.delete()` crudo, recién DESPUÉS de los movimientos. Secuencial:
// si una llamada falla, frena y propaga indicando cuántos se borraron (parcial recuperable).
// `managerEmail/managerPassword` (mig 044) los pasa el cajero; owner/manager logueado no.
export async function discardCashSession(sessionId: string, managerEmail?: string, managerPassword?: string): Promise<void> {
  const note = `Descarte de turno ${sessionId}`
  const { data: movs, error: eMov } = await withWriteTimeout(signal => supabase.from('cash_movements').select('id').eq('session_id', sessionId).abortSignal(signal))
  if (eMov) throw new Error(eMov.message)
  let deleted = 0
  for (const m of (movs ?? []) as { id: string }[]) {
    try { await deleteCashMovement(m.id, note, managerEmail, managerPassword); deleted++ }
    catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      throw new Error(`Descarte parcial: se borraron ${deleted} movimiento(s) antes de fallar (${msg}). Volvé a descartar el turno para terminar.`)
    }
  }
  const { error } = await supabase.from('cash_sessions').delete().eq('id', sessionId)
  if (error) throw new Error(error.message)
}

// Reconciliar el egreso de caja de propinas cuando se EDITA un turno cerrado.
// Al cerrar propinas se crea un movimiento (subcategory 'Propinas por turno',
// description 'Propinas turno {fecha} {turno}') por el payout total. Si luego se
// edita ese turno y cambia el total, actualizamos el monto del egreso para que la
// caja siga cuadrando. Si no existe (el turno se cerró sin caja abierta), no hace
// nada. Solo toca el más reciente que coincida.
export async function reconcilePropinaEgreso(description: string, newTotalCRC: number): Promise<void> {
  const { data, error } = await supabase
    .from('cash_movements')
    .select('id, amount_crc')
    .eq('subcategory', 'Propinas por turno')
    .eq('description', description)
    .order('created_at', { ascending: false })
    .limit(1)
  if (error) return
  const mov = (data as { id: string; amount_crc: number }[] | null)?.[0]
  if (!mov || mov.amount_crc === newTotalCRC) return
  await supabase.from('cash_movements').update({ amount_crc: newTotalCRC }).eq('id', mov.id)
}

// Registra (idempotente) las ventas en EFECTIVO de un Cierre del día como
// movimientos de ingreso a nivel día (session_id null). Borra los previos del
// mismo día antes de re-crear, así re-cerrar el día no duplica el ledger.
// Sólo efectivo: las ventas con tarjeta vienen del XLS de ventas, no del cierre.
// IDENTIDAD (FIRMADA, cierre-propinas-via-real): el caller pasa el NETO de propinas
// PAGADAS por fase (efReal − pierna pagada) — lo que efectivamente llega a la bóveda —
// para que el ledger de Caja Fuerte post-cierre quede EXACTO en el físico contado.
export async function recordCierreSales(params: {
  session_date:  string
  created_by:    string
  exchange_rate: number
  mediodia: { crc: number; usd: number }
  noche:    { crc: number; usd: number }
}): Promise<void> {
  // Limpiar ventas-de-cierre previas de este día (idempotencia).
  await supabase
    .from('cash_movements')
    .delete()
    .eq('subcategory', 'Ventas cierre')
    .like('description', `%${params.session_date}`)

  const rows = [
    { turno: 'Mediodía', ...params.mediodia },
    { turno: 'Noche',    ...params.noche },
  ].filter(r => r.crc !== 0 || r.usd !== 0)
  if (rows.length === 0) return

  const { error } = await withWriteTimeout(signal => supabase.from('cash_movements').insert(
    rows.map(r => ({
      session_id:    null,
      created_by:    params.created_by,
      movement_type: 'ingreso',
      amount_crc:    r.crc,
      amount_usd:    r.usd,
      currency:      'CRC',
      exchange_rate: params.exchange_rate,
      description:   `Ventas efectivo ${r.turno} ${params.session_date}`,
      subcategory:   'Ventas cierre',
      supplier_id:   null,
      supplier_name: '',
      employee_name: '',
      shift:         r.turno,
      caja_origen:   'Caja Fuerte',   // las ventas en efectivo entran a la Caja Fuerte (+saldo)
      method:        'Efectivo',
      status:        'aprobado',
    })),
  ).abortSignal(signal))
  if (error) throw new Error(error.message)
}


// ── Asiento de APERTURA del pozo (T2) ────────────────────────────────────────
//
// El pozo necesita arrancar de una cifra física validada, porque el histórico no tiene
// ancla (medido en T0: el pozo acumulado da negativo — a `Caja Proveedores` y `Registradora`
// nunca se les cargó saldo inicial como movimiento).
//
// Mecánica deliberadamente mínima: UN ingreso en efectivo a Caja Fuerte con subcategoría
// 'Apertura pozo'. El pozo lo cuenta como cualquier ingreso de caja física, sin código
// especial. Idempotente por descripción, igual que `recordCierreAjuste`: re-ejecutarlo con
// otra cifra corrige en vez de duplicar.
//
// ⚠️ LA CIFRA LA FIRMA EL DUEÑO al desplegar — es el conteo físico real del día del corte.
// Este código no la inventa ni la deduce: se pasa por parámetro, una sola vez.
export async function recordAperturaPozo(params: {
  fecha:      string   // el día del corte (POZO_CORTE)
  created_by: string
  monto_crc:  number
  monto_usd:  number
}): Promise<void> {
  const desc = `Apertura pozo ${params.fecha}`
  // Idempotencia: borra la apertura previa de esa fecha antes de re-crearla.
  await supabase.from('cash_movements').delete().eq('description', desc)
  if (!params.monto_crc && !params.monto_usd) return
  if (params.monto_crc < 0 || params.monto_usd < 0) {
    throw new Error('La apertura del pozo no puede ser negativa')
  }
  const { error } = await withWriteTimeout(signal => supabase.from('cash_movements').insert({
    session_id:    null,
    created_by:    params.created_by,
    movement_type: 'ingreso',
    amount_crc:    params.monto_crc,
    amount_usd:    params.monto_usd,
    currency:      'CRC',
    exchange_rate: null,
    description:   desc,
    subcategory:   'Apertura pozo',
    supplier_id:   null,
    supplier_name: '',
    employee_name: '',
    shift:         '',
    caja_origen:   'Caja Fuerte',
    method:        'Efectivo',
    status:        'aprobado',
  }).abortSignal(signal))
  if (error) throw new Error(error.message)
}

// Registra (idempotente) el retiro de dueños a banco de un Cierre del día.
// NO es un gasto: es un TRASPASO de efectivo de Caja Fuerte al Banco (para luego
// pagar transferencias/servicios). Por eso movement_type='traspaso' y queda
// FUERA del P&L (getLiveActuals solo procesa egreso*). Borra el previo del
// mismo día antes de re-crear.
export async function recordCierreRetiro(params: {
  session_date:  string
  created_by:    string
  exchange_rate: number
  amount_crc:    number
}): Promise<void> {
  const desc = `Retiro dueños a banco ${params.session_date}`
  await supabase.from('cash_movements').delete().eq('description', desc)
  if (!params.amount_crc) return
  const { error } = await withWriteTimeout(signal => supabase.from('cash_movements').insert({
    session_id:    null,
    created_by:    params.created_by,
    movement_type: 'traspaso',
    amount_crc:    params.amount_crc,
    amount_usd:    0,
    currency:      'CRC',
    exchange_rate: params.exchange_rate,
    description:   desc,
    subcategory:   'Caja Fuerte → Banco',
    supplier_id:   null,
    supplier_name: '',
    employee_name: '',
    shift:         '',
    caja_origen:   'Caja Fuerte',   // sale de la Caja Fuerte (traspaso al Banco) → descuenta el saldo
    method:        'Transferencia',
    status:        'aprobado',
  }).abortSignal(signal))
  if (error) throw new Error(error.message)
}

// UUID determinístico (SHA-256 del seed, formateado con bits de versión/variante válidos) —
// client_op_id del ajuste de cierre: re-confirmar el MISMO cierre produce el MISMO id, así el
// UNIQUE de client_op_id (mig 021) rebota el duplicado aunque la limpieza previa fallara.
// (client_op_id es columna uuid → el seed legible "cierre-ajuste-{fecha}-{moneda}" se hashea.)
// Exportada para test.
export async function cierreAjusteOpId(sessionDate: string, currency: 'crc' | 'usd'): Promise<string> {
  const data = new TextEncoder().encode(`cierre-ajuste-${sessionDate}-${currency}`)
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  h[6] = (h[6] & 0x0f) | 0x40
  h[8] = (h[8] & 0x3f) | 0x80
  const hex = Array.from(h.slice(0, 16), b => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

// Registra (idempotente) el/los movimientos de AJUSTE de un cierre con diferencia — Opción B
// FIRMADA por el dueño: por cada moneda cuya diferencia superó su tolerancia, UN movimiento en
// Caja Fuerte que deja el ledger igual al físico contado. Faltante (dif<0) → egreso resta;
// Sobrante (dif>0) → ingreso suma. Espejo del patrón de recordCierreSales/recordCierreRetiro:
// borra los ajustes previos del día antes de re-crear (re-cerrar no duplica) y ADEMÁS usa
// client_op_id determinístico por fecha+moneda (doble cinturón contra duplicados por retry).
// SIEMPRE llamarla al cerrar (aun con dif_crc/dif_usd en 0): la limpieza inicial garantiza que
// re-cerrar un día que ANTES tuvo diferencia y ahora cuadra no arrastre el ajuste viejo.
// ORDEN: va DESPUÉS de guardar el cierre y registrar ventas/retiro — la diferencia ya quedó
// calculada y sellada SIN este ajuste (y el saldoBase del propio día lo excluye, ver CashCierre).
export async function recordCierreAjuste(params: {
  session_date:  string
  created_by:    string
  exchange_rate: number
  motivo:        string
  dif_crc:       number   // diferencia ₡ (0 = no supera tolerancia → no se crea movimiento ₡)
  dif_usd:       number   // diferencia $ (ídem)
}): Promise<void> {
  // Limpiar ajustes previos de este día (idempotencia al re-cerrar).
  await supabase
    .from('cash_movements')
    .delete()
    .eq('subcategory', 'Ajuste de cierre')
    .like('description', `Ajuste de cierre ${params.session_date}%`)

  const rows = [
    { cur: 'crc' as const, dif: params.dif_crc },
    { cur: 'usd' as const, dif: params.dif_usd },
  ].filter(r => r.dif !== 0)
  if (rows.length === 0) return

  const payload = await Promise.all(rows.map(async r => ({
    client_op_id:  await cierreAjusteOpId(params.session_date, r.cur),
    session_id:    null,
    created_by:    params.created_by,
    // NOTA (taxonomía cashUtils): no existe movement_type 'ajuste' (cambio de enum) → se
    // registran como ingreso/egreso, tal como quedó decidido en CATEGORIAS_DEFAULT.
    movement_type: r.dif > 0 ? ('ingreso' as const) : ('egreso_operativo' as const),
    amount_crc:    r.cur === 'crc' ? Math.abs(r.dif) : 0,
    amount_usd:    r.cur === 'usd' ? Math.abs(r.dif) : 0,
    currency:      'CRC' as const,
    exchange_rate: params.exchange_rate,
    description:   `Ajuste de cierre ${params.session_date} · ${r.dif > 0 ? 'Sobrante' : 'Faltante'} · ${params.motivo}`,
    subcategory:   'Ajuste de cierre',
    supplier_id:   null,
    supplier_name: '',
    employee_name: '',
    shift:         '',
    caja_origen:   'Caja Fuerte',   // el ajuste corrige el saldo de la Caja Fuerte al físico contado
    method:        'Efectivo',
    status:        'aprobado',      // aprobado (no pendiente): saldoCajaFuerte lo cuenta de una
  })))

  const { error } = await withWriteTimeout(signal =>
    supabase.from('cash_movements').insert(payload).abortSignal(signal))
  // 23505 = el client_op_id determinístico ya existe (retry tras timeout) → ya está registrado.
  if (error && (error as { code?: string }).code !== '23505') throw new Error(error.message)
}

// ── Proveedores ─────────────────────────────────────────────

export async function getSuppliers(): Promise<Supplier[]> {
  return cachedFetch('cash:suppliers', async () => {
    const { data, error } = await supabase
      .from('suppliers')
      .select('*')
      .eq('is_active', true)
      .order('name')
    if (error) throw new Error(error.message)
    return data as Supplier[]
  })
}

/** Edición de un proveedor que ya existe. (Proveedores PR 3) Esta función ya NO crea: el alta va siempre por
 *  `altaProveedor` (shared/api/proveedores.ts → `proveedor_alta`, mig 245), con cédula o «no emite FE».
 *  Mig 215: la edición manda solo lo que vino (payloadProveedor); el trigger de la base frena a cajero y manager si
 *  tocan datos de pago, y el error se traduce a «Solo el dueño o el contador pueden cambiar los datos de pago». */
export async function updateSupplier(params: ParamsProveedor & { id: string }): Promise<Supplier> {
  const payload = payloadProveedor(params)
  payload.id = params.id
  const { data, error } = await supabase.from('suppliers')
    .update(payload as unknown as Tables['suppliers']['Update']).eq('id', params.id).select().single()
  if (error) throw new Error(mensajeErrorProveedor(error))
  return data as Supplier
}

/** Mig 215/245: owner y contador (la base frena al resto con SOLO_DUENO). */
export async function deactivateSupplier(id: string): Promise<void> {
  const { error } = await supabase
    .from('suppliers')
    .update({ is_active: false })
    .eq('id', id)
  if (error) throw new Error(mensajeErrorProveedor(error))
}

// ── Saldo a favor de proveedores (mig 053 backend + 054 create) ───────────────
// Todos los WRITES van por RPC SECURITY DEFINER (la RLS bloquea insert/update directo). Los READS
// son null-safe (devuelven [] ante error/permiso) para no romper la carga de Caja. Las tablas no
// están en supabase.gen.ts → cast acotado de supabase.rpc (mismo patrón que delete_movement_cascade).
import type { SupplierCredit, CreditApplication } from '../types/database'
type RpcInvoke = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>
// OJO: `.bind(supabase)` es obligatorio. Asignar `supabase.rpc` a una const DESESTACA el método
// (pierde `this`) → supabase-js hace `this.rest.…` con this=undefined → "Cannot read properties of
// undefined (reading 'rest')". El wrapper del cascade NO tiene el bug porque es llamada inline, no const.
// `?.` = guarda de carga: estas 2 líneas corren al IMPORTAR el módulo; varios tests mockean
// `./supabase` parcialmente (sin `.rpc`/`.from`) y `undefined.bind` tiraría al importar. Con `?.`
// degradan a undefined (esos tests nunca llaman crédito); el cliente real SIEMPRE trae los métodos.
const rpc = supabase.rpc?.bind(supabase) as unknown as RpcInvoke
// Las tablas nuevas (mig 053) no están en supabase.gen.ts (no regeneramos el archivo); cast acotado
// de supabase.from para poder leerlas. Solo SELECT — todo write va por RPC (la RLS bloquea el resto).
// Mismo trap de `this` → mismo `.bind(supabase)` (con la misma guarda `?.` de carga).
type FromSelect = { select: (cols: string) => PromiseLike<{ data: unknown; error: { message: string } | null }> }
const fromAny = supabase.from?.bind(supabase) as unknown as (table: string) => FromSelect

export async function getSupplierCredits(): Promise<SupplierCredit[]> {
  try {
    const { data, error } = await fromAny('supplier_credits').select('*')
    return error ? [] : ((data ?? []) as SupplierCredit[])
  } catch { return [] }
}
export async function getCreditApplications(): Promise<CreditApplication[]> {
  try {
    const { data, error } = await fromAny('credit_applications').select('*')
    return error ? [] : ((data ?? []) as CreditApplication[])
  } catch { return [] }
}

/** Registra un saldo a favor (sobrepago / nota de crédito). NO mueve plata. gerencia-gated (server-side). */
export async function createSupplierCredit(params: {
  supplier_id: string; origin: string; amount_crc: number; amount_usd?: number; currency?: string
  fecha_origen?: string | null; motivo: string; referencia: string
  source_movement_id?: string | null; document_id?: string | null; client_op_id: string
}): Promise<string> {
  const { data, error } = await rpc('create_supplier_credit', {
    p_supplier_id: params.supplier_id, p_origin: params.origin, p_amount_crc: params.amount_crc,
    p_amount_usd: params.amount_usd ?? 0, p_currency: params.currency ?? 'CRC',
    p_fecha_origen: params.fecha_origen ?? null, p_motivo: params.motivo, p_referencia: params.referencia,
    p_source_movement_id: params.source_movement_id ?? null, p_document_id: params.document_id ?? null,
    p_client_op_id: params.client_op_id,
  })
  if (error) throw new Error(error.message)
  return data as string
}

/** Aplica un crédito a una factura (idempotente por client_op_id). NO muta amount_crc. gerencia-gated. */
export async function applySupplierCredit(params: {
  credit_id: string; movement_id: string; amount: number; client_op_id: string
}): Promise<string> {
  const { data, error } = await rpc('apply_supplier_credit', {
    p_credit_id: params.credit_id, p_movement_id: params.movement_id,
    p_amount: params.amount, p_client_op_id: params.client_op_id,
  })
  if (error) throw new Error(error.message)
  return data as string
}

/** Borra un crédito. La RPC BLOQUEA si tiene aplicaciones activas (no-reversed). gerencia-gated. */
export async function deleteSupplierCredit(creditId: string, note: string): Promise<void> {
  const { error } = await rpc('delete_supplier_credit', { p_credit_id: creditId, p_note: note })
  if (error) throw new Error(error.message)
}

// ── Cierres del día (2 fases) ─────────────────────────────────
import type { CashCierreDia } from '../types/database'

export async function getCierresDia(date?: string): Promise<CashCierreDia[]> {
  let q = supabase.from('cash_cierres_dia').select('*').order('created_at', { ascending: false })
  if (date) q = q.eq('session_date', date)
  const { data, error } = await q
  if (error) throw new Error(error.message)
  return (data ?? []) as CashCierreDia[]
}

// C3 — email de cortesía al owner con el resumen del cierre COMPLETO. Fire-and-forget:
// functions.invoke reenvía el JWT de la sesión (la Edge Function lo exige y aplica RLS).
// NUNCA lanza — el cierre ya quedó sellado; el email no lo bloquea ni lo rompe.
export async function sendCierreEmail(cierreId: string): Promise<void> {
  try {
    await supabase.functions.invoke('cierre-email', { body: { cierre_id: cierreId } })
  } catch {
    /* si la función no está desplegada o el envío falla, se ignora en silencio */
  }
}

// Etapa 1 — comprobante por email al proveedor al marcar pagado un pendiente. MISMO patrón fire-and-forget:
// functions.invoke reenvía el JWT; la Edge Function 'pago-notificar' EXIGE auth, relee movimiento+proveedor
// server-side (anti-IDOR) y envía por Resend. NUNCA lanza: LA PLATA MANDA — el pago ya quedó pagado; si el
// email falla, `proveedor_notificado_at` queda NULL y la UI ofrece reintento. NO pasar contenido libre.
// (19-nov, dueño) UN correo por pago: se llama UNA vez por proveedor con TODOS los ids pagados en esa acción
// (`{ movimiento_ids }`); la función arma la lista de facturas, la fecha real del pago y lo pagado con crédito.
// Pase: primero la Edge nueva (acepta los dos formatos), después esta app. Red de seguridad por si la app llega
// antes: la Edge vieja contesta 400 «Falta movimiento_id» al formato nuevo → se cae a una llamada por id (lo de antes).
export const MENSAJE_EDGE_VIEJA = 'Falta movimiento_id'

async function esEdgeVieja(error: unknown): Promise<boolean> {
  const ctx = (error as { context?: unknown } | null)?.context
  if (!ctx || typeof (ctx as Response).clone !== 'function') return false
  const r = ctx as Response
  if (r.status !== 400) return false
  try {
    const body = await r.clone().json() as { error?: unknown }
    return body?.error === MENSAJE_EDGE_VIEJA
  } catch { return false }
}

/** Devuelve si la función contestó que el correo salió (`false` = no salió o no se sabe). */
export async function sendPagoProveedorEmail(movementIds: string[]): Promise<boolean> {
  const ids = [...new Set(movementIds.filter(Boolean))]
  if (!ids.length) return false
  try {
    const { data, error } = await supabase.functions.invoke('pago-notificar', { body: { movimiento_ids: ids } })
    if (error && await esEdgeVieja(error)) {
      for (const id of ids) {
        try { await supabase.functions.invoke('pago-notificar', { body: { movimiento_id: id } }) } catch { /* idem */ }
      }
    }
    return !error && (data as { ok?: unknown } | null)?.ok === true
  } catch {
    /* función no desplegada / sin RESEND_API_KEY / envío falló → se ignora; queda para reintento */
    return false
  }
}

// Último cierre COMPLETO anterior a una fecha — para el carryover de la
// caja de proveedores (sep_diaria) a la apertura del día siguiente.
export async function getPreviousCierre(beforeDate: string): Promise<CashCierreDia | null> {
  const { data, error } = await supabase
    .from('cash_cierres_dia')
    .select('*')
    .eq('tipo', 'completo')
    .lt('session_date', beforeDate)
    .order('session_date', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) return null
  return (data as CashCierreDia | null) ?? null
}

export async function saveCierreParcial(cierre: Omit<CashCierreDia,'id'|'created_at'|'updated_at'>): Promise<CashCierreDia> {
  const { data, error } = await supabase
    .from('cash_cierres_dia')
    .insert({ ...cierre, updated_at: new Date().toISOString() })
    .select().single()
  if (error) {
    // UNIQUE(session_date) (mig 071): ya hay un cierre de ese día → el mediodía ya está sellado
    // (doble «Confirmar», reintento tras timeout u otro dispositivo). Mensaje claro, no técnico.
    if ((error as { code?: string }).code === '23505') {
      throw new Error(`El mediodía del ${cierre.session_date} ya está sellado. Recargá la pantalla para verlo.`)
    }
    throw new Error(error.message)
  }
  return data as CashCierreDia
}

// RPC sin tipos generados (mig 071): mismo cast acotado que deleteCashMovement.
type RpcConSignal = (fn: string, args: Record<string, unknown>) =>
  { abortSignal: (s: AbortSignal) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }> }
// `bind`: supabase.rpc usa `this` (el cliente). Suelta, pierde el `this` y revienta con
// «Cannot read properties of undefined (reading 'rest')» — lo encontró la prueba real en staging.
const rpcConSignal = () => supabase.rpc.bind(supabase) as unknown as RpcConSignal

// Cierre del día (Fase 2) ATÓMICO — mig 071, RPC `cerrar_dia_completo`: la fila del cierre, las
// ventas en efectivo, el retiro a banco y el ajuste de la diferencia se escriben en UNA transacción
// de la base, o nada. Los montos los calcula CashCierre exactamente como antes; la RPC escribe las
// MISMAS filas que antes escribían updateCierreCompleto + recordCierreSales/Retiro/Ajuste.
// `client_op_id`: el mismo en los reintentos del mismo cierre → la base no duplica.
export async function cerrarDiaCompleto(params: {
  fecha:         string
  client_op_id:  string
  exchange_rate: number
  cierre: Pick<CashCierreDia, 'vn_crc' | 'vn_usd' | 'propinas_n_crc' | 'otros_n_crc' | 'ef_real_n_crc'
    | 'sep_diaria_crc' | 'sep_diaria_usd' | 'sep_registradora_crc' | 'sep_registradora_usd'
    | 'remanente_crc' | 'remanente_usd' | 'diferencia_crc' | 'ajuste_tipo' | 'ajuste_motivo' | 'notas' | 'tipo_cambio'>
    // Conteo ciego (mig 074): el PRIMER conteo si hubo reconteo; null si no hubo.
    & { primer_conteo_crc: number | null; primer_conteo_usd: number | null }
  ventas:     { mediodia: { crc: number; usd: number }; noche: { crc: number; usd: number } }
  retiro_crc: number
  ajuste:     { crc: number; usd: number; motivo: string }
}): Promise<{ cierre_id: string; idempotente: boolean }> {
  const { data, error } = await withWriteTimeout(signal => rpcConSignal()('cerrar_dia_completo', {
    p_fecha:         params.fecha,
    p_client_op_id:  params.client_op_id,
    p_cierre:        params.cierre,
    p_ventas:        [
      { turno: 'Mediodía', ...params.ventas.mediodia },
      { turno: 'Noche',    ...params.ventas.noche },
    ],
    p_retiro_crc:    params.retiro_crc,
    p_ajuste:        params.ajuste,
    p_exchange_rate: params.exchange_rate,
  }).abortSignal(signal))
  if (error) throw new Error(error.message)
  return data as { cierre_id: string; idempotente: boolean }
}

// Deshacer el cierre del día ATÓMICO — mig 071, RPC `deshacer_cierre_dia`: ventas + retiro + ajuste
// + fila del cierre en una transacción. owner/manager directo; cajero con la contraseña de gerencia
// verificada EN EL SERVIDOR (verify_manager, misma regla que mig 044).
export async function deshacerCierreDia(fecha: string, managerEmail?: string, managerPassword?: string): Promise<void> {
  const args: Record<string, unknown> = { p_fecha: fecha }
  if (managerEmail && managerPassword) { args.p_manager_email = managerEmail; args.p_manager_password = managerPassword }
  const { error } = await withWriteTimeout(signal => rpcConSignal()('deshacer_cierre_dia', args).abortSignal(signal))
  if (error) throw new Error(`No se pudo deshacer el cierre del ${fecha}: ${error.message}`)
}

// Deshacer el cierre del día (error de fecha / empezar de nuevo): borra los
// cierres de esa fecha y los movimientos que generó (ventas del cierre + retiro +
// ajuste de diferencia). El ajuste DEBE borrarse acá: si quedara, re-cerrar el día
// arrastraría/duplicaría la corrección (Opción B). Mismo delete plano que ventas/retiro
// (movimientos generados por el propio cierre, sin inventario ligado → sin cascada).
export async function discardCierreDia(date: string): Promise<void> {
  // Cada delete chequea su error (05/11): antes los 3 primeros se tragaban el fallo y el
  // «Deshacer cierre» decía «✓ Cierre deshecho» aunque las filas siguieran ahí.
  const borrar = async (label: string, run: () => PromiseLike<{ error: { message: string } | null }>) => {
    const { error } = await run()
    if (error) throw new Error(`No se pudo deshacer el cierre del ${date} (${label}): ${error.message}`)
  }
  await borrar('ventas del cierre', () => supabase.from('cash_movements').delete().eq('subcategory', 'Ventas cierre').like('description', `%${date}`))
  await borrar('retiro', () => supabase.from('cash_movements').delete().eq('description', `Retiro dueños a banco ${date}`))
  await borrar('ajuste de diferencia', () => supabase.from('cash_movements').delete().eq('subcategory', 'Ajuste de cierre').like('description', `Ajuste de cierre ${date}%`))
  await borrar('cierre', () => supabase.from('cash_cierres_dia').delete().eq('session_date', date))
}

const COLS_BORRABLE = 'id, session_id, created_at, subcategory, description, amount_crc, amount_usd, movement_type'

// Vista previa del «Borrar TODO el día»: qué se borraría y qué NO (filas cargadas ese día pero de
// otro día operativo). Criterio y casos reales en `modules/cash/borrarDia.ts`. Solo lectura.
export async function previewDiaCompleto(date: string): Promise<PlanBorradoDia> {
  const { data: sess, error: eSess } = await withWriteTimeout(signal => supabase.from('cash_sessions').select('id, session_date').eq('session_date', date).abortSignal(signal))
  if (eSess) throw new Error(eSess.message)
  const sesiones = (sess ?? []) as { id: string; session_date: string }[]
  const sesionFecha = new Map(sesiones.map(s => [s.id, s.session_date]))

  let filasTurno: MovimientoBorrable[] = []
  if (sesiones.length) {
    const { data, error } = await withWriteTimeout(signal => supabase.from('cash_movements').select(COLS_BORRABLE).in('session_id', sesiones.map(s => s.id)).abortSignal(signal))
    if (error) throw new Error(error.message)
    filasTurno = (data ?? []) as MovimientoBorrable[]
  }

  // Candidatas sin turno: (a) creadas ese día calendario CR — lo que miraba el criterio viejo,
  // para poder AVISAR de las ajenas — y (b) con la fecha en la descripción — un cierre sellado
  // después de medianoche se creó el día siguiente pero pertenece a éste.
  const next = new Date(date + 'T00:00:00Z'); next.setUTCDate(next.getUTCDate() + 1)
  const nextStr = next.toISOString().slice(0, 10)
  const { data: porCreacion, error: eA } = await withWriteTimeout(signal => supabase.from('cash_movements').select(COLS_BORRABLE)
    .is('session_id', null)
    .gte('created_at', `${date}T06:00:00Z`).lt('created_at', `${nextStr}T06:00:00Z`)
    .abortSignal(signal))
  if (eA) throw new Error(eA.message)
  const { data: porDescripcion, error: eB } = await withWriteTimeout(signal => supabase.from('cash_movements').select(COLS_BORRABLE)
    .is('session_id', null)
    .like('description', `%${date}%`)
    .abortSignal(signal))
  if (eB) throw new Error(eB.message)

  return planBorradoDia(date, filasTurno,
    [...((porCreacion ?? []) as MovimientoBorrable[]), ...((porDescripcion ?? []) as MovimientoBorrable[])],
    sesionFecha)
}

// Reset COMPLETO de un día (recargar de cero SIN duplicar): borra el cierre + TODOS los
// movimientos del día (los de los turnos de esa fecha + los a nivel día) + los turnos de
// caja de esa fecha. NO toca las propinas asignadas (tip_sessions / tip_entries); SÍ borra los
// movimientos de PAGO de propinas del día (son movimientos de caja). Acción destructiva
// explícita (la dispara el usuario con confirmación + autorización de gerencia).
//
// Los MOVIMIENTOS se borran UNO POR UNO por la cascada (deleteCashMovement → RPC
// delete_movement_cascade), NO con un `.delete()` plano: un delete crudo deja
// accounting_entries huérfanos (source_id a un movimiento inexistente, sin reversa) e
// inventory_review_task sin descartar, sin auditoría (mismo bug que arregló mig 039 para el
// borrado por movimiento). El cierre (paso 3) y las sesiones (paso 4) SÍ van por `.delete()`
// crudo: no tocan el libro contable. ORDEN: movimientos por la RPC PRIMERO, recién después
// cierre y sesiones. Es secuencial: si una llamada falla, se frena y se propaga indicando
// cuántos movimientos se borraron (parcial recuperable: volver a correrlo termina el borrado).
// `managerEmail/managerPassword` (mig 044) los pasa el cajero; owner/manager logueado no.
//
// Selección por DÍA OPERATIVO (fix 05/11, ver `modules/cash/borrarDia.ts`), no por `created_at`:
// el criterio viejo borró filas de cierres de otro día el 20/07 y el 20/10. `idsConfirmados` son
// los ids que la persona vio en la vista previa: si el plan recalculado acá no coincide (alguien
// cargó o borró algo en el medio), no se borra nada y se pide volver a confirmar.
export async function discardDiaCompleto(date: string, managerEmail?: string, managerPassword?: string, idsConfirmados?: string[]): Promise<void> {
  const note = `Borrado de día completo ${date}`
  let deleted = 0
  // Propaga el error sin tragarlo, anotando el conteo parcial para que la UI avise.
  const failPartial = (e: unknown): never => {
    const msg = e instanceof Error ? e.message : String(e)
    throw new Error(`Borrado parcial: se borraron ${deleted} movimiento(s) antes de fallar (${msg}). Volvé a correr "Borrar TODO el día" para terminar.`)
  }
  const cascadeDelete = async (id: string) => {
    try { await deleteCashMovement(id, note, managerEmail, managerPassword); deleted++ }
    catch (e) { failPartial(e) }
  }

  const plan = await previewDiaCompleto(date)
  if (idsConfirmados) {
    const a = [...plan.borrar.map(f => f.id)].sort().join(',')
    const b = [...idsConfirmados].sort().join(',')
    if (a !== b) throw new Error(`Los movimientos del ${date} cambiaron desde la vista previa. No se borró nada: volvé a abrir "Borrar TODO el día" para ver la lista actualizada.`)
  }

  // 1) Movimientos de turnos de esa fecha · 2) movimientos sin turno de ese DÍA OPERATIVO —
  // por la cascada (RPC), uno por uno, turnos primero. Las ajenas (otro día operativo) NO se tocan.
  for (const f of plan.borrar.filter(f => f.origen === 'turno')) await cascadeDelete(f.id)
  for (const f of plan.borrar.filter(f => f.origen === 'dia')) await cascadeDelete(f.id)

  // 3) Cierre del día — `.delete()` crudo (no toca el libro contable). Ahora chequea el error.
  const { error: e3 } = await withWriteTimeout(signal => supabase.from('cash_cierres_dia').delete().eq('session_date', date).abortSignal(signal))
  if (e3) throw new Error(`Se borraron ${deleted} movimiento(s) pero NO el cierre del ${date}: ${e3.message}`)
  // 4) Turnos de caja de esa fecha — `.delete()` crudo
  const { error: e4 } = await withWriteTimeout(signal => supabase.from('cash_sessions').delete().eq('session_date', date).abortSignal(signal))
  if (e4) throw new Error(e4.message)
}

export async function updateCierreCompleto(id: string, updates: Partial<CashCierreDia>): Promise<void> {
  const { error } = await supabase
    .from('cash_cierres_dia')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', id)
  if (error) throw new Error(error.message)
}
