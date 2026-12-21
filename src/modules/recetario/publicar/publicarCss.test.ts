// «Para publicar» en el celular convive con la barra de abajo (.shell-barra). happy-dom no calcula capas ni posiciones:
// esto cuida los números del CSS; que de verdad se pueda tocar se mira en un navegador (tabla del PR #606).
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const leer = (r: string) => fs.readFileSync(path.join(__dirname, r), 'utf8')
const css = leer('publicar.css')
const shell = leer('../../../shared/layout/AppShell.css')
const vista = leer('ParaPublicarVista.tsx')
const capa = (txt: string, clase: string) => Number(new RegExp(`\\${clase} \\{[^}]*z-index:\\s*(\\d+)`).exec(txt)?.[1])

describe('Para publicar · barra de abajo del celular', () => {
  it('la hoja «¿Qué es este cambio?» va por encima de la barra', () => {
    expect(capa(shell, '.shell-barra')).toBeGreaterThan(0)
    expect(capa(css, '.pub-hoja-fondo')).toBeGreaterThan(capa(shell, '.shell-barra'))
    expect(vista).toContain('className="pub-hoja-fondo"')
  })
  it('«Publicar las marcadas» se pega arriba de la barra, no detrás', () => {
    expect(css).toMatch(/max-width: 1023px\) \{\s*\.shell-contenido \.pub-pie \{ bottom: calc\(var\(--shell-barra-alto\)/)
    expect(vista).toContain('className="pub-pie"')
  })
})
