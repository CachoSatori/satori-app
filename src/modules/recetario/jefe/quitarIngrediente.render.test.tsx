// @vitest-environment happy-dom
// «Recetas por revisar»: cambiar el ingrediente, quitar lo que uno agregó y volver atrás (28-dic, el jefe de Barra en su
// teléfono). Contra una base con las reglas de la 292. Todo ficticio.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import RecetasRevisar from './RecetasRevisar'
import { servidor292, tablet } from './servidor292.testutil'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const T1 = ID(50); const T2 = ID(51)
const BARRA = () => ({
  local: 'local-ficticio', area: 'barra', jefes: [{ id: ID(2), nombre: 'Beto R.' }], resumen: null,
  fichas: [
    { id: T1, nombre: 'Trago Uno', tipo: 'plato', area: 'barra', venta_pct: 3, estado: 'por_revisar', fuente_version: ID(60),
      lineas: [{ orden: 0, insumo_id: ID(70), insumo: 'Jugo ficticio', unidad_base: 'ml', cantidad: 60, unidad: 'ml' }],
      rinde: { cantidad: 1, unidad: 'porcion' }, pasos: [], cuidado: [], alergenos: null,
      huecos: [{ tipo: 'insumo_fuera_glosario', linea: 1, detalle: null }],
      afuera: [{ orden: 1, texto: 'Agua', insumo: 'Agua', cantidad: 500, unidad: 'ml' }], respuestas: [], revision: null },
    { id: T2, nombre: 'Trago Dos', tipo: 'plato', area: 'barra', venta_pct: 1, estado: 'publicada', fuente_version: ID(61),
      lineas: [{ orden: 0, insumo_id: ID(70), insumo: 'Jugo ficticio', unidad_base: 'ml', cantidad: 90, unidad: 'ml' }],
      rinde: { cantidad: 1, unidad: 'porcion' }, pasos: [], cuidado: [], alergenos: null, huecos: [], afuera: [], respuestas: [], revision: null },
  ],
  insumos: [
    { id: ID(70), nombre: 'Jugo ficticio', unidad_base: 'ml' }, { id: ID(71), nombre: 'Agua soda 350 ml (vidrio)', unidad_base: 'ud' },
    { id: ID(72), nombre: 'Agua tónica 200 ml', unidad_base: 'ud' }, { id: ID(73), nombre: 'Soda de máquina', unidad_base: 'ml' },
  ],
  preparaciones: [],
})

type S = ReturnType<typeof servidor292>
let u: ReturnType<typeof userEvent.setup>; let s: S; let t: ReturnType<typeof tablet>
beforeEach(() => { localStorage.clear(); u = userEvent.setup(); s = servidor292(BARRA()); t = tablet(s) })
afterEach(cleanup)

const montar = () => render(<RecetasRevisar fuente={t.fuente} area="barra" onSalir={() => {}} />)
const reabrir = () => { cleanup(); montar() }
const boton = (n: RegExp | string) => screen.getByRole('button', { name: n })
const fila = async (n: RegExp) => (await screen.findAllByTestId('rj-fila')).find(b => n.test(b.textContent ?? ''))!
const abrir = async (n: RegExp) => { await u.click(await fila(n)); await screen.findByTestId('rj-ficha') }
const lineas = () => screen.queryAllByTestId('rj-linea').map(b => (b.textContent ?? '').trim())
const tocar = (n: RegExp) => u.click(screen.getAllByTestId('rj-linea').find(b => n.test(b.textContent ?? ''))!)
const buscarYElegir = async (texto: string, nombre: string) => {
  await u.type(screen.getByLabelText('Buscar otro'), texto)
  // puede salir también entre las parecidas: cualquiera de los dos es el mismo
  await u.click(screen.getAllByRole('button', { name: nombre })[0])
}
const cifras = async (x: string) => { for (const c of x) await u.click(boton(c)); await u.click(screen.getByTestId('rj-listo')) }
const agregar = async (texto: string, nombre: string) => { await u.click(screen.getByTestId('rj-agregar')); await buscarYElegir(texto, nombre) }
const claveRev = () => Object.keys(localStorage).filter(k => k.startsWith('rec.jefe.rev:'))
/** Lo guardado como lo dejaba la versión anterior de la app: sin los campos nuevos. */
const comoAntes = () => claveRev().forEach(k => {
  const g = JSON.parse(localStorage.getItem(k)!)
  for (const l of g.rev.lineas) { delete l.original; delete l.eraNoSe }
  localStorage.setItem(k, JSON.stringify(g))
})
const JUGO = { insumo_id: ID(70), cantidad: 60, unidad: 'ml' }
const RINDE = { cantidad: 1, unidad: 'porcion' }

