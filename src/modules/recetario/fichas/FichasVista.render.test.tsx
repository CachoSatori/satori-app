// @vitest-environment happy-dom
// Recetario → «Recetas» en pantalla (antes «Fichas»), por rol. Datos ficticios. La lectura (getFichas) se reemplaza por fichas armadas con
// la misma lógica que usa la app.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { armarFichas, type Entrada } from './fichasLogica'

const H = vi.hoisted(() => ({ entrada: null as unknown as Entrada, falla: false }))
vi.mock('../../../shared/api/recetarioFichas', () => ({
  puedeVerOrigen: (rol: string) => rol === 'owner' || rol === 'contador',
  getFichas: async (rol: string) => (H.falla ? { ok: false, error: 'No se pudieron leer las fichas.' } : { ok: true, dato: armarFichas({ ...H.entrada, importacion: rol === 'manager' ? null : H.entrada.importacion }) }),
}))

const A = vi.hoisted(() => ({ leer: vi.fn() }))
vi.mock('../../../shared/api/recetarioAlergenos', () => ({ leerAlergenos: () => A.leer(), sumarAlergenos: vi.fn(), quitarAlergeno: vi.fn() }))
vi.mock('../jefe/RevisarSesion', () => ({ EnviadasGerencia: ({ perfil, rol }: { perfil: string; rol: string }) => <div data-testid="con-jefe">{perfil}:{rol}</div> }))
import FichasVista from './FichasVista'

H.entrada = {
  recetas: [
    { id: 'a', nombre: 'Plato A', area: 'cocina', tipo: 'plato', activa: true, id_origen: 'drive-ficticio-a', categoria: null },
    { id: 'p', nombre: 'Preparación P', area: 'cocina', tipo: 'preparacion', activa: true, id_origen: 'ref:cocina:p', categoria: null },
    { id: 't', nombre: 'Trago T', area: 'barra', tipo: 'plato', activa: true, id_origen: 'drive-ficticio-t', categoria: null },
  ],
  versiones: [
    { id: 'v-a', receta_id: 'a', location_id: null, numero: null, estado: 'borrador', vigente_desde: null, rinde_cantidad: 1, rinde_unidad: 'porcion',
      porcion_texto: null, pasos: [{ texto: 'Primer paso' }], actualizado_en: '2026-12-11T12:00:00Z' },
    { id: 'v-t', receta_id: 't', location_id: null, numero: null, estado: 'borrador', vigente_desde: null, rinde_cantidad: 1, rinde_unidad: 'porcion',
      porcion_texto: null, pasos: [], actualizado_en: '2026-12-11T12:00:00Z' },
  ],
  lineas: [
    { version_id: 'v-a', orden: 0, insumo_id: 'i1', subreceta_id: null, cantidad: 120, unidad: 'g', nota: null },
    { version_id: 'v-a', orden: 2, insumo_id: null, subreceta_id: 'p', cantidad: 40, unidad: 'g', nota: null },
    { version_id: 'v-t', orden: 0, insumo_id: 'i2', subreceta_id: null, cantidad: 30, unidad: 'ml', nota: null },
  ],
  insumos: [{ id: 'i1', nombre: 'Ingrediente uno', unidad_base: 'g' }, { id: 'i2', nombre: 'Ingrediente dos', unidad_base: 'ml' }],
  importacion: [
    { receta_id: 'a', referida: false, estado: 'por_completar', resultado: 'creada', corrida_id: 3, actualizado_en: '2026-12-11T12:00:00Z',
      version_id: 'v-a', carpeta: 'incompletas', estado_fuente: 'Incompleta',
      lineas_origen: [{ orden: 0, texto: 'uno', valida: true }, { orden: 1, texto: '2 cdas colmadas', cantidad: 2, unidad: null, valida: false },
                      { orden: 2, texto: 'salsa', valida: true }],
      dudas: [{ tipo: 'unidad_desconocida', linea: 1, detalle: 'unidad vacía' }] },
    { receta_id: 't', referida: false, estado: 'por_completar', resultado: 'creada', corrida_id: 3, actualizado_en: '2026-12-11T12:00:00Z',
      version_id: 'v-t', carpeta: 'incompletas', estado_fuente: 'Incompleta', lineas_origen: [{ orden: 0, texto: 'dos', valida: true }], dudas: [] },
  ],
}

afterEach(cleanup)

