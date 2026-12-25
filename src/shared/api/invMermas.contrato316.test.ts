// Contrato con la 316: cada RPC existe con esos argumentos, los motivos y las unidades son los de la base, y qué hace la cola con cada error.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
const H = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('./supabase', () => ({ supabase: { rpc: H.rpc, functions: { invoke: vi.fn() } } }))
import { aparatoMermaAnotar, aparatoMermaAnular, aparatoMermaHoy, mermasLeer } from './invMermas'
import { MOTIVOS_PRODUCTO, NOTA_MAX, TEXTO_ANULAR, TEXTO_MOTIVO } from '../../modules/inventario/conteo/mermaLogica'
import type { ItemMerma } from '../../modules/inventario/conteo/colaMerma'

const SQL = readFileSync(join(__dirname, '../../../supabase/migrations/316_merma_anotar.sql'), 'utf8')
const firma = (fn: string) => [...new RegExp(`create function public\\.${fn}\\(([\\s\\S]*?)\\)\\s*\\nreturns`).exec(SQL)![1].matchAll(/\b(p_\w+)\s/g)].map(m => m[1]).sort()
const lista = (x: string) => [...x.matchAll(/'(\w+)'/g)].map(m => m[1])
const x: ItemMerma = { id: 'm', area: 'cocina', empleado: 'e', producto: 'p', nombre: 'P', tecleado: 1.2, enKilos: true, cantidad: 1200, unidad: 'g', motivo: 'otro', nota: 'se mojó', anotada_en: '2026-12-09T16:00:00Z', intentos: 0 }
const RELOJ = new Date('2026-12-09T18:00:00Z')
beforeEach(() => { H.rpc.mockReset().mockResolvedValue({ data: { ok: true, cantidad: 1200, momento: 'M' }, error: null }) })

