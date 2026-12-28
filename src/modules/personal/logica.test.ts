import { describe, expect, it } from 'vitest'
import { cambioTxt, colones, compararMinimo, cuentaTxt, errorBaja, errorCuenta, errorDocumento, errorMontos, errorTelefono, faltaTxt, fechaTxt, leerMonto, parecida, partirLista, sumarDias, tarifaTxt, trabajoHasta } from './logica'
import type { PersonaLista } from './tipos'

const p = (nombre: string, x: Partial<PersonaLista> = {}): PersonaLista => ({ ficha: 'f', es_mia: false, empleado: nombre, nombre, rol: 'cocina', roles: ['cocina'], activa: true, ingreso: null, salida: null, faltan: [], acceso_app: null, baja: null, ...x })
/** Un IBAN inventado con el control bien calculado. */
const iban = (resto: string) => { let r = 0; for (const x of `${resto}CR00`) for (const d of String(parseInt(x, 36))) r = (r * 10 + Number(d)) % 97; return `CR${String(98 - r).padStart(2, '0')}${resto}` }

describe('plata', () => {
  it('lee lo que se escribe en Costa Rica y no adivina lo dudoso', () => {
    expect(['1500', '1.500', '1 500', '₡1.500', '1.500,50', '12,5', ''].map(leerMonto)).toEqual([1500, 1500, 1500, 1500, 1500.5, 12.5, null])
    for (const x of ['1.50', '1,500.00', 'mil', '-5', '1.5000']) expect(leerMonto(x), x).toBeNaN()
  })
  it('muestra los colones con punto de miles, y nunca una tarifa vacía como ₡0', () => {
    expect(colones(1234567)).toBe('₡1.234.567')
    expect(tarifaTxt({ por_hora: 1500, fijo: null })).toBe('₡1.500 por hora')
    expect(tarifaTxt({ por_hora: 1500, fijo: 100000 })).toBe('₡1.500 por hora + ₡100.000 fijos por quincena')
  })
})

it('montos, teléfono y documento: lo mismo que frena la base se dice antes', () => {
  for (const x of [0, NaN, -1, 0.001, 1e12]) { expect(errorMontos(x, null), String(x)).toMatch(/Revisá/); expect(errorMontos(null, x), String(x)).toMatch(/Revisá/) }
  expect(errorMontos(1500, null)).toBeNull(); expect(errorMontos(null, null)).toBeNull()
  expect(errorTelefono('12-3')).toMatch(/faltan/); expect(errorTelefono('')).toBeNull(); expect(errorTelefono('8000-0001')).toBeNull()
  expect(errorDocumento('--')).toMatch(/Revisá/); expect(errorDocumento('A-123')).toBeNull()
})

describe('salario mínimo', () => {
  const m = { por_mes: 240000, decreto: 'Decreto ficticio', desde: '2026-01-01' }   // ÷30 = 8.000 por día
  it('los tres divisores, y en cuál queda por debajo', () => {
    const c = compararMinimo(m, 1100, null)
    expect(c.filas.map(f => [f.minimo, f.debajo])).toEqual([[1000, false], [1142.86, true], [1333.33, true]])
  })
  it('justo en el mínimo no es por debajo', () => {
    expect(compararMinimo(m, 1000, null).filas[0].debajo).toBe(false)
    expect(compararMinimo(m, 1142.86, null).filas[1].debajo).toBe(false)
  })
  it('el fijo se compara por quincena; con los dos juntos no afirma nada', () => {
    expect(compararMinimo(m, null, 119999).filas).toEqual([{ txt: 'por quincena', minimo: 120000, debajo: true }])
    const c = compararMinimo(m, 1, 1)
    expect(c.filas.some(f => f.debajo)).toBe(false)
    expect(c.nota).toMatch(/no compara/)
  })
})

describe('cuenta', () => {
  const bueno = iban('01230000000000000')   // 17: falta uno
  it('un IBAN con un número cambiado o de otro largo no pasa', () => {
    const ok = iban('012300000000000001')
    expect(errorCuenta(ok)).toBeNull()
    expect(errorCuenta(cuentaTxt(ok).toLowerCase())).toBeNull()
    expect(errorCuenta(ok.slice(0, -1) + '2')).toMatch(/un número mal/)
    expect(errorCuenta(bueno)).toMatch(/faltan o le sobran/)
    expect(errorCuenta('12')).toMatch(/número de cuenta/)
    expect(errorCuenta('000-111-22')).toBeNull()
  })
})

describe('lista', () => {
  it('parte en por completar, al día y de baja', () => {
    const r = partirLista([p('A', { faltan: ['banco'] }), p('B'), p('C', { activa: false })])
    expect([r.completar, r.listas, r.bajas].map(x => x.map(y => y.nombre))).toEqual([['A'], ['B'], ['C']])
  })
  it('quien está de baja y activaron en Admin va a «por completar», no se esconde en las bajas', () => {
    const r = partirLista([p('A', { activa: false, faltan: ['reactivada'] })])
    expect([r.completar.length, r.bajas.length]).toEqual([1, 0])
  })
  it('dice qué falta en palabras, con tope', () => {
    expect(faltaTxt(['relacion', 'tarifa', 'banco', 'documento'], 3)).toBe('tipo de relación, tarifa, cuenta del banco y 1 más')
  })
  it('reconoce a alguien que ya está, sin tildes ni mayúsculas', () => {
    const xs = [p('SOFÍA'), p('ANA MARIA')]
    expect(parecida('sofia', xs)?.nombre).toBe('SOFÍA')
    expect(parecida('Ana', xs)?.nombre).toBe('ANA MARIA')
    expect(parecida('an', xs)).toBeUndefined()
  })
})

it('la baja: del ingreso a 90 días para adelante, con motivo', () => {
  const e = (s: string, m = 'preaviso') => errorBaja(s, m, '2026-12-01', '2026-12-28')
  expect(e('2027-01-15')).toBeNull(); expect(e('2026-12-28')).toBeNull(); expect(e(sumarDias('2026-12-28', 90))).toBeNull()
  expect(e(sumarDias('2026-12-28', 91))).toMatch(/hasta 90 días/); expect(e('2026-11-30')).toMatch(/antes del ingreso/); expect(e('2027-01-15', ' x ')).toMatch(/motivo/); expect(e('')).toMatch(/último día/)
  expect(sumarDias('2026-12-28', 90)).toBe('2027-03-28')
  expect([trabajoHasta('2026-12-31', '2027-01-01'), trabajoHasta('2026-12-30', '2027-01-01')]).toEqual(['ayer', 'el 30 dic 2026'])
})
it('las fechas no se corren un día (son del calendario, sin hora)', () => { expect(fechaTxt('2026-12-01')).toBe('1 dic 2026') })
it('el historial dice de qué a qué cambió la relación', () => {
  expect(cambioTxt({ accion: 'contrato', detalle: { antes: { ingreso: '2026-01-01', relacion: 'planilla' }, despues: { ingreso: '2026-01-01', relacion: 'servicios' } }, motivo: null, por: null, en: '' })).toBe('Relación: de «En planilla» a «Servicios profesionales»')
})
