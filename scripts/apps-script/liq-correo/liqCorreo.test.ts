// Script del correo de liquidaciones, corrido en Node con Gmail y UrlFetch FALSOS. Muerde: sin remitentes no manda nada, qué
// etiqueta recibe cada correo, que un 401 no etiquete, y que no salga del buzón nada más que el PDF.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'
import { validarSobreLiq } from '../../../src/shared/liq/sobreLiq'

const CODIGO = readFileSync(join(__dirname, 'Codigo.gs'), 'utf8')
interface Adjunto { nombre: string; tipo?: string; bytes?: number }
interface Correo { de?: string; adjuntos: Adjunto[] }
const PDF: Adjunto = { nombre: 'Liquidacion-secreta.PDF' }
const BANCO = 'Banco Ficticio <avisos@banco.test>'

function entorno(correos: Record<string, Correo>, o: { responde?: (n: number) => number; latido?: number; props?: Record<string, string>; ahora?: () => number } = {}) {
  const pedidos: Record<string, unknown>[] = [], etiquetas: Record<string, string> = {}, busquedas: string[] = [], cada: number[] = []
  const props: Record<string, string> = {
    LIQ_INGESTA_URL: 'https://proyecto-ficticio.ejemplo.test/functions/v1/liq-ingesta', LIQ_INGESTA_SECRET: 'x'.repeat(40),
    LIQ_FUENTE: 'prueba', LIQ_DESDE: '2027/01/01', LIQ_REMITENTES: 'avisos@banco.test', ...o.props,
  }
  const blob = (a: Adjunto) => ({
    getName: () => a.nombre, getContentType: () => a.tipo ?? 'application/octet-stream',
    copyBlob: () => ({ getBytes: () => [...Buffer.from('%PDF-1.7'.padEnd(a.bytes ?? 60, ' '))] }),
  })
  const labels: { id: string; name: string }[] = []
  const ctx = vm.createContext({
    Date: { now: o.ahora ?? (() => 0) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k: string) => props[k] ?? null }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    Logger: { log: () => {} },
    Utilities: { getUuid: () => '00000000-0000-4000-8000-000000000001', base64Encode: (b: number[]) => Buffer.from(b).toString('base64') },
    ScriptApp: { getProjectTriggers: () => [], newTrigger: () => ({ timeBased: () => ({ everyMinutes: (n: number) => ({ create: () => cada.push(n) }) }) }) },
    UrlFetchApp: {
      fetch: (_u: string, op: { payload: string; headers: Record<string, string> }) => {
        const cuerpo = JSON.parse(op.payload)
        expect(op.headers).toEqual({ 'x-liq-secret': 'x'.repeat(40) })
        pedidos.push(cuerpo)
        const codigo = cuerpo.latido ? (o.latido ?? 200) : (o.responde?.(pedidos.filter(p => p.pdfs).length) ?? 200)
        if (!codigo) throw new Error('red')
        return { getResponseCode: () => codigo }
      },
    },
    Gmail: { Users: {
      Labels: { list: () => ({ labels }), create: (l: { name: string }) => { const n = { id: l.name, name: l.name }; labels.push(n); return n } },
      Messages: {
        list: (_: string, op: { q: string; maxResults: number }) => {
          busquedas.push(op.q)
          return { messages: Object.keys(correos).filter(id => !etiquetas[id]).slice(0, op.maxResults).map(id => ({ id })) }
        },
        modify: (m: { addLabelIds: string[] }, _: string, id: string) => { etiquetas[id] = m.addLabelIds.join() },
      },
    } },
    GmailApp: { getMessageById: (id: string) => ({ getFrom: () => correos[id].de ?? BANCO, getAttachments: () => correos[id].adjuntos.map(blob) }) },
  })
  vm.runInContext(CODIGO, ctx)
  return { llamar: (f: string) => vm.runInContext(`${f}()`, ctx), pedidos, etiquetas, busquedas, cada, conPdf: () => pedidos.filter(p => p.pdfs) as { pdfs: unknown[] }[] }
}

