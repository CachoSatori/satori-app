// (22-dic, pedido del dueño, mig 307) «Se paga sin factura física». Proveedores que casi nunca traen factura en papel (a
// crédito y por transferencia, o con tarjeta): sus facturas electrónicas no van a «🧾 Facturas sueltas» como «sin foto» a
// los 3 días; aparecen solo si pasan los días de espera de la marca sin pago unido. La pone o la saca solo el dueño (la
// base lo exige: proveedor_sin_factura_fisica_marcar, 42501 para el resto); la leen owner, manager, cajero y contador.
// Sin la 307 (o sin red) la marca se lee como «sin marca» y no hay error en la ficha.

export interface MarcaSinPapel {
  activo: boolean
  dias: number | null    // días de espera desde la emisión (7 a 90); null sin marca
  desde: string | null   // ISO: desde cuándo está puesta
}

/** Las opciones del selector (la base acepta de 7 a 90). */
export const DIAS_OPCIONES = [15, 20, 30, 45, 60] as const
export const DIAS_POR_DEFECTO = 30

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
// El cliente se importa recién al usarlo (como la marca de la 272): la ficha no carga supabase solo por este módulo.
const cliente = async () => (await import('../../shared/api/supabase')).supabase as unknown as Tabla & { rpc: Rpc }

export const SIN_MARCA_PAPEL: MarcaSinPapel = { activo: false, dias: null, desde: null }

const diasValidos = (x: unknown): number | null => (typeof x === 'number' && Number.isInteger(x) && x >= 7 && x <= 90 ? x : null)

/** La marca vigente del proveedor. Sin fila, sin la 307 o con error: sin marca. */
export async function leerMarcaSinPapel(supplierId: string): Promise<MarcaSinPapel> {
  if (!supplierId) return SIN_MARCA_PAPEL
  try {
    const sb = await cliente()
    const { data, error } = await sb.from('proveedor_sin_factura_fisica').select('activo, dias, desde')
      .eq('supplier_id', supplierId).eq('vigente', true).maybeSingle()
    if (error || !data) return SIN_MARCA_PAPEL
    const d = data as { activo?: unknown; dias?: unknown; desde?: unknown }
    const dias = diasValidos(d.dias)
    return d.activo === true && dias !== null
      ? { activo: true, dias, desde: typeof d.desde === 'string' ? d.desde : null }
      : SIN_MARCA_PAPEL
  } catch { return SIN_MARCA_PAPEL }
}

/** Pone (con sus días), cambia los días o saca la marca (solo owner). Devuelve la marca nueva o lanza con el mensaje de la base. */
export async function cambiarMarcaSinPapel(supplierId: string, activo: boolean, dias: number = DIAS_POR_DEFECTO): Promise<MarcaSinPapel> {
  const sb = await cliente()
  const { data, error } = await sb.rpc('proveedor_sin_factura_fisica_marcar', { p_supplier: supplierId, p_activo: activo, p_dias: dias, p_nota: null })
  if (error) throw new Error(error.message.replace(/^(SOLO_DUENO|DIAS_INVALIDOS|PROVEEDOR_INACTIVO):\s*/, ''))
  const d = (data ?? {}) as { activo?: unknown; dias?: unknown; desde?: unknown }
  const n = diasValidos(d.dias)
  return d.activo === true && n !== null ? { activo: true, dias: n, desde: typeof d.desde === 'string' ? d.desde : null } : SIN_MARCA_PAPEL
}

// Las confirmaciones de la ficha (las prueba MarcaSinFacturaFisica.test.tsx).
export const textoConfirmarSinPapel = (dias: number) =>
  `Las facturas electrónicas de este proveedor dejan de aparecer en «Facturas sueltas» como «sin foto». Aparecen solo si pasan ` +
  `${dias} días desde la emisión sin un pago unido en Caja. Vale también para las que ya llegaron. ¿Marcar?`
export const textoConfirmarDias = (dias: number) =>
  `Facturas sueltas va a esperar ${dias} días sin pago unido antes de avisar las facturas de este proveedor. ¿Cambiar?`

export const puedeMarcarSinPapel = (rol: string | null | undefined): boolean => rol === 'owner'
export const puedeVerMarcaSinPapel = (rol: string | null | undefined): boolean =>
  rol === 'owner' || rol === 'manager' || rol === 'cajero' || rol === 'contador'
