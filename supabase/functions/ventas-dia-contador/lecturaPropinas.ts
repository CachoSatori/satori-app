// ─────────────────────────────────────────────────────────────────────────────────────────
//  Lectura de las propinas repartidas de la quincena (pedido del dueño, 16-dic-2026) — solo lectura.
//
//  Lee lo GUARDADO, igual que Propinas → Quincenal: turnos cerrados del local en la quincena
//  (`tip_sessions`), sus entradas (`tip_entries.payout_crc`, lo repartido) y, para el nombre, solo los
//  empleados de esas entradas (`employees`: id, nombre, rol, activo; sin teléfono, correo ni datos de pago).
//  El cálculo es puro (propinas.ts). Paginado y con orden fijo (R06). El cliente entra por parámetro.
// ─────────────────────────────────────────────────────────────────────────────────────────
import { armarPropinas, localDeNombre, type EmpleadoP, type EntradaP, type Propinas, type SesionP } from './propinas.ts'
import type { Cliente, RangoDias } from './lecturaPos.ts'

const PAGINA = 1000
const TANDA = 200
type Fila = Record<string, unknown>
type Respuesta = { data: Fila[] | null; error: { message?: string } | null | undefined }
interface Q {
  select(c: string): Q
  eq(c: string, v: unknown): Q
  gte(c: string, v: unknown): Q
  lte(c: string, v: unknown): Q
  in(c: string, v: unknown[]): Q
  order(c: string): Q
  range(a: number, b: number): PromiseLike<Respuesta>
}

async function todo(etapa: string, q: (a: number, b: number) => PromiseLike<Respuesta>): Promise<Fila[]> {
  const out: Fila[] = []
  for (let i = 0; ; i += PAGINA) {
    const { data, error } = await q(i, i + PAGINA - 1)
    if (error) throw new Error(`lectura ${etapa}: ${error.message ?? 'error'}`)
    out.push(...(data ?? []))
    if (!data || data.length < PAGINA) return out
  }
}
async function enTandas(etapa: string, ids: string[], q: (ids: string[], a: number, b: number) => PromiseLike<Respuesta>): Promise<Fila[]> {
  const out: Fila[] = []
  for (let i = 0; i < ids.length; i += TANDA) {
    const t = ids.slice(i, i + TANDA)
    out.push(...await todo(etapa, (a, b) => q(t, a, b)))
  }
  return out
}

export async function propinasDeQuincena(sb: Cliente, rango: RangoDias, local: string): Promise<Propinas> {
  const from = (t: string) => sb.from(t) as Q
  const locales = await todo('locations', (a, b) => from('locations').select('id, name').order('id').range(a, b))
  const locId = localDeNombre(locales as Array<{ id: string; name: string }>, local)
  if (!locId) throw new Error('local sin coincidencia en locations')
  const sesiones = await todo('tip_sessions', (a, b) => from('tip_sessions')
    .select('id, session_date, pool_total_crc').eq('status', 'closed').eq('location_id', locId)
    .gte('session_date', rango.desde).lte('session_date', rango.hasta).order('id').range(a, b)) as unknown as SesionP[]
  const sids = sesiones.map(s => s.id)
  const entradas = await enTandas('tip_entries', sids, (t, a, b) => from('tip_entries')
    .select('id, session_id, employee_id, payout_crc, hours_worked, covered_role').in('session_id', t).order('id').range(a, b)) as unknown as EntradaP[]
  const eids = [...new Set(entradas.map(e => e.employee_id))]
  const empleados = await enTandas('employees', eids, (t, a, b) => from('employees')
    .select('id, full_name, role, is_active').in('id', t).order('id').range(a, b)) as unknown as EmpleadoP[]
  return armarPropinas(sesiones, entradas, empleados, rango)
}
