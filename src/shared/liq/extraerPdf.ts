// PDF → texto con posición, para `parseLiquidacion`. La biblioteca (unpdf, el pdf.js de Mozilla armado para entornos sin
// navegador) se INYECTA: la Edge la trae con `npm:` y las pruebas desde node_modules, la misma versión (la cuida liqPdf.test.ts).
import type { ItemTexto, TextoPdf } from './parseLiquidacion.ts'

export const VERSION_UNPDF = '3.1.1'

interface PaginaPdf { getTextContent(): Promise<{ items: unknown[] }> }
interface DocPdf { numPages: number; getPage(n: number): Promise<PaginaPdf>; destroy?(): unknown }
export type AbrirPdf = (bytes: Uint8Array) => Promise<DocPdf>

/** Tira si el PDF no se puede abrir (con clave o dañado). Lee solo la primera página: con más de una no se confía en nada. */
export async function textoDelPdf(abrir: AbrirPdf, bytes: Uint8Array): Promise<TextoPdf> {
  const doc = await abrir(bytes.slice())   // copia: pdf.js se queda con el búfer que recibe
  try {
    if (doc.numPages !== 1) return { paginas: doc.numPages, items: [] }
    const { items } = await (await doc.getPage(1)).getTextContent()
    const leidos: ItemTexto[] = []
    for (const i of items as { str?: string; transform?: number[]; width?: number }[]) {
      if (typeof i.str === 'string' && i.transform) leidos.push({ texto: i.str, x: i.transform[4], y: i.transform[5], ancho: i.width ?? 0 })
    }
    return { paginas: 1, items: leidos }
  } finally {
    await doc.destroy?.()
  }
}
