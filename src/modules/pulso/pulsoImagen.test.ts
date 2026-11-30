// Pulso · compartir como imagen (§5.4). El Canvas necesita un navegador real; acá se prueba lo puro (la cifra nunca se
// corta, la frase entra en el ancho) y el orden del respaldo: imagen → frase como texto → descargar → copiar.
import { describe, it, expect, vi } from 'vitest'
import { ANCHO_UTIL, CIFRA_MAX_PX, CIFRA_MIN_PX, compartirTarjeta, partirEnLineas, tamanoCifra } from './pulsoImagen'
import { ROLES_PULSO, type Tarjeta } from './pulso'

// Medida aproximada de DM Sans: 0,6 del cuerpo por carácter.
const medir = (s: string, px: number) => s.length * px * 0.6

const tarjeta: Tarjeta = {
  id: 'G1', grupo: 1, puntaje: 0, etiqueta: 'venta de ayer · Local Ejemplo', cifra: '₡1.000.000', nota: null,
  cambio: { texto: '↑ 10 % contra el jueves pasado (19 nov)', tono: 'sube' }, secundario: null,
  frase: 'Ayer se vendieron ₡1.000.000: 10 % más que el jueves pasado.', enlace: null, roles: ROLES_PULSO,
  incompleto: false, compartible: true, contexto: null, fechaDato: '',
}

describe('Pulso · la imagen no se corta', () => {
  it('la cifra corta va al tamaño máximo; la larga baja hasta entrar', () => {
    expect(tamanoCifra('₡1.000', medir)).toBe(CIFRA_MAX_PX)
    const larga = '₡100.000.000.000'
    const px = tamanoCifra(larga, medir)
    expect(px).toBeLessThan(CIFRA_MAX_PX)
    expect(px).toBeGreaterThanOrEqual(CIFRA_MIN_PX)
    expect(medir(larga, px)).toBeLessThanOrEqual(ANCHO_UTIL)
  })
  it('la frase se parte por palabras y cada línea entra en el ancho', () => {
    const frase = 'El más pedido fue Rollo Ejemplo: 40 unidades. Segundo, Entrada Ejemplo. En bebidas, Bebida Ejemplo (12).'
    const lineas = partirEnLineas(frase, s => medir(s, 42))
    expect(lineas.join(' ')).toBe(frase)
    for (const l of lineas) expect(medir(l, 42)).toBeLessThanOrEqual(ANCHO_UTIL)
    expect(lineas.length).toBeLessThanOrEqual(5)
  })
})

describe('Pulso · compartir: orden del respaldo', () => {
  const png = async () => new Blob(['x'], { type: 'image/png' })
  it('con soporte de archivos, comparte la imagen', async () => {
    const share = vi.fn(async () => {})
    const nav = { canShare: () => true, share } as unknown as Navigator
    expect(await compartirTarjeta(tarjeta, '2026-11-27', { nav, crearPNG: png })).toBe('imagen')
    expect((share.mock.calls[0] as unknown[])[0]).toMatchObject({ files: [expect.any(File)] })
  })
  it('sin archivos pero con share: comparte la frase como texto', async () => {
    const share = vi.fn(async () => {})
    const nav = { canShare: () => false, share } as unknown as Navigator
    expect(await compartirTarjeta(tarjeta, '2026-11-27', { nav, crearPNG: png })).toBe('texto')
    expect((share.mock.calls[0] as unknown[])[0]).toEqual({ text: expect.stringContaining(tarjeta.frase) })
  })
  it('sin share: descarga el PNG', async () => {
    const descargar = vi.fn()
    expect(await compartirTarjeta(tarjeta, '2026-11-27', { nav: {} as Navigator, crearPNG: png, descargar })).toBe('descarga')
    expect(descargar).toHaveBeenCalledWith(expect.any(Blob), 'pulso_2026-11-27_G1.png')
  })
  it('sin share ni imagen: copia la frase', async () => {
    const writeText = vi.fn(async () => {})
    const nav = { clipboard: { writeText } } as unknown as Navigator
    expect(await compartirTarjeta(tarjeta, '2026-11-27', { nav, crearPNG: async () => null })).toBe('copiado')
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining(tarjeta.frase))
  })
  it('cancelar el menú del sistema no es error ni sigue de largo', async () => {
    const share = vi.fn(async () => { throw Object.assign(new Error('x'), { name: 'AbortError' }) })
    const descargar = vi.fn()
    const nav = { canShare: () => true, share } as unknown as Navigator
    expect(await compartirTarjeta(tarjeta, '2026-11-27', { nav, crearPNG: png, descargar })).toBe('cancelado')
    expect(share).toHaveBeenCalledTimes(1)
    expect(descargar).not.toHaveBeenCalled()
  })
  it('el texto compartido no lleva enlaces ni usuario', async () => {
    const share = vi.fn(async () => {})
    await compartirTarjeta(tarjeta, '2026-11-27', { nav: { canShare: () => false, share } as unknown as Navigator, crearPNG: png })
    const { text } = (share.mock.calls[0] as unknown[])[0] as { text: string }
    expect(text).not.toMatch(/https?:|@/)
    expect(text).toContain('viernes 27 de noviembre')
  })
})
