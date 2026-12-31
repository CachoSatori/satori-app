// Lector de liquidaciones de datáfono. TODO ficticio. Cada comprobación de la spec §3.3 tiene su caso que cae si se saca.
import { describe, expect, it } from 'vitest'
import { centimos, corteDelBatch, fechaIso, parseLiquidacion, resumenDelMes, type Liquidacion } from './parseLiquidacion'
import { BASE, itemsFicticios, itemsResumen, type Ficticio } from './pdfFicticio.testutil'

const leer = (c: Partial<Ficticio> = {}): Liquidacion => parseLiquidacion({ paginas: 1, items: itemsFicticios(c), resto: [] })
const motivos = (c: Partial<Ficticio>) => { const r = leer(c); expect(r.estado).toBe('revisar'); expect(r.lineas).toEqual([]); expect(r.cabecera).not.toHaveProperty('monto'); return r.motivos.join(' · ') }
const una = (fila: string[]) => ({ filas: [fila], subtotal: fila.slice(1), totales: ['1', ...fila.slice(1)] })

describe('lo que se lee bien', () => {
  it('cabecera, montos como texto y líneas', () => {
    expect(leer()).toEqual({
      estado: 'ok', motivos: [],
      cabecera: {
        lote: BASE.lote, terminal: '80000001', batch: '272712301', moneda: 'CRC', corte_en: '2027-09-28T23:01:00-06:00',
        fecha_cierre: '2027-09-29', fecha_deposito: '2027-09-29', cuenta_ult4: '0304', remisiones: 1,
        monto: '110000.00', vouchers: 5, comision: '1980.00', ret_iva: '5840.98', ret_isr: '1935.99', neto: '100243.03', ret_isr_informada: true,
      },
      lineas: [
        { n: 1, detalle: 'No definida', monto: '100000.00', vouchers: 4, comision: '1800.00', ret_iva: '5309.98', ret_isr: '1759.99', neto: '91130.03' },
        { n: 2, detalle: 'No definida', monto: '10000.00', vouchers: 1, comision: '180.00', ret_iva: '531.00', ret_isr: '176.00', neto: '9113.00' },
      ],
    })
  })
  it('dólares: misma lectura, otra moneda', () => {
    const r = leer({ lote: BASE.lote.replace('1882809', '8402809') })
    expect([r.estado, r.cabecera.moneda]).toEqual(['ok', 'USD'])
  })
  it('el orden en que el PDF escribe los textos no importa', () => {
    expect(parseLiquidacion({ paginas: 1, items: itemsFicticios().reverse(), resto: [] })).toEqual(leer())
  })
  it('un voucher de ₡0,10 con retenciones en cero, y una fila en cero', () => {
    expect(leer(una(['No definida', '0.10', '1', '0.00', '0.00', '0.00', '0.10'])).estado).toBe('ok')
    expect(leer(una(['No definida', '0.00', '0', '0.00', '0.00', '0.00', '0.00'])).estado).toBe('ok')
  })
})

describe('después del mensaje final, un texto cualquiera no frena', () => {
  it.each<string[][]>([
    [['Feliz 2027']], [['Atención 24/7']], [['Llame al +506 8000 0001 o al (506) 8000.0001']], [['Primer renglón', 'Segundo renglón']], [['Texto', 'Página 1 de 1']],
    [['Cerrado del 24.12.2027 al 02/01/2028']], [['Evite contracargos: pida siempre la identificación']], [['Ajuste el brillo de la pantalla antes de cobrar']], [['Nuevo tope de 50,000 por voucher sin firma']], [[]],
  ])('%j', mensaje => { expect(leer({ mensaje }).motivos).toEqual([]) })
})

