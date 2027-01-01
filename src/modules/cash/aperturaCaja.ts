// Abrir la Caja Diaria sin que queden dos (incidente del 31-dic: con ayer y hoy abribles, dos aparatos pueden elegir
// distinto). La base NO tiene un índice único por local y fecha en cash_sessions; sin migración, se cubre así:
//   1. se lee el estado FRESCO de la base (no la lista de la pantalla) y se frena si ya hay una abierta, si ese día ya
//      tiene caja o si ayer ya tiene el cierre completo;
//   2. el id sale del local y la fecha: dos aparatos que abren el MISMO día chocan en la llave primaria (23505);
//   3. después de crear se vuelve a leer: si otro abrió OTRO día a la vez, se deshace la propia. Si los dos se ven, se
//      deshacen los dos y se vuelve a intentar: nunca quedan dos.
// La lógica va separada de Supabase (`PuertoApertura`) para poder probar los cruces entre aparatos.
import type { CashSession } from '../../shared/types/database'
import { relojCaja } from '../../shared/utils/jornada'
import { fechaCorta } from './fechaPendiente'

export interface DatosApertura {
  session_date: string
  shift_type: string
  opened_by: string
  cajero_name: string
  initial_cash_crc: number
  initial_cash_usd: number
  initial_suppliers_crc: number
}
export type CajaLeida = Pick<CashSession, 'id' | 'session_date' | 'status'>

export interface PuertoApertura {
  /** Las cajas del local que están abiertas o que son de `fecha`. */
  leerCajas(local: string, fecha: string): Promise<CajaLeida[]>
  tieneCierreCompleto(local: string, fecha: string): Promise<boolean>
  /** 'choque' = la llave primaria ya existe. Un error de red o de tiempo se lanza. */
  insertar(id: string, local: string, d: DatosApertura): Promise<CashSession | 'choque'>
  leerPorId(id: string): Promise<CashSession | null>
  tieneMovimientos(id: string): Promise<boolean>
  borrar(id: string): Promise<void>
}

/** La pantalla quedó vieja (otro aparato abrió o cerró): hay que releer para mostrar lo que quedó. */
export class AperturaDesactualizada extends Error {}

export const MSG_FECHA_APERTURA = 'La Caja Diaria se abre solo con la fecha de HOY, o con la de ayer si ayer quedó sin caja.'
export const MSG_DOS_A_LA_VEZ = 'Otro aparato abrió una Caja Diaria al mismo tiempo. La tuya se deshizo para que no queden dos: mirá cuál quedó abierta y, si no hay ninguna, abrila de nuevo.'
export const MSG_QUEDARON_DOS = 'Quedaron DOS Cajas Diarias abiertas: otro aparato abrió una al mismo tiempo y la tuya no se pudo deshacer. No cargues pagos: descartá la que sobra con «↩ Descartar turno» o avisale a gerencia.'
export const MSG_NO_SE_SABE = 'No hubo respuesta al abrir la caja y no se sabe si quedó abierta. Revisá la conexión y recargá Caja antes de intentar de nuevo.'

/** UUID fijo por local, fecha y vuelta: dos aparatos que abren el mismo día piden el mismo id. */
export async function idCajaDiaria(local: string, fecha: string, vuelta = 1): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`caja-diaria|${local}|${fecha}|${vuelta}`)))
  h[6] = (h[6] & 0x0f) | 0x40
  h[8] = (h[8] & 0x3f) | 0x80
  const hex = Array.from(h.slice(0, 16), b => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function frenarSiHay(cajas: readonly CajaLeida[], fecha: string): void {
  const abierta = cajas.find(c => c.status === 'open')
  if (abierta) throw new AperturaDesactualizada(`Ya hay una Caja Diaria abierta, la del ${fechaCorta(abierta.session_date)}. No se abrió otra.`)
  if (cajas.some(c => c.session_date === fecha)) {
    throw new AperturaDesactualizada(`La Caja Diaria del ${fechaCorta(fecha)} ya está cerrada. Para rehacerla, usá "Borrar TODO el día" en el Cierre del día.`)
  }
}

export async function abrirCaja(puerto: PuertoApertura, local: string, d: DatosApertura, ahora: () => Date = () => new Date()): Promise<CashSession> {
  const fecha = d.session_date
  const { hoy, ayer } = relojCaja(ahora())
  if (fecha !== hoy && fecha !== ayer) throw new Error(MSG_FECHA_APERTURA)

  frenarSiHay(await puerto.leerCajas(local, fecha), fecha)
  if (fecha === ayer && await puerto.tieneCierreCompleto(local, fecha)) {
    throw new AperturaDesactualizada(`El ${fechaCorta(fecha)} ya tiene el cierre completo: no se puede abrir su Caja Diaria.`)
  }

  let creada: CashSession | null = null
  for (let vuelta = 1; !creada && vuelta <= 5; vuelta++) {
    const id = await idCajaDiaria(local, fecha, vuelta)
    let r: CashSession | 'choque'
    try {
      r = await puerto.insertar(id, local, d)
    } catch (e) {
      // Sin respuesta: la caja pudo haber entrado igual. Se mira por el id antes de decir nada.
      let fila: CashSession | null
      try { fila = await puerto.leerPorId(id) } catch { throw new AperturaDesactualizada(MSG_NO_SE_SABE) }
      if (!fila) throw e
      r = fila.opened_by === d.opened_by && fila.session_date === fecha && fila.status === 'open' ? fila : 'choque'
    }
    if (r !== 'choque') { creada = r; break }
    // Chocó: otro aparato abrió este mismo día. Si la fila de ese id es de OTRA fecha (se le corrigió la fecha con un
    // script), ese id está gastado y se prueba el siguiente.
    frenarSiHay(await puerto.leerCajas(local, fecha), fecha)
  }
  if (!creada) throw new AperturaDesactualizada(MSG_NO_SE_SABE)

  const mia = creada.id
  let otras: CajaLeida[]
  try {
    otras = (await puerto.leerCajas(local, fecha)).filter(c => c.id !== mia)
  } catch {
    return creada   // la caja quedó abierta; lo que no se pudo es volver a mirar si había otra
  }
  if (otras.length === 0) return creada
  try {
    // Borrar un turno arrastra sus movimientos (ON DELETE CASCADE): con plata adentro no se toca.
    if (await puerto.tieneMovimientos(mia)) throw new Error('con movimientos')
    await puerto.borrar(mia)
  } catch { throw new AperturaDesactualizada(MSG_QUEDARON_DOS) }
  throw new AperturaDesactualizada(MSG_DOS_A_LA_VEZ)
}
