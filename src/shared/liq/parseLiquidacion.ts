// Liquidación de datáfono (docs/specs/SPEC-liquidaciones-datafono.md §3.3): del texto del PDF, con su posición, a una
// liquidación. PURO: sin red, base ni biblioteca de PDF. Lo usan la Edge `liq-ingesta` (Deno) y las pruebas (vitest).
//
// Se comprueba solo: da `ok` únicamente si se cumplen TODAS las comprobaciones; si no, `revisar` con los motivos y SIN
// montos. Los montos se manejan en céntimos enteros y las cuentas cierran EXACTAS: la spec dejaba ± 0,01, pero con esa
// tolerancia un PDF alterado en un céntimo pasaba, y en las liquidaciones reales la cuenta cierra exacta.
// Los motivos nunca llevan montos ni datos del PDF: van a la bitácora.

/** Se sube cuando el lector cambia: lo que quedó «revisar» con uno más viejo se vuelve a leer desde el PDF guardado. */
export const VERSION_PARSER = 1

/** Un pedazo de texto del PDF: `x` desde la izquierda, `y` desde ABAJO (como el PDF), en puntos. */
export interface ItemTexto { texto: string; x: number; y: number; ancho: number }
export interface TextoPdf { paginas: number; items: ItemTexto[] }

/** Montos como texto con dos decimales («1234.50»): la base los pasa a numeric sin tocar un flotante. */
export interface Montos { monto: string; vouchers: number; comision: string; ret_iva: string; ret_isr: string; neto: string }
export interface LineaLiq extends Montos { n: number; detalle: string }
export interface CabeceraLiq {
  lote: string | null; terminal: string | null; batch: string | null; moneda: 'CRC' | 'USD' | null
  /** Corte del banco, hora de Costa Rica con su desfase. */
  corte_en: string | null
  fecha_cierre: string | null; fecha_deposito: string | null
  cuenta_ult4: string | null
}
export type Liquidacion =
  | { estado: 'ok'; motivos: []; cabecera: CabeceraLiq & Montos & { remisiones: number }; lineas: LineaLiq[] }
  | { estado: 'revisar'; motivos: string[]; cabecera: CabeceraLiq; lineas: [] }

const MONEDAS: Record<string, 'CRC' | 'USD'> = { '188': 'CRC', '840': 'USD' }
const COLUMNAS = ['monto', 'vouchers', 'comision', 'retencion iva', 'retencion isr', 'neto']
/** Rótulos de fila que se conocen. Uno nuevo (marca, devolución, contracargo, ajuste) queda «revisar» hasta ver uno real. */
const FILAS_CONOCIDAS = new Set(['no definida'])
const TOLERANCIA_RENGLON = 3   // puntos: dos textos a esta altura son el mismo renglón (los renglones van a 12 o más)
const ALTO_VALOR = 30          // puntos: el valor de un rótulo está a lo sumo a esta distancia, abajo

export const normal = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase()
const centro = (i: ItemTexto) => i.x + i.ancho / 2

/** «1,234.50» → 123450. Coma de miles y punto decimal obligatorios: cualquier otra forma es null, no se adivina. */
export function centimos(t: string): number | null {
  if (!/^(?:\d{1,3}(?:,\d{3})*)\.\d{2}$/.test(t)) return null
  const n = Number(t.replace(/[,.]/g, ''))
  return Number.isSafeInteger(n) ? n : null
}
const entero = (t: string): number | null => (/^\d{1,3}(?:,\d{3})*$/.test(t) ? Number(t.replace(/,/g, '')) : null)
const esNegativo = (t: string) => /\d/.test(t) && /^[-−(]|[-−)]$/.test(t)
const esNumero = (t: string) => /^[-−(]?\d[\d.,]*[-−)]?$/.test(t)
const aTexto = (c: number) => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, '0')}`

/** «31/12/2026» → «2026-12-31»; null si no es una fecha que exista. */
export function fechaIso(t: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(t)
  if (!m) return null
  const iso = `${m[3]}-${m[2]}-${m[1]}`
  const d = new Date(`${iso}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null
}

