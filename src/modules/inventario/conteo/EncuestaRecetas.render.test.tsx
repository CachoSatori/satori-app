// @vitest-environment happy-dom
// «Recetas · lo que falta» (280) · pantalla del aparato: quién, una pregunta por pantalla, contador «faltan N · destraba
// X %», cantidad + unidad, insumo con buscador, opción, «No sé», «Saltar», «Volver» y reintento sin señal con el MISMO
// id de envío. Nunca muestra plata. Datos e ids ficticios.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import EncuestaRecetas, { type FuenteRecetas } from './EncuestaRecetas'
import type { EncuestaRecetas as Encuesta } from '../../recetario/encuesta/encuestaRecetasLogica'

const ENC: Encuesta = {
  local: 'local-ficticio', area: 'barra', activa: true, faltan: 3, destrabaPct: 22.5,
  preguntas: [
    { id: 'q1', receta: 'Trago ficticio', recetaTipo: 'plato', tipo: 'cantidad', texto: '¿Cuánto lleva?', contexto: 'Pepino · línea en oz',
      opciones: [], admite: ['cantidad', 'no_lleva', 'no_se'], unidadFamilia: 'ud', estado: 'pendiente', ventaPct: 20 },
    { id: 'q2', receta: 'Trago ficticio', recetaTipo: 'plato', tipo: 'insumo', texto: '¿Qué insumo es?', contexto: 'Agua ficticia',
      opciones: [], admite: ['insumo', 'no_lleva', 'no_se'], unidadFamilia: null, estado: 'pendiente', ventaPct: 20 },
    { id: 'q3', receta: 'Almíbar ficticio', recetaTipo: 'preparacion', tipo: 'sin_ficha', texto: 'Esta preparación no está escrita. ¿Cómo es?',
      contexto: 'Almíbar', opciones: [{ v: 'se_compra', t: 'Se compra hecha (es un insumo)' }], admite: ['opcion', 'no_lleva', 'no_se'],
      unidadFamilia: null, estado: 'pendiente', ventaPct: 2.5 },
  ],
  jefes: [{ id: 'e1', nombre: 'Ana F.' }, { id: 'e2', nombre: 'Beto F.' }],
  insumos: [{ id: 'i1', nombre: 'Agua filtrada ficticia', unidadBase: 'ml' }, { id: 'i2', nombre: 'Limón ficticio', unidadBase: 'ud' }],
}

