// @vitest-environment happy-dom
// Inventario · «Aparatos» (mig 254, pedido del coordinador 11-dic): «Puede contar» ofrece solo las áreas HABILITADAS del
// local; sin ninguna, lo avisa y no deja generar; «Generar código» va apagado sin nombre; un intento nuevo borra el
// código anterior de la pantalla (nunca queda a la vista uno viejo con su cuenta regresiva). Datos e ids ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const H = vi.hoisted(() => ({
  aparatoCodigo: vi.fn(), aparatoRevocar: vi.fn(), aparatosLeer: vi.fn(), areaConfigurar: vi.fn(), areasLeer: vi.fn(),
}))
vi.mock('../../../shared/api/invConteo', () => H)
import { InvAparatos } from './InvAparatos'

const ok = <T,>(data: T) => ({ ok: true, data })
const BARRA_SOLA = [{ area: 'barra', arranque: '2026-12-14', activo: true }, { area: 'cocina', arranque: '2026-12-14', activo: false }]

beforeEach(() => {
  H.aparatosLeer.mockResolvedValue(ok([]))
  H.areasLeer.mockResolvedValue(ok(BARRA_SOLA))
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

const boton = () => screen.getByRole('button', { name: /Generar código|Generando/ }) as HTMLButtonElement

describe('InvAparatos', () => {
  it('«PUEDE CONTAR» MUESTRA SOLO LAS ÁREAS HABILITADAS (Cocina apagada no aparece) y las preselecciona', async () => {
    render(<InvAparatos local="local-ficticio" />)
    const barra = await screen.findByRole('checkbox', { name: /Barra/ }) as HTMLInputElement
    expect(barra.checked).toBe(true)
    expect(screen.queryByRole('checkbox', { name: /Cocina/ })).toBeNull()
    expect(H.areasLeer).toHaveBeenCalledWith('local-ficticio')
  })

  it('SIN ÁREAS HABILITADAS lo avisa y no deja generar, aunque haya nombre', async () => {
    H.areasLeer.mockResolvedValue(ok([{ area: 'barra', arranque: '2026-12-14', activo: false }]))
    const u = userEvent.setup()
    render(<InvAparatos local="local-ficticio" />)
    expect(await screen.findByTestId('sin-areas')).toBeTruthy()
    expect(screen.queryByRole('checkbox')).toBeNull()
    await u.type(screen.getByLabelText('Nombre del aparato'), 'Tablet ficticia')
    expect(boton().disabled).toBe(true)
    await u.click(boton())
    expect(H.aparatoCodigo).not.toHaveBeenCalled()
  })

  it('«GENERAR CÓDIGO» APAGADO SIN NOMBRE (espacios no cuentan) y con el aviso junto al campo', async () => {
    const u = userEvent.setup()
    render(<InvAparatos local="local-ficticio" />)
    await screen.findByRole('checkbox', { name: /Barra/ })
    expect(boton().disabled).toBe(true)
    expect(screen.getByTestId('falta-nombre')).toBeTruthy()
    await u.type(screen.getByLabelText('Nombre del aparato'), '   ')
    expect(boton().disabled).toBe(true)
    await u.type(screen.getByLabelText('Nombre del aparato'), 'Tablet')
    expect(boton().disabled).toBe(false)
    expect(screen.queryByTestId('falta-nombre')).toBeNull()
  })

  it('sin ningún área elegida tampoco deja generar', async () => {
    const u = userEvent.setup()
    render(<InvAparatos local="local-ficticio" />)
    await u.click(await screen.findByRole('checkbox', { name: /Barra/ }))
    await u.type(screen.getByLabelText('Nombre del aparato'), 'Tablet ficticia')
    expect(boton().disabled).toBe(true)
  })

  it('manda SOLO las áreas habilitadas elegidas y muestra para qué aparato es el código', async () => {
    H.aparatoCodigo.mockResolvedValue(ok({ codigo: 'ABCD2345', vence_en: new Date(Date.now() + 600_000).toISOString() }))
    const u = userEvent.setup()
    render(<InvAparatos local="local-ficticio" />)
    await screen.findByRole('checkbox', { name: /Barra/ })
    await u.type(screen.getByLabelText('Nombre del aparato'), '  Tablet de barra  ')
    await u.click(boton())
    expect(H.aparatoCodigo).toHaveBeenCalledWith('local-ficticio', ['barra'], 'Tablet de barra')
    expect((await screen.findByTestId('codigo')).textContent).toBe('ABCD 2345')
    expect(screen.getByTestId('codigo-para').textContent).toBe('Código para: Tablet de barra')
  })

  it('UN INTENTO NUEVO BORRA EL CÓDIGO ANTERIOR: si falla, no queda a la vista el viejo con su cuenta regresiva', async () => {
    H.aparatoCodigo
      .mockResolvedValueOnce(ok({ codigo: 'ABCD2345', vence_en: new Date(Date.now() + 600_000).toISOString() }))
      .mockResolvedValueOnce({ ok: false, error: 'Solo owner o manager del local habilitan aparatos.' })
    const u = userEvent.setup()
    render(<InvAparatos local="local-ficticio" />)
    await screen.findByRole('checkbox', { name: /Barra/ })
    await u.type(screen.getByLabelText('Nombre del aparato'), 'Tablet uno')
    await u.click(boton())
    expect(await screen.findByTestId('codigo')).toBeTruthy()
    // tras generar, el nombre queda vacío: el botón se apaga (antes: seguía activo y el código viejo seguía en pantalla)
    expect(boton().disabled).toBe(true)
    await u.type(screen.getByLabelText('Nombre del aparato'), 'Tablet dos')
    await u.click(boton())
    expect(await screen.findByText('Solo owner o manager del local habilitan aparatos.')).toBeTruthy()
    await waitFor(() => expect(screen.queryByTestId('codigo')).toBeNull())
    expect(screen.queryByTestId('codigo-para')).toBeNull()
  })

  it('MUESTRA EL LINK DE «SATORI CONTEO» (carpeta /conteo/, no la app grande) y cómo instalarlo', async () => {
    render(<InvAparatos local="local-ficticio" />)
    const caja = await screen.findByTestId('app-conteo-link')
    const link = caja.querySelector('code')?.textContent ?? ''
    expect(link).toBe(`${location.origin}/conteo/`)
    expect(caja.textContent).toContain('Abrilo en la tablet y tocá Compartir → Agregar a inicio.')
  })
})
