// Contrato con la 323: las RPC existen con esos argumentos, la firma vieja sigue sirviendo, y un 502 al mandar un conteo se reintenta.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const H = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('./supabase', () => ({ supabase: { rpc: H.rpc } }))
import { aparatoEnviar, conteoPedirReconteo } from './invConteo'
import { NO_ENTRO_POR_PEDIDO } from '../../modules/inventario/conteo/colaConteo'
import { conteoRetirarReconteo, reconteosLeer } from './invReconteo'
const SQL = readFileSync(join(__dirname, '../../../supabase/migrations/323_reconteo_a_ciegas.sql'), 'utf8')
const firma = (f: string) => new RegExp(`create (?:or replace )?function public\\.${f}\\(([^)]*)\\)`).exec(SQL)![1].split(',').map(a => ({ n: a.trim().split(' ')[0], d: / default /.test(a) }))
const envio = { id: 'x', lugar_id: 'L', empleado_id: 'e', tipo: 'parcial' as const, enviado_en: 'x', lineas: [] }
beforeEach(() => H.rpc.mockReset())

describe('contrato 323', () => {
  it('argumentos de cada llamada; sin elegir productos, la de siempre', async () => {
    H.rpc.mockResolvedValue({ data: [], error: null })
    await reconteosLeer('l', 'barra', '2026-12-28'); expect(Object.keys(H.rpc.mock.calls[0][1])).toEqual(firma('inv_conteo_reconteos').map(a => a.n))
    await conteoPedirReconteo('e', 'motivo', ['p']); expect(Object.keys(H.rpc.mock.calls[1][1])).toEqual(firma('inv_conteo_pedir_reconteo').map(a => a.n))
    await conteoPedirReconteo('e', 'motivo'); expect(Object.keys(H.rpc.mock.calls[2][1])).toEqual(firma('inv_conteo_pedir_reconteo').filter(a => !a.d).map(a => a.n))
  })
  it('retirar: el argumento de la base, y si ya no había pedido lo dice', async () => {
    H.rpc.mockResolvedValueOnce({ data: { retirado: false }, error: null }); expect(await conteoRetirarReconteo('e')).toEqual({ ok: true, data: { retirado: false } })
    expect(H.rpc.mock.calls[0]).toEqual(['inv_conteo_retirar_reconteo', { p_envio: 'e' }]); expect(firma('inv_conteo_retirar_reconteo').map(a => a.n)).toEqual(['p_envio'])
  })
  it('502 al mandar un conteo: no es un rechazo, se reintenta con el mismo id; con código de la base, sí es', async () => {
    H.rpc.mockResolvedValueOnce({ data: null, error: { message: '<html>502 Bad Gateway</html>' } }); expect(await aparatoEnviar('c', envio)).toEqual({ tipo: 'red' })
    H.rpc.mockResolvedValueOnce({ data: null, error: { code: 'P0001', message: 'la fecha ya cerró' } }); expect(await aparatoEnviar('c', envio)).toMatchObject({ tipo: 'rechazo', motivo: 'La fecha ya cerró.' })
  })
  it('lo contado antes del pedido, en un lugar aprobado: nunca el texto de la base que manda a tocar «Enviar»', async () => {
    const base = readFileSync(join(__dirname, '../../../supabase/migrations/302_conteo_no_esta_aca.sql'), 'utf8') + SQL
    for (const m of ['el reconteo de un lugar ya aprobado se manda completo (todos los productos, con «Enviar»): hasta entonces sigue valiendo el aprobado', 'ese lugar está aprobado y pidieron recontar solo algunos productos: contá primero esos (si no los ves, actualizá la app). Este envío no cambió nada']) {
      expect(base).toContain(m); H.rpc.mockResolvedValueOnce({ data: null, error: { code: 'P0001', message: m } }); expect(await aparatoEnviar('c', envio)).toMatchObject({ tipo: 'rechazo', motivo: NO_ENTRO_POR_PEDIDO })
    }
  })
  it('las que no se guardaron dicen por qué', async () => {
    H.rpc.mockResolvedValueOnce({ data: { descartadas: [{ producto_id: 'p', nombre: 'N', motivo: 'ya_recontado' }, { producto_id: 'q', nombre: 'M', motivo: 'otro' }] }, error: null })
    expect(await aparatoEnviar('c', envio)).toMatchObject({ descartadas: [{ producto_id: 'p', motivo: 'ya_recontado' }, { producto_id: 'q', nombre: 'M' }] })
  })
  it('nada nuevo para la tablet sin sesión: ninguna función más para anon', () => { expect(SQL).not.toMatch(/grant execute[^;]*anon/) })
})
