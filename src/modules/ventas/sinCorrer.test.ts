// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { sinCorrer } from './sinCorrer'

/** Una caja con renglones de 100 px; `arriba` es lo que hay por encima del primero, medido desde la ventana. */
function armar(arriba: number) {
  const caja = document.createElement('div')
  const li = ['a', 'b', 'c', 'd'].map(t => { const e = document.createElement('li'); e.textContent = t; return e })
  caja.append(...li)
  document.body.append(caja)
  const estado = { arriba }
  for (const e of li) e.getBoundingClientRect = () => ({ top: estado.arriba + [...caja.children].indexOf(e) * 100 }) as DOMRect
  return { caja, li, estado }
}
const scroll = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
const en = (y: number) => Object.defineProperty(window, 'scrollY', { configurable: true, value: y })
afterEach(() => { scroll.mockClear(); document.body.innerHTML = ''; en(0) })

it('si arriba aparece algo, la página acompaña y lo que se leía queda en su lugar', () => {
  en(500)
  const { caja, estado } = armar(-50)
  sinCorrer(caja, () => { estado.arriba += 80 })
  expect(scroll).toHaveBeenCalledExactlyOnceWith({ top: 80, behavior: 'instant' })
})
it('si el renglón que se leía ya no está, vale el que sigue', () => {
  en(500)
  const { caja, li } = armar(-50)   // «c» es el primero a la vista (150)
  sinCorrer(caja, () => li[2].remove())
  expect(scroll).toHaveBeenCalledExactlyOnceWith({ top: -100, behavior: 'instant' })
})
it.each([['arriba de todo', 0, 80], ['sin cambios de alto', 500, 0]])('%s no mueve nada', (_, y, corre) => {
  en(y)
  const { caja, estado } = armar(200)
  sinCorrer(caja, () => { estado.arriba += corre })
  expect(scroll).not.toHaveBeenCalled()
})
