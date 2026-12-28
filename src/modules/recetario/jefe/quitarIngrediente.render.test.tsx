// @vitest-environment happy-dom
// «Recetas por revisar»: cambiar el ingrediente, quitar lo que uno agregó y volver atrás (28-dic, el jefe de Barra en su
// teléfono). Contra una base con las reglas de la 292. Todo ficticio.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import RecetasRevisar from './RecetasRevisar'
import { FRENO } from '../../inventario/conteo/frenoToques'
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
const DE_VERDAD = { ...FRENO }
beforeEach(() => { Object.assign(FRENO, { asentar: 0, doble: 0, pausa: 0 }); localStorage.clear(); u = userEvent.setup(); s = servidor292(BARRA()); t = tablet(s) })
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
  for (const l of g.rev.lineas) { delete l.original; delete l.eraNoSe; delete l.anterior }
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
    await cifras('45')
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

describe('doble toque en «Quitar» y «Deshacer»', () => {
  it('el segundo toque no borra el renglón que subió, y «Deshacer» lo repone en su lugar', async () => {
    montar(); await abrir(/Trago Uno/)
    await agregar('tónica', 'Agua tónica 200 ml'); await cifras('2')
    await agregar('máquina', 'Soda de máquina'); await cifras('20')
    const antes = lineas()
    Object.assign(FRENO, DE_VERDAD)
    fireEvent.click(boton('Quitar Agua tónica 200 ml'))
    fireEvent.click(boton('Quitar Soda de máquina'))       // lo que quedó bajo el dedo
    expect(lineas().some(x => /tónica/.test(x))).toBe(false)
    expect(lineas().some(x => /máquina/.test(x))).toBe(true)
    expect(screen.getByTestId('rj-quitada').textContent).toMatch(/Quitaste: Agua tónica 200 ml/)
    await new Promise(x => setTimeout(x, DE_VERDAD.asentar + DE_VERDAD.pausa + 100))   // pasada la ráfaga, sí
    fireEvent.click(screen.getByTestId('rj-deshacer'))
    expect(lineas()).toEqual(antes)
    expect(screen.queryByTestId('rj-quitada')).toBeNull()
  })

  it('quitados dos, se reponen los dos en orden, y lo enviado los lleva', async () => {
    montar(); await abrir(/Trago Uno/)
    await tocar(/Agua/); await u.click(screen.getByTestId('rj-sacar'))
    await agregar('tónica', 'Agua tónica 200 ml'); await cifras('2')
    await agregar('máquina', 'Soda de máquina'); await cifras('20')
    const antes = lineas()
    await u.click(boton('Quitar Agua tónica 200 ml')); await u.click(boton('Quitar Soda de máquina'))
    await u.click(screen.getByTestId('rj-deshacer')); await u.click(screen.getByTestId('rj-deshacer'))
    expect(lineas()).toEqual(antes)
    await u.click(screen.getByTestId('rj-enviar'))
    await waitFor(() => expect(s.enviados).toHaveLength(1))
    expect(s.guardados[0].cont).toEqual({ lineas: [JUGO, { insumo_id: ID(72), cantidad: 2, unidad: 'ud' }, { insumo_id: ID(73), cantidad: 20, unidad: 'ml' }], rinde: RINDE, dudas: [] })
  })
})

