// PDF → texto con posición, para `parseLiquidacion`. La biblioteca (unpdf, el pdf.js de Mozilla armado para entornos sin
// navegador) se INYECTA: la Edge la trae con `npm:` y las pruebas desde node_modules, la misma versión (la cuida liqPdf.test.ts).
import type { ItemTexto, TextoPdf } from './parseLiquidacion.ts'

export const VERSION_UNPDF = '3.1.1'

interface PaginaPdf { getTextContent(): Promise<{ items: unknown[] }> }
interface DocPdf { numPages: number; getPage(n: number): Promise<PaginaPdf>; destroy?(): unknown }
export type AbrirPdf = (bytes: Uint8Array) => Promise<DocPdf>

const TOPE_PAGINAS = 20

/** Tira si el PDF no se puede abrir (con clave o dañado). Con más de TOPE_PAGINAS lee solo la primera (el resumen del mes trae de 3 a 5). */
export async function textoDelPdf(abrir: AbrirPdf, bytes: Uint8Array): Promise<TextoPdf> {
  const doc = await abrir(bytes.slice())   // copia: pdf.js se queda con el búfer que recibe
  try {
    const pagina = async (n: number): Promise<ItemTexto[]> => {
      const { items } = await (await doc.getPage(n)).getTextContent()
      return (items as { str?: string; transform?: number[]; width?: number }[]).flatMap(i =>
        (typeof i.str === 'string' && i.transform ? [{ texto: i.str, x: i.transform[4], y: i.transform[5], ancho: i.width ?? 0 }] : []))
    }
    const items = await pagina(1)
    const resto: ItemTexto[][] = []
    if (doc.numPages <= TOPE_PAGINAS) for (let n = 2; n <= doc.numPages; n++) resto.push(await pagina(n))
    return { paginas: doc.numPages, items, resto }
  } finally {
    await doc.destroy?.()
  }
}
