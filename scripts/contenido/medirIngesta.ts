/**
 * Medición de la PIEZA 2 de SPEC-contenido-por-unidad (§6 fila 2): repite la cascada de «Por factura» sobre las líneas de
 * FE de los últimos 30 días, como si llegaran hoy, y mide qué cambia al sumar la guarda de presentación.
 *
 *  · «Como si llegaran»: cada línea se propone con las reglas del local MENOS la suya (misma llave de proveedor y local),
 *    para que la cascada no la dé por aprendida. Lo demás (catálogo, reglas, cuentas, proveedores de servicio, último
 *    costo) es el de hoy.
 *  · Antes = el filtro del lote de antes de la pieza 2 (solo uno · otra presentación AUD-286 · factor · descripción ·
 *    «¿O es X?»). Después = `motivoFueraDeLote` con la guarda (lo que usa la pantalla).
 *  · Fuera: los choques de dos productos nuevos con el mismo nombre (son por factura; no cambian con la guarda).
 *
 * Pura: recibe el JSON de `extraerIngesta.sql` (prod en SOLO LECTURA, archivo FUERA del repo) y devuelve SOLO conteos y
 * tiempos. Se corre con `medirIngesta.test.ts`:
 *
 *   MEDIR_INGESTA_JSON=/tmp/contenido-ingesta/datos.json npx vitest run scripts/contenido/medirIngesta.test.ts
 */
import { avisoNombre } from '../../src/shared/fe/contenidoArticulo'
import type { ProductoCat } from '../../src/shared/fe/costos'
import { guardaDePropuesta, motivoFueraDeLote } from '../../src/shared/fe/guardaIngesta'
import {
  aConfirmarPorDescripcion, aConfirmarPorFactor, aConfirmarPorPresentacion, alternativaPendiente, propuestaCompleta, sugerirLinea,
  type Contexto, type EmisorServicio, type LineaFe, type Propuesta, type ReglaCuenta, type ReglaProducto,
} from '../../src/shared/fe/sugerencias'

export interface LineaIngesta extends LineaFe {
  /** cuántas líneas de los 30 días son iguales a esta (mismo texto, código, unidades, CABYS, proveedor y local) */
  veces: number
  llave: string
  tipo_cambio: number | null
}
export interface DatosIngesta {
  productos: ProductoCat[]
  reglas: ReglaProducto[]
  reglasCuenta: ReglaCuenta[]
  emisores: EmisorServicio[]
  /** último costo ₡ por unidad de cada producto (la guarda ×3 del factor leído) */
  ultimo: Record<string, number | null>
  cuentaServicios: string | null
  lineas: LineaIngesta[]
}

/** Criterios de §6 fila 2. */
export const TOPE_AVISOS = 0.05
export const TOPE_BAJA_LOTE_PUNTOS = 2
export const TOPE_P2 = 0.1
/** Umbral alternativo del aviso de nombre a reportar si el fijado (0,5) pasa del 5 %. */
export const UMBRAL_ALTERNATIVO = 0.34

/** El filtro del lote de ANTES de la pieza 2 (copia literal de `InvPorFactura` en `main` f2030f79), solo para medir. */
function fueraDeLoteAntes(l: LineaFe, p: Propuesta, unidadDe: (id: string) => string | null | undefined): boolean {
  const soloUno = (p.tipo === 'producto' || p.tipo === 'cuenta') && !!p.soloUnoPorUno
  return soloUno || !!aConfirmarPorPresentacion(p) || !!aConfirmarPorFactor(l, p, unidadDe) || !!aConfirmarPorDescripcion(p) || alternativaPendiente(p)
}

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 10000) / 100 : 0)
const mediana = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] }

