/**
 * Club Satori — acceso a datos (mig 075). Las tablas `club_*` no están en
 * supabase.gen.ts: cast acotado de `supabase.from` / `supabase.rpc`.
 * TODA escritura va por funciones SECURITY DEFINER (la RLS bloquea el resto).
 */
import { supabase } from './supabase'
import { compararLocales, localPorDefecto } from '../utils/ordenLocales'

type PgError = { message: string; hint?: string | null; code?: string } | null
type RpcInvoke = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: PgError }>
interface Q<T> extends PromiseLike<{ data: T[] | null; error: PgError }> {
  select(cols: string): Q<T>
  eq(col: string, v: unknown): Q<T>
  order(col: string, o?: { ascending?: boolean }): Q<T>
  limit(n: number): Q<T>
  update(v: Record<string, unknown>): Q<T>
}
// `.bind(supabase)`: sin `this` supabase-js revienta (ver cash.ts). `?.`: tests que mockean parcial.
const rpc = supabase.rpc?.bind(supabase) as unknown as RpcInvoke
const from = supabase.from?.bind(supabase) as unknown as <T>(table: string) => Q<T>

// ── LC-ML: local con el que trabaja la pantalla del Club ────────────────────
// null = la base usa el único local con el Club activo (con dos o más, pide elegir). Se recuerda por navegador.
const CLAVE_LOCAL = 'club.local'
let localClub: string | null = (() => { try { return localStorage.getItem(CLAVE_LOCAL) } catch { return null } })()
export const localActual = (): string | null => localClub
export function elegirLocal(id: string | null): void {
  localClub = id
  try { if (id) localStorage.setItem(CLAVE_LOCAL, id); else localStorage.removeItem(CLAVE_LOCAL) } catch { /* sin storage */ }
}

// ── Tipos ────────────────────────────────────────────────────────────────────
export type TipoMiembro = 'referente' | 'concierge_pm' | 'equipo' | 'socio' | 'turista'
export type TipoNegocio = 'hotel' | 'tienda' | 'host' | 'delivery' | 'concierge' | 'otro'

export interface ClubMiembro {
  id: string; tipo: TipoMiembro; nombre: string; negocio_id: string | null
  estado: 'activo' | 'baja'; origen: string; created_at: string
  /** Local del alta (Club compartido: el socio vale en todos los locales encendidos). */
  location_id?: string
}
export interface ClubSaldo {
  miembro_id: string; personas: number; creditos: number
  personas_proximo_credito: number; ultima_actividad: string | null
}
export interface ClubNegocio { id: string; nombre: string; tipo: TipoNegocio; activo: boolean; created_at: string }
export interface ClubMovimiento {
  id: string; tipo: 'tarjeta' | 'canje' | 'vencimiento' | 'ajuste' | 'restitucion'
  personas: number; creditos: number | null; factura_pos: string | null
  fecha_visita: string; nota: string | null; origen: string
}
export interface ClubContacto {
  miembro_id: string; telefono: string | null; email: string | null
  optin_whatsapp: boolean; optin_email: boolean
}
export interface ClubConfig {
  personas_por_credito: number; canje_min: number; canje_paso: number; max_creditos_por_visita: number
}

export interface ResolverCupon {
  tipo: 'cupon'
  datos: { codigo: string; estado: 'vigente' | 'usado' | 'vencido' | 'anulado'; vence_en: string
           usado_en: string | null; referente_id: string; referente: string; referente_estado: 'activo' | 'baja' }
}
export interface ResolverReferente {
  tipo: 'referente'
  datos: { id: string; nombre: string; tipo_miembro: TipoMiembro; negocio: string | null; estado: 'activo' | 'baja'
           personas: number; creditos: number; personas_proximo: number; personas_por_credito: number
           /** (08-nov) para mostrar créditos y colones juntos, como el pase. */
           valor_credito_crc?: number
           canjeado_hoy: number; canje_min: number; canje_paso: number; max_creditos_por_visita: number
           /** CLUB-AUD-26: tarjeta vieja (`tarjeta_manual`) habilitada en este local (staging sí, prod no). */
           tarjeta_manual_activa?: boolean
           /** D7 A (mig 157): cuenta del equipo → sin créditos ni canje; `personas_mes` = personas registradas en el mes. */
           sin_creditos?: boolean; personas_mes?: number }
}
/** R-01: el código de canje (/k/) del portal. Los mismos datos del referente, más el estado del código. */
export interface ResolverCanje {
  tipo: 'canje'
  datos: ResolverReferente['datos'] & { codigo_canje: string; codigo_estado: 'vigente' | 'vencido' | 'usado' | 'reemplazado'
                                         codigo_vence_en: string }
}
/** LC-A1: QR fijo del socio (/s/). Solo identifica (10 % y cortesía); nunca da créditos. */
export interface ResolverSocio {
  tipo: 'socio'
  datos: { id: string; nombre: string; persona_estado: 'activo' | 'baja'; estado: 'pendiente' | 'activo' | 'baja'
           desde: string; alta_por: string; provisional_hasta: string | null; es_anfitrion: boolean }
}
export type ResolverResultado = ResolverCupon | ResolverReferente | ResolverCanje | ResolverSocio | { tipo: 'desconocido'; datos: Record<string, never> }

export interface BusquedaFila {
  id: string; nombre: string; negocio: string | null; tipo: TipoMiembro; estado: 'activo' | 'baja'
  personas: number | null; creditos: number | null
}
export interface Saldo { personas: number; creditos: number }

// ── Errores ──────────────────────────────────────────────────────────────────
export const MSG_REFERENTE_INACTIVO = 'Referente dado de baja: seguí con la cuenta sin crédito'
/** 176: el manager con una ficha (miembro, cupón, canje…) de un local que no es suyo. La base dice «Ficha de otro local». */
export const MSG_FICHA_OTRO_LOCAL = 'Esta ficha es de otro local: la atiende el manager de ese local o el owner.'

/** Error de la API con bandera de red: si es de red, el p_op se reusa en el reintento. */
export class ClubError extends Error {
  readonly esRed: boolean
  readonly codigo: string | null
  /** El código que mandó la base (SQLSTATE o PGRST…), tal cual; null si no contestó la base. */
  readonly pg: string | null
  constructor(message: string, esRed: boolean, codigo: string | null = null, pg: string | null = null) {
    super(message); this.esRed = esRed; this.codigo = codigo; this.pg = pg
  }
}

const RE_RED = /failed to fetch|networkerror|network request failed|load failed|fetch failed|timeout|timed out|aborted/i

/**
 * (16-nov, decisión del dueño) Nombre único para el personal: «Tarjeta vieja». Algunos avisos del servidor (tope diario,
 * interruptor apagado) todavía dicen «tarjeta física»; se cambia SOLO el texto que se ve, nunca la base ni los valores.
 */
export const conNombreTarjetaVieja = (msg: string): string =>
  msg.replace(/([Tt])arjeta f[ií]sica/g, (_, t: string) => `${t}arjeta vieja`).replace(/TARJETA F[IÍ]SICA/g, 'TARJETA VIEJA')

export function aClubError(e: unknown): ClubError {
  if (e instanceof ClubError) return e
  const msg = e instanceof Error ? e.message : (e as { message?: string } | null)?.message ?? String(e)
  const pg = (e as { code?: string } | null)?.code || null
  if (msg === 'REFERENTE_INACTIVO') return new ClubError(MSG_REFERENTE_INACTIVO, false, 'REFERENTE_INACTIVO', pg)
  if (RE_RED.test(msg)) return new ClubError('Sin conexión. Reintentá: no se va a duplicar.', true, null, pg)
  if (/ficha de otro local/i.test(msg)) return new ClubError(MSG_FICHA_OTRO_LOCAL, false, 'FICHA_OTRO_LOCAL', pg)
  if (/permission denied|sin permiso/i.test(msg)) return new ClubError('Tu usuario no tiene permiso para esto: pedile a un manager.', false, null, pg)
  return new ClubError(conNombreTarjetaVieja(msg), false, null, pg)
}

async function llamar<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  let res: { data: unknown; error: PgError }
  try {
    res = await rpc(fn, args)
  } catch (e) {
    throw aClubError(e)
  }
  if (res.error) throw aClubError(res.error)
  return res.data as T
}

async function leer<T>(q: Q<T>): Promise<T[]> {
  let res: { data: T[] | null; error: PgError }
  try { res = await q } catch (e) { throw aClubError(e) }
  if (res.error) throw aClubError(res.error)
  return res.data ?? []
}

const primero = <T>(d: T | T[]): T => (Array.isArray(d) ? d[0] : d)

// ── Caja ─────────────────────────────────────────────────────────────────────
export const resolverQR = (texto: string) => llamar<ResolverResultado>('club_resolver', { p_texto: texto })

/**
 * Referencia al PoS para el piloto (decisiones del dueño, 06 y 07-nov): la clave de cruce es el PEDIDO.
 * La caja elige el pedido abierto del puente; el servidor guarda el pedido y la hora del escaneo, y el
 * cruce es la primera factura con ese pedido cerrada después del escaneo (tope 18 h).
 * Plan B, si el pedido ya se cerró: elegir la factura de la lista de las últimas 2 h (cruce exacto). Solo en la tarjeta
 * física (mig 174): las cobradas HOY (día CR) o buscarla por los últimos dígitos del tiquete, hasta 3 días CR atrás.
 */
export type PosRef =
  | { modo: 'pedido'; pedido: string; clave?: string | null; area?: string | null; mesa: string | null; total: number | null }
  | { modo: 'factura'; numero_factura: string; area?: string | null; mesa: string | null; total: number; hora: string }
/** La mesa es (área, mesa): la mesa 3 del área '3' no es la mesa 3 del área 'M'. */
export interface PedidoAbierto {
  /** CLUB-AUD-31: `pedido:<fecha>:<n>` (el número se reinicia cada día). */
  pedido: string; clave?: string | null; area?: string | null; mesa: string | null; salonero: string | null; total_crc: number | null; pax: number | null
  actualizado: string
}
export interface FacturaReciente {
  numero_factura: string; hora: string; total_crc: number; area?: string | null; mesa: string | null; pedido: string | null
  /** Consecutivo de la factura electrónica (20 dígitos, mig 081): el número del tiquete. */
  consecutivo_fe?: string | null
  /** S0b: 'C' cerrada; 'R' cobrada, falta el cierre de caja (vale igual para registrar). */
  estado?: string | null
  /** Mig 174: la factura ya tiene una tarjeta o un cupón cargado (no se puede usar otra vez para eso). */
  usada?: boolean | null
}
/** S0b: la marca de una factura del plan B que todavía no pasó el cierre de caja (null si está cerrada). */
export const marcaFactura = (f: Pick<FacturaReciente, 'estado'>) =>
  f.estado === 'R' ? 'Cobrada, falta el cierre de caja: vale igual' : null
export const getPedidosAbiertos = (local: string | null = localClub) => llamar<PedidoAbierto[]>('club_pedidos_abiertos', { p_location: local })
export const getFacturasRecientes = (local: string | null = localClub) => llamar<FacturaReciente[]>('club_facturas_recientes', { p_location: local })
/** Mig 174: búsqueda mínima por tiquete (los últimos dígitos del consecutivo FE). */
export const MIN_DIGITOS_TIQUETE = 4
/** Solo los dígitos de lo que tipeó la caja («…12345», «1 2345» → «12345»). */
export const digitosTiquete = (s: string) => s.replace(/\D/g, '').slice(0, 20)
/**
 * Mig 174 (plan B): sin búsqueda, las facturas cobradas HOY (día CR) del local, más recientes primero; con búsqueda
 * (4 a 20 dígitos del final del tiquete), las de hoy y los 3 días CR anteriores. Cada una trae `usada`.
 */
export const buscarFacturas = (buscar: string | null, local: string | null = localClub) =>
  llamar<FacturaReciente[]>('club_facturas_buscar', { p_buscar: buscar ? digitosTiquete(buscar) : null, p_location: local })
