// @vitest-environment happy-dom
// Inventario C2 · render real de las pantallas del conteo con una fuente simulada. Datos e ids ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import './sinFrenoToques.testutil'
import { ConteoFlujo, RECONTEO_A_MEDIAS, SIN_SENAL_AGREGAR, type FuenteConteo } from './ConteoFlujo'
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
  await u.click(screen.getByRole('button', { name: /Estante del fondo/ })); await screen.findByTestId('pantalla-lugar')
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
    await u.click(screen.getByTestId('guardar-seguir'))
    expect(enviados).toHaveLength(0)
    expect(screen.getByText(/para revisar/)).toBeTruthy()
    // confirmar
    await u.click(screen.getByTestId('prod-p1'))
    await u.click(screen.getByRole('button', { name: 'Listo ›' }))
    await u.click(await screen.findByRole('button', { name: 'Sí, son 40' }))
    await u.click(screen.getByTestId('guardar-seguir'))
    await waitFor(() => expect(enviados).toHaveLength(1))
    expect(enviados[0].envio.lineas).toEqual([
      expect.objectContaining({ producto_id: 'p1', cantidad: 40, fuera_confirmado: true }),
      expect.objectContaining({ producto_id: 'p2', cantidad: 0 }),
    ])
    expect(await screen.findByText('Guardado.')).toBeTruthy()
  })

  it('VACÍO NO SE MANDA COMO 0: «Guardar» manda solo lo tecleado (la falta se avisa al «Terminar conteo»)', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrarAlLugar(u)
    await teclear(u, '5')
    await u.click(screen.getByRole('button', { name: 'Listo ›' }))
    await u.click(screen.getByTestId('guardar-seguir'))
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
    await u.click(screen.getByTestId('guardar-seguir'))
    expect(await screen.findByText(/Sin señal: quedó guardado/)).toBeTruthy()
    expect(f.almacen.leer()).toEqual([expect.objectContaining({ id: '00000000-0000-4000-8000-000000000001', estado: 'pendiente' })])
    expect(screen.getByTestId('estado-L1').textContent).toBe('Guardado (2 de 2)')
    expect(screen.getByTestId('esperando-L1').textContent).toBe('Esperando señal para salir')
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
    await u.click(screen.getByTestId('guardar-seguir'))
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
    it('«Guardar» NO manda nada: lo tecleado queda en el aparato y dice que sigue valiendo el aprobado; sale con «Terminar»', async () => {
      const u = userEvent.setup()
      render(<ConteoFlujo fuente={con({ tipo: 'completo', aprobado: true, reconteo: true, reconteo_motivo: 'faltó la heladera' })} />)
      await entrarAlLugar(u)
      expect(screen.getByText('Reconteo: se manda completo.')).toBeTruthy()
      await teclear(u, '5')
      await u.click(screen.getByRole('button', { name: 'Listo ›' }))
      await u.click(screen.getByTestId('guardar-seguir'))
      expect(await screen.findByText(RECONTEO_A_MEDIAS)).toBeTruthy()
      expect(enviados).toHaveLength(0)
      // vuelve al lugar: lo tecleado sigue ahí (borrador); el completo sale con «Terminar conteo»
      await u.click(screen.getByRole('button', { name: /Estante del fondo/ })); await screen.findByTestId('pantalla-lugar')
      expect(screen.getByTestId('valor-p1').textContent).toContain('5')
      await u.click(screen.getByTestId('prod-p2'))
      await u.click(screen.getByRole('button', { name: 'No hay (0)' }))
      await u.click(screen.getByTestId('guardar-seguir'))
      await u.click(await screen.findByRole('button', { name: 'Terminar conteo de Barra' }))
      await u.click(screen.getByRole('button', { name: 'Sí, terminé' }))
      await waitFor(() => expect(enviados).toHaveLength(1))
      expect(enviados[0].envio.tipo).toBe('completo')
      expect(enviados[0].envio.lineas.map(l => l.producto_id)).toEqual(['p1', 'p2'])
    })
    it('reconteo pedido SIN aprobar: «Guardar» sigue mandando el parcial (nada que proteger)', async () => {
      const u = userEvent.setup()
      render(<ConteoFlujo fuente={con({ tipo: 'completo', aprobado: false, reconteo: true, reconteo_motivo: 'número raro' })} />)
      await entrarAlLugar(u)
      expect(screen.queryByText('Reconteo: se manda completo.')).toBeNull()
      await teclear(u, '5')
      await u.click(screen.getByRole('button', { name: 'Listo ›' }))
      await u.click(screen.getByTestId('guardar-seguir'))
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
// producto. Ahora va en una hoja fija abajo con «Guardar y seguir» (267), y el producto activo se desplaza a la vista.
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

  it('teclado, nombre del producto y «Guardar y seguir» viven en la hoja fija, aparte de la lista', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={conMuchos()} />)
    await entrarAlLugar(u)
    const hoja = await screen.findByTestId('hoja-conteo')
    expect(hoja.className).toBe('cnt-hoja')
    expect(hoja.contains(screen.getByTestId('teclado'))).toBe(true)
    expect(hoja.textContent).toContain('Producto ficticio 1')
    expect(hoja.contains(screen.getByTestId('guardar-seguir'))).toBe(true)
    expect(hoja.querySelector('[data-testid^="prod-"]')).toBeNull()
    expect(document.querySelector('.cnt-pie.fijo')).toBeNull()
    expect(screen.getByTestId('pantalla-lugar').style.getPropertyValue('--cnt-hoja-alto')).toMatch(/^\d+px$/)
  })

  // 302: se desplaza el renglón entero (con «No hay (0)» y «No está en este lugar»), no solo el botón: si no, la hoja los tapa
  it('tocar el 1.º, el 20.º y el último lo desplaza a la vista; «Listo» pasa al siguiente y también', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={conMuchos()} />)
    await entrarAlLugar(u)
    await screen.findByTestId('hoja-conteo')
    for (const n of [20, 46, 1]) {
      desplazados = []
      await u.click(screen.getByTestId(`prod-q${n}`))
      expect(desplazados).toContain(`renglon-q${n}`)
      expect(screen.getByTestId('hoja-conteo').textContent).toContain(`Producto ficticio ${n}`)
    }
    await u.click(screen.getByTestId('prod-q20'))
    desplazados = []
    await teclear(u, '3')
    await u.click(screen.getByRole('button', { name: 'Listo ›' }))
    await waitFor(() => expect(desplazados).toContain('renglon-q21'))
    expect(screen.getByTestId('hoja-conteo').textContent).toContain('Producto ficticio 21')
  })
})

