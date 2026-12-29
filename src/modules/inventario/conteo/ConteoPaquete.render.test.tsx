// @vitest-environment happy-dom
// 287 · pantalla de contar: «ud · 5 kg» y «¿Contaste en gramos?» (render real, fuente simulada, datos ficticios).
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import './sinFrenoToques.testutil'
import { ConteoFlujo, type FuenteConteo } from './ConteoFlujo'
import { almacenMemoria, type ItemCola, type ResultadoEnvio } from './colaConteo'
import { parsearCatalogo } from './conteoLogica'

const crudo = (conContenido: boolean) => ({
  local: 'local-ficticio', area: 'cocina', hoy: '2026-12-21', fecha_conteo: '2026-12-21', abierta: true,
  empleados: [{ id: 'e1', nombre: 'Ana P.' }],
  lugares: [{
    id: 'L1', nombre: 'Heladera ficticia', orden: 1, envio: null,
    productos: [
      { id: 'q', nombre: 'Queso ficticio', unidad: 'ud', orden: 1, ...(conContenido ? { unidad_base: 'g', contenido_base: 5000 } : {}) },
    ],
  }],
})

let enviados: ItemCola[]
const respuesta: ResultadoEnvio = { tipo: 'ok', repetido: false, tipo_guardado: 'completo' }
function fuente(conContenido = true): FuenteConteo {
  let n = 0
  return {
    modo: 'aparato', local: 'local-ficticio', areas: ['cocina'], almacen: almacenMemoria(), cadaMs: 0,
    catalogo: async () => ({ ok: true, data: parsearCatalogo(crudo(conContenido))! }),
    vezPasada: async () => ({ ok: true, data: { fuera: false, fecha: null, cantidad: null } }),
    enviar: async i => { enviados.push(i); return respuesta },
    nuevoId: () => `00000000-0000-4000-8285-00000000000${++n}`,
    ahora: () => new Date('2026-12-21T14:00:00Z'),
  }
}
async function entrar(u: ReturnType<typeof userEvent.setup>) {
  await u.click(await screen.findByRole('button', { name: 'Ana P.' }))
  await u.click(screen.getByRole('button', { name: /Heladera ficticia/ })); await screen.findByTestId('pantalla-lugar')
}
async function teclear(u: ReturnType<typeof userEvent.setup>, t: string) {
  for (const d of t) await u.click(screen.getByRole('button', { name: d === ',' ? 'coma' : d }))
  await u.click(screen.getByRole('button', { name: 'Listo ›' }))
}

beforeEach(() => { enviados = []; localStorage.clear() })
afterEach(() => cleanup())

describe('287 · Satori Conteo: unidad con contenido y «¿Contaste en gramos?»', () => {
  it('la fila y el teclado dicen «ud · 5 kg»', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(u)
    expect(screen.getByTestId('valor-q').textContent).toContain('ud · 5 kg')
    expect(screen.getByTestId('hoja-conteo').textContent).toContain('ud · 5 kg')
  })

  it('22540 pregunta; «Corregir» deja volver a teclear y sin responder no se envía', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(u)
    await teclear(u, '22540')
    const p = await screen.findByTestId('pregunta-paquete')
    expect(p.textContent).toContain('¿Contaste en gramos?')
    expect(p.textContent).toContain('Este producto se cuenta por unidad: cada ud es de 5 kg. Poné cuántas unidades hay.')
    await u.click(screen.getByRole('button', { name: 'Corregir' }))
    expect(screen.queryByTestId('pregunta-paquete')).toBeNull()
    await u.click(screen.getByTestId('guardar-seguir'))
    expect(enviados).toHaveLength(0)
    expect(screen.getByText(/para revisar/)).toBeTruthy()
    // corrige a paquetes: ya no pregunta y se envía
    await u.click(screen.getByRole('button', { name: 'Dejar vacío' }))   // «Guardar» volvió a abrir el producto con 22540
    await teclear(u, '4,508')
    expect(screen.queryByTestId('pregunta-paquete')).toBeNull()
    await u.click(screen.getByTestId('guardar-seguir'))
    expect(enviados).toHaveLength(1)
    expect(enviados[0].envio.lineas[0]).toMatchObject({ producto_id: 'q', cantidad: 4.508, gramos_confirmado: false })
  })

  it('«Sí, son N ud» no bloquea: viaja con la confirmación', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(u)
    await teclear(u, '6000')
    await u.click(await screen.findByRole('button', { name: 'Sí, son 6000 ud' }))
    expect(screen.queryByTestId('pregunta-paquete')).toBeNull()
    await u.click(screen.getByTestId('guardar-seguir'))
    expect(enviados).toHaveLength(1)
    expect(enviados[0].envio.lineas[0]).toMatchObject({ cantidad: 6000, gramos_confirmado: true })
  })

  it('un número de paquetes normal no pregunta', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(u)
    await teclear(u, '3')
    expect(screen.queryByTestId('pregunta-paquete')).toBeNull()
  })

  it('catálogo viejo (sin contenido): solo «ud» y sin aviso', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente(false)} />)
    await entrar(u)
    expect(screen.getByTestId('valor-q').textContent).not.toContain('·')
    await teclear(u, '22540')
    expect(screen.queryByTestId('pregunta-paquete')).toBeNull()
    await u.click(screen.getByTestId('guardar-seguir'))
    expect(enviados).toHaveLength(1)
  })
})
