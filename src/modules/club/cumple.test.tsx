// @vitest-environment happy-dom
// Mig 173 (D-cumple-1 A + D-cumple-2, 15-nov): cumpleaños en el alta en caja, aviso del Inicio con WhatsApp, beneficio
// configurable en Promociones y aviso en Escanear. Se simula solo `supabase.rpc`: la prueba cae si la app llama a otra
// función, si manda el cumpleaños sin permiso o si el mensaje al cliente deja de ir en «usted».
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import {
  CLAVE_PENDIENTE, condicionesCumple, cuandoCumple, cumpleDelFormulario, diaMesTexto, linkCumpleWhatsApp, navegar, textoCumpleCaja,
  textoCumpleWhatsApp,
} from './cumple'
import type { CumpleEnvio } from '../../shared/api/club'

// Las mismas palabras que src/shared/wallet/usted.test.ts (tuteo y voseo); no se importa para no correr esas pruebas dos veces.
const TUTEO_VOSEO = new RegExp('(^|[^\\p{L}])(' + [
  'tu', 'tus', 'te', 'ti', 'contigo', 'vos', 'sos', 'tenés', 'podés', 'querés', 'sabés', 'estás', 'fuiste',
  'validá', 'mostrá', 'mostralo', 'probá', 'tocá', 'elegí', 'sumate', 'anotate', 'fijate', 'avisanos', 'escribinos',
  'pedí', 'usá', 'abrí', 'guardá', 'guardalo', 'agregá', 'agregalo', 'compartí', 'compartilo', 'esperá', 'volvé',
  'escaneá', 'canjeá', 'generá', 'completá', 'marcá', 'escribí', 'revisá', 'descargá', 'intentá', 'seguí', 'llamá',
  'reservá', 'vení', 'celebrá', 'festejá', 'mostrale', 'te esperamos',
].join('|') + ')(?=$|[^\\p{L}])', 'iu')

const H = vi.hoisted(() => ({ rpc: vi.fn(), rol: 'cajero', from: vi.fn() }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: H.rol, full_name: 'Prueba' } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: { rpc: H.rpc, from: H.from } }))

import Escanear from './Escanear'
import { CumplesInicio } from './CumplesInicio'
import { ConfigCumple } from './CumpleConfig'
import { configurarClubUrl } from './qrFormato'

const CFG = {
  location_id: 'local-prueba', activo: true, beneficio: 'postre de cortesía', min_personas: 5, dias_antes: 7, dias_despues: 7,
  uno_por_mesa: true, solo_reserva: true, reserva_url: 'https://reservas.ejemplo.test/r?rid=1',
  cortesia: { id: 'k1', codigo: 'P1', nombre: 'Postre Ficticio', activa: true }, lista_para_caja: true,
}
const ENVIO: CumpleEnvio = { ...CFG, nombre: 'Ana María Prueba', whatsapp: '+15550100001', cumple: '2027-01-02', desde: '2026-12-26', hasta: '2027-01-09' }