describe('liq-correo', () => {
  it('manda solo { fuente, lote, pdfs } y la Edge lo acepta: ni remitente ni nombre del adjunto', () => {
    const e = entorno({ a: { adjuntos: [PDF, { nombre: 'logo.png', tipo: 'image/png' }] } })
    e.llamar('correr')
    expect(e.pedidos[0]).toEqual({ fuente: 'prueba', latido: true })
    expect(e.pedidos).toHaveLength(2)
    expect(Object.keys(e.pedidos[1]).sort()).toEqual(['fuente', 'lote', 'pdfs'])
    expect(e.conPdf()[0].pdfs).toHaveLength(1)
    expect(JSON.stringify(e.pedidos)).not.toMatch(/banco|secreta|@/i)
    expect(validarSobreLiq(e.pedidos[1])).toMatchObject({ ok: true, valor: { pdfs: [{ ok: true }] } })
    expect(e.etiquetas).toEqual({ a: 'liq-procesada' })
  })
  it('sin LIQ_REMITENTES (o mal escrita) no sale nada, ni el latido', () => {
    for (const v of ['', ' , ', 'banco', 'avisos@banco.test OR from:x']) {
      const e = entorno({ a: { adjuntos: [PDF] } }, { props: { LIQ_REMITENTES: v } })
      expect(() => e.llamar('correr')).toThrow(/LIQ_REMITENTES/)
      expect(e.pedidos).toEqual([])
    }
  })
  it('200 → procesada; 422 → error; red, 500 o 429 → sin etiqueta', () => {
    const codigos = [200, 422, 0, 500, 429]
    const e = entorno(Object.fromEntries(codigos.map((c, i) => [`m${i}`, { adjuntos: [{ ...PDF, bytes: 60 + c }] }])), { responde: n => codigos[n - 1] })
    e.llamar('correr')
    expect(e.etiquetas).toEqual({ m0: 'liq-procesada', m1: 'liq-error' })
  })
  it('401 (en el latido o en un correo): no etiqueta nada y para', () => {
    const e = entorno({ a: { adjuntos: [PDF] } }, { latido: 401 })
    e.llamar('correr')
    expect([e.etiquetas, e.pedidos.length]).toEqual([{}, 1])
    const f = entorno({ a: { adjuntos: [PDF] }, b: { adjuntos: [PDF] } }, { responde: () => 401 })
    f.llamar('correr')
    expect([f.etiquetas, f.conPdf().length]).toEqual([{}, 1])
  })
  it('la dirección tiene que ser exacta: un parecido no se manda', () => {
    const e = entorno({
      a: { de: 'avisos@banco.test', adjuntos: [PDF] }, b: { de: '"avisos@banco.test" <otro@malo.test>', adjuntos: [PDF] },
      c: { de: 'x@sub.dos.test', adjuntos: [PDF] }, d: { de: 'x@dos.test.malo.test', adjuntos: [PDF] },
    }, { props: { LIQ_REMITENTES: 'avisos@banco.test, @sub.dos.test' } })
    e.llamar('correr')
    expect(e.etiquetas).toEqual({ a: 'liq-procesada', b: 'liq-otro-remitente', c: 'liq-procesada', d: 'liq-otro-remitente' })
    expect(e.conPdf()).toHaveLength(2)
    expect(e.busquedas[0]).toBe('has:attachment filename:pdf after:2027/01/01 {from:avisos@banco.test from:sub.dos.test} -label:liq-procesada -label:liq-error -label:liq-otro-remitente')
  })
  it('PDF de más de 500 KB → liq-error sin mandarlo; 12 PDF van en dos pedidos', () => {
    const e = entorno({ g: { adjuntos: [{ ...PDF, bytes: 500 * 1024 + 1 }] }, m: { adjuntos: Array(12).fill(PDF) } })
    e.llamar('correr')
    expect(e.etiquetas).toEqual({ g: 'liq-error', m: 'liq-procesada' })
    expect(e.conPdf().map(p => p.pdfs.length)).toEqual([10, 2])
  })
  it('tope de 45 s: lo que falta queda para la próxima', () => {
    let t = 0
    const e = entorno(Object.fromEntries([1, 2, 3, 4].map(i => [`m${i}`, { adjuntos: [PDF] }])), { ahora: () => (t += 20_000) })
    e.llamar('correr')
    expect(Object.keys(e.etiquetas)).toHaveLength(2)
  })
  it('instalar: cada 30 min · reprocesar: pide la relectura y no toca correos', () => {
    const e = entorno({ a: { adjuntos: [PDF] } })
    e.llamar('instalar')
    e.llamar('reprocesar')
    expect(e.cada).toEqual([30])
    expect(e.pedidos).toEqual([{ fuente: 'prueba', reprocesar: true }])
    expect(e.etiquetas).toEqual({})
  })
  it('repo público: sin correos, secretos ni ref de Supabase en el código', () => {
    expect(CODIGO).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/)
    expect(CODIGO).not.toMatch(/[a-z]{20}\.supabase\.co/)
  })
})
