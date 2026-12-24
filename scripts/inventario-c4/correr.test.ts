/**
 * Corre el lector C4 sobre las planillas REALES, que viven FUERA del repo (repo público). Escribe en ese directorio el
 * plan de cada área (para `inv_conteo_importar`, mig 249), las sugerencias de los «sin mapear» (propuestas-<área>.json, para
 * `inv_ubicar_propuestas_cargar`, mig 251), «sin-mapear.json» y «mapeados.json» (todos los pares, para que los jefes los
 * firmen antes de la carga; con nombres: no salen de ahí); por
 * pantalla, SOLO conteos.
 *
 *   C4_DATOS=/ruta/fuera/del/repo npx vitest run scripts/inventario-c4/correr.test.ts
 *
 * <C4_DATOS>/config.json: { "local": "...", "anio": 2026, "catalogo_app": "catalogo.json",
 *   "areas": { "barra": { "catalogo": { "archivo": "<id>", "ruta": "x.xlsx" },
 *                         "fuentes": [{ "tipo": "gerencia" | "vieja", "archivo": "<id>", "ruta": "y.xlsx" }] }, "cocina": {…} } }
 * catalogo_app: [{ id, nombre, area, activo }] de inv_productos del local (lectura).
 * <C4_DATOS>/mapeo-manual.json (opcional): lo que firmó el jefe en la planilla de revisión,
 *   [{ "area": "barra", "id": "<ID de la planilla>", "producto_app": "<uuid>" | null }] (null = «No» / no está en la app).
 */
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as XLSX from 'xlsx'
import {
  armarPlan, armarPropuestas, leerCatalogo, leerConteosGerencia, leerPlanillaVieja, mapearProductos, unirFuentes,
  type Area, type CatalogoPlanilla, type Fuente, type ProductoApp,
} from './planillas'

interface Config {
  local: string; anio: number; catalogo_app: string
  areas: Partial<Record<Area, { catalogo: { archivo: string; ruta: string }; fuentes: { tipo: 'gerencia' | 'vieja'; archivo: string; ruta: string }[] }>>
}

describe.runIf(!!process.env.C4_DATOS)('C4 sobre las planillas reales (fuera del repo)', () => {
  it('arma los planes y el reporte', () => {
    const dir = process.env.C4_DATOS as string
    const cfg = JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8')) as Config
    const app = JSON.parse(readFileSync(join(dir, cfg.catalogo_app), 'utf8')) as ProductoApp[]
    const libro = (ruta: string) => XLSX.read(readFileSync(join(dir, ruta)), { type: 'buffer' })
    const cats: CatalogoPlanilla[] = []
    const fuentes = new Map<Area, Fuente>()
    for (const [area, a] of Object.entries(cfg.areas) as [Area, NonNullable<Config['areas'][Area]>][]) {
      const cat = leerCatalogo(libro(a.catalogo.ruta), area, a.catalogo.archivo)
      cats.push(cat)
      fuentes.set(area, unirFuentes(a.fuentes.map(f => f.tipo === 'gerencia'
        ? leerConteosGerencia(libro(f.ruta), cat, f.archivo)
        : leerPlanillaVieja(libro(f.ruta), cat, f.archivo, cfg.anio))))
    }
    const rutaManual = join(dir, 'mapeo-manual.json')
    const manual = new Map((existsSync(rutaManual) ? JSON.parse(readFileSync(rutaManual, 'utf8')) as { area: Area; id: string; producto_app: string | null }[] : [])
      .map(m => [`${m.area}|${m.id}`, m.producto_app] as const))
    const mapeo = mapearProductos(cats.flatMap(c => c.productos), app, manual)
    const reporte: Record<string, unknown> = {}
    for (const cat of cats) {
      const { plan, resumen } = armarPlan(cfg.local, cat, fuentes.get(cat.area)!, mapeo)
      writeFileSync(join(dir, `plan-${cat.area}.json`), JSON.stringify(plan))
      // sugerencias de los «sin mapear» para «Ubicar productos» (mig 251, inv_ubicar_propuestas_cargar)
      const prop = armarPropuestas(cfg.local, cat, mapeo)
      writeFileSync(join(dir, `propuestas-${cat.area}.json`), JSON.stringify(prop))
      const sm = mapeo.sinMapear.filter(s => s.area === cat.area)
      reporte[cat.area] = {
        ...resumen, sugerencias_251: armarPropuestas(cfg.local, cat, mapeo).propuestas.length, productos_planilla_activos: cat.productos.filter(p => p.activo).length,
        mapeados_por_jefe: [...mapeo.manuales].filter(k => k.startsWith(`${cat.area}|`)).length, sin_mapear: sm.length, sin_mapear_por_motivo: sm.reduce<Record<string, number>>((r, s) => ({ ...r, [s.motivo]: (r[s.motivo] ?? 0) + 1 }), {}),
        omitidos: fuentes.get(cat.area)!.omitidos,
      }
    }
    writeFileSync(join(dir, 'sin-mapear.json'), JSON.stringify(mapeo.sinMapear, null, 1))
    // TODOS los pares mapeados, con los dos nombres, para que los jefes los firmen antes de la carga (ronda 2).
    const nombreApp = new Map(app.map(x => [x.id, x.nombre]))
    writeFileSync(join(dir, 'mapeados.json'), JSON.stringify(cats.flatMap(cat => cat.productos.filter(p => mapeo.mapa.has(`${cat.area}|${p.id}`))
      .map(p => ({ area: cat.area, id: p.id, planilla: p.nombre, producto_app: mapeo.mapa.get(`${cat.area}|${p.id}`), app: nombreApp.get(mapeo.mapa.get(`${cat.area}|${p.id}`)!),
        origen: mapeo.manuales.has(`${cat.area}|${p.id}`) ? 'jefe' : 'automatico', lugares: p.lugares }))), null, 1))
    writeFileSync(join(dir, 'reporte.json'), JSON.stringify(reporte, null, 1))
    console.log(JSON.stringify(reporte, null, 1))
    expect(cats.length).toBeGreaterThan(0)
  })
})
