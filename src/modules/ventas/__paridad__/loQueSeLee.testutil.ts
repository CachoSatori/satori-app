// Para `cifrasEnPantalla.render.test.tsx`: lee una pantalla como la lee una persona. Cada cifra sale con SU RÓTULO, no
// suelta: «Ritmo» → 105 %, «Equipo · Mesero Uno · PAX» → 24. No mira en qué parte de la pantalla está (moverla de sección
// no cambia nada); sí qué dice al lado. Cómo se arma el rótulo:
//   · En una tabla: el nombre de la tabla (`aria-label`, o sus columnas) · la fila (lo primero de su primera celda) · la columna.
//   · En una tarjeta (`TARJETA`): el primer texto con letras de la tarjeta es el rótulo; el resto cuelga de él («Ritmo › …»).
//     Una pieza nueva que sea una tarjeta usa `Cifra` (`.est-cifra`) o lleva `data-rotulo`.
//   · En una frase: la frase, con «#» donde van las cifras. Las palabras y flechas quedan en el rótulo, así que «debajo» por
//     «arriba» o «▲» por «▼» es otro rótulo.
//   · Una cifra sola, fuera de una tarjeta: el texto con letras que tiene antes, en el mismo grupo.
// Con flecha o con signo va también el color: (bien) o (mal).

export const TARJETA = '.vt-kpi, .apos-kpi, .est-cifra, [data-rotulo], li, .vt2t-cal .dia, .vt-prod-row, .vt-comp-rank-row, .apos-comp-fila'
const BLOQUE = 'div, p, table, ul, ol, details, section, figure, h1, h2, h3, h4, svg, tr, td, dl'
const MES = '(?:ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)[a-z]*'
const UNA = [
  // Fechas, horas y años: son parte del texto, no cifras.
  `(?<fecha>\\d{4}-\\d{2}(?:-\\d{2})?|\\d{1,2}(?: ?[–-] ?\\d{1,2}| al \\d{1,2})?(?: de)? ${MES}\\b(?:(?: de)? 20\\d\\d)?|\\d{1,2}:\\d{2}(?!\\d)|\\b20\\d\\d\\b)`,
  '(?<plata>(?<s1>[−-])?₡ ?(?<s2>[−-])?(?<monto>\\d{1,3}(?:[. ]\\d{3})+|\\d+)(?:,(?<cent>\\d+))?)',
  '(?<pct>(?<s3>[−-])?(?<p>\\d+(?:[.,]\\d+)?) ?%)',
  '(?<num>(?<s4>[−-])?(?<n>\\d+(?:[.,]\\d+)*))',
].join('|')

