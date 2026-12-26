// Corregir un turno cerrado: qué se le muestra a la persona antes de guardar. Cuentas a mano, datos ficticios.
import { describe, expect, it } from 'vitest'
import type { Eleccion, Previa } from '../../shared/api/propinaCorreccion'
import { BAJA, SUBE, electronicoDe, revisar, textoEleccion, textoGuardado } from './correccionTurno'
import { previaDe } from './previaFalsa.testutil'

const SES = { exchange_rate: 500, pool_barra_electronico_crc: 10000, session_date: '2026-12-20', shift_type: 'PM' }
const PAGO = { id: 'p', monto: 40000, dia: '2026-12-20' }
// electrónico guardado = 30.000 + 10.000 de barra = 40.000 = lo pagado
const previa = (c: Partial<Previa> = {}) => previaDe(SES, [{ tip_amount_crc: 30000, tip_amount_usd: 0 }], { caso: 'dia_cerrado', pagos: 1, pago: PAGO, vigente: 40000, ...c })
const ver = (p: Previa, elec: number, v: { motivo?: string; eleccion?: Eleccion | null; monto?: number | null } = {}) =>
  revisar(p, elec, { motivo: v.motivo ?? 'motivo', eleccion: v.eleccion ?? null, montoConfirmado: v.monto ?? null }, n => `₡${n}`, d => d)

describe('electronicoDe', () => {
  it('30.000 + US$20 × 500 + barra 10.000 = 50.000; quien no trabajó no suma', () => {
    expect(electronicoDe([{ active: true, propina_crc: 30000, propina_usd: 20 }, { active: false, propina_crc: 9999, propina_usd: 9 }], 500, 10000)).toBe(50000)
  })
  it('redondea a dos decimales igual que la base: US$0,01 × 505,50 = 5,055 → 5,06', () => {
    expect(electronicoDe([{ active: true, propina_crc: '', propina_usd: 0.01 }], 505.5, '')).toBe(5.06)
  })
  it('con céntimos no aparece una diferencia que no existe', () => {
    expect(electronicoDe([{ active: true, propina_crc: 0.1, propina_usd: '' }, { active: true, propina_crc: 0.2, propina_usd: '' }], 500, '')).toBe(0.3)
  })
})

