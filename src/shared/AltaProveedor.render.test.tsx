// @vitest-environment happy-dom
// Proveedores PR 3 (SPEC-modulo-proveedores §4.3): render del alta compartida. Casos: cédula (ya es proveedor → usar,
// sin crear), por nombre desde las FE recibidas, «No emite FE» (motivo de lista fija, por confirmar para el cajero),
// existente devuelto por la base, desactivado (lo reactiva el dueño), cédula nueva con razón social a mano, y el paso
// «En Hacienda» apagado. Datos ficticios.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import type { ResultadoBusqueda } from './utils/altaProveedor'

const m = vi.hoisted(() => ({
  buscar: vi.fn(async (): Promise<unknown[]> => []),
  alta: vi.fn(async (p: { nombre: string }): Promise<unknown> => ({ accion: 'creado', supplier_id: 'nuevo-1', nombre: p.nombre })),
  get: vi.fn(async (id: string) => ({ id, name: 'Proveedor ficticio', is_active: true })),
  consultar: vi.fn(async (): Promise<unknown> => ({ estado: 'sin_dato' })),
}))
vi.mock('./api/proveedores', () => ({ buscarProveedor: m.buscar, altaProveedor: m.alta, getProveedor: m.get, consultarCedula: m.consultar }))

import AltaProveedor from './AltaProveedor'

const CED = '3101000001'
const prov = (over: Partial<ResultadoBusqueda> = {}): ResultadoBusqueda =>
  ({ tipo: 'proveedor', supplier_id: 's-1', nombre: 'Frutas Ficticias', cedula: CED, activo: true, n_fe: 3, ...over })
const emisor = (over: Partial<ResultadoBusqueda> = {}): ResultadoBusqueda =>
  ({ tipo: 'emisor', nombre: 'Frutas del Valle Ficticio', razon_social: 'FRUTAS DEL VALLE FICTICIO S.A.', cedula: CED, n_fe: 15, ...over })

function pintar(props: Partial<Parameters<typeof AltaProveedor>[0]> = {}) {
  const onListo = vi.fn(); const onCancelar = vi.fn()
  render(<AltaProveedor rol="cajero" onListo={onListo} onCancelar={onCancelar} {...props} />)
  return { onListo, onCancelar }
}
const escribir = (t: string) => fireEvent.change(screen.getByLabelText('Cédula o nombre'), { target: { value: t } })

beforeEach(() => {
  m.buscar.mockReset(); m.buscar.mockResolvedValue([]); m.alta.mockClear(); m.get.mockClear()
  m.consultar.mockReset(); m.consultar.mockResolvedValue({ estado: 'sin_dato' })
})
afterEach(cleanup)

