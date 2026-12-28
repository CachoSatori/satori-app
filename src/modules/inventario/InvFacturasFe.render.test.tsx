// @vitest-environment happy-dom
// Inventario → 📨 Facturas electrónicas (compras F1): la pantalla de control muestra la última ingesta (en rojo si pasa
// de 6 h), lo de hoy, lo que quedó para revisar y los errores; si la base dice 42501, lo dice sin inventar números.
// Desde el 28-dic es la parte de arriba de «Facturas», solo para owner y contador (Pendientes.render.test.tsx). Datos ficticios.
import { describe, expect, it, vi, afterEach } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { todayCR } from '../../shared/utils'

const H = vi.hoisted(() => ({ resultado: null as unknown }))
vi.mock('../../shared/api/invCompartidos', () => ({ compartidosLeer: vi.fn(async () => ({ ok: true, data: [] })), compartirProducto: vi.fn() }))   // 304
vi.mock('../../shared/api/feIngesta', () => ({ getResumenIngesta: vi.fn(async () => H.resultado) }))

import InvFacturasFe from './InvFacturasFe'

afterEach(cleanup)

const hace = (min: number) => new Date(Date.now() - min * 60_000).toISOString()

describe('InvFacturasFe', () => {
  it('al día: última ingesta sin alerta, conteo de hoy, revisar y errores', async () => {
    H.resultado = { ok: true, resumen: {
      latidos: [{ fuente: 'santa-teresa', ultimo_en: hace(8) }],
      dias: [{ dia: todayCR(), nuevo: 6, duplicado: 1, revisar: 2, no_comprobante: 0, sin_xml: 1, error: 0 }],
      revisar: [{ estado: 'receptor_distinto', motivo: 'cédula del receptor no configurada', n: 1 }],
      errores: [{ ts: hace(30), resultado: 'error', motivo: 'XML ilegible: prueba', fin_clave: '0000000001' }],
      ultima: hace(8),
    } }
    render(<InvFacturasFe />)
    expect(await screen.findByText('6 nuevas')).toBeTruthy()
    expect(screen.getByText(/1 duplicadas · 0 con error · 1 correos sin XML/)).toBeTruthy()
    expect(screen.getByTestId('fe-ultima').className).not.toContain('red')
    expect(screen.getByText('Receptor distinto')).toBeTruthy()
    expect(screen.getByText('XML ilegible: prueba')).toBeTruthy()
    expect(screen.getByText('…0000000001')).toBeTruthy()
  })
  it('mig 201: muestra el conflicto de misma clave, el emisor no conocido y la respuesta en conflicto con su motivo', async () => {
    H.resultado = { ok: true, resumen: {
      latidos: [{ fuente: 'santa-teresa', ultimo_en: hace(8) }], dias: [], errores: [], ultima: hace(8),
      revisar: [
        { estado: 'revisar', motivo: 'misma clave con otro XML: revisar cuál es el real (quedan todas las versiones)', n: 1 },
        { estado: 'revisar', motivo: 'emisor no conocido (cédula sin cargar en emisores conocidos)', n: 3 },
        { estado: 'respuesta_revisar', motivo: 'respuesta de Hacienda repetida con otro contenido: revisar', n: 1 },
      ],
    } }
    render(<InvFacturasFe />)
    expect(await screen.findByText('misma clave con otro XML: revisar cuál es el real (quedan todas las versiones)')).toBeTruthy()
    expect(screen.getByText('emisor no conocido (cédula sin cargar en emisores conocidos)')).toBeTruthy()
    expect(screen.getByText('Respuesta de Hacienda')).toBeTruthy()
    expect(screen.getAllByText('Para revisar')).toHaveLength(3) // título de la sección + 2 filas
    expect(screen.getByText('5')).toBeTruthy() // total para revisar
  })
  it('sin ingesta hace más de 6 h: en rojo, con el aviso', async () => {
    H.resultado = { ok: true, resumen: { latidos: [{ fuente: 'santa-teresa', ultimo_en: hace(7 * 60) }], dias: [], revisar: [], errores: [], ultima: hace(7 * 60) } }
    render(<InvFacturasFe />)
    expect(await screen.findByText('Revisar el script del correo')).toBeTruthy()
    expect(screen.getByTestId('fe-ultima').className).toContain('red')
  })
  it('sin permiso: muestra el mensaje y ningún número', async () => {
    H.resultado = { ok: false, error: 'Solo el owner y el contador ven esta pantalla.' }
    render(<InvFacturasFe />)
    expect(await screen.findByText('Solo el owner y el contador ven esta pantalla.')).toBeTruthy()
    expect(screen.queryByText(/nuevas/)).toBeNull()
  })
  it('si la ingesta no se pudo leer, lo de adentro (las cifras del cruce) se ve igual', async () => {
    H.resultado = { ok: false, error: 'No se pudo leer la ingesta.' }
    render(<InvFacturasFe><p>cifras del cruce</p></InvFacturasFe>)
    expect(await screen.findByText('No se pudo leer la ingesta.')).toBeTruthy()
    expect(screen.getByText('cifras del cruce')).toBeTruthy()
  })
})
