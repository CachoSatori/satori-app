// Mig 215 (AUD-277): reglas puras de datos de pago de proveedores. Datos ficticios.
import { describe, expect, it } from 'vitest'
import { campoProveedorEditable, mensajeErrorProveedor, paramsSegunRol, payloadProveedor, puedeCambiarDatosPago } from './proveedorDatosPago'

const form = { id: 'S', name: 'Proveedor de prueba', category: 'Otros', contact: '', moneda: 'USD', ciclo_pago: 'Mensual',
  metodo_pago: 'Transferencia', cuenta_iban: 'CR00 0000 0000 0000 0000 1234', email: 'p@ejemplo.test', whatsapp: '80000001', notificar_pago: 'email' }

describe('proveedorDatosPago', () => {
  it('owner y contador (D-3, mig 245) cambian datos de pago; nadie más', () => {
    expect(puedeCambiarDatosPago('owner')).toBe(true)
    expect(puedeCambiarDatosPago('contador')).toBe(true)
    for (const r of ['manager', 'cajero', 'salonero', null, undefined]) expect(puedeCambiarDatosPago(r)).toBe(false)
  })
  it('campos: nombre libre; en el alta método/moneda/ciclo libres; cuenta, correo, WhatsApp y aviso nunca para cajero', () => {
    expect(campoProveedorEditable('name', 'cajero', false)).toBe(true)
    expect(campoProveedorEditable('moneda', 'cajero', true)).toBe(true)
    expect(campoProveedorEditable('moneda', 'cajero', false)).toBe(false)
    for (const c of ['cuenta_iban', 'email', 'whatsapp', 'notificar_pago']) {
      expect(campoProveedorEditable(c, 'cajero', true)).toBe(false)
      expect(campoProveedorEditable(c, 'manager', false)).toBe(false)
      expect(campoProveedorEditable(c, 'owner', false)).toBe(true)
    }
  })
  it('edición de cajero: no manda ninguna columna de pago ni is_active', () => {
    const p = payloadProveedor(paramsSegunRol(form, 'cajero'))
    expect(Object.keys(p).sort()).toEqual(['category', 'contact', 'name'])
  })
  it('edición del dueño: manda todo lo que vino, sin is_active', () => {
    const p = payloadProveedor(paramsSegunRol(form, 'owner'))
    expect(p.cuenta_iban).toBe(form.cuenta_iban)
    expect(p.notificar_pago).toBe('email')
    expect(p).not.toHaveProperty('is_active')
  })
  it('alta de cajero: cuenta vacía, sin correo ni WhatsApp, aviso «no», activo; método y moneda los elige', () => {
    const p = payloadProveedor(paramsSegunRol({ ...form, id: undefined }, 'cajero'))
    expect(p).toMatchObject({ cuenta_iban: '', email: null, whatsapp: null, notificar_pago: 'no', is_active: true, moneda: 'USD', metodo_pago: 'Transferencia' })
  })
  it('el error SOLO_DUENO de la base se traduce', () => {
    expect(mensajeErrorProveedor({ message: 'SOLO_DUENO: solo el dueño puede cambiar los datos de pago del proveedor (cuenta_iban)', code: '42501' }))
      .toBe('Solo el dueño o el contador pueden cambiar los datos de pago.')
    expect(mensajeErrorProveedor({ message: 'otro' })).toBe('otro')
  })
})
