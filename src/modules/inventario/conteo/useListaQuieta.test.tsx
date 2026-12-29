// @vitest-environment happy-dom
// La lista no se corre bajo el dedo. happy-dom no dibuja: el alto de lo de arriba y el largo de la página son simulados; medido de verdad, en Chrome.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { useListaQuieta } from './useListaQuieta'

let alto = 0, y = 0, tope = 0
const corrida = vi.fn()
function Lista() { const { lista, hueco } = useListaQuieta(corrida); return <><div ref={hueco} data-testid="hueco" /><ul ref={lista} /></> }
const hueco = () => parseFloat(document.querySelector<HTMLElement>('[data-testid=hueco]')!.style.height) || 0
/** Dónde ve el dedo la lista. */
const enPantalla = () => document.querySelector('ul')!.getBoundingClientRect().top
beforeEach(() => {
  alto = 300; y = 0; tope = 1000; corrida.mockClear()
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => ({ top: alto + hueco() - y }) as DOMRect)
  vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => y)
  vi.spyOn(window, 'scrollBy').mockImplementation(((o: { top: number }) => { y = Math.min(tope, y + o.top) }) as never)
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('la lista queda donde está', () => {
  it('se va un aviso de arriba: queda su hueco, aunque la página esté arriba de todo', () => {
    const r = render(<Lista />); const antes = enPantalla()
    alto = 195; r.rerender(<Lista />)
    expect(enPantalla()).toBe(antes); expect(hueco()).toBe(105); expect(window.scrollBy).not.toHaveBeenCalled()
  })
  it('vuelve el aviso: usa el hueco; si es más alto, baja la página', () => {
    const r = render(<Lista />); const antes = enPantalla()
    alto = 195; r.rerender(<Lista />); alto = 300; r.rerender(<Lista />)
    expect([enPantalla(), hueco(), y]).toEqual([antes, 0, 0])
    alto = 340; r.rerender(<Lista />)
    expect([enPantalla(), hueco(), y]).toEqual([antes, 0, 40]); expect(corrida).not.toHaveBeenCalled()
  })
  it('con la página al fondo, el navegador recorta lo bajado al achicarse: se repone', () => {
    const r = render(<Lista />); y = 200; window.dispatchEvent(new Event('scroll')); const antes = enPantalla()
    // al medir ya está recortado: la página solo puede bajar 95 hasta que entra el hueco
    vi.mocked(Element.prototype.getBoundingClientRect).mockImplementation(() => { if (hueco() === 0) y = Math.min(y, 95); return { top: alto + hueco() - y } as DOMRect })
    alto = 195; r.rerender(<Lista />)
    expect([enPantalla(), hueco(), y]).toEqual([antes, 105, 200])
  })
  it('desplazar con el dedo no es correrse', () => {
    const r = render(<Lista />); y = 120; r.rerender(<Lista />)
    expect([hueco(), y]).toEqual([0, 120])
  })
  it('la página no puede bajar: avisa, para que los toques esperen', () => {
    tope = 0; const r = render(<Lista />); alto = 340; r.rerender(<Lista />)
    expect(corrida).toHaveBeenCalledTimes(1)
  })
})
