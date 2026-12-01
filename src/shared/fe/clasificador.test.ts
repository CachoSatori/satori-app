// Mig 211 — contrato del clasificador: la MISMA tabla (clasificador.casos.json) corre acá con `claseLinea` y en
// scripts/sql/211_pruebas.sql con `fe_clase_linea`. Y el SQL de la migración usa las mismas reglas que la gemela.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import casos from './clasificador.casos.json'
import { claseLinea, esDivision63, motivoClase, UNIDADES_SERVICIO_EXACTAS } from './clasificador'

const mig = fs.readFileSync(path.resolve(__dirname, '../../../supabase/migrations/211_fe_servicios_clasificador.sql'), 'utf8')

describe('claseLinea — tabla compartida con fe_clase_linea (§6.1)', () => {
  it('hay casos para todo lo de la spec (C1–C13 y más)', () => {
    expect(casos.casos.length).toBeGreaterThanOrEqual(20)
  })
  for (const c of casos.casos) {
    it(`${c.id}: (${JSON.stringify(c.cabys)}, ${JSON.stringify(c.unidad)}) → ${c.esperado}`, () => {
      expect(claseLinea(c.cabys, c.unidad)).toBe(c.esperado)
    })
  }
})

describe('la migración usa las mismas reglas que la gemela', () => {
  it('las unidades de servicio de la 211 son exactamente las de la gemela, sin minúsculas', () => {
    const lista = mig.match(/in \(('Sp'[^)]*)\) then 'servicio_unidad'/)?.[1]
    expect(lista?.split(',').map(x => x.trim().replace(/'/g, ''))).toEqual([...UNIDADES_SERVICIO_EXACTAS])
    expect(mig).not.toMatch(/lower\(regexp_replace\(coalesce\(p_unidad/)
  })
  it('CABYS: 13 dígitos, sección 5–9 y división 17/18, y primero el CABYS, después la unidad', () => {
    const cuerpo = mig.slice(mig.indexOf('create function public.fe_clase_linea'), mig.indexOf("comment on function public.fe_clase_linea"))
    expect(cuerpo).toContain("'^[5-9][0-9]{12}$' then 'servicio_cabys'")
    expect(cuerpo).toContain("'^1[78][0-9]{11}$' then 'gasto_cabys'")
    expect(cuerpo.indexOf('servicio_cabys')).toBeLessThan(cuerpo.indexOf('servicio_unidad'))
    expect(cuerpo).toMatch(/immutable/)
    expect(cuerpo).not.toMatch(/set search_path/)   // R39: así se «inlinea»
  })
})

describe('división 63 y textos', () => {
  it('D5: la división 63 se detecta con el CABYS limpio', () => {
    expect(esDivision63(' 6300000000000 ')).toBe(true)
    expect(esDivision63('6930000000000')).toBe(false)
    expect(esDivision63(null)).toBe(false)
  })
  it('el porqué del 💡', () => {
    expect(motivoClase('servicio_cabys', 'Unid')).toBe('por CABYS (servicio)')
    expect(motivoClase('gasto_cabys', 'm³')).toBe('por CABYS (agua, luz o gas)')
    expect(motivoClase('servicio_unidad', ' Sp ')).toBe('por la unidad (Sp)')
  })
})
