// Regresión de la cascada (AUD-286 / AUD-296): 2 700 casos FICTICIOS (`sugerencias.corpus.testutil.ts`) contra la línea
// base generada con main 215a63c4 ANTES de este cambio (`sugerencias.regresion.base.json`: una huella por caso con la
// propuesta, si está completa y su «a confirmar» por descripción). Toda diferencia tiene que ser una de dos, y nada más:
//  · presentación: la guarda agregó `presentacion` (y nada más cambió); el detalle y el producto dicen contenidos distintos;
//  · onza (AUD-296): una línea por «Oz» con factor 28,3495 donde antes era 28,35.
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { G_POR_OZ } from './conversiones'
import { CATALOGO, casos, huella } from './sugerencias.corpus.testutil'
import { aConfirmarPorDescripcion, aConfirmarPorFactor, aConfirmarPorPresentacion, otraPresentacion, propuestaCompleta, sugerirLinea, type Propuesta } from './sugerencias'

const base = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'sugerencias.regresion.base.json'), 'utf8')) as { casos: number; huellas: string }
const huellas = base.huellas.split(' ')
const firma = (p: Propuesta) => huella({ p, completa: propuestaCompleta(p), conf: aConfirmarPorDescripcion(p) })
/** La propuesta como la daba main: sin `presentacion` y con la onza vieja. */
function comoAntes(p: Propuesta, unidad: string | null): Propuesta {
  const q = { ...p } as Propuesta & { presentacion?: string; factor?: number | null }
  delete q.presentacion
  if (unidad === 'Oz' && 'factor' in q && q.factor === G_POR_OZ) q.factor = 28.35
  return q
}

describe('regresión de la cascada contra main (AUD-286/296)', () => {
  const todos = casos()
  it('el corpus es el mismo que generó la línea base', () => {
    expect(todos.length).toBe(base.casos)
    expect(huellas.length).toBe(base.casos)
  })
  it('fuera de «otra presentación» y de la onza, ninguna propuesta cambia', () => {
    const cuenta = { iguales: 0, presentacion: 0, onza: 0 }
    const otras: string[] = []
    todos.forEach((c, i) => {
      const p = sugerirLinea(c.linea, c.ctx)
      if (firma(p) === huellas[i]) { cuenta.iguales += 1; expect(aConfirmarPorPresentacion(p)).toBeNull(); return }
      const pres = aConfirmarPorPresentacion(p)
      if (pres) {
        // la guarda solo agrega el porqué, y solo cuando el detalle y el producto dicen contenidos distintos
        const prod = CATALOGO.find(x => p.tipo === 'producto' && x.id === p.producto_id)
        expect(otraPresentacion(c.linea.detalle, prod?.nombre ?? null)).toBe(pres)
        cuenta.presentacion += 1
      } else cuenta.onza += 1
      if (firma(comoAntes(p, c.linea.unidad)) !== huellas[i]) otras.push(c.id)
    })
    expect(otras).toEqual([])
    // números a la vista (van al PR): la mayoría no cambia; las dos clases de cambio existen
    expect(cuenta.iguales + cuenta.presentacion + cuenta.onza).toBe(todos.length)
    expect(cuenta).toEqual({ iguales: 1866, presentacion: 666, onza: 168 })    // fijo: si cambia, que se explique
  })
  it('ningún caso de otra presentación entra en el lote', () => {
    for (const c of todos) {
      const p = sugerirLinea(c.linea, c.ctx)
      if (p.tipo !== 'producto') continue
      const prod = CATALOGO.find(x => x.id === p.producto_id)
      if (otraPresentacion(c.linea.detalle, prod?.nombre ?? null)) expect(aConfirmarPorPresentacion(p), c.id).not.toBeNull()
    }
  })
  it('ronda 2 · ninguna propuesta automática del corpus contradice la medida de su descripción (la guarda del factor mira lo manual)', () => {
    const unidad = (id: string) => CATALOGO.find(x => x.id === id)?.unidad
    expect(todos.filter(c => aConfirmarPorFactor(c.linea, sugerirLinea(c.linea, c.ctx), unidad)).map(c => c.id)).toEqual([])
  })
})
