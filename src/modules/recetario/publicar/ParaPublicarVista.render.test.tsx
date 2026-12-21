// @vitest-environment happy-dom
// Recetario → «Para publicar» en pantalla, por rol. Datos ficticios. Las funciones de la 292 se reemplazan por dobles;
// la lógica (qué viene marcado, textos) es la de la app.
//   · 8 sin aviso + 1 con aviso: vienen 8 marcadas; un toque = UNA llamada con las 8 y UN lote; «Deshacer» manda ese lote.
//   · RC-11: la fila que la base no publica porque la revisó quien publica se explica en palabras.
//   · «desde la tablet» (G-037 #437) · «Sacar de uso» para «No se hace más» · el manager solo mira.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { parsearPropuestas, type ListaPropuestas } from './publicarLogica'
import { propuestaCruda } from './propuestasFicticias.testutil'

const H = vi.hoisted(() => ({
  lista: null as unknown as ListaPropuestas,
  publicar: vi.fn(),
  deshacer: vi.fn(),
  devolver: vi.fn(),
  sacar: vi.fn(),
  activar: vi.fn(),
}))
vi.mock('../../../shared/api/recetarioPublicar', () => ({
  misLocales: async () => ['santa-teresa'],
  leerPropuestas: async () => ({ ok: true, dato: H.lista }),
  nuevoIdLote: () => 'lote-ficticio-1',
  publicarLote: (...a: unknown[]) => H.publicar(...a),
  deshacerLote: (...a: unknown[]) => H.deshacer(...a),
  devolverPropuesta: (...a: unknown[]) => H.devolver(...a),
  sacarDeUso: (...a: unknown[]) => H.sacar(...a),
  activarEnLocal: (...a: unknown[]) => H.activar(...a),
}))

import ParaPublicarVista from './ParaPublicarVista'

function armar(puede: boolean, extra: Record<string, unknown>[] = []) {
  const ocho = Array.from({ length: 8 }, (_, i) => propuestaCruda({
    id: `p${i}`, receta: { id: `r${i}`, nombre: `Plato ${String.fromCharCode(65 + i)}`, area: 'cocina', tipo: 'plato' }, venta_pct: 9 - i,
  }))
  const conAviso = propuestaCruda({ id: 'pz', receta: { id: 'rz', nombre: 'Trago T', area: 'barra', tipo: 'plato' }, venta_pct: 0.5,
    aparato: null, avisos: [{ tipo: 'dudas', detalle: 1 }] })
  return parsearPropuestas({ local: 'santa-teresa', puede_publicar: puede, propuestas: [...ocho, conAviso, ...extra], lotes: [] })!
}

beforeEach(() => {
  for (const f of [H.publicar, H.deshacer, H.devolver, H.sacar, H.activar]) f.mockReset()
})
afterEach(cleanup)

