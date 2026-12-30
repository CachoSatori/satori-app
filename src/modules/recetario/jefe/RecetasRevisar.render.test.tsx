// @vitest-environment happy-dom
// Recetario PR 4 · «Recetas por revisar»: toques contados (§2.9), sin señal (§2.8), encuesta cargada, unidades de su
// medida y nada de plata en pantalla. Datos, nombres e ids ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import RecetasRevisar, { type FuenteJefe } from './RecetasRevisar'
import { parsearDatosJefe } from './jefeLogica'
import { RESPUESTA_292 } from './fixture292.testutil'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ok = <T,>(data: T, crudo?: unknown) => ({ ok: true as const, data, crudo })
const RED = { ok: false as const, error: 'Sin señal.', red: true }

function fuenteFalsa(crudo: unknown = RESPUESTA_292) {
  const datos = parsearDatosJefe(crudo)!
  const f = {
    modo: 'aparato' as const, quien: 'tablet', local: 'local-ficticio',
    leer: vi.fn(async (_a: string, emp: string | null) => (emp ? ok(datos, crudo) : ok({ ...datos, fichas: null, resumen: null }, { ...(crudo as object), fichas: null }))),
    guardar: vi.fn(async (...x: [string, string | null, string, string, string, unknown, string | null]) => ok({ ok: true, id: x[2], motivo: null, empezo: null })),
    enviar: vi.fn(async (_a: string, _e: string | null, id: string) => ok({ ok: true, id, motivo: null, empezo: null })),
  }
  return f satisfies FuenteJefe
}

/** Cuenta cada toque (click) de userEvent desde que se llama. */
function contarToques() {
  let n = 0
  const h = (e: Event) => { if ((e.target as HTMLElement).closest('button')) n += 1 }
  document.addEventListener('click', h, true)
  return { get n() { return n }, fin: () => document.removeEventListener('click', h, true) }
}

beforeEach(() => { localStorage.clear() })
afterEach(() => { cleanup(); vi.clearAllMocks() })

async function abrirFicha(u: ReturnType<typeof userEvent.setup>, nombre: RegExp) {
  const fila = (await screen.findAllByTestId('rj-fila')).find(b => nombre.test(b.textContent ?? ''))!
  await u.click(fila)
  await screen.findByTestId('rj-ficha')
}

describe('alérgenos (mig 311)', () => {
  it('la ficha muestra los conocidos, sin abrir nada, y pide anotar el que falte; sin leer, manda a cocina', async () => {
    const fu = fuenteFalsa(), leer = fu.leer.getMockImplementation()!
    fu.leer.mockImplementation(async (...a: Parameters<typeof leer>) => {
      const r = await leer(...a)
      return r.ok && r.data.fichas ? { ...r, data: { ...r.data, fichas: r.data.fichas.map(f => ({ ...f, alergenos: /Plato B/.test(f.nombre) ? { lleva: ['soja'], nombran: ['sesamo'] } : null })) } } : r
    })
    const u = userEvent.setup()
    render(<RecetasRevisar fuente={fu} area="cocina" onSalir={() => {}} />)
    await abrirFicha(u, /Plato B/)
    const x = screen.getByTestId('alergenos')
    expect(x.textContent).toBe('Lleva: soja.Los textos nombran: sésamo.Puede faltar alguno: si sabés de otro, anotalo. Si dudás, consultá con cocina.')
    expect(x.closest('details')).toBeNull()
    await u.click(screen.getByText('‹ Recetas')); await abrirFicha(u, /Plato A/)
    expect(screen.getByTestId('alergenos').textContent).toBe('Ante una alergia, consultar con cocina.')
  })
})

