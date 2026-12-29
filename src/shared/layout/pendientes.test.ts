// Rediseño B4: qué pendientes salen en «Para hacer hoy» según los datos y el rol.
import { describe, it, expect, vi } from 'vitest'
// Compras P1 (2-dic): estas pruebas cubren los avisos de stock tal como vuelven cuando «📊 Stock» salga de pausa.
// Con Stock en pausa (lo de hoy), lo cubre `pendientes.pausa.test.ts`.
vi.mock('../pantallasPausa', async (orig) => ({ ...(await orig<typeof import('../pantallasPausa')>()), STOCK_EN_PAUSA: false }))
import { calcularPendientes, fraseEstado, fraseInicio, HORAS_TURNO_LARGO, rutaClubExcepciones, type SenalesInicio } from './pendientes'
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
  it('la frase dice cuántas cosas hay para resolver: el mismo número de la lista, sin contar rojos aparte', () => {
    const de = (x: Partial<SenalesInicio>) => calcularPendientes({ ...TRANQUILO, ...x }, visibles('owner'))
    const nada = { abajo: [], fallo: false }, tres = de({ pendingCount: 1, diasSinCierre: 2, turnosViejos: 1 })
    expect(tres).toHaveLength(3)
    expect(fraseInicio(tres, nada)).toBe('Hay 3 cosas para resolver hoy.')
    expect(fraseInicio(tres, { abajo: ['8 cosas en compras, stock y recetas'], fallo: false })).toBe('Hay 3 cosas para resolver hoy. Abajo: 8 cosas en compras, stock y recetas.')
    expect(fraseInicio(de({ pendingCount: 1 }), nada)).toBe('Hay una cosa para resolver hoy.')
    expect(fraseInicio([], nada)).toBe('Todo en orden.')
    expect(fraseInicio([], { abajo: ['17 cosas en compras, stock y recetas', '2 cambios en proveedores'], fallo: false })).toBe('Nada urgente hoy. Abajo: 17 cosas en compras, stock y recetas y 2 cambios en proveedores.')
    expect(fraseInicio([], { abajo: ['a', 'b', 'c'], fallo: false })).toBe('Nada urgente hoy. Abajo: a, b y c.')
  })
  it('sin leer compras, o si el rol no puede saber si las facturas entran, nunca «Todo en orden.»', () => {
    expect(fraseInicio([], { abajo: [], fallo: false, faltaCompras: true })).toBe('Nada urgente hoy. Falta leer compras, stock y recetas.')
    expect(fraseInicio([], { abajo: [], fallo: false, soloLoQueLlego: true })).toBe('Sin pendientes de lo que ya llegó.')
    expect(fraseInicio([], { abajo: [], fallo: false, soloLoSuyo: true })).toBe('Nada tuyo pendiente. Lo de otros no se leyó acá.')
    expect(fraseInicio([], { abajo: [], fallo: false, soloLoSuyo: true, vencidas: null, faltaCompras: true })).toBe('Revisando el día… Falta leer compras, stock y recetas.')
  })
  it('con facturas vencidas nunca «Nada urgente hoy», aunque además falte algo', () => {
    const v = { abajo: ['20 facturas en plazo, la más vieja de 25 días'], vencidas: true }
    expect(fraseInicio([], { ...v, fallo: false })).toBe('Hay facturas sin foto ni pago hace más de 7 días. Abajo: 20 facturas en plazo, la más vieja de 25 días.')
    expect(fraseInicio([], { ...v, abajo: [], fallo: true })).toBe('Hay facturas sin foto ni pago hace más de 7 días, y algo sin comprobar.')
  })
  it('algo sin leer se dice siempre, también con pendientes', () => {
    const de = (x: Partial<SenalesInicio>) => calcularPendientes({ ...TRANQUILO, ...x }, visibles('owner'))
    const fallo = { abajo: [], fallo: true }
    expect(fraseInicio([], fallo)).toBe('No se pudo comprobar todo — mirá los avisos de abajo.')
    expect(fraseInicio(de({ pendingCount: 1, diasSinCierre: 1 }), fallo)).toBe('Hay 2 cosas para resolver hoy y algo sin comprobar.')
    const p = de({ pendingCount: 1, sinComprobar: ['caja'] })
    expect(p).toHaveLength(2)
    for (const f of [fallo, { abajo: [], fallo: false }]) expect(fraseInicio(p, f)).toBe('Hay 2 cosas para resolver hoy y algo sin comprobar.')
  })
  it('facturas sueltas de más de 7 días: en rojo en la lista, con su total, para el dueño', () => {
    const p = calcularPendientes({ ...TRANQUILO, pendingCount: 1, sueltasViejas: { viejas: 12, total: '19', detalle: '19 sin foto' } }, visibles('owner'))
    expect(p.map(x => [x.id, x.tono, x.estado, x.path])).toEqual([
      ['sueltas-viejas', 'malo', '12 de más de 7 días', '/facturas-sueltas'], ['movimientos', 'pendiente', '1 por revisar', '/caja?vista=pendientes']])
    expect(p[0].detalle).toBe('19 en total: 19 sin foto')
    expect(ids({ sueltasViejas: null })).toEqual([])
  })
  it('308: las de un proveedor sin factura física no dicen «de más de 7 días» (su plazo es otro)', () => {
    const de = (viejas: number, sinPago: number) => {
      const p = calcularPendientes({ ...TRANQUILO, sueltasViejas: { viejas, sinPago, total: '9', detalle: 'x' } }, visibles('owner'))[0]
      return [p.estado, p.detalle]
    }
    expect(de(2, 0)).toEqual(['2 de más de 7 días', '9 en total: x'])
    expect(de(1, 1)).toEqual(['1 atrasada', '9 en total: x. En rojo: 1 sin pago con su espera vencida hace más de 7 días'])
    expect(de(3, 1)).toEqual(['3 atrasadas', '9 en total: x. En rojo: 2 de más de 7 días y 1 sin pago con su espera vencida hace más de 7 días'])
  })
  it('307: conteo sin cerrar y correo que no salió, en rojo, para la gerencia; sin leer, «sin comprobar»', () => {
    const c = { clave: 'l-cocina', area: 'Cocina', local: 'Local Ficticio', fecha: 'lunes 28 de diciembre', que: 'sin_cerrar' as const, reabierto: false }
    const p = calcularPendientes({ ...TRANQUILO, conteos: [c, { ...c, clave: 'l-barra', area: 'Barra', que: 'correo' }] }, visibles('contador'))
    expect(p.map(x => [x.texto, x.tono, x.estado, x.path])).toEqual([
      ['Cocina no cerró el conteo', 'malo', 'sin cerrar', '/inventario?vista=dashboard'],
      ['El correo del conteo de Barra no le llegó al contador: reenvialo', 'malo', 'correo sin enviar', '/inventario?vista=dashboard']])
    expect(new Set(p.map(x => x.id)).size).toBe(2)
    expect(calcularPendientes({ ...TRANQUILO, conteos: [{ ...c, reabierto: true }] }, visibles('manager'))[0].texto).toMatch(/no volvió a cerrar/)
    expect(ids({ conteos: [c], sinComprobar: ['conteo'] })).toEqual(['sin-comprobar'])
    expect(ids({ conteos: [c] }, 'cocina')).toEqual([])
  })
  it('310: a quién toca pedirle hoy, un renglón por local que lleva ahí; ya copiados no cuentan; sin leer se dice', () => {
    const l = { local: 'l-1', nombreLocal: null, faltan: ['Uno', 'Dos', 'Tres', 'Cuatro'], copiados: [], mandados: 1 }
    const p = calcularPendientes({ ...TRANQUILO, pedidos: [l, { local: 'l-2', nombreLocal: 'Local 2', faltan: ['Uno'], copiados: [], mandados: 0 }, { ...l, local: 'l-3', faltan: [] }] }, visibles('manager'))
    expect(p.map(x => [x.id, x.texto, x.detalle, x.tono, x.estado, x.path])).toEqual([
      ['pedir-l-1', 'Pedir a 4 proveedores', 'Uno, Dos y 2 más · 1 dado por mandado en este teléfono', 'pendiente', 'Hoy', '/proveedores?local=l-1'],
      ['pedir-l-2', 'Pedir a 1 proveedor', 'Local 2 · Uno', 'pendiente', 'Hoy', '/proveedores?local=l-2']])
    // copiar no es mandar: el copiado sigue en la lista hasta que alguien lo confirme, aunque no falte ningún otro
    expect(calcularPendientes({ ...TRANQUILO, pedidos: [{ ...l, faltan: [], copiados: [{ id: 's9', nombre: 'Nueve', hora: '10:15' }] }] }, visibles('manager')).map(x => [x.texto, x.estado, x.path, x.confirmar])).toEqual([
      ['Pedido de Nueve: copiado a las 10:15 · ¿lo mandaste?', 'sin confirmar', '/proveedores?local=l-1&pedir=s9', { local: 'l-1', proveedor: 's9' }]])
    const f = calcularPendientes({ ...TRANQUILO, pedidos: 'fallo' }, visibles('contador'))
    expect(f.map(x => [x.estado, x.path])).toEqual([['sin comprobar', '/proveedores']])
    expect(fraseInicio(f, { abajo: [], fallo: false })).toBe('No se pudo comprobar a quién toca pedirle hoy.')
    expect(fraseInicio(calcularPendientes({ ...TRANQUILO, pendingCount: 1, pedidos: 'fallo' }, visibles('owner')), { abajo: [], fallo: true })).toBe('Hay 2 cosas para resolver hoy y algo sin comprobar.')
    expect(ids({ pedidos: [l] }, 'cajero')).toEqual([])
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
    expect(fraseEstado(p)).toBe('Hay 4 cosas para resolver hoy.')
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
      .toBe('Hay una cosa para resolver hoy.')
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

describe('pendientes · cada aviso lleva directo a la vista que avisa (15-nov)', () => {
  const ruta = (s: Partial<SenalesInicio>, id: string, mods = visibles('owner')) =>
    calcularPendientes({ ...TRANQUILO, ...s }, mods).find(p => p.id === id)?.path
  it('movimientos pendientes → Caja, pestaña Pendientes', () => {
    expect(ruta({ pendingCount: 3 }, 'movimientos')).toBe('/caja?vista=pendientes')
  })
  it('excepciones del Club → Club, pestaña Excepciones, en el local con que se contaron', () => {
    expect(rutaClubExcepciones('local-b')).toBe('/club?vista=excepciones&local=local-b')
    expect(rutaClubExcepciones()).toBe('/club?vista=excepciones')
    expect(rutaClubExcepciones(null)).toBe('/club?vista=excepciones')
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
