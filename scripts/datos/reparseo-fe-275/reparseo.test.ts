// Reparseo 275 · arma el SQL desde XML FICTICIOS (Storage y base falsos). La parte SQL (llena lo vacío, no pisa lo
// lleno, idempotente, sin efectos en caja) se prueba en staging con prueba-staging.sql (resultado en el PR).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { parsearFe } from '../../../src/shared/fe/parseFe'
import { claveFicticia, xmlFicticio } from '../../../src/shared/fe/fixturasFe.testutil'
import type { FilaFe } from '../../fe/275-reparseo-receptor'
import { armar, bloqueDatos, bloqueIds, extraer, lit, sha256Hex, type DepsExtraer } from './reparseo'

const enc = (s: string) => new TextEncoder().encode(s)

function falsa(xs: { n: number; xml: string; shaMal?: boolean }[]): DepsExtraer {
  const filas = xs.map(x => ({
    fila: { clave: claveFicticia({ numero: x.n }), xml_path: `2026/11/${x.n}.xml`, xml_sha256: x.shaMal ? 'b'.repeat(64) : sha256Hex(enc(x.xml)) } as FilaFe,
    bytes: enc(x.xml),
  }))
  return {
    async pagina(_d, despuesDe, n) {
      return filas.map(f => f.fila).filter(f => despuesDe == null || f.clave > despuesDe).sort((a, b) => a.clave.localeCompare(b.clave)).slice(0, n)
    },
    async bajarBytes(ruta) { return filas.find(f => f.fila.xml_path === ruta)!.bytes },
  }
}

const xml = (n: number, receptorNombre: string) => xmlFicticio({ clave: claveFicticia({ numero: n }), receptorNombre })
const AQUI = __dirname

describe('extraer (275)', () => {
  it('lee cada XML con el parser de fe-ingesta, pagina, y salta sha distinto e ilegibles', async () => {
    const datos = [
      { n: 1, xml: xml(1, 'SOCIEDAD FICTICIA ( CUENTA A )') },
      { n: 2, xml: xml(2, "SOCIEDAD D'PRUEBA ( CUENTA B )") },
      { n: 3, xml: xml(3, 'OTRA SOCIEDAD'), shaMal: true },
      { n: 4, xml: 'no es xml' },
      { n: 5, xml: '\uFEFF' + xml(5, 'SOCIEDAD CON BOM') },
    ]
    const r = await extraer(falsa(datos), null, 2)
    expect(r.resumen).toMatchObject({ leidas: 5, sha_distinto: 1, ilegibles: 1, completadas: 3 })
    // igualdad con el parser: el nombre es exactamente el que da parsearFe sobre el MISMO texto
    for (const f of r.filas) {
      const d = datos.find(x => claveFicticia({ numero: x.n }) === f.clave)!
      const p = parsearFe(d.xml)
      expect(p.clase).toBe('comprobante')
      if (p.clase === 'comprobante') expect(f.nombre).toBe(p.comprobante.receptor_nombre)
      expect(f.sha).toBe(sha256Hex(enc(d.xml)))
    }
    expect(r.filas.map(f => f.clave)).not.toContain(claveFicticia({ numero: 3 }))
  })
})

describe('armado del SQL', () => {
  const plantilla = readFileSync(join(AQUI, 'aplicar.sql'), 'utf8')
  const vuelta = readFileSync(join(AQUI, 'rollback.sql'), 'utf8')
  const filas = [{ clave: claveFicticia({ numero: 1 }), sha: 'a'.repeat(64), nombre: "D'PRUEBA ( CUENTA A )" }]

  it('literal escapa comillas y rechaza NUL', () => {
    expect(lit("a'b")).toBe("'a''b'")
    expect(() => lit('a\0b')).toThrow()
  })
  it('ensayo termina en rollback y aplicar en commit; los datos quedan en la marca', () => {
    const e = armar(plantilla, '-- @@DATOS@@', bloqueDatos(filas), 'rollback')
    const a = armar(plantilla, '-- @@DATOS@@', bloqueDatos(filas), 'commit')
    expect(e.trimEnd().endsWith('rollback;')).toBe(true)
    expect(a.trimEnd().endsWith('commit;')).toBe(true)
    expect(a).not.toContain('@@DATOS@@')
    expect(a).toContain("'D''PRUEBA ( CUENTA A )'")
    expect(a.indexOf('GUARDA_LEDGER')).toBeLessThan(a.indexOf('insert into _rp275'))
    expect(a.match(/^commit;$/gm)).toHaveLength(1)
  })
  it('la plantilla usa la función de la base (no reescribe la normalización) y no toca otras tablas', () => {
    expect(plantilla).toContain('public.fe_receptor_completar(')
    expect(plantilla).not.toMatch(/\bupdate\s+public\./i)
    expect(plantilla).not.toMatch(/\b(insert\s+into|delete\s+from)\s+public\./i)
    expect(plantilla).not.toMatch(/pg_net|net\.http/)
    expect(vuelta).not.toMatch(/\b(insert\s+into|delete\s+from)\s+public\./i)
    expect(vuelta.match(/\bupdate\s+public\.\w+/gi)).toEqual(['update public.fe_comprobantes'])
  })
  it('rechaza datos mal formados', () => {
    expect(() => bloqueDatos([])).toThrow()
    expect(() => bloqueDatos([{ ...filas[0], clave: 'x' }])).toThrow()
    expect(() => bloqueDatos([{ ...filas[0], sha: 'Z'.repeat(64) }])).toThrow()
    expect(() => bloqueDatos([filas[0], filas[0]])).toThrow(/repetida/)
    expect(() => armar('sin marca', '-- @@DATOS@@', 'x', 'commit')).toThrow()
  })
  it('vuelta atrás: solo uuid, sin repetidos', () => {
    const b = bloqueIds(['0f0e0d0c-0b0a-4000-8000-000000000001', ' 0F0E0D0C-0B0A-4000-8000-000000000001 ', ''])
    expect(b.match(/::uuid/g)).toHaveLength(1)
    expect(() => bloqueIds(['1; drop table x'])).toThrow()
    expect(armar(vuelta, '-- @@IDS@@', b, 'commit').trimEnd().endsWith('commit;')).toBe(true)
  })
})