describe('día cerrado', () => {
  it('sin diferencia: pide el motivo, no pide elegir y dice que Caja no cambia', () => {
    const r = ver(previa(), 40000, { motivo: '  ' })
    expect(r).toMatchObject({ cerrado: true, diferencia: 0, opciones: [], enCaja: 'En Caja no cambia nada.' })
    expect(r.falta).toContain('motivo')
    expect(ver(previa(), 40000).falta).toBeNull()
  })
  it('sube 5.000: tres opciones, ninguna marcada; una elección de baja no vale', () => {
    const r = ver(previa(), 45000)
    expect(r).toMatchObject({ pagado: 40000, corresponde: 45000, diferencia: 5000, opciones: SUBE, eleccion: null, enCaja: null })
    expect(r.falta).toBe('Elegí qué pasó con la diferencia.')
    expect(ver(previa(), 45000, { eleccion: 'no_se_recupera' }).eleccion).toBeNull()
  })
  it('baja 5.000: dos opciones', () => { expect(ver(previa(), 35000)).toMatchObject({ diferencia: -5000, opciones: BAJA }) })
  it.each([
    ['efectivo_hoy', 45000, 'Salen ₡5000 en efectivo de la caja, con fecha de hoy (2026-12-25). El pago viejo no se toca.'],
    ['transferencia', 45000, 'Queda una transferencia de ₡5000 en Caja → Pendientes. No sale efectivo.'],
    ['ya_pagado', 45000, 'En Caja no se mueve plata: solo queda anotado.'],
    ['devuelto_efectivo', 35000, 'Entran ₡5000 en efectivo a la caja, con fecha de hoy (2026-12-25). El pago viejo no se toca.'],
    ['no_se_recupera', 35000, 'En Caja no se mueve plata: solo queda anotado.'],
  ] as const)('%s: dice qué pasa en Caja y se puede guardar', (eleccion, elec, texto) => {
    expect(ver(previa(), elec, { eleccion })).toMatchObject({ enCaja: texto, falta: null })
  })
  it('con la Caja Diaria abierta, dice que va a esa caja', () => {
    expect(ver(previa({ caja: { session_id: 's', dia: '2026-12-24', sin_cerrar: null } }), 45000, { eleccion: 'efectivo_hoy' }).enCaja).toContain('la Caja Diaria abierta del 2026-12-24')
  })
  it('segunda corrección: mide contra lo vigente (45.000), no contra el pago original', () => {
    expect(ver(previa({ electronico: 45000, vigente: 45000, ajustes: 5000, correcciones: 1 }), 52000).diferencia).toBe(7000)
    expect(ver(previa({ electronico: 45000, vigente: 45000, ajustes: 5000, correcciones: 1 }), 40000).diferencia).toBe(-5000)
  })
  it('un pago viejo que no coincide y nadie tocó el electrónico: no inventa una diferencia', () => {
    expect(ver(previa({ vigente: 39000 }), 40000)).toMatchObject({ diferencia: 0, falta: null })
  })
  it('una transferencia de ajuste rechazada: guardar lo mismo vuelve a pedir la elección', () => {
    expect(ver(previa({ electronico: 45000, vigente: 40000, correcciones: 1 }), 45000)).toMatchObject({ diferencia: 5000, falta: 'Elegí qué pasó con la diferencia.' })
  })
  it('diferencia mayor que lo pagado: confirmar ESE monto (si cambia, se pide de nuevo)', () => {
    expect(ver(previa(), 400000, { eleccion: 'efectivo_hoy' })).toMatchObject({ pideMonto: true, falta: expect.stringContaining('Confirmá el monto') })
    expect(ver(previa(), 400000, { eleccion: 'efectivo_hoy', monto: 400000 }).falta).toBeNull()
    expect(ver(previa(), 410000, { eleccion: 'efectivo_hoy', monto: 400000 }).falta).toContain('Confirmá el monto')
    expect(ver(previa(), 80000, { eleccion: 'efectivo_hoy' }).pideMonto).toBe(false)   // justo el doble: todavía no
  })
  it('un día anterior sin cerrar: el efectivo no; la transferencia y «ya pagado» sí', () => {
    const p = previa({ caja: { session_id: null, dia: '2026-12-25', sin_cerrar: '2026-12-24' } })
    expect(ver(p, 45000, { eleccion: 'efectivo_hoy' }).falta).toContain('Falta el cierre del 2026-12-24')
    expect(ver(p, 35000, { eleccion: 'devuelto_efectivo' }).falta).toContain('Falta el cierre')
    expect(ver(p, 45000, { eleccion: 'transferencia' }).falta).toBeNull()
    expect(ver(p, 45000, { eleccion: 'ya_pagado' }).falta).toBeNull()
  })
  it('dos pagos o dos turnos iguales: con diferencia no se guarda; sin diferencia sí', () => {
    expect(ver(previa({ pagos: 2 }), 45000, { eleccion: 'efectivo_hoy' }).falta).toContain('repetido')
    expect(ver(previa({ turnos_iguales: 1 }), 45000, { eleccion: 'efectivo_hoy' }).falta).toContain('repetido')
    expect(ver(previa({ pagos: 2 }), 40000).falta).toBeNull()
  })
})

describe('un ajuste todavía pendiente en Caja', () => {
  // 40.000 pagados + transferencia de 5.000 pendiente
  const p = (c: Partial<Previa> = {}) => previa({ electronico: 45000, vigente: 45000, ajustes: 5000, correcciones: 1, ajustes_pendientes: 1, monto_pendiente: 5000, ...c })
  it.each([['sube', 50000], ['baja', 42000], ['vuelve al original', 40000]])('%s: no ofrece opciones ni deja guardar, y dice qué hacer', (_n, elec) => {
    const r = ver(p(), elec, { eleccion: 'no_se_recupera' })
    expect(r).toMatchObject({ opciones: [], eleccion: null, enCaja: null, porResolver: 5000 })
    expect(r.falta).toContain('Hay una transferencia de ajuste pendiente')
  })
  it('tampoco con el día sin cerrar ni sin pago', () => {
    for (const c of [{ caso: 'dia_abierto' }, { caso: 'pendiente' }, { caso: 'sin_pago', pago: null, vigente: null }] as Partial<Previa>[]) expect(ver(p(c), 47000).falta).toContain('pendiente')
  })
  it('sin tocar la plata (horas) sí se puede', () => { expect(ver(p(), 45000)).toMatchObject({ diferencia: 0, falta: null, yaDistinto: false }) })
})
it('lo pagado ya no coincidía y esta corrección no lo cambia: lo dice', () => {
  expect(ver(previa({ vigente: 39000 }), 40000)).toMatchObject({ yaDistinto: true, pagado: 39000, corresponde: 40000, falta: null })
  expect(ver(previa(), 40000).yaDistinto).toBe(false)
})
it('sin pago pero con ajustes: dice cuánto queda por pagar, y no deja bajar de lo ya ajustado', () => {
  const p = previa({ caso: 'sin_pago', pago: null, vigente: null, electronico: 45000, ajustes: 5000, correcciones: 1 })
  expect(ver(p, 47000).enCaja).toContain('Quedan por pagar ₡42000')
  expect(ver(p, 4000).falta).toContain('Los ajustes')
})
it('sin pago: lo que no se recuperaba ya no cuenta (la base manda 0) y se paga la propina corregida; una devolución en efectivo sí', () => {
  const s = (c: Partial<Previa>) => previa({ caso: 'sin_pago', pago: null, vigente: null, electronico: 35000, correcciones: 1, ...c })
  expect(ver(s({ ajustes: 0, ajustes_detalle: [{ id: 'c', estado: 'anotado', monto: 0 }] }), 40000)).toMatchObject({ falta: null, enCaja: 'Este turno no está pagado en Caja: ahí no cambia nada.' })
  expect(ver(s({ ajustes: -5000 }), 36000).enCaja).toBe('Este turno no está pagado en Caja. Quedan por pagar ₡41000: incluye ₡5000 de una corrección anterior.')
})