/** batch AADDDHHMM (año, día del año, hora del corte) → fecha y corte de Costa Rica; null si no existe (día 366 sin bisiesto). */
export function corteDelBatch(batch: string): { dia: string; corte_en: string } | null {
  const m = /^(\d{2})(\d{3})(\d{2})(\d{2})$/.exec(batch)
  if (!m || Number(m[3]) > 23 || Number(m[4]) > 59 || Number(m[2]) < 1) return null
  const anio = 2000 + Number(m[1])
  const d = new Date(Date.UTC(anio, 0, Number(m[2])))
  if (d.getUTCFullYear() !== anio) return null
  const dia = d.toISOString().slice(0, 10)
  return { dia, corte_en: `${dia}T${m[3]}:${m[4]}:00-06:00` }
}

interface Fila { rotulo: string; celdas: number[] }   // celdas: monto, vouchers, comisión, ret. IVA, ret. ISR, neto (en céntimos; vouchers entero)

function renglones(items: ItemTexto[]): ItemTexto[][] {
  const filas: ItemTexto[][] = []
  for (const i of [...items].sort((a, b) => b.y - a.y)) {
    const ult = filas.at(-1)
    if (ult && ult[0].y - i.y <= TOLERANCIA_RENGLON) ult.push(i)
    else filas.push([i])
  }
  return filas.map(f => f.sort((a, b) => a.x - b.x))
}

