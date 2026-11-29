// Incidente 27/28-nov: la fecha por defecto del Cierre del día es el día más viejo sin cierre completo DEL LOCAL, no
// el del calendario. Reloj fijo a las 00:30 CR del 28 (06:30 UTC) y de noche (R34). Datos ficticios.
import { describe, it, expect } from 'vitest'
import type { CashCierreDia, CashMovement, CashSession } from '../../shared/types/database'
import { todayCR } from '../../shared/utils'
import { conRelojCR, RELOJES_CR } from '../../test/relojCR.testutil'
import {
  alertaDelLocal, claveConfirmacion, marcaVigente, renovarMarca, RENUEVA_MARCA_MS, VIDA_MARCA_MS, diaPendienteDeCierre, esDiaReal, fechaCorta, fechaDeTrabajo, fechaGuardadaVale, fechaInicialCierre, filasDelLocal, pideConfirmarFecha,
} from './fechaPendiente'

const CORTE = '2026-07-22'
let seq = 0
const mov = (session_id: string, location_id?: string): CashMovement => ({
  id: `m${++seq}`, session_id, created_by: 'u1', movement_type: 'egreso_operativo', amount_crc: 15_000, amount_usd: 0,
  currency: 'CRC', exchange_rate: 500, description: '', subcategory: '', supplier_id: null, supplier_name: null,
  employee_name: null, method: 'Efectivo', shift: '', caja_origen: 'Caja Proveedores', status: 'aprobado',
  approved_by: null, approved_at: null, account_id: null, created_at: '2026-11-27T20:00:00Z', updated_at: '2026-11-27T20:00:00Z',
  ...(location_id ? { location_id } : {}),
} as CashMovement)
const ses = (id: string, session_date: string, status = 'closed', location_id?: string): CashSession =>
  ({ id, session_date, status, cajero_name: 'Caja Prueba', ...(location_id ? { location_id } : {}) }) as CashSession
const cierre = (session_date: string, tipo = 'completo', location_id?: string): CashCierreDia =>
  ({ session_date, tipo, ...(location_id ? { location_id } : {}) }) as CashCierreDia

describe('a las 00:30 CR del 28-nov (en UTC ya son las 06:30 del 28)', () => {
  conRelojCR({ iso: '2026-11-28T06:30:00Z', hoy: '2026-11-28' })

  it('el 27 con plata movida y sin cierre completo → el Cierre abre en el 27, no en el 28', () => {
    const hoy = todayCR()
    const alerta = alertaDelLocal({ hoy, local: 'santa-teresa', corte: CORTE,
      sessions: [ses('s27', '2026-11-27')], movements: [mov('s27')], cierres: [cierre('2026-11-26')] })
    const pendiente = diaPendienteDeCierre(alerta)
    expect(pendiente).toBe('2026-11-27')
    expect(fechaInicialCierre({ hoy, pendiente })).toBe('2026-11-27')
  })

  it('el 27 solo con el Mediodía sellado (lo que pasó) sigue pendiente', () => {
    const alerta = alertaDelLocal({ hoy: todayCR(), local: 'santa-teresa', corte: CORTE,
      sessions: [], movements: [], cierres: [cierre('2026-11-27', 'parcial_mediodia')] })
    expect(diaPendienteDeCierre(alerta)).toBe('2026-11-27')
  })

  it('con todo cerrado → hoy', () => {
    const hoy = todayCR()
    const alerta = alertaDelLocal({ hoy, local: 'santa-teresa', corte: CORTE,
      sessions: [ses('s27', '2026-11-27')], movements: [mov('s27')], cierres: [cierre('2026-11-27')] })
    const pendiente = diaPendienteDeCierre(alerta)
    expect(pendiente).toBeNull()
    expect(fechaInicialCierre({ hoy, pendiente })).toBe('2026-11-28')
  })

  it('el más viejo gana (25 y 27 pendientes → 25), y cuenta un turno abierto de un día anterior', () => {
    const alerta = alertaDelLocal({ hoy: todayCR(), local: 'santa-teresa', corte: CORTE,
      sessions: [ses('s25', '2026-11-25'), ses('s27', '2026-11-27')], movements: [mov('s27'), mov('s25')], cierres: [] })
    expect(diaPendienteDeCierre(alerta)).toBe('2026-11-25')
    expect(diaPendienteDeCierre({ dias: [{ fecha: '2026-11-27', motivos: ['ventas'], movimientos: 0, crc: 0 }],
      turnos: [{ id: 'x', fecha: '2026-11-26', cajero: null }] })).toBe('2026-11-26')
  })

  it('un local no ve los pendientes de otro', () => {
    const hoy = todayCR()
    const datos = {
      hoy, corte: CORTE,
      // Nosara: el 27 con plata y sin cerrar. Santa Teresa: el 27 cerrado (filas sin local = santa-teresa, default 091).
      sessions: [ses('n27', '2026-11-27', 'closed', 'nosara'), ses('s27', '2026-11-27')],
      movements: [mov('n27', 'nosara'), mov('s27')],
      cierres: [cierre('2026-11-27')],
    }
    expect(diaPendienteDeCierre(alertaDelLocal({ ...datos, local: 'santa-teresa' }))).toBeNull()
    expect(diaPendienteDeCierre(alertaDelLocal({ ...datos, local: 'nosara' }))).toBe('2026-11-27')
    // Y un cierre completo de Santa Teresa no cierra el día de Nosara.
    expect(filasDelLocal(datos.cierres, 'nosara')).toEqual([])
  })
})

