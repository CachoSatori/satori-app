// Reemplazo de src/shared/api/tipsTurno.ts para las pruebas que no miran el guardado en sí: lee de los espías de tips.ts,
// todo entra a la primera y se anota con los nombres de columna de la base. El guardado de verdad se prueba con
// servidorTurno.testutil.ts.
import type { EscrituraFila, PozoTurno } from '../../shared/api/tipsFilas'
import type { PagoPropina } from '../../shared/api/tipsTurno'

interface Espias {
  upsertTipEntry: (e: Record<string, unknown>) => Promise<void>
  updateSessionPools: (id: string, pools: Record<string, number>) => Promise<void>
  savePayouts?: (p: PagoPropina[]) => Promise<void>
  closeTipSession: (id: string, userId: string) => Promise<void>
}
export const tipsTurnoFalso = (api: Espias, tips: () => Promise<typeof import('../../shared/api/tips')>) => {
  const leerAbiertos = async () => { const s = await (await tips()).getOpenTipSession(); return s ? [s] : [] }
  const leerEntradas = async (id: string) => (await tips()).getTipEntriesBySession(id)
  return {
    TIEMPOS: { tope: 8_000, lento: 2_500, esperaMin: 4_000, esperaMax: 60_000 },
    conTope: (f: (s: AbortSignal) => unknown) => Promise.resolve(f(new AbortController().signal)),
    esPasajero: () => false,
    leerAbiertos, leerEntradas,
    leerTurnos: async () => (await tips()).getTipSessions(),
    leerTurno: async () => {
      const abiertos = await leerAbiertos(), t = await tips()
      return { abiertos, sesion: abiertos[0] ?? null, entradas: abiertos[0] ? await leerEntradas(abiertos[0].id) : [], personas: await t.getAllEmployees(), puntos: await t.getRoleTipPoints() }
    },
    aplicarFila: async ({ session_id, employee_id, ahora }: EscrituraFila) => {
      if (ahora) await api.upsertTipEntry({ session_id, employee_id, hours_worked: ahora.hours, tip_amount_crc: ahora.crc, tip_amount_usd: ahora.usd, covered_role: ahora.covered })
      return { estado: 'guardado', fila: ahora }
    },
    aplicarPozo: async (id: string, antes: PozoTurno, c: Partial<PozoTurno>) => {
      await api.updateSessionPools(id, {
        ...(c.efectivoCRC !== undefined && { pool_efectivo_crc: c.efectivoCRC }), ...(c.efectivoUSD !== undefined && { pool_efectivo_usd: c.efectivoUSD }),
        ...(c.barraCRC !== undefined && { pool_barra_crc: c.barraCRC }), ...(c.barraElecCRC !== undefined && { pool_barra_electronico_crc: c.barraElecCRC }),
      })
      return { estado: 'guardado', pozo: { ...antes, ...c } }
    },
    cerrarTurno: async (id: string, _pozo: PozoTurno, _total: number, pagos: PagoPropina[], userId: string) => {
      await api.savePayouts?.(pagos); await api.closeTipSession(id, userId)
      return true
    },
    descartarTurno: async () => {},
  }
}
