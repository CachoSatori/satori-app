// Numeración de migraciones (decisión del dueño, 08/11): bloque por rama y sin repetidos. Corre en el gate (vitest).
// Fuente única: supabase/migraciones-reservadas.json. (9-dic, auditoría del harness aprobada por el dueño) ESTADO.md ya no
// lleva la tabla número a número: la prueba lee solo el JSON (la tabla chocaba en cada PR con migración; R44, lección d).
//
// Falla si:
//   · dos archivos de supabase/migrations/ tienen la misma versión;
//   · un archivo usa un número vedado: reservado (213), descartado (225, 234), no usado (219, 223) u omitido (196); se marcan en el
//     JSON con «estado» o en «omitidas» (10-dic, decisión del dueño: antes esto vivía como texto en ESTADO);
//   · una migración ≥ 086 no está registrada en «asignadas» (con el mismo nombre) o queda fuera del
//     bloque de su rama;
//   · un número del bloque de PASE (150–199) no está registrado como «pase» con su número de origen,
//     o el archivo de origen sigue en el repo (se renombra, no se copia);
//   · el registro se contradice (bloques que se pisan, un número en dos lugares, una asignada fuera
//     de su bloque);
//   · (R16) un .sql NUEVO (su ruta no existe en la base del PR: GATE_BASE, o el merge-base con origin/main; incluye los
//     renombrados) no tiene un número mayor que «ultimo_ledger_prod»: Branching rechaza una versión menor que la última aplicada en prod.
// La regla del pase a prod («ningún número ≤ al último del ledger de prod») depende de la base y se
// verifica en el PR del pase, no acá; este test solo exige que la renumeración caiga en el bloque de
// pase y quede registrada con su origen (nunca dentro de un bloque de creación).
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

interface Bloque { tipo: 'creacion' | 'pase'; desde: number; hasta: number; que: string }
interface Registro {
  ultimo_ledger_prod: number
  bloques: Record<string, Bloque>
  usadas_antes_de_los_bloques: Record<string, { nombre: string; de: string }>
  libres_fuera_de_bloque: string[]
  asignadas: Record<string, { nombre: string; bloque: string; rama?: string; origen?: string; estado?: 'reservada' | 'descartada' | 'no_usar' }>
  omitidas?: Record<string, string>
}

const RAIZ = join(__dirname, '..')
const REG: Registro = JSON.parse(readFileSync(join(__dirname, 'migraciones-reservadas.json'), 'utf8'))
const PRIMER_BLOQUE = 86   // desde acá, todo número tiene que estar registrado

/** Las migraciones del repo: versión (texto, como el ledger) y nombre. */
function migraciones(): { version: string; nombre: string; archivo: string }[] {
  return readdirSync(join(__dirname, 'migrations'))
    .filter(f => f.endsWith('.sql'))
    .map(f => {
      const m = /^(\d+)_(.+)\.sql$/.exec(f)
      if (!m) throw new Error(`Nombre de migración inválido: ${f} (tiene que ser NNN_nombre.sql)`)
      return { version: m[1], nombre: m[2], archivo: f }
    })
}

/** Migraciones ≥ PRIMER_BLOQUE que no están en «asignadas», con otro nombre o fuera del bloque de su rama. */
function fueraDelRegistro(migs: { version: string; nombre: string; archivo: string }[], reg: Registro): string[] {
  const malas: string[] = []
  for (const m of migs) {
    if (!/^\d{3}$/.test(m.version) || Number(m.version) < PRIMER_BLOQUE) continue
    const a = reg.asignadas[m.version]
    if (!a) { malas.push(`${m.archivo}: no está en «asignadas» de migraciones-reservadas.json`); continue }
    if (a.nombre !== m.nombre) malas.push(`${m.archivo}: el registro dice «${a.nombre}»`)
    const b = reg.bloques[a.bloque]
    if (!b) malas.push(`${m.archivo}: bloque «${a.bloque}» inexistente`)
    else if (Number(m.version) < b.desde || Number(m.version) > b.hasta) {
      malas.push(`${m.archivo}: fuera del bloque «${a.bloque}» (${b.desde}–${b.hasta})`)
    }
  }
  return malas
}

/** Archivos que usan un número reservado, descartado, no usado u omitido (el JSON es la única fuente). */
function usanNumeroVedado(migs: { version: string; archivo: string }[], reg: Registro): string[] {
  const malas: string[] = []
  for (const m of migs) {
    const estado = reg.asignadas[m.version]?.estado
    if (estado) malas.push(`${m.archivo}: el número ${m.version} está «${estado}» en migraciones-reservadas.json (si el PR lo usa de verdad, quitale el «estado» ahí)`)
    if (reg.omitidas?.[m.version] !== undefined) malas.push(`${m.archivo}: el número ${m.version} está en «omitidas» de migraciones-reservadas.json`)
  }
  return malas
}

