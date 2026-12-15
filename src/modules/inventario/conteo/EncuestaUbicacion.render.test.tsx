// @vitest-environment happy-dom
// Encuesta de ubicación (269) · pantalla: un producto por pantalla, área → casillas → «Aceptar», «No sé», «No lo usamos»,
// «Volver», avance «1 de 3», resumen y «Enviar»; retomar a mitad, sin señal y un producto que ubicaron mientras tanto.
// La pantalla nunca ubica nada: solo llama a responder y enviar. Datos e ids ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import EncuestaUbicacion, { type FuenteEncuesta } from './EncuestaUbicacion'
import { guardarEstadoLocal, type EncuestaUbicacion as Encuesta } from './encuestaLogica'

const ENC: Encuesta = {
  local: 'local-ficticio', area: 'cocina',
  productos: [
    { id: 'p1', nombre: 'Harina ficticia', unidad: 'paquete', contenido: 1000, unidadBase: 'g', presentaciones: null },
    { id: 'p2', nombre: 'Salsa ficticia', unidad: 'botella', contenido: 750, unidadBase: 'ml', presentaciones: null },
    { id: 'p3', nombre: 'Alga ficticia', unidad: 'g', contenido: null, unidadBase: null, presentaciones: null },
  ],
  lugares: [{ id: 'L1', nombre: 'Estante', area: 'barra' }, { id: 'LC', nombre: 'Cámara', area: 'cocina' }, { id: 'LS', nombre: 'Seco', area: 'cocina' }],
  empleados: [{ id: 'e1', nombre: 'Ana F.' }],
  borrador: [],
}

function fuente(enc: Encuesta = ENC) {
  return {
    abrir: vi.fn(async () => ({ ok: true as const, data: enc })),
    responder: vi.fn<FuenteEncuesta['responder']>(async () => ({ ok: true, data: { ok: true, yaNoEsta: false } })),
    enviar: vi.fn<FuenteEncuesta['enviar']>(async () => ({ ok: true, data: 3 })),
  }
}

