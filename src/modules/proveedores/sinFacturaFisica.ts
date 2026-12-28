// (22-dic, pedido del dueño, mig 308) «Se paga sin factura física». Proveedores que casi nunca traen factura en papel (a
// crédito y por transferencia, o con tarjeta): sus facturas electrónicas no van a «🧾 Facturas sueltas» como «sin foto» a
// los 3 días; aparecen solo si pasan los días de espera de la marca sin pago unido. La pone o la saca solo el dueño (la
// base lo exige: proveedor_sin_factura_fisica_marcar, 42501 para el resto); la leen owner, manager, cajero y contador.
// Si la marca no se pudo leer (sin red, o base todavía sin la 308) NO se toma como «sin marca»: la ficha lo dice y no la deja
// cambiar hasta leerla bien, porque guardar encima pisaría la marca real. El resto de la ficha no depende de esto.

export interface MarcaSinPapel {
  activo: boolean
  dias: number | null    // días de espera desde la emisión (7 a 90); null sin marca
  desde: string | null   // ISO: desde cuándo está puesta
}

/** Las opciones del selector (la base acepta de 7 a 90). */
export const DIAS_OPCIONES = [15, 20, 30, 45, 60] as const
export const DIAS_POR_DEFECTO = 30

/** Lo que dio la lectura: la marca (con o sin ella), la base todavía sin la 308, o un error. */
export type LecturaMarca = { estado: 'ok'; marca: MarcaSinPapel } | { estado: 'no_disponible' } | { estado: 'error' }

type ErrorBase = { message: string; code?: string }
type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: ErrorBase | null }>
type Tabla = {
  from: (t: string) => {
    select: (c: string) => {
      eq: (k: string, v: unknown) => {
        eq: (k: string, v: unknown) => { maybeSingle: () => PromiseLike<{ data: unknown; error: ErrorBase | null }> }
      }
    }
  }
}
// El cliente se importa recién al usarlo (como la marca de la 272): la ficha no carga supabase solo por este módulo.
const cliente = async () => (await import('../../shared/api/supabase')).supabase as unknown as Tabla & { rpc: Rpc }

export const SIN_MARCA_PAPEL: MarcaSinPapel = { activo: false, dias: null, desde: null }

const diasValidos = (x: unknown): number | null => (typeof x === 'number' && Number.isInteger(x) && x >= 7 && x <= 90 ? x : null)

export const TEXTO_NO_DISPONIBLE = 'Esta marca todavía no se puede usar: falta una actualización de la base. Lo demás de la ficha funciona igual.'
export const TEXTO_NO_SE_LEYO = 'No se pudo leer si este proveedor tiene la marca. Para no pisarla, no se puede cambiar hasta leerla bien.'
export const TEXTO_NO_SE_GUARDO = 'No se pudo guardar la marca. Revisá la conexión y probá de nuevo.'

/** La base todavía no tiene la tabla o la función de la 308 (entre el deploy y la migración). */
const faltaLa308 = (e: ErrorBase): boolean => ['PGRST205', 'PGRST202', '42P01', '42883'].includes(e.code ?? '')

/** La marca vigente del proveedor. Sin fila: sin marca. Si no se pudo leer, lo dice (nunca «sin marca»). */
export async function leerMarcaSinPapel(supplierId: string): Promise<LecturaMarca> {
  if (!supplierId) return { estado: 'error' }
  try {
    const sb = await cliente()
    const { data, error } = await sb.from('proveedor_sin_factura_fisica').select('activo, dias, desde')
      .eq('supplier_id', supplierId).eq('vigente', true).maybeSingle()
    if (error) return { estado: faltaLa308(error) ? 'no_disponible' : 'error' }
    if (!data) return { estado: 'ok', marca: SIN_MARCA_PAPEL }
    const d = data as { activo?: unknown; dias?: unknown; desde?: unknown }
    if (d.activo === false) return { estado: 'ok', marca: SIN_MARCA_PAPEL }
    const dias = diasValidos(d.dias)
    if (d.activo !== true || dias === null) return { estado: 'error' }
    return { estado: 'ok', marca: { activo: true, dias, desde: typeof d.desde === 'string' ? d.desde : null } }
  } catch { return { estado: 'error' } }
}

