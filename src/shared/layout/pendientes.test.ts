// Rediseño B4: qué pendientes salen en «Para hacer hoy» según los datos y el rol.
import { describe, it, expect, vi } from 'vitest'
// Compras P1 (2-dic): estas pruebas cubren los avisos de stock tal como vuelven cuando «📊 Stock» salga de pausa.
// Con Stock en pausa (lo de hoy), lo cubre `pendientes.pausa.test.ts`.
vi.mock('../pantallasPausa', async (orig) => ({ ...(await orig<typeof import('../pantallasPausa')>()), STOCK_EN_PAUSA: false }))
import { calcularPendientes, fraseEstado, fraseInicio, HORAS_TURNO_LARGO, type SenalesInicio } from './pendientes'
import { modulosPara } from './modulos'

const TRANQUILO: SenalesInicio = {
  cashOpen: false, cashOpenHours: 0, tipOpen: false, tipOpenHours: 0, pendingCount: 0,
  invOutStock: 0, invLowStock: 0, sopsCount: 12, esLunes: false,
  diasSinCierre: 0, turnosViejos: 0,
}
const visibles = (role: string) => new Set(modulosPara(role).map(m => m.id))
const ids = (s: Partial<SenalesInicio>, role = 'owner') =>
  calcularPendientes({ ...TRANQUILO, ...s }, visibles(role)).map(p => p.id)

describe('B4 · Para hacer hoy', () => {
  it('E5: lo rojo de las filas se dice aunque haya pendientes o algo haya fallado', () => {
    const rojo = { temas: 2, rojas: 1, fallo: false }
    const de = (x: Partial<SenalesInicio>) => calcularPendientes({ ...TRANQUILO, ...x }, visibles('owner'))
    expect(fraseInicio(de({ pendingCount: 1 }), rojo)).toBe('Queda un pendiente para hoy (+1 en rojo abajo).')
    expect(fraseInicio(de({ pendingCount: 1, diasSinCierre: 1 }), rojo)).toBe('Hay 2 pendientes para hoy, 1 en rojo (+1 abajo).')
    expect(fraseInicio(de({ sinComprobar: ['caja'] }), rojo)).toBe('No se pudo comprobar todo: revisá Caja y lo rojo de abajo.')
    expect(fraseInicio([], { ...rojo, fallo: true })).toBe('No se pudo comprobar todo. Abajo hay 1 tema en rojo.')
    expect(fraseInicio(de({ pendingCount: 1 }), { ...rojo, rojas: 0 })).toBe('Queda un pendiente para hoy.')
    expect(fraseInicio([], { temas: 0, rojas: 0, fallo: false })).toBe('Todo en orden.')
  })
  it('E5: el número de la frase es el de la lista; lo rojo, aparte', () => {
    const p = calcularPendientes({ ...TRANQUILO, pendingCount: 1, diasSinCierre: 2, turnosViejos: 1 }, visibles('owner'))
    expect(p).toHaveLength(3)
    expect(fraseEstado(p)).toBe('Hay 3 pendientes para hoy, 2 en rojo.')
  })
  it('sin señales no hay pendientes y la frase es «Todo en orden.»', () => {
    const p = calcularPendientes(TRANQUILO, visibles('owner'))
    expect(p).toEqual([])
    expect(fraseEstado(p)).toBe('Todo en orden.')
  })

  it('días sin cierre y turnos viejos salen como malos, con su cantidad', () => {
    const p = calcularPendientes({ ...TRANQUILO, diasSinCierre: 2, turnosViejos: 1 }, visibles('manager'))
    expect(p.map(x => [x.id, x.tono, x.estado])).toEqual([
      ['dias-sin-cierre', 'malo', '2 días sin cierre'],
      ['turnos-viejos', 'malo', '1 turno abierto'],
    ])
    expect(fraseEstado(p)).toBe('Hay 2 cosas para resolver hoy.')
  })

  it('la caja abierta hace mucho sale desde el umbral, y no se duplica con un turno viejo', () => {
    expect(ids({ cashOpen: true, cashOpenHours: HORAS_TURNO_LARGO - 1 })).toEqual([])
    expect(ids({ cashOpen: true, cashOpenHours: HORAS_TURNO_LARGO })).toEqual(['caja-larga'])
    expect(ids({ cashOpen: true, cashOpenHours: 30, turnosViejos: 1 })).toEqual(['turnos-viejos'])
  })

  it('propinas abiertas hace mucho', () => {
    expect(ids({ tipOpen: true, tipOpenHours: 5 })).toEqual([])
    expect(ids({ tipOpen: true, tipOpenHours: 22 })).toEqual(['propinas-larga'])
  })

  it('movimientos por revisar, stock, lunes y procedimientos vacíos salen como pendientes', () => {
    const p = calcularPendientes(
      { ...TRANQUILO, pendingCount: 3, invLowStock: 4, esLunes: true, sopsCount: 0 }, visibles('owner'))
    expect(p.map(x => [x.id, x.estado])).toEqual([
      ['movimientos', '3 por revisar'],
      ['stock-bajo', '4 stock bajo'],
      ['semana', 'Lunes'],
      ['sops-vacios', 'sin contenido'],
    ])
    expect(p.every(x => x.tono === 'pendiente')).toBe(true)
    expect(fraseEstado(p)).toBe('Quedan 4 pendientes para hoy.')
  })

  it('lo malo va primero', () => {
    expect(ids({ pendingCount: 1, invOutStock: 2 })).toEqual(['sin-stock', 'movimientos'])
  })

  it('las señales sin cargar (null) no generan pendientes', () => {
    expect(ids({ diasSinCierre: null, turnosViejos: null })).toEqual([])
  })

  it('solo salen pendientes de módulos que el rol ve en su grilla', () => {
    const todo: Partial<SenalesInicio> = {
      pendingCount: 1, invOutStock: 1, esLunes: true, sopsCount: 0, tipOpen: true, tipOpenHours: 24,
    }
    // El contador no ve SOPs; el cajero no ve Inventario ni Semana.
    expect(ids(todo, 'contador')).toEqual(['propinas-larga', 'sin-stock', 'movimientos', 'semana'])
    expect(ids(todo, 'cajero')).toEqual(['propinas-larga', 'movimientos', 'sops-vacios'])
    expect(ids(todo, 'runner')).toEqual(['sops-vacios'])
  })

  it('un solo pendiente usa la frase en singular', () => {
    expect(fraseEstado(calcularPendientes({ ...TRANQUILO, pendingCount: 1 }, visibles('owner'))))
      .toBe('Queda un pendiente para hoy.')
    expect(fraseEstado(calcularPendientes({ ...TRANQUILO, invOutStock: 1 }, visibles('owner'))))
      .toBe('Hay una cosa para resolver hoy.')
  })
})

