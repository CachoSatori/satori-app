// Inventario C2 · cola sin señal del conteo. Servidor simulado que, como la base (mig 244), trata dos envíos con el
// mismo id como uno solo. Datos e ids ficticios.
import { describe, expect, it, vi } from 'vitest'
import {
  TEXTO_POR_CREDENCIAL, almacenMemoria, clasificarError, confirmarEnCola, dejarParaEncargado, encolar, reactivarPorCredencial, vaciar,
  type ItemCola, type ResultadoEnvio,
} from './colaConteo'
import type { LugarConteo } from './conteoLogica'

const item = (id: string, extra: Partial<ItemCola> = {}, lineas = ['p1', 'p2']): ItemCola => ({
  id, modo: 'aparato', local: 'local-ficticio', area: 'barra', fecha_catalogo: '2026-12-07', creado_en: 'x', intentos: 0,
  estado: 'pendiente',
  envio: { id, lugar_id: 'L1', empleado_id: 'e1', tipo: 'completo', enviado_en: '2026-12-07T13:00:00Z',
    lineas: lineas.map(p => ({ producto_id: p, cantidad: 1, cerradas: null, fraccion: null, gramos_confirmado: false, fuera_confirmado: false })) },
  ...extra,
})

/** Servidor que guarda por id: un id repetido no suma (como `_inv_conteo_guardar`). */
function servidor() {
  const guardados = new Map<string, ItemCola>()
  const llamadas: string[] = []
  const enviar = vi.fn(async (i: ItemCola): Promise<ResultadoEnvio> => {
    llamadas.push(i.id)
    const repetido = guardados.has(i.id)
    if (!repetido) guardados.set(i.id, i)
    return { tipo: 'ok', repetido, tipo_guardado: i.envio.tipo }
  })
  return { guardados, llamadas, enviar }
}

