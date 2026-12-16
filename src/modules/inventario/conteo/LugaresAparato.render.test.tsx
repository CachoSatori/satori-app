// @vitest-environment happy-dom
// «Lugares y orden» en Satori Conteo (270) · pantalla. La base decide (jefe, área, local, conteo abierto); la pantalla
// muestra lo que manda, explica los frenos y llama a la función justa con la lista entera. Datos e ids ficticios.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import LugaresAparato, { type FuenteLugares } from './LugaresAparato'
import type { LugaresAparato as Lugares } from './lugaresLogica'

const DATOS: Lugares = {
  local: 'local-ficticio', area: 'barra',
  lugares: [
    { id: 'L1', nombre: 'Estante ficticio', orden: 1, conteoAbierto: false, productos: [
      { id: 'p1', nombre: 'Ron ficticio', unidad: 'botella', contado: false },
      { id: 'p2', nombre: 'Gin ficticio', unidad: 'botella', contado: false },
      { id: 'p3', nombre: 'Vodka ficticio', unidad: 'botella', contado: true }] },
    { id: 'L2', nombre: 'Heladera ficticia', orden: 2, conteoAbierto: false, productos: [] },
    { id: 'L3', nombre: 'Bodega ficticia', orden: 3, conteoAbierto: true, productos: [] },
  ],
}

function fuente(over: Partial<FuenteLugares> = {}, aMedias: string[] = []) {
  const f = {
    empleados: vi.fn<FuenteLugares['empleados']>(async () => ({ ok: true, data: [{ id: 'e1', nombre: 'Jefa F.' }, { id: 'e2', nombre: 'Otro F.' }] })),
    leer: vi.fn<FuenteLugares['leer']>(async () => ({ ok: true, data: DATOS })),
    guardar: vi.fn<FuenteLugares['guardar']>(async () => ({ ok: true, data: 'L9' })),
    ordenarLugares: vi.fn<FuenteLugares['ordenarLugares']>(async () => ({ ok: true, data: 2 })),
    baja: vi.fn<FuenteLugares['baja']>(async () => ({ ok: true, data: true })),
    ordenarProductos: vi.fn<FuenteLugares['ordenarProductos']>(async () => ({ ok: true, data: true })),
    sacar: vi.fn<FuenteLugares['sacar']>(async () => ({ ok: true, data: { yaEstaba: false } })),
    aMedias: vi.fn(() => new Set(aMedias)),
    ...over,
  }
  return f
}

async function entrar(f: ReturnType<typeof fuente>, nombre = 'Jefa F.') {
  const u = userEvent.setup()
  render(<LugaresAparato fuente={f} areas={['barra']} areaInicial={null} onSalir={() => {}} />)
  await u.click(await screen.findByRole('button', { name: nombre }))
  return u
}

afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('LugaresAparato', () => {
  it('el que no es jefe: el texto de la base y «Elegir otro nombre»; nada más se puede tocar', async () => {
    const f = fuente({ leer: vi.fn(async () => ({ ok: false as const, code: '42501', error: 'Solo el jefe de Barra puede cambiar los lugares.' })) })
    const u = await entrar(f, 'Otro F.')
    expect(await screen.findByText('Solo el jefe de Barra puede cambiar los lugares.')).toBeTruthy()
    expect(screen.getByTestId('lugares-no-jefe')).toBeTruthy()
    expect(f.leer).toHaveBeenCalledWith('barra', 'e2')
    expect(screen.queryByRole('button', { name: 'Crear' })).toBeNull()
    await u.click(screen.getByRole('button', { name: 'Elegir otro nombre' }))
    expect(await screen.findByText('¿Quién sos?')).toBeTruthy()
  })

  it('ordenar lugares con ▼ manda la lista ENTERA en el orden nuevo', async () => {
    const f = fuente()
    const u = await entrar(f)
    await u.click(await screen.findByRole('button', { name: 'Bajar Estante ficticio' }))
    await waitFor(() => expect(f.ordenarLugares).toHaveBeenCalledWith('barra', 'e1', ['L2', 'L1', 'L3']))
    expect(await screen.findByText('Orden guardado.')).toBeTruthy()
    expect(f.leer).toHaveBeenCalledTimes(2)   // vuelve a leer lo guardado
  })

  it('crear y renombrar', async () => {
    const f = fuente()
    const u = await entrar(f)
    await u.type(await screen.findByLabelText('Lugar nuevo en Barra'), '  Freezer ficticio ')
    await u.click(screen.getByRole('button', { name: 'Crear' }))
    expect(f.guardar).toHaveBeenCalledWith('barra', 'e1', null, 'Freezer ficticio')
    expect(await screen.findByText('Lugar «Freezer ficticio» creado, al final de la lista.')).toBeTruthy()
    const fila = screen.getByRole('button', { name: 'Heladera ficticia' }).closest('li')!
    await u.click(within(fila).getByRole('button', { name: 'Renombrar' }))
    const input = within(fila).getByLabelText('Nombre del lugar')
    await u.clear(input); await u.type(input, 'Heladera chica')
    await u.click(within(fila).getByRole('button', { name: 'Guardar' }))
    expect(f.guardar).toHaveBeenLastCalledWith('barra', 'e1', 'L2', 'Heladera chica')
  })

  it('baja: con productos, explica y no llama; vacío, pide confirmación; con conteo abierto, explica', async () => {
    const f = fuente()
    const u = await entrar(f)
    const fila1 = (await screen.findByRole('button', { name: 'Estante ficticio' })).closest('li')!
    await u.click(within(fila1).getByRole('button', { name: 'Dar de baja' }))
    expect(within(fila1).getByText('Primero pasá a otro lugar o sacá sus 3 productos.')).toBeTruthy()
    expect(within(fila1).queryByRole('button', { name: 'Sí, dar de baja' })).toBeNull()
    await u.click(within(fila1).getByRole('button', { name: 'Entendido' }))
    const fila3 = screen.getByRole('button', { name: 'Bodega ficticia' }).closest('li')!
    await u.click(within(fila3).getByRole('button', { name: 'Dar de baja' }))
    expect(within(fila3).getByText(/conteo sin aprobar/)).toBeTruthy()
    expect(within(fila3).queryByRole('button', { name: 'Sí, dar de baja' })).toBeNull()
    const fila2 = screen.getByRole('button', { name: 'Heladera ficticia' }).closest('li')!
    await u.click(within(fila2).getByRole('button', { name: 'Dar de baja' }))
    expect(within(fila2).getByText('Ya no va a aparecer al contar. Lo contado antes no se borra.')).toBeTruthy()
    await u.click(within(fila2).getByRole('button', { name: 'Sí, dar de baja' }))
    expect(f.baja).toHaveBeenCalledWith('barra', 'e1', 'L2')
    expect(await screen.findByText('«Heladera ficticia» se dio de baja.')).toBeTruthy()
  })

  it('en un lugar: ordenar con ▲, pasar a otro lugar y sacar (con confirmación); lo «contado» no se mueve', async () => {
    const f = fuente()
    const u = await entrar(f)
    await u.click(await screen.findByRole('button', { name: 'Abrir Estante ficticio' }))
    expect(await screen.findByTestId('lugar-abierto')).toBeTruthy()
    await u.click(screen.getByRole('button', { name: 'Subir Gin ficticio' }))
    await waitFor(() => expect(f.ordenarProductos).toHaveBeenCalledWith('barra', 'e1', 'L1', ['p2', 'p1', 'p3']))
    // contado en el conteo abierto: «Pasar a…» y «Sacar» trabados
    expect((screen.getByRole('button', { name: 'Pasar Vodka ficticio a otro lugar' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Sacar Vodka ficticio' }) as HTMLButtonElement).disabled).toBe(true)
    // pasar a otro lugar: solo los OTROS lugares del área
    await u.click(await screen.findByRole('button', { name: 'Pasar Ron ficticio a otro lugar' }))
    const mover = screen.getByTestId('mover')
    expect(within(mover).queryByRole('button', { name: 'Estante ficticio' })).toBeNull()
    await u.click(within(mover).getByRole('button', { name: 'Heladera ficticia' }))
    expect(f.sacar).toHaveBeenCalledWith('barra', 'e1', 'L1', 'p1', 'L2')
    expect(await screen.findByText('«Ron ficticio» pasó a «Heladera ficticia» (al final).')).toBeTruthy()
    // sacar: confirma antes
    await u.click(screen.getByRole('button', { name: 'Sacar Gin ficticio' }))
    expect(f.sacar).toHaveBeenCalledTimes(1)
    await u.click(within(screen.getByTestId('sacar')).getByRole('button', { name: 'Sí, sacar' }))
    expect(f.sacar).toHaveBeenLastCalledWith('barra', 'e1', 'L1', 'p2', null)
  })

  it('conteo a medias EN ESTA TABLET: se puede ordenar, pero no pasar ni sacar', async () => {
    const f = fuente({}, ['L1'])
    const u = await entrar(f)
    await u.click(await screen.findByRole('button', { name: 'Abrir Estante ficticio' }))
    expect(await screen.findByText('Hay un conteo sin enviar de este lugar en esta tablet.')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Pasar Ron ficticio a otro lugar' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Sacar Ron ficticio' }) as HTMLButtonElement).disabled).toBe(true)
    await u.click(screen.getByRole('button', { name: 'Bajar Ron ficticio' }))
    await waitFor(() => expect(f.ordenarProductos).toHaveBeenCalledWith('barra', 'e1', 'L1', ['p2', 'p1', 'p3']))
  })

  it('si la base rechaza (p. ej. lo contaron recién), muestra su texto y vuelve a leer', async () => {
    const f = fuente({ sacar: vi.fn(async () => ({ ok: false as const, code: 'P0001', error: '«Ron ficticio» ya se contó en «Estante ficticio» y ese conteo sigue abierto.' })) })
    const u = await entrar(f)
    await u.click(await screen.findByRole('button', { name: 'Abrir Estante ficticio' }))
    await u.click(await screen.findByRole('button', { name: 'Sacar Ron ficticio' }))
    await u.click(within(screen.getByTestId('sacar')).getByRole('button', { name: 'Sí, sacar' }))
    expect(await screen.findByText(/ya se contó/)).toBeTruthy()
    await waitFor(() => expect(f.leer).toHaveBeenCalledTimes(2))
  })

  it('aparato de dos áreas: primero elige el área', async () => {
    const f = fuente()
    const u = userEvent.setup()
    render(<LugaresAparato fuente={f} areas={['barra', 'cocina']} areaInicial={null} onSalir={() => {}} />)
    await u.click(screen.getByRole('button', { name: 'Cocina' }))
    await u.click(await screen.findByRole('button', { name: 'Jefa F.' }))
    expect(f.empleados).toHaveBeenCalledWith('cocina')
    await waitFor(() => expect(f.leer).toHaveBeenCalledWith('cocina', 'e1'))
  })
})