describe('Para publicar · dueño o contador', () => {
  it('vienen 8 marcadas; la del aviso no; un toque publica las 8 en UN lote y «Deshacer» manda ese lote', async () => {
    H.lista = armar(true)
    H.publicar.mockResolvedValue({ ok: true, dato: { lote: 'lote-ficticio-1', publicadas: 8, repetido: false,
      filas: Array.from({ length: 8 }, (_, i) => ({ propuesta: `p${i}`, resultado: 'publicada' })) } })
    H.deshacer.mockResolvedValue({ ok: true, dato: { deshechos: 8, cambiadosDespues: 0, yaDeshecho: false } })
    render(<ParaPublicarVista />)
    const boton = await screen.findByTestId('publicar-marcadas')
    expect(boton.textContent).toBe('Publicar las 8 marcadas')
    expect((screen.getByTestId('marca-pz') as HTMLInputElement).checked).toBe(false)
    for (let i = 0; i < 8; i++) expect((screen.getByTestId(`marca-p${i}`) as HTMLInputElement).checked).toBe(true)
    expect(screen.getByText('La que tiene aviso se abre aparte.')).toBeTruthy()

    fireEvent.click(boton)
    await screen.findByText('8 fichas publicadas.')
    expect(H.publicar).toHaveBeenCalledTimes(1)
    const [lote, local, ids, tipo] = H.publicar.mock.calls[0]
    expect(lote).toBe('lote-ficticio-1')
    expect(local).toBe('santa-teresa')
    expect([...(ids as string[])].sort()).toEqual(['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'])
    expect(tipo).toBeNull()

    fireEvent.click(within(screen.getByTestId('aviso')).getByText('Deshacer'))
    await screen.findByText('8 fichas volvieron a «Para publicar».')
    expect(H.deshacer).toHaveBeenCalledWith('lote-ficticio-1')
  })

  it('RC-11: la que revisó quien publica se explica en palabras, sin el código de la base', async () => {
    H.lista = armar(true)
    H.publicar.mockResolvedValue({ ok: true, dato: { lote: 'lote-ficticio-1', publicadas: 7, repetido: false,
      filas: [...Array.from({ length: 7 }, (_, i) => ({ propuesta: `p${i}`, resultado: 'publicada' })), { propuesta: 'p7', resultado: 'la_reviso_quien_publica' }] } })
    render(<ParaPublicarVista />)
    fireEvent.click(await screen.findByTestId('publicar-marcadas'))
    const filas = await screen.findByTestId('filas-lote')
    expect(filas.textContent).toMatch(/Plato H: No la publicaste porque la revisaste vos/)
    expect(filas.textContent).not.toMatch(/la_reviso/)
    // y no vuelve a venir marcada (si no, el próximo toque choca otra vez con RC-11)
    await waitFor(() => expect((screen.getByTestId('marca-p7') as HTMLInputElement).checked).toBe(false))
    expect(within(screen.getByTestId('propuesta-p7')).getByTestId('la-revisaste')).toBeTruthy()
  })

  it('«desde la tablet» en la fila y en el detalle; la mandada con usuario no lo dice', async () => {
    H.lista = armar(true)
    render(<ParaPublicarVista />)
    await screen.findByTestId('publicar-marcadas')
    expect(within(screen.getByTestId('propuesta-p0')).queryByTestId('desde-tablet')).not.toBeNull()
    expect(within(screen.getByTestId('propuesta-pz')).queryByTestId('desde-tablet')).toBeNull()
    fireEvent.click(screen.getByTestId('propuesta-p0'))
    expect(screen.getByTestId('detalle-tablet').textContent).toBe('desde la tablet')
  })

  it('una ficha ya publicada pregunta «¿Qué es este cambio?» y manda la respuesta', async () => {
    H.lista = armar(true, [propuestaCruda({ id: 'pv', receta: { id: 'rv', nombre: 'Plato V', area: 'cocina', tipo: 'plato' }, requiere_tipo_cambio: true })])
    H.publicar.mockResolvedValue({ ok: true, dato: { lote: 'lote-ficticio-1', publicadas: 9, repetido: false, filas: [] } })
    render(<ParaPublicarVista />)
    fireEvent.click(await screen.findByTestId('publicar-marcadas'))
    const dlg = await screen.findByTestId('pregunta-cambio')
    expect(H.publicar).not.toHaveBeenCalled()
    fireEvent.click(within(dlg).getByText(/Corrige un error/))
    await waitFor(() => expect(H.publicar).toHaveBeenCalledTimes(1))
    expect(H.publicar.mock.calls[0][3]).toBe('corrige_error')
    expect((H.publicar.mock.calls[0][2] as string[])).toHaveLength(9)
  })

  it('«No se hace más»: no se publica; «Sacar de uso» apaga la receta en el local y cierra la revisión', async () => {
    H.lista = armar(true, [propuestaCruda({ id: 'pn', receta: { id: 'rn', nombre: 'Plato N', area: 'cocina', tipo: 'plato' },
      accion: 'no_se_hace_mas', ahora: { lineas: [], dudas: [] }, avisos: [{ tipo: 'no_se_hace_mas' }] })])
    H.sacar.mockResolvedValue({ ok: true, dato: true })
    render(<ParaPublicarVista />)
    await screen.findByTestId('publicar-marcadas')
    expect((screen.getByTestId('marca-pn') as HTMLInputElement).disabled).toBe(true)
    fireEvent.click(screen.getByTestId('propuesta-pn'))
    const det = screen.getByTestId('propuesta-detalle')
    expect(within(det).queryByText('Publicar')).toBeNull()
    fireEvent.click(within(det).getByText('Sacar de uso'))
    fireEvent.click(within(det).getByText('Sí, sacar de uso'))
    await screen.findByText(/quedó fuera de uso en Santa Teresa/)
    expect(H.sacar).toHaveBeenCalledWith('rn', 'santa-teresa', 'pn', 'Sacada de uso: el jefe dice que ya no se hace')
  })

  it('«Devolver» con un motivo de un toque', async () => {
    H.lista = armar(true)
    H.devolver.mockResolvedValue({ ok: true, dato: true })
    render(<ParaPublicarVista />)
    await screen.findByTestId('publicar-marcadas')
    fireEvent.click(screen.getByTestId('propuesta-p0'))
    fireEvent.click(screen.getByText('Devolver a Jefe Ficticio'))
    fireEvent.click(screen.getByText('Falta un ingrediente'))
    await screen.findByText(/volvió a Jefe Ficticio/)
    expect(H.devolver).toHaveBeenCalledWith('p0', 'Falta un ingrediente')
  })
})

describe('Para publicar · manager', () => {
  it('solo mira: sin marcas, sin «Publicar» ni «Devolver»', async () => {
    H.lista = armar(false)
    render(<ParaPublicarVista />)
    await screen.findByTestId('solo-mirar')
    expect(screen.queryByTestId('publicar-marcadas')).toBeNull()
    expect(screen.queryByTestId('marca-p0')).toBeNull()
    fireEvent.click(screen.getByTestId('propuesta-p0'))
    expect(screen.queryByText(/Devolver a/)).toBeNull()
    expect(screen.queryByText('Publicar')).toBeNull()
  })
})
