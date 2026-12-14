// @vitest-environment happy-dom
// Inventario C2 · render real de las pantallas del conteo con una fuente simulada. Datos e ids ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ConteoFlujo, RECONTEO_A_MEDIAS, type FuenteConteo } from './ConteoFlujo'
import { almacenMemoria, type ItemCola, type ResultadoEnvio } from './colaConteo'
import { parsearCatalogo } from './conteoLogica'

// Respuesta «del servidor» con campos que NUNCA deben llegar a la pantalla (la 244 no los manda: segunda llave).
const CRUDO = {
  local: 'local-ficticio', area: 'barra', hoy: '2026-12-07', fecha_conteo: '2026-12-07', abierta: true,
  stock: 8765, costo_total: 4321,
  empleados: [{ id: 'e1', nombre: 'Ana P.' }, { id: 'e2', nombre: 'Beto R.' }],
  lugares: [{
    id: 'L1', nombre: 'Estante del fondo', orden: 1, envio: null,
    productos: [
      { id: 'p1', nombre: 'Ron ficticio', unidad: 'botella', orden: 1, banda_min: 2, banda_max: 18, stock: 9191, costo: 7373, proveedor: 'Distribuidora Ficticia' },
      { id: 'p2', nombre: 'Harina', unidad: 'g', orden: 2, costo_manual: 6262 },
    ],
  }],
}

let enviados: ItemCola[]
let respuesta: ResultadoEnvio
function fuente(extra: Partial<FuenteConteo> = {}): FuenteConteo {
  let n = 0
  return {
    modo: 'aparato', local: 'local-ficticio', areas: ['barra'], almacen: almacenMemoria(), cadaMs: 0,
    catalogo: async () => ({ ok: true, data: parsearCatalogo(CRUDO)! }),
    // el servidor (mig 247) decide: Ron fuera de 2–18, Harina sin historia
    vezPasada: async (_l, p, valor) => ({ ok: true, data: p === 'p1' && (valor < 2 || valor > 18)
      ? { fuera: true, fecha: '2026-11-30', cantidad: 6 } : { fuera: false, fecha: null, cantidad: null } }),
    enviar: async i => { enviados.push(i); return respuesta },
    nuevoId: () => `00000000-0000-4000-8000-00000000000${++n}`,
    ahora: () => new Date('2026-12-07T13:00:00Z'),
    ...extra,
  }
}

async function entrarAlLugar(u: ReturnType<typeof userEvent.setup>) {
  await u.click(await screen.findByRole('button', { name: 'Ana P.' }))
  await u.click(screen.getByRole('button', { name: /Estante del fondo/ }))
}
async function teclear(u: ReturnType<typeof userEvent.setup>, n: string) {
  for (const d of n) await u.click(screen.getByRole('button', { name: d === ',' ? 'coma' : d }))
}

beforeEach(() => { enviados = []; respuesta = { tipo: 'ok', repetido: false, tipo_guardado: 'completo' }; localStorage.clear() })
afterEach(() => cleanup())