/** Mig 174: qué decirle a la caja si la búsqueda no trae nada. */
export const MSG_TIQUETE_NO_APARECE =
  'No aparece ninguna factura con ese número. Revisá: ¿es de otro local? ¿la anularon? ¿tiene más de 3 días? Si es así, pedile al owner un ajuste.'

const colones = (n: number | null | undefined) => `₡${Math.round(Number(n ?? 0)).toLocaleString('de-DE')}`
const horaCR = (iso: string) => new Date(iso).toLocaleTimeString('es-CR', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Costa_Rica' })

export const posDePedido = (p: PedidoAbierto): PosRef =>
  ({ modo: 'pedido', pedido: p.pedido, clave: p.clave ?? null, area: p.area ?? null, mesa: p.mesa, total: p.total_crc == null ? null : Number(p.total_crc) })
export const posDeFactura = (f: FacturaReciente): PosRef =>
  ({ modo: 'factura', numero_factura: f.numero_factura, area: f.area ?? null, mesa: f.mesa, total: Number(f.total_crc), hora: f.hora })
/** «Área 3 · Mesa 4» (o «Mesa 4» si no hay área; null si no hay mesa). */
export const describirMesa = (area: string | null | undefined, mesa: string | null | undefined) =>
  mesa ? [area ? `Área ${area}` : null, `Mesa ${mesa}`].filter(Boolean).join(' · ') : null
/** Lo que se manda al servidor: solo la clave. Mesa, total y hora los pone el servidor desde el puente. */
export const posParaServidor = (p: PosRef) =>
  p.modo === 'pedido' ? { modo: 'pedido', pedido: p.pedido, ...(p.clave ? { clave: p.clave } : {}) } : { modo: 'factura', numero_factura: p.numero_factura }
/** «Pedido 14 · Área 3 · Mesa 4 · ₡48.500» */
export const describirPedido = (p: Pick<PedidoAbierto, 'pedido' | 'mesa' | 'total_crc'> & { area?: string | null }) =>
  [`Pedido ${p.pedido}`, describirMesa(p.area, p.mesa), p.total_crc == null ? 'sin total' : colones(p.total_crc)]
    .filter(Boolean).join(' · ')
/** «19:21 · ₡48.500 · Mesa 20 · tiquete …6197» (los últimos 4 del consecutivo, si llegó) */
export const describirFactura = (f: Pick<FacturaReciente, 'hora' | 'total_crc' | 'mesa'> & { area?: string | null; consecutivo_fe?: string | null }) =>
  [horaCR(f.hora), colones(f.total_crc), describirMesa(f.area, f.mesa),
   f.consecutivo_fe ? `tiquete …${f.consecutivo_fe.slice(-4)}` : null].filter(Boolean).join(' · ')
export const describirPos = (p: PosRef) =>
  p.modo === 'pedido'
    ? describirPedido({ pedido: p.pedido, area: p.area, mesa: p.mesa, total_crc: p.total })
    : `factura de las ${describirFactura({ hora: p.hora, total_crc: p.total, area: p.area, mesa: p.mesa })}`

/** `pendientes` > 0: anfitrión nuevo sobre el tope del mes → esas personas esperan la aprobación de gerencia (LC-A4.4). */
export const usarCupon = async (codigo: string, personas: number, pos: PosRef, op: string) =>
  primero(await llamar<Array<Saldo & { miembro_id: string; pendientes: number }>>('club_cupon_usar',
    { p_codigo: codigo, p_personas: personas, p_factura: null, p_op: op, p_pos: posParaServidor(pos) }))

/** Resultado del canje. Un código equivocado no es un error de red: vuelve en `error` (queda anotado el intento). */
export interface ResultadoCanje extends Saldo { movimiento: string | null; error: string | null }
const sinError = (r: ResultadoCanje) => { if (r?.error) throw new ClubError(r.error, false); return r }

/** R-01: el canje exige el código de canje que el referente genera en su portal (10 min, un uso). */
export const canjear = async (miembro: string, codigoCanje: string, creditos: number, pos: PosRef, op: string) =>
  sinError(primero(await llamar<ResultadoCanje[]>('club_canje', { p_miembro: miembro, p_codigo_canje: codigoCanje, p_creditos: creditos,
                                                                  p_factura: null, p_op: op, p_pos: posParaServidor(pos) })))

/** Respaldo sin celular (solo owner o manager), con nota obligatoria. */
export const canjeAprobado = async (miembro: string, creditos: number, pos: PosRef, op: string, nota: string) =>
  sinError(primero(await llamar<ResultadoCanje[]>('club_canje_aprobado', { p_miembro: miembro, p_creditos: creditos, p_factura: null,
                                                                           p_op: op, p_pos: posParaServidor(pos), p_nota: nota })))

/** Aviso al referente del canje recién hecho: link de WhatsApp (null si no tiene teléfono). */
export const avisoCanje = async (movimiento: string): Promise<string | null> => {
  const r = await llamar<{ tel: string; texto: string } | null>('club_canje_aviso', { p_movimiento: movimiento })
  return r?.tel ? `https://wa.me/${r.tel}?text=${encodeURIComponent(r.texto)}` : null
}

/** «Buscar» → la ficha del referente (sin canje, igual que el /r/). La caja no lee el código (CLUB-AUD-30). */
export const resolverMiembro = (id: string) => llamar<ResolverResultado>('club_resolver_miembro', { p_id: id })
/** Código del QR público: solo owner y manager. */
export const codigoMiembro = (id: string) => llamar<string>('club_miembro_codigo', { p_id: id })

/** Ajuste o restitución (solo owner, nota obligatoria). Idempotente con `op`. */
export const ajustarSaldo = (miembro: string, personas: number, tipo: 'ajuste' | 'restitucion', nota: string, op: string) =>
  llamar<unknown>('club_ajuste', { p_miembro: miembro, p_personas: personas, p_tipo: tipo, p_nota: nota, p_op: op })

export const tarjetaManual = async (miembro: string, personas: number, pos: PosRef, op: string) =>
  primero(await llamar<Saldo[]>('club_tarjeta_manual', { p_miembro: miembro, p_personas: personas, p_factura: null, p_op: op, p_pos: posParaServidor(pos) }))

export const buscar = (q: string) => llamar<BusquedaFila[]>('club_buscar', { p_q: q })
/** Lo mismo que exige `club_buscar`: 3 caracteres (nombre, negocio o los últimos 4 del teléfono). */
export const MIN_CARACTERES_BUSQUEDA = 3
export const consultaBusquedaValida = (q: string) => q.trim().length >= MIN_CARACTERES_BUSQUEDA

/**
 * Piloto (11-nov, puesta al día 16-nov) · «Tarjeta vieja»: ¿la tarjeta vieja (`tarjeta_manual`) está encendida en el local?
 * Lee `club_config.tarjeta_manual_activa` (lectura del staff por RLS, como `getLocalesClub`). Con un local elegido, el de
 * ese local; sin elegir, alguno de los locales con el Club encendido. SOLO decide si se muestra el botón: quien decide si
 * se puede cargar es la base, en `club_tarjeta_manual` (interruptor, topes y excepción), igual que la carga de la ficha del anfitrión.
 */
export const getTarjetaManualActiva = async (local: string | null = localClub): Promise<boolean> => {
  const filas = await leer(from<{ location_id: string; club_activo: boolean; tarjeta_manual_activa: boolean }>('club_config')
    .select('location_id,club_activo,tarjeta_manual_activa').order('location_id'))
  return (local ? filas.filter(f => f.location_id === local) : filas.filter(f => f.club_activo === true))
    .some(f => f.tarjeta_manual_activa === true)
}
/** E14: tope diario de la tarjeta vieja por anfitrión en el local (null si no se sabe). Solo para mostrarlo: lo exige la base. */
export const getTopeTarjetaDia = async (local: string | null = localClub): Promise<number | null> => {
  const filas = await leer(from<{ location_id: string; club_activo: boolean; tarjeta_manual_tope_dia: number | null }>('club_config')
    .select('location_id,club_activo,tarjeta_manual_tope_dia').order('location_id'))
  const delLocal = local ? filas.filter(f => f.location_id === local) : filas.filter(f => f.club_activo === true)
  const tope = delLocal.length === 1 ? delLocal[0].tarjeta_manual_tope_dia : null   // sin local elegido y con varios, no se adivina
  return tope == null ? null : Number(tope)
}

// ── Gestión (owner, manager) ─────────────────────────────────────────────────
export const guardarNegocio = (p: { id: string | null; nombre: string; tipo: TipoNegocio; activo: boolean }) =>
  llamar<string>('club_negocio_guardar', { p_id: p.id, p_nombre: p.nombre, p_tipo: p.tipo, p_activo: p.activo, p_location: localClub })

/** D6 A (163): `mayor_edad` solo cuenta al REACTIVAR a alguien cuyo rol de socio vuelve a activo sin la edad registrada
 *  (club_miembro_guardar_v2 la pide y la registra); en cualquier otro caso la base lo ignora. */
export const guardarMiembro = (p: {
  id: string | null; tipo: TipoMiembro; nombre: string; negocio_id: string | null; estado: 'activo' | 'baja'
  contacto: { telefono: string; email: string; optin_whatsapp: boolean; optin_email: boolean } | null
  mayor_edad?: boolean | null
}) => llamar<string>('club_miembro_guardar_v2', {
  p_id: p.id, p_tipo: p.tipo, p_nombre: p.nombre, p_negocio_id: p.negocio_id, p_estado: p.estado, p_contacto: p.contacto,
  p_mayor_edad: p.mayor_edad ?? null, p_location: localClub,
})

/**
 * Mig 279 (ronda 2, el dueño): el ALTA de un referente nuevo desde Miembros pide lo mismo que el link del negocio
 * (`/e/<token>`): nombre, WhatsApp, correo, permisos, mayor de 18, cumpleaños opcional con permiso y el aviso aceptado.
 * La base valida con la misma función que el link y, si el WhatsApp ya está en el Club, no crea otra ficha.
 * Editar un referente (o dar de alta otro tipo) sigue con `guardarMiembro`.
 */
export const altaReferente = (p: {
  nombre: string; negocio_id: string | null; telefono: string; email: string; optin_whatsapp: boolean; optin_email: boolean
  mayor_edad: boolean; acepto_aviso: boolean; cumple: { dia: number; mes: number } | null
}) => llamar<{ miembro_id: string }>('club_referente_alta', {
  p_datos: {
    nombre: p.nombre, whatsapp: p.telefono, email: p.email, optin_whatsapp: p.optin_whatsapp, optin_email: p.optin_email,
    mayor_edad: p.mayor_edad, acepto_aviso: p.acepto_aviso,
    ...(p.cumple ? { cumple_dia: p.cumple.dia, cumple_mes: p.cumple.mes, cumple_permiso: true } : {}),
  },
  p_negocio_id: p.negocio_id, p_location: localClub,
})

export const regenerarCodigo = async (id: string) =>
  primero(await llamar<Array<{ codigo: string; token_portal: string }>>('club_miembro_regenerar_codigo', { p_id: id }))

export const tokenPortal = (id: string) => llamar<string>('club_miembro_token', { p_id: id })

// ── Lecturas ─────────────────────────────────────────────────────────────────
const COLS_MIEMBRO = 'id,tipo,nombre,negocio_id,estado,origen,created_at,location_id'

export const getMiembros = () => leer(from<ClubMiembro>('club_miembros').select(COLS_MIEMBRO).order('nombre'))
export const getMiembro = async (id: string) =>
  (await leer(from<ClubMiembro>('club_miembros').select(COLS_MIEMBRO).eq('id', id).limit(1)))[0] ?? null
export const getSaldos = () =>
  leer(from<ClubSaldo>('club_saldos').select('miembro_id,personas,creditos,personas_proximo_credito,ultima_actividad'))
export const getNegocios = () => leer(from<ClubNegocio>('club_negocios').select('id,nombre,tipo,activo,created_at').order('nombre'))
export const getMovimientos = (miembro: string) =>
  leer(from<ClubMovimiento>('club_movimientos')
    .select('id,tipo,personas,creditos,factura_pos,fecha_visita,nota,origen')
    .eq('miembro_id', miembro).order('fecha_visita', { ascending: false }).limit(200))
/** Mig 240: una visita del socio para la ficha. `registrada_en` es timestamptz (se muestra en hora CR); `fecha`, el día CR.
 *  `facturas`: números del PoS cruzados con la visita (como el Ranking); vacío = sin factura. Sin montos ni contacto. */
export interface VisitaSocio {
  id: string; registrada_en: string; fecha: string; location_id: string; local: string; facturas: string[]
}
export const VISITAS_POR_PAGINA = 20
/** Mig 240: visitas del socio, la más nueva arriba (owner y manager; manager: solo su local, en la base). Página
 *  siguiente: el cursor de la última fila, `antes` = su `registrada_en` TAL CUAL vino (µs; nunca por `new Date()`) y
 *  `antesId` = su `id` (dos visitas a la misma hora no se saltan). Solo lectura, sin rastro. */
export const getVisitasSocio = async (miembro: string, antes: string | null = null, antesId: string | null = null,
  limite = VISITAS_POR_PAGINA) =>
  (await llamar<VisitaSocio[] | null>('club_socio_visitas',
    { p_miembro: miembro, p_limite: limite, p_antes: antes, p_antes_id: antes ? antesId : null })) ?? []
/** Contacto del miembro (owner, manager). LC-PRIV (Grok 41): solo por la función, que deja rastro en club_auditoria
 *  (quién y cuándo, sin el dato); la tabla ya no se lee directo. */
export const getContacto = async (miembro: string) =>
  primero(await llamar<ClubContacto[]>('club_miembro_contacto_ver', { p_miembro: miembro })) ?? null

/** LC-PRIV (Grok 41): el exporte lo ENTREGA la base (audita y devuelve el reporte); la app solo le da formato. */
export const exportarReporte = (formato: 'csv' | 'html', mes: string, location: string | null) =>
  llamar<ReporteMes>('club_reporte_exportar', { p_mes: mes, p_location: location, p_formato: formato })

export interface ContactoOferta {
  nombre: string | null; whatsapp: string | null; email: string | null; local: string
  aviso_version: string | null; aceptado_en: string; baja_url: string
}
/** (08-nov noche) El dominio del Club es configuración (club_config_global.club_url). */
export const getClubUrl = async (): Promise<string | null> =>
  (await leer(from<{ club_url: string | null }>('club_config_global').select('club_url').limit(1)))[0]?.club_url ?? null

/** Contactos de turistas para ofertas (solo owner): la base audita y devuelve solo los que aceptaron, con su link de baja. */
export const exportarContactosOfertas = (location: string | null) =>
  llamar<ContactoOferta[]>('club_contactos_ofertas_exportar', { p_location: location })

/** Valores de canje habilitados por la config (1, 1,5, 2 con la de hoy). */
export function opcionesCanje(c: Pick<ClubConfig, 'canje_min' | 'canje_paso' | 'max_creditos_por_visita'>): number[] {
  const out: number[] = []
  const paso = Number(c.canje_paso), max = Number(c.max_creditos_por_visita)
  if (!(paso > 0)) return out
  for (let v = Number(c.canje_min); v <= max + 1e-9 && out.length < 20; v = Math.round((v + paso) * 10) / 10) out.push(v)
  return out
}

/** Un id de operación por intento (idempotencia en el servidor). */
export const nuevoOp = (): string =>
  (globalThis.crypto?.randomUUID?.() ??
    'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, ch => {
      const r = (Math.random() * 16) | 0
      return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16)
    }))

