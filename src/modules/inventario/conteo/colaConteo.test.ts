// Inventario C2 · cola sin señal del conteo. Servidor simulado que, como la base (mig 244), trata dos envíos con el
// mismo id como uno solo. Datos e ids ficticios.
import { describe, expect, it, vi } from 'vitest'
import { almacenMemoria, clasificarError, encolar, vaciar, type ItemCola, type ResultadoEnvio } from './colaConteo'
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
      productos: [{ id: 'p1', nombre: 'Uno', unidad: 'ud', orden: 1, banda_min: null, banda_max: null }] }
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

  it('clasificarError', () => {
    expect(clasificarError({ message: 'TypeError: Failed to fetch', code: '' })).toEqual({ tipo: 'red' })
    expect(clasificarError({ code: '22023', message: 'un producto no está en este lugar: actualizá la lista y volvé a enviar' })).toEqual({ tipo: 'lista_vieja' })
    expect(clasificarError({ code: 'P0001', message: 'la fecha de conteo 2026-11-30 ya cerró' })).toMatchObject({ tipo: 'rechazo' })
    expect(clasificarError({ code: '42501', message: 'este aparato no está habilitado: avisá al gerente' })).toMatchObject({ tipo: 'rechazo' })
  })
})
