// @vitest-environment happy-dom
// Recetario PR 7 · «Ligar lo que se vende» en pantalla, contra una base de mentira que se porta como la 298 (lote con id
// del cliente, «repetido», vínculos con id). Datos ficticios. Muerden: lo que «se parece» no viene marcado · doble toque,
// corte de red y dos personas no ligan de más · deshacer dice lo que quedó · un manager no deshace lo de otro.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { saludCruda } from '../salud/saludFicticia.testutil'
import { parsearSalud } from '../salud/saludLogica'
import { parsearDeshecho, parsearLote, parsearVinculos } from './ventaLogica'

type FilaMandada = Record<string, unknown> & { codigo: string; destino: string }
const B = vi.hoisted(() => ({
  codigos: [] as { codigo: string; nombre: string; pct: number; vendidos: number }[],
  vinculos: new Map<string, { id: string; destino: string; lote?: string }>(),
  /** Vínculos con fecha futura: código → desde. */
  futuros: new Map<string, string>(),
  fichas: [] as { id: string; nombre: string; area: string; tipo: string }[],
  /** Si está, la lectura de Salud espera a que se resuelva. */
  esperas: [] as Promise<void>[],
  falla: false,
  /** Si está, ligar espera (la respuesta tarda). */
  tarda: null as null | Promise<void>,
  lotes: new Map<string, { filas: unknown[]; yo: boolean; res?: object }>(),
  /** Corre justo antes de la N-ésima lectura de vínculos (cuenta hacia atrás). */
  antesDeLeer: null as null | { en: number; f: () => void },
  mandados: [] as { lote: string; filas: unknown[] }[],
  /** null = contesta; 'antes' = se corta y no entró; 'despues' = entró y se perdió la respuesta. */
  corte: null as null | 'antes' | 'despues',
  rechazar: new Map<string, string>(),
  n: 0,
  deshacer: vi.fn(),
}))
vi.mock('../../../shared/api/recetarioVinculos', () => {
  const red = { ok: false, error: 'Sin señal: probá de nuevo cuando vuelva.', red: true }
  return {
    leerSalud: async () => {
      if (B.falla) return red
      const sin = B.codigos.filter(c => !B.vinculos.has(c.codigo))
      const con = B.codigos.filter(c => B.vinculos.has(c.codigo)).reduce((s, c) => s + c.pct, 0)
      await B.esperas.shift()
      return { ok: true, dato: parsearSalud(saludCruda({ sin_decidir: { codigos: sin.length, frena: 1 - con, items: sin } }, { con_decision: con })) }
    },
    leerVendidos: async () => null,
    leerVinculos: async () => { if (B.antesDeLeer && --B.antesDeLeer.en === 0) B.antesDeLeer.f(); return { ok: true, dato: parsearVinculos({
      local: 'l', hoy: '2026-12-23', codigos: [...[...B.vinculos].map(([codigo, x]) => ({ id: x.id, codigo, destino: x.destino, desde: null as string | null, lote: x.lote })),
        ...[...B.futuros].map(([codigo, desde]) => ({ id: `futuro-${codigo}`, codigo, destino: 'receta', desde, lote: 'otro' }))]
        .map(x => ({ ...x, receta: 'Plato A', porciones: 1, nombre_pos: x.codigo, nombre_pos_hoy: x.codigo, cambio_de_nombre: false })),
      lotes: [...B.lotes].map(([id, l]) => ({ id, tipo: 'venta', hecho_en: '2026-12-23T10:00:00Z', yo: l.yo, ligados: l.filas.length })),
    }) } },
    leerCandidatos: async () => ({ ok: true, dato: {
      fichas: B.fichas,
      productos: [{ id: 'px', nombre: 'Gaseosa Ficticia 330 ml', unidad: 'botella', area: 'barra', base: 'ml', contenido: 330 }],
    } }),
    ligarVenta: async (lote: string, _l: string, filas: FilaMandada[]) => {
      B.mandados.push({ lote, filas })
      if (B.corte === 'antes') return red
      await B.tarda
      const previo = B.lotes.get(lote)?.res
      if (previo) return { ok: true, dato: parsearLote({ ...previo, repetido: true }) }   // como la 298: lo del primer envío
      const repetido = B.lotes.has(lote)
      const res = filas.map((f, i) => {
        const motivo = B.rechazar.get(f.codigo)
        if (motivo) return { i: i + 1, codigo: f.codigo, resultado: 'rechazado', motivo }
        const antes = B.vinculos.get(f.codigo)
        if (!repetido) B.vinculos.set(f.codigo, { id: `v${++B.n}`, destino: f.destino === 'no_gasta' ? 'no_gasta' : 'receta', lote })
        return { i: i + 1, codigo: f.codigo, resultado: 'ligado', anteriores: antes ? [antes.id] : [] }
      })
      const bien = res.filter(r => r.resultado === 'ligado')
      const dato = { lote, ligados: bien.length, ya_estaban: 0, rechazados: res.length - bien.length, repetido, filas: res }
      if (!repetido) B.lotes.set(lote, { filas: bien, yo: true, res: dato })
      if (B.corte === 'despues' && !repetido) return red   // se pierde solo la primera respuesta
      return { ok: true, dato: parsearLote(dato) }
    },
    deshacerVinculos: (l: string) => B.deshacer(l),
  }
})
import LigarVenta from './LigarVenta'
import { olvidarBorradores } from './borrador'

