// @vitest-environment happy-dom
// 307 · «Ver conteos»: el cierre del jefe, reabrir con motivo y reenviar el correo. Datos ficticios.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
const H = vi.hoisted(() => ({ cierreReabrir: vi.fn(), cierreCorreo: vi.fn() }))
vi.mock('../../../shared/api/invCierre', () => H)
import { CierreGerencia } from './CierreGerencia'
import { parsearCierre, parsearResumen } from './cierreLogica'
import type { EstadoCierre } from '../../../shared/api/invCierre'

const crudo = (x: object = {}) => ({ ...parsearCierre({ id: 'c1', n: 1, tipo: 'a_medias', cerrado_en: '2026-12-28T16:05:00Z', quien: 'Jefa F.', contados: 1, total: 3, reabierto: null, correo: { estado: 'enviado', en: '2026-12-28T16:06:00Z', contador: true }, ...x })!,
  resumen: parsearResumen({ total: 3, contados: 1, lugares: [{ id: 'L2', nombre: 'Estante', estado: 'sin_contar', total: 2, contados: 0, faltan: ['Arroz ficticio', 'Harina ficticia'] },
    { id: 'L1', nombre: 'Heladera', estado: 'a_confirmar', total: 1, contados: 1, faltan: [], distintos: [{ producto_id: 'p1', nombre: 'Salsa ficticia', unidad: 'ud', cantidad: 90, vez_pasada: 9, confirmado: false }] }] }) })
const estado = (x: Partial<EstadoCierre> = {}): EstadoCierre => ({ aplica: true, sePuedeContar: true, cierres: [crudo()], envios: {}, ...x })
const poner = (e: EstadoCierre) => { const onCambio = vi.fn(async () => {}); render(<CierreGerencia area="cocina" estado={e} onCambio={onCambio} />); return { onCambio, u: userEvent.setup() } }
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('CierreGerencia', () => {
  it('muestra quién cerró, lo que faltó con nombres y el número distinto', () => {
    poner(estado())
    const t = screen.getByTestId('cierre-gerencia').textContent!
    for (const x of ['a medias por Jefa F.', 'Arroz ficticio, Harina ficticia', 'Salsa ficticia', 'sin confirmar', 'enviado']) expect(t).toContain(x)
  })
  it('reabrir pide motivo y lo manda; el error se ve y se vuelve a leer', async () => {
    H.cierreReabrir.mockImplementation(() => new Promise(r => setTimeout(() => r({ ok: false, error: 'Ese cierre fue reemplazado: actualizá y mirá el último.' }), 60)))
    const { onCambio, u } = poner(estado())
    await u.click(screen.getByRole('button', { name: 'Reabrir el conteo' }))
    const si = screen.getByRole('button', { name: 'Reabrir' }) as HTMLButtonElement
    expect(si.disabled).toBe(true)
    await u.type(screen.getByLabelText(/Motivo/), 'Falta el estante')
    await u.dblClick(si)
    expect(H.cierreReabrir).toHaveBeenCalledTimes(1)
    expect(H.cierreReabrir).toHaveBeenCalledWith('c1', 'Falta el estante')
    expect(await screen.findByText(/fue reemplazado/)).toBeTruthy()
    expect(onCambio).toHaveBeenCalled()
  })
  it('el correo no salió: «Reenviar» sin credencial (con la sesión)', async () => {
    const { onCambio, u } = poner(estado({ cierres: [crudo({ correo: { estado: 'fallo', error: 'falta_remitente' } })] }))
    expect(screen.getByTestId('cierre-correo').textContent).toMatch(/falta configurarlo/)
    await u.click(screen.getByRole('button', { name: 'Reenviar' }))
    await waitFor(() => expect(onCambio).toHaveBeenCalled())
    expect(H.cierreCorreo).toHaveBeenCalledWith('c1')
  })
  it('ya no se puede contar: no ofrece reabrir; reabierto: tampoco, y dice quién y por qué', () => {
    poner(estado({ sePuedeContar: false }))
    expect(screen.queryByRole('button', { name: 'Reabrir el conteo' })).toBeNull(); cleanup()
    poner(estado({ cierres: [crudo({ reabierto: { en: '2026-12-28T17:00:00Z', motivo: 'Falta el estante', por: 'Conta Ficticio' } })] }))
    expect(screen.queryByRole('button', { name: 'Reabrir el conteo' })).toBeNull()
    expect(screen.getByTestId('cierre-reabierto').textContent).toMatch(/Conta Ficticio.*Falta el estante.*Antes: cerrado a medias por Jefa F\./)
  })
  it('sin cierre: lo dice si aplica; un conteo viejo (14 o 21-dic) no muestra nada', () => {
    poner(estado({ cierres: [] })); expect(screen.getByTestId('cierre-gerencia').textContent).toMatch(/todavía no cerró/); cleanup()
    poner(estado({ cierres: [], aplica: false })); expect(screen.queryByTestId('cierre-gerencia')).toBeNull()
  })
})
