// @vitest-environment happy-dom
//
// Ruteo del pago en la pestaña Pendientes: una propina dejada pendiente se salda por BANCO
// (no sacó efectivo de la caja — el turno ya cerró); un proveedor se salda como siempre.
// La decisión se toma por `subcategory` del movimiento real, NO por cómo estén agrupadas las
// filas en pantalla: el agrupamiento es display y puede cambiar sin que la plata cambie de vía.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within, waitFor } from '@testing-library/react'
import { fireEvent } from '@testing-library/react'
import type { CashMovement } from '../../shared/types/database'

const api = vi.hoisted(() => ({
  resolverPendiente: vi.fn<(id: string, cambios: Record<string, unknown>, version?: string) => Promise<{ estado: 'hecho' }>>(async () => ({ estado: 'hecho' })),
}))
vi.mock('../../shared/api/cash', async () => ({ ...api, revisarPendientes: (await import('./basePendientes.testutil')).revisarIgual }))
vi.mock('../../shared/ManagerOverride', () => ({
  useManagerOverride: () => vi.fn(async () => ({ ok: true })),
}))

import CashPendientes from './CashPendientes'
import { enBase } from './basePendientes.testutil'
const { resolverPendiente } = api
const confirmarModal = async () => fireEvent.click(await screen.findByRole('button', { name: 'Sí, marcar pagado' }))

const mov = (over: Partial<CashMovement>): CashMovement => enBase({
  id: 'm', session_id: null, status: 'pendiente', amount_crc: 10000, amount_usd: 0,
  created_at: '2026-07-15T18:00:00Z', description: '', subcategory: '', shift: null,
  method: 'Efectivo', caja_origen: 'Registradora', supplier_name: null, employee_name: null,
  ...over,
} as unknown as CashMovement)

const propina = mov({
  id: 'prop-1', subcategory: 'Propinas por turno', movement_type: 'egreso_personal',
  description: 'Propinas turno 2026-07-14 Noche', amount_crc: 30000,
})
const proveedor = mov({
  id: 'prov-1', supplier_name: 'Proveedor de prueba 1', description: 'Factura 12', amount_crc: 50000,
})

// Botón "✓ Pagado" de la fila que contiene ese texto (no del grupo ni de otra fila).
// El texto puede aparecer también en el encabezado del grupo → nos quedamos con el <tr>.
const pagarFila = (textoDeLaFila: string) => {
  const fila = screen.getAllByText(textoDeLaFila).map(el => el.closest('tr')).find(Boolean)!
  fireEvent.click(within(fila).getByText('✓ Pagado'))
}

// "Marcar todos pagados" es POR GRUPO → hay que tomar el del grupo que se quiere pagar.
const botonMarcarTodos = (nombreGrupo: string) => {
  const grupo = screen.getAllByText(nombreGrupo).map(el => el.closest<HTMLElement>('.cd-prov-card')).find(Boolean)!
  return within(grupo).getByText('✓ Marcar todos pagados') as HTMLButtonElement
}

beforeEach(() => vi.clearAllMocks())

describe('CashPendientes · una propina pendiente se paga por banco', () => {
  it('propina → pago con Transferencia/Banco (no descuenta efectivo)', async () => {
    render(<CashPendientes movements={[propina, proveedor]} sessions={[]} suppliers={[]} credits={[]} applications={[]} onRefresh={vi.fn()} />)

    pagarFila('Propinas turno 2026-07-14 Noche')

    await confirmarModal()
    await waitFor(() => expect(resolverPendiente).toHaveBeenCalledTimes(1))
    expect(resolverPendiente.mock.calls[0][0]).toBe('prop-1')
    expect(resolverPendiente.mock.calls[0][1]).toEqual({
      status: 'aprobado', method: 'Transferencia', caja_origen: 'Banco',
    })
  })

  it('proveedor → sigue siendo solo status, sin tocar método ni caja', async () => {
    render(<CashPendientes movements={[propina, proveedor]} sessions={[]} suppliers={[]} credits={[]} applications={[]} onRefresh={vi.fn()} />)

    pagarFila('Factura 12')

    await confirmarModal()
    await waitFor(() => expect(resolverPendiente).toHaveBeenCalledTimes(1))
    expect(resolverPendiente.mock.calls[0].slice(0, 2)).toEqual(['prov-1', { status: 'aprobado' }])
  })

  it('"Marcar todos pagados" mixto: cada fila va por su vía', async () => {
    // La propina lleva supplier_name de proveedor a propósito: aun así debe rutear por su
    // subcategory. Con la agrupación de propinas cae en el grupo "Propinas", separada del
    // proveedor, así que "Marcar todos pagados" (que es POR GRUPO) aparece dos veces: se
    // pulsan los dos y se comprueba que cada id salió por la vía de su fila.
    const propinaConNombreDeProveedor = mov({
      id: 'prop-2', subcategory: 'Propinas por turno', supplier_name: 'Proveedor de prueba 1',
      description: 'Propinas turno 2026-07-12 Noche', amount_crc: 8000,
    })
    render(<CashPendientes movements={[proveedor, propinaConNombreDeProveedor]} sessions={[]} suppliers={[]} credits={[]} applications={[]} onRefresh={vi.fn()} />)

    expect(screen.getAllByText('✓ Marcar todos pagados')).toHaveLength(2)   // Propinas + proveedor

    // De a uno: `resolver()` levanta `saving` y deshabilita el resto de los botones mientras
    // corre, así que dos clicks seguidos en el mismo tick perderían el segundo.
    fireEvent.click(botonMarcarTodos('Propinas'))
    await confirmarModal()
    await waitFor(() => expect(resolverPendiente).toHaveBeenCalledTimes(1))
    expect(resolverPendiente.mock.calls[0][0]).toBe('prop-2')                   // propina → banco
    expect(resolverPendiente.mock.calls[0][1]).toEqual({
      status: 'aprobado', method: 'Transferencia', caja_origen: 'Banco',
    })

    await waitFor(() => expect(botonMarcarTodos('Proveedor de prueba 1').disabled).toBe(false))
    fireEvent.click(botonMarcarTodos('Proveedor de prueba 1'))
    await confirmarModal()
    await waitFor(() => expect(resolverPendiente).toHaveBeenCalledTimes(2))
    expect(resolverPendiente.mock.calls[1].slice(0, 2)).toEqual(['prov-1', { status: 'aprobado' }])   // proveedor → solo status
  })
})
