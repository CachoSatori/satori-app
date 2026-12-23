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
  vinculos: new Map<string, { id: string; destino: string }>(),
  lotes: new Map<string, { filas: unknown[]; yo: boolean }>(),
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
      const sin = B.codigos.filter(c => !B.vinculos.has(c.codigo))
      const con = B.codigos.filter(c => B.vinculos.has(c.codigo)).reduce((s, c) => s + c.pct, 0)
      return { ok: true, dato: parsearSalud(saludCruda({ sin_decidir: { codigos: sin.length, frena: 1 - con, items: sin } }, { con_decision: con })) }
    },
    leerVendidos: async () => null,
    leerVinculos: async () => ({ ok: true, dato: parsearVinculos({
      local: 'l', hoy: '2026-12-23', codigos: [...B.vinculos].map(([codigo, x]) => ({ id: x.id, codigo, destino: x.destino, receta: 'Plato A', porciones: 1, desde: null,
        nombre_pos: codigo, nombre_pos_hoy: codigo, cambio_de_nombre: false })),
      lotes: [...B.lotes].map(([id, l]) => ({ id, tipo: 'venta', hecho_en: '2026-12-23T10:00:00Z', yo: l.yo, ligados: l.filas.length })),
    }) }),
    leerCandidatos: async () => ({ ok: true, dato: {
      fichas: [{ id: 'fa', nombre: 'Plato A', area: 'cocina', tipo: 'plato' }, { id: 'fb', nombre: 'Plato Bonito', area: 'cocina', tipo: 'plato' }],
      productos: [{ id: 'px', nombre: 'Gaseosa Ficticia 330 ml', unidad: 'botella', area: 'barra', base: 'ml', contenido: 330 }],
    } }),
    ligarVenta: async (lote: string, _l: string, filas: FilaMandada[]) => {
      B.mandados.push({ lote, filas })
      if (B.corte === 'antes') return red
      const repetido = B.lotes.has(lote)
      const res = filas.map((f, i) => {
        const motivo = B.rechazar.get(f.codigo)
        if (motivo) return { i: i + 1, codigo: f.codigo, resultado: 'rechazado', motivo }
        const antes = B.vinculos.get(f.codigo)
        if (!repetido) B.vinculos.set(f.codigo, { id: `v${++B.n}`, destino: f.destino === 'no_gasta' ? 'no_gasta' : 'receta' })
        return { i: i + 1, codigo: f.codigo, resultado: 'ligado', anteriores: antes ? [antes.id] : [] }
      })
      const bien = res.filter(r => r.resultado === 'ligado')
      if (!repetido) B.lotes.set(lote, { filas: bien, yo: true })
      if (B.corte === 'despues') return red
      return { ok: true, dato: parsearLote({ lote, ligados: bien.length, ya_estaban: 0, rechazados: res.length - bien.length, repetido, filas: res }) }
    },
    deshacerVinculos: (l: string) => B.deshacer(l),
  }
})
import LigarVenta from './LigarVenta'

const abrir = async (rol = 'owner') => {
  render(<LigarVenta local="l" rol={rol} onOcupado={() => {}} onVolver={() => {}} />)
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
  B.vinculos.clear(); B.lotes.clear(); B.rechazar.clear(); B.mandados = []; B.corte = null; B.n = 0; B.deshacer.mockReset()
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
  it('se corta pero entró: lo encuentra en los lotes, lo dice con «Deshacer» y no lo manda de nuevo', async () => {
    await abrir()
    B.corte = 'despues'
    fireEvent.click(boton())
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('Lo que mandaste sí llegó: 2 ligados.'))
    expect(within(screen.getByTestId('aviso')).getByRole('button', { name: 'Deshacer' })).toBeTruthy()
    expect(B.mandados.length).toBe(1)
  })
  it('otra persona decidió uno mientras tanto: ese no se manda, el resto sí, y se dice cuál', async () => {
    await abrir()
    B.vinculos.set('1', { id: 'de-otro', destino: 'receta' })
    fireEvent.click(boton())
    await waitFor(() => expect(screen.getByTestId('detalles').textContent).toContain('Otra persona acaba de decidir este código, y no se tocó: PLATO A.'))
    expect(mandados()).toEqual([['4']])
    expect(B.vinculos.get('1')!.id).toBe('de-otro')
  })
  it('sin señal no se liga', async () => {
    await abrir()
    act(() => { window.dispatchEvent(new Event('offline')) })
    expect(boton().disabled).toBe(true)
    expect(screen.getByText(/Sin señal: ves la última lista/)).toBeTruthy()
    act(() => { window.dispatchEvent(new Event('online')) })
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
})

it('250 filas: se dibujan y marcar una responde', async () => {
  B.codigos = Array.from({ length: 250 }, (_, i) => ({ codigo: `c${i}`, nombre: `PLATO BONITO ${i}`, pct: 0.004, vendidos: 1 }))
  await abrir()
  expect(screen.getAllByTestId(/^fila-/).length).toBe(250)
  fireEvent.click(marca('c249'))
  expect(boton().textContent).toContain('Ligar el marcado')
})