export interface Leido { plantilla: string; cifras: string[] }
/** Parte un texto en plantilla (con «#») y cifras, escritas siempre igual. */
export function partir(texto: string): Leido {
  const cifras: string[] = []
  const menos = (s?: string) => (s ? '−' : '')
  const plantilla = texto.replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ').trim().replace(new RegExp(UNA, 'gi'), (todo, ...resto) => {
    const g = resto.at(-1) as Record<string, string | undefined>
    if (g.fecha) return todo
    if (g.plata) cifras.push(`${menos(g.s1 ?? g.s2)}₡${g.monto!.replace(/\D/g, '').replace(/\B(?=(\d{3})+$)/g, '.')}${g.cent ? `,${g.cent}` : ''}`)
    else if (g.pct) cifras.push(`${menos(g.s3)}${g.p!.replace('.', ',')}%`)
    else cifras.push(`${menos(g.s4)}${g.n!}`)
    return '#'
  })
  return { plantilla: plantilla.replace(/\+#/g, '#'), cifras }
}

const texto = (e: Element) => (e.textContent ?? '').replace(/\s+/g, ' ').trim()
/** ¿Sirve de rótulo? Una palabra o una fecha. */
const conLetras = (p: string) => /\p{L}{2}|\d{4}-\d{2}/u.test(p)
/** Con flecha o signo, el color también dice algo. */
function tono(e: Element, crudo: string): string {
  if (!/[▲▼]|[+−-]\s?\d/.test(crudo)) return ''
  const de = (sel: string) => e.closest(sel) !== null || e.querySelector(sel) !== null
  return de('.sube, .is-arriba, [data-tono="musgo"]') ? ' (bien)' : de('.baja, .is-abajo, [data-tono="laca"]') ? ' (mal)' : ''
}

interface Renglon extends Leido { e: Element; crudo: string }
export interface Pantalla {
  lineas: Record<string, string[]>
  /** Cada fila: su nombre y después una celda por columna («» = sin cifras). */
  tablas: { nombre: string; columnas: string[]; filas: string[][] }[]
}

export function leerPantalla(raiz: Element, afuera: string): Pantalla {
  const out: Pantalla = { lineas: {}, tablas: [] }
  const renglones: Renglon[] = []
  const anotar = (e: Element, crudo: string) => { if (crudo.trim()) renglones.push({ e, crudo, ...partir(crudo) }) }
  const andar = (e: Element) => {
    if (e.matches(afuera)) return
    if (e instanceof HTMLTableElement) { out.tablas.push(leerTabla(e, anotar, afuera)); return }
    if (e instanceof HTMLInputElement) { if (e.type === 'text') anotar(e, `${e.getAttribute('aria-label') ?? e.name}: ${e.value}`); return }
    const suelto = [...e.childNodes].some(n => n.nodeType === 3 && (n.textContent ?? '').trim() !== '')
    let corrido = ''
    for (const n of e.childNodes) {
      if (n.nodeType === 3) corrido += n.textContent ?? ''
      else if (n.nodeType === 1) {
        const h = n as Element
        if (suelto && !h.matches(BLOQUE) && !h.matches(afuera) && !h.querySelector(BLOQUE)) corrido += h.textContent ?? ''
        else { anotar(e, corrido); corrido = ''; andar(h) }
      }
    }
    anotar(e, corrido)
  }
  andar(raiz)

  renglones.forEach((r, i) => {
    if (r.cifras.length === 0 && r.crudo.trim() !== '—') return
    const tarjeta = r.e.closest(TARJETA)
    const deTarjeta = tarjeta ? renglones.filter(x => tarjeta.contains(x.e)) : []
    const cabeza = deTarjeta.find(x => conLetras(x.plantilla)) ?? deTarjeta[0]
    let rotulo: string
    if (cabeza && cabeza !== r) {
      const grilla = tarjeta!.closest('[role="grid"]')?.getAttribute('aria-label')
      const nombre = `${grilla ? `${grilla} · ` : ''}${cabeza.crudo.replace(/\s+/g, ' ').trim()}`
      rotulo = conLetras(r.plantilla) ? `${nombre} › ${r.plantilla}` : nombre
    } else if (conLetras(r.plantilla)) rotulo = r.plantilla
    else rotulo = antes(renglones, i) ?? '(sin rótulo)'
    ;(out.lineas[rotulo] ??= []).push((r.cifras.join(' · ') || '—') + tono(r.e, r.crudo))
  })
  for (const k of Object.keys(out.lineas)) out.lineas[k].sort()
  return out
}

/** El texto con letras que está antes, en el grupo más chico que tiene alguno. */
function antes(rs: Renglon[], i: number): string | null {
  for (let g = rs[i].e.parentElement; g; g = g.parentElement) {
    for (let k = i - 1; k >= 0 && g.contains(rs[k].e); k--) if (conLetras(rs[k].plantilla)) return rs[k].plantilla
  }
  return null
}

function leerTabla(t: HTMLTableElement, anotar: (e: Element, s: string) => void, afuera: string) {
  // Lo que queda afuera no cuenta tampoco adentro de una celda.
  const limpia = (c: Element) => {
    if (!c.querySelector(afuera)) return c
    const copia = c.cloneNode(true) as Element
    copia.querySelectorAll(afuera).forEach(x => x.remove())
    return copia
  }
  const encabezado = [...t.querySelectorAll('thead tr')].at(-1)
  const columnas = [...(encabezado?.children ?? [])].map(c => {
    const x = texto(c)
    if (partir(x).cifras.length > 0) anotar(c, x)
    return partir(x).plantilla
  })
  const nombre = t.getAttribute('aria-label') ?? (t.querySelector('caption')?.textContent ?? columnas.join(' / '))
  const filas = [...t.querySelectorAll('tr')].filter(f => !f.closest('thead')).map(f => {
    const celdas = [...f.children].map(limpia)
    // La fila se llama como su primera celda con letras o fecha (antes puede haber un puesto «1» o una flecha).
    const cual = Math.max(0, celdas.findIndex(c => conLetras(primero(c))))
    const nombreFila = celdas[cual] ? primero(celdas[cual]) : ''
    return [nombreFila, ...celdas.map((c, i) => {
      const x = i === cual ? texto(c).replace(nombreFila, '') : texto(c)
      const p = partir(x)
      let k = 0
      return p.cifras.length > 0 ? p.plantilla.replace(/#/g, () => p.cifras[k++]) + tono(c, x) : x === '—' ? '—' : ''
    })]
  })
  return { nombre: partir(nombre).plantilla, columnas, filas }
}
/** Lo primero que dice una celda, sin contar signos sueltos (▾). */
function primero(c: Element): string {
  const w = c.ownerDocument.createTreeWalker(c, 4)
  for (let n = w.nextNode(); n; n = w.nextNode()) if (/[\p{L}\d]/u.test(n.textContent ?? '')) return (n.textContent ?? '').trim()
  return ''
}

/** Una sola lista «rótulo → valores», para comparar. */
export function aplanar(p: Pantalla): Map<string, string[]> {
  const m = new Map<string, string[]>()
  const poner = (k: string, v: string) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]) }
  for (const [k, vs] of Object.entries(p.lineas)) for (const v of vs) poner(k, v)
  for (const t of p.tablas) for (const f of t.filas) {
    f.slice(1).forEach((v, i) => { if (v) poner(`«${t.nombre}» · ${f[0]} · ${t.columnas[i] || `columna ${i + 1}`}`, v) })
  }
  for (const l of m.values()) l.sort()
  return m
}