describe('la cantidad es de su ingrediente', () => {
  it('«Agua» → vidrio, 3 unidades → tónica: vuelve a pedir «¿cuánto?» con lo anterior de ayuda', async () => {
    montar(); await abrir(/Trago Uno/)
    await tocar(/Agua/); await buscarYElegir('soda 350', 'Agua soda 350 ml (vidrio)'); await cifras('3')
    await tocar(/Agua soda/); await u.click(boton('Cambiar el ingrediente')); await buscarYElegir('tónica', 'Agua tónica 200 ml')
    expect(screen.getByTestId('rj-tecleado').textContent).toBe('—')
    expect(screen.getByTestId('rj-anterior').textContent).toMatch(/Agua soda 350 ml \(vidrio\) · 3 unidad/)
    await u.click(boton('Cerrar'))
    expect(lineas().find(x => /tónica/.test(x))).toMatch(/¿cuánto\?/)
    expect((screen.getByTestId('rj-enviar') as HTMLButtonElement).disabled).toBe(true)
    await tocar(/tónica/); expect(screen.getByTestId('rj-anterior')).toBeTruthy()
    await cifras('1')
    await u.click(screen.getByTestId('rj-enviar'))
    await waitFor(() => expect(s.enviados).toHaveLength(1))
    expect(s.guardados[0].cont).toEqual({ lineas: [JUGO, { insumo_id: ID(72), cantidad: 1, unidad: 'ud' }], rinde: RINDE, dudas: [] })
  })

  it('la de la ficha para un renglón sin identificar se conserva mientras se busca cuál es', async () => {
    montar(); await abrir(/Trago Uno/)
    await tocar(/Agua/); await buscarYElegir('máquina', 'Soda de máquina')
    expect(lineas().find(x => /máquina/.test(x))).toMatch(/500 ml/)
    await tocar(/máquina/); await u.click(boton('Cambiar el ingrediente')); await buscarYElegir('jugo', 'Jugo ficticio')
    expect(lineas()[1]).toMatch(/Jugo ficticio.*500 ml/)
  })

  it('cambiar un renglón de la ficha no le pasa su cantidad ni su nota al nuevo; volver a elegir el de antes, sí las trae', async () => {
    const c = BARRA(); (c.fichas[0].lineas[0] as Record<string, unknown>).nota = 'recién exprimido'
    s = servidor292(c); t = tablet(s)
    montar(); await abrir(/Trago Uno/)
    await tocar(/Agua/); await u.click(screen.getByTestId('rj-sacar'))
    await tocar(/Jugo/); await u.click(boton('Cambiar el ingrediente')); await buscarYElegir('máquina', 'Soda de máquina')
    expect(screen.getByTestId('rj-anterior').textContent).toMatch(/Jugo ficticio · 60 ml/)
    await cifras('45')
    const cont = () => JSON.parse(localStorage.getItem(claveRev()[0])!).rev.lineas[0]
    expect([cont().ref.nombre, cont().cantidad, cont().nota]).toEqual(['Soda de máquina', 45, null])
    await tocar(/Soda de máquina/); await u.click(boton('Cambiar el ingrediente')); await buscarYElegir('jugo', 'Jugo ficticio')
    expect([cont().cantidad, cont().nota]).toEqual([60, 'recién exprimido'])
  })
})

describe('borrador de la versión anterior', () => {
  it('«Volver a como estaba» trae lo de la ficha, no lo mal elegido', async () => {
    montar(); await abrir(/Trago Uno/)
    await tocar(/Agua/); await buscarYElegir('soda 350', 'Agua soda 350 ml (vidrio)'); await cifras('3')
    comoAntes(); reabrir(); await abrir(/Trago Uno/)
    await tocar(/Agua soda/)
    expect(screen.getByTestId('rj-volver').textContent).toBe('Volver a como estaba: «Agua · 500 ml»')
    await u.click(screen.getByTestId('rj-volver'))
    expect(lineas()[1]).toMatch(/¿cuál es\?/)
  })
  it('si sus renglones ya no son los de la ficha, no ofrece volver a algo inventado', async () => {
    montar(); await abrir(/Trago Uno/)
    await tocar(/Agua/); await buscarYElegir('soda 350', 'Agua soda 350 ml (vidrio)'); await cifras('3')
    comoAntes()
    const k = claveRev()[0]; const g = JSON.parse(localStorage.getItem(k)!)
    g.rev.lineas[1].dicho = 'Otra cosa'; localStorage.setItem(k, JSON.stringify(g))
    reabrir(); await abrir(/Trago Uno/); await tocar(/Agua soda/); await cifras('4'); await tocar(/Agua soda/)
    expect(screen.queryByTestId('rj-volver')).toBeNull()
  })
})

