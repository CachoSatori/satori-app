/**
 * R3 — arma el LOTE normalizado a partir de las fichas leídas, el glosario del tablero y (opcional) el recetario de
 * cócteles. Lógica PURA y determinista: la misma entrada da exactamente el mismo lote (la base saca la huella de él).
 *
 * Reglas (spec §8, pedido del 10-dic):
 *  - Unidad desconocida ⇒ duda `unidad_desconocida` y la línea NO entra al borrador. Nunca «1», nunca «ud».
 *  - Insumo que no está en el glosario ⇒ `insumo_fuera_glosario` (la línea no entra).
 *  - Sub-receta referida sin ficha ⇒ se crea vacía «por completar» (D10) y la ficha que la usa queda dudosa.
 *  - Ciclo ⇒ `ciclo` en cada ficha del ciclo; sus líneas de sub-receta del ciclo no entran (la 246 las rechazaría).
 *  - Completa = carpeta «Completas» + estado «Completa» + «Alérgenos revisados = Sí» + sin dudas + sus sub-recetas
 *    también completas. Todo lo demás entra «por completar». La base vuelve a verificarlo antes de publicar.
 *  - Cócteles: cuando la cantidad del recetario difiere de la de la ficha, manda el recetario (decisión del 3-dic).
 */
import { aBase, baseDe, normalizarUnidad, type UnidadReceta } from '../logica/unidades'
import { PROFUNDIDAD_MAX } from '../logica/explosion'
import { cantidad, clave, texto } from './celdas'
import type { CoctelLeido } from './leerCocteles'
import { leerFicha, type FichaLeida } from './leerFicha'
import { contarFichasTablero, type GlosarioLeido } from './leerTablero'
import type {
  AreaDrive, AreaReceta, Carpeta, Duda, FichaLote, Grilla, InsumoLote, LineaLote, Lote, TipoReceta,
} from './tipos'

export interface ArchivoFicha {
  /** Id del archivo de Drive (= `id_origen`). */
  id: string
  /** Nombre del archivo en Drive. */
  titulo: string
  carpeta: Carpeta
  areaDrive: AreaDrive
  grilla: Grilla
}

export interface EntradaLote {
  fichas: ArchivoFicha[]
  glosario: GlosarioLeido
  /** Pestaña «Fichas» del tablero (para el conteo de control), si se tiene. */
  tableroFichas?: Grilla | null
  cocteles?: CoctelLeido[]
}

const ALERGENOS: Readonly<Record<string, string>> = {
  gluten: 'gluten', huevo: 'huevo', pescado: 'pescado', soya: 'soja', soja: 'soja', leche: 'lacteos',
  lacteos: 'lacteos', nueces: 'frutos_de_cascara', 'frutos de cascara': 'frutos_de_cascara', sesamo: 'sesamo',
  mani: 'mani', crustaceos: 'crustaceos', moluscos: 'moluscos', apio: 'apio', mostaza: 'mostaza', sulfitos: 'sulfitos',
  altramuces: 'altramuces',
}

const PREFIJO_SUB = /^(SIN FICHA|FICHA|SUB)\s*·\s*(.+)$/i

function tipoDe(t: string | null): TipoReceta | null {
  const k = clave(t)
  if (k === 'plato' || k === 'combo' || k === 'trago') return 'plato'
  if (k === 'sub-receta' || k === 'base' || k === 'preparacion') return 'preparacion'
  return null
}

function areaDe(areaDrive: AreaDrive, estacion: string | null): AreaReceta {
  if (areaDrive === 'barra') return 'barra'
  return clave(estacion).startsWith('sushi') ? 'sushi' : 'cocina'
}

/** «Jugo de limón (1 ½ oz)» → «jugo de limon». */
const claveIngrediente = (t: string | null) => clave((t ?? '').replace(/\([^)]*\)/g, ' '))
const parecido = (a: string, b: string) => a !== '' && b !== '' && (a === b || a.startsWith(b + ' ') || b.startsWith(a + ' '))

function leerAlergenos(t: string | null): { lista: string[]; desconocidos: string[] } {
  const lista = new Set<string>(), desconocidos: string[] = []
  for (const m of (t ?? '').matchAll(/([☐☑☒✓✔])\s*([^☐☑☒✓✔]+)/g)) {
    if (m[1] === '☐') continue
    const k = clave(m[2])
    const a = ALERGENOS[k]
    if (a) lista.add(a); else desconocidos.push(m[2].trim())
  }
  return { lista: [...lista].sort(), desconocidos }
}