const nada = () => {}
const abrir = async (rol = 'owner') => {
  render(<LigarVenta local="l" rol={rol} usuario="u" onOcupado={nada} onVolver={nada} />)
  await screen.findByTestId('con-decision')
}
const boton = () => screen.getByTestId('ligar') as HTMLButtonElement
const marca = (c: string) => within(screen.getByTestId(`fila-${c}`)).getByRole('checkbox') as HTMLInputElement
const mandados = () => B.mandados.map(m => m.filas.map(f => (f as FilaMandada).codigo))
beforeEach(() => {
  B.codigos = [
    { codigo: '1', nombre: 'PLATO A', pct: 0.4, vendidos: 10 }, { codigo: '2', nombre: 'PLATO BONITO GRANDE', pct: 0.3, vendidos: 5 },
    { codigo: '3', nombre: 'GASEOSA FICTICIA', pct: 0.2, vendidos: 9 }, { codigo: '4', nombre: 'PERSONAS', pct: 0, vendidos: 99 }, { codigo: '5', nombre: 'ALGO NUEVO', pct: 0.1, vendidos: 1 },
  ]
  B.vinculos.clear(); B.lotes.clear(); B.rechazar.clear(); B.futuros.clear(); B.mandados = []; B.corte = null; B.esperas = []; B.falla = false; B.antesDeLeer = null; B.tarda = null; olvidarBorradores()
  B.fichas = [{ id: 'fa', nombre: 'Plato A', area: 'cocina', tipo: 'plato' }, { id: 'fb', nombre: 'Plato Bonito', area: 'cocina', tipo: 'plato' }]; B.n = 0; B.deshacer.mockReset()
})
afterEach(cleanup)