describe('numeración de migraciones', () => {
  const migs = migraciones()

  it('no hay dos migraciones con la misma versión', () => {
    const vistas = new Map<string, string>()
    const repetidas: string[] = []
    for (const m of migs) {
      const otra = vistas.get(m.version)
      if (otra) repetidas.push(`${m.version}: ${otra} y ${m.archivo}`)
      vistas.set(m.version, m.archivo)
    }
    expect(repetidas).toEqual([])
  })

  it('ningún archivo usa un número reservado, descartado, no usado u omitido', () => {
    expect(usanNumeroVedado(migs, REG)).toEqual([])
  })

  it('control: un archivo con número reservado, descartado, no usado u omitido cae (la guarda muerde)', () => {
    const vedados = Object.entries(REG.asignadas).filter(([, a]) => a.estado)
    expect(vedados.length, 'el JSON no marca ningún número vedado').toBeGreaterThan(0)
    for (const [v, a] of vedados) {
      expect(usanNumeroVedado([{ version: v, archivo: `${v}_${a.nombre}.sql` }], REG), v).toHaveLength(1)
    }
    const omitidas = Object.keys(REG.omitidas ?? {})
    expect(omitidas.length, 'el JSON no marca ninguna omitida').toBeGreaterThan(0)
    for (const v of omitidas) expect(usanNumeroVedado([{ version: v, archivo: `${v}_x.sql` }], REG), v).toHaveLength(1)
  })

  it(`toda migración ≥ ${PRIMER_BLOQUE} está registrada, con su nombre, dentro del bloque de su rama`, () => {
    expect(fueraDelRegistro(migs, REG)).toEqual([])
  })

  it('control: una migración sin reservar, con otro nombre o fuera de su bloque cae (la guarda muerde)', () => {
    const ultima = Math.max(...Object.keys(REG.asignadas).map(Number))
    const libre = String(ultima + 1).padStart(3, '0')
    const [v, a] = Object.entries(REG.asignadas).find(([, x]) => REG.bloques[x.bloque]?.tipo === 'creacion')!
    expect(fueraDelRegistro([{ version: libre, nombre: 'sin_reservar', archivo: `${libre}_sin_reservar.sql` }], REG)).toHaveLength(1)
    expect(fueraDelRegistro([{ version: v, nombre: `${a.nombre}_otro`, archivo: `${v}_${a.nombre}_otro.sql` }], REG)).toHaveLength(1)
    const fuera: Registro = { ...REG, asignadas: { ...REG.asignadas, [v]: { ...a, bloque: 'pase' } } }
    expect(fueraDelRegistro([{ version: v, nombre: a.nombre, archivo: `${v}_${a.nombre}.sql` }], fuera).length).toBeGreaterThan(0)
    expect(fueraDelRegistro([{ version: '085', nombre: 'antes_de_los_bloques', archivo: '085_antes_de_los_bloques.sql' }], REG)).toEqual([])
  })

  it('las migraciones 081–085 son las registradas como usadas antes de los bloques', () => {
    for (const m of migs) {
      const u = REG.usadas_antes_de_los_bloques[m.version]
      if (u) expect(m.nombre, m.archivo).toBe(u.nombre)
    }
  })

  it('el registro no se contradice', () => {
    const bloques = Object.entries(REG.bloques).sort((a, b) => a[1].desde - b[1].desde)
    for (let i = 1; i < bloques.length; i++) {
      expect(bloques[i][1].desde, `${bloques[i - 1][0]} y ${bloques[i][0]} se pisan`).toBeGreaterThan(bloques[i - 1][1].hasta)
    }
    for (const [, b] of bloques) expect(b.desde).toBeGreaterThanOrEqual(PRIMER_BLOQUE)
    const todos = [
      ...Object.keys(REG.usadas_antes_de_los_bloques), ...Object.keys(REG.asignadas), ...REG.libres_fuera_de_bloque, ...Object.keys(REG.omitidas ?? {}),
    ]
    expect(todos.length, 'un número aparece en dos lugares del registro').toBe(new Set(todos).size)
    for (const [v, a] of Object.entries(REG.asignadas)) {
      const b = REG.bloques[a.bloque]
      expect(b, `${v}: bloque «${a.bloque}»`).toBeTruthy()
      expect(Number(v) >= b.desde && Number(v) <= b.hasta, `${v} fuera de «${a.bloque}»`).toBe(true)
    }
    for (const v of REG.libres_fuera_de_bloque) {
      expect(bloques.some(([, b]) => Number(v) >= b.desde && Number(v) <= b.hasta), `${v} está dentro de un bloque`).toBe(false)
    }
  })

  it('bloque de PASE: solo renumeraciones registradas con su origen; los de creación no llevan origen', () => {
    const malas: string[] = []
    const origenes = new Set<string>()
    for (const [v, a] of Object.entries(REG.asignadas)) {
      const b = REG.bloques[a.bloque]
      if (!b) continue
      if (b.tipo === 'creacion') {
        if (a.origen !== undefined) malas.push(`${v}: un bloque de creación no lleva «origen»`)
        continue
      }
      // tipo pase
      if (!a.origen || !/^\d{3}$/.test(a.origen)) { malas.push(`${v}: pase sin «origen» (NNN)`); continue }
      const o = Number(a.origen)
      const enPase = Object.values(REG.bloques).some(x => x.tipo === 'pase' && o >= x.desde && o <= x.hasta)
      if (enPase) malas.push(`${v}: el origen ${a.origen} no puede ser otro número de pase`)
      if (origenes.has(a.origen)) malas.push(`${v}: el origen ${a.origen} ya se renumeró una vez`)
      origenes.add(a.origen)
      const conocido = REG.usadas_antes_de_los_bloques[a.origen] ?? REG.asignadas[a.origen]
      if (conocido && conocido.nombre !== a.nombre) malas.push(`${v}: el nombre no coincide con el de su origen ${a.origen}`)
      if (!conocido && o >= PRIMER_BLOQUE) malas.push(`${v}: el origen ${a.origen} no está registrado`)
      // se renombra, no se copia: el archivo de origen no puede seguir al lado del de pase
      if (migs.some(m => m.version === a.origen && m.nombre === a.nombre) && migs.some(m => m.version === v)) {
        malas.push(`${v}: el archivo de origen ${a.origen}_${a.nombre}.sql sigue en el repo`)
      }
    }
    for (const [nombre, b] of Object.entries(REG.bloques)) {
      expect(['creacion', 'pase'], `tipo del bloque ${nombre}`).toContain(b.tipo)
    }
    expect(malas).toEqual([])
  })

  it('el registro declara el último número del ledger de prod', () => {
    expect(Number.isInteger(REG.ultimo_ledger_prod), 'falta «ultimo_ledger_prod» en migraciones-reservadas.json').toBe(true)
    expect(migs.some(m => Number(m.version) === REG.ultimo_ledger_prod), 'ningún .sql tiene el número de «ultimo_ledger_prod»').toBe(true)
  })

  // R16: se compara contra la base del PR. Sin base (push a main, o clon sin origin/main) no hay contra qué: se salta y el
  // CI de un PR siempre trae GATE_BASE (gate.sh), así que ahí corre.
  const base = baseDelPr()
  it.skipIf(!base)('R16: toda migración NUEVA respecto de la base tiene un número mayor que «ultimo_ledger_prod»', () => {
    const enBase = new Set(execFileSync('git', ['ls-tree', '--name-only', base, 'supabase/migrations/'], { cwd: RAIZ, encoding: 'utf8' }).split('\n').filter(Boolean))
    const nuevas = migs.map(m => m.archivo).filter(f => !enBase.has(`supabase/migrations/${f}`))
    // (25-nov, #365) Con una base vieja (origin/main local sin actualizar, o un GATE_BASE viejo) las migraciones que ya
    // entraron a main después de esa base cuentan como «nuevas» y R16 cae por un PR que no las trae. El mensaje dice la
    // base usada y, si el .sql ya lo trae otro PR registrado, que lo primero es actualizar la base.
    const corta = base.slice(0, 8)
    const malas = nuevas.filter(f => Number(f.split('_')[0]) <= REG.ultimo_ledger_prod)
      .map(f => {
        const reg = REG.asignadas[f.split('_')[0]]
        const pista = reg?.rama ? ` · está registrada para la rama «${reg.rama}»: si ya está en main, tu base ${corta} está vieja → \`git fetch origin main\` y volvé a correr` : ''
        return `${f}: número ≤ ${REG.ultimo_ledger_prod} (último del ledger de prod), nueva respecto de la base ${corta}. Renumerala al siguiente libre mayor que ${REG.ultimo_ledger_prod} (bloque de pase 150–199 si cabe), en el mismo PR y registrada en migraciones-reservadas.json (R16)${pista}`
      })
    expect(malas).toEqual([])
  })
})

function baseDelPr(): string {
  if (process.env.GATE_BASE) return process.env.GATE_BASE
  try { return execFileSync('git', ['merge-base', 'origin/main', 'HEAD'], { cwd: RAIZ, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() } catch { return '' }
}