// Buscador del lugar (14-dic): por si un producto quedó mal ordenado. Datos ficticios.
describe('ConteoFlujo · buscador del lugar', () => {
  const CON_NOMBRES = {
    ...CRUDO,
    lugares: [
      { ...CRUDO.lugares[0], productos: [
        { id: 'b1', nombre: 'Ron ficticio', unidad: 'botella', orden: 1 },
        { id: 'b2', nombre: 'Cerveza Pilsen', unidad: 'botella', orden: 2 },
        { id: 'b3', nombre: 'Tequila Don Julio', unidad: 'botella', orden: 3 },
        { id: 'b4', nombre: 'Jalapeño en lata', unidad: 'ud', orden: 4 },
        { id: 'b5', nombre: 'Agua tónica', unidad: 'ud', orden: 5 },
      ] },
      { id: 'L2', nombre: 'Cámara fría', orden: 2, envio: null, productos: [
        { id: 'c1', nombre: 'Limón ficticio', unidad: 'kg', orden: 1 },
      ] },
    ],
  }
  const conNombres = () => fuente({ catalogo: async () => ({ ok: true, data: parsearCatalogo(CON_NOMBRES)! }) })
  const visibles = () => screen.getAllByTestId(/^prod-/).map(b => b.getAttribute('data-testid'))
  let original: typeof Element.prototype.scrollIntoView
  beforeEach(() => { original = Element.prototype.scrollIntoView; Element.prototype.scrollIntoView = () => {} })
  afterEach(() => { Element.prototype.scrollIntoView = original })

  it('filtra sin tildes ni mayúsculas y por palabras parciales; mientras busca, la hoja del teclado se oculta', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={conNombres()} />)
    await entrarAlLugar(u)
    expect(visibles()).toHaveLength(5)
    await u.click(screen.getByRole('button', { name: /Buscar producto/ }))
    const campo = screen.getByRole('searchbox', { name: 'Buscar producto en este lugar' })
    expect(document.activeElement).toBe(campo)
    expect(screen.getByTestId('hoja-conteo').hidden).toBe(true)
    await u.type(campo, 'JALAPENO')
    expect(visibles()).toEqual(['prod-b4'])
    await u.clear(campo); await u.type(campo, 'pils')
    expect(visibles()).toEqual(['prod-b2'])
    await u.clear(campo); await u.type(campo, 'don jul')
    expect(visibles()).toEqual(['prod-b3'])
    await u.clear(campo); await u.type(campo, 'TÓNICA')
    expect(visibles()).toEqual(['prod-b5'])
    await u.clear(campo); await u.type(campo, 'vodka')
    expect(screen.queryAllByTestId(/^prod-/)).toHaveLength(0)
    expect(screen.getByTestId('buscador-resumen').textContent).toMatch(/Ningún producto de Estante del fondo/)
  })

  it('tocar un resultado lo abre en el teclado (igual que en la lista), cierra el buscador y vuelve la lista completa', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={conNombres()} />)
    await entrarAlLugar(u)
    await u.click(screen.getByRole('button', { name: /Buscar producto/ }))
    await u.type(screen.getByRole('searchbox'), 'don jul')
    await u.click(screen.getByTestId('prod-b3'))
    const hoja = screen.getByTestId('hoja-conteo')
    expect(hoja.hidden).toBe(false)
    expect(hoja.querySelector('.cnt-teclado-producto')?.textContent).toBe('Tequila Don Julio')
    expect(screen.getByTestId('prod-b3').className).toContain('activo')
    expect(screen.queryByRole('searchbox')).toBeNull()
    expect(visibles()).toHaveLength(5)
    // y se cuenta como siempre: el valor queda en ESE producto
    await teclear(u, '4')
    await u.click(screen.getByRole('button', { name: 'Listo ›' }))
    expect(screen.getByTestId('valor-b3').textContent).toContain('4')
  })

  it('«Cerrar» devuelve la lista completa sin perder lo tecleado; Enter abre el primer resultado', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={conNombres()} />)
    await entrarAlLugar(u)
    await teclear(u, '7')
    await u.click(screen.getByRole('button', { name: 'Listo ›' }))
    expect(screen.getByTestId('valor-b1').textContent).toContain('7')
    await u.click(screen.getByRole('button', { name: /Buscar producto/ }))
    await u.type(screen.getByRole('searchbox'), 'agua')
    expect(visibles()).toEqual(['prod-b5'])
    await u.click(screen.getByRole('button', { name: 'Cerrar' }))
    expect(visibles()).toHaveLength(5)
    expect(screen.getByTestId('valor-b1').textContent).toContain('7')
    expect(screen.getByTestId('hoja-conteo').hidden).toBe(false)
    await u.click(screen.getByRole('button', { name: /Buscar producto/ }))
    await u.type(screen.getByRole('searchbox'), 'pilsen{Enter}')
    expect(screen.getByTestId('hoja-conteo').querySelector('.cnt-teclado-producto')?.textContent).toBe('Cerveza Pilsen')
    expect(screen.getByTestId('valor-b1').textContent).toContain('7')
  })

  it('lo que está en OTRO lugar del área se muestra «Está en <lugar>», sin poder contarlo acá', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={conNombres()} />)
    await entrarAlLugar(u)
    await u.click(screen.getByRole('button', { name: /Buscar producto/ }))
    await u.type(screen.getByRole('searchbox'), 'limon')
    const otros = screen.getByTestId('buscador-otros')
    expect(otros.textContent).toContain('Limón ficticio')
    expect(otros.textContent).toContain('Está en Cámara fría')
    expect(otros.querySelector('button')).toBeNull()
    expect(screen.queryByTestId('prod-c1')).toBeNull()
  })
  it('«BARRA | COCINA» ARRIBA: con dos áreas se pasa a la otra sin volver al inicio y quien cuenta sigue elegido', async () => {
    const u = userEvent.setup()
    const pedidas: string[] = []
    const COCINA = { ...CRUDO, area: 'cocina', lugares: [{ ...CRUDO.lugares[0], id: 'C1', nombre: 'Cámara ficticia' }] }
    render(<ConteoFlujo fuente={fuente({ areas: ['barra', 'cocina'],
      catalogo: async a => { pedidas.push(a); return { ok: true, data: parsearCatalogo(a === 'cocina' ? COCINA : CRUDO)! } } })} />)
    await u.click(screen.getByRole('button', { name: 'Barra' }))
    await u.click(await screen.findByRole('button', { name: 'Ana P.' }))
    const tabs = screen.getAllByRole('tab')
    expect(tabs.map(t => t.textContent)).toEqual(['Barra', 'Cocina'])
    expect(tabs[0].getAttribute('aria-selected')).toBe('true')
    await u.click(screen.getByRole('tab', { name: 'Cocina' }))
    expect(await screen.findByRole('button', { name: /Cámara ficticia/ })).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Cocina' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByText('Ana P.')).toBeTruthy()          // «Cuenta: Ana P.», sin volver a «¿Quién cuenta?»
    expect(pedidas).toEqual(['barra', 'cocina'])
  })

  it('con UNA sola área no hay pestañas (entra directo)', async () => {
    render(<ConteoFlujo fuente={fuente()} />)
    await screen.findByRole('button', { name: 'Ana P.' })
    expect(screen.queryByRole('tablist')).toBeNull()
  })

  // 265: «Agregar a <lugar>»: el producto que falta se suma «por confirmar» y se cuenta enseguida.
  const AREA = [
    { id: 'p1', nombre: 'Ron ficticio', unidad: 'botella', lugares: ['Estante del fondo'] },
    { id: 'pT', nombre: 'Tequila ficticio', unidad: 'botella', lugares: [] },
    { id: 'pT2', nombre: 'Tequila reposado ficticio', unidad: 'botella', lugares: ['Heladera'] },
  ]
  it('«AGREGAR A <LUGAR>»: busca en el área (sin lo que ya está acá), lo suma, aparece en la lista y abre el teclado', async () => {
    const u = userEvent.setup()
    const agregar = vi.fn(async (_l: string, p: string) => ({ ok: true as const, data: { yaEstaba: false, producto: { id: p, nombre: 'Tequila ficticio', unidad: 'botella', orden: 3 } } }))
    render(<ConteoFlujo fuente={fuente({ productosArea: async () => ({ ok: true, data: AREA }), agregar })} />)
    await entrarAlLugar(u)
    await u.click(screen.getByRole('button', { name: /Buscar producto/ }))
    await u.type(screen.getByRole('searchbox'), 'tequila')
    await u.click(screen.getByRole('button', { name: '+ Agregar a Estante del fondo' }))
    expect(await screen.findByTestId('agregar-pT')).toBeTruthy()
    expect(screen.getByTestId('agregar-pT2').textContent).toContain('también en Heladera')
    expect(screen.queryByTestId('agregar-p1')).toBeNull()                       // Ron ya está en este lugar
    await u.click(screen.getByTestId('agregar-pT'))
    expect(agregar).toHaveBeenCalledWith('L1', 'pT', 'e1')
    const fila = await screen.findByTestId('prod-pT')
    expect(fila.className).toContain('activo')                                   // teclado abierto en el nuevo
    expect(screen.getByTestId('agregado-msg').textContent).toContain('Queda por confirmar para el jefe del área')
    expect(screen.queryByRole('searchbox')).toBeNull()
    // se cuenta enseguida y sale en el envío
    await teclear(u, '2')
    await u.click(screen.getByRole('button', { name: 'Listo ›' }))
    expect((await screen.findByTestId('valor-pT')).textContent).toContain('2')
  })

  it('sin señal no agrega: lo dice y el lugar queda igual', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente({ productosArea: async () => ({ ok: true, data: AREA }),
      agregar: async () => ({ ok: false, error: 'x', red: true }) })} />)
    await entrarAlLugar(u)
    await u.click(screen.getByRole('button', { name: /Buscar producto/ }))
    await u.type(screen.getByRole('searchbox'), 'tequila')
    await u.click(screen.getByRole('button', { name: '+ Agregar a Estante del fondo' }))
    await u.click(await screen.findByTestId('agregar-pT'))
    expect(await screen.findByText(SIN_SENAL_AGREGAR)).toBeTruthy()
    expect(screen.queryByTestId('prod-pT')).toBeNull()
  })

  it('sin `agregar` en la fuente (conteo con sesión) no hay botón de agregar', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrarAlLugar(u)
    await u.click(screen.getByRole('button', { name: /Buscar producto/ }))
    await u.type(screen.getByRole('searchbox'), 'tequila')
    expect(screen.queryByTestId('agregar')).toBeNull()
  })
})

vi.setConfig({ testTimeout: 15_000 })
