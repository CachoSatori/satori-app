// Sobre, orquestación y biblioteca de PDF de `liq-ingesta`, con la base y Storage falsos. El extremo a extremo en Deno y contra
// Postgres está descrito en docs/pases/PASE-350-datafono-liquidaciones.md.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { getDocumentProxy } from 'unpdf'
import { describe, expect, it } from 'vitest'
import { textoDelPdf, VERSION_UNPDF, type AbrirPdf } from './extraerPdf'
import { procesarSobreLiq, type DepsLiq } from './ingestaLiq'
import { parseLiquidacion, VERSION_PARSER } from './parseLiquidacion'
import { BASE, itemsFicticios, pdfFicticio, pdfResumen } from './pdfFicticio.testutil'
import { TOPE_PDF_BYTES, validarSobreLiq, type SobreLiq } from './sobreLiq'

const RAIZ = join(__dirname, '../../..')
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64')
const abrir = getDocumentProxy as unknown as AbrirPdf
const sobre = (...pdfs: Uint8Array[]): SobreLiq => {
  const v = validarSobreLiq({ fuente: 'prueba', lote: 'envio-0001', pdfs: pdfs.map(p => ({ b64: b64(p) })) })
  if (!v.ok) throw new Error(v.error)
  return v.valor
}
function falsas(o: { falla?: Record<string, string | undefined>; guardados?: Record<string, Uint8Array>; sinStorage?: boolean } = {}) {
  const llamadas: [string, Record<string, unknown>][] = [], subidos: string[] = []
  const deps: DepsLiq = {
    sha256: async b => createHash('sha256').update(b).digest('hex'),
    subirPdf: async ruta => { if (o.sinStorage) throw new Error('storage'); subidos.push(ruta); return 'ok' },
    bajarPdf: async ruta => { const b = o.guardados?.[ruta]; if (!b) throw new Error('storage'); return b },
    leerPdf: b => textoDelPdf(abrir, b),
    rpc: async (fn, args) => {
      llamadas.push([fn, args])
      if (o.falla && fn in o.falla) return { data: null, error: { code: o.falla[fn], message: 'x' } }
      if (fn === 'datafono_por_releer') return { data: Object.keys(o.guardados ?? {}), error: null }
      if (fn === 'datafono_resumen_anotar') return { data: 'resumen', error: null }
      return { data: fn === 'datafono_ingestar' ? { resultado: 'nuevo' } : null, error: null }
    },
  }
  const ingestados = () => llamadas.filter(l => l[0] === 'datafono_ingestar').map(l => l[1].p as Record<string, unknown> & { cabecera: Record<string, unknown>; motivos: string[] })
  return { deps, llamadas, subidos, ingestados }
}
const BASURA = new TextEncoder().encode('%PDF-1.7\nesto no abre')

describe('PDF de verdad → liquidación', () => {
  it('el ficticio se lee «ok» con la biblioteca real, y con dos páginas queda «revisar»', async () => {
    expect(parseLiquidacion(await textoDelPdf(abrir, pdfFicticio())).estado).toBe('ok')
    expect(parseLiquidacion(await textoDelPdf(abrir, pdfFicticio({}, 2))).motivos).toEqual(['el PDF no es de una sola página'])
  })
  it('la Edge, el script de Deno, package.json y extraerPdf usan la MISMA versión de unpdf', () => {
    const lee = (r: string) => readFileSync(join(RAIZ, r), 'utf8')
    for (const r of ['supabase/functions/liq-ingesta/index.ts', 'scripts/edge/liq-pdf-deno.ts']) expect(lee(r)).toContain(`from 'npm:unpdf@${VERSION_UNPDF}'`)
    expect(JSON.parse(lee('package.json')).devDependencies.unpdf).toBe(VERSION_UNPDF)
  })
})

describe('sobre', () => {
  it('latido, reprocesar y PDF', () => {
    expect(validarSobreLiq({ fuente: 'st', latido: true })).toEqual({ ok: true, valor: { tipo: 'latido', fuente: 'st' } })
    expect(validarSobreLiq({ fuente: 'st', reprocesar: true })).toEqual({ ok: true, valor: { tipo: 'reprocesar', fuente: 'st' } })
    expect(sobre(pdfFicticio())).toMatchObject({ tipo: 'pdfs', pdfs: [{ ok: true }] })
  })
  it('mal armado → error; un ítem malo no tumba al resto', () => {
    const p = [{ b64: b64(pdfFicticio()) }]
    for (const b of [null, [], {}, { fuente: 'CON MAYÚSCULAS', latido: true }, { fuente: 'st', pdfs: p }, { fuente: 'st', lote: 'envio-0001' },
      { fuente: 'st', lote: 'envio-0001', pdfs: [] }, { fuente: 'st', lote: 'envio-0001', pdfs: Array(11).fill(p[0]) }, { fuente: 'st', lote: 'envio-0001', pdfs: [{}] }]) {
      expect(validarSobreLiq(b).ok, JSON.stringify(b)?.slice(0, 60)).toBe(false)
    }
    const v = validarSobreLiq({ fuente: 'st', lote: 'envio-0001', pdfs: [...p, { b64: '***' }, { b64: btoa('<html>') }, { b64: b64(new Uint8Array(TOPE_PDF_BYTES + 1)) }] })
    expect(v.ok && v.valor.tipo === 'pdfs' && v.valor.pdfs.map(x => (x.ok ? 'ok' : x.motivo))).toEqual(['ok', 'base64 inválido', 'el adjunto no es un PDF', 'el PDF pasa de 500 KB'])
  })
})

