// @vitest-environment happy-dom
// «📥 Importar fichas» (R3, RPC de la 248). La API se reemplaza: se prueba que un archivo inválido NO se manda, que el
// resumen previo coincide con el lote, la confirmación y el resultado. Datos ficticios.
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { loteFicticio } from '../recetario/importar/loteFicticio.testutil'
import { resumenPrevio } from '../recetario/importar/validarLote'

const H = vi.hoisted(() => ({ importarLote: vi.fn(), getCorridas: vi.fn(), getDudasCorrida: vi.fn() }))
vi.mock('../../shared/api/recetarioImportar', () => ({
  importarLote: H.importarLote, getCorridas: H.getCorridas, getDudasCorrida: H.getDudasCorrida,
}))

import RecetarioImportar from './RecetarioImportar'

const archivo = (texto: string, nombre = 'lote.json') => new File([texto], nombre, { type: 'application/json' })
const subir = async (f: File) => {
  const input = screen.getByLabelText('Archivo del lote') as HTMLInputElement
  await userEvent.upload(input, f)
}

beforeEach(() => {
  H.importarLote.mockReset().mockResolvedValue({ ok: true, dato: {
    corrida: 9, fichas: 4, referidas: 1, rechazadas: 0, completas: 1, por_completar: 1, dudosas: 2,
    resultados: { creada: 4, publicada: 1, conflicto_borrador_a_mano: 0 }, insumos_creados: 2, insumos_en_conflicto: 0, no_vinieron: 0 } })
  H.getCorridas.mockReset().mockResolvedValue({ ok: true, dato: [
    { id: 3, hecho_por: 'u-ficticio', hecho_en: '2026-12-18T22:15:49Z', formato: 'satori-fichas-2027/v1', huella_lote: 'x',
      resumen: { fichas: 4, completas: 1, por_completar: 1, dudosas: 2, resultados: { sin_cambios: 5 } }, quien: 'Persona Ficticia' },
  ] })
  H.getDudasCorrida.mockReset().mockResolvedValue({ ok: true, dato: { fichas: 5, por_tipo: { unidad_desconocida: 1 } } })
})
afterEach(cleanup)

describe('Importar fichas', () => {
  it('muestra el historial de corridas', async () => {
    render(<RecetarioImportar />)
    const h = await screen.findByTestId('historial')
    expect(h.textContent).toContain('Persona Ficticia')
    expect(h.textContent).toContain('Sin cambios 5')
  })

  it.each([
    ['JSON roto', '{"formato":'],
    ['otro JSON', JSON.stringify({ hola: 'mundo' })],
    ['lote con unidad fuera de la tabla', JSON.stringify((() => { const l = loteFicticio(); (l.fichas[0].lineas[0] as { unidad: unknown }).unidad = '1'; return l })())],
  ])('%s: avisa y NO lo manda (ni deja el botón Importar)', async (_n, texto) => {
    render(<RecetarioImportar />)
    await subir(archivo(texto))
    expect(await screen.findByTestId('lote-invalido')).toBeTruthy()
    expect(screen.queryByTestId('resumen-previo')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Importar' })).toBeNull()
    expect(H.importarLote).not.toHaveBeenCalled()
  })

  it('archivo que no es texto UTF-8: no lo manda', async () => {
    render(<RecetarioImportar />)
    await userEvent.upload(screen.getByLabelText('Archivo del lote') as HTMLInputElement,
      new File([new Uint8Array([0xff, 0xfe, 0xc3, 0x28])], 'lote.json'))
    expect(await screen.findByTestId('lote-invalido')).toBeTruthy()
    expect(H.importarLote).not.toHaveBeenCalled()
  })

  it('el resumen previo coincide con el lote (y el md5 con el del archivo)', async () => {
    const l = loteFicticio()
    const texto = JSON.stringify(l)
    const r = resumenPrevio(l)
    render(<RecetarioImportar />)
    await subir(archivo(texto))
    await screen.findByTestId('resumen-previo')
    expect(screen.getByTestId('previo-fichas').textContent).toBe(String(r.fichas))
    expect(screen.getByTestId('previo-completas').textContent).toBe(String(r.completas))
    expect(screen.getByTestId('previo-por-completar').textContent).toBe(String(r.por_completar))
    expect(screen.getByTestId('previo-dudosas').textContent).toBe(String(r.dudosas))
    for (const a of r.por_area) {
      const celdas = Array.from(screen.getByTestId(`previo-area-${a.area}`).querySelectorAll('td')).map(td => td.textContent)
      expect(celdas.slice(1)).toEqual([a.fichas, a.completas, a.por_completar, a.dudosas].map(String))
    }
    expect(screen.getByTestId('md5').textContent).toBe(createHash('md5').update(texto).digest('hex'))
    expect(H.importarLote).not.toHaveBeenCalled()      // elegir el archivo no importa nada
  })

  it('«Importar» pide confirmación; «Cancelar» no manda nada', async () => {
    render(<RecetarioImportar />)
    await subir(archivo(JSON.stringify(loteFicticio())))
    await userEvent.click(await screen.findByRole('button', { name: 'Importar' }))
    expect(screen.getByTestId('confirmar')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(screen.queryByTestId('confirmar')).toBeNull()
    expect(H.importarLote).not.toHaveBeenCalled()
  })

  it('confirmado: manda el lote tal cual UNA vez y muestra el resultado por estado y las dudas por tipo', async () => {
    const l = loteFicticio()
    render(<RecetarioImportar />)
    await subir(archivo(JSON.stringify(l)))
    await userEvent.click(await screen.findByRole('button', { name: 'Importar' }))
    expect(screen.getByTestId('aviso-deshechas').textContent).toContain('un plato puede quedar publicado sin ella')
    await userEvent.click(screen.getByRole('button', { name: 'Sí, importar' }))
    await screen.findByTestId('resultado')
    expect(H.importarLote).toHaveBeenCalledTimes(1)
    expect(H.importarLote.mock.calls[0][0]).toEqual(l)
    expect(screen.getByTestId('res-creada').textContent).toContain('4')
    expect(screen.getByTestId('res-publicada').textContent).toContain('1')
    expect(screen.getByTestId('res-conflicto').textContent).toContain('0')
    expect(screen.getByTestId('res-sin_cambios').textContent).toContain('0')
    expect(screen.queryByTestId('res-error')).toBeNull()
    expect(H.getDudasCorrida).toHaveBeenCalledWith(9)
    await waitFor(() => expect(screen.getByTestId('dudas-corrida').textContent).toContain('unidad_desconocida 1'))
    expect(H.getCorridas).toHaveBeenCalledTimes(2)   // el historial se vuelve a leer
    // ya importado: no queda el botón para mandarlo dos veces sin querer
    expect(screen.queryByRole('button', { name: 'Importar' })).toBeNull()
  })

  it('si la base rechaza (p. ej. no es owner), muestra el error y no el resultado', async () => {
    H.importarLote.mockResolvedValueOnce({ ok: false, error: 'Solo el dueño importa fichas a la base de la marca.' })
    render(<RecetarioImportar />)
    await subir(archivo(JSON.stringify(loteFicticio())))
    await userEvent.click(await screen.findByRole('button', { name: 'Importar' }))
    await userEvent.click(screen.getByRole('button', { name: 'Sí, importar' }))
    expect(await screen.findByText('Solo el dueño importa fichas a la base de la marca.')).toBeTruthy()
    expect(screen.queryByTestId('resultado')).toBeNull()
  })
})