describe('AltaProveedor — paso 1 «¿Quién es?»', () => {
  it('con la cédula de la foto llega precargado, busca solo y «Ya es proveedor → Usar este» no crea nada', async () => {
    m.buscar.mockResolvedValue([prov()])
    const { onListo } = pintar({ textoInicial: CED })
    expect((screen.getByLabelText('Cédula o nombre') as HTMLInputElement).value).toBe(CED)
    await waitFor(() => expect(m.buscar).toHaveBeenCalledWith(CED))
    expect(await screen.findByText('Ya es proveedor')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Usar este' }))
    await waitFor(() => expect(onListo).toHaveBeenCalledWith(expect.objectContaining({ supplierId: 's-1', accion: 'existente' })))
    expect(m.alta).not.toHaveBeenCalled()
  })

  it('por nombre desde las facturas recibidas: Elegir → Confirmá los datos (razón social de la FE) → proveedor_alta con la cédula', async () => {
    m.buscar.mockResolvedValue([emisor()])
    const { onListo } = pintar()
    escribir('frutas del valle')
    expect(await screen.findByText('De las facturas que ya recibimos')).toBeTruthy()
    expect(screen.getByText(/15 facturas recibidas/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Elegir' }))
    expect(screen.getByText('Confirmá los datos')).toBeTruthy()
    expect(screen.getByText('FRUTAS DEL VALLE FICTICIO S.A.')).toBeTruthy()
    expect(screen.queryByLabelText('Razón social')).toBeNull()   // vino de la factura: no se edita
    expect((screen.getByLabelText('Nombre del proveedor') as HTMLInputElement).value).toBe('Frutas del Valle Ficticio')
    fireEvent.click(screen.getByRole('button', { name: 'Crear proveedor' }))
    await waitFor(() => expect(m.alta).toHaveBeenCalledWith(expect.objectContaining({
      cedula: CED, emiteFe: 'si', nombre: 'Frutas del Valle Ficticio', razonSocial: null, sinFeMotivo: null })))
    await waitFor(() => expect(onListo).toHaveBeenCalledWith(expect.objectContaining({ supplierId: 'nuevo-1', accion: 'creado' })))
  })

  it('cédula completa que nadie tiene: «Seguir con esta cédula» y la razón social a mano', async () => {
    pintar()
    escribir('3-101-000002')
    fireEvent.click(await screen.findByRole('button', { name: 'Seguir con esta cédula' }))
    fireEvent.change(screen.getByLabelText('Razón social'), { target: { value: 'Ficticia Dos S.A.' } })
    fireEvent.change(screen.getByLabelText('Nombre del proveedor'), { target: { value: 'Ficticia Dos' } })
    fireEvent.click(screen.getByRole('button', { name: 'Crear proveedor' }))
    await waitFor(() => expect(m.alta).toHaveBeenCalledWith(expect.objectContaining({
      cedula: '3101000002', emiteFe: 'si', razonSocial: 'Ficticia Dos S.A.', nombre: 'Ficticia Dos' })))
  })

  it('un nombre que no aparece no se puede crear suelto: solo cédula o «No emite factura electrónica»', async () => {
    pintar()
    escribir('Puesto ficticio')
    expect(await screen.findByText(/No aparece por nombre/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Crear proveedor' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Seguir con esta cédula' })).toBeNull()
  })

  it('desactivado en la búsqueda: «Lo reactiva el dueño», sin botón para usarlo', async () => {
    m.buscar.mockResolvedValue([prov({ activo: false, supplier_id: 's-9', nombre: 'Viejo Ficticio' })])
    pintar({ textoInicial: CED })
    expect(await screen.findByText(/está desactivado\. Lo reactiva el dueño\./)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Usar este' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Seguir con esta cédula' })).toBeNull()
  })

  it('«En Hacienda» queda apagado (la Edge del PR 2 no existe todavía)', async () => {
    m.buscar.mockResolvedValue([{ tipo: 'hacienda', nombre: 'Contribuyente Ficticio', cedula: '3101000003' }])
    pintar({ textoInicial: '3101000003' })
    await waitFor(() => expect(m.buscar).toHaveBeenCalled())
    expect(screen.queryByText('En Hacienda')).toBeNull()
    expect(screen.queryByText('Contribuyente Ficticio')).toBeNull()
  })

  it('apagado (HACIENDA_ACTIVO = false): con una cédula libre no llama a la Edge', async () => {
    pintar({ textoInicial: '3101000004' })
    expect(await screen.findByRole('button', { name: 'Seguir con esta cédula' })).toBeTruthy()
    await new Promise(r => setTimeout(r, 30))   // que corran los efectos de después de la búsqueda
    expect(m.consultar).not.toHaveBeenCalled()
    expect(screen.queryByText(/Hacienda/)).toBeNull()
  })
})