describe('«No sé»', () => {
  it('tras elegir mal, la duda dice lo elegido y lo que dice la ficha', async () => {
    montar(); await abrir(/Trago Uno/)
    await tocar(/Agua/); await buscarYElegir('soda 350', 'Agua soda 350 ml (vidrio)'); await u.click(boton('No sé'))
    await u.click(screen.getByTestId('rj-enviar'))
    await waitFor(() => expect(s.enviados).toHaveLength(1))
    expect((s.guardados[0].cont as { dudas: unknown }).dudas).toEqual([{ texto: 'No sé cuánto: «Agua soda 350 ml (vidrio)». En la ficha dice: «Agua · 500 ml»' }])
  })
  it('al cambiar un renglón de la ficha y no saber cuál, nombra el de la ficha', async () => {
    montar(); await abrir(/Trago Uno/)
    await tocar(/Agua/); await u.click(screen.getByTestId('rj-sacar'))
    await tocar(/Jugo/); await u.click(boton('Cambiar el ingrediente')); await buscarYElegir('máquina', 'Soda de máquina')
    await u.click(boton('Cambiar el ingrediente')); await u.click(boton('No sé'))
    await u.click(screen.getByTestId('rj-enviar'))
    await waitFor(() => expect(s.enviados).toHaveLength(1))
    expect(s.guardados[0].cont).toEqual({ lineas: [], rinde: RINDE, dudas: [{ texto: 'No sé: «Jugo ficticio»' }] })
  })
  it('devuelta con una duda: volver a tocar «No sé» no la anida, ni «sin escribir»', async () => {
    const d = 'No sé: «Agua · 500 ml»'
    s.poner(T1, 'devuelta', { cont: { lineas: [JUGO], rinde: RINDE, dudas: [{ texto: d }] } })
    montar(); await abrir(/Trago Uno/)
    await tocar(/Agua/); await u.click(boton('No sé'))
    const duda = () => JSON.parse(localStorage.getItem(claveRev()[0])!).rev.lineas[1].dudaTexto
    expect(duda()).toBe(d)
    await tocar(/Agua/); await u.click(boton(/sin escribir$/))
    expect(duda()).toBe('Es una preparación nuestra sin escribir: «Agua · 500 ml»')
  })
})

describe('cuándo deja de haber algo corregido', () => {
  it('con el rinde cambiado, quitar no borra lo corregido', async () => {
    montar(); await u.click(await screen.findByRole('button', { name: /^Publicadas/ })); await abrir(/Trago Dos/)
    await u.click(screen.getByTestId('rj-cambio-algo'))
    await u.click(screen.getByTestId('rj-rinde')); await u.click(boton('2')); await u.click(boton('Listo'))
    await agregar('máquina', 'Soda de máquina'); await u.click(boton('Cerrar'))
    await u.click(boton('Quitar Soda de máquina'))
    expect(claveRev()).toHaveLength(1)
    expect(screen.getByTestId('rj-rinde').textContent).toMatch(/2 porción/)
  })
  it('si ya se había enviado, quitar no olvida ese envío', async () => {
    montar(); await u.click(await screen.findByRole('button', { name: /^Publicadas/ })); await abrir(/Trago Dos/)
    await u.click(screen.getByTestId('rj-cambio-algo')); await u.click(screen.getByTestId('rj-enviar'))
    await waitFor(() => expect(s.enviados).toHaveLength(1))
    t.senal = 'sin'; reabrir()
    await u.click(await screen.findByRole('button', { name: /^Enviadas/ })); await abrir(/Trago Dos/)
    await agregar('máquina', 'Soda de máquina'); await u.click(boton('Cerrar'))
    await u.click(boton('Quitar Soda de máquina'))
    expect(JSON.parse(localStorage.getItem(claveRev()[0])!).intentos).toHaveLength(1)
  })
  it('al cambiar el ingrediente se va «respondido en la encuesta»', async () => {
    const c = BARRA(); c.fichas[0].respuestas = [{ clave: 'linea:1:cual', tipo: 'insumo', insumo_id: ID(73) }] as never
    s = servidor292(c); t = tablet(s)
    montar(); await abrir(/Trago Uno/)
    expect(screen.getByTestId('rj-de-encuesta')).toBeTruthy()
    await tocar(/Soda de máquina/); await u.click(boton('Cambiar el ingrediente')); await buscarYElegir('tónica', 'Agua tónica 200 ml'); await cifras('1')
    expect(screen.queryByTestId('rj-de-encuesta')).toBeNull()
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