describe('mensaje de cumpleaños (lo lee el cliente)', () => {
  it('va en «usted», con el beneficio, las condiciones, la vigencia y el link de reserva', () => {
    const t = textoCumpleWhatsApp(ENVIO, '2026-12-28')
    expect(TUTEO_VOSEO.test(t)).toBe(false)
    expect(t).toContain('Hola, Ana.')
    expect(t).toContain('postre de cortesía para mesas de 5 personas o más, uno por mesa y con reserva.')
    expect(t).toContain('Vale del 28 de diciembre al 9 de enero.')   // no ofrece días que ya pasaron
    expect(t).toContain('Reserve aquí: https://reservas.ejemplo.test/r?rid=1')
  })
  it('opción B (16-nov): el link de OpenTable con ot_source va con la campaña «cumpleanos»; sin ot_source, igual', () => {
    const conSrc = 'https://www.opentable.com/r/local-ficticio?restref=9990301&ot_source=Club%20Satori&ot_campaign=Club%20Satori'
    expect(textoCumpleWhatsApp({ ...ENVIO, reserva_url: conSrc }, '2026-12-28'))
      .toContain('Reserve aquí: https://www.opentable.com/r/local-ficticio?restref=9990301&ot_source=Club%20Satori&ot_campaign=cumpleanos')
    const sinSrc = 'https://www.opentable.com/restref/client/?rid=9990302'
    expect(textoCumpleWhatsApp({ ...ENVIO, reserva_url: sinSrc }, '2026-12-28')).toContain(`Reserve aquí: ${sinSrc}\n`)
    // el link de wa.me lleva el mismo texto (codificado), sin nada más del socio que su WhatsApp de destino
    expect(decodeURIComponent(linkCumpleWhatsApp({ ...ENVIO, reserva_url: conSrc }, '2026-12-28')!.split('?text=')[1])).toContain('ot_campaign=cumpleanos')
  })
  it('cambiando el texto sirve para otra cosa; sin condiciones ni link no deja frases sueltas', () => {
    const t = textoCumpleWhatsApp({ ...ENVIO, beneficio: 'una copa de vino', min_personas: 1, uno_por_mesa: false, solo_reserva: false, reserva_url: null },
      '2026-12-20')
    expect(t).toContain('celebrarlo con nosotros: una copa de vino. Vale del 26 de diciembre al 9 de enero.')
    expect(t).not.toContain('Reserve')
    expect(TUTEO_VOSEO.test(t)).toBe(false)
  })
  it('mig 279 ronda 3: a un REFERENTE no le habla del Local Club ni del QR de socio; al socio, igual que antes', () => {
    const r = textoCumpleWhatsApp({ ...ENVIO, es_socio: false }, '2026-12-28')
    expect(r).toBe('¡Feliz cumpleaños, Ana! En Satori queremos celebrarlo con usted: tiene una cortesía de cumpleaños. Al llegar, avísele al personal.')
    expect(r).not.toMatch(/Local Club|QR de socio/)
    expect(TUTEO_VOSEO.test(r)).toBe(false)
    expect(decodeURIComponent(linkCumpleWhatsApp({ ...ENVIO, es_socio: false }, '2026-12-28')!.split('text=')[1])).toBe(r)
    for (const s of [true, undefined]) {
      const t = textoCumpleWhatsApp({ ...ENVIO, es_socio: s }, '2026-12-28')
      expect(t).toBe(textoCumpleWhatsApp(ENVIO, '2026-12-28'))
      expect(t).toContain('Como socio del Local Club')
      expect(t).toContain('Muestre su QR de socio en caja.')
    }
  })
  it('link wa.me con el número y el texto; sin número, null', () => {
    const l = linkCumpleWhatsApp(ENVIO, '2026-12-28')!
    expect(l.startsWith('https://wa.me/15550100001?text=')).toBe(true)
    expect(decodeURIComponent(l.split('text=')[1])).toBe(textoCumpleWhatsApp(ENVIO, '2026-12-28'))
    expect(linkCumpleWhatsApp({ ...ENVIO, whatsapp: '' }, '2026-12-28')).toBeNull()
  })
  it('fechas como día de Costa Rica, sin pasar por la zona de la máquina', () => {
    expect(diaMesTexto('2027-01-02')).toBe('2 de enero')
    expect(diaMesTexto('2026-09-30')).toBe('30 de setiembre')
    expect(condicionesCumple({ min_personas: 5, uno_por_mesa: false, solo_reserva: true })).toBe('para mesas de 5 personas o más y con reserva')
    expect(cuandoCumple(0)).toBe('hoy'); expect(cuandoCumple(1)).toBe('mañana'); expect(cuandoCumple(5)).toBe('en 5 días')
  })
})

describe('caja: texto del beneficio y formulario del alta', () => {
  it('con artículo activo: qué marcar y las condiciones; sin artículo: NO ofrecerlo', () => {
    const a = textoCumpleCaja(CFG)
    expect(a.ofrecer).toBe(true)
    expect(a.detalle).toBe('Solo si: mesa de 5 o más, con reserva, uno por mesa. Marcá el artículo P1 (Postre Ficticio) de «CORTESÍA CLUB».')
    const b = textoCumpleCaja({ ...CFG, lista_para_caja: false })
    expect(b.ofrecer).toBe(false)
    expect(b.detalle).toMatch(/^NO lo ofrezcas/)
  })
  it('cumpleaños del alta: vacío = no lo dio; sin permiso o sin fecha = falta; 31/4 = inválido', () => {
    expect(cumpleDelFormulario('', '', false)).toEqual({ ok: true, cumple: null })
    expect(cumpleDelFormulario('29', '2', true)).toEqual({ ok: true, cumple: { dia: 29, mes: 2 } })
    expect(cumpleDelFormulario('3', '4', false)).toEqual({ ok: false, error: 'falta' })
    expect(cumpleDelFormulario('', '', true)).toEqual({ ok: false, error: 'falta' })
    expect(cumpleDelFormulario('31', '4', true)).toEqual({ ok: false, error: 'invalido' })
  })
})