describe.each(RELOJES_CR)('reloj fijo $hoy · $caso', reloj => {
  conRelojCR(reloj)
  it('sin pendiente arranca en el hoy de CR; una fecha pedida futura no vale', () => {
    expect(fechaInicialCierre({ hoy: todayCR(), pendiente: null })).toBe(reloj.hoy)
    expect(fechaInicialCierre({ hoy: todayCR(), pedida: '2999-01-01', pendiente: null })).toBe(reloj.hoy)
  })
})

describe('fechaInicialCierre · pideConfirmarFecha · fechaCorta', () => {
  it('la fecha pedida desde la alerta manda sobre el pendiente', () => {
    expect(fechaInicialCierre({ hoy: '2026-11-28', pedida: '2026-11-20', pendiente: '2026-11-27' })).toBe('2026-11-20')
  })
  it('solo pide confirmar una fecha MÁS NUEVA que el pendiente', () => {
    expect(pideConfirmarFecha('2026-11-28', '2026-11-27')).toBe(true)
    expect(pideConfirmarFecha('2026-11-27', '2026-11-27')).toBe(false)
    expect(pideConfirmarFecha('2026-11-20', '2026-11-27')).toBe(false)
    expect(pideConfirmarFecha('2026-11-28', null)).toBe(false)
    expect(pideConfirmarFecha('2026-11-28', undefined)).toBe(false)
  })
  it('«27-nov», sin Date', () => {
    expect(fechaCorta('2026-11-27')).toBe('27-nov')
    expect(fechaCorta('2027-01-01')).toBe('1-ene')
    expect(fechaCorta('2026-09-05')).toBe('5-set')
    expect(fechaCorta('raro')).toBe('raro')
  })
})

// (#390, Menor 4) Bordes de medianoche en CR (UTC-6): 23:59 del 27 = 05:59Z del 28; 00:00 del 28 = 06:00Z.
describe.each([
  { iso: '2026-11-28T05:59:00Z', hoy: '2026-11-27', caso: '23:59 CR del 27 (en UTC ya es el 28)', pendiente: null, inicial: '2026-11-27' },
  { iso: '2026-11-28T06:00:00Z', hoy: '2026-11-28', caso: '00:00 CR del 28', pendiente: '2026-11-27', inicial: '2026-11-27' },
  { iso: '2026-11-28T06:30:00Z', hoy: '2026-11-28', caso: '00:30 CR del 28', pendiente: '2026-11-27', inicial: '2026-11-27' },
])('medianoche · $caso', reloj => {
  conRelojCR(reloj)
  it('el 27 con plata y sin cerrar: pendiente solo cuando el 27 ya es «ayer» en CR', () => {
    const hoy = todayCR()
    expect(hoy).toBe(reloj.hoy)
    const alerta = alertaDelLocal({ hoy, local: 'santa-teresa', corte: CORTE,
      sessions: [ses('s27', '2026-11-27')], movements: [mov('s27')], cierres: [] })
    const pendiente = diaPendienteDeCierre(alerta)
    expect(pendiente).toBe(reloj.pendiente)
    expect(fechaInicialCierre({ hoy, pendiente })).toBe(reloj.inicial)
    // Elegir el 28 a las 23:59 del 27 no es posible (futuro); desde las 00:00 pide confirmar.
    expect(pideConfirmarFecha('2026-11-28', pendiente)).toBe(reloj.pendiente !== null)
  })
})

