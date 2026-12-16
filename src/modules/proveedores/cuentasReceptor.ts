// (mig 275) Ficha del proveedor → «Cuentas del receptor». Un proveedor puede facturar a la misma cédula con varias
// «cuentas» (el texto entre paréntesis del nombre del receptor en la factura electrónica). Por cuenta, el dueño decide:
// «Genera su pendiente en Caja» (necesita además la marca «genera su pendiente» de la 272), «Otra empresa (fuera del P&L)»
// o «Normal». Solo el dueño las cambia (proveedor_fe_cuenta_regla_guardar, 42501 para el resto); el contador las ve.
// Sin la 275 (o sin red) la sección queda vacía y sin error.
import { DESTINOS, type DestinoCuenta } from '../../shared/fe/cuentaReceptor'

export interface ReglaCuenta { cuenta: string; destino: DestinoCuenta; desde: string | null }
export interface CuentaVista { cuenta: string; n: number; ultima: string | null }
export interface CuentasProveedor { reglas: ReglaCuenta[]; vistas: CuentaVista[] }

type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>
const cliente = async () => (await import('../../shared/api/supabase')).supabase as unknown as { rpc: Rpc }

export const SIN_CUENTAS: CuentasProveedor = { reglas: [], vistas: [] }

const esDestino = (d: unknown): d is DestinoCuenta => typeof d === 'string' && (DESTINOS as readonly string[]).includes(d)

/** Lee reglas vigentes y cuentas vistas desde el corte. Con error o sin la 275: vacío. */
export function leerRespuesta(data: unknown): CuentasProveedor {
  const d = (data ?? {}) as { reglas?: unknown; vistas?: unknown }
  const reglas = Array.isArray(d.reglas) ? d.reglas : []
  const vistas = Array.isArray(d.vistas) ? d.vistas : []
  return {
    reglas: reglas.flatMap(r => {
      const x = r as { cuenta?: unknown; destino?: unknown; desde?: unknown }
      return typeof x.cuenta === 'string' && esDestino(x.destino)
        ? [{ cuenta: x.cuenta, destino: x.destino, desde: typeof x.desde === 'string' ? x.desde : null }] : []
    }),
    vistas: vistas.flatMap(v => {
      const x = v as { cuenta?: unknown; n?: unknown; ultima?: unknown }
      return typeof x.cuenta === 'string' && typeof x.n === 'number'
        ? [{ cuenta: x.cuenta, n: x.n, ultima: typeof x.ultima === 'string' ? x.ultima : null }] : []
    }),
  }
}

export async function leerCuentas(supplierId: string): Promise<CuentasProveedor> {
  if (!supplierId) return SIN_CUENTAS
  try {
    const sb = await cliente()
    const { data, error } = await sb.rpc('proveedor_fe_cuentas', { p_supplier: supplierId })
    return error ? SIN_CUENTAS : leerRespuesta(data)
  } catch { return SIN_CUENTAS }
}

/** Pone (destino) o quita (null) la regla de una cuenta. Solo owner. Lanza con el mensaje de la base. */
export async function guardarRegla(supplierId: string, cuenta: string, destino: DestinoCuenta | null): Promise<void> {
  const sb = await cliente()
  const { error } = await sb.rpc('proveedor_fe_cuenta_regla_guardar', { p_supplier: supplierId, p_cuenta: cuenta, p_destino: destino, p_nota: null })
  if (error) throw new Error(error.message.replace(/^(SOLO_DUENO|CUENTA_INVALIDA|DESTINO_INVALIDO|PROVEEDOR_INACTIVO):\s*/, ''))
}

export const puedeEditarCuentas = (rol: string | null | undefined): boolean => rol === 'owner'
export const puedeVerCuentas = (rol: string | null | undefined): boolean => rol === 'owner' || rol === 'contador'