describe('contrato 316', () => {
  it('nombres y argumentos', async () => {
    await aparatoMermaHoy('c', 'cocina'); await aparatoMermaAnotar('c', x, RELOJ); await aparatoMermaAnular('c', 'cocina', 'e', 'm', 'no_era'); await mermasLeer('l', 'cocina', '2026-12-03', '2026-12-09')
    expect(H.rpc.mock.calls).toHaveLength(4)
    for (const [fn, args] of H.rpc.mock.calls) expect([fn, Object.keys(args).sort()]).toEqual([fn, firma(fn)])
  })
  it('lo que viaja es lo que la base lee: lo tecleado, en qué unidad, y los dos relojes', async () => {
    await aparatoMermaAnotar('c', x, RELOJ)
    const { p_merma } = H.rpc.mock.calls[0][1]
    expect(p_merma).toEqual({ id: 'm', empleado_id: 'e', producto_id: 'p', cantidad: 1.2, unidad: 'g', en_kilos: true, motivo: 'otro', nota: 'se mojó', anotada_en: '2026-12-09T16:00:00Z', reloj_aparato: '2026-12-09T18:00:00.000Z' })
    expect(new Set([...SQL.matchAll(/p_merma->>'(\w+)'/g)].map(m => m[1]))).toEqual(new Set(Object.keys(p_merma)))
  })
  it('motivos, anulación y nota: los mismos que acepta la base', () => {
    expect(lista(/check \(motivo in \((.*?)\)\)/.exec(SQL)![1]).sort()).toEqual(Object.keys(TEXTO_MOTIVO).sort())
    expect(lista(/n\.motivo not in \((.*?)\)/.exec(SQL)![1])).toEqual([...MOTIVOS_PRODUCTO])
    expect(lista(/check \(anulada_motivo in \((.*?)\)\)/.exec(SQL)![1]).sort()).toEqual(Object.keys(TEXTO_ANULAR).sort())
    expect(lista(/\(p_motivo in \((.*?)\)\)/.exec(SQL)![1]).sort()).toEqual(Object.keys(TEXTO_ANULAR).sort())
    expect(SQL).toContain(`length(n.nota) > ${NOTA_MAX}`)
  })
  it('ok, sin señal, base sin la 316, sin habilitar y rechazo', async () => {
    const con = async (error: unknown) => { H.rpc.mockResolvedValue({ data: null, error }); return aparatoMermaAnotar('c', x, RELOJ) }
    expect(await aparatoMermaAnotar('c', x, RELOJ)).toEqual({ tipo: 'ok', cantidad: 1200, momento: 'M' })
    expect(await con({ code: 'PGRST202', message: 'x' })).toEqual({ tipo: 'red' })
    expect(await con({ code: '57014', message: 'x' })).toEqual({ tipo: 'red' })
    expect(await con({ code: '42501', message: 'este aparato no está habilitado: avisá al gerente' })).toMatchObject({ tipo: 'rechazo', credencial: true })
    expect(await con({ code: '42501', message: 'este aparato no está habilitado para el área cocina' })).toMatchObject({ tipo: 'rechazo', credencial: true })
    expect(await con({ code: '22023', message: 'ese producto ya no se cuenta en Cocina: avisale al jefe' })).toEqual({ tipo: 'rechazo', motivo: 'Ese producto ya no se cuenta en Cocina: avisale al jefe.', credencial: false })
    H.rpc.mockRejectedValue(new TypeError('Failed to fetch')); expect(await aparatoMermaAnotar('c', x, RELOJ)).toEqual({ tipo: 'red' })
  })
  it('el tope de 200 llega con su texto; «no está» se distingue de un rechazo', async () => {
    const textos = [...SQL.matchAll(/raise exception '([^']+)' using errcode = '(\w+)'/g)].map(t => ({ message: t[1], code: t[2] }))
    const tope = textos.find(t => t.code === '54000')!; H.rpc.mockResolvedValue({ data: null, error: tope })
    expect(await aparatoMermaAnotar('c', x, RELOJ)).toMatchObject({ tipo: 'rechazo', motivo: 'Esta tablet ya anotó 200 mermas hoy: avisale al encargado.' })
    H.rpc.mockResolvedValue({ data: null, error: textos.find(t => /no es de este local y área/.test(t.message)) }); expect(await aparatoMermaAnular('c', 'cocina', 'e', 'm', 'deshecha')).toEqual({ tipo: 'no_esta' })
    H.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'es de ayer: solo la anula el jefe de Cocina' } }); expect(await aparatoMermaAnular('c', 'cocina', 'e', 'm', 'deshecha')).toMatchObject({ tipo: 'rechazo' })
  })
  it('502, 504 o 522: contestó la puerta, no la base. No se sabe si se guardó: se reintenta, no se dice que no', async () => {
    for (const message of ['<html><h1>502 Bad Gateway</h1></html>', 'upstream request error', 'error code: 522']) {
      H.rpc.mockResolvedValue({ data: null, error: { message } }); expect(await aparatoMermaAnotar('c', x, RELOJ)).toEqual({ tipo: 'red' }); expect(await aparatoMermaAnular('c', 'cocina', 'e', 'm', 'no_era')).toEqual({ tipo: 'red' })
    }
    H.rpc.mockResolvedValue({ data: null, error: { code: 'XX000', message: 'x' } }); expect(await aparatoMermaAnotar('c', x, RELOJ)).toMatchObject({ tipo: 'rechazo' })      // la base sí contestó, y deshizo
  })
  it('la tablet copia solo lo permitido, aunque la base mandara más', async () => {
    H.rpc.mockResolvedValue({ data: { disponible: true, hoy: '2026-12-09', ahora: 'A', siempre: ['p'], proveedor: 'X', mermas: [{ id: 'm', producto_id: 'p', nombre: 'P', cantidad: 2, unidad: 'ud', motivo: 'se_cayo', momento: 'M', dia: '2026-12-09', anulada: false, costo: 999, quien: 'Nombre', empleado_id: 'e' }] }, error: null })
    const r = await aparatoMermaHoy('c', 'cocina')
    expect(r.ok && Object.keys(r.data).sort()).toEqual(['ahora', 'disponible', 'hoy', 'mermas', 'siempre'])
    expect(r.ok && Object.keys(r.data.mermas[0]).sort()).toEqual(['anulada', 'cantidad', 'dia', 'id', 'kilos', 'momento', 'motivo', 'nombre', 'nota', 'producto_id', 'unidad'])
  })
})
