/**
 * Recetario → «Pendientes» (antes «Salud», PR 7, §2.3): lógica PURA. Lee `inv_recetas_salud` (298) y arma la lista de
 * trabajo, ordenada por la venta que destraba cada grupo. Un grupo en cero no se dibuja; uno que no se pudo leer sí, y dice
 * «sin comprobar»: nunca vale cero. Sin colones: la base manda solo partes de la venta.
 */
import { arr, num, o, str } from '../venta/ventaLogica'

export interface ItemSinDecidir { codigo: string; nombre: string | null; pct: number; vendidos: number }
export interface Renglon { clave: string; nombre: string; detalle: string | null; frena: number | null; producto: string | null }
export type ClaveGrupo = 'sin_decidir' | 'ingredientes' | 'con_el_jefe' | 'para_publicar' | 'datos' | 'aprovechamiento' | 'cambio_de_nombre'
export interface Grupo {
  clave: ClaveGrupo
  titulo: string
  /** null = no se pudo leer: se dice «sin comprobar», no cuenta como cero. */
  cuantos: number | null
  /** Parte de la venta que frena; null si la base no la da (no se inventa un cero). */
  frena: number | null
  /** La base mide su venta. En falso, que no haya `frena` es lo normal y no se dice nada. */
  mide: boolean
  /** Vista que lo resuelve (`?vista=`); null = se abre acá mismo. */
  vista: string | null
  renglones: Renglon[]
}
export interface Salud {
  local: string; dias: number; desde: string; hasta: string; vendidos: number
  conDecision: number; conFicha: number; conCosto: number; meta: number
  sinDecidir: ItemSinDecidir[]; sinDecidirTotal: number
  grupos: Grupo[]
}

const FALTA: Record<string, string> = {
  producto_sin_contenido: 'falta cuánto trae',
  producto_inactivo: 'el producto está inactivo: hay que confirmar el ingrediente con otro',
  falta_conversion: 'falta la conversión entre medidas',
  cambio_de_medida: 'cambió la medida desde que se confirmó: hay que confirmarlo de nuevo',
  producto_sin_costo: 'nunca se compró: espera la factura o un costo a mano (Inventario → Líneas y costos)',
  preparacion_sin_rinde: 'la preparación no dice cuánto rinde: se corrige en su ficha',
}
const AREA: Record<string, string> = { cocina: 'Cocina', sushi: 'Sushi', barra: 'Barra' }

/** Cada renglón dice qué hay que hacer. */
export const TITULO: Readonly<Record<ClaveGrupo, string>> = {
  sin_decidir: 'Confirmar qué receta es cada cosa que se vende', ingredientes: 'Confirmar con qué producto se hace cada ingrediente',
  con_el_jefe: 'Recetas que esperan al jefe', para_publicar: 'Publicar las recetas', datos: 'Completar los datos que faltan para el costo',
  aprovechamiento: 'Revisar cuánto se aprovecha', cambio_de_nombre: 'Mirar lo que cambió de nombre en el PoS',
}

