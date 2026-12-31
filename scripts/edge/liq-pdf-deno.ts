// Prueba en DENO (no en Node) de la lectura de liquidaciones: la misma biblioteca y los mismos módulos que la Edge.
//   deno run --no-lock --node-modules-dir=none --allow-read scripts/edge/liq-pdf-deno.ts [archivo.pdf …]
// Sin archivos usa el PDF ficticio de las pruebas. Con archivos reales (SIEMPRE fuera del repo) imprime solo el estado y los
// motivos: nunca un dato del PDF. Sale 1 si alguno no da «ok».
import { getDocumentProxy } from 'npm:unpdf@3.1.1'

import { textoDelPdf, type AbrirPdf } from '../../src/shared/liq/extraerPdf.ts'
import { parseLiquidacion } from '../../src/shared/liq/parseLiquidacion.ts'
import { pdfFicticio } from '../../src/shared/liq/pdfFicticio.testutil.ts'

const casos: [string, Uint8Array][] = Deno.args.length
  ? Deno.args.map((f, i) => [`archivo ${i + 1}`, Deno.readFileSync(f)])
  : [['ficticio', pdfFicticio()]]
let mal = 0
for (const [nombre, bytes] of casos) {
  const t = performance.now()
  const r = parseLiquidacion(await textoDelPdf(getDocumentProxy as unknown as AbrirPdf, bytes))
  if (r.estado !== 'ok') mal++
  console.log(`${nombre}: ${r.estado}${r.motivos.length ? ` (${r.motivos.join(' · ')})` : ''} · ${r.lineas.length} filas · ${Math.round(performance.now() - t)} ms`)
}
console.log(`Deno ${Deno.version.deno}: ${casos.length - mal} de ${casos.length} «ok»`)
Deno.exit(mal ? 1 : 0)