describe('qué viene marcado', () => {
  it('solo «mismo nombre» y «no gasta producto»; un toque los liga en UN lote y dice cuánto subió', async () => {
    await abrir()
    expect(['1', '2', '3', '4', '5'].map(c => marca(c).checked)).toEqual([true, false, false, true, false])
    expect(boton().textContent).toBe('Ligar los 2 marcados · 40 % de la venta')
    fireEvent.click(boton())
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('2 ligados. La venta con decisión pasó de 0 % a 40 %.'))
    expect(mandados()).toEqual([['1', '4']])
    expect(screen.queryByTestId('fila-1')).toBeNull()
  })
  it('«Sí» marca la parecida y la que se vende tal cual, que va con su producto y cuánto lleva', async () => {
    await abrir()
    fireEvent.click(screen.getByRole('button', { name: 'Sí: PLATO BONITO GRANDE' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sí: GASEOSA FICTICIA' }))
    expect(B.mandados).toEqual([])
    expect(boton().textContent).toBe('Ligar los 4 marcados · 90 % de la venta')
    fireEvent.click(boton())
    await waitFor(() => expect(B.mandados.length).toBe(1))
    expect(B.mandados[0].filas).toContainEqual({ codigo: '3', destino: 'tal_cual', porciones: 1, producto_id: 'px', cantidad: 330, unidad: 'ml' })
  })
  it('«Decidir ▾»: pedir la ficha a Barra, y «Decidir después» no liga', async () => {
    await abrir()
    fireEvent.click(screen.getByRole('button', { name: 'Otra: ALGO NUEVO' }))
    fireEvent.click(screen.getByText(/pedirla a Cocina/)); fireEvent.click(screen.getByRole('button', { name: 'Barra' }))
    expect(marca('5').checked).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Otra: PLATO A' }))
    fireEvent.click(screen.getByText('Decidir después'))
    fireEvent.click(boton())
    await waitFor(() => expect(B.mandados.length).toBe(1))
    expect(B.mandados[0].filas).toEqual([{ codigo: '5', destino: 'pedir_ficha', porciones: 1, area: 'barra' }, { codigo: '4', destino: 'no_gasta', porciones: 1 }])
  })
  it('lo que la base rechaza queda en la lista, sin marcar y con su motivo', async () => {
    B.rechazar.set('1', 'ficha_no_existe')
    await abrir()
    fireEvent.click(boton())
    await waitFor(() => expect(screen.getByTestId('detalles').textContent).toContain('PLATO A: esa ficha ya no está en uso'))
    expect(marca('1').checked).toBe(false)
  })
})

it('el aviso se trae a la vista: con la lista bajada, el resultado y «Deshacer» quedarían arriba sin verse', async () => {
  const ver = vi.fn()
  const antes = Element.prototype.scrollIntoView
  Element.prototype.scrollIntoView = ver
  try {
    await abrir()
    expect(ver).not.toHaveBeenCalled()
    fireEvent.click(boton())
    await waitFor(() => expect(ver).toHaveBeenCalled())
  } finally { Element.prototype.scrollIntoView = antes }
})

describe('no se liga de más', () => {
  it('dos toques seguidos: una sola llamada', async () => {
    await abrir()
    act(() => { boton().click(); boton().click() })
    await screen.findByTestId('aviso')
    expect(B.mandados.length).toBe(1)
  })
  it('se corta y no entró: lo dice; el reintento de lo mismo va con el MISMO id', async () => {
    await abrir()
    B.corte = 'antes'
    fireEvent.click(boton())
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('puede que se haya ligado o que no'))
    B.corte = null
    fireEvent.click(boton())
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('2 ligados'))
    expect(B.mandados.length).toBe(2)
    expect(B.mandados[1]).toEqual(B.mandados[0])
  })
  it('se corta pero entró: lo encuentra en los lotes, repite el MISMO id para saber qué pasó y no liga dos veces', async () => {
    await abrir()
    B.corte = 'despues'
    fireEvent.click(boton())
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('Lo que mandaste sí llegó. 2 ligados.'))
    expect(within(screen.getByTestId('aviso')).getByRole('button', { name: 'Deshacer' })).toBeTruthy()
    expect(new Set(B.mandados.map(m => m.lote)).size).toBe(1)
    expect(B.n).toBe(2)
    expect(screen.queryByTestId('nota')).toBeNull()   // lo propio no se cuenta como de otra persona
  })
  it('otra persona decidió uno mientras tanto: ese no se manda, el resto sí, y se dice cuál', async () => {
    await abrir()
    B.vinculos.set('1', { id: 'de-otro', destino: 'receta' })
    fireEvent.click(boton())
    await waitFor(() => expect(screen.getByTestId('detalles').textContent).toContain('Otra persona acaba de decidir este código, y no se tocó: PLATO A.'))
    expect(mandados()).toEqual([['4']])
    expect(B.vinculos.get('1')!.id).toBe('de-otro')
  })
  it('se perdió la respuesta y la base había rechazado: dice cuál quedó sin ligar; con 0 ligados no es un aviso de éxito', async () => {
    for (const c of ['1', '4']) B.rechazar.set(c, 'ficha_no_existe')
    await abrir()
    B.corte = 'despues'
    fireEvent.click(boton())
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('No se ligó ninguno (abajo, por qué)'))
    expect(screen.getByTestId('aviso').className).toContain('error')
    expect(screen.getByTestId('detalles').textContent).toContain('PLATO A: esa ficha ya no está en uso')
    expect(within(screen.getByTestId('aviso')).queryByRole('button', { name: 'Deshacer' })).toBeNull()
  })
  it('vuelve la señal y se toca a la vez: no se cruzan ni explota', async () => {
    await abrir()
    B.corte = 'antes'
    fireEvent.click(boton())
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('puede que'))
    B.corte = null
    const fallas: unknown[] = []
    const anotar = (e: unknown) => { fallas.push(e) }
    process.on('unhandledRejection', anotar)
    act(() => { window.dispatchEvent(new Event('online')); boton().click() })
    expect(boton().textContent).toBe('Comprobando si entró…')
    await waitFor(() => expect(boton().textContent).toContain('Ligar los 2'))
    fireEvent.click(boton())
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('2 ligados'))
    process.off('unhandledRejection', anotar)
    expect(fallas).toEqual([])
    expect(B.n).toBe(2)
  })
  // El primer envío «se corta»; `llega` lo hace entrar después, como un pedido que quedó en el camino.
  async function cortado() {
    await abrir()
    B.corte = 'antes'
    fireEvent.click(boton())
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('puede que'))
    await waitFor(() => expect(boton().disabled).toBe(false))
    B.corte = null
    const viejo = B.mandados[0]
    const llega = () => {
      const res = (viejo.filas as FilaMandada[]).map((f, i) => { B.vinculos.set(f.codigo, { id: `v${++B.n}`, destino: 'receta', lote: viejo.lote }); return { i: i + 1, codigo: f.codigo, resultado: 'ligado', anteriores: [] } })
      B.lotes.set(viejo.lote, { filas: res, yo: true, res: { lote: viejo.lote, ligados: res.length, filas: res } })
    }
    return { viejo, llega }
  }
  it('el lote propio entra entre las dos lecturas del reintento: lo cuenta como propio, no como de otra persona', async () => {
    const { llega } = await cortado()
    B.antesDeLeer = { en: 2, f: llega }
    fireEvent.click(boton())
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('Lo que mandaste sí llegó. 2 ligados'))
    expect(document.body.textContent).not.toContain('Otra persona')
    expect(B.n).toBe(2)
  })
  it('se manda otra cosa con un envío sin respuesta: mismo id, así el viejo que llega tarde ya no puede ligar', async () => {
    const { viejo } = await cortado()
    fireEvent.click(marca('1'))
    fireEvent.click(boton())
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('1 ligado'))
    expect(B.mandados[1]).toEqual({ lote: viejo.lote, filas: [{ codigo: '4', destino: 'no_gasta', porciones: 1 }] })
    expect(B.vinculos.has('1')).toBe(false)
  })
  it('…y si el viejo llegó primero, dice qué quedó ligado y conserva lo nuevo marcado', async () => {
    const { llega } = await cortado()
    fireEvent.click(marca('1'))
    fireEvent.click(screen.getByRole('button', { name: 'Sí: PLATO BONITO GRANDE' }))
    let soltar = () => {}
    B.tarda = new Promise<void>(ok => { soltar = ok })
    fireEvent.click(boton())
    await waitFor(() => expect(B.mandados.length).toBe(2))
    llega()
    await act(async () => { soltar() })
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('Entró un envío tuyo de antes. 2 ligados'))
    expect(screen.getByTestId('detalles').textContent).toContain('Quedó ligado: 1, 4.')
    expect(marca('2').checked).toBe(true)
    expect(B.vinculos.has('2')).toBe(false)
  })
  it('sin señal no se liga', async () => {
    await abrir()
    act(() => { window.dispatchEvent(new Event('offline')) })
    expect(boton().disabled).toBe(true)
    expect(screen.getByText(/Sin señal: ves la última lista/)).toBeTruthy()
    act(() => { window.dispatchEvent(new Event('online')) })
  })
})

