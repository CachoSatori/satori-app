// @vitest-environment happy-dom
// «Satori Conteo»: la entrada muestra SOLO el conteo del aparato. Sin menú, sin links a la app grande, y cualquier otra
// ruta dentro de /conteo/ vuelve a la portada («Contar»). Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

// 307: una base sin el cierre del jefe (nada cambia en estas pruebas)
vi.mock('../shared/api/invCierre', () => ({ aparatoCierreVer: async () => ({ ok: false, falta: true, error: '' }), aparatoCierreCerrar: vi.fn(), cierreCorreo: vi.fn() }))
vi.mock('../shared/api/invConteo', () => ({
  aparatoActivar: vi.fn(), aparatoCatalogo: vi.fn(), aparatoEnviar: vi.fn(), aparatoVezPasada: vi.fn(),
}))
vi.mock('../shared/api/invFuera', () => { const no = async () => ({ ok: false, falta: true, error: '' }); return { fueraAparato: (_c: string, local: string, areas: string[]) => ({ modo: 'aparato', local, areas, leer: no, anotar: no, anular: no, comidaNueva: no }) } })   // base sin la 326: no se ofrece nada
vi.mock('../shared/api/invEncuesta', () => ({ encuestaAbrir: vi.fn(), encuestaResponder: vi.fn(), encuestaEnviar: vi.fn() }))
vi.mock('../shared/api/recetasEncuesta', () => ({ recetasAbrir: vi.fn(async () => ({ ok: false, error: 'x' })), recetasResponder: vi.fn(), recetasSaltar: vi.fn() }))
vi.mock('../shared/api/recetarioJefe', () => ({ jefeFichas: vi.fn(async () => ({ ok: false, error: 'x' })), jefeGuardar: vi.fn(), jefeEnviar: vi.fn() }))
vi.mock('../shared/api/invLugaresAparato', () => ({
  lugaresAparatoLeer: vi.fn(), lugarAparatoGuardar: vi.fn(), lugaresAparatoOrdenar: vi.fn(), lugarAparatoBaja: vi.fn(),
  lugarAparatoOrdenar: vi.fn(), lugarAparatoSacar: vi.fn(),
}))
import ConteoApp from './ConteoApp'
import { volverAContar } from './rutaConteo'

beforeEach(() => { localStorage.clear(); document.head.innerHTML = '<link rel="manifest" href="/conteo/manifest.webmanifest">' })
afterEach(() => cleanup())

describe('ConteoApp', () => {
  it('en una ruta cualquiera de /conteo/ vuelve a la portada y muestra «Habilitar este aparato»', async () => {
    history.replaceState(null, '', '/conteo/caja')
    render(<ConteoApp base="/" />)
    expect(location.pathname).toBe('/conteo/')
    expect(await screen.findByRole('heading', { name: 'Habilitar este aparato' })).toBeTruthy()
    expect(screen.getByText(/Satori Conteo/)).toBeTruthy()
  })
  it('nada de la app grande: ni un link, ni menú, ni el manifiesto cambiado', () => {
    history.replaceState(null, '', '/conteo/')
    const { container } = render(<ConteoApp base="/" />)
    expect(container.querySelectorAll('a').length).toBe(0)
    expect(container.querySelector('nav')).toBeNull()
    expect(document.querySelector('link[rel="manifest"]')?.getAttribute('href')).toBe('/conteo/manifest.webmanifest')
  })
  it('volver atrás (popstate) a otra ruta también vuelve a «Contar»', () => {
    history.replaceState(null, '', '/conteo/')
    render(<ConteoApp base="/" />)
    history.pushState(null, '', '/conteo/otra')
    window.dispatchEvent(new PopStateEvent('popstate'))
    expect(location.pathname).toBe('/conteo/')
  })
  it('volverAContar no toca la portada', () => {
    const replaceState = vi.fn()
    expect(volverAContar('/satori-app/', { pathname: '/satori-app/conteo/' }, { replaceState })).toBe(false)
    expect(replaceState).not.toHaveBeenCalled()
  })
})
