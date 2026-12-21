// Recetario · defensa por URL (PR 1): /recetario pasa por `PrivateRoute` solo con owner, manager y contador. Si se
// suma cualquier otro rol (cajero, personal, proveedor) a la ruta o a la tarjeta, cae.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { MODULES } from '../../shared/layout/modulos'

const app = readFileSync(new URL('../../App.tsx', import.meta.url), 'utf8')
const GERENCIA = ['contador', 'manager', 'owner']

describe('Recetario · ruta y menú', () => {
  it('App.tsx protege /recetario solo con owner, manager y contador', () => {
    const m = app.match(/path="\/recetario"\s+element=\{<PrivateRoute roles=\{\[([^\]]*)\]\}>/)
    expect(m, 'la ruta /recetario tiene que pasar por PrivateRoute con roles').not.toBeNull()
    const roles = [...m![1].matchAll(/'([a-z_]+)'/g)].map(x => x[1]).sort()
    expect(roles).toEqual(GERENCIA)
  })
  it('la tarjeta y el menú, a los mismos roles', () => {
    const mod = MODULES.find(x => x.id === 'recetario')!
    expect(mod.path).toBe('/recetario')
    expect([...mod.roles].sort()).toEqual(GERENCIA)
  })
})