function fuente(enc: Encuesta = ENC) {
  return {
    abrir: vi.fn<FuenteRecetas['abrir']>(async () => ({ ok: true, data: enc })),
    responder: vi.fn<FuenteRecetas['responder']>(async () => ({ ok: true, data: { ok: true, yaNoEsta: false, repetida: false } })),
    saltar: vi.fn<FuenteRecetas['saltar']>(async () => ({ ok: true, data: true })),
  }
}
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('EncuestaRecetas', () => {
  it('flujo: quién, contador, cantidad en la unidad del insumo, insumo con buscador, opción y final', async () => {
    const f = fuente(); const u = userEvent.setup()
    render(<EncuestaRecetas fuente={f} area="barra" onSalir={vi.fn()} />)
    await u.click(await screen.findByRole('button', { name: 'Ana F.' }))
    expect(screen.getByTestId('contador').textContent).toBe('Faltan 3 · destraba 22,5 % de la venta')
    expect(screen.getByTestId('avance').textContent).toBe('1 de 3')
    expect(screen.getByTestId('receta-nombre').textContent).toBe('Trago ficticio')
    expect(screen.getByTestId('pregunta-contexto').textContent).toBe('En la ficha dice: Pepino · línea en oz')
    expect(screen.getByText('Plato · 20 % de la venta')).toBeTruthy()
    // insumo en ud: solo unidades de esa familia
    expect(screen.queryByRole('button', { name: 'ml' })).toBeNull()
    const aceptar = screen.getByRole('button', { name: 'Aceptar' }) as HTMLButtonElement
    expect(aceptar.disabled).toBe(true)
    await u.type(screen.getByLabelText('Cantidad'), '1,5')
    await u.click(screen.getByRole('button', { name: 'unidad' }))
    await u.click(aceptar)
    expect(f.responder).toHaveBeenLastCalledWith('barra', 'q1', 'e1', expect.any(String), { tipo: 'cantidad', cantidad: 1.5, unidad: 'ud' })
    // insumo
    expect(screen.getByTestId('pregunta-texto').textContent).toBe('¿Qué insumo es?')
    await u.type(screen.getByLabelText('Buscar insumo'), 'agua')
    await u.click(screen.getByRole('button', { name: 'Agua filtrada ficticia' }))
    await u.click(screen.getByRole('button', { name: 'Aceptar' }))
    expect(f.responder).toHaveBeenLastCalledWith('barra', 'q2', 'e1', expect.any(String), { tipo: 'insumo', insumo: 'i1' })
    // preparación sin ficha: «Se llama», nunca «En la ficha dice»; y el tipo dice «Preparación»
    expect(screen.getByTestId('pregunta-contexto').textContent).toBe('Se llama: Almíbar')
    expect(screen.getByText('Preparación · 2,5 % de la venta')).toBeTruthy()
    // opción: responde al tocar
    await u.click(screen.getByRole('button', { name: 'Se compra hecha (es un insumo)' }))
    expect(f.responder).toHaveBeenLastCalledWith('barra', 'q3', 'e1', expect.any(String), { tipo: 'opcion', opcion: 'se_compra' })
    expect(await screen.findByTestId('recetas-fin')).toBeTruthy()
    expect(screen.getByText(/Respondiste 3 preguntas/)).toBeTruthy()
    // cada respuesta refresca el contador
    expect(f.abrir.mock.calls.length).toBeGreaterThanOrEqual(4)
  })

  it('«Saltar» y «No sé»; «Volver» muestra lo ya respondido; nunca aparece plata', async () => {
    const f = fuente(); const u = userEvent.setup()
    render(<EncuestaRecetas fuente={f} area="barra" onSalir={vi.fn()} />)
    await u.click(await screen.findByRole('button', { name: 'Beto F.' }))
    await u.click(screen.getByRole('button', { name: 'Saltar ›' }))
    expect(f.saltar).toHaveBeenCalledWith('barra', 'q1', 'e2')
    await u.click(screen.getByRole('button', { name: 'No sé · preguntar al dueño' }))
    expect(f.responder).toHaveBeenLastCalledWith('barra', 'q2', 'e2', expect.any(String), { tipo: 'no_se' })
    await u.click(screen.getByRole('button', { name: '‹ Volver' }))
    expect(screen.getByTestId('ya-respondida').textContent).toMatch(/No sé · preguntar al dueño/)
    expect(document.body.textContent).not.toMatch(/₡|\$|precio|costo|monto/i)
  })

  it('sin señal: no avanza y el reintento manda el MISMO id de envío (la base no duplica)', async () => {
    const f = fuente(); const u = userEvent.setup()
    f.responder.mockResolvedValueOnce({ ok: false, error: 'x', red: true })
    render(<EncuestaRecetas fuente={f} area="barra" onSalir={vi.fn()} />)
    await u.click(await screen.findByRole('button', { name: 'Ana F.' }))
    await u.click(screen.getByRole('button', { name: 'No lleva / ya no se usa' }))
    expect(await screen.findByText(/Sin señal: no se guardó/)).toBeTruthy()
    expect(screen.getByTestId('avance').textContent).toBe('1 de 3')
    await u.click(screen.getByRole('button', { name: 'No lleva / ya no se usa' }))
    const [a, b] = f.responder.mock.calls
    expect(a[3]).toBe(b[3])
    expect(screen.getByTestId('avance').textContent).toBe('2 de 3')
  })

  it('sin jefe marcado: avisa cómo marcarlo y no deja responder', async () => {
    const f = fuente({ ...ENC, jefes: [] })
    render(<EncuestaRecetas fuente={f} area="barra" onSalir={vi.fn()} />)
    expect(await screen.findByText('Todavía no hay jefe de Barra marcado en este local.')).toBeTruthy()
    expect(screen.queryByTestId('recetas-pregunta')).toBeNull()
  })

  it('apagada o sin preguntas: mensaje y volver', async () => {
    render(<EncuestaRecetas fuente={fuente({ ...ENC, activa: false })} area="barra" onSalir={vi.fn()} />)
    expect(await screen.findByText('Esta lista no está prendida en este local.')).toBeTruthy()
  })
  it('una reventa no sale como «Plato»', async () => {
    const enc = { ...ENC, preguntas: [{ ...ENC.preguntas[1], recetaTipo: 'reventa' }] }
    render(<EncuestaRecetas fuente={fuente(enc)} area="barra" onSalir={vi.fn()} />)
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Ana F.' }))
    expect(screen.getByText('Reventa (se vende tal cual) · 20 % de la venta')).toBeTruthy()
    expect(screen.queryByText(/^Plato/)).toBeNull()
  })
})
