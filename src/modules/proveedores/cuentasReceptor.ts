// (mig 275) Ficha del proveedor → «Cuentas del receptor». Un proveedor puede facturar a la misma cédula con varias
// «cuentas» (el texto entre paréntesis del nombre del receptor en la factura electrónica). Por cuenta, el dueño decide:
// «Genera su pendiente en Caja» (necesita además la marca «genera su pendiente» de la 272), «Otra empresa (fuera del P&L)»
// o «Normal». Solo el dueño las cambia (proveedor_fe_cuenta_regla_guardar, 42501 para el resto); el contador las ve.
// Sin la 275 (o sin red) la sección queda vacía y sin error.
import { DESTINOS, TEXTO_DESTINO, type DestinoCuenta } from '../../shared/fe/cuentaReceptor'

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

/** Cómo quedan las reglas del proveedor DESPUÉS de guardar este cambio (para la confirmación). */
export interface EfectoRegla { reglasDespues: number; pendienteDespues: boolean; marcaPendiente: boolean | null }

/** Efecto de poner `destino` (null = quitar) en `cuenta`, dadas las reglas vigentes. */
export function efectoRegla(reglas: readonly ReglaCuenta[], cuenta: string, destino: DestinoCuenta | null,
  marcaPendiente: boolean | null): EfectoRegla {
  const otras = reglas.filter(r => r.cuenta !== cuenta)
  return {
    reglasDespues: otras.length + (destino ? 1 : 0),
    pendienteDespues: destino === 'pendiente' || otras.some(r => r.destino === 'pendiente'),
    marcaPendiente,
  }
}

// V2 (ronda 2 de #565): una sola regla —aunque sea «Normal»— cambia lo que pasa con TODAS las cuentas sin regla del
// proveedor (dejan de generar el pendiente de la 272). La confirmación lo dice en claro.
export const TEXTO_CONFIRMAR_CUENTA = (cuenta: string, destino: DestinoCuenta | null, ef: EfectoRegla) => {
  const partes = [
    `Cuenta «${cuenta}»: ${destino ? TEXTO_DESTINO[destino].toLowerCase() : 'sin regla'}.`,
    'Aplica a las facturas que lleguen desde ahora (las anteriores no cambian).',
  ]
  if (ef.reglasDespues > 0) {
    partes.push('Con reglas puestas, las cuentas SIN regla y las facturas sin cuenta no generan pendiente ni se clasifican solas.')
    if (ef.marcaPendiente && !ef.pendienteDespues) {
      partes.push('⚠ Este proveedor tiene la marca «genera su pendiente»: con estas reglas ninguna de sus facturas va a generar pendiente.')
    }
  } else {
    partes.push('Sin reglas, todas las facturas de este proveedor vuelven a funcionar como antes.')
  }
  partes.push('¿Guardar?')
  return partes.join(' ')
}
