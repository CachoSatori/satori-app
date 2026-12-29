// @vitest-environment happy-dom
// Recetario → «Pendientes» · los renglones del jefe con usuario: los mismos que en su tablet. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { PuestoJefe } from './puestosJefe'

const H = vi.hoisted(() => ({ fichas: vi.fn(), contar: vi.fn(), lista: vi.fn() }))
vi.mock('../../../shared/api/recetarioJefe', () => ({ jefeFichas: (...a: unknown[]) => H.fichas(...a), jefeGuardar: vi.fn(), jefeEnviar: vi.fn() }))
vi.mock('../../../shared/api/recetarioPreguntas', () => ({ jefePreguntas: vi.fn(), jefeResponder: vi.fn() }))
vi.mock('../ingredientes/preguntasLogica', () => ({ contarPreguntas: (f: { local: string }, a: string) => H.contar(f.local, a) }))
vi.mock('./almacenJefe', () => ({ leerLista: () => H.lista(), revsGuardadas: () => new Map() }))
vi.mock('./revisionLocal', () => ({ cuantasQuedan: (f: unknown[]) => f.length }))
import RenglonesJefe from './RenglonesJefe'

const COCINA: PuestoJefe = { local: 'l1', nombreLocal: 'Local Uno', area: 'cocina' }, BARRA: PuestoJefe = { local: 'l2', nombreLocal: 'Local Dos', area: 'barra' }
const n = (k: number) => ({ ok: true, data: { fichas: Array.from({ length: k }, () => ({})) } })
const onAbrir = vi.fn()
const abrir = async (puestos: PuestoJefe[]) => { render(<RenglonesJefe puestos={puestos} usuario="u" onAbrir={onAbrir} />); await act(async () => {}) }
const texto = (id: string) => screen.queryByTestId(id)?.textContent ?? null
beforeEach(() => { onAbrir.mockReset(); H.lista.mockReset().mockReturnValue(null); H.fichas.mockReset().mockResolvedValue(n(7)); H.contar.mockReset().mockResolvedValue({ ok: true, data: 2 }) })
afterEach(cleanup)

describe('lo tuyo como jefe', () => {
  it('sin ser jefe no hay nada y no se lee nada', async () => { await abrir([]); expect(screen.queryByTestId('renglones-jefe')).toBeNull(); expect(H.fichas).not.toHaveBeenCalled() })
  it('cuenta y abre cada renglón en su puesto', async () => {
    await abrir([COCINA])
    expect(H.fichas).toHaveBeenCalledWith({ credencial: null, local: 'l1' }, 'cocina', null)
    expect(texto('jefe-revisar-l1:cocina')).toContain('Recetas por revisar · CocinaQuedan 7'); expect(texto('jefe-preguntas-l1:cocina')).toContain('Quedan 2')
    fireEvent.click(screen.getByRole('button', { name: /Abrir: Recetas/ })); fireEvent.click(screen.getByRole('button', { name: /Abrir: Preguntas/ }))
    expect(onAbrir.mock.calls).toEqual([[COCINA, false], [COCINA, true]])
  })
  it('con puestos en dos locales dice cuál es cuál; sin preguntas, el renglón queda y lo dice (si se fuera, movería la lista)', async () => {
    H.contar.mockResolvedValue({ ok: true, data: 0 }); await abrir([COCINA, BARRA])
    expect(texto('jefe-revisar-l1:cocina')).toContain('Cocina · Local Uno'); expect(texto('jefe-revisar-l2:barra')).toContain('Barra · Local Dos'); expect(texto('jefe-preguntas-l1:cocina')).toContain('No queda ninguna')
  })
  it('los renglones están desde el primer momento, contando: al llegar la cuenta no aparece ninguno nuevo', async () => {
    render(<RenglonesJefe puestos={[COCINA]} usuario="u" onAbrir={onAbrir} />)
    expect(screen.getAllByText('Contando…')).toHaveLength(2); const antes = screen.getAllByRole('listitem').length
    await act(async () => {}); expect(screen.getAllByRole('listitem')).toHaveLength(antes); expect(screen.queryByText('Contando…')).toBeNull()
  })
  it('lo que no se pudo leer dice «Sin comprobar», nunca que no queda ninguna, y se abre igual', async () => {
    H.fichas.mockResolvedValue({ ok: false, red: false, error: 'x' }); H.contar.mockResolvedValue({ ok: false }); await abrir([COCINA])
    for (const id of ['jefe-revisar-l1:cocina', 'jefe-preguntas-l1:cocina']) { expect(texto(id)).toContain('Sin comprobar'); expect(texto(id)).not.toMatch(/No queda/) }
    expect(screen.getAllByRole('button')).toHaveLength(2)
  })
  it('sin señal cuenta lo que quedó guardado en el aparato', async () => {
    H.fichas.mockResolvedValue({ ok: false, red: true, error: 'x' }); H.lista.mockReturnValue({ datos: { fichas: [{}, {}, {}] } }); await abrir([COCINA])
    expect(texto('jefe-revisar-l1:cocina')).toContain('Quedan 3')
  })
})
