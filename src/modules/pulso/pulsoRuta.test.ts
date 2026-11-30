// Pulso · defensa por URL (fase 1): /pulso pasa por `PrivateRoute` con `ROLES_PULSO` (owner, manager, contador). El
// personal que escribe la URL vuelve a «Inicio» (lo prueba también PulsoModule.render.test.tsx, adentro del módulo).
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { MODULES } from '../../shared/layout/modulos'
import { ROLES_PULSO } from './rolesPulso'

const app = readFileSync(new URL('../../App.tsx', import.meta.url), 'utf8')

describe('Pulso · ruta y menú', () => {
  it('App.tsx protege /pulso con ROLES_PULSO', () => {
    expect(app).toMatch(/path="\/pulso"\s+element=\{<PrivateRoute roles=\{\[\.\.\.ROLES_PULSO\]\}>/)
  })
  it('el menú y la grilla lo muestran a los mismos roles, y a ninguno del personal', () => {
    const m = MODULES.find(x => x.id === 'pulso')!
    expect(m.path).toBe('/pulso')
    expect([...m.roles].sort()).toEqual([...ROLES_PULSO].sort())
    for (const r of ['salonero', 'cajero', 'barman', 'barback', 'runner', 'cocina', 'proveedor']) expect(m.roles).not.toContain(r)
  })
})
