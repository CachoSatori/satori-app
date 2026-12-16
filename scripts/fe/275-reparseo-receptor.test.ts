// 275 · reparseo del nombre del receptor con base y Storage FALSOS. Datos ficticios.
import { describe, expect, it } from 'vitest'
import { reparsear, type DepsReparseo, type FilaFe } from './275-reparseo-receptor'
import { claveFicticia, xmlFicticio } from '../../src/shared/fe/fixturasFe.testutil'

function falsa(filas: { fila: FilaFe; xml: string }[]) {
  const completadas: [string, string, string][] = []
  const deps: DepsReparseo = {
    async pagina(_d, despuesDe, n) {
      return filas.map(f => f.fila).filter(f => despuesDe == null || f.clave > despuesDe).sort((a, b) => a.clave.localeCompare(b.clave)).slice(0, n)
    },
    async bajarXml(ruta) { return filas.find(f => f.fila.xml_path === ruta)!.xml },
    async completar(clave, sha, nombre) { completadas.push([clave, sha, nombre]); return 'completado' },
  }
  return { deps, completadas }
}

const fila = (n: number): FilaFe => ({ clave: claveFicticia({ numero: n }), xml_path: `x/${n}.xml`, xml_sha256: 'a'.repeat(64) })

describe('reparsear (275)', () => {
  const datos = [
    { fila: fila(1), xml: xmlFicticio({ clave: claveFicticia({ numero: 1 }), receptorNombre: 'SOCIEDAD FICTICIA ( CUENTA A )' }) },
    { fila: fila(2), xml: xmlFicticio({ clave: claveFicticia({ numero: 2 }), receptorNombre: 'SOCIEDAD FICTICIA ( CUENTA B )' }) },
    { fila: fila(3), xml: xmlFicticio({ clave: claveFicticia({ numero: 3 }), receptorNombre: 'SOCIEDAD SIN CUENTA' }) },
    { fila: fila(4), xml: 'no es xml' },
  ]
  it('sin --aplicar solo cuenta y no escribe', async () => {
    const b = falsa(datos)
    const r = await reparsear(b.deps, '2026-11-01', false, 2)
    expect(b.completadas).toEqual([])
    expect(r).toMatchObject({ leidas: 4, ilegibles: 1, completadas: 0, porCuenta: { 'CUENTA A': 1, 'CUENTA B': 1, '(sin cuenta)': 1 } })
  })
  it('con --aplicar completa cada FE con SU clave y SU sha, paginando', async () => {
    const b = falsa(datos)
    const r = await reparsear(b.deps, '2026-11-01', true, 2)
    expect(r.completadas).toBe(3)
    expect(b.completadas.map(c => c[2])).toEqual(['SOCIEDAD FICTICIA ( CUENTA A )', 'SOCIEDAD FICTICIA ( CUENTA B )', 'SOCIEDAD SIN CUENTA'])
    expect(b.completadas[0].slice(0, 2)).toEqual([fila(1).clave, fila(1).xml_sha256])
  })
})