describe('Escanear → alta en caja con cumpleaños (v3)', () => {
  beforeEach(() => {
    configurarClubUrl('https://club.ejemplo.test')
    H.rol = 'cajero'
    H.rpc.mockReset().mockImplementation(async (fn: string) =>
      fn === 'club_socio_alta_caja_v3' ? { data: { miembro_id: 'm1', estado: 'activo', provisional_hasta: '2026-11-20T12:00:00Z', token_portal: null, cumple: 'guardado' }, error: null }
        : { data: null, error: { message: `no simulada: ${fn}` } })
  })
  function llenar() {
    render(<Escanear />)
    fireEvent.click(screen.getByText(/Nuevo socio del Local Club/))
    const campo = (l: RegExp) => screen.getByText(l).parentElement!.querySelector('input') as HTMLInputElement
    fireEvent.change(campo(/Nombre y apellido/), { target: { value: 'Ana Prueba' } })
    fireEvent.change(campo(/^WhatsApp$/), { target: { value: '80000000' } })
    fireEvent.click(campo(/Verifiqué que es local/))
    fireEvent.click(campo(/Es mayor de 18 años/))
    return campo
  }
  it('día y mes SIN el permiso: «Dar de alta» deshabilitado y no llama a la base', () => {
    llenar()
    fireEvent.change(screen.getByLabelText('Día del cumpleaños'), { target: { value: '12' } })
    fireEvent.change(screen.getByLabelText('Mes del cumpleaños'), { target: { value: '3' } })
    const boton = screen.getByText('Dar de alta').closest('button') as HTMLButtonElement
    expect(boton.disabled).toBe(true)
    fireEvent.click(boton)
    expect(H.rpc).not.toHaveBeenCalled()
  })
  it('con el permiso: manda día, mes y permiso a la v3 y avisa «Cumpleaños guardado»', async () => {
    const campo = llenar()
    fireEvent.change(screen.getByLabelText('Día del cumpleaños'), { target: { value: '12' } })
    fireEvent.change(screen.getByLabelText('Mes del cumpleaños'), { target: { value: '3' } })
    fireEvent.click(campo(/Dio permiso para usar su cumpleaños/))
    fireEvent.click(screen.getByText('Dar de alta'))
    fireEvent.click(screen.getByText('Sí, es este'))   // hallazgo 230: confirma el WhatsApp
    await screen.findByText(/Cumpleaños guardado/)
    const llamada = H.rpc.mock.calls.find(c => c[0] === 'club_socio_alta_caja_v3')!
    expect(llamada[1]).toMatchObject({ p_cumple_dia: 12, p_cumple_mes: 3, p_cumple_permiso: true, p_mayor_edad: true })
  })
  it('sin cumpleaños: los tres en null', async () => {
    llenar()
    fireEvent.click(screen.getByText('Dar de alta'))
    fireEvent.click(screen.getByText('Sí, es este'))   // hallazgo 230: confirma el WhatsApp
    await waitFor(() => expect(H.rpc).toHaveBeenCalled())
    expect(H.rpc.mock.calls[0][1]).toMatchObject({ p_cumple_dia: null, p_cumple_mes: null, p_cumple_permiso: null })
  })
})