export function parseLiquidacion(pdf: TextoPdf): Liquidacion {
  const motivos: string[] = []
  const anotar = (m: string) => { if (!motivos.includes(m)) motivos.push(m) }
  const cab: CabeceraLiq = {
    lote: null, terminal: null, batch: null, moneda: null, corte_en: null, fecha_cierre: null, fecha_deposito: null, cuenta_ult4: null,
  }
  const revisar = (): Liquidacion => ({ estado: 'revisar', motivos, cabecera: cab, lineas: [] })

  const items = pdf.items.map(i => ({ ...i, texto: i.texto.trim() })).filter(i => i.texto)
  if (pdf.paginas !== 1) { anotar('el PDF no es de una sola página'); return revisar() }
  if (!items.length) { anotar('el PDF no tiene texto (¿escaneado?)'); return revisar() }

  // ── 1. Título, rótulos y columnas ──
  const filas = renglones(items)
  const textos = filas.map(f => f.map(i => normal(i.texto)))
  const iTitulo = textos.findIndex(f => f.length === 1 && f[0] === 'liquidacion del comercio')
  const iDetalle = textos.findIndex(f => f.join('|') === ['detalle de compras', ...COLUMNAS].join('|'))
  if (iTitulo < 0 || iDetalle < iTitulo) { anotar('formato desconocido'); return revisar() }

  /** Valor debajo de un rótulo de la cabecera: el del renglón siguiente que tiene a ESE rótulo como el más cercano. */
  const valor = (rotulo: string): string | null => {
    const donde = textos.flatMap((f, i) => (i > iTitulo && i < iDetalle ? f.flatMap((t, k) => (t === rotulo ? [[i, k]] : [])) : []))
    if (donde.length !== 1) return null
    const [i, k] = donde[0]
    const debajo = filas[i + 1]
    if (i + 1 >= iDetalle || filas[i][k].y - debajo[0].y > ALTO_VALOR) return null
    const mios = debajo.filter(v => {
      const cerca = filas[i].reduce((a, b) => (Math.abs(centro(b) - centro(v)) < Math.abs(centro(a) - centro(v)) ? b : a))
      return cerca === filas[i][k]
    })
    return mios.length === 1 ? mios[0].texto : null
  }
  const terminal = valor('terminal'), batch = valor('batch'), lote = valor('lote')
  if (terminal === null || batch === null || lote === null) anotar('formato desconocido')

  // ── 2. El lote se descompone en batch + terminal + moneda + ddmm, iguales a los campos ── y 5. fechas
  const terminalOk = terminal !== null && /^\d{8}$/.test(terminal)
  const nBatch = /^(?:[A-Z]{1,10}_)?(\d{9})$/.exec(batch ?? '')?.[1] ?? null
  const corte = nBatch ? corteDelBatch(nBatch) : null
  const m = /^(\d{9})(\d{8})(\d{3})(\d{4})$/.exec(lote ?? '')
  if (terminalOk) cab.terminal = terminal
  if (!m || !terminalOk || !nBatch || m[1] !== nBatch || m[2] !== terminal || !(m[3] in MONEDAS)) {
    if (lote !== null && terminal !== null && batch !== null) anotar('el lote no coincide con el datáfono y el batch')
  } else if (!corte || corte.dia.slice(8, 10) + corte.dia.slice(5, 7) !== m[4]) {
    anotar('el día del batch no coincide con el del lote')
  } else {
    // Solo un lote que cierra entero es llave: uno a medias podría ocupar el lugar del verdadero.
    cab.lote = lote; cab.batch = nBatch; cab.moneda = MONEDAS[m[3]]; cab.corte_en = corte.corte_en
  }
  cab.fecha_cierre = fechaIso(valor('fecha cierre') ?? '')
  cab.fecha_deposito = fechaIso(valor('fecha deposito') ?? '')
  if (!cab.fecha_cierre || !cab.fecha_deposito) anotar('fecha de cierre o de depósito inválida')
  cab.cuenta_ult4 = /^[\d -]{4,}$/.test(valor('no cuenta') ?? '') ? valor('no cuenta')!.replace(/\D/g, '').slice(-4).padStart(4, '0') : null

  // ── 3, 4 y 6. Filas, subtotal y totales ──
  const leerFila = (r: ItemTexto[], que: string): Fila | null => {
    const corteNum = r.findIndex(i => esNumero(i.texto))
    const nums = corteNum < 0 ? [] : r.slice(corteNum).map(i => i.texto)
    if (nums.some(esNegativo)) { anotar(`${que}: fila no prevista (monto negativo)`); return null }
    const celdas = nums.map((t, k) => (k === 1 ? entero(t) : centimos(t)))
    if (celdas.length !== 6 || celdas.some(c => c === null)) { anotar(`${que}: columnas que no se entienden`); return null }
    return { rotulo: normal(r.slice(0, corteNum).map(i => i.texto).join(' ')), celdas: celdas as number[] }
  }
  const iSub = textos.findIndex((f, i) => i > iDetalle && f[0] === 'subtotal compras')
  const iTot = textos.findIndex((f, i) => i > iDetalle && f.join('|') === ['remisiones', ...COLUMNAS].join('|'))
  const iFin = textos.findIndex((f, i) => i > iDetalle && f[0] === 'mensaje de interes')
  const fin = iFin < 0 ? filas.length : iFin
  // Entre el detalle y el mensaje no puede haber NADA más: un bloque nuevo (devoluciones, ajustes) cambia la cuenta.
  if (iSub < 0 || textos[iSub + 1]?.join('|') !== 'totales' || iTot !== iSub + 2 || fin !== iTot + 2) {
    anotar('fila o bloque no previsto')
    return revisar()
  }

  const detalle: Fila[] = []
  const lineas: LineaLiq[] = []
  const comoMontos = (c: number[]): Montos => ({
    monto: aTexto(c[0]), vouchers: c[1], comision: aTexto(c[2]), ret_iva: aTexto(c[3]), ret_isr: aTexto(c[4]), neto: aTexto(c[5]),
  })
  for (let i = iDetalle + 1; i < iSub; i++) {
    const n = i - iDetalle
    const f = leerFila(filas[i], `fila ${n}`)
    if (!f) continue
    if (!FILAS_CONOCIDAS.has(f.rotulo)) anotar(`fila ${n}: fila no prevista`)
    if (f.celdas[5] !== f.celdas[0] - f.celdas[2] - f.celdas[3] - f.celdas[4]) anotar(`fila ${n}: el neto no cierra`)
    if (f.celdas[1] === 0 && f.celdas[0] > 0) anotar(`fila ${n}: monto sin vouchers`)
    detalle.push(f)
    lineas.push({ n, detalle: filas[i].find(x => !esNumero(x.texto))?.texto ?? '', ...comoMontos(f.celdas) })
  }
  if (iSub === iDetalle + 1) anotar('sin filas de compras')
  const sub = leerFila(filas[iSub], 'subtotal')
  const remisiones = entero(filas[iTot + 1][0].texto)
  if (remisiones === null) anotar('totales: columnas que no se entienden')
  const tot = leerFila(filas[iTot + 1].slice(1), 'totales')
  if (sub && tot && detalle.length === iSub - iDetalle - 1) {
    const cierra = COLUMNAS.every((_, k) => {
      const suma = detalle.reduce((a, f) => a + f.celdas[k], 0)
      return suma === sub.celdas[k] && suma === tot.celdas[k]
    })
    if (!cierra) anotar('las filas no suman el subtotal y los totales')
  }

  if (motivos.length || !tot || remisiones === null) return revisar()
  return { estado: 'ok', motivos: [], cabecera: { ...cab, remisiones, ...comoMontos(tot.celdas) }, lineas }
}
