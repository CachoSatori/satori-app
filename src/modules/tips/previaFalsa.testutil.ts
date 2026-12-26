// Solo pruebas: lo que contestaría `propina_correccion_previa` (mig 318) para un turno y sus entradas. Todo ficticio.
import type { Previa } from '../../shared/api/propinaCorreccion'

export function previaDe(sesion: unknown, entradas: unknown[], cambios: Partial<Previa> = {}): Previa {
  const s = sesion as Record<string, unknown>
  const es = entradas as Array<{ tip_amount_crc: number; tip_amount_usd: number }>
  const tc = Number(s.exchange_rate)
  return {
    huella: 'h1',
    turno: { ...s, fecha: s.session_date, turno: s.shift_type } as unknown as Previa['turno'],
    entradas: entradas as Previa['entradas'],
    electronico: es.reduce((t, e) => t + e.tip_amount_crc + e.tip_amount_usd * tc, Number(s.pool_barra_electronico_crc)),
    caso: 'sin_pago', pagos: 0, turnos_iguales: 0, pago: null, ajustes: 0, correcciones: 0, ajustes_pendientes: 0, monto_pendiente: 0, ajustes_detalle: [], vigente: null,
    caja: { session_id: null, dia: '2026-12-25', sin_cerrar: null },
    ...cambios,
  }
}
