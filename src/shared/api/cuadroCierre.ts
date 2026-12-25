// Lee si cuadró la caja (la regla, en `modules/cash/cuadro.ts`) para el Inicio y el Resumen diario. SOLO LECTURA. Si algo no se
// puede leer, rechaza: nunca «Cuadró» por no saber.
import { supabase } from './supabase'
import { LOCAL_CAJA } from '../../modules/cash/fechaPendiente'
import { SUBCAT_AJUSTE_CIERRE } from '../../modules/cash/cierrePozo'
import { cuadroDelCierre, inicioAjuste, type Cuadro, type FilaAjuste, type FilaCierre } from '../../modules/cash/cuadro'

const COLUMNAS = 'session_date,tipo,diferencia_crc,ajuste_tipo'
const LOCAL = 'location_id' as 'id'   // mig 091: la columna está en la base y no en los tipos generados
const cierres = () => supabase.from('cash_cierres_dia').select(COLUMNAS).eq(LOCAL, LOCAL_CAJA)

async function conAjustes(c: FilaCierre): Promise<Cuadro> {
  const { data, error } = await supabase.from('cash_movements').select('movement_type,amount_usd').eq(LOCAL, LOCAL_CAJA)
    .eq('subcategory', SUBCAT_AJUSTE_CIERRE).like('description', `${inicioAjuste(c.session_date)}%`)
  if (error) throw new Error(error.message)
  return cuadroDelCierre(c, (data ?? []) as FilaAjuste[])
}

/** El último día cerrado, por la fecha del cierre y no por la hora en que se selló. `null` = no hay ninguno. */
export async function leerUltimoCierre(hoy: string): Promise<Cuadro | null> {
  const { data, error } = await cierres().eq('tipo', 'completo').lte('session_date', hoy).order('session_date', { ascending: false }).limit(1)
  if (error) throw new Error(error.message)
  const c = ((data ?? []) as FilaCierre[])[0]
  return c ? conAjustes(c) : null
}

/** El cierre de un día: `mediodia` = falta cerrar la noche; `null` = no se cerró (o se deshizo). */
export async function leerCierreDe(fecha: string): Promise<Cuadro | 'mediodia' | null> {
  const { data, error } = await cierres().eq('session_date', fecha)
  if (error) throw new Error(error.message)
  const filas = (data ?? []) as FilaCierre[]
  const completo = filas.find(c => c.tipo === 'completo')
  return completo ? conAjustes(completo) : filas.length > 0 ? 'mediodia' : null
}