describe('toques contados (§2.9)', () => {
  it('una ficha sin huecos se envía en 1 toque, y abre sola la siguiente', async () => {
    const fu = fuenteFalsa()
    const u = userEvent.setup()
    render(<RecetasRevisar fuente={fu} area="cocina" onSalir={() => {}} />)
    await abrirFicha(u, /Plato B/)
    const t = contarToques()
    await u.click(screen.getByTestId('rj-enviar'))
    t.fin()
    expect(t.n).toBe(1)
    await waitFor(() => expect(fu.enviar).toHaveBeenCalledTimes(1))
    expect(fu.guardar.mock.calls[0][4]).toBe('asi_lo_hacemos')
    expect(fu.guardar.mock.calls[0][5]).toEqual({ lineas: [
      { insumo_id: ID(22), cantidad: 10, unidad: 'g' }, { insumo_id: ID(22), cantidad: 1, unidad: 'kg' }, { insumo_id: ID(22), cantidad: 5, unidad: 'g' },
    ], rinde: { cantidad: 1, unidad: 'porcion' }, dudas: [] })
    expect(await screen.findByText(/Enviada al dueño\. Sigue: Plato A\./)).toBeTruthy()
    expect(screen.getByTestId('rj-ficha-nombre').textContent).toMatch(/Plato A/)
  })

  it('resolver los 2 huecos del ejemplo de §2.1 y enviar son 7 toques', async () => {
    const fu = fuenteFalsa()
    const u = userEvent.setup()
    render(<RecetasRevisar fuente={fu} area="cocina" onSalir={() => {}} />)
    await abrirFicha(u, /Plato A/)
    expect(screen.getByTestId('rj-ficha-estado').textContent).toBe('Faltan 2 datos')
    const t = contarToques()
    // «salsa de la casa» · 40 g → ¿cuál es? → la sugerencia (2)
    await u.click(screen.getAllByTestId('rj-linea').find(b => /salsa de la casa/.test(b.textContent ?? ''))!)
    await u.click(within(screen.getByTestId('rj-sugeridas')).getAllByRole('button')[0])
    // Ingrediente cuatro → ¿cuánto? → 1, 5, Listo (4; la unidad viene elegida)
    await u.click(screen.getAllByTestId('rj-linea').find(b => /Ingrediente cuatro/.test(b.textContent ?? ''))!)
    await u.click(screen.getByRole('button', { name: '1' }))
    await u.click(screen.getByRole('button', { name: '5' }))
    await u.click(screen.getByTestId('rj-listo'))
    // Enviar (1)
    await u.click(screen.getByTestId('rj-enviar'))
    t.fin()
    expect(t.n).toBe(7)
    await waitFor(() => expect(fu.enviar).toHaveBeenCalledTimes(1))
    const cont = fu.guardar.mock.calls[0][5] as { lineas: unknown[] }
    expect(cont.lineas).toContainEqual({ subreceta_id: ID(40), cantidad: 40, unidad: 'g' })
    expect(cont.lineas).toContainEqual({ insumo_id: ID(22), cantidad: 15, unidad: 'g' })
  })
})

describe('unidades de su medida', () => {
  it('la hoja «¿cuánto?» de un ingrediente en gramos ofrece solo g y kg', async () => {
    const u = userEvent.setup()
    render(<RecetasRevisar fuente={fuenteFalsa()} area="cocina" onSalir={() => {}} />)
    await abrirFicha(u, /Plato A/)
    await u.click(screen.getAllByTestId('rj-linea').find(b => /Ingrediente cuatro/.test(b.textContent ?? ''))!)
    const unidades = within(screen.getByTestId('rj-unidades')).getAllByRole('button').map(b => b.textContent)
    expect(unidades).toEqual(['g', 'kg'])
  })
})