export const fmtCreditos = (n: number | null | undefined) =>
  n == null ? '—' : Number(n).toLocaleString('es-CR', { minimumFractionDigits: 0, maximumFractionDigits: 1 })

/** ₡ con punto de miles, igual que el pase («₡36.000»). */
export const fmtColones = (n: number) => '₡' + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')

/** (08-nov) Créditos y colones juntos, como el pase: «1 crédito · ₡10.000», «1,5 créditos · ₡15.000». Sin valor: solo créditos. */
export const fmtCreditosCrc = (creditos: number | null | undefined, valorCredito: number | null | undefined) => {
  if (creditos == null) return '—'
  const c = Number(creditos)
  const u = `${fmtCreditos(c)} ${c === 1 ? 'crédito' : 'créditos'}`
  return valorCredito ? `${u} · ${fmtColones(c * Number(valorCredito))}` : u
}

// ── F1f: excepciones del puente y reporte mensual (owner, manager) ───────────
export type TipoExcepcion = 'PROMO_SIN_CUPON' | 'CUPON_SIN_PROMO' | 'TARJETA_MANUAL' | 'CANJE_SIN_CODIGO' | 'CREDITOS_SIN_CANJE' | 'CANJE_MONTO_DISTINTO' | 'REGISTRO_SIN_FACTURA' | 'SIN_CRUCE'
  | 'VISITA_REPETIDA' | 'PERSONAS_SOBRE_PAX' | 'AMBIGUA'
  // LC-A5
  | 'LC_SIN_REGISTRO' | 'REGISTRO_LC_SIN_856' | 'CANJE_CON_DESCUENTO' | 'DESCUENTO_SIN_RESPALDO' | 'SOCIO_USO_ANOMALO'
  | 'CUPON_AUTOREFERIDO' | 'CORTESIA_DISTINTA' | 'CORTESIA_SIN_SOCIO' | 'CORTESIA_NO_CONFIGURADA' | 'ANFITRION_SOBRE_TOPE'
  | 'SOCIO_ALTA_SIN_CONFIRMAR'
export interface Excepcion {
  tipo: TipoExcepcion; ref: string; fecha: string; factura: string | null; certeza: 'exacta' | 'probable' | 'manual' | 'pendiente_configuracion'
  detalle: Record<string, unknown>; resuelta: boolean; nota: string | null; resuelta_en: string | null
}

export const getExcepciones = (desde: string, hasta: string, local: string | null = localClub) =>
  llamar<Excepcion[]>('club_excepciones', { p_desde: desde, p_hasta: hasta, p_location: local })
export const getExcepcionesAbiertas = (dias = 30, local: string | null = localClub) =>
  llamar<number>('club_excepciones_abiertas', { p_dias: dias, p_location: local })
/** SIN_CRUCE: facturas sin pedido del día del escaneo, para que el manager elija. */
export interface FacturaCandidata {
  numero_factura: string; hora: string; total_crc: number; area: string | null; mesa: string | null; consecutivo_fe: string | null
  misma_mesa: boolean; asignada_a_otro: boolean
}
/** Sin `buscar`: las sin pedido de ese día. Con `buscar`: por los últimos dígitos del consecutivo (3 a 20). */
export const getCandidatasSinCruce = (movimiento: string, buscar?: string) =>
  llamar<FacturaCandidata[]>('club_sin_cruce_candidatas', { p_movimiento: movimiento, p_buscar: buscar?.trim() || null })
export const elegirFacturaSinCruce = (movimiento: string, numeroFactura: string, nota: string) =>
  llamar<string>('club_sin_cruce_elegir', { p_movimiento: movimiento, p_numero_factura: numeroFactura, p_nota: nota.trim() || null })
// Grok 160 (10-nov): la factura R que respaldaba un crédito pasó a X. Alerta PRIORITARIA, arriba en Excepciones, para la
// revisión diaria (owner y manager). No bloquea ni revierte nada.
export interface AlertaPrioritaria {
  id: number; tipo: 'factura_r_anulada'; creado_en: string; miembro: string | null
  detalle: { numero_factura?: string; pedido?: string | null; personas?: number; modo?: string; cupon_id?: string | null; movimiento_id?: string }
  revisada_en: string | null; revisada_nota: string | null
  /** Grok 162: el nombre de quien la revisó (perfil). */
  revisada_por: string | null
}
export const getAlertasPrioritarias = (local: string | null = localClub) =>
  llamar<AlertaPrioritaria[]>('club_alertas_prioritarias', { p_location: local })
/** «Revisado» con nota (3 a 500 caracteres). Devuelve false si ya estaba revisada. Grok 162: no la revisa quien registró el
 *  movimiento ni quien aprobó su pendiente (42501, con el motivo); la revisa otro manager o el owner. */
export const revisarAlerta = (id: number, nota: string) => llamar<boolean>('club_alerta_revisar', { p_id: id, p_nota: nota })
export const resolverExcepcion = (tipo: TipoExcepcion, ref: string, nota: string, local: string | null = localClub) =>
  llamar<boolean>('club_excepcion_resolver', { p_tipo: tipo, p_ref: ref, p_nota: nota, p_location: local })

export interface FilaReporte {
  nombre: string; negocio: string | null; tipo: TipoMiembro
  personas?: number; tarjetas?: number; prom_3m?: number; nuevo_ritmo?: boolean
  creditos?: number; ultima_actividad?: string | null; vence_en?: string
}
export interface ReporteMes {
  mes: string; local: string; local_nombre?: string | null; generado_en: string
  config: { valor_credito_crc: number; personas_por_credito: number; vencimiento_meses: number; pm_pausado: boolean }
  /** Club compartido: visitas de socios en este local (donde ocurrieron) y cuántas de socios anotados en otro local. */
  socios?: { visitas: number; socios: number; con_beneficio: number; de_otro_local: number; socios_de_otro_local: number; altas: number }
  kpis: {
    tarjetas: number; personas: number; creditos_generados: number; canjes: number; creditos_canjeados: number
    valor_canjeado_crc: number; personas_vencidas: number; referentes_con_visitas: number
    cupones_generados: number; cupones_usados: number; saldo_creditos_al_cierre: number; cuentas_con_saldo: number
    anterior: { tarjetas: number; personas: number; canjes: number; creditos_canjeados: number }
  }
  ranking: FilaReporte[]; subiendo: FilaReporte[]; bajando: FilaReporte[]; a_contactar: FilaReporte[]
  dormidos: { cuentas: number; creditos: number; lista: FilaReporte[] }
  nuevos: { cuentas: number; lista: FilaReporte[] }
  /** D7 A (mig 157): el equipo suma personas, no créditos; su saldo de antes quedó congelado, fuera del pasivo.
   *  Los meses cerrados antes de la 157 traen `creditos` (el saldo del equipo, de cuando acumulaba). */
  equipo: { personas_mes: number; tarjetas_mes?: number; congelado_cuentas?: number; congelado_creditos?: number
            congelado_valor_crc?: number; creditos?: number; lista: FilaReporte[] }
  antiguedad: Array<{ tramo: string; cuentas: number; creditos: number; valor_crc: number }>
  pm: { pausado: boolean; nota: string | null; pendiente_crc: number; cargos_mes_crc: number; pagos_mes_crc: number }
  calidad: { abiertas: number; resueltas: number; por_tipo: Record<string, number>; promo_activa: boolean }
  /** CLUB-AUD-04: mes cerrado = reporte congelado (versión y sha256). */
  cerrado?: boolean; version?: number; sha256?: string; cerrado_en?: string; motivo?: string | null
}
export const getReporteMes = (mes: string, local: string | null = localClub) =>
  llamar<ReporteMes>('club_reporte_mes', { p_mes: mes, p_location: local })
/** Vencimiento por inactividad (solo owner): primero simular, después confirmar con el total exacto. */
export interface CandidatoVencer {
  miembro_id: string; nombre: string; tipo: TipoMiembro; personas: number; creditos: number; ultima_actividad: string | null
}
export const simularVencimiento = (corte: string) => llamar<CandidatoVencer[]>('club_vencer_simular', { p_corte: corte })
export const confirmarVencimiento = (corte: string, total: number) =>
  llamar<number>('club_vencer', { p_corte: corte, p_confirmo_total: total })

/** Solo owner. Recerrar (versión nueva) exige motivo. */
export const cerrarMes = (mes: string, motivo: string, local: string | null = localClub) =>
  llamar<ReporteMes>('club_reporte_cerrar', { p_mes: mes, p_motivo: motivo.trim() || null, p_location: local })