describe('ConteoFlujo', () => {
  it('NUNCA stock, costo ni proveedor en el DOM (aunque el servidor los mandara)', async () => {
    const u = userEvent.setup()
    const { container } = render(<ConteoFlujo fuente={fuente()} />)
    await entrarAlLugar(u)
    expect((await screen.findAllByText('Ron ficticio')).length).toBeGreaterThan(0)
    const html = container.innerHTML + JSON.stringify(localStorage)
    for (const prohibido of ['8765', '4321', '9191', '7373', '6262', 'Distribuidora', 'stock', 'costo', 'proveedor', 'banda']) {
      expect(html).not.toContain(prohibido)
    }
  })

  it('valor que el SERVIDOR dice fuera de banda: sin confirmar no se envía; con «Sí, son N» sí', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrarAlLugar(u)
    await teclear(u, '40')
    await u.click(screen.getByRole('button', { name: 'Listo ›' }))
    expect(await screen.findByText(/Muy distinto a la vez pasada/)).toBeTruthy()
    expect((await screen.findByTestId('vez-pasada')).textContent).toContain('6 botella')
    await u.click(screen.getByRole('button', { name: 'Corregir' }))
    // Harina: «No hay (0)»
    await u.click(screen.getByTestId('prod-p2'))
    await u.click(screen.getByRole('button', { name: 'No hay (0)' }))
    await u.click(screen.getByRole('button', { name: 'Enviar' }))
    expect(enviados).toHaveLength(0)
    expect(screen.getByText(/para revisar/)).toBeTruthy()
    // confirmar
    await u.click(screen.getByTestId('prod-p1'))
    await u.click(screen.getByRole('button', { name: 'Listo ›' }))
    await u.click(await screen.findByRole('button', { name: 'Sí, son 40' }))
    await u.click(screen.getByRole('button', { name: 'Enviar' }))
    await waitFor(() => expect(enviados).toHaveLength(1))
    expect(enviados[0].envio.lineas).toEqual([
      expect.objectContaining({ producto_id: 'p1', cantidad: 40, fuera_confirmado: true }),
      expect.objectContaining({ producto_id: 'p2', cantidad: 0 }),
    ])
    expect(await screen.findByText('Enviado. ¡Gracias!')).toBeTruthy()
  })

  it('VACÍO NO SE MANDA COMO 0: «Seguir después» manda solo lo tecleado; «Enviar» pide los que faltan', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrarAlLugar(u)
    await teclear(u, '5')
    await u.click(screen.getByRole('button', { name: 'Listo ›' }))
    await u.click(screen.getByRole('button', { name: 'Enviar' }))
    expect(enviados).toHaveLength(0)
    expect(screen.getByText(/Falta un producto sin número/)).toBeTruthy()
    await u.click(screen.getByRole('button', { name: 'Seguir después' }))
    await waitFor(() => expect(enviados).toHaveLength(1))
    expect(enviados[0].envio.tipo).toBe('parcial')
    expect(enviados[0].envio.lineas.map(l => l.producto_id)).toEqual(['p1'])
  })

  it('sin señal: queda en la cola con su id, el aviso lo dice y lo tecleado no se pierde', async () => {
    respuesta = { tipo: 'red' }
    const f = fuente()
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={f} />)
    await entrarAlLugar(u)
    await teclear(u, '5')
    await u.click(screen.getByRole('button', { name: 'Listo ›' }))
    await u.click(screen.getByRole('button', { name: 'No hay (0)' }))
    await u.click(screen.getByRole('button', { name: 'Enviar' }))
    expect(await screen.findByText(/Sin señal: quedó guardado/)).toBeTruthy()
    expect(f.almacen.leer()).toEqual([expect.objectContaining({ id: '00000000-0000-4000-8000-000000000001', estado: 'pendiente' })])
    expect(screen.getByTestId('estado-L1').textContent).toBe('Esperando señal para salir')
    // vuelve la señal: sale con el MISMO id
    respuesta = { tipo: 'ok', repetido: false, tipo_guardado: 'completo' }
    await u.click(screen.getByRole('button', { name: 'Probar ahora' }))
    await waitFor(() => expect(f.almacen.leer()).toHaveLength(0))
    expect(enviados.map(e => e.id)).toEqual(['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001'])
  })

  it('«la vez pasada» sin señal: no frena el conteo; el servidor devuelve «a confirmar» y «Sí, están bien» reenvía con el MISMO id', async () => {
    const u = userEvent.setup()
    const f = fuente({ vezPasada: async () => ({ ok: false, error: 'Sin señal', red: true }) })
    respuesta = { tipo: 'ok', repetido: false, tipo_guardado: 'completo',
      a_confirmar: [{ producto_id: 'p1', cantidad: 40, fecha: '2026-11-30', vez_pasada: 6 }] }
    render(<ConteoFlujo fuente={f} />)
    await entrarAlLugar(u)
    await teclear(u, '40')
    await u.click(screen.getByRole('button', { name: 'Listo ›' }))
    await u.click(await screen.findByRole('button', { name: 'No hay (0)' }))     // siguió a Harina sin preguntar
    await u.click(screen.getByRole('button', { name: 'Enviar' }))
    await waitFor(() => expect(enviados).toHaveLength(1))
    expect(enviados[0].envio.lineas[0]).toMatchObject({ producto_id: 'p1', cantidad: 40, fuera_confirmado: false })
    expect(await screen.findByText(/confirmalos arriba/)).toBeTruthy()
    const caja = screen.getByTestId('confirmar-00000000-0000-4000-8000-000000000001')
    expect(caja.textContent).toContain('Ron ficticio')
    expect(caja.textContent).toContain('40 botella')
    expect(caja.textContent).toContain('6 botella')
    expect(screen.getByTestId('estado-L1').textContent).toBe('Hay números para confirmar')
    respuesta = { tipo: 'ok', repetido: true, tipo_guardado: 'completo', a_confirmar: [] }
    await u.click(screen.getByRole('button', { name: 'Sí, están bien' }))
    await waitFor(() => expect(enviados).toHaveLength(2))
    expect(enviados[1].id).toBe(enviados[0].id)
    expect(enviados[1].envio.lineas[0]).toMatchObject({ producto_id: 'p1', cantidad: 40, fuera_confirmado: true })
    await waitFor(() => expect(f.almacen.leer()).toEqual([]))
  })

  it('«Que lo vea el encargado»: sale del aparato (el envío ya está guardado «a confirmar» en la base)', async () => {
    const u = userEvent.setup()
    const pend: ItemCola = { id: '00000000-0000-4000-8000-0000000000c1', modo: 'aparato', local: 'local-ficticio', area: 'barra',
      fecha_catalogo: '2026-12-07', creado_en: 'x', intentos: 1, estado: 'confirmar',
      a_confirmar: [{ producto_id: 'p1', cantidad: 40, fecha: null, vez_pasada: 6 }],
      envio: { id: '00000000-0000-4000-8000-0000000000c1', lugar_id: 'L1', empleado_id: 'e1', tipo: 'completo', enviado_en: 'x',
        lineas: [{ producto_id: 'p1', cantidad: 40, cerradas: null, fraccion: null, gramos_confirmado: false, fuera_confirmado: false }] } }
    const f = fuente({ almacen: almacenMemoria([pend]) })
    render(<ConteoFlujo fuente={f} />)
    await u.click(await screen.findByRole('button', { name: 'Que lo vea el encargado' }))
    expect(f.almacen.leer()).toEqual([])
    expect(enviados).toHaveLength(0)
  })

  it('«¿Son gramos?» en un producto en gramos con un número chico', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrarAlLugar(u)
    await u.click(screen.getByTestId('prod-p2'))
    await teclear(u, '2,5')
    await u.click(screen.getByRole('button', { name: 'Listo ›' }))
    await u.click(await screen.findByRole('button', { name: /No, eran kilos/ }))
    expect(screen.getByTestId('valor-p2').textContent).toContain('2500')
  })

  describe('254 · lo aprobado no se vuelve a contar sin «Pedir reconteo»', () => {
    const con = (envio: unknown) => fuente({ catalogo: async () => ({ ok: true, data: parsearCatalogo({ ...CRUDO,
      lugares: [{ ...CRUDO.lugares[0], envio }] })! }) })
    it('un lugar APROBADO sin pedido queda cerrado: no se abre y lo dice', async () => {
      const u = userEvent.setup()
      render(<ConteoFlujo fuente={con({ tipo: 'completo', aprobado: true, reconteo: false, reconteo_motivo: null })} />)
      await u.click(await screen.findByRole('button', { name: 'Ana P.' }))
      const b = screen.getByRole('button', { name: /Estante del fondo/ }) as HTMLButtonElement
      expect(b.disabled).toBe(true)
      expect(screen.getByTestId('estado-L1').textContent).toBe('Aprobado: no se vuelve a contar')
      await u.click(b)
      expect(screen.queryByRole('button', { name: 'Listo ›' })).toBeNull()
    })
    it('con reconteo pedido se abre, dice «Volver a contar» y muestra el motivo del encargado', async () => {
      const u = userEvent.setup()
      render(<ConteoFlujo fuente={con({ tipo: 'completo', aprobado: true, reconteo: true, reconteo_motivo: 'faltó la heladera de abajo' })} />)
      await u.click(await screen.findByRole('button', { name: 'Ana P.' }))
      const b = screen.getByRole('button', { name: /Estante del fondo/ }) as HTMLButtonElement
      expect(b.disabled).toBe(false)
      expect(screen.getByTestId('estado-L1').textContent).toBe('↺ Volver a contar')
      expect(screen.getByTestId('motivo-reconteo-L1').textContent).toMatch(/faltó la heladera de abajo/)
      await u.click(b)
      expect(await screen.findByRole('button', { name: 'Listo ›' })).toBeTruthy()
    })
  })

  describe('256 · el reconteo de un lugar APROBADO entra solo completo (M3 del #527)', () => {
    const con = (envio: unknown) => fuente({ catalogo: async () => ({ ok: true, data: parsearCatalogo({ ...CRUDO,
      lugares: [{ ...CRUDO.lugares[0], envio }] })! }) })
    it('«Seguir después» NO manda nada: lo tecleado queda en el aparato y dice que sigue valiendo el aprobado', async () => {
      const u = userEvent.setup()
      render(<ConteoFlujo fuente={con({ tipo: 'completo', aprobado: true, reconteo: true, reconteo_motivo: 'faltó la heladera' })} />)
      await entrarAlLugar(u)
      expect(screen.getByText('Reconteo: se manda completo.')).toBeTruthy()
      await teclear(u, '5')
      await u.click(screen.getByRole('button', { name: 'Listo ›' }))
      await u.click(screen.getByRole('button', { name: 'Seguir después' }))
      expect(await screen.findByText(RECONTEO_A_MEDIAS)).toBeTruthy()
      expect(enviados).toHaveLength(0)
      // vuelve al lugar: lo tecleado sigue ahí (borrador) y «Enviar» completo sí sale
      await u.click(screen.getByRole('button', { name: /Estante del fondo/ }))
      expect(screen.getByTestId('valor-p1').textContent).toContain('5')
      await u.click(screen.getByTestId('prod-p2'))
      await u.click(screen.getByRole('button', { name: 'No hay (0)' }))
      await u.click(screen.getByRole('button', { name: 'Enviar' }))
      await waitFor(() => expect(enviados).toHaveLength(1))
      expect(enviados[0].envio.tipo).toBe('completo')
    })
    it('reconteo pedido SIN aprobar: «Seguir después» sigue mandando el parcial (nada que proteger)', async () => {
      const u = userEvent.setup()
      render(<ConteoFlujo fuente={con({ tipo: 'completo', aprobado: false, reconteo: true, reconteo_motivo: 'número raro' })} />)
      await entrarAlLugar(u)
      expect(screen.queryByText('Reconteo: se manda completo.')).toBeNull()
      await teclear(u, '5')
      await u.click(screen.getByRole('button', { name: 'Listo ›' }))
      await u.click(screen.getByRole('button', { name: 'Seguir después' }))
      await waitFor(() => expect(enviados).toHaveLength(1))
      expect(enviados[0].envio.tipo).toBe('parcial')
    })
  })

  it('borrador: lo tecleado vuelve al reabrir el lugar', async () => {
    const u = userEvent.setup()
    const f = fuente()
    const { unmount } = render(<ConteoFlujo fuente={f} />)
    await entrarAlLugar(u)
    await teclear(u, '7')
    await u.click(screen.getByRole('button', { name: 'Listo ›' }))
    unmount()
    render(<ConteoFlujo fuente={f} />)
    await entrarAlLugar(u)
    expect(screen.getByTestId('valor-p1').textContent).toContain('7')
  })

  it('lista vieja: pide la lista al local DEL ENVÍO (con sesión puede ser otro local)', async () => {
    const otro: ItemCola = { id: '00000000-0000-4000-8000-0000000000b1', modo: 'sesion', local: 'local-otro', area: 'barra',
      fecha_catalogo: '2026-12-07', creado_en: 'x', intentos: 0, estado: 'pendiente',
      envio: { id: '00000000-0000-4000-8000-0000000000b1', lugar_id: 'L9', empleado_id: 'e1', tipo: 'parcial', enviado_en: 'x',
        lineas: [{ producto_id: 'p9', cantidad: 1, cerradas: null, fraccion: null, gramos_confirmado: false, fuera_confirmado: false }] } }
    const pedidos: [string, string | undefined][] = []
    let primera = true
    render(<ConteoFlujo fuente={fuente({ modo: 'sesion', almacen: almacenMemoria([otro]),
      catalogo: async (area, local) => {
        pedidos.push([area, local])
        const c = parsearCatalogo(CRUDO)!
        return { ok: true, data: local === 'local-otro' ? { ...c, local: 'local-otro', lugares: [{ ...c.lugares[0], id: 'L9',
          productos: [{ ...c.lugares[0].productos[0], id: 'p9' }] }] } : c }
      },
      enviar: async i => { enviados.push(i); if (primera) { primera = false; return { tipo: 'lista_vieja' } } return respuesta } })} />)
    await waitFor(() => expect(enviados).toHaveLength(2))
    expect(pedidos).toContainEqual(['barra', 'local-otro'])
    expect(enviados.map(e => e.id)).toEqual([otro.id, otro.id])
  })

  it('sin señal y con lista guardada: cuenta con la última lista', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await screen.findByRole('button', { name: 'Ana P.' })
    cleanup()
    render(<ConteoFlujo fuente={fuente({ catalogo: async () => ({ ok: false, error: 'x', red: true }) })} />)
    await u.click(await screen.findByRole('button', { name: 'Ana P.' }))
    expect(screen.getByText(/última lista guardada/)).toBeTruthy()
  })
})