describe('retención ISR vacía', () => {
  const sin = (f: string[], k: number) => f.with(k, '')
  // 100.000 − 1.800 − 5.309,98 = 92.890,02 · 10.000 − 180 − 531 = 9.289
  const VACIA: Partial<Ficticio> = {
    filas: [sin(BASE.filas[0], 5).with(6, '92,890.02'), sin(BASE.filas[1], 5).with(6, '9,289.00')],
    subtotal: sin(BASE.subtotal, 4).with(5, '102,179.02'), totales: sin(BASE.totales, 5).with(6, '102,179.02'),
  }
  it('en todos los renglones y la cuenta cierra con 0: «ok», y queda dicho que vino vacía', () => {
    const r = leer(VACIA)
    expect(r).toMatchObject({ estado: 'ok', cabecera: { ret_isr: '0.00', neto: '102179.02', ret_isr_informada: false } })
    expect(r.lineas.map(l => l.ret_isr)).toEqual(['0.00', '0.00'])
  })
  it('un 0.00 escrito es otra cosa: informada', () => {
    const cero = (f: string[]) => f.map(t => t || '0.00')
    expect(leer({ filas: VACIA.filas!.map(cero), subtotal: cero(VACIA.subtotal!), totales: cero(VACIA.totales!) }).cabecera).toMatchObject({ ret_isr: '0.00', ret_isr_informada: true })
  })
  it('vacía y la cuenta no cierra con 0', () => {
    expect(motivos({ ...VACIA, filas: [sin(BASE.filas[0], 5), VACIA.filas![1]] })).toMatch(/fila 1: el neto no cierra/)
  })
  it.each<[string, Partial<Ficticio>]>([
    ['una fila', { filas: [VACIA.filas![0], VACIA.filas![1].with(5, '0.00')] }],
    ['el subtotal', { subtotal: VACIA.subtotal!.with(4, '0.00') }],
    ['los totales', { totales: VACIA.totales!.with(5, '0.00') }],
  ])('vacía en todos menos en %s: revisar', (_, c) => { expect(motivos({ ...VACIA, ...c })).toMatch(/vacía solo en algunos/) })
  it.each([[1, 'monto'], [2, 'vouchers'], [3, 'comisión'], [4, 'retención IVA'], [6, 'neto']])('la columna %i (%s) vacía entera: revisar', k => {
    // con ceros donde se pueda: que lo frene la posición, no la cuenta
    const f = ['No definida', '100.00', '1', '0.00', '0.00', '0.00', '100.00'].with(k, '')
    expect(motivos({ filas: [f], subtotal: f.slice(1), totales: ['1', ...f.slice(1)] })).toMatch(/columnas que no se entienden/)
  })
})

describe('un céntimo alterado en CUALQUIER monto queda «revisar» y sin montos', () => {
  const masUno = (t: string) => (/\./.test(t) ? t.replace(/(\d)$/, d => String((Number(d) + 1) % 10)) : String(Number(t) + 1))
  const casos: [string, Partial<Ficticio>][] = [
    ...BASE.filas.flatMap((f, i) => f.slice(1).map((_, k): [string, Partial<Ficticio>] =>
      [`fila ${i + 1}, columna ${k + 1}`, { filas: BASE.filas.map((g, j) => (j === i ? g.map((t, q) => (q === k + 1 ? masUno(t) : t)) : g)) }])),
    ...BASE.subtotal.map((_, k): [string, Partial<Ficticio>] => [`subtotal, columna ${k + 1}`, { subtotal: BASE.subtotal.map((t, q) => (q === k ? masUno(t) : t)) }]),
    ...BASE.subtotal.map((_, k): [string, Partial<Ficticio>] => [`totales, columna ${k + 1}`, { totales: BASE.totales.map((t, q) => (q === k + 1 ? masUno(t) : t)) }]),
  ]
  it.each(casos)('%s', (_, c) => { expect(motivos(c)).toMatch(/no cierra|no suman/) })
  it('dos columnas compensadas en la misma fila: la suma lo agarra', () => {
    const f = [...BASE.filas[1]]; f[3] = '180.01'; f[6] = '9,112.99'
    expect(motivos({ filas: [BASE.filas[0], f] })).toBe('las filas no suman el subtotal y los totales')
  })
  it('la suma cierra pero el neto de la fila no: lo agarra la fila', () => {
    expect(motivos(una(['No definida', '100.00', '1', '1.80', '5.31', '1.76', '91.14']))).toBe('fila 1: el neto no cierra')
  })
})

