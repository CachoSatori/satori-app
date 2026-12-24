// Reemplazo de src/shared/api/tipsTurno.ts para las pruebas que no miran el guardado en sí: todo entra a la primera y se
// anota en los espías con los nombres de columna de la base. El guardado de verdad se prueba con servidorTurno.testutil.ts.
import type { EscrituraFila, PozoTurno } from '../../shared/api/tipsFilas'

interface Espias {
  upsertTipEntry: (e: Record<string, unknown>) => Promise<void>
  updateSessionPools: (id: string, pools: Record<string, number>) => Promise<void>
}
export const tipsTurnoFalso = (api: Espias) => ({
  colaDelTurno: async () => new Map(),
  guardarFilaTurno: async ({ session_id, employee_id, ahora }: EscrituraFila) => {
    if (ahora) await api.upsertTipEntry({ session_id, employee_id, hours_worked: ahora.hours, tip_amount_crc: ahora.crc, tip_amount_usd: ahora.usd, covered_role: ahora.covered })
    return { estado: 'guardado', fila: ahora }
  },
  guardarPozoTurno: async (id: string, antes: PozoTurno, c: Partial<PozoTurno>) => {
    await api.updateSessionPools(id, {
      ...(c.efectivoCRC !== undefined && { pool_efectivo_crc: c.efectivoCRC }), ...(c.efectivoUSD !== undefined && { pool_efectivo_usd: c.efectivoUSD }),
      ...(c.barraCRC !== undefined && { pool_barra_crc: c.barraCRC }), ...(c.barraElecCRC !== undefined && { pool_barra_electronico_crc: c.barraElecCRC }),
    })
    return { estado: 'guardado', pozo: { ...antes, ...c } }
  },
})
