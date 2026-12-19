// Mig 284 · descuentos del PoS sin registrar y QR del empleado: formato, jornada y lo que se manda a la base.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('./supabase', () => ({ supabase: { rpc } }))

import {
  tokenQrEmpleado, textoQrEmpleado, jornadaDe, jornadaAnterior, textoAviso, sinRegistrar, otrosSinRegistrar,
  registrarDescuentoEmpleado, anotarDescuentoClub, getDescuentosCruce, type DescuentoPos,
} from './descuentos'

const fila = (x: Partial<DescuentoPos>): DescuentoPos => ({
  ticket_id: 't', numero_factura: '1', jornada: '2026-12-18', hora: '2026-12-18T18:00:00Z', turno: 'manana', area: 'S', mesa: '5',
  total_crc: 10000, descuento_crc: 1000, pct: 10, banda: '10', tipo_probable: 'Tarjeta de referente', registrado: false, registro: null,
  registro_id: null, registro_exacto: null, ...x,
})

describe('QR del empleado', () => {
  it('texto fijo, no un link; se lee el token (mayúsculas o minúsculas) y nada más', () => {
    const tok = 'ab'.repeat(16)
    expect(textoQrEmpleado(tok)).toBe(`SATORI-EMP:${tok}`)
    expect(tokenQrEmpleado(` SATORI-EMP:${tok.toUpperCase()} `)).toBe(tok)
    expect(tokenQrEmpleado(`https://club.ejemplo.test/e/${tok}`)).toBeNull()   // el link del equipo de un negocio (279) no es esto
    expect(tokenQrEmpleado('SATORI-EMP:corto')).toBeNull()
    expect(tokenQrEmpleado('SATORI-CAJA:TARJETA-VIEJA')).toBeNull()
    expect(tokenQrEmpleado(null)).toBeNull()
  })
})

describe('jornada (como _pos_jornada de la 284)', () => {
  afterEach(() => { vi.useRealTimers() })
  it('23:30 CR (05:30 UTC del día siguiente) es la jornada de ese día; 02:00 CR es la del día anterior', () => {
    expect(jornadaDe(new Date('2026-12-19T05:30:00Z'))).toBe('2026-12-18')
    expect(jornadaDe(new Date('2026-12-19T08:00:00Z'))).toBe('2026-12-18')
    expect(jornadaDe(new Date('2026-12-19T11:30:00Z'))).toBe('2026-12-19')
  })
  it('sin argumento usa el reloj (fijado de noche en CR)', () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-19T05:30:00Z'))
    expect(jornadaDe()).toBe('2026-12-18')
  })
  it('jornada anterior, también al cambiar de mes y de año', () => {
    expect(jornadaAnterior('2026-12-01')).toBe('2026-11-30')
    expect(jornadaAnterior('2027-01-01')).toBe('2026-12-31')
  })
})

describe('aviso', () => {
  it('cuenta solo los de 10/15/30 sin registrar; «otro» va aparte', () => {
    const f = [fila({ ticket_id: 'a' }), fila({ ticket_id: 'b', registrado: true }), fila({ ticket_id: 'c', banda: '30' }), fila({ ticket_id: 'd', banda: 'otro' })]
    expect(sinRegistrar(f).map(x => x.ticket_id)).toEqual(['a', 'c'])
    expect(otrosSinRegistrar(f).map(x => x.ticket_id)).toEqual(['d'])
    expect(textoAviso(1)).toBe('Hay 1 descuento del PoS sin registrar')
    expect(textoAviso(3)).toBe('Hay 3 descuentos del PoS sin registrar')
  })
})

describe('lo que se manda a la base', () => {
  beforeEach(() => { rpc.mockReset().mockResolvedValue({ data: { id: 'u', repetido: false }, error: null }) })
  it('registrar con el QR contra un ticket: token, sin empleado ni pedido abierto', async () => {
    await registrarDescuentoEmpleado({ local: 'loc', ticket: 't1', token: 'tok', op: 'op1' })
    expect(rpc).toHaveBeenCalledWith('pos_descuento_empleado_registrar', {
      p_location: 'loc', p_ticket: 't1', p_pos: null, p_token: 'tok', p_employee: null, p_nota: null, p_op: 'op1' })
  })
  it('registrar desde el escáner: solo la clave del pedido (mesa y total los pone la base)', async () => {
    await registrarDescuentoEmpleado({ local: 'loc', pos: { modo: 'pedido', pedido: '14', clave: 'pedido:2026-12-18:14', mesa: '4', total: 9000 }, token: 'tok', op: 'op2' })
    expect(rpc.mock.calls[0][1].p_pos).toEqual({ modo: 'pedido', pedido: '14', clave: 'pedido:2026-12-18:14' })
  })
  it('anotar del Club y el cruce', async () => {
    await anotarDescuentoClub('loc', 't1', 'm1', 'op3')
    expect(rpc).toHaveBeenCalledWith('pos_descuento_club_anotar', { p_location: 'loc', p_ticket: 't1', p_miembro: 'm1', p_nota: null, p_op: 'op3' })
    rpc.mockResolvedValue({ data: [], error: null })
    await getDescuentosCruce('loc', '2026-12-18', '2026-12-18')
    expect(rpc).toHaveBeenLastCalledWith('pos_descuentos_cruce', { p_location: 'loc', p_desde: '2026-12-18', p_hasta: '2026-12-18', p_turno: null })
  })
  it('un error de la base llega con su mensaje', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'Ese pedido ya tiene un descuento registrado' } })
    await expect(registrarDescuentoEmpleado({ local: 'loc', ticket: 't1', token: 'tok', op: 'o' })).rejects.toThrow('Ese pedido ya tiene un descuento registrado')
  })
})