// ── LC-ML: multilocal. Los locales salen de club_config; ninguna pantalla nombra un local. ──────────
export interface LocalClub { id: string; nombre: string; activo: boolean }
export const getLocalesClub = async (): Promise<LocalClub[]> =>
  (await leer(from<{ location_id: string; nombre: string | null; club_activo: boolean }>('club_config')
    .select('location_id,nombre,club_activo').order('location_id')))
    .map(r => ({ id: r.location_id, nombre: r.nombre ?? r.location_id, activo: r.club_activo === true }))
    // D16: encendidos primero, Santa Teresa primero, después alfabético (regla única en ordenLocales).
    .sort(compararLocales)
/** 243: owner y contador ven todos los locales; cualquier otro rol, solo los suyos (`club_mis_locales()`; sin local
 *  asignado, ninguno: D-G28-3). Es comodidad de pantalla: la base filtra igual (RLS y funciones del Club). */
export const veTodosLosLocales = (rol: string | null | undefined): boolean => rol === 'owner' || rol === 'contador'
export function localesParaRol(locales: LocalClub[], rol: string | null | undefined, mios: string[] | null): LocalClub[] {
  if (veTodosLosLocales(rol)) return locales
  const set = new Set(mios ?? [])
  return locales.filter(l => set.has(l.id))
}
/** Los ids de los locales del usuario en el Club (`club_mis_locales()`, 243: sin asignación, ninguno). */
export const getMisLocales = () => llamar<string[] | null>('club_mis_locales', {})
/** Los locales del Club que la pantalla le ofrece al usuario: owner y contador, todos; el resto, solo los suyos. */
export async function getLocalesClubParaRol(rol: string | null | undefined): Promise<LocalClub[]> {
  const locales = await getLocalesClub()
  if (veTodosLosLocales(rol)) return locales
  return localesParaRol(locales, rol, await getMisLocales())
}
/** 170/243: si el local recordado en el navegador no es uno de los que el usuario puede usar (p. ej. una tablet compartida
 *  donde el owner dejó otro), elige uno suyo (el primero encendido) antes de leer. Owner y contador: no cambia nada. */
export async function asegurarLocalParaRol(rol: string | null | undefined): Promise<void> {
  if (veTodosLosLocales(rol)) return
  const l = await getLocalesClubParaRol(rol)
  if (localClub && l.some(x => x.id === localClub)) return
  elegirLocal(localPorDefecto(l))
}
/** 158 · El link de reseña de Google de cada local (club-web lo muestra tras usar el cupón). Va aparte de getLocalesClub a
 * propósito: si la app llega antes que la columna, solo falla esto (en «Locales»), no el selector de locales. */
export const getResenasLocales = async (): Promise<Record<string, string | null>> =>
  Object.fromEntries((await leer(from<{ location_id: string; resena_url: string | null }>('club_config')
    .select('location_id,resena_url'))).map(r => [r.location_id, r.resena_url ?? null]))
/** 158 · Solo owner (RLS de club_config; queda en club_config_historial). `null` borra el link. La base solo acepta
 * direcciones de Google (CHECK club_config_resena_url_google); acá se valida antes con la misma expresión. */
export async function setResenaUrl(id: string, url: string | null): Promise<void> {
  const filas = await leer(from<{ location_id: string }>('club_config').update({ resena_url: url }).eq('location_id', id).select('location_id'))
  if (filas.length !== 1) throw new ClubError('Solo el owner carga el link de reseña de un local', false)
}
/** 180 · El link de reservas (OpenTable) de cada local: «Reservar» del portal, botón de la página del cupón y WhatsApp de
 * cumpleaños. Aparte de getLocalesClub, como la reseña: si la app llega antes que la columna, solo falla esto. */
export const getReservasLocales = async (): Promise<Record<string, string | null>> =>
  Object.fromEntries((await leer(from<{ location_id: string; reserva_url: string | null }>('club_config')
    .select('location_id,reserva_url'))).map(r => [r.location_id, r.reserva_url ?? null]))
/** 180 · Solo owner (RLS de club_config; queda en club_config_historial). `null` borra el link. La base solo acepta https
 * de OpenTable (trigger club_config_reserva_url_trg); acá se valida antes con la misma expresión. */
export async function setReservaUrl(id: string, url: string | null): Promise<void> {
  const filas = await leer(from<{ location_id: string }>('club_config').update({ reserva_url: url }).eq('location_id', id).select('location_id'))
  if (filas.length !== 1) throw new ClubError('Solo el owner carga el link de reservas de un local', false)
}
/** Solo owner. Alta de un local: queda APAGADO; con `copiarDe`, arranca con la configuración de ese local. */
export const crearLocal = (p: { id: string; nombre: string; direccion: string | null; mapa: string | null; copiarDe: string | null }) =>
  llamar<string>('club_local_crear', { p_id: p.id, p_nombre: p.nombre, p_direccion: p.direccion, p_mapa: p.mapa, p_copiar_de: p.copiarDe })
/** Solo owner (RLS de club_config). Encender o apagar el Club en un local: un dato, auditado en club_config_historial. */
export async function setClubActivo(id: string, activo: boolean): Promise<void> {
  const filas = await leer(from<{ location_id: string }>('club_config').update({ club_activo: activo }).eq('location_id', id).select('location_id'))
  if (filas.length !== 1) throw new ClubError('Solo el owner enciende o apaga el Club en un local', false)
}

// ── Club → Tablero (mig 160): «¿El Club deja plata?» y pasivo de créditos. Solo totales (owner, manager, contador). ──
export interface TableroLinea { personas: number; creditos: number; crc: number }
export interface TableroGrupo {
  facturas: number; venta_crc: number; personas: number
  tiquete_crc: number | null; personas_por_factura: number | null; por_persona_crc: number | null
}
/** Gente y plata de las MISMAS facturas (mig 315). */
export interface OrigenMesas { facturas: number; personas: number; venta_crc: number }
/**
 * Mig 315: las mesas del Club del mes (socio, tarjeta, cupón o canje), cada factura UNA vez. `personas` son las del PoS (o las
 * que anotó la caja si el PoS no las trae: `facturas_sin_pax`); `venta_crc` es `plata.venta_respaldada_crc`. Los orígenes suman
 * el total exacto. `sin_medir` va aparte: mesas registradas sin factura cerrada.
 */
export interface MesasClub extends OrigenMesas {
  facturas_sin_pax: number
  por_origen: Record<'anfitriones' | 'equipo' | 'socios' | 'canjes', OrigenMesas>
  sin_medir: { mesas: number; personas: number }
}
export interface TableroMes {
  mes: string; local: string; local_nombre: string; parcial: boolean; generado_en: string
  /** El local no tiene facturas del PoS en el mes (p. ej. un local sin el puente): aviso, no error. */
  pos_sin_datos: boolean
  config: { cortesia_costo_pct: number; valor_credito_crc: number; personas_por_credito: number }
  /** Falta si la base todavía no tiene la 315 (los minutos entre el deploy y la migración). */
  mesas?: MesasClub
  plata: {
    /** Venta COBRADA (neta − regalía): base de la tasa. La neta (incluye lo regalado) va de referencia. */
    venta_respaldada_crc: number; venta_respaldada_neta_crc: number; facturas_club: number; facturas_mes: number
    venta_mes_crc: number; venta_mes_neta_crc: number
    descuento_estimado_crc: number; descuento_lineas: number; descuento_facturas: number; lineas_sin_referencia: number
    cortesias_lineas: number; cortesias_unidades: number; cortesias_lista_crc: number; cortesias_costo_crc: number; cortesias_sin_precio: number
    canjes: number; creditos_canjeados: number; canjes_crc: number
    /** Mig 315: canjes de la carga inicial (página vieja) con fecha del mes: fuera del costo. */
    canjes_viejos?: number; canjes_viejos_crc?: number
    costo_total_crc: number; tasa_efectiva_pct: number | null
    por_motivo: Record<'socio' | 'cupon' | 'canje', { facturas: number; venta_crc: number }> & { tarjeta?: { facturas: number; venta_crc: number } }
  }
  regalia: { facturas: number; crc: number; en_canjes_crc: number }
  comparacion: { con_socio: TableroGrupo; sin_socio: TableroGrupo; con_cupon: TableroGrupo }
  pasivo: {
    saldo_inicial: TableroLinea; emitidos: TableroLinea; carga_inicial: TableroLinea; canjeados: TableroLinea
    vencidos: TableroLinea; ajustes: TableroLinea; saldo_final: TableroLinea
    canjeable_creditos: number; cuentas_con_saldo: number
    congelado: TableroLinea & { cuentas: number }
  }
}
/** Cada lectura deja rastro en club_auditoria (quién, mes y local). */
export const getTablero = (mes: string, local: string | null = localClub) =>
  llamar<TableroMes>('club_tablero_mes', { p_mes: mes, p_location: local })
/** Mig 290: la invitación grupal de la 283 (vive en club_invitacion_usos, no en club_movimientos) como línea propia del
 *  Tablero y del reporte mensual. Usos del mes CR (vigentes; los deshechos aparte). `facturas_ya_en_club` /
 *  `venta_ya_en_club_crc`: la parte de su venta que el Tablero YA cuenta en la venta respaldada (socio, tarjeta, cupón o canje),
 *  para no sumarla dos veces. owner, manager de sus locales y contador; deja rastro en club_auditoria. */
export interface InvitacionesMes {
  mes: string; local: string
  ganadas: number; usados: number; deshechos: number; personas: number; creditos: number; monto_crc: number
  usos_sin_factura: number; facturas: number; venta_respaldada_crc: number
  facturas_ya_en_club: number; venta_ya_en_club_crc: number
}
export const getInvitacionesMes = (mes: string, local: string | null = localClub) =>
  llamar<InvitacionesMes>('club_invitaciones_grupales_mes', { p_mes: mes, p_location: local })
/** Solo owner (RLS de club_config). Queda en club_config_historial, como el resto de la configuración. */
export async function setCortesiaCostoPct(local: string, pct: number): Promise<void> {
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) throw new ClubError('El % va de 0 a 100', false)
  const filas = await leer(from<{ location_id: string }>('club_config').update({ cortesia_costo_pct: Math.round(pct * 100) / 100 })
    .eq('location_id', local).select('location_id'))
  if (filas.length !== 1) throw new ClubError('Solo el owner cambia el % de costo de las cortesías', false)
}

// ── Club → Cohortes y Ranking de socios (mig 161, SPEC Club v2 ítems 6 y 7) ──────────────────
/** null en activos_* = «aún no»: la ventana no se cerró para todos los socios de la cohorte. */
export interface CohorteMes {
  mes: string; socios: number; bajas: number; con_2: number; con_4: number
  activos_30: number | null; activos_60: number | null; activos_90: number | null
  visitas: number; visitas_por_socio: number
}
export interface Cohortes {
  local: string; locales: string[]; hoy: string; generado_en: string
  cohortes: CohorteMes[]
  totales: { socios: number; bajas: number; con_2: number; con_4: number; visitas: number; visitas_por_socio: number | null }
}
/**
 * owner, manager y contador. Solo conteos (sin nombres). `local` null = todos los locales que el usuario ve.
 * Rastro: una fila por `apertura` (un id por vez que se abre la pantalla), no por cada cambio de filtro.
 */
export const getCohortes = (local: string | null, apertura: string | null = null) =>
  llamar<Cohortes>('club_cohortes_socios', { p_location: local, p_apertura: apertura })

export interface SocioRanking {
  id: string; nombre: string; local_alta: string; estado: 'activo' | 'baja'; alta: string
  visitas: number; mesas: number; facturas: number; venta_respaldada_crc: number; tiquete_promedio_crc: number | null
  personas: number; invitados: number; descuento_estimado_crc: number; ultima_visita: string | null
}
export interface Ranking {
  desde: string; hasta: string; local: string; locales: string[]; generado_en: string
  /** Locales sin facturas del PoS en el período (p. ej. sin el puente): aviso, no error. */
  locales_sin_pos: string[]
  socios: SocioRanking[]
  totales: {
    socios: number; socios_con_visita: number; visitas: number; facturas: number; venta_respaldada_crc: number
    invitados: number; descuento_estimado_crc: number; lineas_sin_referencia: number
  }
}
/**
 * Solo owner y manager. Nombres, sin teléfonos ni correos. Rastro en club_auditoria: una fila por `apertura` de la
 * pantalla (no por cada cambio de filtro) y una por cada exporte. El CSV de la pantalla SOLO se arma con lo que devuelve
 * la llamada con `exporte`.
 */
