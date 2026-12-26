// Navegación de Ventas. Ventas v2 · 3.5.1 (SPEC-ventas-v2 §12.4): el menú pasó a entradas —Resumen ·
// Productos · Equipo · Tiempos · En vivo · Ajustes— y las vistas viejas, SIN TOCARLAS, a sub-vistas de su
// entrada nueva (mapa de §12.2).
//
// 3.5.2 (§12.4): se suma «Regalías» (D11 = A) y se RETIRAN «Hoy», «Ventas» e «Histórico» (D15): lo suyo
// quedó en «Resumen» (período «Ayer», «Mes» o «Rango» de la barra) y en «Regalías». «Análisis» queda solo
// con «Año vs Año» y pasa al lado de «Calendario», en «Tiempos» (su destino de la 3.5.3), así «Resumen» no
// lleva sub-pestañas. Los roles de cada vista que queda son los mismos de antes.
//
// 3.5.3 (§12.4): se RETIRAN «Calendario» y «Análisis» (ya solo «Año vs Año»). Lo suyo quedó en «Tiempos»
// («Meses y temporadas», «Calendario», «Día de semana») y en «Resumen» («Detalle por día»). «Tiempos» queda sin
// sub-pestañas. Sus enlaces abren «Tiempos» con el período que las reemplaza.
//
// 3.5.4 (§12.4, §5.3): «Saloneros» y «Evaluación» se RETIRAN y se juntan en «Equipo» (vista `equipo`, con la barra
// global). «Cajeros» pasa a llamarse «Cajas y canales». Sub-vistas de «Equipo»: Equipo · Por línea · ICP · Cajas y
// canales · Competencias. Decisión del dueño (D18, corregida el 23-nov 22:35 CR): el CONTADOR ve «Equipo» COMPLETO, igual
// que gerencia (ranking, columnas de evaluación, ICP por salonero y ficha de 12 semanas), porque funciona casi como
// gerente general y analiza los datos para decidir (`veDetalleEquipo`). Ampliada el 23-nov ~23:50 CR: también ve
// «Por línea» completa y «Competencias» SOLO PARA MIRAR (sin «+ Nueva» ni «×»; `saveComp`/`deleteComp` rechazan su rol).
// Fuera de la entrada «Equipo» sus permisos no cambian.
//
// Rediseño de usabilidad (dic-2026, PR 3): un solo nivel. «En vivo» pasa al segundo lugar (decisión del dueño, 25-dic) y las
// sub-vistas dejan de ser sub-pestañas: la primera de cada entrada es la pantalla de la pestaña y las demás son secciones
// que se abren con un toque (`seccionesDe`). Ni los nombres, ni los roles, ni las direcciones cambian.
//
// La dirección es `/ventas?tab=<entrada>&v=<sub-vista>` (sin `v`, la primera sub-vista que el rol ve).
// Los `?tab=<vista vieja>` siguen abriendo algo con sentido: se reemplaza la dirección por la nueva.
// «Paridad» y «Cargar XLS» se retiraron el 16-nov: su `?tab=` viejo abre «Resumen».

import { todayCR } from '../../shared/utils'
import { sumarDias, type TipoPeriodoV2 } from './periodos'
export { puedeEditarCompetencias, ROLES_EDITAN_COMPETENCIAS } from '../../shared/permisosCompetencias'

export type Tab =
  | 'envivo' | 'equipo' | 'salolineas' | 'icp'
  | 'cajeros' | 'metas'
  | 'competencias' | 'config' | 'resumen' | 'tiempos' | 'internas' | 'regalias' | 'productos'

export interface TabDef { id: Tab; label: string; roles: string[] }

/**
 * Las vistas y quién ve cada una: los MISMOS roles de antes de la 3.5 (SPEC §6). «Regalías» la ven los
 * tres (el contador, completa: D7). El orden no decide la pestaña de arranque (es «Resumen»).
 */