interface Trabajo {
  lote: FichaLote
  leida: FichaLeida | null
  areaDrive: AreaDrive
  tipoFuente: string | null
  titulo: string
}

/** Arma el lote. No toca la base. */
export function armarLote(e: EntradaLote): Lote {
  const glos = new Map<string, InsumoLote>(e.glosario.insumos.map(i => [clave(i.nombre), i]))
  const trabajos: Trabajo[] = []
  const alias = new Map<string, string | null>()      // `${areaDrive}|${clave}` → id_origen (null = ambiguo)
  const ponerAlias = (area: AreaDrive, k: string, id: string) => {
    if (!k) return
    const llave = `${area}|${k}`
    if (!alias.has(llave)) alias.set(llave, id)
    else if (alias.get(llave) !== id) alias.set(llave, null)
  }

  for (const a of [...e.fichas].sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))) {
    const l = leerFicha(a.grilla)
    const tipo = tipoDe(l.tipo)
    const dudas: Duda[] = []
    if (!tipo) dudas.push({ tipo: 'tipo_desconocido', detalle: `tipo «${l.tipo ?? ''}»` })
    const nombre = (l.nombre ?? a.titulo).slice(0, 120)
    trabajos.push({
      areaDrive: a.areaDrive, tipoFuente: l.tipo, titulo: a.titulo, leida: l,
      lote: {
        id_origen: a.id, area: areaDe(a.areaDrive, l.estacion), tipo: tipo ?? 'plato', nombre,
        categoria: l.categoria ? l.categoria.slice(0, 80) : null, referida: false,
        reemplaza: [...new Set([clave(a.titulo), clave(l.nombre), clave(l.titulo)].filter(Boolean))].sort().map(k => `ref:${a.areaDrive}:${k}`.slice(0, 200)),
        carpeta: a.carpeta,
        estado_fuente: l.estado, alergenos_revisados: clave(l.alergenosRevisados) === 'si',
        cabecera: {
          rinde_cantidad: null, rinde_unidad: null, porcion_texto: l.porcion?.slice(0, 200) ?? null,
          presentacion: l.presentacion?.slice(0, 500) ?? null, decoracion: l.decoracion?.slice(0, 1000) ?? null,
          notas: l.notas?.slice(0, 4000) ?? null,
          pasos: l.pasos.map(p => { const m = cantidad(p.minutos); return m == null ? { texto: p.texto } : { texto: p.texto, minutos: m } }),
          pcc: l.pcc.map(t => ({ texto: t })), alergenos: null,
        },
        lineas: [], dudas, estado: 'por_completar',
      },
    })
    for (const k of [clave(a.titulo), clave(l.nombre), clave(l.titulo)]) ponerAlias(a.areaDrive, k, a.id)
  }

  const porId = new Map(trabajos.map(t => [t.lote.id_origen, t]))
  const referidas = new Map<string, FichaLote>()
  const resolverSub = (areaDrive: AreaDrive, nombre: string): { id: string; referida: boolean } => {
    const k = clave(nombre)
    const otra: AreaDrive = areaDrive === 'cocina' ? 'barra' : 'cocina'
    for (const ar of [areaDrive, otra]) {
      const id = alias.get(`${ar}|${k}`)
      if (id) return { id, referida: false }
    }
    const id = `ref:${areaDrive}:${k}`.slice(0, 200)
    if (!referidas.has(id)) {
      referidas.set(id, {
        id_origen: id, area: areaDrive === 'barra' ? 'barra' : 'cocina', tipo: 'preparacion',
        nombre: nombre.trim().slice(0, 120), categoria: null, referida: true, reemplaza: [], carpeta: null, estado_fuente: null,
        alergenos_revisados: false,
        cabecera: { rinde_cantidad: null, rinde_unidad: null, porcion_texto: null, presentacion: null, decoracion: null,
                    notas: null, pasos: [], pcc: [], alergenos: null },
        lineas: [], dudas: [], estado: 'por_completar',
      })
    }
    return { id, referida: true }
  }

  for (const t of trabajos) {
    const l = t.leida!, f = t.lote
    // Líneas de la ficha
    for (const li of l.lineas) {
      const linea: LineaLote = { orden: f.lineas.length, texto: li.texto.slice(0, 200), insumo: null, sub: null,
                                 cantidad: null, unidad: normalizarUnidad(li.unidadTexto), valida: true, fuente: 'ficha' }
      f.lineas.push(linea)
      resolverLineaFicha(t, linea, li.catalogo, li.cantidadCruda, li.unidadTexto)
    }
    // Rinde
    const rc = cantidad(l.rindeCantidadCruda), ru = normalizarUnidad(l.rindeUnidadTexto)
    const ruCostea = ru != null && baseDe(ru) != null
    if (rc != null && ruCostea) { f.cabecera.rinde_cantidad = rc; f.cabecera.rinde_unidad = ru }
    if (f.tipo === 'preparacion' ? !(rc != null && ruCostea) : (l.rindeUnidadTexto != null && !ruCostea)) {
      f.dudas.push({ tipo: 'rinde_dudoso', detalle: `rinde «${texto(l.rindeCantidadCruda) ?? ''} ${l.rindeUnidadTexto ?? ''}»` })
    }
    // Alérgenos: solo con «revisados = Sí»; si no, por confirmar (D7).
    if (f.alergenos_revisados) {
      const al = leerAlergenos(l.alergenosTexto)
      f.cabecera.alergenos = al.lista
      for (const d of al.desconocidos) f.dudas.push({ tipo: 'alergeno_desconocido', detalle: `alérgeno «${d}»` })
    }
  }

  // Cócteles: el recetario manda cuando difiere (solo tragos de barra).
  if (e.cocteles?.length) {
    const porNombre = new Map<string, CoctelLeido | null>()
    for (const c of e.cocteles) {
      const k = clave(c.nombre)
      porNombre.set(k, porNombre.has(k) ? null : c)
    }
    for (const t of trabajos) {
      if (t.areaDrive !== 'barra' || clave(t.tipoFuente) !== 'trago') continue
      const c = porNombre.get(clave(t.lote.nombre)) ?? porNombre.get(clave(t.titulo))
      if (c) aplicarCoctel(t, c)
    }
  }

  function resolverLineaFicha(t: Trabajo, linea: LineaLote, catalogo: string | null, cantCruda: unknown, unidadTexto: string | null) {
    const f = t.lote
    const duda = (tipo: Duda['tipo'], detalle: string, invalida = true) => {
      f.dudas.push({ tipo, linea: linea.orden, detalle })
      if (invalida) linea.valida = false
    }
    if (linea.unidad === 'a_gusto') linea.cantidad = null
    else linea.cantidad = cantidad(cantCruda)
    if (linea.unidad == null) duda('unidad_desconocida', `unidad «${unidadTexto ?? ''}» fuera de la tabla`)
    else if (linea.unidad !== 'a_gusto' && linea.cantidad == null) duda('cantidad_invalida', 'cantidad vacía, cero o no numérica')

    const m = catalogo ? PREFIJO_SUB.exec(catalogo) : null
    if (m) {
      const r = resolverSub(t.areaDrive, m[2])
      linea.sub = r.id
      if (r.referida) duda('subreceta_sin_ficha', 'sub-receta sin ficha: entra vacía «por completar»', false)
      else if (porId.get(r.id)?.lote.tipo !== 'preparacion') duda('subreceta_no_preparacion', 'la línea apunta a un plato, no a una preparación')
      return
    }
    if (!catalogo) { duda('insumo_fuera_glosario', 'línea sin insumo del catálogo'); return }
    const ins = glos.get(clave(catalogo))
    if (!ins) { duda('insumo_fuera_glosario', 'el insumo no está en el glosario'); return }
    linea.insumo = ins.nombre
    const b = linea.unidad ? baseDe(linea.unidad) : null
    if (b && b !== ins.unidad_base) duda('unidad_incompatible', `línea en ${linea.unidad}, insumo en ${ins.unidad_base}`)
  }

  function aplicarCoctel(t: Trabajo, c: CoctelLeido) {
    const f = t.lote
    const usadas = new Set<number>()
    for (const ing of c.ingredientes) {
      const kIng = claveIngrediente(ing.ingrediente)
      const esGusto = ['al gusto', 'a gusto'].includes(clave(ing.cantidadCruda))
      const unidad: UnidadReceta | null = esGusto ? 'a_gusto' : normalizarUnidad(ing.unidadTexto)
      const cant = esGusto ? null : cantidad(ing.cantidadCruda)
      const linea = f.lineas.find(x => !usadas.has(x.orden) && x.fuente === 'ficha' &&
        (parecido(kIng, claveIngrediente(x.texto)) || parecido(kIng, clave(x.insumo)) ||
         (x.sub != null && parecido(kIng, claveIngrediente(porId.get(x.sub)?.lote.nombre ?? x.sub.split(':').pop() ?? '')))))
      if (linea) {
        usadas.add(linea.orden)
        const base = linea.unidad ? baseDe(linea.unidad) : null
        const enFicha = base && linea.cantidad != null ? aBase(linea.cantidad, linea.unidad, base) : null
        const enRec = base ? aBase(cant, unidad, base) : null
        const igual = enFicha?.ok && enRec?.ok && Math.abs(enFicha.cantidad - enRec.cantidad) < 1e-9
        if (igual || (unidad === 'a_gusto' && linea.unidad === 'a_gusto')) continue
        // Difieren: manda el recetario (aunque su dato sea dudoso: entonces la línea queda dudosa, no se elige la ficha).
        linea.fuente = 'recetario_cocteles'
        linea.unidad = unidad
        linea.cantidad = cant
        linea.valida = true
        f.dudas = f.dudas.filter(d => d.linea !== linea.orden)
        if (unidad == null) { f.dudas.push({ tipo: 'unidad_desconocida', linea: linea.orden, detalle: 'recetario de cócteles' }); linea.valida = false }
        else if (unidad !== 'a_gusto' && cant == null) { f.dudas.push({ tipo: 'cantidad_invalida', linea: linea.orden, detalle: 'recetario de cócteles' }); linea.valida = false }
        if (linea.insumo) {
          const ins = glos.get(clave(linea.insumo))!
          const b = unidad ? baseDe(unidad) : null
          if (b && b !== ins.unidad_base) { f.dudas.push({ tipo: 'unidad_incompatible', linea: linea.orden, detalle: 'recetario de cócteles' }); linea.valida = false }
        } else if (linea.sub) {
          const r = porId.get(linea.sub)
          if (!r) f.dudas.push({ tipo: 'subreceta_sin_ficha', linea: linea.orden, detalle: 'sub-receta sin ficha: entra vacía «por completar»' })
          else if (r.lote.tipo !== 'preparacion') { f.dudas.push({ tipo: 'subreceta_no_preparacion', linea: linea.orden, detalle: 'recetario de cócteles' }); linea.valida = false }
        } else linea.valida = false
        continue
      }
      // Ingrediente del recetario que la ficha no tiene: entra, resuelto contra el glosario o una ficha, o dudoso.
      const nueva: LineaLote = { orden: f.lineas.length, texto: ing.ingrediente.slice(0, 200), insumo: null, sub: null,
                                 cantidad: null, unidad, valida: true, fuente: 'recetario_cocteles' }
      f.lineas.push(nueva)
      usadas.add(nueva.orden)
      const ins = glos.get(kIng)
      const idSub = alias.get(`barra|${kIng}`) ?? alias.get(`cocina|${kIng}`)
      const catalogo = ins ? ins.nombre : idSub ? `SUB · ${porId.get(idSub)!.lote.nombre}` : null
      resolverLineaFicha(t, nueva, catalogo, esGusto ? null : ing.cantidadCruda, ing.unidadTexto)
      if (catalogo == null) {
        const d = f.dudas[f.dudas.length - 1]
        if (d?.linea === nueva.orden && d.tipo === 'insumo_fuera_glosario') d.detalle = 'recetario de cócteles: el insumo no está en el glosario'
      }
    }
  }

  // Ciclos y profundidad sobre las líneas válidas de sub-receta.
  const hijos = (id: string) => (porId.get(id)?.lote.lineas ?? []).filter(x => x.valida && x.sub).map(x => x.sub!)
  const enCiclo = new Set<string>()
  const estado = new Map<string, 1 | 2>()
  const pila: string[] = []
  const visitar = (id: string) => {
    estado.set(id, 1); pila.push(id)
    for (const h of hijos(id)) {
      if (estado.get(h) === 1) for (const n of pila.slice(pila.indexOf(h))) enCiclo.add(n)
      else if (!estado.has(h)) visitar(h)
    }
    pila.pop(); estado.set(id, 2)
  }
  for (const t of trabajos) if (!estado.has(t.lote.id_origen)) visitar(t.lote.id_origen)
  for (const id of enCiclo) {
    const f = porId.get(id)!.lote
    for (const x of f.lineas) {
      if (x.valida && x.sub && enCiclo.has(x.sub)) { x.valida = false; f.dudas.push({ tipo: 'ciclo', linea: x.orden, detalle: 'sub-receta en ciclo' }) }
    }
  }
  const profundidad = (id: string, vistos: Set<string>): number => {
    let max = 0
    for (const h of hijos(id)) if (!vistos.has(h)) max = Math.max(max, 1 + profundidad(h, new Set([...vistos, h])))
    return max
  }
  for (const t of trabajos) {
    if (profundidad(t.lote.id_origen, new Set([t.lote.id_origen])) > PROFUNDIDAD_MAX) {
      t.lote.dudas.push({ tipo: 'profundidad', detalle: `más de ${PROFUNDIDAD_MAX} niveles de sub-receta` })
    }
  }

  // Estado: completa solo si todo cierra, incluidas sus sub-recetas (punto fijo).
  for (const t of trabajos) {
    const f = t.lote
    if (!f.lineas.some(x => x.valida)) f.dudas.push({ tipo: 'sin_ingredientes', detalle: 'ninguna línea válida' })
    f.estado = f.carpeta === 'completas' && clave(f.estado_fuente) === 'completa' && f.alergenos_revisados && f.dudas.length === 0
      ? 'completa' : 'por_completar'
  }
  for (let cambio = true; cambio;) {
    cambio = false
    for (const t of trabajos) {
      if (t.lote.estado !== 'completa') continue
      const subs = t.lote.lineas.filter(x => x.sub).map(x => x.sub!)
      if (subs.some(s => porId.get(s)?.lote.estado !== 'completa')) { t.lote.estado = 'por_completar'; cambio = true }
    }
  }
  for (const t of trabajos) t.lote.dudas.sort((a, b) => (a.linea ?? -1) - (b.linea ?? -1) || (a.tipo < b.tipo ? -1 : a.tipo > b.tipo ? 1 : 0))

  const fichas = [...trabajos.map(t => t.lote), ...[...referidas.values()].sort((a, b) => (a.id_origen < b.id_origen ? -1 : 1))]
  return {
    formato: 'satori-fichas-2027/v1',
    glosario: [...e.glosario.insumos].sort((a, b) => (clave(a.nombre) < clave(b.nombre) ? -1 : 1)),
    fichas,
    dudas_glosario: e.glosario.dudas,
    conteo: { archivos: e.fichas.length, tablero: e.tableroFichas ? contarFichasTablero(e.tableroFichas) : null,
              fichas: trabajos.length, referidas: referidas.size },
  }
}