export const getRanking = (desde: string, hasta: string, local: string | null, exporte = false, apertura: string | null = null) =>
  llamar<Ranking>('club_ranking_socios', { p_desde: desde, p_hasta: hasta, p_location: local, p_exporte: exporte, p_apertura: apertura })
/** Un id por apertura de una pantalla auditada (Cohortes, Ranking). */
export const nuevaApertura = (): string =>
  typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16))

// ── Piloto en paralelo: comparación con la página vieja ──────────────────────
export interface FilaComparacion {
  semana: string; miembro_id: string; referente: string; negocio: string | null
  personas_staging: number; personas_vieja: number | null; diferencia: number
}
export const getComparacion = (desde: string, hasta: string, local: string | null = localClub) =>
  llamar<FilaComparacion[]>('club_comparacion', { p_desde: desde, p_hasta: hasta, p_location: local })
export const cargarComparacion = (filas: Array<{ referente: string; semana: string; personas: number }>, local: string | null = localClub) =>
  llamar<{ cargadas: number; no_encontrados: Array<{ referente: string | null; motivo: string }> }>('club_comparacion_cargar',
    { p_filas: filas, p_location: local })

// ── Local Club · A1: roles (una persona, un pase) ────────────────────────────
export type RolMiembro = 'referente' | 'concierge_pm' | 'equipo' | 'socio'
export interface ClubRol { miembro_id: string; rol: RolMiembro; estado: 'pendiente' | 'activo' | 'baja'; desde: string; alta_por: string }
export const getRoles = () => leer(from<ClubRol>('club_miembro_roles').select('miembro_id,rol,estado,desde,alta_por'))
/** Cuántos socios y cuántos anfitriones (referentes y concierges, sin el equipo) ACTIVOS tiene hoy un local. Solo cuenta: no
 *  baja ninguna fila ni nombres. La tabla se liga dos veces con club_miembros (`referido_por`): va la relación por su nombre. */
export async function contarActivos(local: string): Promise<{ socios: number; anfitriones: number }> {
  const contar = async (roles: string[]): Promise<number> => {
    const q = (supabase.from.bind(supabase) as unknown as (t: string) => {
      select(c: string, o: { count: 'exact'; head: true }): { in(c: string, v: string[]): { eq(c: string, v: string): {
        eq(c: string, v: string): PromiseLike<{ count: number | null; error: PgError }> } } }
    })('club_miembro_roles').select('miembro_id,club_miembros!club_miembro_roles_miembro_id_fkey!inner(location_id)', { count: 'exact', head: true })
    let res: { count: number | null; error: PgError }
    try { res = await q.in('rol', roles).eq('estado', 'activo').eq('club_miembros.location_id', local) } catch (e) { throw aClubError(e) }
    if (res.error) throw aClubError(res.error)
    if (res.count === null) throw new ClubError('No se pudo contar', false)   // sin conteo no es cero
    return res.count
  }
  const [socios, anfitriones] = await Promise.all([contar(['socio']), contar(['referente', 'concierge_pm'])])
  return { socios, anfitriones }
}
/** Activar a un socio como anfitrión (solo owner o manager, con nota; queda en la auditoría). */
export const activarAnfitrion = (miembro: string, rol: 'referente' | 'concierge_pm' | 'equipo', nota: string) =>
  llamar<boolean>('club_rol_activar_anfitrion', { p_miembro: miembro, p_rol: rol, p_nota: nota })

// ── LC-A2: socios del Local Club ──────────────────────────────────────────────
export interface AltaSocio {
  miembro_id: string; estado: 'activo'
  /** Mig 306: null, el alta ya no vence. Con una base anterior trae la fecha del provisional: no se muestra. */
  provisional_hasta: string | null
  /** Mig 156: token del portal, SOLO si el alta creó a la persona (si el número ya era de alguien, null). */
  token_portal?: string | null
  /** Mig 173: qué pasó con el cumpleaños. 'ya_tenia' = la persona ya existía y lo tenía (no se cambia en caja). */
  cumple?: 'guardado' | 'no_dio' | 'ya_tenia' | 'sin_contacto'
}
/** Mig 173 (D-cumple-1 A): día y mes del cumpleaños, sin año. Solo se manda si la persona dio permiso. */
export interface CumpleDiaMes { dia: number; mes: number }
/** Alta en caja (owner, manager, cajero): queda activa y sin plazo (306).
 *  D6 A (159): la caja confirma «es mayor de 18»; sin eso la base rechaza el alta (club_socio_alta_caja_v2, que envuelve
 *  a club_socio_alta_caja y devuelve su respuesta completa, incluido `token_portal` de la 156). */
/*  Mig 173 (D-cumple-1 A): club_socio_alta_caja_v3 = la v2 + cumpleaños opcional. `cumple` va SOLO si la persona dijo que sí
 *  (el permiso viaja en true junto con el día y el mes); sin cumpleaños, los tres en null. La base valida antes del alta. */
export const socioAltaCaja = (nombre: string, whatsapp: string, email: string | null, verificoResidencia: boolean, mayorEdad: boolean,
                              cumple: CumpleDiaMes | null = null) =>
  llamar<AltaSocio>('club_socio_alta_caja_v3', {
    p_nombre: nombre, p_whatsapp: whatsapp, p_email: email, p_verifico_residencia: verificoResidencia, p_mayor_edad: mayorEdad,
    p_cumple_dia: cumple?.dia ?? null, p_cumple_mes: cumple?.mes ?? null, p_cumple_permiso: cumple ? true : null, p_location: localClub })
/** 306: el alta pendiente se activa sola con su primera visita. Esto queda para completar la edad de un alta vieja que no la
 *  tiene y para la app nueva contra una base anterior a la 306.
 *  D6 A (163): si la persona no tiene la edad registrada (autoaltas de antes de la 159), la caja confirma «es mayor de
 *  18» en esta misma llamada; sin eso la base rechaza (club_socio_validar_v2). `null` = no hizo falta preguntar. */
export const socioValidar = (miembro: string, verificoResidencia: boolean, mayorEdad: boolean | null) =>
  llamar<AltaSocio>('club_socio_validar_v2', { p_miembro: miembro, p_verifico_residencia: verificoResidencia, p_mayor_edad: mayorEdad, p_location: localClub })

/** Mig 236: lo que devuelve «Sumar como socio». `portal_cambia` siempre false: es la misma persona y el mismo link. */
export interface SumarSocio {
  miembro_id: string; estado: 'activo'; provisional_hasta: string | null; solicitud_atendida: boolean; portal_cambia: boolean
}
/** Mig 236 (decisión del dueño, 7-dic): suma el rol de socio a alguien que ya está en el Club con otro rol (referente,
 *  concierge o equipo). Owner, manager (su local) y cajero. Mismas garantías que el alta en caja: «verifiqué
 *  residencia» y «mayor de 18» obligatorios, activo sin plazo (306), solicitud atendida,
 *  auditoría. No toca los otros roles ni sus créditos ni el link del portal. */
export const socioSumarRol = (miembro: string, verificoResidencia: boolean, mayorEdad: boolean, local: string | null = localClub) =>
  llamar<SumarSocio>('club_socio_sumar_rol', { p_miembro: miembro, p_verifico_residencia: verificoResidencia, p_mayor_edad: mayorEdad, p_location: local })

/** D6 A (163): lo que hace falta del rol de socio para saber si hay que preguntar la edad. */
export interface EdadSocio {
  estado: 'pendiente' | 'activo' | 'baja'; baja_por: 'socio' | 'gerencia' | null; alta_por: string
  validado_en: string | null; mayor_edad_en: string | null
}
/** Rol de socio de una persona (null si no es socio). Mig 188: por función de la base (`club_socio_edad`; owner, manager,
 *  cajero, contador), con control de local: al manager, una ficha de otro local le da «Ficha de otro local» (error) en
 *  vez de un «no es socio» silencioso. Quien la llama, ante un error, muestra la casilla de mayor de 18 (`undefined`). */
export const getEdadSocio = async (miembro: string): Promise<EdadSocio | null> =>
  (await llamar<EdadSocio | null>('club_socio_edad', { p_miembro: miembro })) ?? null
/** Token del botón «Canjear» del pase (CLUB-AUD-69): owner o manager. */
export const paseToken = (miembro: string, accion: 'regenerar' | 'revocar') =>
  llamar<boolean>('club_pase_token', { p_miembro: miembro, p_accion: accion })
/** CLAUDE-HALL-02: autoaltas con un WhatsApp que ya existía: no cambiaron nada; la caja las atiende en persona. */
export interface SolicitudSocio { miembro_id: string; nombre: string; estado_socio: string; creada_en: string }
export const getSolicitudesSocio = () => llamar<SolicitudSocio[]>('club_socio_solicitudes_abiertas', {})

// ── Mig 237: el Club en la pestaña «Miembros» de la Caja (solo lectura, por local) ─────────────────────────────
/** Una ficha como la ve la Caja: sin contacto (solo los últimos 4 del WhatsApp), sin código, sin token del portal. */
export interface MiembroCaja {
  id: string; nombre: string; tipo: TipoMiembro; estado: 'activo' | 'baja'; negocio_id: string | null; negocio: string | null
  roles: Array<{ rol: RolMiembro; estado: 'pendiente' | 'activo' | 'baja' }>
  personas: number; creditos: number; personas_proximo_credito: number | null; ultima_actividad: string | null
  wa_ultimos4: string | null
}
/** Owner, manager y cajero; solo las fichas de `local`, que tiene que ser del usuario (si no, 42501). Deja rastro. */
export const getMiembrosCaja = (local: string) => llamar<MiembroCaja[]>('club_caja_miembros', { p_location: local })
/** «Solicitudes para atender en caja» de `local` (mismas reglas que getMiembrosCaja; sin contacto). */
export const getSolicitudesSocioCaja = (local: string) => llamar<SolicitudSocio[]>('club_caja_solicitudes_socio', { p_location: local })

// ── LC-A3: promociones mínimas y cortesías del sorteo ────────────────────────
export type ParaPromo = 'socio' | 'referente' | 'turista_cupon' | 'todos'
export type EstadoPromo = 'borrador' | 'vigente' | 'terminada'
export interface Promocion {
  id: string; nombre: string; nombre_en: string | null; para: ParaPromo[]; estado: EstadoPromo
  desde: string | null; hasta: string | null; dias: number[]; hora_desde: string | null; hora_hasta: string | null
  porcentaje: number; cortesias: number; beneficio: string; vigente_ahora: boolean; actualizada_en: string
}
export interface PromocionDatos {
  nombre: string; nombre_en?: string | null; para: ParaPromo[]; estado: EstadoPromo
  desde?: string | null; hasta?: string | null; dias: number[]; hora_desde?: string | null; hora_hasta?: string | null
  porcentaje: number; cortesias: number
}
export const getPromociones = () => llamar<Promocion[]>('club_promociones_listar', { p_location: localClub })
/** Solo owner. `id` null = nueva. Una terminada no se edita. */
export const guardarPromocion = (id: string | null, datos: PromocionDatos) =>
  llamar<string>('club_promocion_guardar', { p_id: id, p_datos: datos, p_location: localClub })

export interface Cortesia {
  id: string; codigo_producto: string; nombre: string; familia: number | null; activa: boolean
  en_seccion: boolean | null; visto_en_facturas: boolean; actualizada_en: string
}
export interface ProductoPos { codigo: string; nombre: string; familia: number | null; veces: number; ultima: string; es_cortesia: boolean; en_seccion?: boolean | null }
export const getCortesias = () => llamar<Cortesia[]>('club_cortesias_listar', { p_location: localClub })
export const getProductos = (buscar: string | null) => llamar<ProductoPos[]>('club_productos', { p_buscar: buscar, p_location: localClub })
/** Solo owner. Alta: `id` null + código del artículo «CORTESÍA CLUB». Edición: nombre y activa. */
export const guardarCortesia = (id: string | null, codigo: string | null, nombre: string | null, activa: boolean | null) =>
  llamar<string>('club_cortesia_guardar', { p_id: id, p_codigo: codigo, p_nombre: nombre, p_activa: activa, p_location: localClub })