export const TABS: TabDef[] = [
  { id: 'envivo',       label: 'En vivo',           roles: ['owner','manager','contador'] },
  // Ventas v2 · 3.5.4 (SPEC §5.3): junta «Saloneros» y «Evaluación». El contador la ve completa, con el detalle
  // (evaluación, ICP y ficha), igual que owner y manager (D18, dueño 23-nov 22:35 CR; `veDetalleEquipo`).
  { id: 'equipo',       label: 'Equipo',            roles: ['owner','manager','contador'] },
  // D18 ampliada (dueño 23-nov ~23:50 CR): el contador ve «Por línea» completa y «Competencias» solo para mirar
  // (crear y dar de baja: `puedeEditarCompetencias`, owner y manager).
  { id: 'salolineas',   label: 'Por línea',         roles: ['owner','manager','contador'] },
  { id: 'icp',          label: 'ICP',               roles: ['owner','manager','contador'] },
  { id: 'cajeros',      label: 'Cajas y canales',   roles: ['owner','manager','contador'] },
  // Ventas v2 · 3.2 (SPEC-ventas-v2 §5.2): «Productos» definitiva, sobre el catálogo por código (mig 198). Los tres
  // roles ven el mix (§6); la ingeniería de menú adentro, solo owner y manager (`ROLES_INGENIERIA`).
  // «Mix» e «Ing. Menú» viejos se retiraron en el PR 9 del rediseño (dueño, 25-dic): `RETIRADAS`.
  { id: 'productos',    label: 'Productos',         roles: ['owner','manager','contador'] },
  { id: 'metas',        label: 'Metas',             roles: ['owner','manager','contador'] },
  { id: 'competencias', label: 'Competencias',      roles: ['owner','manager','contador'] },
  // Ventas v2 · 3.1b (SPEC-3.1-catalogo §1.3, D-5 = B): «Ajustes → Productos» pasa a ser «Catálogo», mismos roles. El
  // contador no la ve (D-7). Su `?tab=config` y su `v=productos` de antes siguen abriéndola (`ALIAS_V`).
  { id: 'config',       label: 'Catálogo',          roles: ['owner','manager'] },
  // Ventas v2 · fase 2.1 (SPEC-ventas-v2 §5.1).
  { id: 'resumen',      label: 'Resumen',           roles: ['owner','manager','contador'] },
  // Ventas v2 · fase 2.3 (SPEC-ventas-v2 §5.4).
  { id: 'tiempos',      label: 'Tiempos',           roles: ['owner','manager','contador'] },
  // Ventas v2 · 3.5.2 (D11 = A; el contador la ve completa, D7).
  { id: 'regalias',     label: 'Regalías',          roles: ['owner','manager','contador'] },
  // Ajustes → «Mesas internas» (mig 193; decisión del dueño 18-nov). Edita solo el owner.
  { id: 'internas',     label: 'Mesas internas',    roles: ['owner','manager'] },
]

/** 3.5.1: arranque en «Resumen» para los tres roles (SPEC §12.1; el período «Ayer» lo pone la barra). */
export const TAB_POR_DEFECTO: Tab = 'resumen'

export type EntradaId = 'resumen' | 'productos' | 'equipo' | 'tiempos' | 'regalias' | 'envivo' | 'ajustes'

export interface Entrada { id: EntradaId; label: string; vistas: Tab[] }

/**
 * Las entradas del menú de Ventas (SPEC §12.1), en orden, con sus sub-vistas en orden. La primera
 * sub-vista de cada entrada es la que abre la entrada (si el rol no la ve, la primera que ve); las demás, sus secciones.
 */
export const ENTRADAS: Entrada[] = [
  { id: 'resumen',   label: 'Resumen',   vistas: ['resumen'] },
  { id: 'envivo',    label: 'En vivo',   vistas: ['envivo'] },
  { id: 'productos', label: 'Productos', vistas: ['productos'] },
  { id: 'equipo',    label: 'Equipo',    vistas: ['equipo', 'salolineas', 'icp', 'cajeros', 'competencias'] },
  { id: 'tiempos',   label: 'Tiempos',   vistas: ['tiempos'] },
  { id: 'regalias',  label: 'Regalías',  vistas: ['regalias'] },
  { id: 'ajustes',   label: 'Ajustes',   vistas: ['metas', 'config', 'internas'] },
]

/**
 * El `v` de cada sub-vista en la dirección (SPEC §12.2, columna de la derecha: `menu`, `productos`,
 * `internas`, `lineas`, `icp`, `cajas`, `competencias`; el resto, su id de siempre). La primera
 * sub-vista de cada entrada se escribe sin `v`.
 */
