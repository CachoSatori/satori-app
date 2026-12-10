// Proveedores PR 3 (SPEC-modulo-proveedores §4.3, §8 fila 3): un proveedor nace SOLO por `proveedor_alta` (mig 245).
// Esta prueba recorre todo `src/` y falla si algún archivo de la app hace `insert`/`upsert` directo a `suppliers`, y si
// alguno de los cuatro caminos de alta (Caja → Proveedores, Caja Diaria, asistente, Bandeja) deja de usar el alta
// compartida o vuelve a crear con el nombre suelto.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const raiz = path.resolve(__dirname, '../..')
const src = path.join(raiz, 'src')
const leer = (r: string) => fs.readFileSync(path.join(raiz, r), 'utf8')
const sinComentarios = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1 ')

function fuentes(dir: string): string[] {
  const out: string[] = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...fuentes(p))
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.|\.testutil\./.test(e.name)) out.push(p)
  }
  return out
}

/** `.from('suppliers')` seguido (en la misma cadena) de `.insert(` o `.upsert(`. */
function escribeSuppliersDirecto(codigo: string): boolean {
  const s = sinComentarios(codigo)
  const re = /\.from\(\s*['"`]suppliers['"`]\s*\)/g
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const cola = s.slice(m.index + m[0].length, m.index + m[0].length + 400)
    const corte = cola.search(/\n\s*\n|;|\.from\(/)
    const cadena = corte >= 0 ? cola.slice(0, corte) : cola
    if (/\.(insert|upsert)\s*\(/.test(cadena)) return true
  }
  return false
}

const CAMINOS = [
  'src/modules/cash/CashProveedores.tsx',
  'src/modules/cash/CashTurno.tsx',
  'src/modules/cash/AgregarAsistente.tsx',
  'src/modules/inbox/InboxModule.tsx',
  'src/modules/proveedores/ProveedoresModule.tsx',   // Proveedores PR 5: «+ Nuevo Proveedor» del módulo
]

describe('Proveedores PR 3 — nadie crea proveedores por fuera de proveedor_alta', () => {
  it('el detector muerde (insert, upsert, en varias líneas) y no confunde una edición ni otra tabla', () => {
    expect(escribeSuppliersDirecto(`await supabase.from('suppliers').insert({ name }).select().single()`)).toBe(true)
    expect(escribeSuppliersDirecto(`await supabase\n  .from("suppliers")\n  .upsert(p)`)).toBe(true)
    expect(escribeSuppliersDirecto(`x ? a : await supabase.from('suppliers').insert(p as unknown as T).select()`)).toBe(true)
    expect(escribeSuppliersDirecto(`await supabase.from('suppliers').update(p).eq('id', id)`)).toBe(false)
    expect(escribeSuppliersDirecto(`await supabase.from('supplier_item_map').upsert(m)`)).toBe(false)
    expect(escribeSuppliersDirecto(`// supabase.from('suppliers').insert(x)`)).toBe(false)
  })

  it('ningún archivo de src/ hace insert ni upsert directo a suppliers', () => {
    const malos = fuentes(src).filter(f => escribeSuppliersDirecto(fs.readFileSync(f, 'utf8'))).map(f => path.relative(raiz, f))
    expect(malos).toEqual([])
  })

  it('el alta llama a proveedor_alta (y la búsqueda a proveedor_buscar)', () => {
    const api = sinComentarios(leer('src/shared/api/proveedores.ts'))
    expect(api).toMatch(/\.rpc\('proveedor_alta', argsAlta\(p\)\)/)
    expect(api).toMatch(/\.rpc\('proveedor_buscar'/)
  })

  it('upsertSupplier ya no existe (la edición es updateSupplier, sin rama de alta)', () => {
    const cash = sinComentarios(leer('src/shared/api/cash.ts'))
    expect(cash).not.toMatch(/function upsertSupplier/)
    expect(cash).toMatch(/export async function updateSupplier\(params: ParamsProveedor & \{ id: string \}\)/)
  })

  for (const f of CAMINOS) {
    it(`${path.basename(f)}: usa el alta compartida y no crea con el nombre suelto`, () => {
      const s = sinComentarios(leer(f))
      expect(s).toMatch(/import AltaProveedor\b[^\n]*from '\.\.\/\.\.\/shared\/AltaProveedor'/)
      expect(s).toMatch(/<AltaProveedor\b/)
      expect(s).not.toMatch(/upsertSupplier|findOrCreateSupplier|from\(['"]suppliers['"]\)/)
    })
  }

  it('el asistente y la Bandeja precargan la cédula de la foto; la Bandeja manda el documento', () => {
    const asis = sinComentarios(leer('src/modules/cash/AgregarAsistente.tsx'))
    expect(asis).toMatch(/cedulaDeFoto\(photo\?\.extracted\)/)
    expect(asis).toMatch(/textoInicial=\{cedulaFoto \|\| nameTrimmed\}/)
    const inbox = sinComentarios(leer('src/modules/inbox/InboxModule.tsx'))
    expect(inbox).toMatch(/documentoId=\{doc\.id\} textoInicial=\{cedulaDeFoto\(ex\) \|\| prov\.trim\(\)\}/)
  })
})