export function medirIngesta(d: DatosIngesta, ahora: () => number = () => performance.now(), vueltasP2 = 5) {
  const porId = new Map(d.productos.map(p => [p.id, p]))
  const unidadDe = (id: string) => porId.get(id)?.unidad
  const ultimoDe = new Map(Object.entries(d.ultimo))
  const base: Omit<Contexto, 'reglas' | 'reglasCuenta'> = { productos: d.productos, ultimoDe, emisores: d.emisores, cuentaServicios: d.cuentaServicios }
  const sinLaSuya = (l: LineaIngesta): Contexto => ({
    ...base, tipoCambio: l.tipo_cambio,
    reglas: d.reglas.filter(r => !(r.location_id === l.location_id && r.proveedor === l.proveedor && r.llave === l.llave)),
    reglasCuenta: d.reglasCuenta.filter(r => !(r.location_id === l.location_id && r.proveedor === l.proveedor && r.llave === l.llave)),
  })
  const ctxs = d.lineas.map(sinLaSuya)

  let total = 0, aExistente = 0, distintasAExistente = 0
  let loteAntes = 0, loteDespues = 0, salenPorGuarda = 0
  let avisos = 0, avisosContenido = 0, avisosNombre = 0, avisosAmbos = 0, avisosAlt = 0
  let aud286 = 0, aud286SinGuardaContenido = 0, guardaContenidoSinAud286 = 0
  const porOrigen: Record<string, { propuestas: number; avisos: number }> = {}
  const props = d.lineas.map((l, i) => sugerirLinea(l, ctxs[i]))
  const guardas = d.lineas.map((l, i) => guardaDePropuesta(l, props[i], id => porId.get(id)))
  // ronda 2: el grupo (misma llave de proveedor y local) con CUALQUIER renglón con aviso sale entero del lote
  const grupo = (l: LineaIngesta) => `${l.location_id}|${l.proveedor}|${l.llave}`
  const gruposConAviso = new Set(d.lineas.filter((_, i) => guardas[i]?.fueraDeLote).map(grupo))
  d.lineas.forEach((l, i) => {
    const w = l.veces
    total += w
    const p = props[i]
    const g = guardas[i]
    const completa = propuestaCompleta(p)
    const antes = completa && !fueraDeLoteAntes(l, p, unidadDe)
    const despues = completa && !gruposConAviso.has(grupo(l)) && !motivoFueraDeLote(l, p, unidadDe, g)
    if (antes) loteAntes += w
    if (despues) loteDespues += w
    if (antes && !despues && (g?.fueraDeLote || gruposConAviso.has(grupo(l)))) salenPorGuarda += w
    if (p.tipo !== 'producto' || !p.producto_id) return
    aExistente += w; distintasAExistente += 1
    const o = (porOrigen[p.origen] ??= { propuestas: 0, avisos: 0 })
    o.propuestas += w
    if (g?.fueraDeLote) { avisos += w; o.avisos += w }
    if (g?.aviso === 'otro_contenido') avisosContenido += w
    if (g?.aviso === 'nombre') avisosNombre += w
    if (g?.aviso === 'ambos') avisosAmbos += w
    const prod = porId.get(p.producto_id)
    if (prod && (g?.contenido || avisoNombre(l, prod, UMBRAL_ALTERNATIVO))) avisosAlt += w
    if (p.presentacion) { aud286 += w; if (!g?.contenido) aud286SinGuardaContenido += w }
    if (g?.contenido && !p.presentacion) guardaContenidoSinAud286 += w
  })

  // P2: la cascada como la corre la pantalla, sobre TODAS las líneas (con sus repeticiones) × 3; hoy contra con la guarda
  const expandidas = d.lineas.flatMap((l, i) => Array.from({ length: l.veces * 3 }, () => i))
  const vuelta = (conGuarda: boolean) => {
    const t0 = ahora()
    for (const i of expandidas) {
      const l = d.lineas[i]
      const p = sugerirLinea(l, ctxs[i])
      if (conGuarda) motivoFueraDeLote(l, p, unidadDe, guardaDePropuesta(l, p, id => porId.get(id)))
      else fueraDeLoteAntes(l, p, unidadDe)
    }
    return ahora() - t0
  }
  vuelta(true); vuelta(false) // calentar
  const hoy: number[] = [], con: number[] = []
  for (let k = 0; k < vueltasP2; k += 1) { hoy.push(vuelta(false)); con.push(vuelta(true)) }
  const msHoy = mediana(hoy), msCon = mediana(con)

  const pctAvisos = pct(avisos, aExistente)
  const puntosLote = Math.round((pct(loteAntes, total) - pct(loteDespues, total)) * 100) / 100
  return {
    lineas: { total, distintas: d.lineas.length, aArticuloExistente: aExistente, distintasAArticuloExistente: distintasAExistente },
    avisos: { total: avisos, pct: pctAvisos, otroContenido: avisosContenido, nombre: avisosNombre, ambos: avisosAmbos, porOrigen,
      conUmbral034: { total: avisosAlt, pct: pct(avisosAlt, aExistente) } },
    lote: { antes: loteAntes, despues: loteDespues, pctAntes: pct(loteAntes, total), pctDespues: pct(loteDespues, total), bajaPuntos: puntosLote, salenPorGuarda },
    aud286: { avisaba: aud286, sinGuardaDeContenido: aud286SinGuardaContenido, guardaContenidoNueva: guardaContenidoSinAud286 },
    p2: { lineasX3: expandidas.length, msHoy: Math.round(msHoy * 10) / 10, msConGuarda: Math.round(msCon * 10) / 10, subida: pct(msCon - msHoy, msHoy) },
    criterios: {
      avisosHasta5: pctAvisos <= TOPE_AVISOS * 100,
      loteBajaHasta2Puntos: puntosLote <= TOPE_BAJA_LOTE_PUNTOS,
      p2Hasta10: msCon <= msHoy * (1 + TOPE_P2),
    },
  }
}