export const CLAVE_V: Record<Tab, string> = {
  resumen: 'resumen',
  productos: 'productos',
  equipo: 'equipo', salolineas: 'lineas', icp: 'icp', cajeros: 'cajas',
  competencias: 'competencias',
  tiempos: 'tiempos',
  regalias: 'regalias',
  envivo: 'envivo',
  metas: 'metas', config: 'catalogo', internas: 'internas',
}

/**
 * `v` viejos que siguen abriendo su vista (3.1b): «Ajustes → Productos» (`v=productos`) es hoy «Catálogo». La dirección
 * se reemplaza por la nueva, respetando el rol.
 */
export const ALIAS_V: Readonly<Partial<Record<EntradaId, Readonly<Record<string, Tab>>>>> = {
  ajustes: { productos: 'config' },
}

/** Las que, al llegar por un enlace viejo, lo avisan. */
export type AvisoRetiro = 'mix' | 'menu'

/** Las vistas retiradas (su `?tab=` de antes y su `v` mientras convivieron). «Ing. Menú» era `?tab=menueng` y `v=menu`. */
export type Retirada = 'hoy' | 'ventas' | 'historico' | 'analisis' | 'calendario' | 'saloneros' | 'evaluacion' | 'mix' | 'menueng' | 'menu'

/**
 * Las vistas RETIRADAS y a dónde lleva su enlace viejo: la pestaña nueva con el período de la barra que la
 * reemplaza, el mismo con que abría la vista vieja (SPEC §12.2). Vale para el `?tab=` de antes de la 3.5 y
 * para las direcciones de sub-vista que tuvieron mientras convivieron (`desde`: `?tab=<entrada>&v=<vista>`).
 *   · 3.5.2 (D15): «Hoy» abría el último día cerrado → «Resumen», «Ayer».
 *   · 3.5.2: «Ventas» abría el mes en curso → «Resumen», «Mes» a la fecha (`mesALaFecha`; `mes` sin día es el
 *     último cerrado).
 *   · 3.5.2: «Histórico» abría los últimos 30 días → «Resumen», «Rango» con los 30 días que terminan ayer.
 *   · 3.5.3: «Análisis» (solo «Año vs Año») abría el año en curso a la fecha → «Tiempos», «Año a la fecha»
 *     (ahí está «Meses y temporadas»). Su `v` vivió en «Resumen» (3.5.1) y en «Tiempos» (3.5.2).
 *   · 3.5.3: «Calendario» abría con el mes en curso desplegado → «Tiempos», «Mes» a la fecha (el período con que
 *     abre «Tiempos»; `mes` sin día sería el último cerrado, como en «Ventas»).
 *   · 3.5.4: «Saloneros» abría el último día → «Equipo», «Ayer» (el «Ranking del día»).
 *   · 3.5.4: «Evaluación» abría los últimos 30 días → «Equipo», «Rango» con los 30 días que terminan ayer.
 *   · PR 9 del rediseño (dueño, 25-dic): «Mix» e «Ing. Menú» abrían el mes en curso → «Productos», «Mes» a la fecha. Vivían
 *     adentro de «Productos»: si la dirección ya trae el período de arriba, se respeta. Llegan con un aviso corto (`aviso`).
 */
export const RETIRADAS: Readonly<Record<Retirada, { vista: Tab; p: TipoPeriodoV2; ultimosDias?: number; desde: readonly EntradaId[]; aviso?: AvisoRetiro }>> = {
  hoy:        { vista: 'resumen', p: 'ayer',         desde: ['resumen'] },
  ventas:     { vista: 'resumen', p: 'mesALaFecha',  desde: ['resumen'] },
  historico:  { vista: 'resumen', p: 'rango', ultimosDias: 30, desde: ['resumen'] },
  analisis:   { vista: 'tiempos', p: 'anioALaFecha', desde: ['resumen', 'tiempos'] },
  calendario: { vista: 'tiempos', p: 'mesALaFecha',  desde: ['tiempos'] },
  saloneros:  { vista: 'equipo',  p: 'ayer',         desde: ['equipo'] },
  evaluacion: { vista: 'equipo',  p: 'rango', ultimosDias: 30, desde: ['equipo'] },
  mix:        { vista: 'productos', p: 'mesALaFecha', desde: ['productos'], aviso: 'mix' },
  menueng:    { vista: 'productos', p: 'mesALaFecha', desde: ['productos'], aviso: 'menu' },
  menu:       { vista: 'productos', p: 'mesALaFecha', desde: ['productos'], aviso: 'menu' },
}

