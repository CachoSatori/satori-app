// @vitest-environment happy-dom
// Recetario · «Pendientes» en pantalla (antes «Salud», PR 7): grupos por la venta que destraban, sin los vacíos, sin enlaces a vistas que no
// existen y con el error dicho. Datos ficticios.
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { GRUPOS_LLENOS, saludCruda } from './saludFicticia.testutil'
import { parsearCostos } from '../costos/costosLogica'
import { parsearSalud } from './saludLogica'

const H = vi.hoisted(() => ({ costos: vi.fn(), salud: vi.fn(), contar: vi.fn(), contenido: vi.fn(), locales: vi.fn() }))
vi.mock('../../../shared/api/invConteo', () => ({ misLocales: () => H.locales() }))
vi.mock('../../../shared/api/invCompras', () => ({ guardarContenido: (...a: unknown[]) => H.contenido(...a) }))
vi.mock('../../../shared/api/recetarioVinculos', () => ({ leerSalud: (l: string) => H.salud(l) }))
vi.mock('../../../shared/api/recetarioCostos', () => ({ leerCostos: (l: string) => H.costos(l) }))
vi.mock('../../../shared/api/recetarioIngredientes', () => ({ contarSinProducto: (l: string) => H.contar(l) }))
vi.mock('../venta/LigarVenta', () => ({ default: ({ local, empezarEn, onVolver }: { local: string; empezarEn: string; onVolver: () => void }) => <div data-testid="ligar-venta" onClick={onVolver}>{local}:{empezarEn}</div> }))
import SaludRecetario from './SaludRecetario'

const ok = (g = {}, m = {}) => ({ ok: true, dato: parsearSalud(saludCruda(g, m)) })
const completo = (n: number) => ({ ok: true, dato: { cobertura: { confiable: n } } })
async function abrir(vistas = ['salud', 'venta', 'publicar'], rol = 'owner') {
  const onIr = vi.fn()
  const r = render(<SaludRecetario vista="salud" rol={rol} usuario="u" vistas={vistas} onIr={onIr} />)
  await act(async () => {})
  return { onIr, ...r }
}
beforeEach(() => {
  for (const f of [H.costos, H.salud, H.contar, H.contenido, H.locales]) f.mockReset()
  H.contar.mockResolvedValue({ sinProducto: 96, total: 136 }); H.costos.mockResolvedValue(completo(0.31))
  H.locales.mockResolvedValue({ ok: true, data: [{ id: 'local-ficticio', nombre: 'Local' }] })
})
afterEach(cleanup)