describe('lo que no se entiende queda «revisar»', () => {
  it.each<[string, Partial<Ficticio>, RegExp]>([
    ['datáfono distinto al del lote', { terminal: '80000002' }, /el lote no coincide/],
    ['batch distinto al del lote', { batch: 'FICT_272712201' }, /el lote no coincide/],
    ['lote de 23 dígitos', { lote: BASE.lote.slice(1) }, /el lote no coincide/],
    ['moneda desconocida', { lote: BASE.lote.replace('1882809', '9782809') }, /el lote no coincide/],
    ['el ddmm no es el día del batch', { lote: BASE.lote.replace(/2809$/, '2909') }, /el día del batch/],
    ['fecha que no existe', { deposito: '31/02/2027' }, /fecha de cierre o de depósito/],
    ['fecha de cierre vacía', { cierre: '' }, /fecha de cierre o de depósito/],
    ['fila con otro rótulo', { filas: [['Devolución', ...BASE.filas[0].slice(1)], BASE.filas[1]] }, /fila 1: fila no prevista/],
    ['monto negativo', una(['No definida', '-100.00', '1', '0.00', '0.00', '0.00', '-100.00']), /monto negativo/],
    ['monto entre paréntesis', una(['No definida', '(100.00)', '1', '0.00', '0.00', '0.00', '(100.00)']), /monto negativo/],
    ['monto sin vouchers', una(['No definida', '100.00', '0', '1.80', '5.31', '1.76', '91.13']), /monto sin vouchers/],
    ['coma decimal', una(['No definida', '100,00', '1', '1.80', '5.31', '1.76', '91.13']), /columnas que no se entienden/],
    ['falta una columna', { filas: [BASE.filas[0].slice(0, 6), BASE.filas[1]] }, /fila 1: columnas/],
    ['sin filas', { filas: [], subtotal: Array(6).fill('0.00').with(1, '0'), totales: ['0', '0.00', '0', ...Array(4).fill('0.00')] }, /sin filas/],
    ['un bloque nuevo entre el subtotal y los totales', { extra: [[520, 24, 'SubTotal Devoluciones']] }, /bloque no previsto/],
    ['un renglón nuevo después de los totales', { extra: [[455, 24, 'Ajuste']] }, /bloque no previsto/],
    ['otro título', { extra: [[737, 450, 'COPIA']] }, /formato desconocido/],
    ['rótulo repetido', { extra: [[639, 590, 'Terminal']] }, /bloque no previsto/],
    ['un renglón antes del título', { extra: [[760, 24, 'Ajustes 1,000.00']] }, /formato desconocido/],
    ['un bloque entre la cabecera y el detalle', { extra: [[610, 24, 'Contracargos'], [610, 182, '-1,000.00']] }, /bloque no previsto/],
    ['un rótulo solo entre la cabecera y el detalle', { extra: [[610, 24, 'Contracargos']] }, /bloque no previsto/],
    ['un monto suelto en un renglón de la cabecera', { extra: [[694, 510, '1,000.00']] }, /bloque no previsto/],
    ['dos valores para el mismo rótulo', { extra: [[694, 420, 'Otro']] }, /bloque no previsto/],
    ['un bloque después del mensaje', { extra: [[420, 24, 'Ajustes'], [420, 182, '1,000.00']] }, /bloque no previsto/],
    ['un rótulo solo después del mensaje', { extra: [[420, 24, 'Ajustes']] }, /bloque no previsto/],
    ['un subtotal nuevo después del mensaje', { mensaje: ['Hola', 'SubTotal Devoluciones'] }, /bloque no previsto/],
    ['un negativo sin decimales después del mensaje', { mensaje: ['Hola', '-1000'] }, /bloque no previsto/],
    ['un monto con ₡ y sin decimales', { mensaje: ['Cargo por el equipo de ₡5,000 en enero'] }, /bloque no previsto/],
    ['un monto en dólares sin decimales', { mensaje: ['Hola', 'Se cobran 50 USD por equipo nuevo'] }, /bloque no previsto/],
    ['el símbolo en un texto y el número en otro', { extra: [[420, 24, '₡'], [420, 40, '5,000']] }, /bloque no previsto/],
    ['un monto con decimales en medio del texto', { mensaje: ['Se le descuentan 1,000.00 colones por el equipo'] }, /bloque no previsto/],
    ['un monto en el renglón del mensaje', { extra: [[439, 500, '1,000.00']] }, /bloque no previsto/],
    ['depósito de otro año', { deposito: '29/09/2028' }, /lejos del corte/],
    ['depósito anterior al corte', { deposito: '27/09/2027' }, /lejos del corte/],
    ['cierre 11 días después', { cierre: '09/10/2027' }, /lejos del corte/],
  ])('%s', (_, c, m) => { expect(motivos(c)).toMatch(m) })

  it('fechas: del día del corte a 10 días después; una lejana no se guarda (movería el mes)', () => {
    expect(leer({ cierre: '28/09/2027', deposito: '08/10/2027' })).toMatchObject({ estado: 'ok', cabecera: { fecha_deposito: '2027-10-08' } })
    expect(leer({ deposito: '29/09/2028' }).cabecera.fecha_deposito).toBeNull()
  })
  it('más de una página, o sin texto', () => {
    expect(parseLiquidacion({ paginas: 2, items: itemsFicticios(), resto: [[]] }).motivos).toEqual(['el PDF no es de una sola página'])
    expect(parseLiquidacion({ paginas: 1, items: [], resto: [] }).motivos).toEqual(['el PDF no tiene texto (¿escaneado?)'])
  })
  it('un lote que no cierra no se usa como llave: no le ocupa el lugar al verdadero', () => {
    expect(leer({ terminal: '80000002' }).cabecera.lote).toBeNull()
    expect(leer({ subtotal: BASE.subtotal.with(0, '110,000.01') }).cabecera.lote).toBe(BASE.lote)
  })
  it('los motivos no llevan datos del PDF', () => {
    const f = una(['Rotulo Raro', '-123.45', '1', '0.00', '0.00', '0.00', '-123.45'])
    expect(motivos({ ...f, terminal: '80000009' })).not.toMatch(/Raro|123|80000009/i)
  })
})

