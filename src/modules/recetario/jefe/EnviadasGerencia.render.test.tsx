// @vitest-environment happy-dom
// Recetario → «Recetas» → filtro «Con el jefe» (antes, la pestaña «Enviadas por los jefes»): gerencia ve de dónde vino cada revisión («desde la tablet», G-037 #437) y
// el aviso si figura como quien la revisó. Datos ficticios.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'

const A = vi.hoisted(() => ({ propuestasGerencia: vi.fn(), miNombreEmpleado: vi.fn(), jefeFichas: vi.fn(), jefeGuardar: vi.fn(), jefeEnviar: vi.fn() }))
vi.mock('../../../shared/api/recetarioPreguntas', () => ({ jefePreguntas: vi.fn(), jefeResponder: vi.fn() }))
vi.mock('../../../shared/api/recetarioJefe', () => A)
vi.mock('../../../shared/api/invConteo', () => ({ misLocales: vi.fn(async () => ({ ok: true, data: [{ id: 'otro-ficticio', nombre: 'Otro' }, { id: 'local-ficticio', nombre: 'Local' }] })) }))
import { EnviadasGerencia } from './RevisarSesion'

const P = (x: object) => ({ id: 'p1', receta: 'Plato A', area: 'cocina', ventaPct: 4.2, estado: 'enviada', accion: 'asi_lo_hacemos', quien: 'Ana P.', aparato: null, enviadoEn: '2026-12-21T16:00:00Z', ...x })
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('«Con el jefe»', () => {
  it('lo mandado y lo que tiene el jefe van por separado; lo publicado y lo descartado no entran; una venta sin dato no dice 0 %', async () => {
    A.miNombreEmpleado.mockResolvedValue(null)
    A.propuestasGerencia.mockImplementation(async (l: string) => ({ ok: true, data: l === 'local-ficticio'
      ? [P({}), P({ id: 'p2', receta: 'Plato B', estado: 'devuelta', ventaPct: 0 }), P({ id: 'p3', receta: 'Plato C', estado: 'abierta' }), P({ id: 'p4', receta: 'Plato D', estado: 'publicada' }), P({ id: 'p5', receta: 'Plato E', estado: 'descartada' })] : [] }))
    render(<EnviadasGerencia perfil="u1" rol="manager" />)
    expect((await screen.findAllByTestId('enviada')).map(x => x.querySelector('b')!.textContent)).toEqual(['Plato A'])
    expect(screen.getAllByTestId('con-el-jefe').map(x => x.textContent)).toEqual(['Plato BSe le devolvió para corregir', 'Plato C4,2 % de la ventaLa empezó y todavía no la mandó'])
    expect(A.propuestasGerencia).toHaveBeenCalledWith('local-ficticio', 'todas')
    expect(document.body.textContent).toMatch(/esperan publicarse \(1\)/); expect(document.body.textContent).toMatch(/Las tiene el jefe \(2\)/)
  })
  it('marca «Desde la tablet «…»» o «Desde su usuario»', async () => {
    A.miNombreEmpleado.mockResolvedValue('Beto R.')
    A.propuestasGerencia.mockImplementation(async (l: string) => ({ ok: true, data: l === 'local-ficticio' ? [P({ aparato: 'Tablet de cocina' }), P({ id: 'p2', receta: 'Plato B', aparato: null })] : [] }))
    render(<EnviadasGerencia perfil="u1" rol="contador" />)
    const proc = (await screen.findAllByTestId('procedencia')).map(e => e.textContent)
    expect(proc).toEqual(['Desde la tablet «Tablet de cocina»', 'Desde su usuario'])
    expect(screen.queryByTestId('aviso-mismo')).toBeNull()
    // con dos locales, abre en el que tiene algo enviado (nunca un local fijo)
    expect((screen.getByRole('combobox', { name: 'Local' }) as HTMLSelectElement).value).toBe('local-ficticio')
  })
  it('si quien mira figura como quien la revisó en la tablet, el aviso lo dice', async () => {
    A.miNombreEmpleado.mockResolvedValue('Ana P.')
    A.propuestasGerencia.mockResolvedValue({ ok: true, data: [P({ aparato: 'Tablet de cocina' })] })
    render(<EnviadasGerencia perfil="u1" rol="contador" />)
    expect((await screen.findByTestId('aviso-mismo')).textContent).toMatch(/en la tablet.*quien revisa no publica/)
  })
  it('al dueño no le pide que la publique otro: publica también lo que revisó él (299)', async () => {
    A.miNombreEmpleado.mockResolvedValue('Ana P.')
    A.propuestasGerencia.mockResolvedValue({ ok: true, data: [P({ aparato: 'Tablet de cocina' })] })
    render(<EnviadasGerencia perfil="u1" rol="owner" />)
    expect((await screen.findByTestId('procedencia')).textContent).toBe('Desde la tablet «Tablet de cocina»')
    await waitFor(() => expect(A.miNombreEmpleado).toHaveBeenCalled())
    await act(async () => {})
    expect(screen.queryByTestId('aviso-mismo')).toBeNull()
  })
})