/**
 * Quién ve el DETALLE de «Equipo» (columnas de evaluación, ICP y ficha del salonero): SPEC §6. D18 (dueño, 23-nov
 * 22:35 CR): también el contador, igual que gerencia.
 */
export const ROLES_DETALLE_EQUIPO: readonly string[] = ['owner', 'manager', 'contador']
export const veDetalleEquipo = (role: string): boolean => ROLES_DETALLE_EQUIPO.includes(role)

const TAB_POR_ID = new Map(TABS.map(t => [t.id, t]))
const ENTRADA_POR_ID = new Map(ENTRADAS.map(e => [e.id as string, e]))
const esRetirada = (s: string | null): s is Retirada =>
  !!s && Object.prototype.hasOwnProperty.call(RETIRADAS, s)

export function vistasVisibles(role: string): TabDef[] {
  return TABS.filter(t => t.roles.includes(role))
}

export function puedeVer(role: string, id: string): id is Tab {
  const t = TAB_POR_ID.get(id as Tab)
  return !!t && t.roles.includes(role)
}

/** La pestaña de arranque: «Resumen» (3.5.1). Si el rol no la ve, la primera que ve. */
export function tabPorDefecto(role: string): Tab {
  if (puedeVer(role, TAB_POR_DEFECTO)) return TAB_POR_DEFECTO
  return vistasVisibles(role)[0]?.id ?? TAB_POR_DEFECTO
}

/** La dirección de una vista: su entrada y, si no es la primera de la entrada, su `v`. */
export interface Direccion { tab: EntradaId; v: string | null }

export function direccionDe(vista: Tab): Direccion {
  const e = entradaDe(vista)
  return { tab: e.id, v: e.vistas[0] === vista ? null : CLAVE_V[vista] }
}

/**
 * La corrección de la dirección. `tab === null` = se limpian `tab` y `v` (abre el arranque). `p`, si
 * viene, es el período de la barra que reemplaza a una vista retirada (y se limpian `d`, `desde`, `hasta`). Con `aviso`, la
 * pantalla nueva lo dice, y el período que ya traía la dirección se respeta.
 */
export interface Correccion { tab: EntradaId | null; v: string | null; p?: TipoPeriodoV2; desde?: string; hasta?: string; aviso?: AvisoRetiro }

/**
 * Qué vista abre una dirección y, si hay que corregirla, la dirección que la reemplaza (sin sumar
 * un paso al «Atrás»).
 *   · `?tab=<entrada>[&v=<clave>]` → esa sub-vista, si el rol la ve.
 *   · `?tab=<vista vieja>` que el rol ve → esa vista; se reemplaza por su dirección nueva.
 *   · `?tab=hoy|ventas|historico|analisis|calendario|saloneros|evaluacion` (o la dirección de sub-vista que
 *     tuvo mientras convivió, `RETIRADAS[x].desde`) → su pestaña nueva con el período que la reemplaza (SPEC §12.2).
 *   · Lo que el rol no ve o no existe (incluidos `paridad` y `xls`) → «Resumen», dirección limpia.
 */
export function resolverDireccion(
  role: string, tab: string | null, v: string | null, hoy: string = todayCR(),
): { vista: Tab; corregir: Correccion | null } {
  const inicio = tabPorDefecto(role)
  const limpiar = { vista: inicio, corregir: { tab: null, v: null } }
  const retirada = (clave: Retirada) => {
    const r = RETIRADAS[clave]
    if (!puedeVer(role, r.vista)) return limpiar
    const corregir: Correccion = { ...direccionDe(r.vista), p: r.p }
    if (r.aviso) corregir.aviso = r.aviso
    if (r.ultimosDias) {
      corregir.hasta = sumarDias(hoy, -1)
      corregir.desde = sumarDias(hoy, -r.ultimosDias)
    }
    return { vista: r.vista, corregir }
  }
  if (!tab) return v ? limpiar : { vista: inicio, corregir: null }
  const entrada = ENTRADA_POR_ID.get(tab)
  if (entrada) {
    if (v === null) {
      const primera = entrada.vistas.find(x => puedeVer(role, x))
      return primera ? { vista: primera, corregir: null } : limpiar
    }
    const vista = entrada.vistas.find(x => CLAVE_V[x] === v)
    if (vista) return puedeVer(role, vista) ? { vista, corregir: null } : limpiar
    const alias = ALIAS_V[entrada.id]?.[v]
    if (alias) return puedeVer(role, alias) ? { vista: alias, corregir: direccionDe(alias) } : limpiar
    if (esRetirada(v) && RETIRADAS[v].desde.includes(entrada.id)) return retirada(v)
    return limpiar
  }
  if (esRetirada(tab)) return retirada(tab)
  if (puedeVer(role, tab)) return { vista: tab, corregir: direccionDe(tab) }
  return limpiar
}

