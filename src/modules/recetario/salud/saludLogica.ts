/**
 * Recetario → «Salud» (PR 7, §2.3): lógica PURA. Lee `inv_recetas_salud` (298) y arma la lista de trabajo, ordenada por la
 * venta que destraba cada grupo. Un grupo en cero no se dibuja. Sin colones: la base manda solo partes de la venta.
 */
import { arr, num, o, str } from '../venta/ventaLogica'

export interface ItemSinDecidir { codigo: string; nombre: string | null; pct: number; vendidos: number }
export interface Renglon { clave: string; nombre: string; detalle: string | null; frena: number | null; producto: string | null }
export type ClaveGrupo = 'sin_decidir' | 'ingredientes' | 'con_el_jefe' | 'para_publicar' | 'datos' | 'aprovechamiento' | 'cambio_de_nombre'
export interface Grupo {
  clave: ClaveGrupo
  titulo: string
  cuantos: number
  /** Parte de la venta que frena; null si la base no la da (no se inventa un cero). */
  frena: number | null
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
  producto_inactivo: 'el producto está inactivo: hay que ligar el ingrediente a otro',
  falta_conversion: 'falta la conversión entre medidas',
  cambio_de_medida: 'cambió la medida desde que se ligó: hay que ligarlo de nuevo',
  producto_sin_costo: 'nunca se compró: espera la factura o un costo a mano (Inventario → Líneas y costos)',
  plato_de_baja: 'está dado de baja o sacado de uso, y otro plato lo lleva: volver a usarlo o sacarlo del combo',
  // 321: lo mismo que «Costos» no da por confiable
  ciclo: 'se lleva a sí misma: hay que corregir la ficha',
  muchos_niveles: 'queda a más de 4 fichas de distancia: hay que corregir la ficha',
  duda_del_jefe: 'quedó una duda del jefe sin cerrar: se cierra en «💰 Costos»',
  linea_sin_cargar: 'una línea de Drive no entró a la ficha: se cierra en «💰 Costos»',
  nada_se_costea: 'nada de lo que lleva tiene una cantidad que se pueda costear',
  sin_porciones: 'no dice cuántas porciones salen',
  preparacion_sin_rinde: 'no dice cuánto rinde (un plato, en porciones): se corrige en su ficha',
}
const AREA: Record<string, string> = { cocina: 'Cocina', sushi: 'Sushi', barra: 'Barra' }

export function parsearSalud(d: unknown): Salud | null {
  const r = o(d), m = o(r.metrica), g = o(r.grupos), sd = o(g.sin_decidir)
  const e1 = num(m.con_decision), e2 = num(m.con_ficha_publicada), e3 = num(m.con_costo_confiable)
  if (!str(r.local) || !str(r.desde) || !str(r.hasta) || e1 === null || e2 === null || e3 === null || num(sd.codigos) === null) return null
  const items = (x: unknown) => arr(o(x).items).map(o)
  const ing = o(g.ingredientes_sin_producto), jefe = o(g.fichas_con_el_jefe), pub = o(g.fichas_para_publicar)
  const datos = o(g.datos_que_faltan), apr = o(g.aprovechamiento_sin_revisar)
  const cambio = arr(g.cambio_de_nombre).map(o)
  const n = (x: unknown) => num(x) ?? 0
  const grupos: Grupo[] = [
    { clave: 'sin_decidir', titulo: 'Lo que se vende, sin decidir', cuantos: n(sd.codigos), frena: num(sd.frena), vista: 'venta', renglones: [] },
    { clave: 'ingredientes', titulo: 'Ingredientes sin producto', cuantos: n(ing.cuantos), frena: num(ing.frena), vista: 'ingredientes',
      renglones: items(ing).map(x => ({ clave: String(x.insumo_id), nombre: str(x.nombre) ?? '(sin nombre)', detalle: null, frena: num(x.frena), producto: null })) },
    { clave: 'con_el_jefe', titulo: 'Fichas que esperan al jefe', cuantos: n(jefe.cuantas), frena: num(jefe.frena), vista: null,
      renglones: items(jefe).map(x => ({ clave: String(x.receta_id), nombre: str(x.nombre) ?? '(sin nombre)',
        detalle: [AREA[String(x.area)], x.tipo === 'preparacion' ? 'preparación' : null].filter(Boolean).join(' · ') || null, frena: num(x.frena), producto: null })) },
    { clave: 'para_publicar', titulo: 'Fichas para publicar', cuantos: n(pub.cuantas), frena: num(pub.frena), vista: 'publicar', renglones: [] },
    { clave: 'datos', titulo: 'Datos que faltan para costear', cuantos: n(datos.cuantos), frena: num(datos.frena), vista: null,
      renglones: items(datos).map(x => ({ clave: `${String(x.tipo)}:${String(x.clave)}`, nombre: str(x.nombre) ?? '(sin nombre)',
        detalle: `${str(x.insumo) ? `para «${String(x.insumo)}»: ` : ''}${FALTA[String(x.tipo)] ?? 'falta un dato'}`, frena: num(x.frena),
        producto: x.tipo === 'producto_sin_contenido' ? str(x.producto_id) : null })) },
    { clave: 'aprovechamiento', titulo: 'Cuánto se aprovecha, sin revisar', cuantos: n(apr.cuantos), frena: null, vista: 'ingredientes',
      renglones: items(apr).map(x => ({ clave: String(x.insumo_id), nombre: str(x.nombre) ?? '(sin nombre)', detalle: null, frena: num(x.pct_venta), producto: null })) },
    { clave: 'cambio_de_nombre', titulo: 'Códigos que cambiaron de nombre en el PoS', cuantos: cambio.length, frena: null, vista: 'venta',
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

/** Fuera los vacíos; primero lo que más venta destraba y al final lo que no tiene esa medida. */
export const ordenar = (gs: readonly Grupo[]): Grupo[] =>
  gs.filter(g => g.cuantos > 0).map((g, i) => ({ g, i })).sort((a, b) => (b.g.frena ?? -1) - (a.g.frena ?? -1) || a.i - b.i).map(x => x.g)

/** «Seguir con lo que más destraba»: el primero que gerencia puede trabajar desde acá (su vista existe o se abre en el
 *  lugar). Lo que espera al jefe se ve en su grupo, pero no hay nada que tocar: no se manda a nadie ahí. */
export const elQueMasDestraba = (s: Salud, vistas: readonly string[]): Grupo | null =>
  s.grupos.find(g => g.clave !== 'con_el_jefe' && (g.frena ?? 0) > 0 && (g.vista === null || vistas.includes(g.vista))) ?? null
