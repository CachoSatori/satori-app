// PDF FICTICIO de una liquidación, armado a mano: mismos rótulos y disposición que los del banco, con todo inventado
// (datáfono 80000001, montos redondos). Ningún PDF real entra al repo (público). Lo usan vitest y scripts/edge/liq-pdf-deno.ts.
import type { ItemTexto } from './parseLiquidacion.ts'

export interface Ficticio {
  terminal: string; batch: string; lote: string; cierre: string; deposito: string; cuenta: string
  filas: string[][]; subtotal: string[]; totales: string[]
  mensaje: string[]
  /** Renglones sueltos [y, x, texto] para ensuciar el formato. */
  extra: [number, number, string][]
}
/** 28-sep-2027 (día 271), corte 23:01, colones. Neto = monto − 1,8 % − 5,31 % − 1,76 %. */
export const BASE: Ficticio = {
  terminal: '80000001', batch: 'FICT_272712301', lote: '272712301800000011882809', cierre: '29/09/2027', deposito: '29/09/2027', cuenta: '100200304',
  filas: [
    ['No definida', '100,000.00', '4', '1,800.00', '5,309.98', '1,759.99', '91,130.03'],
    ['No definida', '10,000.00', '1', '180.00', '531.00', '176.00', '9,113.00'],
  ],
  subtotal: ['110,000.00', '5', '1,980.00', '5,840.98', '1,935.99', '100,243.03'],
  totales: ['1', '110,000.00', '5', '1,980.00', '5,840.98', '1,935.99', '100,243.03'],
  mensaje: ['Texto libre del banco, teléfono 8000-0001'], extra: [],
}
const DERECHA = [222, 276, 336, 420, 498, 588]   // los montos van alineados a la derecha
const ancho = (s: string) => (/^[\d.,()-]+$/.test(s) ? [...s].reduce((a, c) => a + (/\d/.test(c) ? 5 : 2.5), 0) : s.length * 4.5)
const enColumna = (y: number, c: string, k: number): [number, number, string] => [y, DERECHA[k] - ancho(c), c]
const X_TITULO = [164, 229, 289, 351, 435, 536]
const COLUMNAS = ['Monto', 'Vouchers', 'Comisión', 'Retención IVA', 'Retención ISR', 'Neto']

export function itemsFicticios(cambios: Partial<Ficticio> = {}): ItemTexto[] {
  const f = { ...BASE, ...cambios }
  const t: [number, number, string][] = [
    [737, 285, 'LIQUIDACION DEL COMERCIO'],
    [711, 112, 'Nombre Afiliado'], [711, 325, 'Número Afiliado'], [711, 505, 'No Depósito'],
    [694, 100, 'COMERCIO FICTICIO'], [694, 335, '900100200'],
    [675, 33, 'Fecha Depósito'], [675, 176, 'No Cuenta'], [675, 335, 'Beneficiario'], [675, 520, 'Banco'],
    [658, 43, f.deposito], [658, 175, f.cuenta], [658, 497, 'Banco Ficticio'],
    [639, 39, 'Fecha Cierre'], [639, 180, 'Terminal'], [639, 348, 'Batch'], [639, 525, 'Lote'],
    [622, 43, f.cierre], [622, 178, f.terminal], [622, 323, f.batch], [622, 474, f.lote],
    [597, 37, 'Detalle de Compras'], ...COLUMNAS.map((c, k): [number, number, string] => [597, X_TITULO[k], c]),
  ]
  // Una celda '' es una columna que vino vacía.
  const celdas = (yy: number, cs: string[]) => cs.map((c, k) => enColumna(yy, c, k)).filter(c => c[2])
  let y = 571
  for (const [rotulo, ...cs] of f.filas) { t.push([y, 24, rotulo], ...celdas(y, cs)); y -= 12 }
  y -= 6
  t.push([y, 24, 'SubTotal Compras'], ...celdas(y, f.subtotal))
  t.push([y - 42, 285, 'TOTALES'], [y - 54, 53, 'Remisiones'], ...COLUMNAS.map((c, k): [number, number, string] => [y - 54, X_TITULO[k], c]))
  t.push([y - 72, 75, f.totales[0]], ...celdas(y - 72, f.totales.slice(1)))
  t.push([y - 102, 267, 'Mensaje de Interés'], ...f.mensaje.map((m, k): [number, number, string] => [y - 114 - 12 * k, 164, m]), ...f.extra)
  return t.map(([yy, x, texto]) => ({ texto, x, y: yy, ancho: ancho(texto) }))
}

/** Un PDF de verdad (Helvetica, WinAnsi), con las páginas que se pidan. */
export const pdfFicticio = (cambios: Partial<Ficticio> = {}, paginas = 1) => armarPdf(Array(paginas).fill(itemsFicticios(cambios)))

/** El resumen del mes anterior que el banco manda el día 1 (todo inventado). */
export function itemsResumen(titulo = 'Reporte de Liquidación Resumen', periodo = 'Periodo Desde 01/08/2027 Hasta 31/08/2027'): ItemTexto[] {
  const t: [number, number, string][] = [[750, 200, titulo], [735, 200, periodo], [700, 24, 'Terminal'], [700, 120, 'Monto'], [685, 24, '80000001'], [685, 120, '1,000.00']]
  return t.map(([y, x, texto]) => ({ texto, x, y, ancho: ancho(texto) }))
}
/** `otra`: página que se agrega al final. */
export const pdfResumen = (paginas = 3, ...otra: ItemTexto[][]) => armarPdf([...Array(paginas).fill(itemsResumen()), ...otra])

function armarPdf(paginas: ItemTexto[][]): Uint8Array {
  const esc = (s: string) => s.replace(/[\\()]/g, '\\$&')
  const flujo = (items: ItemTexto[]) => {
    const t = `BT\n${items.map(i => `/F1 9 Tf 1 0 0 1 ${i.x} ${i.y} Tm (${esc(i.texto)}) Tj`).join('\n')}\nET`
    return `<< /Length ${t.length} >>\nstream\n${t}\nendstream`
  }
  const objetos = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${paginas.map((_, i) => `${4 + 2 * i} 0 R`).join(' ')}] /Count ${paginas.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    ...paginas.flatMap((p, i) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + 2 * i} 0 R >>`, flujo(p)]),
  ]
  let s = '%PDF-1.7\n'
  const desde = objetos.map((o, i) => { const d = s.length; s += `${i + 1} 0 obj\n${o}\nendobj\n`; return d })
  const xref = s.length
  s += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n${desde.map(d => `${String(d).padStart(10, '0')} 00000 n \n`).join('')}`
  s += `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Uint8Array.from(s, c => c.charCodeAt(0))   // latin1: las tildes caen en WinAnsi
}