// Reemplaza la ficha de un código por otra igual (otro id) y hace releer con «Deshacer» de un lote cualquiera.
async function releer() {
  B.deshacer.mockResolvedValue({ ok: true, dato: parsearDeshecho({ deshechos: 1, quedaron: [] }) })
  fireEvent.click(within(screen.getByTestId('ultimos-lotes')).getAllByRole('button', { name: 'Deshacer' })[0])
  await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('1 deshecho'))
}
describe('lo aceptado queda fijo', () => {
  const otras = () => [{ id: 'nueva-a', nombre: 'Plato A', area: 'cocina', tipo: 'plato' }, { id: 'nueva-b', nombre: 'Plato Bonito Grande Especial', area: 'cocina', tipo: 'plato' }]
  beforeEach(() => { B.lotes.set('viejo', { filas: [1], yo: true }) })
  it('«Sí» y releer con otras fichas: se liga la que se aceptó, y la que venía marcada sola se desmarca y lo dice', async () => {
    await abrir()
    fireEvent.click(screen.getByRole('button', { name: 'Sí: PLATO BONITO GRANDE' }))
    B.fichas = otras()
    await releer()
    expect([marca('1').checked, marca('2').checked]).toEqual([false, true])
    expect(screen.getByTestId('nota').textContent).toContain('La propuesta cambió al releer la lista y quedó sin marcar, para que la mires: PLATO A.')
    fireEvent.click(boton())
    await waitFor(() => expect(B.mandados.length).toBe(1))
    expect(B.mandados[0].filas.map(f => [(f as FilaMandada).codigo, (f as FilaMandada).receta_id])).toEqual([['2', 'fb'], ['4', undefined]])
  })
  it.each([
    ['la casilla', () => { fireEvent.click(marca('1')); fireEvent.click(marca('1')) }],
    ['«Marcar todos»', () => { fireEvent.click(screen.getByText('Desmarcar todos')); fireEvent.click(screen.getByText('Marcar todos')) }],
  ])('%s también fija lo que se veía', async (_n, tocar) => {
    await abrir()
    tocar()
    B.fichas = otras()
    await releer()
    fireEvent.click(boton())
    await waitFor(() => expect(B.mandados.length).toBe(1))
    expect(B.mandados[0].filas[0]).toMatchObject({ codigo: '1', receta_id: 'fa' })
  })
  it('una lectura vieja que llega tarde no repone lo que ya se ligó', async () => {
    await abrir()
    B.falla = true
    await releer()                                               // la relectura falla: queda el botón «Reintentar»
    B.falla = false
    let soltar = () => {}
    B.esperas = [new Promise<void>(ok => { soltar = ok })]
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))   // lee la lista de antes y se demora
    fireEvent.click(boton())
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('2 ligados'))
    await act(async () => { soltar() })
    expect(screen.queryByTestId('fila-1')).toBeNull()
    expect(screen.getByTestId('con-decision').textContent).toBe('40 %')
  })
})