describe('Pendientes', () => {
  it('muestra la barra y los grupos por la venta que destraban; el que está en cero no se dibuja', async () => {
    H.salud.mockResolvedValue(ok(GRUPOS_LLENOS, { con_decision: 0.81, con_ficha_publicada: 0.61, con_costo_confiable: 0.46 }))
    await abrir()
    expect(screen.getByTestId('escalones').textContent).toBe('De lo que se vende: 81 % ya dice qué receta es y 61 % tiene la receta publicada.')
    // el número de la barra es el de «Costos» (309), no el de la 298, que mira menos motivos
    expect(screen.getByTestId('metrica').textContent).toBe('31 %')
    expect(screen.getByRole('img').getAttribute('aria-label')).toBe('31 % de la venta; la meta es 80 %')
    expect(screen.getAllByTestId(/^grupo-/).map(x => x.dataset.testid)).toEqual(
      ['grupo-con_el_jefe', 'grupo-ingredientes', 'grupo-sin_decidir', 'grupo-datos', 'grupo-aprovechamiento', 'grupo-cambio_de_nombre'])
    expect(document.body.textContent).not.toMatch(/₡|colones/)
  })
  it('«Ingredientes» sin su vista: se ve la lista acá y nunca navega', async () => {
    H.salud.mockResolvedValue(ok(GRUPOS_LLENOS))
    const a = await abrir()
    fireEvent.click(screen.getByRole('button', { name: 'Ver: Confirmar con qué producto se hace cada ingrediente' }))
    expect(screen.getByText('Ingrediente Uno')).toBeTruthy()
    expect(a.onIr).not.toHaveBeenCalled()
  })
  describe('el renglón «Confirmar con qué producto se hace cada ingrediente»', () => {
    const TODAS = ['salud', 'venta', 'publicar', 'ingredientes'], ABRIR = 'Abrir: Confirmar con qué producto se hace cada ingrediente'
    const cuenta = () => screen.getByTestId('cuenta-ingredientes').textContent
    it('uno solo, con su cantidad y lo que frena; abre su pantalla con el local elegido', async () => {
      H.salud.mockResolvedValue(ok(GRUPOS_LLENOS)); const { onIr } = await abrir(TODAS)
      expect(H.contar).toHaveBeenCalledWith('local-ficticio'); expect(cuenta()).toBe('Faltan 96 de 136 · frenan el 25 % de la venta')
      expect(screen.getAllByTestId('grupo-ingredientes')).toHaveLength(1)
      fireEvent.click(screen.getByRole('button', { name: ABRIR })); expect(onIr).toHaveBeenCalledWith('ingredientes', 'local-ficticio')
    })
    it('está aunque la base no traiga su grupo (todavía no se ligó lo que se vende) o «Salud» no cargue', async () => {
      H.salud.mockResolvedValue(ok()); await abrir(TODAS); expect(cuenta()).toBe('Faltan 96 de 136'); cleanup()
      H.salud.mockResolvedValue({ ok: false, error: 'Sin señal.' }); const { onIr } = await abrir(TODAS)
      expect(cuenta()).toBe('Faltan 96 de 136'); fireEvent.click(screen.getByRole('button', { name: ABRIR })); expect(onIr).toHaveBeenCalledWith('ingredientes', 'local-ficticio')
    })
    it('si no se pudo contar dice «Sin comprobar», nunca cero', async () => {
      H.salud.mockResolvedValue(ok(GRUPOS_LLENOS)); H.contar.mockResolvedValue(null); await abrir(TODAS)
      expect(cuenta()).toContain('Sin comprobar'); expect(cuenta()).not.toMatch(/Faltan? \d|Todos/)
    })
    it('cuando están todos, lo dice y se sigue pudiendo abrir', async () => {
      H.salud.mockResolvedValue(ok()); H.contar.mockResolvedValue({ sinProducto: 0, total: 136 }); await abrir(TODAS)
      expect(cuenta()).toBe('Todos tienen su producto'); expect(screen.getByRole('button', { name: ABRIR })).toBeTruthy()
    })
  })
  describe('lo que no se pudo leer', () => {
    const TODAS = ['venta', 'publicar', 'ingredientes'], orden = () => screen.getAllByTestId(/^grupo-/).map(x => x.dataset.testid!.slice(6))
    it('la barra: «Sin comprobar», sin número ni barra; reintentar la vuelve a leer', async () => {
      H.salud.mockResolvedValue(ok(GRUPOS_LLENOS)); H.costos.mockResolvedValue({ ok: false, error: 'x' }); await abrir(TODAS)
      expect(screen.getByTestId('metrica').textContent).toBe('Sin comprobar'); expect(screen.queryByRole('img')).toBeNull()
      H.costos.mockResolvedValue(completo(0)); fireEvent.click(screen.getByRole('button', { name: /Volver a leer/ })); await act(async () => {})
      expect(screen.getByTestId('metrica').textContent).toBe('0 %')
    })
    it('la barra colgada no se queda «Contando…» para siempre', async () => {
      vi.useFakeTimers()
      try {
        H.salud.mockResolvedValue(ok()); H.costos.mockReturnValue(new Promise(() => {})); await abrir(TODAS)
        expect(screen.getByTestId('metrica').textContent).toBe('Contando…')
        await act(async () => { await vi.advanceTimersByTimeAsync(20_000) })
        expect(screen.getByTestId('metrica').textContent).toBe('Sin comprobar')
      } finally { vi.useRealTimers() }
    })
    it('un grupo sin su cantidad se queda en la lista, «Sin comprobar», después de lo medido y antes de lo que no se mide', async () => {
      H.salud.mockResolvedValue(ok({ ...GRUPOS_LLENOS, fichas_para_publicar: {}, datos_que_faltan: { cuantos: 4, items: [] } })); await abrir(TODAS)
      expect(orden()).toEqual(['con_el_jefe', 'ingredientes', 'sin_decidir', 'para_publicar', 'datos', 'aprovechamiento', 'cambio_de_nombre'])
      expect(screen.getByTestId('grupo-para_publicar').textContent).toContain('Sin comprobar'); expect(screen.getByTestId('grupo-para_publicar').textContent).not.toMatch(/\b0\b/)
      expect(screen.getByTestId('grupo-datos').textContent).toContain('4 datos · cuánta venta frena, sin comprobar')
      expect(screen.getByTestId('grupo-aprovechamiento').textContent).not.toContain('sin comprobar')
    })
    it('si falla la lista entera, se dice y los tres trabajos se abren igual; nunca «no falta nada»', async () => {
      H.salud.mockResolvedValue({ ok: false, error: 'Sin señal.' }); H.contar.mockResolvedValue(null); const { onIr } = await abrir(TODAS)
      expect(screen.getByRole('alert').textContent).toContain('sin comprobar'); expect(orden()).toEqual(['sin_decidir', 'para_publicar', 'ingredientes'])
      expect(screen.getByTestId('grupos').textContent!.match(/Sin comprobar/g)).toHaveLength(3); expect(document.body.textContent).not.toMatch(/No falta nada|\b0\b/)
      fireEvent.click(screen.getByRole('button', { name: 'Abrir: Publicar las recetas' })); expect(onIr).toHaveBeenCalledWith('publicar', 'local-ficticio')
    })
    it('«No falta nada» pide todo leído: con los ingredientes sin contar o sin terminar, no sale', async () => {
      H.salud.mockResolvedValue(ok()); H.costos.mockResolvedValue(completo(1))
      for (const [c, sale] of [[null, false], [{ sinProducto: 3, total: 9 }, false], [{ sinProducto: 0, total: 9 }, true]] as const) {
        cleanup(); H.contar.mockResolvedValue(c); await abrir(TODAS); expect(!!screen.queryByText(/^No falta nada/), JSON.stringify(c)).toBe(sale)
      }
    })
    it('sin renglones y con la barra a medias dice dónde está lo que falta; con la barra sin leer, no dice nada', async () => {
      H.salud.mockResolvedValue(ok()); H.contar.mockResolvedValue({ sinProducto: 0, total: 9 }); await abrir(TODAS)
      expect(document.body.textContent).toContain('todavía hay platos sin el costo completo'); expect(document.body.textContent).not.toContain('No falta nada')
      cleanup(); H.costos.mockResolvedValue({ ok: false, error: 'x' }); await abrir(TODAS); expect(document.body.textContent).not.toMatch(/No falta nada|No queda nada/)
    })
  })
  it('lo que está al día se sigue abriendo: ahí se corrige y se deshace', async () => {
    H.salud.mockResolvedValue(ok()); const { onIr, rerender } = await abrir()
    fireEvent.click(screen.getByRole('button', { name: 'Ver: Recetas publicadas' })); expect(onIr).toHaveBeenLastCalledWith('publicar', 'local-ficticio')
    fireEvent.click(screen.getByRole('button', { name: 'Ver: Qué receta es cada cosa que se vende' })); expect(onIr).toHaveBeenLastCalledWith('venta', 'local-ficticio')
    rerender(<SaludRecetario vista="venta" rol="owner" usuario="u" vistas={['venta']} onIr={onIr} />); expect(screen.getByTestId('ligar-venta').textContent).toBe('local-ficticio:decididos')
  })
  it('publicar: el encargado lo abre y lo mira, pero no se lo manda ahí como lo que más destraba', async () => {
    const g = { fichas_para_publicar: { cuantas: 2, frena: 0.4 }, sin_decidir: GRUPOS_LLENOS.sin_decidir }
    for (const [rol, va] of [['owner', 'publicar'], ['contador', 'publicar'], ['manager', 'venta']]) {
      cleanup(); H.salud.mockResolvedValue(ok(g)); const { onIr } = await abrir(undefined, rol)
      expect(screen.getByTestId('grupo-para_publicar').textContent!.includes('las publican el dueño y el contador')).toBe(rol === 'manager')
      expect(screen.getByRole('button', { name: 'Abrir: Publicar las recetas' })).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: /Seguir con lo que más destraba/ })); expect(onIr).toHaveBeenCalledWith(va, 'local-ficticio')
    }
  })
  it('la barra: si la respuesta no trae la cobertura, «Sin comprobar» y no 0 %', async () => {
    H.salud.mockResolvedValue(ok(GRUPOS_LLENOS)); H.costos.mockResolvedValue({ ok: true, dato: parsearCostos({ local: 'l', fecha: '2026-12-23', filas: [] }) }); await abrir()
    expect(screen.getByTestId('metrica').textContent).toBe('Sin comprobar'); expect(screen.queryByRole('img')).toBeNull()
  })
  describe('el local de la dirección manda', () => {
    const DOS = { ok: true, data: [{ id: 'santa-teresa', nombre: 'Uno' }, { id: 'local-n', nombre: 'Dos' }] }
    const elegido = () => screen.getAllByRole('button', { pressed: true }).map(b => b.textContent)
    it('al entrar, al cambiar y al volver de confirmar lo que se vende', async () => {
      H.locales.mockResolvedValue(DOS); H.salud.mockResolvedValue(ok(GRUPOS_LLENOS)); const onIr = vi.fn()
      const v = (vista: 'salud' | 'venta', l: string | null) => <SaludRecetario vista={vista} rol="owner" usuario="u" vistas={['venta']} localInicial={l} onIr={onIr} />
      const { rerender } = render(v('salud', 'local-n')); await act(async () => {}); expect(elegido()).toEqual(['Dos']); expect(H.salud).toHaveBeenLastCalledWith('local-n')
      fireEvent.click(screen.getByRole('button', { name: 'Uno' })); expect(elegido()).toEqual(['Uno']); expect(onIr).toHaveBeenLastCalledWith('salud', 'santa-teresa')
      rerender(v('salud', 'santa-teresa')); await act(async () => {}); expect(elegido()).toEqual(['Uno'])
      rerender(v('salud', 'local-n')); await act(async () => {}); expect(elegido()).toEqual(['Dos'])
      rerender(v('venta', 'local-n')); fireEvent.click(screen.getByTestId('ligar-venta')); expect(onIr).toHaveBeenLastCalledWith('salud', 'local-n')
    })
  })
  it('mientras se espera lo del jefe, la lista no se puede tocar; ya se está leyendo', async () => {
    H.salud.mockResolvedValue(ok(GRUPOS_LLENOS)); const p = (e: boolean) => <SaludRecetario vista="salud" rol="owner" usuario="u" vistas={['venta']} esperar={e} onIr={vi.fn()} />
    const { rerender } = render(p(true)); await act(async () => {}); expect(screen.queryAllByRole('button')).toEqual([]); expect(H.salud).toHaveBeenCalledTimes(1)
    rerender(p(false)); expect(screen.getAllByRole('button').length).toBeGreaterThan(0); expect(H.salud).toHaveBeenCalledTimes(1)
  })
  it('sin ventas en el período no hay barra y no afirma que esté todo confirmado: ese renglón se abre igual', async () => {
    const cruda = saludCruda(); H.salud.mockResolvedValue({ ok: true, dato: parsearSalud({ ...cruda, codigos_vendidos: 0 }) }); await abrir()
    expect(screen.queryByTestId('metrica')).toBeNull(); expect(document.body.textContent).toContain('No hay ventas del PoS')
    expect(document.body.textContent).not.toMatch(/Todo confirmado|No falta nada/); expect(screen.getByTestId('hechos').textContent).not.toContain('cosa que se vende')
    expect(screen.getByTestId('grupo-sin_decidir').textContent).toContain('Sin ventas para comprobar'); expect(screen.getByRole('button', { name: 'Abrir: Confirmar qué receta es cada cosa que se vende' })).toBeTruthy()
  })
  it('«Seguir con lo que más destraba» abre lo primero que se puede trabajar, no lo que espera al jefe', async () => {
    H.salud.mockResolvedValue(ok({ sin_decidir: GRUPOS_LLENOS.sin_decidir, fichas_con_el_jefe: GRUPOS_LLENOS.fichas_con_el_jefe }))
    const { onIr } = await abrir()
    fireEvent.click(screen.getByRole('button', { name: /Seguir con lo que más destraba/ }))
    expect(onIr).toHaveBeenCalledWith('venta', 'local-ficticio')
  })
  it('un código que cambió de nombre abre directo «Ya decididos»', async () => {
    H.salud.mockResolvedValue(ok(GRUPOS_LLENOS))
    const { onIr, rerender } = await abrir()
    fireEvent.click(screen.getByRole('button', { name: /Abrir: Mirar lo que cambió de nombre/ }))
    rerender(<SaludRecetario vista="venta" rol="owner" usuario="u" vistas={['venta']} onIr={onIr} />)
    expect(screen.getByTestId('ligar-venta').textContent).toBe('local-ficticio:decididos')
  })
  it('«¿Cuánto trae?»: un número ilegible no se guarda; dos toques guardan una vez', async () => {
    H.salud.mockResolvedValue(ok(GRUPOS_LLENOS))
    H.contenido.mockResolvedValue({ ok: true, dato: {} })
    await abrir()
    fireEvent.click(screen.getByRole('button', { name: /Ver: Completar los datos que faltan/ }))
    fireEvent.click(screen.getByRole('button', { name: '¿Cuánto trae?' }))
    fireEvent.change(screen.getByLabelText('Cuánto trae'), { target: { value: '1.500' } })
    fireEvent.click(screen.getByRole('button', { name: 'Listo' }))
    expect(screen.getByRole('alert').textContent).toContain('sin punto de miles')
    expect(H.contenido).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Cuánto trae'), { target: { value: '750' } })
    const b = screen.getByRole('button', { name: 'Listo' })
    act(() => { b.click(); b.click() })
    await waitFor(() => expect(H.salud).toHaveBeenCalledTimes(2))
    expect(H.contenido.mock.calls).toEqual([['p1', 'ml', 750, 'manual']])
  })
  it('sin permiso o sin señal: lo dice y deja reintentar; sin local, también', async () => {
    H.salud.mockResolvedValue({ ok: false, error: 'Solo gerencia de ese local.' })
    await abrir()
    expect(screen.getByRole('alert').textContent).toContain('Solo gerencia de ese local.')
    cleanup()
    H.locales.mockResolvedValue({ ok: true, data: [] })
    await abrir()
    expect(screen.getByRole('alert').textContent).toContain('no tiene un local asignado')
  })
})

describe('Safari y la barra del celular (números del CSS)', () => {
  const css = fs.readFileSync(path.join(__dirname, 'salud.css'), 'utf8')
  const shell = fs.readFileSync(path.join(__dirname, '../../../shared/layout/AppShell.css'), 'utf8')
  const capa = (t: string, c: string) => Number(new RegExp(`\\${c} \\{[^}]*z-index:\\s*(\\d+)`).exec(t)?.[1])
  it('nada alineado por la línea de base; la hoja va encima de la barra y el pie, arriba de ella', () => {
    for (const f of ['salud.css', 'SaludRecetario.tsx', '../venta/LigarVenta.tsx', '../venta/HojaDecidir.tsx']) {
      expect(fs.readFileSync(path.join(__dirname, f), 'utf8'), f).not.toMatch(/baseline/)
    }
    expect(capa(css, '.lig-hoja-fondo')).toBeGreaterThan(capa(shell, '.shell-barra'))
    expect(css).toMatch(/\.shell-contenido \.lig-pie \{ bottom: calc\(var\(--shell-barra-alto\)/)
  })
})