describe('Inicio: cumpleaños con WhatsApp', () => {
  let abrir: ReturnType<typeof vi.fn>
  let ventana: { location: { href: string }; close: ReturnType<typeof vi.fn>; closed: boolean }
  let asignar: ReturnType<typeof vi.spyOn>
  const llamadas = () => H.rpc.mock.calls.map(c => c[0] as string).filter(f => f === 'club_cumple_preparar' || f === 'club_cumple_enviar')
  beforeEach(() => {
    H.rol = 'owner'
    localStorage.clear()
    ventana = { location: { href: '' }, close: vi.fn(), closed: false }
    abrir = vi.fn(() => ventana)
    vi.stubGlobal('open', abrir)
    asignar = vi.spyOn(navegar, 'assign').mockImplementation(() => {})
    H.rpc.mockReset().mockImplementation(async (fn: string) => {
      if (fn === 'club_cumple_proximos') return { data: { ...CFG, hoy: '2026-12-28', socios: [
        { miembro_id: 'm1', nombre: 'Ana Prueba', faltan: 5, con_whatsapp: true },
        { miembro_id: 'm2', nombre: 'Beto Prueba', faltan: 0, con_whatsapp: true }] }, error: null }
      if (fn === 'club_cumple_preparar' || fn === 'club_cumple_enviar') return { data: ENVIO, error: null }
      return { data: null, error: { message: `no simulada: ${fn}` } }
    })
  })
  afterEach(() => { vi.unstubAllGlobals(); asignar.mockRestore(); localStorage.clear() })
  it('muestra «Cumpleaños en los próximos 7 días: 2 socios»; prepara SIN marcar, abre wa.me y recién ahí marca enviado', async () => {
    render(<CumplesInicio rol="owner" />)
    await screen.findByText('Cumpleaños en los próximos 7 días: 2 socios')
    expect(screen.getByText('Cumple hoy.')).toBeTruthy()
    fireEvent.click(screen.getByLabelText('Mandar saludo de cumpleaños por WhatsApp a Ana Prueba'))
    await waitFor(() => expect(ventana.location.href).toMatch(/^https:\/\/wa\.me\/15550100001\?text=/))
    await waitFor(() => expect(screen.queryByText('Ana Prueba')).toBeNull())
    expect(abrir).toHaveBeenCalledTimes(1)
    expect(llamadas()).toEqual(['club_cumple_preparar', 'club_cumple_enviar'])   // primero prepara, después marca
    expect(H.rpc.mock.calls.find(c => c[0] === 'club_cumple_enviar')![1]).toMatchObject({ p_miembro: 'm1' })
    expect(asignar).not.toHaveBeenCalled()
  })
  it('si la base dice que ya se mandó: cierra la pestaña, muestra el error y no marca', async () => {
    H.rpc.mockImplementation(async (fn: string) => fn === 'club_cumple_proximos'
      ? { data: { ...CFG, hoy: '2026-12-28', socios: [{ miembro_id: 'm1', nombre: 'Ana Prueba', faltan: 5, con_whatsapp: true }] }, error: null }
      : { data: null, error: { message: 'Ya se le mandó el saludo de cumpleaños de este año' } })
    render(<CumplesInicio rol="owner" />)
    fireEvent.click(await screen.findByLabelText('Mandar saludo de cumpleaños por WhatsApp a Ana Prueba'))
    await screen.findByText(/Ya se le mandó el saludo/)
    expect(ventana.close).toHaveBeenCalled()
    expect(llamadas()).toEqual(['club_cumple_preparar'])
  })
  it('ronda 2: si la pestaña se cerró MIENTRAS esperaba a la base, no carga WhatsApp ni marca enviado', async () => {
    H.rpc.mockImplementation(async (fn: string) => {
      if (fn === 'club_cumple_proximos') return { data: { ...CFG, hoy: '2026-12-28', socios: [{ miembro_id: 'm1', nombre: 'Ana Prueba', faltan: 5, con_whatsapp: true }] }, error: null }
      if (fn === 'club_cumple_preparar') { ventana.closed = true; return { data: ENVIO, error: null } }   // la cierran durante el await
      if (fn === 'club_cumple_enviar') return { data: ENVIO, error: null }
      return { data: null, error: { message: `no simulada: ${fn}` } }
    })
    render(<CumplesInicio rol="owner" />)
    fireEvent.click(await screen.findByLabelText('Mandar saludo de cumpleaños por WhatsApp a Ana Prueba'))
    await screen.findByText(/No se abrió WhatsApp\. Probá de nuevo\./)
    expect(llamadas()).toEqual(['club_cumple_preparar'])
    expect(ventana.location.href).toBe('')
    expect(screen.getByText('Ana Prueba')).toBeTruthy()
  })
  it('ronda 2 (PWA del iPhone): window.open → null va a WhatsApp en la misma ventana SIN marcar; al volver «¿Se abrió WhatsApp?» y «Marcar enviado» marca', async () => {
    abrir.mockReturnValue(null)
    render(<CumplesInicio rol="owner" />)
    fireEvent.click(await screen.findByLabelText('Mandar saludo de cumpleaños por WhatsApp a Ana Prueba'))
    await waitFor(() => expect(asignar).toHaveBeenCalledTimes(1))
    expect(String(asignar.mock.calls[0][0])).toMatch(/^https:\/\/wa\.me\/15550100001\?text=/)
    expect(llamadas()).toEqual(['club_cumple_preparar'])   // NO marcó
    await screen.findByText(/¿Se abrió WhatsApp\? \(saludo a Ana Prueba\)/)
    expect(screen.getByText('Ana Prueba')).toBeTruthy()
    expect(JSON.parse(localStorage.getItem(CLAVE_PENDIENTE)!)).toMatchObject({ miembro: 'm1', usuario: 'u1', local: 'local-prueba' })
    fireEvent.click(screen.getByText('Marcar enviado'))
    await waitFor(() => expect(screen.queryByText('Ana Prueba')).toBeNull())
    expect(llamadas()).toEqual(['club_cumple_preparar', 'club_cumple_enviar'])
    expect(H.rpc.mock.calls.find(c => c[0] === 'club_cumple_enviar')![1]).toMatchObject({ p_miembro: 'm1' })
    expect(localStorage.getItem(CLAVE_PENDIENTE)).toBeNull()
    expect(screen.queryByText(/¿Se abrió WhatsApp\?/)).toBeNull()
  })
  it('ronda 2: la pregunta sobrevive a la recarga de la PWA; «No se abrió» la saca sin marcar', async () => {
    localStorage.setItem(CLAVE_PENDIENTE, JSON.stringify({ miembro: 'm2', nombre: 'Beto Prueba', usuario: 'u1', local: 'local-prueba', en: Date.now() }))
    render(<CumplesInicio rol="owner" />)
    await screen.findByText(/¿Se abrió WhatsApp\? \(saludo a Beto Prueba\)/)
    fireEvent.click(screen.getByText('No se abrió'))
    expect(screen.queryByText(/¿Se abrió WhatsApp\?/)).toBeNull()
    expect(localStorage.getItem(CLAVE_PENDIENTE)).toBeNull()
    expect(llamadas()).toEqual([])
    expect(screen.getByText('Beto Prueba')).toBeTruthy()
  })
  it('una pendiente vieja (más de 6 horas) no se pregunta', async () => {
    localStorage.setItem(CLAVE_PENDIENTE, JSON.stringify({ miembro: 'm2', nombre: 'Beto Prueba', usuario: 'u1', local: 'local-prueba', en: Date.now() - 7 * 3600_000 }))
    render(<CumplesInicio rol="owner" />)
    await screen.findByText('Cumpleaños en los próximos 7 días: 2 socios')
    expect(screen.queryByText(/¿Se abrió WhatsApp\?/)).toBeNull()
  })
  it('una pestaña que vuelve ya cerrada o un window.open que tira error van por la misma ventana, sin marcar', async () => {
    abrir.mockReturnValueOnce({ ...ventana, closed: true }).mockImplementationOnce(() => { throw new Error('bloqueado') })
    render(<CumplesInicio rol="owner" />)
    fireEvent.click(await screen.findByLabelText('Mandar saludo de cumpleaños por WhatsApp a Ana Prueba'))
    await waitFor(() => expect(asignar).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByText('No se abrió'))
    fireEvent.click(screen.getByLabelText('Mandar saludo de cumpleaños por WhatsApp a Ana Prueba'))
    await waitFor(() => expect(asignar).toHaveBeenCalledTimes(2))
    expect(abrir).toHaveBeenCalledTimes(2)
    expect(H.rpc.mock.calls.some(c => c[0] === 'club_cumple_enviar')).toBe(false)
  })
  it('ronda 3: la pendiente de OTRO usuario o de OTRO local no se muestra', async () => {
    for (const otra of [{ usuario: 'u2', local: 'local-prueba' }, { usuario: 'u1', local: 'otro-local' }]) {
      localStorage.setItem(CLAVE_PENDIENTE, JSON.stringify({ miembro: 'm2', nombre: 'Beto Prueba', ...otra, en: Date.now() }))
      const { unmount } = render(<CumplesInicio rol="owner" />)
      await screen.findByText('Cumpleaños en los próximos 7 días: 2 socios')
      expect(screen.queryByText(/¿Se abrió WhatsApp\?/)).toBeNull()
      expect(screen.queryByText('Marcar enviado')).toBeNull()
      unmount()
    }
  })
  it('ronda 3 (doble toque): «Marcar enviado» queda deshabilitado mientras espera a la base y marca UNA vez', async () => {
    let soltar!: () => void
    H.rpc.mockImplementation(async (fn: string) => {
      if (fn === 'club_cumple_proximos') return { data: { ...CFG, hoy: '2026-12-28', socios: [{ miembro_id: 'm2', nombre: 'Beto Prueba', faltan: 0, con_whatsapp: true }] }, error: null }
      if (fn === 'club_cumple_enviar') { await new Promise<void>(r => { soltar = r }); return { data: ENVIO, error: null } }
      return { data: null, error: { message: `no simulada: ${fn}` } }
    })
    localStorage.setItem(CLAVE_PENDIENTE, JSON.stringify({ miembro: 'm2', nombre: 'Beto Prueba', usuario: 'u1', local: 'local-prueba', en: Date.now() }))
    render(<CumplesInicio rol="owner" />)
    const boton = (await screen.findByText('Marcar enviado')).closest('button') as HTMLButtonElement
    fireEvent.click(boton); fireEvent.click(boton)
    const marcando = (await screen.findByText('Marcando…')).closest('button') as HTMLButtonElement
    expect(marcando.disabled).toBe(true)
    fireEvent.click(marcando)
    await waitFor(() => expect(soltar).toBeTypeOf('function'))
    soltar()
    await waitFor(() => expect(screen.queryByText('Beto Prueba')).toBeNull())
    expect(llamadas()).toEqual(['club_cumple_enviar'])
  })
  it('ronda 3: si la base contesta «Ya se le mandó» al marcar, es éxito: sin error y con la lista refrescada', async () => {
    let lecturas = 0
    H.rpc.mockImplementation(async (fn: string) => {
      if (fn === 'club_cumple_proximos') {
        lecturas++
        return { data: { ...CFG, hoy: '2026-12-28', socios: lecturas === 1 ? [{ miembro_id: 'm2', nombre: 'Beto Prueba', faltan: 0, con_whatsapp: true }] : [] }, error: null }
      }
      if (fn === 'club_cumple_enviar') return { data: null, error: { message: 'Ya se le mandó el saludo de cumpleaños de este año' } }
      return { data: null, error: { message: `no simulada: ${fn}` } }
    })
    localStorage.setItem(CLAVE_PENDIENTE, JSON.stringify({ miembro: 'm2', nombre: 'Beto Prueba', usuario: 'u1', local: 'local-prueba', en: Date.now() }))
    const { container } = render(<CumplesInicio rol="owner" />)
    fireEvent.click(await screen.findByText('Marcar enviado'))
    await waitFor(() => expect(lecturas).toBe(2))
    await waitFor(() => expect(screen.queryByText('Beto Prueba')).toBeNull())
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(localStorage.getItem(CLAVE_PENDIENTE)).toBeNull()
  })
  it('ronda 3 (computadora): con WhatsApp ya abierto y «Ya se le mandó» al marcar, tampoco muestra error', async () => {
    H.rpc.mockImplementation(async (fn: string) => {
      if (fn === 'club_cumple_proximos') return { data: { ...CFG, hoy: '2026-12-28', socios: [{ miembro_id: 'm1', nombre: 'Ana Prueba', faltan: 5, con_whatsapp: true }] }, error: null }
      if (fn === 'club_cumple_preparar') return { data: ENVIO, error: null }
      return { data: null, error: { message: 'Ya se le mandó el saludo de cumpleaños de este año' } }
    })
    const { container } = render(<CumplesInicio rol="owner" />)
    fireEvent.click(await screen.findByLabelText('Mandar saludo de cumpleaños por WhatsApp a Ana Prueba'))
    await waitFor(() => expect(screen.queryByText('Ana Prueba')).toBeNull())
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(ventana.close).not.toHaveBeenCalled()
  })
  it('ronda 3 (computadora): si el marcado falla con WhatsApp ya abierto, el reintento es solo «Marcar enviado» y NO reabre WhatsApp', async () => {
    let falla = true
    H.rpc.mockImplementation(async (fn: string) => {
      if (fn === 'club_cumple_proximos') return { data: { ...CFG, hoy: '2026-12-28', socios: [{ miembro_id: 'm1', nombre: 'Ana Prueba', faltan: 5, con_whatsapp: true }] }, error: null }
      if (fn === 'club_cumple_preparar') return { data: ENVIO, error: null }
      if (fn === 'club_cumple_enviar') return falla ? { data: null, error: { message: 'Algo falló en la base' } } : { data: ENVIO, error: null }
      return { data: null, error: { message: `no simulada: ${fn}` } }
    })
    render(<CumplesInicio rol="owner" />)
    fireEvent.click(await screen.findByLabelText('Mandar saludo de cumpleaños por WhatsApp a Ana Prueba'))
    await screen.findByText(/WhatsApp ya se abrió, pero no quedó marcado/)
    const href = ventana.location.href
    expect(href).toMatch(/^https:\/\/wa\.me\//)
    expect(ventana.close).not.toHaveBeenCalled()
    expect(screen.getByText(/WhatsApp ya se abrió \(saludo a Ana Prueba\)/)).toBeTruthy()
    expect(screen.queryByText('No se abrió')).toBeNull()
    expect((screen.getByLabelText('Mandar saludo de cumpleaños por WhatsApp a Ana Prueba') as HTMLButtonElement).disabled).toBe(true)
    falla = false
    fireEvent.click(screen.getByText('Marcar enviado'))
    await waitFor(() => expect(screen.queryByText('Ana Prueba')).toBeNull())
    expect(abrir).toHaveBeenCalledTimes(1)
    expect(ventana.location.href).toBe(href)
    expect(asignar).not.toHaveBeenCalled()
    expect(llamadas()).toEqual(['club_cumple_preparar', 'club_cumple_enviar', 'club_cumple_enviar'])
    expect(localStorage.getItem(CLAVE_PENDIENTE)).toBeNull()
  })
  it('apagado o sin nadie: no muestra nada', async () => {
    H.rpc.mockImplementation(async () => ({ data: { ...CFG, activo: false, hoy: '2026-12-28', socios: [] }, error: null }))
    const { container } = render(<CumplesInicio rol="owner" />)
    await waitFor(() => expect(H.rpc).toHaveBeenCalled())
    expect(container.textContent).toBe('')
  })
})

describe('Inicio: deshacer «enviado» (mig 186, solo owner)', () => {
  const PROX = { ...CFG, hoy: '2026-12-28', socios: [{ miembro_id: 'm2', nombre: 'Beto Prueba', faltan: 3, con_whatsapp: true }] }
  const YA = [{ miembro_id: 'm1', nombre: 'Ana Prueba', faltan: 5, enviado_en: '2026-12-28T15:00:00Z' }]
  let enviados: typeof YA
  beforeEach(() => {
    enviados = YA
    H.rpc.mockReset().mockImplementation(async (fn: string) => {
      if (fn === 'club_cumple_proximos') return { data: PROX, error: null }
      if (fn === 'club_cumple_enviados') return { data: enviados, error: null }
      if (fn === 'club_cumple_deshacer_envio') { enviados = []; return { data: true, error: null } }
      return { data: null, error: { message: `no simulada: ${fn}` } }
    })
  })
  afterEach(() => { vi.unstubAllGlobals() })
  it('el owner ve «Ya saludados» y deshace con la nota que escribe; la lista se recarga', async () => {
    vi.stubGlobal('prompt', vi.fn(() => '  se tocó por error  '))
    render(<CumplesInicio rol="owner" />)
    fireEvent.click(await screen.findByLabelText('Deshacer «enviado» del saludo a Ana Prueba'))
    await waitFor(() => expect(H.rpc.mock.calls.some(c => c[0] === 'club_cumple_deshacer_envio')).toBe(true))
    expect(H.rpc.mock.calls.find(c => c[0] === 'club_cumple_deshacer_envio')![1]).toMatchObject({ p_miembro: 'm1', p_nota: 'se tocó por error' })
    await waitFor(() => expect(screen.queryByLabelText('Deshacer «enviado» del saludo a Ana Prueba')).toBeNull())
    expect(H.rpc.mock.calls.filter(c => c[0] === 'club_cumple_proximos').length).toBe(2)
  })
  it('si cancela el motivo, no llama a la base', async () => {
    vi.stubGlobal('prompt', vi.fn(() => null))
    render(<CumplesInicio rol="owner" />)
    fireEvent.click(await screen.findByLabelText('Deshacer «enviado» del saludo a Ana Prueba'))
    expect(H.rpc.mock.calls.some(c => c[0] === 'club_cumple_deshacer_envio')).toBe(false)
  })
  it('si la base rechaza la nota, muestra el motivo', async () => {
    vi.stubGlobal('prompt', vi.fn(() => 'x'))
    H.rpc.mockImplementation(async (fn: string) => fn === 'club_cumple_proximos' ? { data: PROX, error: null }
      : fn === 'club_cumple_enviados' ? { data: YA, error: null }
      : { data: null, error: { message: 'Escribí una nota (de 3 a 500 caracteres) con el motivo' } })
    render(<CumplesInicio rol="owner" />)
    fireEvent.click(await screen.findByLabelText('Deshacer «enviado» del saludo a Ana Prueba'))
    await screen.findByText(/Escribí una nota/)
  })
  it('el manager no ve «Ya saludados» ni llama a club_cumple_enviados', async () => {
    // el manager pasa por asegurarLocalParaRol: lista de locales (club_config) + club_mis_locales (243)
    const datosLocales = { data: [{ location_id: 'local-prueba', nombre: 'Local Prueba', club_activo: true }], error: null }
    H.from.mockReturnValue({ select: () => ({ order: () => Promise.resolve(datosLocales) }) })
    const base = H.rpc.getMockImplementation()!
    H.rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) =>
      fn === 'club_mis_locales' ? { data: ['local-prueba'], error: null } : base(fn, args))
    render(<CumplesInicio rol="manager" />)
    await screen.findByText('Beto Prueba')
    expect(screen.queryByText(/Ya saludados/)).toBeNull()
    expect(H.rpc.mock.calls.some(c => c[0] === 'club_cumple_enviados')).toBe(false)
  })
  it('owner sin nadie por saludar pero con saludados: se muestra igual para poder deshacer', async () => {
    H.rpc.mockImplementation(async (fn: string) => fn === 'club_cumple_proximos' ? { data: { ...PROX, socios: [] }, error: null }
      : fn === 'club_cumple_enviados' ? { data: YA, error: null } : { data: null, error: { message: 'no simulada' } })
    render(<CumplesInicio rol="owner" />)
    await screen.findByLabelText('Deshacer «enviado» del saludo a Ana Prueba')
  })
  it('sin la 186 (club_cumple_enviados falla): el Inicio sigue igual', async () => {
    H.rpc.mockImplementation(async (fn: string) => fn === 'club_cumple_proximos' ? { data: PROX, error: null }
      : { data: null, error: { message: 'function public.club_cumple_enviados does not exist' } })
    render(<CumplesInicio rol="owner" />)
    await screen.findByText('Beto Prueba')
    expect(screen.queryByText(/Ya saludados/)).toBeNull()
  })
})

