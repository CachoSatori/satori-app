// @vitest-environment happy-dom
// El lector real: al desmontarse suelta la cámara (si no, queda prendida y gasta batería), y sin permiso avisa a quien lo usa.
import { it, expect, vi, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import LectorQR from './LectorQR'

const conCamara = (getUserMedia: () => Promise<unknown>) => vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { mediaDevices: { getUserMedia } }))
const nada = () => {}
afterEach(() => { vi.unstubAllGlobals() })

it('al cerrarse apaga la cámara; también si el permiso llega cuando ya se fue', async () => {
  const pista = { stop: vi.fn() }, stream = { getTracks: () => [pista] }
  let dar: (s: unknown) => void = nada
  conCamara(vi.fn().mockResolvedValueOnce(stream).mockImplementationOnce(() => new Promise(r => { dar = r })))
  vi.spyOn(HTMLVideoElement.prototype, 'play').mockResolvedValue(undefined)
  Object.defineProperty(HTMLVideoElement.prototype, 'srcObject', { configurable: true, writable: true, value: null })
  const uno = render(<LectorQR onDetectar={nada} onCerrar={nada} />)
  await waitFor(() => expect((uno.container.querySelector('video') as HTMLVideoElement).srcObject).toBe(stream))
  expect(pista.stop).not.toHaveBeenCalled()
  uno.unmount()
  expect(pista.stop).toHaveBeenCalledTimes(1)
  render(<LectorQR onDetectar={nada} onCerrar={nada} />).unmount()
  dar(stream)
  await waitFor(() => expect(pista.stop).toHaveBeenCalledTimes(2))
})

it('sin permiso: con `onFalla` avisa; sin él (Caja) muestra el cartel de siempre', async () => {
  conCamara(() => Promise.reject(new Error('NotAllowedError')))
  const falla = vi.fn()
  render(<LectorQR onDetectar={nada} onCerrar={nada} onFalla={falla} />)
  await waitFor(() => expect(falla).toHaveBeenCalledWith('No se pudo abrir la cámara: revisá el permiso.'))
  render(<LectorQR onDetectar={nada} onCerrar={nada} />)
  expect(await screen.findByText(/Revisá el permiso o ingresá el código a mano/)).toBeTruthy()
})