describe('el caso del 28-dic', () => {
  it('de punta a punta: elige mal, agrega dos, los quita, cambia el ingrediente y envía', async () => {
    montar(); await abrir(/Trago Uno/)
    await tocar(/Agua/)
    await buscarYElegir('soda 350', 'Agua soda 350 ml (vidrio)')
    await u.click(boton('Cerrar'))
    await agregar('tónica', 'Agua tónica 200 ml'); await u.click(boton('Cerrar'))
    await agregar('máquina', 'Soda de máquina'); await u.click(boton('Cerrar'))
    expect(lineas().filter(x => /¿cuánto\?/.test(x))).toHaveLength(3)

    // lo agregado se va del todo, con un toque cada uno
    await u.click(boton('Quitar Agua tónica 200 ml'))
    await u.click(boton('Quitar Soda de máquina'))
    expect(lineas().some(x => /tónica|máquina/.test(x))).toBe(false)
    expect(screen.queryAllByTestId('rj-quitar')).toHaveLength(0)

    // el renglón que venía sin identificar se puede cambiar
    await tocar(/Agua soda/)
    await u.click(boton('Cambiar el ingrediente'))
    await buscarYElegir('máquina', 'Soda de máquina')
    await cifras('500')
    await u.click(screen.getByTestId('rj-enviar'))
    await waitFor(() => expect(s.enviados).toHaveLength(1))
    expect(s.guardados[0].cont).toEqual({ lineas: [JUGO, { insumo_id: ID(73), cantidad: 500, unidad: 'ml' }], rinde: RINDE, dudas: [] })
  })

  it('lo que ya tenía a medias en el teléfono, de la versión anterior: se cambia y se quita igual', async () => {
    montar(); await abrir(/Trago Uno/)
    await tocar(/Agua/); await buscarYElegir('soda 350', 'Agua soda 350 ml (vidrio)'); await u.click(boton('Cerrar'))
    await agregar('tónica', 'Agua tónica 200 ml'); await u.click(boton('Cerrar'))
    comoAntes(); t.senal = 'sin'; reabrir(); await abrir(/Trago Uno/)
    expect(lineas().some(x => /tónica/.test(x))).toBe(true)
    await u.click(boton('Quitar Agua tónica 200 ml'))
    await tocar(/Agua soda/)
    expect(boton('Cambiar el ingrediente')).toBeTruthy()
    await u.click(boton('Cerrar'))
    reabrir(); await abrir(/Trago Uno/)
    expect(lineas().some(x => /tónica/.test(x))).toBe(false)
    expect(lineas().some(x => /Agua soda/.test(x))).toBe(true)
  })
})

describe('«Quitar» y «No lleva»', () => {
  it('desde la hoja, lo agregado dice «Quitar» y lo de la ficha «No lleva»', async () => {
    montar(); await abrir(/Trago Uno/)
    await agregar('máquina', 'Soda de máquina')
    expect(screen.getByTestId('rj-sacar').textContent).toBe('Quitar')
    // también se puede cambiar, y en «¿cuál es?» sigue siendo «Quitar»
    await u.click(boton('Cambiar el ingrediente'))
    expect(screen.getByTestId('rj-hoja-cual').textContent).toMatch(/Cambiar: Soda de máquina/)
    expect(screen.queryByRole('button', { name: /sin escribir/ })).toBeNull()
    await u.click(screen.getByTestId('rj-sacar'))
    expect(lineas().some(x => /máquina/.test(x))).toBe(false)
    await tocar(/Jugo/)
    expect(screen.getByTestId('rj-sacar').textContent).toBe('No lleva')
    await u.click(screen.getByTestId('rj-sacar'))
    expect(lineas().find(x => /Jugo/.test(x))).toMatch(/no lleva · deshacer/)
  })

  it('«Quitar» y «No lleva» mandan lo mismo: el ingrediente no va, con la forma de siempre', async () => {
    montar(); await abrir(/Trago Uno/)
    await tocar(/Agua/); await u.click(screen.getByTestId('rj-sacar'))
    await agregar('máquina', 'Soda de máquina'); await cifras('20')
    await u.click(boton('Quitar Soda de máquina'))
    await u.click(screen.getByTestId('rj-enviar'))
    await waitFor(() => expect(s.enviados).toHaveLength(1))
    expect(s.guardados[0].cont).toEqual({ lineas: [JUGO], rinde: RINDE, dudas: [] })
  })

  it('agregar y quitar en una publicada no la deja «Corregida, sin enviar»', async () => {
    montar(); await u.click(await screen.findByRole('button', { name: /^Publicadas/ })); await abrir(/Trago Dos/)
    await u.click(screen.getByTestId('rj-cambio-algo'))
    await agregar('máquina', 'Soda de máquina'); await u.click(boton('Cerrar'))
    expect(claveRev()).toHaveLength(1)
    await u.click(boton('Quitar Soda de máquina'))
    expect(claveRev()).toHaveLength(0)
    expect(screen.getByTestId('rj-agregar')).toBeTruthy()   // sigue corrigiendo
  })

  it('si ya había tocado «Enviar» sin señal, quitar no borra ese envío', async () => {
    montar(); await abrir(/Trago Uno/)
    await tocar(/Agua/); await u.click(screen.getByTestId('rj-sacar'))
    t.senal = 'sin'; await u.click(screen.getByTestId('rj-enviar')); await screen.findByText(/^Sin señal: quedó guardado/)
    await tocar(/Agua/); await u.click(screen.getByTestId('rj-si-lleva'))
    await agregar('máquina', 'Soda de máquina'); await u.click(boton('Cerrar'))
    await u.click(boton('Quitar Soda de máquina'))
    expect(JSON.parse(localStorage.getItem(claveRev()[0])!).estado).toBe('sin_enviar')
  })
})