describe('salir no pierde nada', () => {
  it('lo elegido sigue al volver, y lo dice; otro usuario no lo ve', async () => {
    await abrir()
    fireEvent.click(screen.getByRole('button', { name: 'Sí: PLATO BONITO GRANDE' }))
    cleanup()
    await abrir()
    expect(marca('2').checked).toBe(true)
    expect(screen.getByTestId('retomadas').textContent).toContain('1 decisión sin mandar')
    cleanup()
    render(<LigarVenta local="l" rol="owner" usuario="otro" onOcupado={nada} onVolver={nada} />)
    await screen.findByTestId('con-decision')
    expect(marca('2').checked).toBe(false)
  })
  it('salir mientras liga: al volver comprueba si entró y lo cuenta con su «Deshacer»', async () => {
    await abrir()
    let soltar = () => {}
    B.tarda = new Promise<void>(ok => { soltar = ok })
    fireEvent.click(boton())
    await waitFor(() => expect(B.mandados.length).toBe(1))
    cleanup()
    await act(async () => { soltar() })
    B.tarda = null
    await abrir()
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('Lo que mandaste sí llegó. 2 ligados'))
    expect(B.n).toBe(2)
  })
  it('salir durante la relectura: al volver se cuenta igual lo que no se ligó', async () => {
    B.rechazar.set('1', 'ficha_no_existe')
    await abrir()
    let soltar = () => {}
    B.esperas = [new Promise<void>(ok => { soltar = ok })]
    fireEvent.click(boton())
    await waitFor(() => expect(B.esperas.length).toBe(0))   // ya ligó; está releyendo
    cleanup()
    await act(async () => { soltar() })
    await abrir()
    await waitFor(() => expect(screen.getByTestId('detalles').textContent).toContain('PLATO A: esa ficha ya no está en uso'))
    expect(B.n).toBe(1)
  })
  it('cerrar o recargar con decisiones sin mandar: pregunta el navegador', async () => {
    await abrir()
    const cerrar = () => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented }
    expect(cerrar()).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Sí: PLATO BONITO GRANDE' }))
    expect(cerrar()).toBe(true)
  })
})