// ── Mig 168: primeros 90 días · cortesía especial de bienvenida (4.ª visita) ──
export interface Primeros90Config {
  activo: boolean; visitas: number; dias: number; vence_dias: number
  /** Opción B: los días anteriores cuentan solo si la visita cruza con una factura cobrada (config del Club). */
  exige_factura: boolean
  cortesia: { id: string; codigo: string; nombre: string; activa: boolean } | null
  /** El salón la puede dar: hay artículo cargado en ESTE local y está activo. */
  lista_para_caja: boolean
  disponibles: number; usadas: number
}
/** Owner y manager. */
export const getPrimeros90Config = () => llamar<Primeros90Config>('club_primeros90_config_ver', { p_location: localClub })
/** Solo owner. `activo` null = no cambia el encendido (es del Club entero); `cortesia` es la de ESTE local (null = ninguna). */
export const guardarPrimeros90Config = (activo: boolean | null, cortesia: string | null) =>
  llamar<Primeros90Config>('club_primeros90_config_guardar', { p_activo: activo, p_cortesia: cortesia, p_location: localClub })

// ── Mig 173 (D-cumple-2): beneficio de cumpleaños por local ──────────────────
export interface CumpleConfig {
  location_id: string; activo: boolean; beneficio: string; min_personas: number; dias_antes: number; dias_despues: number
  uno_por_mesa: boolean; solo_reserva: boolean; reserva_url: string | null
  cortesia: { id: string; codigo: string; nombre: string; activa: boolean } | null
  lista_para_caja: boolean; actualizado_en?: string
}
export interface CumpleConfigDatos {
  activo: boolean; beneficio: string; min_personas: number; dias_antes: number; dias_despues: number
  uno_por_mesa: boolean; solo_reserva: boolean; reserva_url: string | null; cortesia_id: string | null
}
/** Owner y manager (el manager, solo su local). */
export const getCumpleConfig = () => llamar<CumpleConfig>('club_cumple_config_ver', { p_location: localClub })
export const guardarCumpleConfig = (d: CumpleConfigDatos) =>
  llamar<CumpleConfig>('club_cumple_config_guardar', { p_datos: d, p_location: localClub })
/** Inicio (owner y manager): socios activos con permiso y cumpleaños en los próximos `dias_antes` días, sin los ya avisados este año. */
export interface CumpleProximo { miembro_id: string; nombre: string; faltan: number; con_whatsapp: boolean }
export type CumpleProximos = CumpleConfig & { hoy: string; socios: CumpleProximo[] }
export const getCumpleProximos = () => llamar<CumpleProximos>('club_cumple_proximos', { p_location: localClub })
/** Marca «enviado» (una por socio y año del cumpleaños) y devuelve lo necesario para armar el WhatsApp. Queda auditado. */
/** Mig 279 ronda 3: `es_socio` false = referente (su saludo no habla del Local Club ni del QR de socio). */
export type CumpleEnvio = CumpleConfig & { nombre: string; whatsapp: string; cumple: string; desde: string; hasta: string; es_socio?: boolean }
export const enviarCumple = (miembro: string) => llamar<CumpleEnvio>('club_cumple_enviar', { p_miembro: miembro, p_location: localClub })
/** Mig 290 (ronda 2): lo mismo que `enviarCumple` SIN marcar «enviado» (para armar el WhatsApp antes de marcar). Si ya se
 *  mandó este año, el mismo error. Queda auditado. */
export const prepararCumple = (miembro: string) => llamar<CumpleEnvio>('club_cumple_preparar', { p_miembro: miembro, p_location: localClub })
/** Mig 186: «Ya saludados» del Inicio (solo owner): socios del local con la marca «enviado» de su próximo cumpleaños. */
export interface CumpleEnviado { miembro_id: string; nombre: string; faltan: number; enviado_en: string }
export const getCumplesEnviados = () => llamar<CumpleEnviado[]>('club_cumple_enviados', { p_location: localClub })
/** Mig 186: el owner deshace la marca «enviado» (nota obligatoria, 3 a 500 caracteres). Queda auditado. */
export const deshacerEnvioCumple = (miembro: string, nota: string) =>
  llamar<boolean>('club_cumple_deshacer_envio', { p_miembro: miembro, p_nota: nota, p_location: localClub })
/** Caja: ¿hoy cae en la ventana de su cumpleaños? Nunca devuelve la fecha. Mig 175: `ya_uso` = ya usó el beneficio del
 *  año de este cumpleaños (en cualquier local); sin la 175 no viene. */
export type CumpleEnCaja = { aplica: false } | ({ aplica: true; ya_uso?: boolean } & Pick<CumpleConfig,
  'beneficio' | 'min_personas' | 'dias_antes' | 'dias_despues' | 'uno_por_mesa' | 'solo_reserva' | 'cortesia' | 'lista_para_caja'>)
export const getCumpleEnCaja = (miembro: string) => llamar<CumpleEnCaja>('club_cumple_en_caja', { p_miembro: miembro, p_location: localClub })

// ── Mig 175: el beneficio de cumpleaños se usa UNA vez por año por socio ─────
/** Caja (owner, manager, cajero): marca el uso sobre la visita de HOY del socio. La base rechaza un segundo uso del año. */
export interface CumpleUsado { ok: true; uso_id: string; cortesia: { codigo: string; nombre: string } }
export const usarCumple = (visita: string) => llamar<CumpleUsado>('club_cumple_usar', { p_visita: visita, p_location: localClub })
/** Owner y manager (de su local): las marcas del período (días CR). */
export interface UsoCumple {
  id: string; usado_en: string; anio: number; socio: string; operador: string; visita_clave: string | null
  cortesia_codigo: string | null; deshecho_en: string | null; deshecho_nota: string | null; deshecho_por: string | null
}
export const getUsosCumple = (desde: string, hasta: string, local: string | null = localClub) =>
  llamar<UsoCumple[]>('club_cumple_usos_listar', { p_desde: desde, p_hasta: hasta, p_location: local })
/** Solo owner: deshace una marca hecha por error (nota de 5 a 300 letras; queda en la auditoría). */
export const deshacerUsoCumple = (id: string, nota: string) =>
  llamar<{ ok: true }>('club_cumple_uso_deshacer', { p_uso: id, p_nota: nota })
/** Tablero y Excepciones (owner, manager de su local, contador): solo totales. */
export interface ResumenCumple {
  desde: string; hasta: string; local: string; usos: number; deshechos: number; con_cortesia: number
  sin_articulo_en_factura: number; sin_factura: number; sin_precio: number
  cortesia_costo_pct: number | null; cortesias_lista_crc: number; cortesias_costo_crc: number
}
export const getResumenCumple = (desde: string, hasta: string, local: string | null = localClub) =>
  llamar<ResumenCumple>('club_cumple_usos_resumen', { p_desde: desde, p_hasta: hasta, p_location: local })

// ── LC-MD: marcadores de descuento (configurables por local) ─────────────────
export interface MarcadorDescuento {
  id: string; codigo_producto: string; nombre: string; pct_esperado: number | null; activo: boolean
  visto_en_facturas: boolean; actualizado_en: string
}
/** Owner y manager (en la base también el contador, pero en /club solo ve el Tablero). */
export const getMarcadores = () => llamar<MarcadorDescuento[]>('club_marcadores_listar', { p_location: localClub })
/** Solo owner. Alta: `id` null + código del PoS. Edición: nombre, % esperado (null = cualquier descuento) y activo. */
export const guardarMarcador = (id: string | null, codigo: string | null, nombre: string | null, pct: number | null, activo: boolean | null) =>
  llamar<string>('club_marcador_guardar', { p_id: id, p_codigo: codigo, p_nombre: nombre, p_pct: pct, p_activo: activo, p_location: localClub })

// ── LC-DT: descuentos tipificados por porcentaje (sin artículo) ──────────────
export interface DescuentoTipo { id: string; nombre: string; pct: number; activo: boolean; actualizado_en: string }
export const getDescuentosTipo = () => llamar<DescuentoTipo[]>('club_descuentos_tipo_listar', { p_location: localClub })
/** Solo owner. Alta: `id` null + nombre y %. Edición: nombre, % y activo. */
export const guardarDescuentoTipo = (id: string | null, nombre: string | null, pct: number | null, activo: boolean | null) =>
  llamar<string>('club_descuento_tipo_guardar', { p_id: id, p_nombre: nombre, p_pct: pct, p_activo: activo, p_location: localClub })
export interface FilaReporteDescuentos { mes: string; tipo: string; turno: string; facturas: number; descuento_crc: number }
export const getReporteDescuentos = (desde: string, hasta: string) =>
  llamar<FilaReporteDescuentos[]>('club_reporte_descuentos', { p_desde: desde, p_hasta: hasta, p_location: localClub })

// ── LC-A4: visita del socio y «qué aplicar» ──────────────────────────────────
export interface QueAplicar {
  visita_id: string | null; socio: string
  estado: 'aplica' | 'paga_con_creditos' | 'sin_promocion' | 'pendiente_configuracion' | 'como_invitado' | 'ya_uso_hoy'
  porcentaje: number; cortesias: Array<{ id: string; codigo: string; nombre: string; motivo: string }>
  texto: string; avisos: string[]; repetida: boolean; promo: string | null
  /** Mig 306: el alta estaba pendiente y esta visita la activó. */
  primera_vez?: boolean
  /** Mig 168 (primeros 90 días): la cortesía especial de bienvenida. Sin la 168 (o sin nada que decir) no viene. */
  primeros90?: Primeros90EnCaja
  /**
   * Mig 181 (tope por comida): solo con `estado` = 'ya_uso_hoy'. Qué comida ya usó hoy (corte = `turno_corte` del local,
   * hora CR) y cuándo lo vuelve a tener («Vuelve a tenerlo en la cena, desde las 16:00.»). `texto` y `avisos` ya lo dicen.
   */
  comida?: 'almuerzo' | 'cena'
  vuelve?: string
}
/** Mig 168: qué pasó con la cortesía especial en esta visita. `ofrecida` = va en esta factura (una sola vez). */
export type Primeros90EnCaja =
  | { estado: 'ofrecida'; nombre: string; codigo: string }
  | { estado: 'guardada' | 'sin_configurar' }
/** Registra la visita del día del socio (con el pedido) y devuelve qué aplicar. Idempotente con `op`. */
export const registrarVisitaSocio = (miembro: string, pos: PosRef, op: string) =>
  llamar<QueAplicar>('club_socio_visita', { p_miembro: miembro, p_pos: posParaServidor(pos), p_op: op, p_location: localClub })
/**
 * Mig 306: la visita de un socio con el alta pendiente, que se activa con ella. `mayorEdad` = true solo si el alta no tiene la
 * edad registrada y la caja la confirmó recién (null si no hizo falta). Contra una base anterior a la 306, que pide validar
 * antes, valida y registra con la misma operación.
 */
export async function registrarPrimeraVisita(miembro: string, pos: PosRef, op: string, mayorEdad: true | null): Promise<QueAplicar> {
  if (mayorEdad) await socioValidar(miembro, true, true).catch(yaActivo)
  try { return await registrarVisitaSocio(miembro, pos, op) }
  catch (e) {
    if (!/^Socio pendiente: validalo primero/.test(aClubError(e).message)) throw e
    await socioValidar(miembro, true, mayorEdad).catch(yaActivo)
    return registrarVisitaSocio(miembro, pos, op)
  }
}
/** El reintento tras un corte: si la validación había quedado, sigue con la visita. */
const yaActivo = (e: unknown) => { if (!/no está pendiente/.test(aClubError(e).message)) throw e }

