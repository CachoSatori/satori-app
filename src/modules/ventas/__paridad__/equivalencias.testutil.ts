// «Cifras en pantalla» · lo que el rediseño cambió de NOMBRE o de forma, escrito a mano y revisado.
//
// Mover algo de lugar no necesita nada acá. Si un PR le cambia el rótulo a una cifra, la prueba falla con «falta» (el rótulo
// de main) y «sobra» (el nuevo): se agrega UNA línea que diga que son lo mismo, y el que revisa la lee. Nunca se rehace la
// foto por eso. Dos maneras:
//   · `renombre`: el mismo rótulo con otras palabras. `main` es una expresión regular sobre el rótulo de main; `ahora`, el
//     nuevo («$1» trae lo capturado). Los valores tienen que ser iguales.
//   · `reparto`: una pieza que se armó de otra manera (varias frases en una tarjeta). Se dice cifra por cifra dónde quedó
//     cada una. Toda cifra de main tiene que quedar en algún lado y toda cifra nueva tiene que ser una de main.
//   · `codigo`: un texto pierde un código interno que se leía como cifra («D4» es «D#» y «4»). Se dice el rótulo de main, el
//     nuevo, qué lugar ocupaba y cuál era el código, exacto: si ahí había otra cosa, falla. Las demás cifras del texto siguen
//     iguales y en el mismo orden. Con lugar «todo», el código venía adentro de una celda de texto: tiene que ser esa celda,
//     palabra por palabra, y sale de la cuenta porque sin él no le queda ningún número.
// Una equivalencia no puede tapar un trueque. La prueba falla si:
//   · un renombre, un reparto o un código no se usa en ningún caso;
//   · un renombre junta dos rótulos en uno, o su destino ya existía en main;
//   · un rótulo nuevo trae el nombre de otro rótulo de main, que no es de donde sale su cifra («Avance» → «Ritmo de hoy»);
//   · en un reparto, un rótulo que sigue igual recibe la cifra de otro (o la de otro lugar de la misma frase). Sí puede quedarse
//     con una repetida: se declara también la suya, y las dos tienen que ser iguales;
//   · la que sale por repetida es «—», 0 o ₡0: dos vacíos son siempre iguales y taparían una cifra que se perdió.
// El rótulo de cada caso se ve en el mensaje de la falla. Cómo se arma: `loQueSeLee.testutil.ts`.

type Lugar = [rotulo: string, cifra: number]
export interface Renombre { main: RegExp; ahora: string }
export interface Reparto {
  main: Record<string, RegExp>
  ahora: Record<string, RegExp>
  /** Cada cifra nueva, qué cifra de main es (o el texto fijo que tiene que ser). */
  pares: [ahora: Lugar, main: Lugar | string][]
}
export interface Codigo { main: RegExp; ahora: string; lugar: number | 'todo'; codigo: string }
export interface Equivalencias { renombres: Renombre[]; repartos: Reparto[]; codigos?: Codigo[] }

