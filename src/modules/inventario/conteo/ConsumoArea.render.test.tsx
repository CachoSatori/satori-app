// @vitest-environment happy-dom
// Recetario PR 2 · «Ver conteos → Consumo»: filas con había, entró, quedó, se gastó y colones; «Debió gastarse» es «—»;
// el negativo sale marcado; «parcial» con su motivo por fila; el 42501 de la base se muestra en claro; cambiar «Hasta»
// vuelve a pedir con «Desde» por defecto. Datos e ids ficticios.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const H = vi.hoisted(() => ({ consumoLeer: vi.fn() }))
const L = vi.hoisted(() => ({ sincronizarLlegadas: vi.fn(async (): Promise<unknown> => ({ ok: true, data: { cambios: 0 } })) }))
vi.mock('../../../shared/api/invConsumo', () => H)
vi.mock('../../../shared/api/invLlegadas', () => L)
import { ConsumoArea } from './ConsumoArea'
import { parsearConsumo } from './consumoLogica'

const fila = (p: Record<string, unknown>) => ({
  producto_id: 'p1', nombre: 'Ron ficticio', unidad: 'botella', habia: 12.5, entro: 6, quedo: 11, se_gasto: 7.5, debio: null,
  colones: 36000, costo: 4800, costo_fuente: 'promedio_90', negativo: false, motivo: 'ok', faltan_desde: [], faltan_hasta: [],
  lugares_desde: 2, lugares_hasta: 2, compras_a_confirmar: 0, sin_regla: 0, otras_areas: [], ...p,
})
const RESP = parsearConsumo({
  local: 'local-ficticio', area: 'barra', desde: '2026-11-02', hasta: '2026-11-09', dias: 7,
  cobertura: { productos: 3, con_total_desde: 3, con_total_hasta: 2, con_consumo: 2, negativos: 1, sin_costo: 0, parcial: true },
  se_gasto_crc: 36000, comprado_sin_lugar: { productos: 2, comprado_crc: 5000 },
  fechas: [{ fecha: '2026-11-09', lugares: 2, sirven: 2 }, { fecha: '2026-11-02', lugares: 2, sirven: 2 }, { fecha: '2026-10-26', lugares: 2, sirven: 1 }],
  productos: [
    fila({}),
    fila({ producto_id: 'p2', nombre: 'Gin ficticio', habia: 2, entro: 0, quedo: 3, se_gasto: -1, colones: -1000, negativo: true, motivo: 'negativo' }),
    fila({ producto_id: 'p3', nombre: 'Vino ficticio', quedo: null, se_gasto: null, colones: null, motivo: 'falta_b',
      faltan_hasta: [{ lugar: 'Bodega', estado: 'a_medias' }], compras_a_confirmar: 2 }),
  ],
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('ConsumoArea', () => {
  it('336: dice cómo se sabe cuándo llegó y lo que pudo estar ya contado; una base sin la 336 no dice nada', async () => {
    H.consumoLeer.mockResolvedValue({ ok: true, data: { ...RESP, productos: parsearConsumo({ productos: [
      fila({ llego_por_foto: 1, llego_sin_confirmar: 0, duda_desde: 2 }), fila({ producto_id: 'p2', llego_por_foto: 1, llego_sin_confirmar: 2, duda_hasta: 3 }),
      fila({ producto_id: 'p3', llego_sin_confirmar: 1, movio_desde: 4, movio_hasta: 5 }), fila({ producto_id: 'p4' })] }).productos } })
    render(<ConsumoArea local="local-ficticio" area="barra" />)
    const t = (id: string) => screen.getByTestId(`consumo-${id}`)
    await screen.findByTestId('consumo-p1')
    expect(within(t('p1')).getByTestId('consumo-llegada').textContent).toBe('llegada por la foto')
    expect(t('p1').textContent).toMatch(/2 de lo que entró tiene la foto después del conteo del .*pudo estar ya contado/)
    expect(within(t('p2')).getByTestId('consumo-llegada').textContent).toBe('llegada: 1 por la foto, 2 sin confirmar')
    expect(t('p2').textContent).toMatch(/no se sumó 3: la foto es de después del conteo/)
    expect(within(t('p3')).getByTestId('consumo-llegada').textContent).toBe('llegada sin confirmar')
    expect(t('p3').textContent).toMatch(/se sumó 5 con factura del .* o después: la foto es de antes de contar/)
    expect(t('p3').textContent).toMatch(/no se sumó 4 con factura del .* ya estaba/)
    expect(within(t('p4')).queryByTestId('consumo-llegada')).toBeNull()
  })
  it('336: si llegaron fotos nuevas, lee de nuevo solo; si no se pudo, queda lo leído y lo avisa', async () => {
    H.consumoLeer.mockResolvedValue({ ok: true, data: RESP })
    L.sincronizarLlegadas.mockResolvedValueOnce({ ok: true, data: { cambios: 4 } })
    render(<ConsumoArea local="local-ficticio" area="barra" />)
    await waitFor(() => expect(H.consumoLeer).toHaveBeenCalledTimes(2))
    expect(L.sincronizarLlegadas).toHaveBeenCalledWith('local-ficticio')
    cleanup(); H.consumoLeer.mockClear()
    L.sincronizarLlegadas.mockResolvedValueOnce({ ok: false, error: 'falta revisar' })
    render(<ConsumoArea local="local-ficticio" area="barra" />)
    await screen.findByTestId('consumo-p1')
    expect((await screen.findByTestId('consumo-falta-llegada')).textContent).toBe('falta revisar')
    expect(H.consumoLeer).toHaveBeenCalledTimes(1)
  })
  it('muestra había, entró, quedó, se gastó y colones; «Debió gastarse» es «—» y nunca 0', async () => {
    H.consumoLeer.mockResolvedValue({ ok: true, data: RESP })
    render(<ConsumoArea local="local-ficticio" area="barra" />)
    const f = within(await screen.findByTestId('consumo-p1'))
    expect(f.getByText('12,5')).toBeTruthy()
    expect(f.getByTestId('consumo-se-gasto').textContent).toBe('7,5')
    expect(f.getByTestId('consumo-colones').textContent).toMatch(/₡ 36/)
    for (const d of screen.getAllByTestId('consumo-debio')) expect(d.textContent).toBe('—')
    expect(H.consumoLeer).toHaveBeenCalledWith('local-ficticio', 'barra', null, null)
    expect(screen.getByTestId('consumo-periodo').textContent).toMatch(/7 días/)
  })
  it('el negativo sale marcado y en rojo; lo que falta dice por qué («—», no 0); parcial arriba', async () => {
    H.consumoLeer.mockResolvedValue({ ok: true, data: RESP })
    render(<ConsumoArea local="local-ficticio" area="barra" />)
    const neg = await screen.findByTestId('consumo-p2')
    expect(neg.className).toContain('rev-negativo')
    expect(within(neg).getByTestId('consumo-motivo').textContent).toBe('⚠ revisar: falta una compra o un conteo')
    const falta = within(screen.getByTestId('consumo-p3'))
    expect(falta.getByTestId('consumo-se-gasto').textContent).toBe('—')
    expect(falta.getByTestId('consumo-colones').textContent).toBe('—')
    expect(falta.getByTestId('consumo-motivo').textContent).toMatch(/«Bodega» quedó a medias/)
    expect(falta.getByText('hay 2 compras a confirmar: no se sumaron')).toBeTruthy()
    expect(screen.getByText(/PARCIAL: 1 de 3 productos/)).toBeTruthy()
    expect(screen.getByTestId('consumo-totales').textContent).toMatch(/1 producto negativo queda fuera del total/)
    expect(screen.getByTestId('consumo-sin-lugar').textContent).toMatch(/2 productos/)
  })
  it('301 · qué falta contar por lugar, el motivo de la fila y el aviso de un conteo más nuevo a medias', async () => {
    const data = parsearConsumo({
      local: 'l', area: 'cocina', desde: null, hasta: '2026-11-09',
      cobertura: { productos: 3, con_consumo: 0, parcial: true },
      fechas: [{ fecha: '2026-11-16', lugares: 2, sirven: 1 }, { fecha: '2026-11-09', lugares: 2, sirven: 2 }],
      productos: [
        fila({ producto_id: 'p1', motivo: 'falta_b', faltan_hasta: [{ lugar: 'Cámara', estado: 'sin_contar', a_medias: true }] }),
        fila({ producto_id: 'p2', motivo: 'falta_b', faltan_hasta: [{ lugar: 'Cámara', estado: 'sin_contar', a_medias: true }, { lugar: 'Bodega', estado: 'sin_contar' }] }),
        fila({ producto_id: 'p3', motivo: 'falta_b', faltan_hasta: [{ lugar: 'Estante', estado: 'sin_aprobar' }] }),
      ],
    })
    H.consumoLeer.mockResolvedValue({ ok: true, data })
    render(<ConsumoArea local="l" area="cocina" />)
    expect((await screen.findByTestId('consumo-falta-contar-hasta')).textContent).toMatch(/«Cámara» \(2\) · «Bodega» \(1\)$/)
    const m = screen.getAllByTestId('consumo-motivo').map(x => x.textContent)
    expect(m[0]).toMatch(/sin contar en «Cámara» \(aprobado a medias\)$/)
    expect(m[1]).toMatch(/«Bodega» no se contó/)
    expect(screen.getByTestId('consumo-mas-nueva').textContent).toMatch(/aprobado solo a medias/)
  })
  it('el 42501 de la base (manager de otro local) se muestra en claro', async () => {
    H.consumoLeer.mockResolvedValue({ ok: false, error: 'No tenés acceso al consumo de este local.', code: '42501' })
    render(<ConsumoArea local="otro-local" area="barra" />)
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByText('No tenés acceso al consumo de este local.')).toBeTruthy()
  })
  it('sin conteos aprobados lo dice (no una tabla en cero)', async () => {
    H.consumoLeer.mockResolvedValue({ ok: true, data: { ...RESP, desde: null, hasta: null, productos: [] } })
    render(<ConsumoArea local="local-ficticio" area="cocina" />)
    expect(await screen.findByText('Cocina todavía no tiene conteos aprobados.')).toBeTruthy()
  })
  it('elegir otro «Hasta» vuelve a pedir con «Desde» por defecto; elegir «Desde» lo manda', async () => {
    H.consumoLeer.mockResolvedValue({ ok: true, data: RESP })
    const u = userEvent.setup()
    render(<ConsumoArea local="local-ficticio" area="barra" />)
    await screen.findByTestId('consumo-p1')
    await u.selectOptions(screen.getByLabelText('Hasta'), '2026-11-02')
    expect(H.consumoLeer).toHaveBeenLastCalledWith('local-ficticio', 'barra', null, '2026-11-02')
    await screen.findByTestId('consumo-p1')
    await u.selectOptions(screen.getByLabelText('Desde'), '2026-10-26')
    expect(H.consumoLeer).toHaveBeenLastCalledWith('local-ficticio', 'barra', '2026-10-26', '2026-11-02')
  })
  it('sin ningún costo el total es «—», no «₡ 0» (nunca un cero inventado)', async () => {
    H.consumoLeer.mockResolvedValue({ ok: true, data: { ...RESP, seGastoCrc: 0, productos: RESP.productos.map(p => ({ ...p, colones: null })) } })
    render(<ConsumoArea local="local-ficticio" area="barra" />)
    expect((await screen.findByTestId('consumo-totales')).textContent).toMatch(/^Se gastó — ·/)
  })
  it('dice a qué fecha es el costo de los colones', async () => {
    H.consumoLeer.mockResolvedValue({ ok: true, data: RESP })
    render(<ConsumoArea local="local-ficticio" area="barra" />)
    expect((await screen.findByTestId('consumo-costo-al')).textContent).toMatch(/costo al Lunes 9 de noviembre/)
  })
  it('celular (≤ 760 px): tarjetas en vez de tabla, con los mismos números, «—» y el negativo marcado', async () => {
    const antes = window.matchMedia
    window.matchMedia = vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as never
    try {
      H.consumoLeer.mockResolvedValue({ ok: true, data: RESP })
      render(<ConsumoArea local="local-ficticio" area="barra" />)
      expect(await screen.findByTestId('consumo-tarjetas')).toBeTruthy()
      expect(screen.queryByRole('table')).toBeNull()
      const t = within(screen.getByTestId('consumo-p1'))
      expect(t.getByTestId('consumo-se-gasto').textContent).toBe('7,5')
      expect(t.getByTestId('consumo-debio').textContent).toBe('—')
      expect(t.getByTestId('consumo-colones').textContent).toMatch(/₡ 36/)
      const neg = screen.getByTestId('consumo-p2')
      expect(neg.className).toContain('rev-negativo')
      expect(within(neg).getByTestId('consumo-motivo').textContent).toBe('⚠ revisar: falta una compra o un conteo')
    } finally { window.matchMedia = antes }
  })
})
