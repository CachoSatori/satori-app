// @vitest-environment happy-dom
// 287 · pantalla de contar: «ud · 5 kg», «¿Son N unidades?» y «Lo pesé» (render real, fuente simulada, datos ficticios).
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import './sinFrenoToques.testutil'
import { ConteoFlujo, type FuenteConteo } from './ConteoFlujo'
import { almacenMemoria, type ItemCola, type ResultadoEnvio } from './colaConteo'
import { parsearCatalogo, type ValorLinea, VACIO } from './conteoLogica'
import { guardarBorrador, leerBorrador } from './almacenAparato'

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
  await u.click(screen.getByRole('button', { name: /Heladera ficticia/ }))
}
async function teclear(u: ReturnType<typeof userEvent.setup>, t: string) {
  for (const d of t) await u.click(screen.getByRole('button', { name: d === ',' ? 'coma' : d }))
  await u.click(screen.getByRole('button', { name: 'Listo ›' }))
}

beforeEach(() => { enviados = []; localStorage.clear() })
afterEach(() => cleanup())

describe('287 · Satori Conteo: unidad con contenido y «¿Son N unidades?»', () => {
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
    expect(p.textContent).toContain('¿Son 22540 unidades? Queso ficticio. Cada unidad es de 5 kg.')
    await u.click(screen.getByRole('button', { name: 'Corregir' }))
    expect(screen.queryByTestId('pregunta-paquete')).toBeNull()
    await u.click(screen.getByTestId('guardar-seguir'))
    expect(enviados).toHaveLength(0)
    expect(screen.getByText(/para revisar/)).toBeTruthy()
    // «Guardar» volvió a abrir la pregunta; corrige a paquetes: ya no pregunta y se envía
    await u.click(within(screen.getByTestId('pregunta-paquete')).getByRole('button', { name: 'Corregir' }))
    await teclear(u, '4,508')
    expect(screen.queryByTestId('pregunta-paquete')).toBeNull()
    await u.click(screen.getByTestId('guardar-seguir'))
    expect(enviados).toHaveLength(1)
    expect(enviados[0].envio.lineas[0]).toMatchObject({ producto_id: 'q', cantidad: 4.508, gramos_confirmado: false })
  })

  it('«Sí, son N unidades» no bloquea: viaja con la confirmación', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(u)
    await teclear(u, '6000')
    await u.click(await screen.findByRole('button', { name: 'Sí, son 6000 unidades' }))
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

describe('28-dic · decir lo que se pesó', () => {
  const tocar = async (u: ReturnType<typeof userEvent.setup>, t: string) => {
    for (const d of t) await u.click(screen.getByRole('button', { name: d === ',' ? 'coma' : d }))
  }
  const guardar = async (u: ReturnType<typeof userEvent.setup>) => { await u.click(screen.getByTestId('guardar-seguir')) }

  it('1500 → «Son 1500 g: guardar 0,3», un toque, y viaja la cantidad en paquetes', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(u)
    await teclear(u, '1500')
    await u.click(await screen.findByRole('button', { name: 'Son 1500 g: guardar 0,3' }))
    expect(screen.queryByTestId('pregunta-paquete')).toBeNull()
    await guardar(u)
    expect(enviados[0].envio.lineas).toEqual([{ producto_id: 'q', cantidad: 0.3, cerradas: null, fraccion: null, gramos_confirmado: false, fuera_confirmado: false }])
  })

  it('«Lo pesé»: 7500 muestra «= 1,5 ud», no pregunta, y sin «Listo» también se guarda', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(u)
    await u.click(screen.getByRole('button', { name: 'Lo pesé' }))
    await tocar(u, '7500')
    expect(screen.getByTestId('equivale').textContent).toBe('gramos = 1,5 ud')
    expect(screen.getByTestId('valor-q').textContent).toContain('1,5')
    await guardar(u)
    expect(enviados[0].envio.lineas[0]).toMatchObject({ cantidad: 1.5, gramos_confirmado: false })
  })

  it('«Lo pesé» elige sola: 1,5 son kilos y se guarda sin preguntar', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(u)
    await u.click(screen.getByRole('button', { name: 'Lo pesé' }))
    await tocar(u, '1,5')
    expect(screen.getByTestId('equivale').textContent).toBe('kilos = 0,3 ud')
    expect(screen.getByRole('button', { name: 'kilos' }).getAttribute('aria-pressed')).toBe('true')
    await guardar(u)
    expect(enviados[0].envio.lineas[0]).toMatchObject({ cantidad: 0.3, gramos_confirmado: false })
  })

  it('«Lo pesé» y 20: pregunta «¿20 gramos o 20 kilos?» y no sale sin contestar, tampoco con «‹ Contar»', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(u)
    await u.click(screen.getByRole('button', { name: 'Lo pesé' }))
    await tocar(u, '20')
    expect(screen.getByTestId('equivale').textContent).toBe(' ¿gramos o kilos?')
    expect(screen.getByRole('button', { name: 'gramos' }).getAttribute('aria-pressed')).toBe('false')
    await guardar(u)
    expect(enviados).toHaveLength(0)
    await u.click(screen.getByRole('button', { name: 'Corregir' }))
    await u.click(screen.getByRole('button', { name: 'Lo pesé' }))
    await tocar(u, '20')
    await u.click(screen.getByRole('button', { name: '‹ Contar' }))
    await guardar(u)
    expect(enviados).toHaveLength(0)
    const p = screen.getByTestId('pregunta-paquete')
    expect(p.textContent).toContain('¿20 gramos o 20 kilos?')
    expect([...p.querySelectorAll('button')].map(b => b.textContent)).toEqual(['Son 20 g: guardar 0,004', 'Son 20 kg: guardar 4', 'Corregir'])
    await u.click(screen.getByRole('button', { name: 'Son 20 kg: guardar 4' }))
    await guardar(u)
    expect(enviados[0].envio.lineas[0]).toMatchObject({ cantidad: 4, gramos_confirmado: false })
  })

  it('20 y «kilos» elegido a mano: no pregunta', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(u)
    await u.click(screen.getByRole('button', { name: 'Lo pesé' }))
    await tocar(u, '20')
    await u.click(screen.getByRole('button', { name: 'kilos' }))
    await guardar(u)
    expect(enviados[0].envio.lineas[0]).toMatchObject({ cantidad: 4 })
  })

  it('1,5 con «gramos» elegido a mano: «¿Eran 1,5 kilos?», sin contestar no sale, y un toque lo arregla', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(u)
    await u.click(screen.getByRole('button', { name: 'Lo pesé' }))
    await u.click(screen.getByRole('button', { name: 'gramos' }))
    await tocar(u, '1,5')
    await guardar(u)
    expect(enviados).toHaveLength(0)
    expect(screen.getByTestId('pregunta-paquete').textContent).toContain('¿Eran 1,5 kilos?')
    await u.click(screen.getByRole('button', { name: 'Son 1,5 kg: guardar 0,3' }))
    await guardar(u)
    expect(enviados[0].envio.lineas[0]).toMatchObject({ cantidad: 0.3 })
  })

  it('un 2 contado y «Lo pesé» de más: sigue siendo 2; 1500 y «Lo pesé»: son gramos', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(u)
    await tocar(u, '2')
    await u.click(screen.getByRole('button', { name: 'Lo pesé' }))
    expect(screen.getByTestId('equivale').textContent).toBe(' hay 2 ud')
    await u.click(screen.getByRole('button', { name: 'Listo ›' }))
    expect(screen.getByTestId('valor-q').textContent).toContain('2 ')
    await u.click(screen.getByTestId('prod-q'))
    await tocar(u, '1500')
    await u.click(screen.getByRole('button', { name: 'Lo pesé' }))
    expect(screen.getByTestId('valor-q').textContent).toContain('0,3')
  })

  it('«‹ Contar» conserva lo convertido (también al sumar), y la próxima tecla empieza de nuevo', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(u)
    await u.click(screen.getByRole('button', { name: 'Lo pesé' }))
    await tocar(u, '250')
    await u.click(screen.getByRole('button', { name: '‹ Contar' }))
    expect(screen.getByTestId('tecleado').textContent).toBe('0,05')
    expect(screen.getByTestId('valor-q').textContent).toContain('0,05')
    await tocar(u, '4')
    expect(screen.getByTestId('valor-q').textContent).toContain('4 ')
    await u.click(screen.getByRole('button', { name: 'Listo ›' }))
    await u.click(screen.getByTestId('sumar-q'))
    await u.click(screen.getByRole('button', { name: 'Lo pesé' }))
    await tocar(u, '1000')
    await u.click(screen.getByRole('button', { name: '‹ Contar' }))
    await guardar(u)
    expect(enviados[0].envio.lineas[0]).toMatchObject({ cantidad: 4.2 })
  })

  it('«‹ Contar» no esquiva la pregunta: 1,5 g sigue preguntando por los kilos', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(u)
    await u.click(screen.getByRole('button', { name: 'Lo pesé' }))
    await u.click(screen.getByRole('button', { name: 'gramos' }))
    await tocar(u, '1,5')
    await u.click(screen.getByRole('button', { name: '‹ Contar' }))
    await u.click(screen.getByRole('button', { name: 'Listo ›' }))
    expect(screen.getByRole('button', { name: 'Son 1,5 kg: guardar 0,3' })).toBeTruthy()
  })

  it('50 paquetes de 5 kg: las dos lecturas, ninguna destacada', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(u)
    await teclear(u, '50')
    const b = screen.getAllByTestId('guardar-peso')
    expect(b.map(x => x.textContent)).toEqual(['Son 50 g: guardar 0,01', 'Son 50 kg: guardar 10'])
    expect(b.some(x => x.className.includes('primaria'))).toBe(false)
  })

  it('abrir «Lo pesé» sobre algo ya contado no lo cambia ni lo manda', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(u)
    await teclear(u, '3')
    await u.click(screen.getByTestId('prod-q'))
    await u.click(screen.getByRole('button', { name: 'Lo pesé' }))
    await u.click(screen.getByRole('button', { name: 'Listo ›' }))
    await guardar(u)
    expect(enviados[0].envio.lineas[0]).toMatchObject({ cantidad: 3 })
  })

  it('«+»: 3 y 7500 g son 4,5, desde el aviso y desde «Lo pesé»', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(u)
    await teclear(u, '3')
    await u.click(screen.getByTestId('sumar-q'))
    await teclear(u, '7500')
    expect(screen.getByTestId('pregunta-paquete').textContent).toContain('¿Sumaste 7500 unidades?')
    await u.click(screen.getByTestId('guardar-peso'))
    expect(screen.getByTestId('valor-q').textContent).toContain('4 ½')
    await u.click(screen.getByTestId('sumar-q'))
    await u.click(screen.getByRole('button', { name: 'Lo pesé' }))
    await tocar(u, '5000')
    expect(screen.getByTestId('suma-vista').textContent).toContain('4 ½ + 1 = 5 ½')
    await guardar(u)
    expect(enviados[0].envio.lineas[0]).toMatchObject({ cantidad: 5.5, cerradas: 5, fraccion: 0.5 })
  })

  it('se va sin contestar, se cierra la app y vuelve: la fila pregunta y convierte solo lo sumado; «+» no suma encima', async () => {
    const u = userEvent.setup()
    const f = fuente()
    const { unmount } = render(<ConteoFlujo fuente={f} />)
    await entrar(u)
    await teclear(u, '3')
    await u.click(screen.getByTestId('sumar-q'))
    await tocar(u, '7500')
    unmount()
    render(<ConteoFlujo fuente={f} />)
    await entrar(u)
    expect(screen.getByTestId('prod-q').textContent).toContain('Revisar')
    await u.click(screen.getByTestId('sumar-q'))
    await u.click(await screen.findByRole('button', { name: 'Son 7500 g: guardar 4 ½' }))
    expect(screen.getByTestId('valor-q').textContent).toContain('4 ½')
  })

  it('borrador de la versión anterior con 235 sin contestar: no sale callado y se convierte', async () => {
    const viejo: ValorLinea = { ...VACIO, cantidad: 235 }
    guardarBorrador('aparato', 'local-ficticio', 'L1', '2026-12-21', { empleado_id: 'e1', valores: { q: viejo }, actualizado: '2026-12-21T13:00:00Z', v: 2 })
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(u)
    await guardar(u)
    expect(enviados).toHaveLength(0)
    await u.click(screen.getByRole('button', { name: 'Son 235 g: guardar 0,047' }))
    await guardar(u)
    expect(enviados[0].envio.lineas[0]).toMatchObject({ cantidad: 0.047 })
  })

  it('sin señal: pregunta y convierte igual, y queda en la cola ya convertido', async () => {
    const f = fuente()
    f.enviar = async () => ({ tipo: 'red' }) as ResultadoEnvio
    f.vezPasada = async () => ({ ok: false, error: 'sin señal', red: true })
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={f} />)
    await entrar(u)
    await teclear(u, '1500')
    await u.click(screen.getByTestId('guardar-peso'))
    await guardar(u)
    expect(f.almacen.leer()[0].envio.lineas[0]).toMatchObject({ cantidad: 0.3 })
    expect(leerBorrador('aparato', 'local-ficticio', 'L1', '2026-12-21')).toBeNull()
  })
})