describe('B5 · lecturas que fallaron: «sin comprobar», nunca «Todo en orden»', () => {
  it('una señal que falló agrega «sin comprobar» primero (lleva a Caja) y cambia la frase', () => {
    const p = calcularPendientes({ ...TRANQUILO, sinComprobar: ['movimientos'] }, visibles('owner'))
    expect(p.map(x => [x.id, x.path, x.tono, x.estado])).toEqual([
      ['sin-comprobar', '/caja', 'pendiente', 'sin comprobar'],
    ])
    expect(fraseEstado(p)).toBe('No se pudo comprobar todo — revisá Caja.')
  })

  it('la señal que falló no inventa su pendiente (procedimientos en 0 por la falla)', () => {
    expect(ids({ sopsCount: 0, sinComprobar: ['procedimientos'] })).toEqual(['sin-comprobar'])
  })

  it('las demás señales se siguen mostrando, después del aviso', () => {
    expect(ids({ pendingCount: 2, invOutStock: 1, sinComprobar: ['cierres'] }))
      .toEqual(['sin-comprobar', 'sin-stock', 'movimientos'])
  })

  it('una falla en un número del día también impide «Todo en orden»', () => {
    const p = calcularPendientes({ ...TRANQUILO, sinComprobar: ['venta'] }, visibles('contador'))
    expect(fraseEstado(p)).toBe('No se pudo comprobar todo — revisá Caja.')
  })

  it('la falla de un módulo que el rol no ve no cuenta', () => {
    // contador no ve Procedimientos
    expect(ids({ sinComprobar: ['procedimientos'] }, 'contador')).toEqual([])
  })
})