describe('Promociones: beneficio de cumpleaños', () => {
  beforeEach(() => {
    H.rpc.mockReset().mockImplementation(async (fn: string, args: Record<string, unknown>) => {
      if (fn === 'club_cumple_config_ver') return { data: { ...CFG, activo: false }, error: null }
      if (fn === 'club_cortesias_listar') return { data: [{ id: 'k1', codigo_producto: 'P1', nombre: 'Postre Ficticio', activa: true }], error: null }
      if (fn === 'club_cumple_config_guardar') return { data: { ...CFG, ...(args.p_datos as object) }, error: null }
      return { data: null, error: { message: `no simulada: ${fn}` } }
    })
  })
  it('quien edita cambia el texto y lo enciende: manda el formulario entero', async () => {
    render(<ConfigCumple edita />)
    const texto = await screen.findByLabelText('Beneficio')
    fireEvent.change(texto, { target: { value: 'una copa de vino' } })
    fireEvent.click(screen.getByText('Encender'))
    await screen.findByText(/Encendido/)
    const g = H.rpc.mock.calls.find(c => c[0] === 'club_cumple_config_guardar')!
    expect(g[1].p_datos).toEqual({ activo: true, beneficio: 'una copa de vino', min_personas: 5, dias_antes: 7, dias_despues: 7,
      uno_por_mesa: true, solo_reserva: true, reserva_url: 'https://reservas.ejemplo.test/r?rid=1', cortesia_id: 'k1' })
  })
  it('180: el link de reservas es del local: se muestra solo lectura con «Se edita en Club → Ajustes», sin campo editable', async () => {
    render(<ConfigCumple edita />)
    await screen.findByLabelText('Beneficio')
    expect(screen.getByLabelText('Link de reservas del local').textContent).toBe('https://reservas.ejemplo.test/r?rid=1')
    expect(screen.getByText(/Se edita en Club → Ajustes/)).toBeTruthy()
    expect(screen.queryByLabelText('Link de reserva')).toBeNull()
    expect(document.querySelectorAll('input[inputmode="url"]').length).toBe(0)
  })
  it('quien no edita solo ve', async () => {
    render(<ConfigCumple edita={false} />)
    await screen.findByText(/Hoy:/)
    expect(screen.queryByText('Encender')).toBeNull()
    expect(screen.queryByLabelText('Beneficio')).toBeNull()
  })
})