export const EQUIVALENCIAS: Required<Equivalencias> = {
  renombres: [
    // PR 6 · tres títulos con un número pasan a ser el encabezado de su sección («nombre» y titular). El número es el mismo.
    // «Quincenas» · «Las últimas 12, cada una contra la suya».
    { main: /^Quincenas \(las últimas #\)$/, ahora: 'Las últimas #, cada una contra la suya' },
    // «Popularidad de comida · 7 de 13 populares · y de bebida» (la bebida, desde el PR 9: su cuenta va adentro).
    { main: /^Ingeniería de menú · popularidad de comida \(# de # populares\)$/, ahora: 'Popularidad de comida · # de # populares · y de bebida' },
    // «Sin ventas en el período» · «29 productos».
    { main: /^Sin ventas en el período \(#\)$/, ahora: '# productos' },
    // PR 9 · «Ingeniería de menú»: la nota ya no manda a la pantalla «Ing. Menú», que se retiró.
    { main: /^(Popular = su parte de las unidades servidas .* costos por código \(Inventario\)); mientras tanto el margen con los costos cargados a mano sigue en «Ing\. Menú»\.$/, ahora: '$1.' },
    // PR 9 · «Por línea»: sale el nombre del campo del PoS.
    { main: /^Atribución por línea \(UsuarioRegistra\), (no un mesero por factura: .*)$/, ahora: 'Atribución por línea, $1' },
  ],
  codigos: [
    // PR 9 · los códigos internos salen de los textos. En «Equipo»: «(D4, como «Resumen»)» → «(como «Resumen»)».
    { main: /^(Venta por persona: neta de salón de SUS mesas .* estimadas) \(D#, como «Resumen»\)(\. .*)$/, ahora: '$1 (como «Resumen»)$2', lugar: 0, codigo: '4' },
    // «Tiempos», por día de la semana: «(D4: el día lo pone la caja…)» → «(el día lo pone la caja…)».
    { main: /^(La venta es la de Contabilidad .* es la de siempre \()D#: (el día lo pone la caja .*)$/, ahora: '$1$2', lugar: 0, codigo: '4' },
    // «Tiempos», «Por turno»: «por el turno de la caja (D4).» → «por el turno de la caja.».
    { main: /^(Todos los canales\. .* por el turno de la caja) \(D#\)(\. .*)$/, ahora: '$1$2', lugar: 0, codigo: '4' },
    // «Productos», al pie: «que llega del PoS con la 3.1c» → «que todavía no llega del PoS».
    { main: /^(Todavía no se ve acá: el segundo nivel de bebida .*, que) llega del PoS con la #c(; .*)$/, ahora: '$1 todavía no llega del PoS$2', lugar: 0, codigo: '3.1' },
    // «Regalías», al pie: «Llegan con la fase 3.4, que necesita una función nueva…» → «Llegan más adelante.».
    { main: /^(Todavía no se ve acá: descuentos por programa .*\. Llegan) con la fase #, que necesita una función nueva en la base \(con firma del dueño\)(\. .*)$/, ahora: '$1 más adelante$2', lugar: 0, codigo: '3.4' },
    // «Regalías», tabla por tipo, renglón «Regalías totales»: «… llega con la 3.4» → «… todavía no se ve acá».
    { main: /^«Regalías por tipo» · Regalías totales · Tipo$/, ahora: '', lugar: 'todo', codigo: 'cuentas de salón cerradas enteras como cortesía o sin cobro · el valor servido llega con la 3.4' },
  ],
  repartos: [
    // PR 7 · «En vivo», «Cómo se calcula»: el último renglón repetía mesas y ticket promedio; queda solo el turno y las personas
    // pasan a «Abierto ≈».
    {
      main: { abierto: /^Abierto ≈ › # mesas abiertas · ≈ estimado en neto/, renglon: /^# mesas abiertas · # pax sentados · ticket prom\. # · /, ticket: /^Ticket promedio$/ },
      ahora: { abierto: /^Abierto ≈ › # mesas abiertas · # pax sentados · ≈ estimado en neto/, ticket: /^Ticket promedio$/ },
      pares: [
        [['abierto', 0], ['abierto', 0]], [['abierto', 0], ['renglon', 0]], [['abierto', 1], ['renglon', 1]],
        [['ticket', 0], ['ticket', 0]], [['ticket', 0], ['renglon', 2]],
      ],
    },
    // PR 1 · «Meta del mes»: cinco tarjetas y un párrafo pasan a una tarjeta y «Cómo se calcula».
    {
      main: {
        meta: /^Meta del mes$/, porDia: /^Meta del mes › # por día en promedio \(# días\)$/,
        vendido: /^Vendido$/, avance: /^Vendido › # de la meta · # de # días$/,
        ritmo: /^Ritmo$/, tocaba: /^Ritmo › de lo que tocaba a la fecha \(#\)\. Si sigue así, cierra en ese % de la meta$/,
        proyeccion: /^Proyección del mes$/, abajo: /^Proyección del mes › ± # · # debajo de la meta$/, arriba: /^Proyección del mes › ± # · # sobre la meta$/,
        falta: /^Necesario por día$/, faltan: /^Necesario por día › Faltan # para la meta · # días que faltan \(con hoy\)$/,
        nota: /^Proyección: lo vendido más los días que faltan, .* últimas # semanas cerradas, .* No usa el día de hoy\.$/,
      },
      ahora: {
        ayer: /^hasta ayer · [a-zéá]{3} #$/, dias: /^Vendido del # al #$/, vendido: /^Vendido del \d+ al \d+$/, avance: /^Vendido del \d+ al \d+ › de # · #$/,
        ritmo: /^Ritmo$/, proyeccion: /^Proyección$/, abajo: /^Proyección › # debajo$/, arriba: /^Proyección › # arriba$/,
        falta: /^Hace falta$/, quedan: /^Hace falta › por día · # días$/,
        meta: /^Meta del mes: #, # por día en promedio \(# días\)\. Van # de # días\.$/,
        tocaba: /^Ritmo: a la fecha tocaban #; si sigue así, cierra en ese % de la meta\. Faltan # para la meta, en # días que faltan \(con hoy\)\.$/,
        nota: /^Proyección: lo vendido más los días que faltan, .* últimas # semanas cerradas, lunes a domingo\); ± #\. .* La venta de hoy no entra en ninguna de estas cifras\.$/,
      },
      pares: [
        [['ayer', 0], ['avance', 1]], [['dias', 0], '1'], [['dias', 1], ['avance', 1]],
        [['vendido', 0], ['vendido', 0]], [['avance', 0], ['meta', 0]], [['avance', 1], ['avance', 0]],
        [['ritmo', 0], ['ritmo', 0]], [['proyeccion', 0], ['proyeccion', 0]],
        [['abajo', 0], ['abajo', 1]], [['arriba', 0], ['arriba', 1]],
        [['falta', 0], ['falta', 0]], [['quedan', 0], ['faltan', 1]],
        [['meta', 0], ['meta', 0]], [['meta', 1], ['porDia', 0]], [['meta', 2], ['porDia', 1]], [['meta', 3], ['avance', 1]], [['meta', 4], ['avance', 2]],
        [['tocaba', 0], ['tocaba', 0]], [['tocaba', 1], ['faltan', 0]], [['tocaba', 2], ['faltan', 1]],
        [['nota', 0], ['nota', 0]], [['nota', 1], ['abajo', 0]], [['nota', 1], ['arriba', 0]],
      ],
    },
  ],
}

type Mapa = Map<string, string[]>
/** Solo las palabras, para buscar un nombre entero adentro de otro. */
const palabras = (k: string) => ` ${(k.toLowerCase().match(/[\p{L}\p{N}#%]+/gu) ?? []).join(' ')} `
/** Los nombres de main (lo de antes de «›») que trae el rótulo nuevo y que no estaban en ninguno de los rótulos de donde sale. */
function nombresAjenos(nuevo: string, de: string[], main: Mapa): string[] {
  const n = palabras(nuevo), propios = de.map(palabras)
  const nombres = new Set([...main.keys()].map(k => k.split(' › ')[0]).filter(k => /\p{L}/u.test(k)))
  return [...nombres].filter(k => n.includes(palabras(k)) && !propios.some(p => p.includes(palabras(k))))
}
/** Las diferencias, en palabras. Vacío = cada cifra sigue con su rótulo. */
export function comparar(main: Mapa, ahora: Mapa, eq: Equivalencias, usadas: Set<Renombre | Reparto | Codigo> = new Set()): string[] {
  const out: string[] = []
  const quedaMain = new Map(main), quedaAhora = new Map(ahora)
  for (const r of eq.repartos) {
    const buscar = (m: Mapa, defs: Record<string, RegExp>) => new Map(Object.entries(defs).flatMap(([id, re]) => {
      const ks = [...m.keys()].filter(k => re.test(k))
      if (ks.length > 1) out.push(`reparto: «${id}» le cabe a más de un rótulo: ${ks.join(' | ')}`)
      return ks.length > 0 ? [[id, ks[0]] as const] : []
    }))
    const deMain = buscar(quedaMain, r.main), deAhora = buscar(quedaAhora, r.ahora)
    // Sin ninguna pieza de las dos, el reparto no va en este caso.
    if (deMain.size === 0) continue
    // Tampoco si todo lo suyo sigue tal cual: eso lo mira la comparación de siempre.
    if ([...deMain.values()].every(k => main.get(k)!.join('|') === ahora.get(k)?.join('|'))) continue
    usadas.add(r)
    const cifras = (m: Mapa, k: string) => {
      const vs = m.get(k)!
      if (vs.length > 1) out.push(`«${k}» está ${vs.length} veces: ${vs.join(' | ')}`)
      return vs[0].replace(/ \((bien|mal)\)$/, '').split(' · ')
    }
    const deDonde = new Map<string, string[]>()
    const usadasMain = new Set<string>(), usadasAhora = new Set<string>()
    /** De qué cifras de main sale cada una de ahora: si son dos, una sale por repetida. */
    const fuentes = new Map<string, number>()
    for (const [[a, i], b] of r.pares) {
      const ka = deAhora.get(a)
      const kb = typeof b === 'string' ? null : deMain.get(b[0])
      if (ka === undefined || kb === undefined) continue
      const va = cifras(quedaAhora, ka)[i], vb = kb === null ? b as string : cifras(quedaMain, kb)[b[1] as number]
      const conLaSuya = r.pares.some(([[x, j], y]) => x === a && j === i && typeof y !== 'string' && deMain.get(y[0]) === ka && y[1] === i)
      if (main.has(ka) && (kb !== ka || b[1] !== i) && !conLaSuya) out.push(`reparto cruzado: «${ka}» ya existía en main y recibe la cifra de «${kb ?? 'fijo'}»`)
      usadasAhora.add(`${a} ${i}`)
      if (kb !== null) deDonde.set(ka, [...(deDonde.get(ka) ?? []), kb])
      if (kb !== null) usadasMain.add(`${b[0]} ${b[1]}`)
      if (kb !== null) {
        const n = (fuentes.get(`${a} ${i}`) ?? 0) + 1
        fuentes.set(`${a} ${i}`, n)
        if (n === 2 && /^[−-]?(—|₡?0(,0+)?%?)$/.test(va)) out.push(`reparto: en «${ka}» sale por repetida una cifra vacía (${va})`)
      }
      if (va !== vb) out.push(`«${ka}» dice ${va} y en main «${kb ?? 'fijo'}» era ${vb}`)
    }
    for (const [k, de] of deDonde) for (const x of nombresAjenos(k, de, main)) out.push(`reparto: «${k}» trae el nombre de «${x}», que en main es otra cifra`)
    for (const [id, k] of deMain) {
      cifras(quedaMain, k).forEach((v, i) => { if (!usadasMain.has(`${id} ${i}`)) out.push(`falta: «${k}» → ${v}`) })
      quedaMain.delete(k)
    }
    for (const [id, k] of deAhora) {
      cifras(quedaAhora, k).forEach((v, i) => { if (!usadasAhora.has(`${id} ${i}`)) out.push(`sobra: «${k}» → ${v}`) })
      quedaAhora.delete(k)
    }
  }
  for (const c of eq.codigos ?? []) for (const [k, vs] of [...quedaMain]) {
    if (!c.main.test(k)) continue
    usadas.add(c)
    if (c.lugar === 'todo') {
      if (vs.join(' | ') !== c.codigo) out.push(`código: «${k}» es ${vs.join(' | ')}, no ${c.codigo}`)
      quedaMain.delete(k)
      continue
    }
    const lugar = c.lugar, nuevo = k.replace(c.main, c.ahora), cuantas = (t: string) => (t.match(/#/g) ?? []).length
    if (main.has(nuevo)) out.push(`código: «${k}» pasa a «${nuevo}», que ya existía en main`)
    if (cuantas(nuevo) !== cuantas(k) - 1) out.push(`código: «${k}» pasa a «${nuevo}» y tiene que perder un solo número`)
    const resto = vs.map(v => {
      const cifras = v.split(' · ')
      if (cifras[lugar] !== c.codigo) out.push(`código: en «${k}» el lugar ${lugar} es ${cifras[lugar]}, no ${c.codigo}`)
      return cifras.filter((_, i) => i !== lugar).join(' · ')
    })
    quedaMain.delete(k)
    // Un texto que se queda sin números ya no se compara: la foto solo guarda los que tienen.
    if (cuantas(nuevo) > 0) quedaMain.set(nuevo, [...(quedaMain.get(nuevo) ?? []), ...resto])
  }
  const esperado: Mapa = new Map(), viene = new Map<string, string>()
  for (const [k, vs] of quedaMain) {
    const r = eq.renombres.find(x => x.main.test(k))
    const nuevo = r ? k.replace(r.main, r.ahora) : k
    if (r) {
      usadas.add(r)
      if (main.has(nuevo)) out.push(`renombre: «${k}» pasa a «${nuevo}», que ya existía en main`)
      for (const x of nombresAjenos(nuevo, [k], main)) out.push(`renombre: «${k}» pasa a «${nuevo}», que trae el nombre de «${x}», que en main es otra cifra`)
      if (viene.has(nuevo)) out.push(`renombre: «${viene.get(nuevo)}» y «${k}» quedan juntos en «${nuevo}»`)
      viene.set(nuevo, k)
    }
    esperado.set(nuevo, [...(esperado.get(nuevo) ?? []), ...vs].sort())
  }
  for (const k of new Set([...esperado.keys(), ...quedaAhora.keys()])) {
    const a = esperado.get(k), b = quedaAhora.get(k)
    if (!b) out.push(`falta: «${k}» → ${a!.join(' | ')}`)
    else if (!a) out.push(`sobra: «${k}» → ${b.join(' | ')}`)
    else if (a.join('|') !== b.join('|')) out.push(`«${k}» dice ${b.join(' | ')} y en main era ${a.join(' | ')}`)
  }
  return out
}
