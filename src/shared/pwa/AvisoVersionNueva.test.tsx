// @vitest-environment happy-dom
// R47: lo que VE el personal cuando hay una versión nueva de la app.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import AvisoVersionNueva, { TEXTO_AVISO, TEXTO_BOTON } from './AvisoVersionNueva'
import { _ponerDetector, type DetectorVersion, type EstadoVersion } from './versionNueva'

function falso(inicial: EstadoVersion) {
  let estado = inicial
  const oyentes = new Set<() => void>()
  const det: DetectorVersion = {
    revisar: async () => {},
    actualizar: vi.fn(async () => { estado = { ...estado, actualizando: true }; oyentes.forEach(f => f()) }),
    getSnapshot: () => estado,
    subscribe: fn => { oyentes.add(fn); return () => { oyentes.delete(fn) } },
  }
  const poner = (e: EstadoVersion) => { estado = e; oyentes.forEach(f => f()) }
  return { det, poner }
}

afterEach(() => _ponerDetector(null))

describe('AvisoVersionNueva (R47)', () => {
  it('sin detector (navegador sin SW) no muestra nada', () => {
    const { container } = render(<AvisoVersionNueva />)
    expect(container.innerHTML).toBe('')
  })

  it('sin versión nueva no muestra nada', () => {
    _ponerDetector(falso({ hayNueva: false, actualizando: false }).det)
    const { container } = render(<AvisoVersionNueva />)
    expect(container.innerHTML).toBe('')
  })

  it('aparece cuando el detector encuentra una versión nueva, con texto en voseo y botón', () => {
    const f = falso({ hayNueva: false, actualizando: false })
    _ponerDetector(f.det)
    render(<AvisoVersionNueva />)
    expect(screen.queryByRole('status')).toBeNull()
    act(() => f.poner({ hayNueva: true, actualizando: false }))
    const aviso = screen.getByRole('status')
    expect(aviso.textContent).toContain(TEXTO_AVISO)
    expect(aviso.textContent).toContain('Terminá lo que estás cargando')
    expect(screen.getByRole('button', { name: TEXTO_BOTON })).toBeTruthy()
  })

  it('«Actualizar» pide la actualización y queda deshabilitado mientras tanto', () => {
    const f = falso({ hayNueva: true, actualizando: false })
    _ponerDetector(f.det)
    render(<AvisoVersionNueva />)
    fireEvent.click(screen.getByRole('button', { name: TEXTO_BOTON }))
    expect(f.det.actualizar).toHaveBeenCalledTimes(1)
    const b = screen.getByRole('button', { name: 'Actualizando…' }) as HTMLButtonElement
    expect(b.disabled).toBe(true)
  })
})

describe('iniciarAvisoVersion: cuándo revisa (R47)', () => {
  it('revisa al abrir y de nuevo al volver a primer plano; sin conexión no pide version.json', async () => {
    const { iniciarAvisoVersion } = await import('./versionNueva')
    const reg = { waiting: null, installing: null, update: vi.fn(async () => undefined), addEventListener: () => {} }
    const getRegistration = vi.fn(async () => reg)
    const nav = { onLine: true, serviceWorker: { register: vi.fn(async () => reg), getRegistration, controller: {}, addEventListener: () => {} } }
    vi.stubGlobal('navigator', nav)
    const fetchFalso = vi.fn(async () => ({ ok: true, json: async () => ({ commit: 'igual00' }) }))
    vi.stubGlobal('fetch', fetchFalso)
    const ahora = vi.spyOn(Date, 'now')
    let t = 5_000_000
    ahora.mockImplementation(() => t)
    try {
      iniciarAvisoVersion('/', 'igual00')
      await vi.waitFor(() => expect(fetchFalso).toHaveBeenCalledTimes(1))
      expect(reg.update).toHaveBeenCalledTimes(1)
      t += 60_000
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
      await vi.waitFor(() => expect(reg.update).toHaveBeenCalledTimes(2))
      await vi.waitFor(() => expect(fetchFalso).toHaveBeenCalledTimes(2))
      // sin conexión: al volver a primer plano no sale a la red
      t += 60_000
      nav.onLine = false
      document.dispatchEvent(new Event('visibilitychange'))
      await new Promise(r => setTimeout(r, 0))
      expect(fetchFalso).toHaveBeenCalledTimes(2)
      expect(reg.update).toHaveBeenCalledTimes(2)
    } finally {
      ahora.mockRestore()
      vi.unstubAllGlobals()
    }
  })
})

describe('iniciarAvisoVersion: madrugada CR y toques (decisión del 10-dic)', () => {
  it('a las 03:30 CR no se actualiza sola si alguien tocó hace poco; 16 min sin toques → sí', async () => {
    const { iniciarAvisoVersion, QUIETO_MS } = await import('./versionNueva')
    const w = { state: 'installed', postMessage: vi.fn(), addEventListener: () => {} }
    const reg = { waiting: null as null | typeof w, installing: null, update: vi.fn(async () => undefined), addEventListener: () => {} }
    vi.stubGlobal('navigator', { onLine: true, serviceWorker: { register: vi.fn(async () => reg), getRegistration: async () => reg, controller: {}, addEventListener: () => {} } })
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ commit: 'igual00' }) })))
    let t = Date.parse('2026-12-11T03:30:00-06:00')
    const ahora = vi.spyOn(Date, 'now').mockImplementation(() => t)
    try {
      iniciarAvisoVersion('/', 'igual00')
      await vi.waitFor(() => expect(reg.update).toHaveBeenCalledTimes(1))
      window.dispatchEvent(new Event('pointerdown'))       // la persona está usando el equipo
      reg.waiting = w
      t += 60_000
      window.dispatchEvent(new Event('online'))
      await vi.waitFor(() => expect(reg.update).toHaveBeenCalledTimes(2))
      await new Promise(r => setTimeout(r, 0))
      expect(w.postMessage).not.toHaveBeenCalled()
      t += QUIETO_MS + 60_000                               // 03:47 CR, nadie tocó
      window.dispatchEvent(new Event('online'))
      await vi.waitFor(() => expect(w.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' }))
    } finally {
      ahora.mockRestore()
      vi.unstubAllGlobals()
    }
  })
})
