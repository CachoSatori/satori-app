// 230 (SPEC-flujo-compras-stock PR 9, costura D; D-A4 pendiente de firma): «Revisión» apagada en la fuente.
// Desde la 230 nada crea tareas en inventory_review_task. Las 1 010 que existen quedan como están (solo lectura histórica).
//
// Falla si:
//   · la ÚLTIMA migración que define `unif_on_cash_movement` vuelve a insertar en inventory_review_task (la rama (b) de
//     la 042) o pierde la rama (a) (asiento del gasto operativo);
//   · una migración con número ≥ 230 inserta en inventory_review_task desde cualquier función o trigger;
//   · el cliente (src/) o una Edge (supabase/functions/) inserta o hace upsert en inventory_review_task;
//   · el «Resultado» del asistente de Caja vuelve a anunciar «crea tarea de Revisión de inventario».
// Si el dueño decide volver a crear tareas (D-A4 (b)), se cambia esta prueba en el mismo PR que lo hace.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const RAIZ = join(__dirname, '..')
const MIGS = join(RAIZ, 'supabase/migrations')
const INSERTA = /insert\s+into\s+("?public"?\s*\.\s*)?"?inventory_review_task"?/i

const archivos = readdirSync(MIGS).filter(f => /^\d+_.*\.sql$/.test(f)).sort((a, b) => parseInt(a, 10) - parseInt(b, 10))

function sinComentarios(sql: string): string {
  return sql.replace(/--[^\n]*/g, '')
}

/** Cuerpo de la última `create [or replace] function public.unif_on_cash_movement()` de un archivo. */
function cuerpoUnif(sql: string): string | null {
  const m = [...sql.matchAll(/create\s+(or\s+replace\s+)?function\s+public\.unif_on_cash_movement\s*\(\s*\)[\s\S]*?as\s+\$\$([\s\S]*?)\$\$/gi)]
  return m.length ? m[m.length - 1][2] : null
}

function recorrer(dir: string, ext: RegExp, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  for (const n of readdirSync(dir)) {
    if (n === 'node_modules') continue
    const p = join(dir, n)
    if (statSync(p).isDirectory()) recorrer(p, ext, out)
    else if (ext.test(n)) out.push(p)
  }
  return out
}

describe('230 · Revisión apagada en la fuente', () => {
  it('la última definición de unif_on_cash_movement no crea tareas y mantiene el asiento operativo', () => {
    let ultimo: { f: string; cuerpo: string } | null = null
    for (const f of archivos) {
      const c = cuerpoUnif(readFileSync(join(MIGS, f), 'utf8'))
      if (c) ultimo = { f, cuerpo: c }
    }
    expect(ultimo, 'no se encontró unif_on_cash_movement en las migraciones').not.toBeNull()
    expect(parseInt(ultimo!.f, 10), `la última definición es ${ultimo!.f}`).toBeGreaterThanOrEqual(230)
    const cuerpo = sinComentarios(ultimo!.cuerpo)
    expect(INSERTA.test(cuerpo), `${ultimo!.f} vuelve a insertar en inventory_review_task`).toBe(false)
    expect(cuerpo).toContain("NEW.classification = 'operativa' and NEW.status = 'aprobado' and NEW.account_id is not null")
    expect(cuerpo).toContain("'cash_movement', NEW.id, 'gasto_operativo'")
  })

  it('ninguna migración ≥ 230 inserta en inventory_review_task', () => {
    const malas = archivos
      .filter(f => parseInt(f, 10) >= 230)
      .filter(f => INSERTA.test(sinComentarios(readFileSync(join(MIGS, f), 'utf8'))))
    expect(malas).toEqual([])
  })

  it('ni el cliente ni una Edge insertan en inventory_review_task', () => {
    const fuentes = [
      ...recorrer(join(RAIZ, 'src'), /\.(ts|tsx)$/),
      ...recorrer(join(RAIZ, 'supabase/functions'), /\.(ts|js)$/),
    ].filter(p => !/\.test\.(ts|tsx)$/.test(p))
    const malas = fuentes.filter(p => {
      const t = readFileSync(p, 'utf8')
      return /from\(\s*['"`]inventory_review_task['"`]\s*\)\s*\.\s*(insert|upsert)\s*\(/.test(t) || INSERTA.test(t)
    })
    expect(malas).toEqual([])
  })

  it('el «Resultado» del asistente de Caja no anuncia una tarea de Revisión', () => {
    const t = readFileSync(join(RAIZ, 'src/modules/cash/AgregarAsistente.tsx'), 'utf8')
    expect(t).not.toMatch(/crea tarea de Revisi[oó]n/)
  })
})