describe('cola del conteo', () => {
  it('DOS REENVÍOS CON EL MISMO ID SON UN SOLO ENVÍO (cola + base)', async () => {
    const alm = almacenMemoria()
    const s = servidor()
    encolar(alm, item('id-1'))
    encolar(alm, item('id-1'))                       // el mismo envío dos veces en el aparato
    expect(alm.leer()).toHaveLength(1)
    await Promise.all([vaciar(alm, s.enviar), vaciar(alm, s.enviar)])   // dos vaciados a la vez
    expect(s.guardados.size).toBe(1)
    expect(s.llamadas).toEqual(['id-1'])
    // reintento después de un corte: el aparato lo reenvía y la base lo reconoce como repetido
    encolar(alm, item('id-1'))
    await vaciar(alm, s.enviar)
    expect(s.guardados.size).toBe(1)
    expect(alm.leer()).toHaveLength(0)
  })

  it('sin señal: no se pierde nada, sale en orden al volver', async () => {
    const alm = almacenMemoria()
    encolar(alm, item('id-1', {}, ['p1']))
    encolar(alm, item('id-2', { envio: { ...item('id-2').envio, lugar_id: 'L2' } }))
    let conSenal = false
    const orden: string[] = []
    const enviar = async (i: ItemCola): Promise<ResultadoEnvio> => {
      if (!conSenal) return { tipo: 'red' }
      orden.push(i.id); return { tipo: 'ok', repetido: false, tipo_guardado: 'completo' }
    }
    const r1 = await vaciar(alm, enviar)
    expect(r1).toMatchObject({ enviados: 0, quedan: 2, sinSenal: true })
    expect(alm.leer().map(i => i.id)).toEqual(['id-1', 'id-2'])
    expect(alm.leer()[0].envio.lineas).toHaveLength(1)
    conSenal = true
    await vaciar(alm, enviar)
    expect(orden).toEqual(['id-1', 'id-2'])
    expect(alm.leer()).toHaveLength(0)
  })

  it('un completo saca de la cola los parciales sin mandar del mismo lugar', () => {
    const alm = almacenMemoria()
    encolar(alm, item('par', { envio: { ...item('par').envio, tipo: 'parcial' } }))
    encolar(alm, item('otro-lugar', { envio: { ...item('x').envio, id: 'otro-lugar', lugar_id: 'L9', tipo: 'parcial' } }))
    encolar(alm, item('comp'))
    expect(alm.leer().map(i => i.id)).toEqual(['otro-lugar', 'comp'])
  })

  it('lista vieja: pide la lista, deja lo que sigue en el lugar y reenvía con el MISMO id', async () => {
    const alm = almacenMemoria()
    encolar(alm, item('id-7', {}, ['p1', 'p2']))
    const vistos: ItemCola[] = []
    const enviar = async (i: ItemCola): Promise<ResultadoEnvio> => {
      vistos.push(i)
      return i.envio.lineas.some(l => l.producto_id === 'p2') ? { tipo: 'lista_vieja' } : { tipo: 'ok', repetido: false, tipo_guardado: 'parcial' }
    }
    const lugar: LugarConteo = { id: 'L1', nombre: 'Estante', orden: 1, envio: null,
      productos: [{ id: 'p1', nombre: 'Uno', unidad: 'ud', orden: 1 }] }
    const r = await vaciar(alm, enviar, async () => lugar)
    expect(r.enviados).toBe(1)
    expect(vistos.map(v => v.id)).toEqual(['id-7', 'id-7'])
    expect(vistos[1].envio.lineas.map(l => l.producto_id)).toEqual(['p1'])
  })

  it('rechazo: queda visible con el motivo y no frena lo que sigue', async () => {
    const alm = almacenMemoria()
    encolar(alm, item('malo'))
    encolar(alm, item('bueno', { envio: { ...item('bueno').envio, lugar_id: 'L2' } }))
    const r = await vaciar(alm, async i => i.id === 'malo' ? { tipo: 'rechazo', motivo: 'La fecha de conteo ya cerró.' }
      : { tipo: 'ok', repetido: false, tipo_guardado: 'completo' })
    expect(r).toMatchObject({ enviados: 1, rechazados: 1 })
    expect(alm.leer()).toEqual([expect.objectContaining({ id: 'malo', estado: 'rechazado', motivo: 'La fecha de conteo ya cerró.' })])
  })

  it('APARATO REVOCADO: queda guardado; al habilitarlo de nuevo vuelve a pendiente y sale con el MISMO id', async () => {
    const alm = almacenMemoria()
    encolar(alm, item('id-c'))
    let habilitado = false
    const vistos: string[] = []
    const enviar = async (i: ItemCola): Promise<ResultadoEnvio> => {
      vistos.push(i.id)
      return habilitado ? { tipo: 'ok', repetido: false, tipo_guardado: 'completo' }
        : { tipo: 'rechazo', motivo: 'Este aparato no está habilitado: avisá al gerente.', credencial: true }
    }
    await vaciar(alm, enviar)
    expect(alm.leer()).toEqual([expect.objectContaining({ id: 'id-c', estado: 'rechazado', por_credencial: true, motivo: TEXTO_POR_CREDENCIAL })])
    await vaciar(alm, enviar)                       // sin habilitar, no se reintenta solo
    expect(vistos).toEqual(['id-c'])
    habilitado = true
    expect(reactivarPorCredencial(alm)).toBe(1)
    expect(alm.leer()[0]).toMatchObject({ estado: 'pendiente' })
    await vaciar(alm, enviar)
    expect(vistos).toEqual(['id-c', 'id-c'])
    expect(alm.leer()).toHaveLength(0)
  })

  it('reactivado pero el lugar o la fecha ya no sirven: queda como rechazo común (con su motivo, se descarta)', async () => {
    const alm = almacenMemoria([{ ...item('id-d'), estado: 'rechazado', por_credencial: true, motivo: TEXTO_POR_CREDENCIAL }])
    // un rechazo que no es por credencial NO se reactiva
    const otro = { ...item('id-e'), estado: 'rechazado' as const, motivo: 'La fecha ya cerró.' }
    alm.guardar([...alm.leer(), { ...otro, envio: { ...otro.envio, lugar_id: 'L5' } }])
    expect(reactivarPorCredencial(alm)).toBe(1)
    await vaciar(alm, async () => ({ tipo: 'rechazo', motivo: 'La fecha de conteo 2026-11-30 ya cerró.' }))
    expect(alm.leer()).toEqual([
      expect.objectContaining({ id: 'id-d', estado: 'rechazado', motivo: 'La fecha de conteo 2026-11-30 ya cerró.' }),
      expect.objectContaining({ id: 'id-e', estado: 'rechazado', motivo: 'La fecha ya cerró.' }),
    ])
    expect(alm.leer()[0].por_credencial).toBeUndefined()
  })

  it('un envío guardado DURANTE un vaciado en curso sale en la corrida siguiente (no queda «sin señal»)', async () => {
    const alm = almacenMemoria()
    encolar(alm, item('id-1'))
    let soltar!: () => void
    const freno = new Promise<void>(r => { soltar = r })
    const s = servidor()
    const enviar = async (i: ItemCola) => { if (i.id === 'id-1') await freno; return s.enviar(i) }
    const primera = vaciar(alm, enviar)
    encolar(alm, item('id-2', { envio: { ...item('id-2').envio, lugar_id: 'L2' } }))
    const segunda = vaciar(alm, enviar)
    soltar()
    await primera
    const r = await segunda
    expect(s.llamadas).toEqual(['id-1', 'id-2'])
    expect(r.quedan).toBe(0)
    expect(alm.leer()).toHaveLength(0)
  })

  it('A CONFIRMAR (mig 247, sin señal): el envío quedó guardado, el aviso NO se pierde y «Sí, son N» reenvía con el MISMO id', async () => {
    const alm = almacenMemoria()
    encolar(alm, item('id-c', {}, ['p1', 'p2']))
    // servidor: B1 fuera de banda sin confirmar → lo pide; con el «Sí» del mismo aparato y la misma cantidad → nada
    const vistos: ItemCola[] = []
    const enviar = async (i: ItemCola): Promise<ResultadoEnvio> => {
      vistos.push(i)
      const p1 = i.envio.lineas.find(l => l.producto_id === 'p1')!
      return { tipo: 'ok', repetido: vistos.length > 1, tipo_guardado: 'completo',
        a_confirmar: p1.fuera_confirmado ? [] : [{ producto_id: 'p1', cantidad: 1, fecha: '2026-11-30', vez_pasada: 9 }] }
    }
    const r1 = await vaciar(alm, enviar)
    expect(r1).toMatchObject({ enviados: 1, quedan: 0 })
    expect(alm.leer()).toEqual([expect.objectContaining({ id: 'id-c', estado: 'confirmar', a_confirmar: [expect.objectContaining({ producto_id: 'p1', vez_pasada: 9 })] })])
    // otra corrida no lo manda solo (espera la respuesta de la persona)
    await vaciar(alm, enviar)
    expect(vistos).toHaveLength(1)
    confirmarEnCola(alm, 'id-c')
    expect(alm.leer()[0]).toMatchObject({ estado: 'pendiente' })
    expect(alm.leer()[0].envio.lineas).toEqual([
      expect.objectContaining({ producto_id: 'p1', fuera_confirmado: true }), expect.objectContaining({ producto_id: 'p2', fuera_confirmado: false }),
    ])
    await vaciar(alm, enviar)
    expect(vistos.map(v => v.id)).toEqual(['id-c', 'id-c'])
    expect(alm.leer()).toEqual([])
  })

  it('302 · ronda 3: «Sí, están bien» de un número que vino de un envío ANTERIOR (la base lo fusionó) lo manda confirmado y el aviso no vuelve', async () => {
    // base simulada: guarda por id; en el reintento confirma las líneas del envío guardado con la misma cantidad (regla de la 247)
    const guardado = new Map<string, { p: string; c: number; ok: boolean }[]>()
    const enviar = async (i: ItemCola): Promise<ResultadoEnvio> => {
      if (!guardado.has(i.id)) guardado.set(i.id, [...i.envio.lineas.map(l => ({ p: l.producto_id, c: l.cantidad, ok: l.fuera_confirmado })), { p: 'p9', c: 40, ok: false }])
      const ls = guardado.get(i.id)!
      for (const l of ls) if (i.envio.lineas.some(x => x.producto_id === l.p && x.cantidad === l.c && x.fuera_confirmado)) l.ok = true
      return { tipo: 'ok', repetido: false, tipo_guardado: 'parcial',
        a_confirmar: ls.filter(l => !l.ok && l.p === 'p9').map(l => ({ producto_id: l.p, cantidad: l.c, fecha: null, vez_pasada: 4 })) }
    }
    const alm = almacenMemoria([item('id-g')])
    await vaciar(alm, enviar)
    expect(alm.leer()[0]).toMatchObject({ estado: 'confirmar', a_confirmar: [expect.objectContaining({ producto_id: 'p9' })] })
    confirmarEnCola(alm, 'id-g')
    expect(alm.leer()[0].envio.lineas).toContainEqual(expect.objectContaining({ producto_id: 'p9', cantidad: 40, fuera_confirmado: true }))
    await vaciar(alm, enviar)
    expect(alm.leer()).toEqual([])
  })

  it('a confirmar: solo se confirma la MISMA cantidad; «Que lo vea el encargado» lo saca del aparato', () => {
    const alm = almacenMemoria([item('id-d', { estado: 'confirmar', a_confirmar: [{ producto_id: 'p1', cantidad: 7, fecha: null, vez_pasada: 1 }] })])
    confirmarEnCola(alm, 'id-d')
    expect(alm.leer()[0].envio.lineas[0].fuera_confirmado).toBe(false)   // la línea dice 1, el servidor pidió 7
    const alm2 = almacenMemoria([item('id-e', { estado: 'confirmar', a_confirmar: [] }), item('id-f')])
    dejarParaEncargado(alm2, 'id-e')
    dejarParaEncargado(alm2, 'id-f')                                     // uno pendiente no se toca
    expect(alm2.leer().map(i => i.id)).toEqual(['id-f'])
  })

  // (16-dic, mig 271, menor de #552) la base guardó el envío y descartó un producto (había un dato más nuevo), pero la
  // respuesta se cortó. El reintento con el MISMO id vuelve «repetido» y, con la 271, trae las mismas «descartadas»: el
  // aviso «había un dato más nuevo» no se pierde. Base simulada con la regla de la 271 (las guarda por id).
  it('RESPUESTA CORTADA + REINTENTO: el «repetido» trae las descartadas y el aviso sale igual', async () => {
    const alm = almacenMemoria()
    const guardadas = new Map<string, { producto_id: string; nombre: string }[]>()
    let cortar = true
    const enviar = vi.fn(async (i: ItemCola): Promise<ResultadoEnvio> => {
      const repetido = guardadas.has(i.id)
      if (!repetido) guardadas.set(i.id, [{ producto_id: 'p1', nombre: 'Ron ficticio' }])   // la base lo guardó
      if (cortar) { cortar = false; return { tipo: 'red' } }                                // … y la respuesta no llegó
      return { tipo: 'ok', repetido, tipo_guardado: 'parcial', descartadas: guardadas.get(i.id) }
    })
    encolar(alm, item('id-c', {}, ['p1', 'p3']))
    const r1 = await vaciar(alm, enviar)
    expect(r1).toMatchObject({ enviados: 0, sinSenal: true, descartes: [] })
    const r2 = await vaciar(alm, enviar)
    expect(enviar.mock.calls.map(c => c[0].id)).toEqual(['id-c', 'id-c'])                    // mismo id
    expect(r2.enviados).toBe(1)
    expect(r2.descartes).toEqual([{ id: 'id-c', local: 'local-ficticio', lugar_id: 'L1', fecha_catalogo: '2026-12-07',
      productos: [{ producto_id: 'p1', nombre: 'Ron ficticio' }] }])
    expect(alm.leer()).toHaveLength(0)
  })

  it('clasificarError', () => {
    expect(clasificarError({ code: '42501', message: 'este aparato no está habilitado: avisá al gerente' })).toMatchObject({ credencial: true })
    expect(clasificarError({ code: '42501', message: 'este aparato no está habilitado para el área cocina' })).toMatchObject({ credencial: false })
    expect(clasificarError({ code: '42501', message: 'sin acceso al conteo de este local' })).toMatchObject({ credencial: false })
    expect(clasificarError({ message: 'TypeError: Failed to fetch', code: '' })).toEqual({ tipo: 'red' })
    expect(clasificarError({ code: '22023', message: 'un producto no está en este lugar: actualizá la lista y volvé a enviar' })).toEqual({ tipo: 'lista_vieja' })
    expect(clasificarError({ code: 'P0001', message: 'la fecha de conteo 2026-11-30 ya cerró' })).toMatchObject({ tipo: 'rechazo' })
    expect(clasificarError({ code: '42501', message: 'este aparato no está habilitado: avisá al gerente' })).toMatchObject({ tipo: 'rechazo' })
  })
})