describe('resumen del mes', () => {
  const r = (t?: string, p?: string) => resumenDelMes({ paginas: 2, items: itemsResumen(t, p), resto: [itemsResumen()] })
  it('título y período al arrancar la página', () => { expect(r()).toEqual({ estado: 'resumen', desde: '2027-08-01', hasta: '2027-08-31' }) })
  it.each<[string, ReturnType<typeof itemsResumen>]>([
    ['otro título', itemsResumen('Reporte de Liquidación Resumen Anual')],
    ['sin período', itemsResumen(undefined, 'Todos los comercios')],
    ['fecha que no existe', itemsResumen(undefined, 'Periodo Desde 01/08/2027 Hasta 32/08/2027')],
    ['período al revés', itemsResumen(undefined, 'Periodo Desde 31/08/2027 Hasta 01/08/2027')],
    ['algo antes del título', [{ texto: 'Ajustes', x: 24, y: 770, ancho: 30 }, ...itemsResumen()]],
    ['algo entre el título y el período', [{ texto: 'Ajustes', x: 24, y: 742, ancho: 30 }, ...itemsResumen()]],
    ['una liquidación', itemsFicticios()],
    ['sin texto', []],
    ['el título de liquidación más abajo', [...itemsResumen(), { texto: 'LIQUIDACION DEL COMERCIO', x: 285, y: 400, ancho: 130 }]],
  ])('%s: no es el resumen', (_, items) => { expect(resumenDelMes({ paginas: 2, items, resto: [[]] })).toBeNull() })
})

describe('una liquidación escondida en otra página del resumen no se pierde', () => {
  const con = (...textos: string[]) => resumenDelMes({ paginas: 3, items: itemsResumen(), resto: [itemsResumen(), textos.map((texto, k) => ({ texto, x: 100 + 90 * k, y: 500, ancho: 80 }))] })
  it('control: otra tabla del resumen no frena', () => { expect(con('Comercio', 'Liquidación', 'Compras')).not.toBeNull() })
  it('por el título', () => { expect(con('LIQUIDACION DEL COMERCIO')).toBeNull() })
  it('por el título partido en varios textos', () => { expect(con('Liquidación', 'del', 'Comercio')).toBeNull() })
  it('por «Detalle de Compras»', () => { expect(con('Detalle de Compras', 'Monto')).toBeNull() })
  it('si faltó leer una página', () => { expect(resumenDelMes({ paginas: 3, items: itemsResumen(), resto: [itemsResumen()] })).toBeNull() })
})

describe('piezas', () => {
  it('centimos: solo coma de miles y punto decimal', () => {
    expect(['1,234.50', '0.10', '12.00', '1,234,567.89'].map(centimos)).toEqual([123450, 10, 1200, 123456789])
    for (const t of ['1234.50', '1.234,50', '12,34.50', '1,234.5', '1,234', '', '-1.00', '1 234.50']) expect(centimos(t), t).toBeNull()
  })
  it('corteDelBatch: madrugada, fin de año, bisiesto', () => {
    expect(corteDelBatch('270010001')).toEqual({ dia: '2027-01-01', corte_en: '2027-01-01T00:01:00-06:00' })
    expect(corteDelBatch('273652301')?.dia).toBe('2027-12-31')
    expect(corteDelBatch('283662301')?.dia).toBe('2028-12-31')
    for (const b of ['273662301', '270002301', '270012401', '270010060', '2700123']) expect(corteDelBatch(b), b).toBeNull()
  })
  it('fechaIso: día/mes/año', () => {
    expect(fechaIso('05/01/2027')).toBe('2027-01-05')
    for (const t of ['2027-01-05', '01/13/2027', '30/02/2027', '']) expect(fechaIso(t), t).toBeNull()
  })
})