// ── LC-A4.4: personas pendientes de aprobación (anfitrión nuevo sobre el tope del mes) ──
export interface PendienteAprobacion {
  id: string; miembro_id: string; nombre: string; personas: number; creditos: number; ganado_mes_crc: number
  fecha_visita: string; registrado_por: string; puedo_resolver: boolean
}
export const getPendientesAprobacion = () => llamar<PendienteAprobacion[]>('club_pendientes_listar', { p_location: localClub })
export const resolverPendiente = (id: string, aprobar: boolean, nota: string) =>
  llamar<boolean>('club_pendiente_resolver', { p_id: id, p_aprobar: aprobar, p_nota: nota })

// ── LC-A5: altas de socios por cajero ─────────────────────────────────────────
export interface VisitasPorUsuario {
  usuario: string; visitas: number; socios: number; con_beneficio: number; como_invitado: number; con_creditos: number
  sin_factura: number; max_mismo_socio: number
}
/** LC-A6: visitas de socio por usuario que las registró (owner y manager). */
export const getReporteVisitas = (desde: string, hasta: string, local: string | null = localClub) =>
  llamar<VisitasPorUsuario[]>('club_reporte_visitas', { p_desde: desde, p_hasta: hasta, p_location: local })
export interface AltasPorCajero { usuario: string; altas_caja: number; validaciones: number; confirmo: number; sin_confirmar: number; vencidas: number }
export const getReporteAltas = (desde: string, hasta: string, local: string | null = localClub) =>
  llamar<AltasPorCajero[]>('club_reporte_altas', { p_desde: desde, p_hasta: hasta, p_location: local })
/** D7 · ranking del equipo por persona y mes (mig 157). Solo owner y manager; deja rastro. */
export interface FilaEquipo {
  miembro_id: string; nombre: string; estado: 'activo' | 'baja'; cupones_usados: number; personas: number; mesas: number
  facturas: number; venta_respaldada_crc: number; altas_socios: number
}
export const getReporteEquipo = (mes: string, local: string | null = localClub) =>
  llamar<FilaEquipo[]>('club_reporte_equipo', { p_mes: mes, p_location: local })

// ── Club → Negocios: link de inscripción del equipo y contacto (mig 279, pedido del dueño 18-dic) ───────────────
/** Origen de una cuenta: 'app' (alta desde la app), 'migracion' (carga inicial) o 'link_negocio' (se inscribió con el
 *  link de su negocio). */
export type OrigenMiembro = 'app' | 'migracion' | 'link_negocio' | string
export interface FichaNegocio {
  id: string; nombre: string; tipo: TipoNegocio; activo: boolean; location_id: string
  contacto_nombre: string | null; contacto_telefono: string | null
  /** Si ya tiene link de inscripción (el token no viene en la ficha: se pide con `linkNegocio`). */
  tiene_link: boolean; link_creado_en: string | null
  /** Ronda 2: intentos con el link de un WhatsApp que ya estaba en el Club (los últimos 50): un referente que coincide se
   *  reasigna (y se puede deshacer); el resto solo queda registrado. */
  intentos?: Array<{ id: number; en: string; resultado: ResultadoIntento; miembro_id: string; nombre: string; tipo: TipoMiembro
                     negocio_anterior: string | null; deshecho_en: string | null; puede_deshacer: boolean }>
  /** `viene_de`: si llegó al negocio por el link y estaba en otro (ronda 2), el nombre de ese negocio ('sin negocio' si no tenía). */
  equipo: Array<{ id: string; nombre: string; tipo: TipoMiembro; estado: 'activo' | 'baja'; origen: OrigenMiembro; alta: string; viene_de?: string | null }>
  /** Personas traídas por todo el equipo, los últimos 12 meses (el más nuevo primero; `mes` = 'YYYY-MM' en hora CR). */
  meses: Array<{ mes: string; personas: number; tarjetas: number }>
}
/** Owner y manager del local del negocio (cajero y contador: sin permiso). Deja rastro. */
export type ResultadoIntento = 'reasignado' | 'nombre_no_coincide' | 'ya_era_de_este_negocio' | 'socio_pendiente_doble_rol'
  | 'otro_tipo' | 'inactivo' | 'otro_local'
/** Ronda 2: vuelve al referente a su negocio anterior (owner y manager del local del negocio nuevo). */
export const deshacerReasignacion = (intento: number) => llamar<null>('club_negocio_reasignacion_deshacer', { p_intento: intento })
export const getFichaNegocio = (id: string) => llamar<FichaNegocio>('club_negocio_ficha', { p_id: id })
export const guardarContactoNegocio = (id: string, nombre: string, telefono: string) =>
  llamar<null>('club_negocio_contacto_guardar', { p_id: id, p_nombre: nombre, p_telefono: telefono })
/** El token del link (lo crea si no hay). `regenerar`: uno nuevo; el anterior deja de servir. */
export const linkNegocio = (id: string, regenerar = false) =>
  llamar<string>('club_negocio_link', { p_id: id, p_regenerar: regenerar })
export interface FilaRankingNegocio {
  negocio_id: string; nombre: string; tipo: TipoNegocio; activo: boolean; equipo_activos: number; personas: number; tarjetas: number
}
/** Ranking por negocio del mes: personas traídas por todo su equipo (owner y manager; deja rastro). */
export const getRankingNegocios = (mes: string, local: string | null = localClub) =>
  llamar<FilaRankingNegocio[]>('club_ranking_negocios', { p_mes: mes, p_location: local })

// ── Club → Embudo del anfitrión (mig 162, SPEC Club v2 ítem 8) ───────────────────────────────
/** Pasos de un anfitrión (o de un grupo). `clics_resena` y `pct_resena` son null si la base no tiene la 158. */
export interface PasosEmbudo {
  generados: number; usados: number; vigentes: number; vencidos: number; anulados: number
  clics_resena: number | null; con_factura: number; personas: number
  facturas: number; mesas?: number; venta_respaldada_crc: number; venta_neta_crc: number
}
export interface AnfitrionEmbudo extends PasosEmbudo {
  id: string; nombre: string; tipo: string; grupo: 'equipo' | 'anfitrion'; estado: 'activo' | 'baja'; local: string
  mesas: number; tiquete_promedio_crc: number | null
  pct_uso: number | null; pct_resena: number | null; pct_con_factura: number | null; personas_por_cupon: number | null
}
export interface GrupoEmbudo extends PasosEmbudo { anfitriones: number; sin_cupones: number; mesas: number }
export interface Embudo {
  mes: string; mes_en_curso: boolean; local: string; locales: string[]; generado_en: string
  /** Locales sin facturas del PoS en el mes (p. ej. Nosara, sin el puente): aviso, no error. */
  locales_sin_pos: string[]
  /** true si la base tiene el clic de reseña (mig 158). */
  resena_disponible: boolean
  /** true si la base tiene D7 (mig 157): el equipo no gana créditos. */
  d7: boolean
  anfitriones: AnfitrionEmbudo[]
  grupos: { equipo: GrupoEmbudo; anfitrion: GrupoEmbudo }
  totales: GrupoEmbudo
}
/**
 * Solo owner y manager. `mes` = «AAAA-MM» (hora CR). `local` null = todos los locales que el usuario ve. Nombres, sin
 * contactos. Rastro en club_auditoria: una fila por `apertura` de la pantalla (un id por vez que se abre; los cambios de
 * filtro no suman filas); con `exporte`, una fila SIEMPRE: el CSV de la pantalla SOLO se arma con lo que devuelve esta llamada.
 */
export const getEmbudoAnfitrion = (mes: string, local: string | null, exporte = false, apertura: string | null = null) =>
  llamar<Embudo>('club_embudo_anfitrion', { p_mes: `${mes}-01`, p_location: local, p_exporte: exporte, p_apertura: apertura })

// ── 164 (SPEC-club-v2 ítem 10, B6): alertas con umbral del Inicio («Club → Para revisar hoy») ─────────────────────
export type TipoAlertaInicio = 'ANFITRION_24H' | 'MISMO_USUARIO' | 'VISITAS_SIN_FACTURA' | 'CANJE_SIN_CODIGO'
/** Una fila de `club_alertas_inicio`: solo lo que pasó el umbral del local (cero filas = nada para revisar). */
export interface AlertaInicio {
  tipo: TipoAlertaInicio; ref: string; cantidad: number; umbral: number; fecha: string
  detalle: { miembro_id?: string; miembro?: string; tipo_miembro?: string; que?: 'socio' | 'equipo'; usuario?: string; dias?: number
             /** Mig 181: para socios, `cantidad` = DÍAS distintos con visita (`'dias'`); sin la 181 o del equipo, veces. */
             cuenta?: 'dias' | 'veces'
             /** El local del aviso; `multilocal` = el usuario ve más de un local con el Club encendido. */
             local?: string; local_nombre?: string; multilocal?: boolean }
}
/** Owner y manager (rol activo; el manager, en sus locales). Club apagado en el local: lista vacía.
 *  Sin local (`null`, lo que usa el Inicio): todos los locales encendidos que el usuario ve, cada aviso con su local. */
export const getAlertasInicio = (local: string | null = null) =>
  llamar<AlertaInicio[]>('club_alertas_inicio', { p_location: local })

/** Umbrales por local (club_config). Los lee el staff; los cambia solo el owner (RLS) y quedan en club_config_historial. */
export interface UmbralesAlerta {
  alerta_anfitrion_24h_max: number; alerta_mismo_usuario_max: number; alerta_mismo_usuario_dias: number
  alerta_visitas_sin_factura_max: number; alerta_canjes_sin_codigo_max: number
}
export const CAMPOS_UMBRAL = ['alerta_anfitrion_24h_max', 'alerta_mismo_usuario_max', 'alerta_mismo_usuario_dias',
  'alerta_visitas_sin_factura_max', 'alerta_canjes_sin_codigo_max'] as const
export const getUmbrales = async (local: string): Promise<UmbralesAlerta | null> =>
  (await leer(from<UmbralesAlerta>('club_config').select(CAMPOS_UMBRAL.join(',')).eq('location_id', local)))[0] ?? null
export async function guardarUmbrales(local: string, u: UmbralesAlerta): Promise<void> {
  const filas = await leer(from<{ location_id: string }>('club_config').update({ ...u }).eq('location_id', local).select('location_id'))
  if (filas.length !== 1) throw new ClubError('Solo el owner cambia los umbrales de las alertas', false)
}

// ── 166 · Campañas con grupo de control (SPEC Club v2 ítem 12, B8). Solo owner. ──────────────────────────────────────
// El grupo de cada miembro lo pone un sorteo fijo en la base (semilla guardada): la app no elige ni reasigna a nadie.
// Al grupo reservado nunca se le quita el beneficio base (10 %/15 %, cortesía, créditos): solo no recibe el extra.
export type FuenteCampana = 'a_contactar' | 'reto' | 'primeros_90'
export interface Campana {
  id: string; nombre: string; local: string; fuente: FuenteCampana; control_pct: number
  inicio: string; creada_en: string; oferta: number; control: number
  /** Cierre explícito (con motivo). Una abierta por local y fuente: para armar otra, se cierra la anterior. */
  cerrada_en: string | null; cierre_motivo: string | null
}
export interface FilaCampana {
  miembro_id: string; nombre: string; negocio: string | null; tipo: TipoMiembro; estado: 'activo' | 'baja'
  creditos: number; vence_en: string | null
  /** Solo en el exporte, y solo si la persona lo autorizó. */
  whatsapp?: string | null; email?: string | null
}
/** La lista de la campaña: SOLO el grupo con oferta; el reservado viene como número. */
export interface ListaCampana {
  id: string; nombre: string; local: string; control_pct: number; oferta: number; control: number; cerrada_en?: string | null
  /** En el exporte, solo los que HOY siguen activos (la base filtra al exportar). */
  filas: FilaCampana[]
}
export interface GrupoReporte {
  miembros: number; con_visita: number; con_visita_pct: number | null; visitas: number; visitas_por_miembro: number | null
  facturas: number; venta_respaldada_crc: number; venta_por_miembro_crc: number | null
}
export interface ReporteCampana {
  id: string; nombre: string; local: string; fuente: FuenteCampana; control_pct: number; inicio: string; generado_en: string
  ventana_dias: number; ventana_hasta: string | null; cerrado: boolean; umbral_minimo: number; no_concluyente: boolean
  pos_sin_datos: boolean; oferta: GrupoReporte; control: GrupoReporte
}
export const crearCampana = (nombre: string, location: string | null, controlPct: number) =>
  llamar<Campana>('club_campana_crear', { p_nombre: nombre, p_location: location, p_control_pct: controlPct, p_fuente: 'a_contactar' })