/** La vista que abren unos parámetros de la dirección (lo que usa el menú lateral para marcar). */
export function resolverVista(role: string, sp: URLSearchParams): Tab {
  return resolverDireccion(role, sp.get('tab'), sp.get('v')).vista
}

/** Entradas que el rol ve, cada una solo con sus vistas visibles. */
export function entradasVisibles(role: string): Entrada[] {
  return ENTRADAS
    .map(e => ({ ...e, vistas: e.vistas.filter(v => puedeVer(role, v)) }))
    .filter(e => e.vistas.length > 0)
}

/** El orden de las secciones dentro de su pestaña: lo de todos los días primero (rediseño, dic-2026, PR 3). */
const ORDEN_SECCIONES: readonly Tab[] = ['competencias', 'icp', 'cajeros', 'salolineas', 'config', 'internas']

/** Las secciones de una entrada ya filtrada por rol (`entradasVisibles`): todas sus vistas menos la primera. */
export function seccionesDe(entrada: Entrada | undefined): Tab[] {
  return (entrada?.vistas.slice(1) ?? []).sort((a, b) => ORDEN_SECCIONES.indexOf(a) - ORDEN_SECCIONES.indexOf(b))
}

/**
 * ¿La pantalla de la pestaña también se pliega? Solo «Metas», y si la pestaña tiene otras secciones: carga los 90 días y la
 * historia, y quien va directo a «Catálogo» o a «Mesas internas» no los necesita.
 */
export const principalPlegable = (principal: Tab, secciones: readonly Tab[]): boolean => principal === 'metas' && secciones.length > 0

export function entradaDe(tab: Tab): Entrada {
  const e = ENTRADAS.find(x => x.vistas.includes(tab))
  if (!e) throw new Error(`Vista sin entrada: ${tab}`)
  return e
}

export function labelDe(tab: Tab): string {
  return TAB_POR_ID.get(tab)?.label ?? tab
}

// ── A5 · Cuándo se piden los datos de cada vista ─────────────────────────────────────────────
// Ninguna vista cambia lo que lee ni cómo calcula: cambia CUÁNDO el shell pide los datos.

/**
 * Vistas que no reciben `dias` ni `pm` (leen lo suyo): se pintan sin esperar la carga de los
 * 90 días del PoS. «Regalías» y «Equipo» (3.5.4) leen las líneas del período elegido en la barra
 * (`lineasPeriodo.ts`) y la 190; «Equipo» recibe solo `metas` (lo liviano que el shell baja siempre).
 * «Tiempos» (3.5.3) lee sus años por la 190 y recibe solo `hist` (2023, lo liviano que el shell baja siempre).
 * «Catálogo» (3.1b) lee `pos_catalogo_productos` (mig 198) por su cuenta. «Productos» (3.2) lee `pos_ventas_productos`
 * (mig 198) para el período y sus bases: no baja líneas.
 */
export const VISTAS_SIN_DIAS: ReadonlySet<Tab> = new Set<Tab>(['envivo', 'salolineas', 'resumen', 'tiempos', 'internas', 'regalias', 'equipo', 'config', 'productos', 'icp', 'cajeros'])

/**
 * Vistas que pueden mirar más atrás de los 90 días (Metas, competencias viejas): al abrirse piden la historia completa del PoS (`cargarDeFondo`).
 * Mientras llega, muestran lo mismo que antes: los 90 días + el Excel.
 */
export const VISTAS_CON_FONDO: ReadonlySet<Tab> = new Set<Tab>([
  'metas', 'competencias',
])