describe('Recetario → Recetas', () => {
  it.each(['owner', 'contador', 'manager'])('%s: «Con el jefe» es un filtro (también arrancando ahí); «Todas» vuelve a la lista', async rol => {
    render(<FichasVista rol={rol} perfil="u1" conElJefe />)
    expect((await screen.findByTestId('con-jefe')).textContent).toBe(`u1:${rol}`); expect(screen.queryByTestId('fichas-lista')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Todas 3/ })); expect(screen.getByTestId('fichas-lista').children).toHaveLength(3); expect(screen.queryByTestId('con-jefe')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Con el jefe' })); expect(screen.getByTestId('con-jefe')).toBeTruthy()
  })
  it('«Importar fichas» es un botón solo del dueño', async () => {
    for (const [rol, hay] of [['owner', 1], ['contador', 0], ['manager', 0]] as const) {
      cleanup(); const importar = vi.fn(); render(<FichasVista rol={rol} onImportar={importar} />); await screen.findByTestId('cnt-total')
      const b = screen.queryAllByRole('button', { name: 'Importar fichas' }); expect(b, rol).toHaveLength(hay); b.forEach(x => fireEvent.click(x)); expect(importar).toHaveBeenCalledTimes(hay)
    }
  })
  it('`abrir` (desde «Publicar las recetas») deja esa ficha abierta', async () => {
    render(<FichasVista rol="owner" abrir="p" />)
    expect((await screen.findByTestId('ficha-detalle')).textContent).toContain('no está escrita')
    expect(screen.getByTestId('ficha-p').getAttribute('aria-expanded')).toBe('true')
  })
  for (const rol of ['owner', 'contador']) {
    it(`${rol}: conteos, estado por ficha y las líneas que no entraron`, async () => {
      render(<FichasVista rol={rol} />)
      expect((await screen.findByTestId('cnt-total')).textContent).toBe('3')
      expect(screen.getByTestId('cnt-borrador').textContent).toBe('2')
      expect(screen.getByTestId('cnt-sin-escribir').textContent).toBe('1')
      expect(screen.getByTestId('cnt-afuera').textContent).toBe('1')
      const a = screen.getByTestId('ficha-a')
      expect(within(a).getByTestId('ficha-estado').textContent).toContain('falta 1 línea')
      expect(within(screen.getByTestId('ficha-t')).getByTestId('ficha-estado').textContent).toContain('entraron todas')
      fireEvent.click(a)
      const det = screen.getByTestId('ficha-detalle')
      expect(det.textContent).toContain('Ingrediente uno')
      expect(det.textContent).toContain('Preparación P · sin escribir')
      expect(within(det).getByTestId('ficha-afuera').textContent).toContain('«2 cdas colmadas»')
      expect(within(det).getByTestId('ficha-origen').textContent).toContain('carpeta «Incompletas»')
      expect(det.textContent).not.toMatch(/₡|costo|precio/i)
    })
  }

  it('manager: ve fichas y líneas del borrador; lo que no entró, no (y nunca «entraron todas»)', async () => {
    render(<FichasVista rol="manager" />)
    expect((await screen.findByTestId('cnt-total')).textContent).toBe('3')
    expect(screen.queryByTestId('cnt-afuera')).toBeNull()
    expect(screen.getByTestId('cnt-afuera-oculto')).toBeTruthy()
    expect(screen.getByTestId('fichas-lista').textContent).not.toContain('entraron todas')
    fireEvent.click(screen.getByTestId('ficha-a'))
    expect(screen.getByTestId('ficha-detalle').textContent).toContain('Ingrediente uno')
    expect(screen.queryByTestId('ficha-afuera')).toBeNull()
    expect(screen.queryByRole('button', { name: /Con líneas afuera/ })).toBeNull()
  })

  it('alérgenos: siempre lo conocido, lo que nombran los textos y el aviso; sin nada cargado o sin leer, también', async () => {
    const base = H.entrada
    const x = { tipo: 'ficha' as const, nombre: 'x', publicada: true, recetas: 0, sumados: [], huella: 'h' }
    H.entrada = { ...base, alergenos: [{ ...x, id: 'a', lleva: ['soja'], nombran: ['sesamo'] }, { ...x, id: 't', lleva: null, nombran: null }] }
    render(<FichasVista rol="owner" />)
    await screen.findByTestId('cnt-total')
    const ver = (id: string) => { fireEvent.click(screen.getByTestId(`ficha-${id}`)); return screen.getByTestId('alergenos').textContent }
    expect(ver('a')).toBe('Lleva: soja.Los textos nombran: sésamo.Ante una alergia, consultar con cocina.')
    expect(ver('t')).toBe('Todavía no hay alérgenos cargados.Ante una alergia, consultar con cocina.')
    expect(ver('p')).toBe('Ante una alergia, consultar con cocina.')
    H.entrada = base
  })

  it('lo leído al abrir los alérgenos de una receta queda en la lista: al cerrar no vuelve lo viejo', async () => {
    A.leer.mockResolvedValue({ ok: true, dato: { puedeSumar: true, items: [{ tipo: 'ficha', id: 'a', nombre: 'Plato A', publicada: false, recetas: 0, lleva: ['apio'], nombran: null, sumados: [], huella: 'h' },
      { tipo: 'ingrediente', id: 'i1', nombre: 'Ingrediente uno', publicada: false, recetas: 1, lleva: ['apio'], nombran: null, sumados: [], huella: 'h' }] } })
    render(<FichasVista rol="owner" abrir="a" />)
    fireEvent.click(await screen.findByRole('button', { name: /Sumar, sacar/ }))
    // cada línea encuentra lo suyo por su id (la preparación P no vino: solo el aviso)
    expect((await screen.findByTestId('alg-i1')).textContent).toContain('Lleva: apio.'); expect(screen.getByTestId('alg-p').textContent).not.toContain('Lleva')
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar alérgenos' }))
    expect(screen.getByTestId('alergenos').textContent).toBe('Lleva: apio.Ante una alergia, consultar con cocina.')
  })

  it.each([['owner', 1], ['contador', 0], ['manager', 0]] as const)('si no se puede leer (%s): se reintenta, y «Con el jefe» e «Importar fichas» siguen a mano', async (rol, importa) => {
    H.falla = true
    try {
      render(<FichasVista rol={rol} perfil="u1" onImportar={vi.fn()} />)
      expect((await screen.findByRole('alert')).textContent).toContain('No se pudieron leer'); expect(screen.queryAllByRole('button', { name: 'Importar fichas' })).toHaveLength(importa)
      fireEvent.click(screen.getByRole('button', { name: 'Con el jefe' })); expect(screen.getByTestId('con-jefe')).toBeTruthy(); expect(screen.queryByRole('alert')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Todas' })); H.falla = false; fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
      expect((await screen.findByTestId('cnt-total')).textContent).toBe('3')
    } finally { H.falla = false }
  })

  it.each(['owner', 'contador', 'manager'])('al buscar (%s), con y sin resultados, avisa que puede faltar alguna; sin buscar, no', async rol => {
    const AVISO = 'Puede faltar alguna: hay recetas sin escribir o con líneas que no entraron. Ante una alergia, consultar con cocina.'
    render(<FichasVista rol={rol} />); await screen.findByTestId('cnt-total'); expect(screen.queryByTestId('puede-faltar')).toBeNull()
    const escribir = (t: string) => fireEvent.change(screen.getByRole('searchbox'), { target: { value: t } })
    escribir('ingrediente dos'); expect(screen.getByTestId('fichas-lista').children).toHaveLength(1); expect(screen.getByTestId('puede-faltar').textContent).toBe(AVISO)
    // «colmadas» está solo en una línea que no entró: el dueño la encuentra y el encargado no la puede leer
    escribir('colmadas'); expect(screen.getByTestId('fichas-lista').children).toHaveLength(rol === 'manager' ? 0 : 1); expect(screen.getByTestId('puede-faltar').textContent).toBe(AVISO)
    escribir(' maní '); expect(screen.getByTestId('fichas-lista').children).toHaveLength(0); expect(screen.getByTestId('puede-faltar').textContent).toBe(AVISO)
    expect(screen.getByText('No encontramos recetas con «maní»')).toBeTruthy(); expect(document.body.textContent).not.toContain('No hay recetas')
    escribir(' '); expect(screen.queryByTestId('puede-faltar')).toBeNull()
  })

  it('«Buscar» encuentra por ingrediente y dice por qué sale cada una; por su nombre, no hace falta decirlo', async () => {
    render(<FichasVista rol="owner" />); await screen.findByTestId('cnt-total')
    const buscarTxt = (t: string) => { fireEvent.change(screen.getByRole('searchbox'), { target: { value: t } }); return [...screen.getByTestId('fichas-lista').children].map(x => x.id) }
    expect(buscarTxt('ingrediente DOS')).toEqual(['ficha-t']); expect(screen.getByTestId('por-que-sale').textContent).toBe('Lleva «Ingrediente dos»')
    expect(buscarTxt('plato a')).toEqual(['ficha-a']); expect(screen.queryByTestId('por-que-sale')).toBeNull()
  })

  it('filtros: «Sin escribir» deja solo la preparación; «Barra», solo el trago', async () => {
    render(<FichasVista rol="owner" />)
    await screen.findByTestId('cnt-total')
    fireEvent.click(screen.getByRole('button', { name: /^Sin escribir/ }))
    expect(screen.getByTestId('fichas-lista').textContent).toContain('Preparación P')
    expect(screen.getByTestId('fichas-lista').textContent).not.toContain('Plato A')
    fireEvent.click(screen.getByRole('button', { name: /^Todas 3/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Barra' }))
    expect(screen.getByTestId('fichas-lista').textContent).toContain('Trago T')
    expect(screen.getByTestId('fichas-lista').textContent).not.toContain('Plato A')
  })
})