describe('fechaDeTrabajo (URL, por local) · claveConfirmacion', () => {
  const p = (q: string) => new URLSearchParams(q)
  it('vale la del mismo local y no futura', () => {
    expect(fechaDeTrabajo(p('fecha=2026-11-27&local=santa-teresa'), 'santa-teresa', '2026-11-28')).toBe('2026-11-27')
    expect(fechaDeTrabajo(p('fecha=2026-11-28&local=santa-teresa'), 'santa-teresa', '2026-11-28')).toBe('2026-11-28')
  })
  it('otro local, sin local, futura o mal escrita → null', () => {
    expect(fechaDeTrabajo(p('fecha=2026-11-27&local=nosara'), 'santa-teresa', '2026-11-28')).toBeNull()
    expect(fechaDeTrabajo(p('fecha=2026-11-27'), 'santa-teresa', '2026-11-28')).toBeNull()
    expect(fechaDeTrabajo(p('fecha=2026-11-29&local=santa-teresa'), 'santa-teresa', '2026-11-28')).toBeNull()
    expect(fechaDeTrabajo(p('fecha=27-11-2026&local=santa-teresa'), 'santa-teresa', '2026-11-28')).toBeNull()
    // (#390 r2 Menor 2) Fechas que no existen en el calendario.
    expect(fechaDeTrabajo(p('fecha=2026-02-30&local=santa-teresa'), 'santa-teresa', '2026-11-28')).toBeNull()
    expect(fechaDeTrabajo(p('fecha=2026-11-31&local=santa-teresa'), 'santa-teresa', '2026-11-28')).toBeNull()
  })
  it('esDiaReal: bisiestos y meses cortos', () => {
    expect(esDiaReal('2028-02-29')).toBe(true)
    expect(esDiaReal('2026-02-29')).toBe(false)
    expect(esDiaReal('2026-04-31')).toBe(false)
    expect(esDiaReal('2026-13-01')).toBe(false)
    expect(esDiaReal('2026-11-30')).toBe(true)
  })
  it('(#390 r2 I1) la fecha guardada vale si NO está completa o si es de esta visita', () => {
    const cierres = [cierre('2026-11-27'), cierre('2026-11-29', 'parcial_mediodia'), cierre('2026-11-26', 'completo', 'nosara')]
    const base = { local: 'santa-teresa', cierres, deEstaVisita: new Set<string>() }
    expect(fechaGuardadaVale({ ...base, fecha: '2026-11-27' })).toBeNull()                    // completa → no manda
    expect(fechaGuardadaVale({ ...base, fecha: '2026-11-29' })).toBe('2026-11-29')            // solo Mediodía → manda
    expect(fechaGuardadaVale({ ...base, fecha: '2026-11-26' })).toBe('2026-11-26')            // completa en OTRO local
    expect(fechaGuardadaVale({ ...base, fecha: '2026-11-27', deEstaVisita: new Set(['2026-11-27']) })).toBe('2026-11-27')
    expect(fechaGuardadaVale({ ...base, fecha: null })).toBeNull()
  })
  it('la confirmación es por par pendiente/fecha', () => {
    expect(claveConfirmacion('2026-11-27', '2026-11-28')).toBe('2026-11-27>2026-11-28')
    expect(claveConfirmacion('2026-11-26', '2026-11-28')).not.toBe(claveConfirmacion('2026-11-27', '2026-11-28'))
  })
})

describe('(#390 r4) marcaVigente: misma entrada y menos de 12 h', () => {
  const m = { fecha: '2026-11-27', entrada: 2, desde: 1_000 }
  it('vale en la misma entrada, antes de 12 h', () => {
    expect(marcaVigente(m, { entrada: 2, ahora: 1_000 + VIDA_MARCA_MS - 1 })).toBe('2026-11-27')
  })
  it('no vale en otra entrada, a las 12 h ni sin marca', () => {
    expect(marcaVigente(m, { entrada: 3, ahora: 2_000 })).toBeNull()
    expect(marcaVigente(m, { entrada: 2, ahora: 1_000 + VIDA_MARCA_MS })).toBeNull()
    expect(marcaVigente(null, { entrada: 2, ahora: 2_000 })).toBeNull()
  })
})

describe('(#390 r5) renovarMarca: las 12 h cuentan desde el último trabajo', () => {
  const m = { fecha: '2026-11-27', entrada: 1, desde: 0 }
  it('renueva en la misma entrada (con un mínimo entre renovaciones)', () => {
    expect(renovarMarca(m, { entrada: 1, ahora: 5 * 3_600_000 })).toEqual({ ...m, desde: 5 * 3_600_000 })
    expect(renovarMarca(m, { entrada: 1, ahora: RENUEVA_MARCA_MS - 1 })).toBe(m)
  })
  it('no renueva otra entrada ni sin marca', () => {
    expect(renovarMarca(m, { entrada: 2, ahora: 5 * 3_600_000 })).toBe(m)
    expect(renovarMarca(null, { entrada: 1, ahora: 1 })).toBeNull()
  })
})