describe('día sin cerrar: ni motivo ni elección', () => {
  it('sin pago', () => { expect(ver(previa({ caso: 'sin_pago', pago: null, vigente: null }), 45000, { motivo: '' })).toMatchObject({ cerrado: false, diferencia: 0, falta: null, enCaja: 'Este turno no está pagado en Caja: ahí no cambia nada.' }) })
  it('pendiente y pagado: dice de cuánto a cuánto', () => {
    expect(ver(previa({ caso: 'pendiente' }), 45000, { motivo: '' })).toMatchObject({ falta: null, enCaja: 'En Caja, el pago pendiente pasa de ₡40000 a ₡45000.' })
    expect(ver(previa({ caso: 'dia_abierto' }), 45000, { motivo: '' })).toMatchObject({ falta: null, enCaja: 'En Caja, el pago pasa de ₡40000 a ₡45000.' })
  })
  it('deshicieron el cierre con 5.000 ya ajustados: 47.000 deja el pago en 42.000', () => {
    const p = previa({ caso: 'dia_abierto', electronico: 45000, vigente: 45000, ajustes: 5000, correcciones: 1, ajustes_detalle: [{ id: 'c', estado: 'aprobado', monto: 5000 }] })
    expect(ver(p, 47000).enCaja).toBe('En Caja, el pago pasa de ₡40000 a ₡42000.')
    expect(ver(p, 4000).falta).toContain('Los ajustes')
  })
})

// Pago de 40.000; subió a 90.000 (ajuste de 50.000), bajó a 20.000 y borraron esa devolución: quedan 50.000 ajustados (vigente 90.000).
describe('los ajustes son más que la propina: no deja guardar ni muestra un monto negativo', () => {
  const p = (c: Partial<Previa>) => previa({ electronico: 20000, vigente: 90000, ajustes: 50000, correcciones: 1, ...c })
  it.each(['dia_abierto', 'pendiente'] as const)('%s: con el mismo electrónico y también si cambia', caso => {
    for (const elec of [20000, 19000]) {
      const r = ver(p({ caso }), elec, { motivo: '' })
      expect(r.falta).toBe('Los ajustes que ya se pagaron en Caja son más que esta propina. Revisalos primero en Movimientos.')
      expect(r.enCaja).toBeNull()
    }
  })
  it('sin pago: si cambia el electrónico, tampoco; si no cambia, se corrigen las horas', () => {
    const s = p({ caso: 'sin_pago', pago: null, vigente: null })
    expect(ver(s, 19000)).toMatchObject({ enCaja: null, falta: expect.stringContaining('Los ajustes') })
    expect(ver(s, 20000)).toMatchObject({ enCaja: null, falta: null })
  })
  it('justo lo ajustado: queda en 0 y se puede', () => {
    expect(ver(p({ caso: 'dia_abierto' }), 50000)).toMatchObject({ enCaja: 'En Caja, el pago pasa de ₡40000 a ₡0.', falta: null })
  })
  it('con el día cerrado no aplica: pide elegir qué pasó con la diferencia', () => {
    expect(ver(p({}), 20000)).toMatchObject({ diferencia: -70000, opciones: BAJA, falta: 'Elegí qué pasó con la diferencia.' })
    expect(ver(p({}), 20000, { eleccion: 'devuelto_efectivo' })).toMatchObject({ enCaja: expect.stringContaining('Entran ₡70000'), falta: null })
  })
})