describe('deshacer y cambiar', () => {
  it('deshacer dice lo que quedó como estaba', async () => {
    B.lotes.set('viejo', { filas: [1, 2, 3], yo: false })
    B.deshacer.mockResolvedValue({ ok: true, dato: parsearDeshecho({ deshechos: 2, quedaron: [{ i: 1, motivo: 'cambio_despues' }] }) })
    await abrir()
    fireEvent.click(within(screen.getByTestId('ultimos-lotes')).getByRole('button', { name: 'Deshacer' }))
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('2 deshechos; 1 quedó como está: 1 se cambió después.'))
    expect(B.deshacer).toHaveBeenCalledWith('viejo')
  })
  it('el manager no tiene «Deshacer» en el lote de otro; en el suyo sí', async () => {
    B.lotes.set('de-otro', { filas: [1], yo: false })
    await abrir('manager')
    expect(within(screen.getByTestId('ultimos-lotes')).queryByRole('button')).toBeNull()
    cleanup()
    B.lotes.set('mio', { filas: [1], yo: true })
    await abrir('manager')
    expect(within(screen.getByTestId('ultimos-lotes')).getAllByRole('button').length).toBe(1)
  })
  it('«Ya decididos»: el cambio pide desde cuándo y manda solo ese código', async () => {
    B.vinculos.set('9', { id: 'v9', destino: 'receta' })
    await abrir()
    fireEvent.click(screen.getByRole('button', { name: /Ya decididos 1/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar: 9' }))
    fireEvent.click(screen.getByText('Buscar otra ficha…'))
    fireEvent.click(screen.getByRole('button', { name: /Plato Bonito/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Desde ese día' }))
    fireEvent.click(boton())
    await waitFor(() => expect(B.mandados.length).toBe(1))
    expect(B.mandados[0].filas).toEqual([{ codigo: '9', destino: 'receta', porciones: 1, desde: '2026-12-23', receta_id: 'fb', sugerencia: 'manual' }])
  })
  const cambiarA = () => {
    fireEvent.click(screen.getByRole('button', { name: /Ya decididos/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar: 9' }))
    fireEvent.click(screen.getByText('Buscar otra ficha…'))
    fireEvent.click(screen.getByRole('button', { name: /Plato Bonito/ }))
  }
  it('«Ya decididos»: si otra persona lo cambió, se desmarca y el segundo toque no lo pisa', async () => {
    B.vinculos.set('9', { id: 'v9', destino: 'receta' })
    await abrir()
    cambiarA()
    fireEvent.click(screen.getByRole('button', { name: 'Desde ese día' }))
    B.vinculos.set('9', { id: 'de-otro', destino: 'no_gasta' })
    fireEvent.click(boton())
    await waitFor(() => expect(screen.getByTestId('detalles').textContent).toContain('no se tocó: 9'))
    expect(screen.queryByTestId('ligar')).toBeNull()
    expect(screen.queryByTestId('cambio')).toBeNull()
    expect(B.mandados).toEqual([])
  })
  it('…y se desmarca aunque la relectura falle: no depende de volver a leer', async () => {
    B.vinculos.set('9', { id: 'v9', destino: 'receta' })
    await abrir()
    cambiarA()
    fireEvent.click(screen.getByRole('button', { name: 'Desde ese día' }))
    B.vinculos.set('9', { id: 'de-otro', destino: 'no_gasta' })
    B.falla = true
    fireEvent.click(boton())
    await waitFor(() => expect(screen.getByTestId('detalles').textContent).toContain('no se tocó: 9'))
    expect(screen.queryByTestId('cambio')).toBeNull()
  })
  it('un cambio programado: avisa antes que se da de baja, en la hoja y en la fila', async () => {
    B.vinculos.set('9', { id: 'v9', destino: 'receta' }); B.futuros.set('9', '2027-01-05')
    await abrir()
    cambiarA()
    expect(screen.getByTestId('futuros').textContent).toContain('se da de baja: Plato A · desde el 05/01/2027')
    fireEvent.click(screen.getByRole('button', { name: 'Desde ese día' }))
    expect(screen.getByTestId('cambio').textContent).toContain('se da de baja lo programado: Plato A · desde el 05/01/2027')
  })
})

it('250 filas: se dibujan y marcar una responde', async () => {
  B.codigos = Array.from({ length: 250 }, (_, i) => ({ codigo: `c${i}`, nombre: `PLATO BONITO ${i}`, pct: 0.004, vendidos: 1 }))
  await abrir()
  expect(screen.getAllByTestId(/^fila-/).length).toBe(250)
  fireEvent.click(marca('c249'))
  expect(boton().textContent).toContain('Ligar el marcado')
})