describe('procesarSobreLiq', () => {
  it('guarda el PDF con su sha y manda la lectura a la base, sin nombre ni número de cuenta completo', async () => {
    const f = falsas()
    const r = await procesarSobreLiq(sobre(pdfFicticio()), f.deps)
    expect(r).toEqual({ status: 200, cuerpo: { ok: true, resultados: [{ i: 0, resultado: 'nuevo' }] } })
    const [p] = f.ingestados()
    expect(p).toMatchObject({ fuente: 'prueba', envio: 'envio-0001', estado: 'ok', parser_version: VERSION_PARSER, pdf_path: f.subidos[0] })
    expect(f.subidos[0]).toBe(`${p.pdf_sha256}.pdf`)
    expect(JSON.stringify(f.llamadas)).not.toMatch(new RegExp(`COMERCIO|Banco|${BASE.cuenta}`))
  })
  it('no cierra → 200 con el motivo y sin montos', async () => {
    const f = falsas()
    const r = await procesarSobreLiq(sobre(pdfFicticio({ subtotal: BASE.subtotal.with(5, '100,243.04') })), f.deps)
    expect(r.status).toBe(200)
    expect(f.ingestados()[0]).toMatchObject({ estado: 'revisar', lineas: [], motivos: ['las filas no suman el subtotal y los totales'] })
    expect(f.ingestados()[0].cabecera).not.toHaveProperty('neto')
  })
  it('resumen del mes, de varias páginas → 200: se guarda y se anota, sin liquidación ni error', async () => {
    const f = falsas()
    expect(await procesarSobreLiq(sobre(pdfResumen(4)), f.deps)).toEqual({ status: 200, cuerpo: { ok: true, resultados: [{ i: 0, resultado: 'resumen' }] } })
    expect(f.llamadas.map(l => l[0])).toEqual(['datafono_latido', 'datafono_resumen_anotar'])
    expect(f.llamadas[1][1]).toEqual({ p_fuente: 'prueba', p_envio: 'envio-0001', p_sha: f.subidos[0].slice(0, 64), p_desde: '2027-08-01', p_hasta: '2027-08-31' })
    expect((await procesarSobreLiq(sobre(pdfResumen()), falsas({ falla: { datafono_resumen_anotar: '57014' } }).deps)).status).toBe(500)
  })
  it('cualquier otro PDF de varias páginas sigue en «revisar»', async () => {
    const f = falsas()
    expect((await procesarSobreLiq(sobre(pdfFicticio({}, 3)), f.deps)).status).toBe(200)
    expect(f.ingestados()[0]).toMatchObject({ estado: 'revisar', motivos: ['el PDF no es de una sola página'] })
  })
  it('un resumen con una liquidación en la última página (o con más páginas de las que se leen) → «revisar», no se pierde', async () => {
    for (const pdf of [pdfResumen(3, itemsFicticios()), pdfResumen(21)]) {
      const f = falsas()
      await procesarSobreLiq(sobre(pdf), f.deps)
      expect(f.ingestados().map(p => p.estado)).toEqual(['revisar'])
      expect(f.llamadas.map(l => l[0])).not.toContain('datafono_resumen_anotar')
    }
  })
  it('no abre → 422, pero queda guardado y en «revisar»; lo bueno del mismo correo entra', async () => {
    const f = falsas()
    const r = await procesarSobreLiq(sobre(BASURA, pdfFicticio()), f.deps)
    expect(r.status).toBe(422)
    expect(f.subidos).toHaveLength(2)
    expect(f.ingestados().map(p => [p.estado, p.parser_version])).toEqual([['revisar', 0], ['ok', VERSION_PARSER]])   // 0: se relee al reenviarlo
  })
  it('no es un PDF → 422 y bitácora, sin guardar nada', async () => {
    const f = falsas()
    expect((await procesarSobreLiq({ tipo: 'pdfs', fuente: 'st', envio: 'envio-0001', pdfs: [{ ok: false, motivo: 'el adjunto no es un PDF' }] }, f.deps)).status).toBe(422)
    expect(f.llamadas.map(l => l[0])).toEqual(['datafono_latido', 'datafono_bitacora_error'])
    expect(f.subidos).toEqual([])
  })
  it('la base rechaza el dato → 422; base, latido, bitácora o Storage caídos → 500 (reintentar)', async () => {
    const estado = async (o: Parameters<typeof falsas>[0], s = sobre(pdfFicticio())) => (await procesarSobreLiq(s, falsas(o).deps)).status
    expect(await estado({ falla: { datafono_ingestar: '23514' } })).toBe(422)
    expect(await estado({ falla: { datafono_ingestar: '57014' } })).toBe(500)
    expect(await estado({ falla: { datafono_ingestar: undefined } })).toBe(500)
    expect(await estado({ falla: { datafono_latido: '57014' } }, { tipo: 'latido', fuente: 'st' })).toBe(500)
    expect(await estado({ falla: { datafono_ingestar: '23514', datafono_bitacora_error: '57014' } })).toBe(500)
    expect(await estado({ sinStorage: true })).toBe(500)
  })
  it('reprocesar: baja del bucket lo que quedó sin leer y lo vuelve a mandar con el mismo sha', async () => {
    const ruta = `${'a'.repeat(64)}.pdf`
    const f = falsas({ guardados: { [ruta]: pdfFicticio() } })
    expect((await procesarSobreLiq({ tipo: 'reprocesar', fuente: 'st' }, f.deps)).status).toBe(200)
    expect(f.llamadas.find(l => l[0] === 'datafono_por_releer')?.[1]).toEqual({ p_version: VERSION_PARSER, p_max: 10 })
    expect(f.ingestados()[0]).toMatchObject({ pdf_path: ruta, pdf_sha256: 'a'.repeat(64), estado: 'ok' })
    expect(f.subidos).toEqual([])
  })
})
