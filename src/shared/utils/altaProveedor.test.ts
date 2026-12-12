// Proveedores PR 3: lógica pura del alta compartida (precarga de la cédula de la foto, motivo de «No emite FE»,
// agrupado de la búsqueda). Datos ficticios.
import { describe, expect, it } from 'vitest'
import { agruparBusqueda, cedulaCompleta, cedulaParaHacienda, cedulaDeFoto, motivoSinFe, pareceCedula, type ResultadoBusqueda } from './altaProveedor'

const CLAVE = (emisor12: string) => `506131126${emisor12}${'0'.repeat(18)}42` + `1${'2'.repeat(8)}`

describe('cedulaDeFoto', () => {
  it('manda la cédula de la clave FE (sin ceros de relleno) sobre la que leyó la IA', () => {
    expect(cedulaDeFoto({ clave_fe: CLAVE('003101000009'), proveedor_cedula: '3101000090' })).toBe('3101000009')
    expect(cedulaDeFoto({ clave_fe: CLAVE('000101230456'), proveedor_cedula: null })).toBe('101230456')
  })
  it('sin clave válida, la cédula leída (normalizada); sin nada, vacío', () => {
    expect(cedulaDeFoto({ clave_fe: '506123', proveedor_cedula: '3-101-000009' })).toBe('3101000009')
    expect(cedulaDeFoto({ clave_fe: null, proveedor_cedula: '123' })).toBe('')
    expect(cedulaDeFoto(null)).toBe('')
  })
})

describe('motivoSinFe y cédula', () => {
  it('motivo de la lista tal cual; «Otro» exige nota', () => {
    expect(motivoSinFe('Recibo a mano', '')).toBe('Recibo a mano')
    expect(motivoSinFe('Otro', ' x ')).toBeNull()
    expect(motivoSinFe('Otro', 'pescador')).toBe('Otro: pescador')
    expect(motivoSinFe('', 'algo')).toBeNull()
  })
  it('cédula: dígitos con guiones o puntos; completa de 9 a 20', () => {
    expect(pareceCedula('3-101-000009')).toBe(true)
    expect(pareceCedula('Frutas 3')).toBe(false)
    expect(cedulaCompleta('3-101-000009')).toBe(true)
    expect(cedulaCompleta('31010')).toBe(false)
  })
})

describe('agruparBusqueda', () => {
  it('activos, emisores, sin Hacienda (apagado) y desactivados sin los unidos', () => {
    const f = (o: Partial<ResultadoBusqueda>): ResultadoBusqueda => ({ tipo: 'proveedor', nombre: 'x', ...o })
    const g = agruparBusqueda([
      f({ supplier_id: 'a', activo: true }), f({ supplier_id: 'b', activo: false }),
      f({ supplier_id: 'c', activo: false, fusionado_en: 'a' }), f({ tipo: 'emisor', cedula: '3101000001' }),
      f({ tipo: 'hacienda', cedula: '3101000002' }),
    ])
    expect(g.proveedores.map(x => x.supplier_id)).toEqual(['a'])
    expect(g.desactivados.map(x => x.supplier_id)).toEqual(['b'])
    expect(g.emisores).toHaveLength(1)
    expect(g.hacienda).toHaveLength(0)
    expect(agruparBusqueda([f({ tipo: 'hacienda', cedula: '3101000002' })], true).hacienda).toHaveLength(1)
  })
})

describe('cedulaParaHacienda (Proveedores PR 2)', () => {
  it('solo dígitos, de 9 a 12', () => {
    expect(cedulaParaHacienda('3-101-000009')).toBe(true)
    expect(cedulaParaHacienda('100000001')).toBe(true)
    expect(cedulaParaHacienda('10000000')).toBe(false)
    expect(cedulaParaHacienda('3101000000001')).toBe(false)
    expect(cedulaParaHacienda('A10000000')).toBe(false)
  })
})
