// (16-dic, decisión del dueño, mig 272) «Factura solo electrónica: genera su pendiente». Servicios como el agua, el internet
// o el alquiler de purificadores no traen factura física: con la marca, cada factura electrónica que llega del proveedor
// genera sola su transferencia pendiente en Caja → Pendientes. La pone o la saca solo el dueño (la base lo exige:
// proveedor_fe_pendiente_marcar, 42501 para el resto); la leen owner, manager, cajero y contador.
// Sin la 272 (o sin red) la marca se lee como «sin marca» y no hay error en la ficha.

export interface MarcaFe {
  activo: boolean
  desde: string | null   // ISO: desde cuándo sus FE generan pendiente (las anteriores no)
  cuenta?: string | null // cuenta de gasto del P&L (finance_accounts); sin cuenta: la del «proveedor de servicios» o gastos operativos
}

type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>
type Tabla = {
  from: (t: string) => {
    select: (c: string) => {
      eq: (k: string, v: unknown) => {
        eq: (k: string, v: unknown) => { maybeSingle: () => PromiseLike<{ data: unknown; error: { message: string } | null }> }
      }
    }
  }
}
// El cliente se importa recién al usarlo (como pagoRepetido): la ficha no carga supabase solo por este módulo.
const cliente = async () => (await import('../../shared/api/supabase')).supabase as unknown as Tabla & { rpc: Rpc }

export const SIN_MARCA: MarcaFe = { activo: false, desde: null }

/** La marca vigente del proveedor. Sin fila, sin la 272 o con error: sin marca. */
export async function leerMarcaFe(supplierId: string): Promise<MarcaFe> {
  if (!supplierId) return SIN_MARCA
  try {
    const sb = await cliente()
    const { data, error } = await sb.from('proveedor_fe_pendiente_marca').select('activo, desde, account_id')
      .eq('supplier_id', supplierId).eq('vigente', true).maybeSingle()
    if (error || !data) return SIN_MARCA
    const d = data as { activo?: unknown; desde?: unknown; account_id?: unknown }
    return d.activo === true
      ? { activo: true, desde: typeof d.desde === 'string' ? d.desde : null, cuenta: typeof d.account_id === 'string' ? d.account_id : null }
      : SIN_MARCA
  } catch { return SIN_MARCA }
}

/** Pone o saca la marca (solo owner). Devuelve la marca nueva o lanza con el mensaje de la base. */
export async function cambiarMarcaFe(supplierId: string, activo: boolean, nota?: string): Promise<MarcaFe> {
  const sb = await cliente()
  const { data, error } = await sb.rpc('proveedor_fe_pendiente_marcar', { p_supplier: supplierId, p_activo: activo, p_nota: nota ?? null })
  if (error) throw new Error(error.message.replace(/^SOLO_DUENO:\s*/, ''))
  const d = (data ?? {}) as { activo?: unknown; desde?: unknown }
  return d.activo === true ? { activo: true, desde: typeof d.desde === 'string' ? d.desde : null } : SIN_MARCA
}

export const puedeMarcarFe = (rol: string | null | undefined): boolean => rol === 'owner'
export const puedeVerMarcaFe = (rol: string | null | undefined): boolean =>
  rol === 'owner' || rol === 'manager' || rol === 'cajero' || rol === 'contador'
