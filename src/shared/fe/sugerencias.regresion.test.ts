// Regresión de la cascada (AUD-286 / AUD-296): 2 700 casos FICTICIOS (`sugerencias.corpus.testutil.ts`) contra la línea
// base generada con main 215a63c4 ANTES de este cambio (`sugerencias.regresion.base.json`: una huella por caso con la
// propuesta, si está completa y su «a confirmar» por descripción). Toda diferencia tiene que ser una de dos, y nada más:
//  · presentación: la guarda agregó `presentacion` (y nada más cambió); el detalle y el producto dicen contenidos distintos;
//  · onza (AUD-296): una línea por «Oz» con factor 28,3495 donde antes era 28,35;
//  · medida física (cola P0 ítem 6): el detalle trae una dimensión («14X4"») y no queda otro dato: sin factor, «a confirmar»,
//    fuera del lote (antes D3 ponía × 1). Son solo los 18 casos de «Tornillo 14X4"» con «Unid» o sin unidad.
// PR 4 ola 1 (nombre limpio) regeneró 180 huellas de la base, comparando la cascada con y sin el cambio (todo lo demás
// igual): 144 son solo el nombre del artículo nuevo («Cebolla 2 kg 3 kg» → «Cebolla», «Cerveza lata 473 ml caja x 24» →
// «Cerveza lata 473 ml», «Pack 350 ml y 473 ml» → «Pack», «Azúcar g» → «Azúcar») y 36 pasan de «nuevo» a origen «nombre»
// («Servilletas paq 100» → el artículo «Servilletas», que antes se duplicaba). Las otras 2 520, idénticas.
// Ronda 2 del #482: 54 casos nuevos al final («Huevos 77A2»); las 2 700 huellas de antes no cambian. Por nombre y por
// CABYS proponen «Huevos» con el código de modelo quitado: fuera del lote (motivo «codigo»).
// 9-dic (Unid con contenido de una pieza, `unidadSueltaConContenido`): 27 huellas regeneradas comparando la cascada con y
// sin el cambio (todo lo demás igual): en las 27 solo cambia la confianza del factor leído (media → alta) y su porqué; el
// factor es el mismo. El umbral nuevo del paso CABYS (0,8) no cambia ningún caso del corpus.
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { G_POR_OZ } from './conversiones'
import { CATALOGO, casos, huella } from './sugerencias.corpus.testutil'
import { aConfirmarPorCodigo, guardaDePropuesta, motivoFueraDeLote } from './guardaIngesta'
import { aConfirmarPorDescripcion, aConfirmarPorEmpaque, aConfirmarPorFactor, aConfirmarPorPresentacion, otraPresentacion, propuestaCompleta, sugerirLinea, type Propuesta } from './sugerencias'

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
    const cuenta = { iguales: 0, presentacion: 0, onza: 0, medida: 0 }
    const otras: string[] = []
    todos.forEach((c, i) => {
      const p = sugerirLinea(c.linea, c.ctx)
      if (firma(p) === huellas[i]) { cuenta.iguales += 1; expect(aConfirmarPorPresentacion(p)).toBeNull(); return }
      if (aConfirmarPorDescripcion(p)?.includes('trae una medida')) {
        // ítem 6: la medida no es empaque; sin factor y fuera del lote
        expect(p.tipo === 'producto' || p.tipo === 'nuevo' ? p.factor : 'otro', c.id).toBeNull()
        expect(propuestaCompleta(p), c.id).toBe(false)
        expect(c.linea.detalle, c.id).toBe('Tornillo 14X4"')
        cuenta.medida += 1
        return
      }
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
    expect(cuenta.iguales + cuenta.presentacion + cuenta.onza + cuenta.medida).toBe(todos.length)
    // PR 4 ola 1: 6 casos pasan de «onza» a «iguales»: «Servilletas paq 100» por «Oz» ahora propone el artículo
    // «Servilletas» (en ud: sin factor de la tabla, ni el de la onza vieja ni el nuevo)
    // ronda 2 del #482: +51 iguales y +3 onza (los 54 de «Huevos 77A2»; los 3 por «Oz» y por código llevan la onza nueva)
    expect(cuenta).toEqual({ iguales: 1905, presentacion: 666, onza: 165, medida: 18 })    // fijo: si cambia, que se explique
  })
  it('ronda 2 #482 · un código de modelo quitado del nombre nunca entra en el lote', () => {
    const unidad = (id: string) => CATALOGO.find(x => x.id === id)?.unidad
    const con = todos.map(c => ({ c, p: sugerirLinea(c.linea, c.ctx) })).filter(({ p }) => p.tipo === 'producto' && p.codigoQuitado)
    for (const { c, p } of con) {
      expect(c.linea.detalle, c.id).toBe('Huevos 77A2')
      expect(aConfirmarPorCodigo(p), c.id).toBe('se quitó un código del nombre («77A2»): ¿es el mismo producto?')
      expect(motivoFueraDeLote(c.linea, p, unidad, guardaDePropuesta(c.linea, p, id => CATALOGO.find(x => x.id === id))), c.id).not.toBeNull()
      // el primero que aplica: por CABYS va antes «¿o es X?» (alternativa); #481: una caja con factor 1 («Unid|CJ») sale
      // antes por «empaque»; sin otro motivo, «codigo». En los tres casos queda fuera del lote.
      if (!(p.tipo === 'producto' && p.alternativa)) {
        expect(motivoFueraDeLote(c.linea, p, unidad, null), c.id).toBe(aConfirmarPorEmpaque(c.linea, p, unidad) ? 'empaque' : 'codigo')
      }
    }
    expect(con.length).toBe(36)
    expect(con.filter(({ c, p }) => aConfirmarPorEmpaque(c.linea, p, unidad)).length).toBe(2)   // #481: «Huevos 77A2» Unid|CJ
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