describe('volver atrás', () => {
  it('«No lleva» por error: vuelve con su cantidad, también tras cerrar la app sin señal', async () => {
    montar(); await abrir(/Trago Uno/)
    await tocar(/Jugo/); await u.click(screen.getByTestId('rj-sacar'))
    comoAntes(); t.senal = 'sin'; reabrir(); await abrir(/Trago Uno/)
    await tocar(/Jugo/)
    await u.click(within(screen.getByTestId('rj-hoja-no-lleva')).getByTestId('rj-si-lleva'))
    expect(lineas().find(x => /Jugo/.test(x))).toMatch(/60 ml/)
    expect(claveRev()).toHaveLength(0)
  })

  it('un «No sé» marcado «No lleva» por error vuelve a ser «No sé»', async () => {
    montar(); await abrir(/Trago Uno/)
    await tocar(/Jugo/); await u.click(boton('No sé'))
    await tocar(/Jugo/); await u.click(screen.getByTestId('rj-sacar'))
    await tocar(/Jugo/); await u.click(screen.getByTestId('rj-si-lleva'))
    expect(lineas().find(x => /Jugo/.test(x))).toMatch(/no sé/)
  })

  it('cambiado por error, dos veces: «Volver a como estaba» trae lo de la ficha', async () => {
    montar(); await abrir(/Trago Uno/)
    await tocar(/Jugo/)
    expect(screen.queryByTestId('rj-volver')).toBeNull()   // sin cambios no hay a qué volver
    await u.click(boton('Cambiar el ingrediente')); await buscarYElegir('máquina', 'Soda de máquina')
    await tocar(/Soda de máquina/); await cifras('45')
    reabrir(); await abrir(/Trago Uno/)
    await tocar(/Soda de máquina/)
    expect(screen.getByTestId('rj-volver').textContent).toBe('Volver a como estaba: Jugo ficticio · 60 ml')
    await u.click(screen.getByTestId('rj-volver'))
    expect(lineas()[0]).toMatch(/Jugo ficticio\s*60 ml/)
  })

  it('el que venía sin identificar vuelve a preguntar «¿cuál es?»; «No sé» habla de lo que dice la ficha', async () => {
    montar(); await abrir(/Trago Uno/)
    await tocar(/Agua/); await buscarYElegir('soda 350', 'Agua soda 350 ml (vidrio)')
    expect(screen.getByTestId('rj-volver').textContent).toBe('Volver a como estaba: «Agua · 500 ml»')
    await u.click(screen.getByTestId('rj-volver'))
    expect(lineas().find(x => /Agua/.test(x))).toMatch(/«Agua · 500 ml».*¿cuál es\?/)
    await tocar(/Agua/); await buscarYElegir('soda 350', 'Agua soda 350 ml (vidrio)')
    await u.click(boton('Cambiar el ingrediente')); await u.click(boton('No sé'))
    await u.click(screen.getByTestId('rj-enviar'))
    await waitFor(() => expect(s.enviados).toHaveLength(1))
    expect(s.guardados[0].cont).toEqual({ lineas: [JUGO], rinde: RINDE, dudas: [{ texto: 'No sé: «Agua · 500 ml»' }] })
  })
})

describe('con otra versión en la base', () => {
  it('quitar algo no esconde el choque: muestra las dos versiones y no pisa', async () => {
    montar(); await abrir(/Trago Uno/)
    await tocar(/Agua/); await u.click(screen.getByTestId('rj-sacar'))
    await agregar('máquina', 'Soda de máquina'); await u.click(boton('Cerrar'))
    s.poner(T1, 'enviada', { cont: { lineas: [{ insumo_id: ID(70), cantidad: 75, unidad: 'ml' }], rinde: RINDE, dudas: [] } })
    await u.click(boton('Quitar Soda de máquina'))
    await u.click(screen.getByTestId('rj-enviar'))
    expect(await screen.findByTestId('rj-conflicto')).toBeTruthy()
    expect(s.guardados).toHaveLength(0)
    await u.click(boton('Seguir con lo mío')); await u.click(screen.getByTestId('rj-enviar'))
    await waitFor(() => expect(s.enviados).toHaveLength(1))
    expect(s.guardados[0].cont).toEqual({ lineas: [JUGO], rinde: RINDE, dudas: [] })
  })
})