describe('una diferencia anotada sin plata en Caja y el día sin cerrar: se frena y se pide cerrar', () => {
  const anotado = (monto: number) => [{ id: 'c', estado: 'anotado', monto }]
  const bajo = (c: Partial<Previa>) => previa({ electronico: 35000, vigente: 35000, ajustes: -5000, correcciones: 1, ajustes_detalle: anotado(-5000), ...c })
  const subio = (c: Partial<Previa>) => previa({ electronico: 45000, vigente: 45000, ajustes: 5000, correcciones: 1, ajustes_detalle: anotado(5000), ...c })
  const CERRAR = 'Cerrá primero el día y corregí ahí. Este turno tiene una diferencia anotada que no pasó por Caja (su pago es del 2026-12-20).'
  it('día abierto, en las dos direcciones: no deja guardar y no muestra ningún monto en Caja', () => {
    for (const [p, elecs] of [[bajo, [40000, 30000]], [subio, [40000, 50000]]] as const)
      for (const e of elecs) expect(ver(p({ caso: 'dia_abierto' }), e, { motivo: '' })).toMatchObject({ falta: CERRAR, enCaja: null })
  })
  it('pago pendiente: cerrar no alcanza, primero hay que marcarlo pagado', () => {
    const r = ver(bajo({ caso: 'pendiente' }), 40000)
    expect(r.enCaja).toBeNull()
    expect(r.falta).toMatch(/marcalo pagado en Caja, cerrá el día si falta y corregí ahí\. Si nunca se pagó, rechazalo en Caja y corregí de nuevo\.$/)
  })
  it('lo anotado se compensó (−5.000 y +5.000): no frena y dice el monto', () => {
    const p = previa({ caso: 'dia_abierto', correcciones: 2, ajustes_detalle: [...anotado(-5000), ...anotado(5000)] })
    expect(ver(p, 42000)).toMatchObject({ falta: null, enCaja: 'En Caja, el pago pasa de ₡40000 a ₡42000.' })
    expect(ver({ ...p, ajustes_detalle: [...anotado(-0.3), ...anotado(0.1), ...anotado(0.2)] }, 42000).falta).toBeNull()
  })
  it('solo las horas: se guarda', () => {
    for (const caso of ['dia_abierto', 'pendiente'] as const) for (const [p, e] of [[bajo, 35000], [subio, 45000]] as const) expect(ver(p({ caso }), e, { motivo: '' })).toMatchObject({ falta: null, enCaja: null })
  })
  it('si además es más que la propina, manda a cerrar el día y no a Movimientos', () => { expect(ver(subio({ caso: 'dia_abierto' }), 4000).falta).toBe(CERRAR) })
  it('con el día cerrado no frena: se elige qué pasó', () => {
    expect(ver(bajo({}), 40000)).toMatchObject({ diferencia: 5000, opciones: SUBE, falta: 'Elegí qué pasó con la diferencia.' })
    expect(ver(bajo({}), 40000, { eleccion: 'ya_pagado' })).toMatchObject({ falta: null, enCaja: 'En Caja no se mueve plata: solo queda anotado.' })
  })
})

it('después de guardar dice qué quedó en Caja', () => {
  const r = (eleccion: Eleccion | null, diferencia: number) => textoGuardado({ caso: 'dia_cerrado', eleccion, diferencia, movimiento_id: null, repetido: false }, n => `₡${n}`)
  expect(r('efectivo_hoy', 5000)).toContain('la salida de ₡5000')
  expect(r('devuelto_efectivo', -5000)).toContain('la entrada de ₡5000')
  expect(r('transferencia', 5000)).toContain('Pendientes')
  expect(r('no_se_recupera', -5000)).toContain('no se movió plata')
})
it('cada elección tiene su frase', () => {
  const t = (['efectivo_hoy', 'transferencia', 'ya_pagado', 'devuelto_efectivo', 'no_se_recupera', null] as const).map(e => textoEleccion(e, '₡5'))
  expect(new Set(t).size).toBe(6)
  expect(t[5]).toBe('Sin cambio en Caja')
})