describe('AltaProveedor — «En Hacienda» prendido (Proveedores PR 2)', () => {
  const CED_H = '3101000005'
  it('cédula libre → consulta la Edge → «En Hacienda · Elegir» → Confirmá con la razón social de Hacienda', async () => {
    m.consultar.mockResolvedValue({ estado: 'ok', fuente: 'hacienda', cedula: CED_H, nombre: 'CONTRIBUYENTE FICTICIO S.A.', tipo: '02' })
    pintar({ textoInicial: CED_H, haciendaActivo: true })
    expect(await screen.findByText('En Hacienda')).toBeTruthy()
    expect(m.consultar).toHaveBeenCalledTimes(1)
    expect(m.consultar).toHaveBeenCalledWith(CED_H)
    expect(screen.queryByRole('button', { name: 'Seguir con esta cédula' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Elegir' }))
    expect(screen.getByText('CONTRIBUYENTE FICTICIO S.A.')).toBeTruthy()
    expect(screen.queryByLabelText('Razón social')).toBeNull()
    fireEvent.change(screen.getByLabelText('Nombre del proveedor'), { target: { value: 'Contribuyente' } })
    fireEvent.click(screen.getByRole('button', { name: 'Crear proveedor' }))
    // La razón social la pone la base desde la caché (proveedor_alta, 245): el front no la manda.
    await waitFor(() => expect(m.alta).toHaveBeenCalledWith(expect.objectContaining({ cedula: CED_H, emiteFe: 'si', razonSocial: null })))
  })

  it('owner: régimen y «No inscrito» a la vista', async () => {
    m.consultar.mockResolvedValue({ estado: 'ok', fuente: 'cache', cedula: CED_H, nombre: 'CONTRIBUYENTE FICTICIO S.A.', tipo: '02',
      regimen: 'Régimen General', inscripcion: 'no_inscrito' })
    pintar({ rol: 'owner', textoInicial: CED_H, haciendaActivo: true })
    expect(await screen.findByText('No inscrito en Hacienda')).toBeTruthy()
    expect(screen.getByText('Régimen General')).toBeTruthy()
  })

  it('Hacienda sin dato: avisa y deja seguir con la cédula a mano', async () => {
    pintar({ textoInicial: CED_H, haciendaActivo: true })
    expect(await screen.findByText(/Hacienda no respondió/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Seguir con esta cédula' })).toBeTruthy()
    expect(screen.queryByText('En Hacienda')).toBeNull()
  })

  it('no existe: avisa y deja seguir; cédula propia: no deja seguir', async () => {
    m.consultar.mockResolvedValue({ estado: 'no_existe', cedula: CED_H })
    pintar({ textoInicial: CED_H, haciendaActivo: true })
    expect(await screen.findByText(/Hacienda no tiene esa cédula/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Seguir con esta cédula' })).toBeTruthy()
    cleanup()
    m.consultar.mockResolvedValue({ estado: 'propia', cedula: CED_H })
    pintar({ textoInicial: CED_H, haciendaActivo: true })
    expect(await screen.findByText(/cédula de nuestra sociedad/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Seguir con esta cédula' })).toBeNull()
  })

  it('no consulta con cédula de 13 a 20 o con letras, ni si ya es proveedor o emisor', async () => {
    pintar({ textoInicial: '3101000000001', haciendaActivo: true })
    expect(await screen.findByRole('button', { name: 'Seguir con esta cédula' })).toBeTruthy()
    cleanup()
    m.buscar.mockResolvedValue([prov()])
    pintar({ textoInicial: CED, haciendaActivo: true })
    expect(await screen.findByText('Ya es proveedor')).toBeTruthy()
    cleanup()
    m.buscar.mockResolvedValue([emisor()])
    pintar({ textoInicial: CED, haciendaActivo: true })
    expect(await screen.findByText('De las facturas que ya recibimos')).toBeTruthy()
    expect(m.consultar).not.toHaveBeenCalled()
  })

  it('con la fila de la caché que ya trae la búsqueda, la muestra sin llamar a la Edge', async () => {
    m.buscar.mockResolvedValue([{ tipo: 'hacienda', nombre: 'Contribuyente Ficticio', razon_social: 'Contribuyente Ficticio', cedula: '3101000003' }])
    pintar({ textoInicial: '3101000003', haciendaActivo: true })
    expect(await screen.findByText('En Hacienda')).toBeTruthy()
    expect(screen.getByText('Contribuyente Ficticio')).toBeTruthy()
    expect(m.consultar).not.toHaveBeenCalled()
  })
})

describe('AltaProveedor — «No emite factura electrónica»', () => {
  it('cajero: nombre + motivo de la lista; queda por confirmar y se puede usar ya', async () => {
    m.alta.mockResolvedValueOnce({ accion: 'creado', supplier_id: 'sf-1', nombre: 'Feria Ficticia', sin_fe_por_confirmar: true })
    const { onListo } = pintar({ textoInicial: 'Feria Ficticia' })
    fireEvent.click(screen.getByRole('button', { name: 'No emite factura electrónica' }))
    expect((screen.getByLabelText('Nombre del proveedor') as HTMLInputElement).value).toBe('Feria Ficticia')
    expect(screen.getByRole('note').textContent).toBe('Lo podés usar ya. El dueño lo confirma después.')
    const opciones = [...(screen.getByLabelText('Motivo') as HTMLSelectElement).options].map(o => o.value).filter(Boolean)
    expect(opciones).toEqual(['Feria o productor sin factura', 'Recibo a mano', 'Del exterior', 'Otro'])
    fireEvent.click(screen.getByRole('button', { name: 'Crear proveedor' }))
    expect(screen.getByRole('alert').textContent).toContain('Elegí el motivo')
    expect(m.alta).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Motivo'), { target: { value: 'Otro' } })
    fireEvent.click(screen.getByRole('button', { name: 'Crear proveedor' }))
    expect(screen.getByRole('alert').textContent).toContain('Escribí una nota corta')
    fireEvent.change(screen.getByLabelText('Nota del motivo'), { target: { value: 'pescador de la playa' } })
    fireEvent.click(screen.getByRole('button', { name: 'Crear proveedor' }))
    await waitFor(() => expect(m.alta).toHaveBeenCalledWith(expect.objectContaining({
      cedula: null, emiteFe: 'no', nombre: 'Feria Ficticia', sinFeMotivo: 'Otro: pescador de la playa' })))
    await waitFor(() => expect(onListo).toHaveBeenCalledWith(expect.objectContaining({
      supplierId: 'sf-1', aviso: '«No emite FE» queda por confirmar por el dueño.' })))
  })

  it('el dueño no ve el aviso de «por confirmar»', () => {
    pintar({ rol: 'owner' })
    fireEvent.click(screen.getByRole('button', { name: 'No emite factura electrónica' }))
    expect(screen.queryByText(/El dueño lo confirma después/)).toBeNull()
  })
})

describe('AltaProveedor — lo que devuelve la base', () => {
  it('existente (misma cédula): no se duplica, avisa «Ya existía» y lo usa', async () => {
    m.alta.mockResolvedValueOnce({ accion: 'existente', supplier_id: 's-1', nombre: 'Frutas Ficticias', cedula_corregida_por_fe: true })
    m.buscar.mockResolvedValue([emisor()])
    const { onListo } = pintar({ documentoId: 'doc-1' })
    escribir('frutas')
    fireEvent.click(await screen.findByRole('button', { name: 'Elegir' }))
    fireEvent.click(screen.getByRole('button', { name: 'Crear proveedor' }))
    await waitFor(() => expect(m.alta).toHaveBeenCalledWith(expect.objectContaining({ documentoId: 'doc-1' })))
    await waitFor(() => expect(onListo).toHaveBeenCalledWith(expect.objectContaining({
      supplierId: 's-1', accion: 'existente',
      aviso: 'Ya existía: se usa «Frutas Ficticias». La cédula se tomó de la factura electrónica.' })))
  })

  it('ya existe desactivado: «lo reactiva el dueño» y no devuelve ningún proveedor', async () => {
    m.alta.mockResolvedValueOnce({ accion: 'ya_existe_desactivado', supplier_id: 's-9', nombre: 'Viejo Ficticio' })
    m.buscar.mockResolvedValue([emisor()])
    const { onListo } = pintar()
    escribir('frutas')
    fireEvent.click(await screen.findByRole('button', { name: 'Elegir' }))
    fireEvent.click(screen.getByRole('button', { name: 'Crear proveedor' }))
    expect(await screen.findByText('«Viejo Ficticio» ya existe desactivado: lo reactiva el dueño.')).toBeTruthy()
    expect(onListo).not.toHaveBeenCalled()
  })

  it('un error de la base se muestra y no cierra', async () => {
    m.alta.mockRejectedValueOnce(new Error('esa cédula es la nuestra (receptor de las facturas), no la del proveedor'))
    pintar()
    escribir('3101000004')
    fireEvent.click(await screen.findByRole('button', { name: 'Seguir con esta cédula' }))
    fireEvent.change(screen.getByLabelText('Nombre del proveedor'), { target: { value: 'X Ficticio' } })
    fireEvent.click(screen.getByRole('button', { name: 'Crear proveedor' }))
    expect((await screen.findByRole('alert')).textContent).toContain('receptor de las facturas')
  })
})