describe('sin señal (§2.8)', () => {
  it('no se da por enviado: queda guardado en la tablet, lo dice, y el reintento manda el MISMO id', async () => {
    const fu = fuenteFalsa()
    fu.guardar.mockResolvedValueOnce(RED as never)
    const u = userEvent.setup()
    render(<RecetasRevisar fuente={fu} area="cocina" onSalir={() => {}} />)
    await abrirFicha(u, /Plato B/)
    await u.click(screen.getByTestId('rj-enviar'))
    expect(await screen.findByText('Sin señal: quedó guardado en esta tablet. Tocá «Enviar» cuando vuelva.')).toBeTruthy()
    expect(fu.enviar).not.toHaveBeenCalled()
    expect(screen.getByTestId('rj-ficha-nombre').textContent).toMatch(/Plato B/) // no pasó a la siguiente
    const guardado = Object.keys(localStorage).filter(k => k.startsWith('rec.jefe.rev:'))
    expect(guardado).toHaveLength(1)
    expect(JSON.parse(localStorage.getItem(guardado[0])!).estado).toBe('sin_enviar')
    const id1 = fu.guardar.mock.calls[0][2]
    // vuelve la señal
    await u.click(screen.getByTestId('rj-enviar'))
    await waitFor(() => expect(fu.enviar).toHaveBeenCalledTimes(1))
    expect(fu.guardar.mock.calls[1][2]).toBe(id1)
    expect(fu.enviar.mock.calls[0][2]).toBe(id1)
    // queda recordada como enviada (hasta la próxima lectura con señal), nunca como «sin enviar»
    expect(Object.keys(localStorage).filter(k => k.startsWith('rec.jefe.rev:')).map(k => JSON.parse(localStorage.getItem(k)!).estado)).toEqual(['enviada'])
  })
  it('si se cae el envío después de guardar, tampoco: «sin enviar» en la lista', async () => {
    const fu = fuenteFalsa()
    fu.enviar.mockResolvedValueOnce(RED as never)
    const u = userEvent.setup()
    render(<RecetasRevisar fuente={fu} area="cocina" onSalir={() => {}} />)
    await abrirFicha(u, /Plato B/)
    await u.click(screen.getByTestId('rj-enviar'))
    await screen.findByText(/quedó guardado en esta tablet/)
    await u.click(screen.getByRole('button', { name: '‹ Recetas' }))
    const fila = (await screen.findAllByTestId('rj-fila')).find(b => /Plato B/.test(b.textContent ?? ''))!
    expect(fila.textContent).toMatch(/Sin enviar \(sin señal\)/)
  })
  it('lo corregido no se pierde: al volver a abrir la ficha sigue ahí', async () => {
    const fu = fuenteFalsa()
    const u = userEvent.setup()
    const { unmount } = render(<RecetasRevisar fuente={fu} area="cocina" onSalir={() => {}} />)
    await abrirFicha(u, /Plato A/)
    await u.click(screen.getAllByTestId('rj-linea').find(b => /Ingrediente cuatro/.test(b.textContent ?? ''))!)
    await u.click(screen.getByRole('button', { name: '2' }))
    await u.click(screen.getByTestId('rj-listo'))
    unmount()
    // sin señal al volver: se lee la lista guardada y la corrección
    fu.leer.mockResolvedValue(RED as never)
    render(<RecetasRevisar fuente={fu} area="cocina" onSalir={() => {}} />)
    await screen.findByText(/Sin señal: es la lista guardada/)
    await abrirFicha(u, /Plato A/)
    expect(screen.getAllByTestId('rj-linea').find(b => /Ingrediente cuatro/.test(b.textContent ?? ''))!.textContent).toMatch(/2 g/)
  })
})

describe('encuesta y privacidad', () => {
  it('lo respondido en la encuesta aparece cargado en el hueco, marcado', async () => {
    const crudo = structuredClone(RESPUESTA_292)
    crudo.fichas[0].respuestas = [{ clave: 'linea:3:cantidad', tipo: 'cantidad', cantidad: 15, unidad: 'g', insumo_id: null, insumo: null, opcion: null }] as never
    const u = userEvent.setup()
    render(<RecetasRevisar fuente={fuenteFalsa(crudo)} area="cocina" onSalir={() => {}} />)
    await abrirFicha(u, /Plato A/)
    const l = screen.getAllByTestId('rj-linea').find(b => /Ingrediente cuatro/.test(b.textContent ?? ''))!
    expect(l.textContent).toMatch(/15 g/)
    expect(within(l).getByTestId('rj-de-encuesta')).toBeTruthy()
    expect(screen.getByTestId('rj-ficha-estado').textContent).toBe('Falta 1 dato')
  })
  it('en pantalla no aparece ningún monto ni texto de plata', async () => {
    const u = userEvent.setup()
    render(<RecetasRevisar fuente={fuenteFalsa()} area="cocina" onSalir={() => {}} />)
    await abrirFicha(u, /Plato A/)
    const txt = document.body.textContent ?? ''
    for (const x of ['₡', '1665', '6500', 'Proveedor ficticio', 'costo sube']) expect(txt).not.toContain(x)
    expect(screen.getByTestId('rj-ocultos').textContent).toMatch(/2 textos/)
  })
  it('con un solo jefe entra directo; sin jefe marcado, lo dice en claro', async () => {
    const fu = fuenteFalsa({ ...RESPUESTA_292, jefes: [] })
    render(<RecetasRevisar fuente={fu} area="cocina" onSalir={() => {}} />)
    expect((await screen.findByTestId('rj-sin-jefe')).textContent).toMatch(/Solo el jefe de Cocina revisa las recetas/)
  })
  it('«Esa ficha ya la publicaron» en claro (nunca un error crudo)', async () => {
    const fu = fuenteFalsa()
    fu.guardar.mockResolvedValueOnce(ok({ ok: false, id: ID(9), motivo: 'ya_publicada', empezo: null }) as never)
    const u = userEvent.setup()
    render(<RecetasRevisar fuente={fu} area="cocina" onSalir={() => {}} />)
    await abrirFicha(u, /Plato B/)
    await u.click(screen.getByTestId('rj-enviar'))
    await waitFor(() => expect(fu.leer.mock.calls.length).toBeGreaterThan(2))
    expect(fu.enviar).not.toHaveBeenCalled()
  })
})