beforeEach(() => localStorage.clear())
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('EncuestaUbicacion', () => {
  it('flujo completo: quién, área y lugares, «No sé», «No lo usamos», «Volver», resumen y «Enviar»', async () => {
    const f = fuente(); const salir = vi.fn(); const u = userEvent.setup()
    render(<EncuestaUbicacion fuente={f} area="cocina" onSalir={salir} />)
    await u.click(await screen.findByRole('button', { name: 'Ana F.' }))
    expect(screen.getByTestId('avance').textContent).toBe('1 de 3')
    expect(screen.getByTestId('producto-nombre').textContent).toBe('Harina ficticia')
    expect(screen.getByText('paquete · 1000 g')).toBeTruthy()
    const aceptar = screen.getByRole('button', { name: 'Aceptar' })
    expect((aceptar as HTMLButtonElement).disabled).toBe(true)
    // Cocina despliega SOLO los lugares de Cocina, como casillas
    await u.click(screen.getByRole('button', { name: 'Cocina' }))
    expect(screen.queryByLabelText('Estante')).toBeNull()
    await u.click(screen.getByLabelText('Cámara'))
    await u.click(screen.getByLabelText('Seco'))
    await u.click(screen.getByRole('button', { name: 'Aceptar' }))
    expect(f.responder).toHaveBeenLastCalledWith('cocina', 'p1', 'e1', { tipo: 'lugar', area: 'cocina', lugares: ['LC', 'LS'] })
    expect(await screen.findByText('2 de 3')).toBeTruthy()
    await u.click(screen.getByRole('button', { name: 'No sé' }))
    expect(f.responder).toHaveBeenLastCalledWith('cocina', 'p2', 'e1', { tipo: 'no_se' })
    // «Volver» al anterior: muestra lo respondido y se puede cambiar
    await u.click(await screen.findByRole('button', { name: '‹ Volver' }))
    expect(screen.getByTestId('producto-nombre').textContent).toBe('Salsa ficticia')
    await u.click(screen.getByRole('button', { name: 'No lo usamos / no lo tenemos' }))
    expect(f.responder).toHaveBeenLastCalledWith('cocina', 'p2', 'e1', { tipo: 'no_se_usa' })
    // siguiente sin responder: p3; elegir Barra y aceptar
    expect((await screen.findByTestId('producto-nombre')).textContent).toBe('Alga ficticia')
    await u.click(screen.getByRole('button', { name: 'Barra' }))
    await u.click(screen.getByLabelText('Estante'))
    await u.click(screen.getByRole('button', { name: 'Aceptar' }))
    // resumen
    const cuentas = (await screen.findByTestId('resumen-cuentas')).textContent
    expect(cuentas).toContain('2 con lugar')
    expect(cuentas).toContain('1 no se usan')
    expect(screen.getByText('Cocina · Cámara + Seco')).toBeTruthy()
    await u.click(screen.getByRole('button', { name: 'Enviar 3 respuestas' }))
    expect(f.enviar).toHaveBeenCalledWith('cocina', 'e1')
    expect(await screen.findByTestId('encuesta-enviada')).toBeTruthy()
    expect(localStorage.getItem('inv.encuesta.ubicacion:local-ficticio:cocina')).toBeNull()
  })

  it('retomar a mitad: con el borrador de la base y el del aparato, abre en el primero sin responder', async () => {
    const f = fuente({ ...ENC, borrador: [{ productoId: 'p1', respuesta: { tipo: 'no_se' }, empleadoId: 'e1' }] })
    guardarEstadoLocal('local-ficticio', 'cocina', { empleadoId: 'e1', respuestas: { p2: { tipo: 'no_se_usa' } }, sinSubir: ['p2'] })
    render(<EncuestaUbicacion fuente={f} area="cocina" onSalir={() => {}} />)
    expect((await screen.findByTestId('producto-nombre')).textContent).toBe('Alga ficticia')
    expect(screen.getByTestId('avance').textContent).toBe('3 de 3')
    expect(screen.getByTestId('sin-subir').textContent).toMatch(/^1 respuesta guardada/)
  })

  it('sin señal: sigue, guarda en el aparato y antes de «Enviar» sube lo que faltaba', async () => {
    const f = fuente(); const u = userEvent.setup()
    f.responder.mockResolvedValueOnce({ ok: false, error: 'Sin señal', red: true })
    render(<EncuestaUbicacion fuente={f} area="cocina" onSalir={() => {}} />)
    await u.click(await screen.findByRole('button', { name: 'Ana F.' }))
    await u.click(screen.getByRole('button', { name: 'No sé' }))
    expect(await screen.findByText(/quedó guardada en este aparato/)).toBeTruthy()
    expect(JSON.parse(localStorage.getItem('inv.encuesta.ubicacion:local-ficticio:cocina')!).sinSubir).toEqual(['p1'])
    await u.click(screen.getByRole('button', { name: 'Ver resumen' }))
    await u.click(await screen.findByRole('button', { name: 'Enviar 1 respuesta' }))
    await waitFor(() => expect(f.enviar).toHaveBeenCalled())
    expect(f.responder).toHaveBeenCalledTimes(2)
    expect(f.responder.mock.calls[1]).toEqual(['cocina', 'p1', 'e1', { tipo: 'no_se' }])
  })

  it('un producto que ubicaron mientras tanto sale de la lista', async () => {
    const f = fuente(); const u = userEvent.setup()
    f.responder.mockResolvedValueOnce({ ok: true, data: { ok: false, yaNoEsta: true } })
    render(<EncuestaUbicacion fuente={f} area="cocina" onSalir={() => {}} />)
    await u.click(await screen.findByRole('button', { name: 'Ana F.' }))
    await u.click(screen.getByRole('button', { name: 'No sé' }))
    expect(await screen.findByText(/ya tiene lugar: lo sacamos de la lista/)).toBeTruthy()
    expect(screen.getByTestId('avance').textContent).toBe('1 de 2')
    expect(screen.getByTestId('producto-nombre').textContent).toBe('Salsa ficticia')
  })

  it('un rechazo de la base no avanza y lo muestra', async () => {
    const f = fuente(); const u = userEvent.setup()
    f.responder.mockResolvedValueOnce({ ok: false, error: 'Algún lugar no es de cocina en este local.', code: '22023' })
    render(<EncuestaUbicacion fuente={f} area="cocina" onSalir={() => {}} />)
    await u.click(await screen.findByRole('button', { name: 'Ana F.' }))
    await u.click(screen.getByRole('button', { name: 'No sé' }))
    expect(await screen.findByText(/Algún lugar no es de cocina/)).toBeTruthy()
    expect(screen.getByTestId('avance').textContent).toBe('1 de 3')
  })

  it('presentación: un producto configurado pregunta «¿En qué presentación lo guardan?» después de los lugares', async () => {
    const enc: Encuesta = { ...ENC, productos: [{ ...ENC.productos[0], presentaciones: ['Paquete 5 kg', 'Pieza 10 kg', 'Suelto, por kg'] }, ENC.productos[1]] }
    const f = fuente(enc); const u = userEvent.setup()
    render(<EncuestaUbicacion fuente={f} area="cocina" onSalir={() => {}} />)
    await u.click(await screen.findByRole('button', { name: 'Ana F.' }))
    expect(screen.queryByTestId('presentaciones')).toBeNull()
    await u.click(screen.getByRole('button', { name: 'Cocina' }))
    await u.click(screen.getByLabelText('Cámara'))
    expect(screen.getByText('¿En qué presentación lo guardan?')).toBeTruthy()
    const aceptar = () => screen.getByRole('button', { name: 'Aceptar' }) as HTMLButtonElement
    expect(aceptar().disabled).toBe(true)                // falta la presentación
    await u.click(screen.getByLabelText('Pieza 10 kg'))
    expect(aceptar().disabled).toBe(false)
    // «Otra: ___» sin texto no deja aceptar; con texto, sí
    await u.click(screen.getByLabelText('Otra presentación'))
    expect(aceptar().disabled).toBe(true)
    await u.type(screen.getByLabelText('Otra presentación'), 'Bolsa ficticia')
    await u.click(aceptar())
    expect(f.responder).toHaveBeenLastCalledWith('cocina', 'p1', 'e1',
      { tipo: 'lugar', area: 'cocina', lugares: ['LC'], presentacion: { texto: 'Bolsa ficticia', otra: true } })
    // el que no está configurado no pregunta
    await u.click(await screen.findByRole('button', { name: 'Cocina' }))
    await u.click(screen.getByLabelText('Cámara'))
    expect(screen.queryByTestId('presentaciones')).toBeNull()
    await u.click(screen.getByRole('button', { name: 'Aceptar' }))
    expect(f.responder).toHaveBeenLastCalledWith('cocina', 'p2', 'e1', { tipo: 'lugar', area: 'cocina', lugares: ['LC'] })
    expect(await screen.findByText('Cocina · Cámara · Bolsa ficticia')).toBeTruthy()
  })
})
