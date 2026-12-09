// Mig 240, ronda 2 del #492 (M2 / X4 del verificador): el manager que abre la ficha de otro local tiene que ver el texto
// traducido («Esta ficha es de otro local: la atiende…», código FICHA_OTRO_LOCAL), nunca el crudo de la base. La 240 no
// lanza un texto propio: llama a club_exigir_local_de, y se lee del .sql el texto que esa función lanza en la ÚLTIMA
// migración que la define. Si alguien cambia uno de los dos lados, esto cae.
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { aClubError, MSG_FICHA_OTRO_LOCAL } from '../../shared/api/club'

const DIR = join(__dirname, '../../../supabase/migrations')
const MIG = readFileSync(join(DIR, '240_club_socio_visitas.sql'), 'utf8')
const cuerpo = MIG.slice(MIG.indexOf('create function public.club_socio_visitas'), MIG.indexOf('$$;', MIG.indexOf('create function public.club_socio_visitas')))

/** Texto que lanza club_exigir_local_de en la última migración que la (re)define. */
function textoExigirLocal(): string {
  const def = readdirSync(DIR).filter(f => f.endsWith('.sql')).sort()
    .map(f => readFileSync(join(DIR, f), 'utf8'))
    .filter(t => /create or replace function public\.club_exigir_local_de\(/.test(t)).pop()!
  const desde = def.slice(def.search(/create or replace function public\.club_exigir_local_de\(/))
  const m = desde.slice(0, desde.indexOf('$$;')).match(/raise exception '([^']+)' using errcode = '42501'/)
  return m![1]
}

describe('240 · ficha de otro local: texto que la app traduce', () => {
  it('la 240 controla la ficha con club_exigir_local_de y no lanza un texto propio de «otro local»', () => {
    expect(cuerpo).toMatch(/perform public\.club_exigir_local_de\(v_loc\);/)
    expect(cuerpo).not.toMatch(/raise exception '[^']*otro local/i)
  })
  it('el texto que lanza club_exigir_local_de se traduce a FICHA_OTRO_LOCAL', () => {
    const t = textoExigirLocal()
    expect(t).toBe('Ficha de otro local')
    const e = aClubError({ code: '42501', message: t })
    expect(e.codigo).toBe('FICHA_OTRO_LOCAL')
    expect(e.message).toBe(MSG_FICHA_OTRO_LOCAL)
  })
  it('el texto crudo de la ronda 1 NO se traducía (por eso se cambió)', () => {
    expect(aClubError({ message: 'Esta ficha es de otro local' }).codigo).toBeNull()
  })
})