export interface ResumenLote {
  archivos: number
  tablero: number | null
  completas: number
  por_completar: number
  dudosas: number
  referidas: number
  lineas: number
  lineas_validas: number
  dudas_por_tipo: Record<string, number>
}

/** Solo CONTEOS (sin nombres): lo que se puede pegar en un PR o un chat. */
export function resumirLote(l: Lote): ResumenLote {
  const reales = l.fichas.filter(f => !f.referida)
  const dudas_por_tipo: Record<string, number> = {}
  for (const f of reales) for (const d of f.dudas) dudas_por_tipo[d.tipo] = (dudas_por_tipo[d.tipo] ?? 0) + 1
  for (const d of l.dudas_glosario) dudas_por_tipo[d.tipo] = (dudas_por_tipo[d.tipo] ?? 0) + 1
  const lineas = reales.flatMap(f => f.lineas)
  return {
    archivos: l.conteo.archivos,
    tablero: l.conteo.tablero,
    completas: reales.filter(f => f.estado === 'completa').length,
    por_completar: reales.filter(f => f.estado === 'por_completar' && f.dudas.length === 0).length,
    dudosas: reales.filter(f => f.dudas.length > 0).length,
    referidas: l.fichas.filter(f => f.referida).length,
    lineas: lineas.length,
    lineas_validas: lineas.filter(x => x.valida).length,
    dudas_por_tipo,
  }
}