/** Todas las marcas puestas (proveedor → días de espera), para «Cruce de compras». null = no se pudieron leer, o vino una que
 *  no se entiende: quien llama no aparta ninguna factura y lo dice. */
export async function leerMarcasSinPapel(): Promise<Map<string, number> | null> {
  try {
    const sb = await cliente() as unknown as { from: (t: string) => { select: (c: string) => { eq: (k: string, v: unknown) => {
      eq: (k: string, v: unknown) => PromiseLike<{ data: unknown; error: ErrorBase | null }> } } } }
    const { data, error } = await sb.from('proveedor_sin_factura_fisica').select('supplier_id, dias').eq('vigente', true).eq('activo', true)
    if (error || !Array.isArray(data)) return null
    const m = new Map<string, number>()
    for (const x of data as { supplier_id?: unknown; dias?: unknown }[]) {
      const dias = diasValidos(x.dias)
      if (typeof x.supplier_id !== 'string' || dias === null) return null
      m.set(x.supplier_id, dias)
    }
    return m
  } catch { return null }
}

/** Lo que dice la base en español (con su código delante, o «No existe ese proveedor»); lo técnico, traducido. */
function mensajeAlGuardar(e: ErrorBase): string {
  if (faltaLa308(e)) return TEXTO_NO_DISPONIBLE
  const propio = /^(?:SOLO_DUENO|DIAS_INVALIDOS|PROVEEDOR_INACTIVO):\s*(.+)$/s.exec(e.message)
  if (propio) return propio[1]
  return e.message === 'No existe ese proveedor' ? e.message : TEXTO_NO_SE_GUARDO
}

/** Pone (con sus días), cambia los días o saca la marca (solo owner). Devuelve la marca nueva o lanza con un mensaje en español. */
export async function cambiarMarcaSinPapel(supplierId: string, activo: boolean, dias: number = DIAS_POR_DEFECTO): Promise<MarcaSinPapel> {
  let r: { data: unknown; error: ErrorBase | null }
  try {
    const sb = await cliente()
    r = await sb.rpc('proveedor_sin_factura_fisica_marcar', { p_supplier: supplierId, p_activo: activo, p_dias: dias, p_nota: null })
  } catch { throw new Error(TEXTO_NO_SE_GUARDO) }
  if (r.error) throw new Error(mensajeAlGuardar(r.error))
  const d = (r.data ?? {}) as { activo?: unknown; dias?: unknown; desde?: unknown }
  const n = diasValidos(d.dias)
  return d.activo === true && n !== null ? { activo: true, dias: n, desde: typeof d.desde === 'string' ? d.desde : null } : SIN_MARCA_PAPEL
}

// Las confirmaciones de la ficha (las prueba MarcaSinFacturaFisica.test.tsx).
export const textoConfirmarSinPapel = (dias: number) =>
  `Las facturas electrónicas de este proveedor dejan de aparecer en «Facturas sueltas» como «sin foto». Aparecen solo si pasan ` +
  `${dias} días desde la emisión sin un pago unido en Caja. «Cruce de compras» tampoco pregunta si llegó el producto. Vale también para las que ya llegaron. ¿Marcar?`
export const textoConfirmarDias = (dias: number) =>
  `Facturas sueltas va a esperar ${dias} días sin pago unido antes de avisar las facturas de este proveedor. ¿Cambiar?`

export const puedeMarcarSinPapel = (rol: string | null | undefined): boolean => rol === 'owner'
export const puedeVerMarcaSinPapel = (rol: string | null | undefined): boolean =>
  rol === 'owner' || rol === 'manager' || rol === 'cajero' || rol === 'contador'