describe('pendientes · Club (pase a producción)', () => {
  const base = {
    cashOpen: false, cashOpenHours: 0, tipOpen: false, tipOpenHours: 0, pendingCount: 0,
    invOutStock: 0, invLowStock: 0, sopsCount: 3, esLunes: false, diasSinCierre: 0, turnosViejos: 0,
  }
  it('las excepciones del Club salen como pendiente si el rol ve el Club', () => {
    const p = calcularPendientes({ ...base, clubExcepciones: 2 }, new Set(['club', 'cash']))
    expect(p.map(x => [x.id, x.estado])).toEqual([['club-excepciones', '2 excepciones']])
  })
  it('sin excepciones, o sin el Club visible, no sale', () => {
    expect(calcularPendientes({ ...base, clubExcepciones: 0 }, new Set(['club']))).toEqual([])
    expect(calcularPendientes({ ...base, clubExcepciones: 3 }, new Set(['cash']))).toEqual([])
    expect(calcularPendientes({ ...base, clubExcepciones: null }, new Set(['club']))).toEqual([])
  })
})

describe('pendientes · cada aviso lleva directo a la vista que avisa (15-nov)', () => {
  const ruta = (s: Partial<SenalesInicio>, id: string, mods = visibles('owner')) =>
    calcularPendientes({ ...TRANQUILO, ...s }, mods).find(p => p.id === id)?.path
  it('movimientos pendientes → Caja, pestaña Pendientes', () => {
    expect(ruta({ pendingCount: 3 }, 'movimientos')).toBe('/caja?vista=pendientes')
  })
  it('excepciones del Club → Club, pestaña Excepciones, en el local con que se contaron', () => {
    const mods = new Set(['club'])
    expect(ruta({ clubExcepciones: 2, clubLocal: 'local-b' }, 'club-excepciones', mods)).toBe('/club?vista=excepciones&local=local-b')
    expect(ruta({ clubExcepciones: 2 }, 'club-excepciones', mods)).toBe('/club?vista=excepciones')
    expect(ruta({ clubExcepciones: 2, clubLocal: null }, 'club-excepciones', mods)).toBe('/club?vista=excepciones')
  })
  it('sin vista concreta, la portada del módulo (como antes)', () => {
    expect(ruta({ diasSinCierre: 1 }, 'dias-sin-cierre')).toBe('/caja')
    expect(ruta({ turnosViejos: 1 }, 'turnos-viejos')).toBe('/caja')
    expect(ruta({ cashOpen: true, cashOpenHours: 30 }, 'caja-larga')).toBe('/caja')
    expect(ruta({ tipOpen: true, tipOpenHours: 30 }, 'propinas-larga')).toBe('/propinas')
    expect(ruta({ invOutStock: 1 }, 'sin-stock')).toBe('/inventario')
    expect(ruta({ invLowStock: 1 }, 'stock-bajo')).toBe('/inventario')
    expect(ruta({ esLunes: true }, 'semana')).toBe('/semana')
    expect(ruta({ sopsCount: 0 }, 'sops-vacios')).toBe('/sops')
  })
})

describe('pendientes · lectura del Club fallida (auditoría 208)', () => {
  const base = {
    cashOpen: false, cashOpenHours: 0, tipOpen: false, tipOpenHours: 0, pendingCount: 0,
    invOutStock: 0, invLowStock: 0, sopsCount: 3, esLunes: false, diasSinCierre: 0, turnosViejos: 0,
  }
  it('con el Club y Caja visibles: «sin comprobar» y la frase nunca es «Todo en orden»', () => {
    const p = calcularPendientes({ ...base, sinComprobar: ['club'] }, new Set(['club', 'cash']))
    expect(p.map(x => x.id)).toEqual(['sin-comprobar'])
    expect(fraseEstado(p)).not.toBe('Todo en orden.')
  })
  it('si el rol no ve el Club, la falla no cuenta', () => {
    expect(calcularPendientes({ ...base, sinComprobar: ['club'] }, new Set(['cash']))).toEqual([])
  })
})