export const sumarNuevosCampana = (campana: string) =>
  llamar<{ id: string; nuevos: number; oferta: number; control: number }>('club_campana_sumar_nuevos', { p_campana: campana })
/** Cierre explícito y auditado (con motivo). Una cerrada no suma a nadie y no se reabre. */
export const cerrarCampana = (campana: string, motivo: string) =>
  llamar<{ id: string; cerrada_en: string; cierre_motivo: string }>('club_campana_cerrar', { p_campana: campana, p_motivo: motivo })
export const getCampanas = (location: string | null) => llamar<Campana[]>('club_campanas_listar', { p_location: location })
/** `apertura`: un id por apertura de la pantalla (la base deja UNA fila de rastro por apertura). */
export const getListaCampana = (campana: string, apertura: string) =>
  llamar<ListaCampana>('club_campana_lista', { p_campana: campana, p_exporte: false, p_apertura: apertura })
/** El CSV de la campaña: la base lo entrega (con rastro, cuántas filas) y nunca trae al grupo reservado. */
export const exportarListaCampana = (campana: string) =>
  llamar<ListaCampana>('club_campana_lista', { p_campana: campana, p_exporte: true, p_apertura: null })
export const getReporteCampana = (campana: string, apertura: string) =>
  llamar<ReporteCampana>('club_campana_reporte', { p_campana: campana, p_apertura: apertura })

// ── Mig 169: retos de temporada baja («3 almuerzos este mes») ─────────────────
export type EstadoReto = 'borrador' | 'vigente' | 'terminada'
export interface Reto {
  id: string; nombre: string; nombre_en: string; locales: string[]; estado: EstadoReto
  desde: string; hasta: string; dias: number[]; hora_desde: string | null; hora_hasta: string | null
  meta: number; vence_dias: number; control_pct: 0 | 15; armado: boolean; en_curso: boolean
  /** Premio de cada local del reto: {location_id: cortesía}. */
  cortesias: Record<string, { id: string; codigo: string; nombre: string; activa: boolean }>
  ganados: number; usados: number; disponibles: number
}
export interface RetoDatos {
  nombre: string; nombre_en: string; locales: string[]; desde: string; hasta: string; dias: number[]
  hora_desde: string | null; hora_hasta: string | null; meta: number; vence_dias: number; control_pct: 0 | 15
  /** {location_id: id de la cortesía de ese local} */
  cortesias: Record<string, string>
}
/** Lista de retos + la exigencia de factura (opción B) del Club. */
export interface RetosLista { exige_factura: boolean; retos: Reto[] }
/** Owner y manager. Todos los retos (todos los locales). */
export const getRetos = () => llamar<RetosLista>('club_retos_listar', {})
/**
 * Solo owner (RLS de club_config_global; auditado por trigger). Opción B: con `true`, los días anteriores cuentan para el
 * reto solo si la visita cruza con una factura cobrada; con la exigencia prendida no se arma un reto en
 * un local sin facturas del PoS en la base.
 */
export async function setRetosExigeFactura(v: boolean): Promise<void> {
  const filas = await leer(from<{ id: boolean }>('club_config_global').update({ retos_exige_factura: v }).eq('id', true).select('id'))
  if (filas.length !== 1) throw new ClubError('Solo el owner cambia esta regla', false)
}
/** Solo owner. `id` null = nuevo. Solo un borrador se edita. */
export const guardarReto = (id: string | null, datos: RetoDatos) => llamar<string>('club_reto_guardar', { p_id: id, p_datos: datos })
/** Solo owner. Borrador → vigente: la base rechaza el 4.º del año y la superposición en un local. */
export const armarReto = (id: string) => llamar<RetosLista>('club_reto_armar', { p_id: id })
export const terminarReto = (id: string) => llamar<RetosLista>('club_reto_terminar', { p_id: id })
export const borrarReto = (id: string) => llamar<RetosLista>('club_reto_borrar', { p_id: id })
/** Cortesías de OTRO local (el premio del reto se elige por local). Owner y manager. */
export const getCortesiasDe = (local: string) => llamar<Cortesia[]>('club_cortesias_listar', { p_location: local })

/** Mig 169: qué pasó con el premio del reto en esta visita. `ofrecida` = va en esta factura (una sola vez). */
export type RetoEnCaja =
  | { estado: 'ofrecida'; nombre: string; cortesia: string; codigo: string }
  | { estado: 'guardada' | 'sin_configurar'; nombre: string }
/**
 * Mig 169: paso aparte DESPUÉS de registrar la visita: si el socio tiene un premio de reto, lo suma a «qué aplicar» (una
 * sola vez). Si la visita no es nueva y ya trae el reto, o no hay visita, no llama. Si falla (sin la 169, sin red), la
 * caja sigue con lo que ya tenía: el premio queda guardado para la próxima visita.
 */
export async function conPremioDeReto(r: QueAplicar & { reto?: RetoEnCaja }): Promise<QueAplicar & { reto?: RetoEnCaja }> {
  if (!r.visita_id || r.reto) return r
  try {
    const x = await llamar<QueAplicar & { reto?: RetoEnCaja }>('club_reto_en_visita', { p_visita: r.visita_id, p_location: localClub })
    if (!x || typeof x !== 'object' || !Array.isArray(x.avisos)) return r
    return { ...x, repetida: r.repetida, avisos: [...r.avisos, ...x.avisos.filter(a => !r.avisos.includes(a))] }
  } catch {
    return r
  }
}

// ── Mig 283 (18-dic, el dueño) · Encargado del negocio, meta grupal del equipo, invitación grupal y top 3 ──────────
/** Candidato a encargado: miembro activo del local del negocio (por nombre, WhatsApp o sus 4 últimos dígitos). */
export interface CandidatoEncargado {
  id: string; nombre: string; tipo: TipoMiembro; negocio: string | null; roles: string[]; encargado_de: string[]
}
export interface InvitacionGrupal {
  id: string; mes: string; tarjetas: number; meta: number; ganada_en: string; vence_en: string
  estado: 'disponible' | 'usada' | 'vencida'
  uso: { id: string; integrantes: number; creditos: number; monto_crc: number; usada_en: string } | null
}
export interface FichaEncargado {
  mes: string; meta: number; vence_dias: number; tarjetas: number; puesto: number | null
  encargado: { id: string; nombre: string; tipo: TipoMiembro; desde: string; con_whatsapp: boolean; negocio_propio: string | null; roles: string[] } | null
  historial: Array<{ nombre: string; desde: string; hasta: string | null; motivo_fin: 'reemplazo' | 'quitado' | null }>
  equipo: Array<{ nombre: string | null; tarjetas: number }>
  invitaciones: InvitacionGrupal[]
  beneficios: Array<{ mes: string; puesto: number; beneficio: string; entregado_en: string; a: string }>
}
export const buscarCandidatosEncargado = (negocio: string, q: string) =>
  llamar<CandidatoEncargado[]>('club_negocio_encargado_candidatos', { p_negocio: negocio, p_q: q })
export const asignarEncargado = (negocio: string, miembro: string) =>
  llamar<{ encargado: string; anterior: string | null }>('club_negocio_encargado_asignar', { p_negocio: negocio, p_miembro: miembro })
export const quitarEncargado = (negocio: string) => llamar<null>('club_negocio_encargado_quitar', { p_negocio: negocio })
export const getFichaEncargado = (negocio: string, mes: string | null = null) =>
  llamar<FichaEncargado>('club_negocio_encargado_ficha', { p_negocio: negocio, p_mes: mes })
export interface AvisoEncargado {
  motivo: 'meta' | 'top3'; nombre: string; whatsapp: string; negocio: string; mes: string; puesto: number | null
  tarjetas: number | null; meta: number | null; vence_en: string | null
}
/** Datos del aviso por WhatsApp al encargado (owner o manager del local; queda en la auditoría). Nada se envía solo. */
export const getAvisoEncargado = (negocio: string, motivo: 'meta' | 'top3', mes: string | null = null) =>
  llamar<AvisoEncargado>('club_negocio_aviso_encargado', { p_negocio: negocio, p_motivo: motivo, p_mes: mes })

export interface FilaTop3 {
  puesto: number; negocio_id: string; nombre: string; tipo: TipoNegocio; personas: number; tarjetas: number
  encargado: { id: string; nombre: string } | null
  beneficio: { id: number; beneficio: string; entregado_en: string; a: string; registrado_en: string } | null
}
/** Solo owner: el top 3 del ranking por negocio del mes, con el encargado y el beneficio registrado. */
export const getTop3Negocios = (mes: string, local: string | null = localClub) =>
  llamar<FilaTop3[]>('club_negocios_top3', { p_mes: mes, p_location: local })
export const registrarBeneficioNegocio = (negocio: string, mes: string, beneficio: string, entregadoEn: string) =>
  llamar<number>('club_negocio_beneficio_registrar', { p_negocio: negocio, p_mes: mes, p_beneficio: beneficio, p_entregado_en: entregadoEn })
export const anularBeneficioNegocio = (id: number, nota: string) =>
  llamar<null>('club_negocio_beneficio_anular', { p_id: id, p_nota: nota })

/** Caja: invitaciones grupales disponibles del miembro escaneado (si es encargado de algún negocio). */
export interface InvitacionCaja { id: string; negocio: string; mes: string; vence_en: string; max_integrantes: number; valor_credito_crc: number }
export const getInvitacionesCaja = (miembro: string) => llamar<InvitacionCaja[]>('club_invitacion_grupal_caja', { p_miembro: miembro })
/** Mig 283 (ronda 2, antifraude): exige el código de canje /k/ vigente del encargado; la base lo consume. Un código malo,
 *  vencido o usado vuelve como `{ error }` (queda anotado y cuenta para el bloqueo de 15 minutos, como el canje). */
export const usarInvitacionGrupal = (invitacion: string, miembro: string, integrantes: number, pos: PosRef, op: string, codigo: string) =>
  llamar<{ uso?: string; integrantes?: number; creditos?: number; monto_crc?: number; negocio?: string; repetido?: boolean; error?: string }>(
    'club_invitacion_grupal_usar', { p_invitacion: invitacion, p_miembro: miembro, p_integrantes: integrantes, p_pos: pos, p_op: op, p_codigo: codigo })
export const deshacerUsoInvitacion = (uso: string, nota: string) => llamar<null>('club_invitacion_uso_deshacer', { p_uso: uso, p_nota: nota })

/** Solo owner (RLS de club_config; queda en club_config_historial): meta del equipo y vencimiento de la invitación. */
export interface MetaEquipoLocal { equipo_meta_tarjetas: number; invitacion_grupal_vence_dias: number }
export const getMetasLocales = async (): Promise<Record<string, MetaEquipoLocal>> =>
  Object.fromEntries((await leer(from<{ location_id: string } & MetaEquipoLocal>('club_config')
    .select('location_id,equipo_meta_tarjetas,invitacion_grupal_vence_dias')))
    .map(r => [r.location_id, { equipo_meta_tarjetas: r.equipo_meta_tarjetas, invitacion_grupal_vence_dias: r.invitacion_grupal_vence_dias }]))
export async function setMetaLocal(id: string, v: MetaEquipoLocal): Promise<void> {
  const filas = await leer(from<{ location_id: string }>('club_config').update({ ...v }).eq('location_id', id).select('location_id'))
  if (filas.length !== 1) throw new ClubError('Solo el owner cambia la meta del equipo de un local', false)
}