// Fix celular (14-dic): el teclado iba sticky al final de la lista y en el iPhone aparecía recién después del último
// producto. Ahora va en una hoja fija abajo con «Seguir después» / «Enviar», y el producto activo se desplaza a la vista.
describe('ConteoFlujo · hoja fija del teclado (fix celular)', () => {
  const CON_MUCHOS = {
    ...CRUDO,
    lugares: [{ ...CRUDO.lugares[0], productos: Array.from({ length: 46 }, (_, k) => (
      { id: `q${k + 1}`, nombre: `Producto ficticio ${k + 1}`, unidad: 'botella', orden: k + 1 })) }],
  }
  const conMuchos = () => fuente({ catalogo: async () => ({ ok: true, data: parsearCatalogo(CON_MUCHOS)! }) })
  let desplazados: string[]
  let original: typeof Element.prototype.scrollIntoView
  beforeEach(() => {
    desplazados = []
    original = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (this: Element) { desplazados.push(this.getAttribute('data-testid') ?? '') }
  })
  afterEach(() => { Element.prototype.scrollIntoView = original })

  it('teclado, nombre del producto y «Seguir después» / «Enviar» viven en la hoja fija, aparte de la lista', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={conMuchos()} />)
    await entrarAlLugar(u)
    const hoja = await screen.findByTestId('hoja-conteo')
    expect(hoja.className).toBe('cnt-hoja')
    expect(hoja.contains(screen.getByTestId('teclado'))).toBe(true)
    expect(hoja.textContent).toContain('Producto ficticio 1')
    expect(hoja.contains(screen.getByRole('button', { name: 'Seguir después' }))).toBe(true)
    expect(hoja.contains(screen.getByRole('button', { name: 'Enviar' }))).toBe(true)
    expect(hoja.querySelector('[data-testid^="prod-"]')).toBeNull()
    expect(document.querySelector('.cnt-pie.fijo')).toBeNull()
    expect(screen.getByTestId('pantalla-lugar').style.getPropertyValue('--cnt-hoja-alto')).toMatch(/^\d+px$/)
  })

  it('tocar el 1.º, el 20.º y el último lo desplaza a la vista; «Listo» pasa al siguiente y también', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={conMuchos()} />)
    await entrarAlLugar(u)
    await screen.findByTestId('hoja-conteo')
    for (const n of [20, 46, 1]) {
      desplazados = []
      await u.click(screen.getByTestId(`prod-q${n}`))
      expect(desplazados).toContain(`prod-q${n}`)
      expect(screen.getByTestId('hoja-conteo').textContent).toContain(`Producto ficticio ${n}`)
    }
    await u.click(screen.getByTestId('prod-q20'))
    desplazados = []
    await teclear(u, '3')
    await u.click(screen.getByRole('button', { name: 'Listo ›' }))
    await waitFor(() => expect(desplazados).toContain('prod-q21'))
    expect(screen.getByTestId('hoja-conteo').textContent).toContain('Producto ficticio 21')
  })
})

vi.setConfig({ testTimeout: 15_000 })