export function parsearSalud(d: unknown): Salud | null {
  const r = o(d), m = o(r.metrica), g = o(r.grupos), sd = o(g.sin_decidir)
  const e1 = num(m.con_decision), e2 = num(m.con_ficha_publicada), e3 = num(m.con_costo_confiable)
  if (!str(r.local) || !str(r.desde) || !str(r.hasta) || e1 === null || e2 === null || e3 === null || num(sd.codigos) === null) return null
  const items = (x: unknown) => arr(o(x).items).map(o)
  const ing = o(g.ingredientes_sin_producto), jefe = o(g.fichas_con_el_jefe), pub = o(g.fichas_para_publicar)
  const datos = o(g.datos_que_faltan), apr = o(g.aprovechamiento_sin_revisar)
  const cambio = arr(g.cambio_de_nombre).map(o)
  const n = (x: unknown) => num(x) ?? 0
  const cambioLeido = Array.isArray(g.cambio_de_nombre)
  const grupos: Grupo[] = [
    { clave: 'sin_decidir', titulo: TITULO.sin_decidir, cuantos: num(sd.codigos), frena: num(sd.frena), mide: true, vista: 'venta', renglones: [] },
    { clave: 'ingredientes', titulo: TITULO.ingredientes, cuantos: num(ing.cuantos), frena: num(ing.frena), mide: true, vista: 'ingredientes',
      renglones: items(ing).map(x => ({ clave: String(x.insumo_id), nombre: str(x.nombre) ?? '(sin nombre)', detalle: null, frena: num(x.frena), producto: null })) },
    { clave: 'con_el_jefe', titulo: TITULO.con_el_jefe, cuantos: num(jefe.cuantas), frena: num(jefe.frena), mide: true, vista: null,
      renglones: items(jefe).map(x => ({ clave: String(x.receta_id), nombre: str(x.nombre) ?? '(sin nombre)',
        detalle: [AREA[String(x.area)], x.tipo === 'preparacion' ? 'preparación' : null].filter(Boolean).join(' · ') || null, frena: num(x.frena), producto: null })) },
    { clave: 'para_publicar', titulo: TITULO.para_publicar, cuantos: num(pub.cuantas), frena: num(pub.frena), mide: true, vista: 'publicar', renglones: [] },
    { clave: 'datos', titulo: TITULO.datos, cuantos: num(datos.cuantos), frena: num(datos.frena), mide: true, vista: null,
      renglones: items(datos).map(x => ({ clave: `${String(x.tipo)}:${String(x.clave)}`, nombre: str(x.nombre) ?? '(sin nombre)',
        detalle: `${str(x.insumo) ? `para «${String(x.insumo)}»: ` : ''}${FALTA[String(x.tipo)] ?? 'falta un dato'}`, frena: num(x.frena),
        producto: x.tipo === 'producto_sin_contenido' ? str(x.producto_id) : null })) },
    { clave: 'aprovechamiento', titulo: TITULO.aprovechamiento, cuantos: num(apr.cuantos), frena: null, mide: false, vista: 'ingredientes',
      renglones: items(apr).map(x => ({ clave: String(x.insumo_id), nombre: str(x.nombre) ?? '(sin nombre)', detalle: null, frena: num(x.pct_venta), producto: null })) },
    { clave: 'cambio_de_nombre', titulo: TITULO.cambio_de_nombre, cuantos: cambioLeido ? cambio.length : null, frena: null, mide: false, vista: 'venta',
      renglones: [] },
  ]
  return {
    local: String(r.local), dias: n(r.dias), desde: String(r.desde), hasta: String(r.hasta), vendidos: n(r.codigos_vendidos),
    conDecision: e1, conFicha: e2, conCosto: e3, meta: num(m.meta) ?? 0.8,
    sinDecidir: arr(sd.items).map(o).filter(x => str(x.codigo)).map(x => ({ codigo: String(x.codigo), nombre: str(x.nombre), pct: n(x.pct), vendidos: n(x.vendidos) })),
    sinDecidirTotal: n(sd.codigos),
    grupos: ordenar(grupos),
  }
}

/** Primero lo que más venta destraba; después lo que no se pudo leer (puede ser mucho) y al final lo que no tiene esa medida. */
const peso = (g: Grupo) => g.frena ?? (g.mide || g.cuantos === null ? -1 : -2)
/** Fuera los que están en cero de verdad; lo que no se pudo leer se queda. */
export const ordenar = (gs: readonly Grupo[]): Grupo[] =>
  gs.filter(g => g.cuantos !== 0).map((g, i) => ({ g, i })).sort((a, b) => peso(b.g) - peso(a.g) || a.i - b.i).map(x => x.g)

/** Cuando no se pudo leer nada: lo que se puede abrir igual, sin comprobar. */
export const SIN_LEER: readonly Grupo[] = ([['sin_decidir', 'venta'], ['para_publicar', 'publicar']] as const)
  .map(([clave, vista]) => ({ clave, titulo: TITULO[clave], cuantos: null, frena: null, mide: true, vista, renglones: [] }))

/** «Seguir con lo que más destraba»: el primero que gerencia puede trabajar desde acá (su vista existe o se abre en el
 *  lugar). Lo que espera al jefe se ve en su grupo, pero no hay nada que tocar: no se manda a nadie ahí. Publicar, al
 *  encargado tampoco: lo mira, pero lo hacen el dueño y el contador. */
export const elQueMasDestraba = (s: Salud, vistas: readonly string[], rol: string): Grupo | null =>
  s.grupos.find(g => g.clave !== 'con_el_jefe' && !(g.clave === 'para_publicar' && !puedePublicar(rol)) && (g.frena ?? 0) > 0 && (g.vista === null || vistas.includes(g.vista))) ?? null

export const puedePublicar = (rol: string) => rol === 'owner' || rol === 'contador'
