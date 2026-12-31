// supabase/config.toml (ítem 11). Branching despliega a prod, en cada push a main, las funciones declaradas acá con su
// verify_jwt: un valor equivocado es una función abierta o un 401 en cada llamada (el agente del PoS deja de cargar ventas).
// Los valores esperados son los de PROD (list_edge_functions, solo lectura, 20-nov-2026). Cambiar uno es una decisión del
// dueño: se cambia acá y en config.toml en el mismo PR, con firma.
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
// @ts-expect-error módulo .mjs sin tipos
import { carpetasDeFunciones, leerConfig, problemasConfig } from '../scripts/ci/edgeConfig.mjs'

const RAIZ = __dirname
const texto = readFileSync(join(RAIZ, 'config.toml'), 'utf8')
const config = leerConfig(texto) as { verify: Record<string, boolean | undefined>; secciones: string[] }
const carpetas = carpetasDeFunciones(join(RAIZ, 'functions')) as string[]

const PROD: Record<string, boolean> = {
  'monthly-report': true,
  'extract-document': true,
  'cierre-email': true,
  'pago-notificar': true,
  'ventas-dia-contador': true,
  'alta-empleado': true,
  'ingest-ndf': false,
  'club-pase': false,
  // Mig 199 / compras F1 (PR en borrador, con firma): la llama el script de Apps Script sin JWT (x-fe-secret). Todavía NO
  // está en prod: entra con el merge (Branching la despliega) y desde ahí este valor es el de prod.
  'fe-ingesta': false,
  // Proveedores PR 2 (borrador, con firma): la llama la app con el JWT del usuario. Todavía NO está en prod: entra con el
  // merge (Branching la despliega) y desde ahí este valor es el de prod.
  'proveedor-consulta-cedula': true,
  // Mig 253 (modo «solo horas», PR con firma): la llama pos-bridge/horas.ts con el x-ingest-secret, sin JWT. Todavía NO está
  // en prod: entra con el merge (Branching la despliega) y desde ahí este valor es el de prod.
  'ingest-ndf-horas': false,
  // Mig 307 (PR con firma): la llama la tablet del conteo, sin JWT de usuario. Todavía NO está en prod: entra con el merge.
  'conteo-cierre-email': false,
  // Mig 350 (PR con firma): la llama el script de Apps Script sin JWT (x-liq-secret). Todavía NO está en prod: entra con el merge.
  'liq-ingesta': false,
}

describe('supabase/config.toml', () => {
  it('verify_jwt de cada función = el de prod', () => {
    expect(config.verify).toEqual(PROD)
  })
  it('cada carpeta de supabase/functions/ tiene su bloque y no hay bloques sin carpeta', () => {
    expect(problemasConfig(config, carpetas)).toEqual([])
    expect(carpetas).toEqual(Object.keys(PROD).sort())
  })
  it('solo [functions.*] y project_id: sin [auth], [api], [db] ni [remotes] (la config de Auth/API de prod no se maneja desde acá)', () => {
    expect(config.secciones.filter(s => !s.startsWith('functions.'))).toEqual([])
  })
  it('mutaciones: la regla cae con verify_jwt cambiado, bloque faltante o [remotes]', () => {
    const mal = (t: string) => problemasConfig(leerConfig(t), carpetas) as string[]
    expect(mal(texto.replace(/(\[functions\.ingest-ndf\]\nverify_jwt = )false/, '$1true')).join()).toMatch(/ingest-ndf/)
    expect(mal(texto.replace(/(\[functions\.club-pase\]\nverify_jwt = )false/, '$1true')).join()).toMatch(/club-pase/)
    expect(mal(texto.replace(/(\[functions\.fe-ingesta\]\nverify_jwt = )false/, '$1true')).join()).toMatch(/fe-ingesta/)
    expect(mal(texto.replace(/(\[functions\.ingest-ndf-horas\]\nverify_jwt = )false/, '$1true')).join()).toMatch(/ingest-ndf-horas/)
    expect(mal(texto.replace(/(\[functions\.conteo-cierre-email\]\nverify_jwt = )false/, '$1true')).join()).toMatch(/conteo-cierre-email/)
    expect(mal(texto.replace(/(\[functions\.liq-ingesta\]\nverify_jwt = )false/, '$1true')).join()).toMatch(/liq-ingesta/)
    expect(mal(texto.replace(/\[functions\.alta-empleado\]\nverify_jwt = true\n/, '')).join()).toMatch(/alta-empleado/)
    expect(mal(texto.replace(/\[functions\.proveedor-consulta-cedula\]\nverify_jwt = true\n?/, '')).join()).toMatch(/proveedor-consulta-cedula/)
    expect(mal(texto + '\n[remotes.x]\nproject_id = "ficticio"\n').join()).toMatch(/remotes/)
  })
  it('lista blanca: claves con puntos, tablas en línea, entrypoint o enabled hacen caer la regla', () => {
    const mal = (t: string) => problemasConfig(leerConfig(t), carpetas) as string[]
    expect(mal('remotes.prod.project_id = "ficticio"\n' + texto).join()).toMatch(/remotes/)
    expect(mal('remotes = { prod = { project_id = "ficticio" } }\n' + texto).join()).toMatch(/remotes/)
    expect(mal(texto.replace('[functions.club-pase]\nverify_jwt = false', '[functions.club-pase]\nverify_jwt = false\nentrypoint = "./otro.ts"')).join()).toMatch(/entrypoint/)
    expect(mal(texto.replace('[functions.club-pase]\nverify_jwt = false', '[functions.club-pase]\nverify_jwt = false\nenabled = false')).join()).toMatch(/enabled/)
    expect(mal(texto)).toEqual([])
  })
})
