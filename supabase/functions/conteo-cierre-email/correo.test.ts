// Correo del cierre del conteo (mig 307): contenido, escapado, una sola vez y falla visible. Sin red. Datos ficticios.
import { describe, expect, it, vi } from 'vitest'
import { asunto, html, type Cierre, type LugarCierre } from './correo.ts'
import { verificarCorreo } from './correo-estandar.verificar.ts'
import { copiasDe, destinatarioDe, remitenteDe } from './destinatario.ts'
import { procesar, type Deps } from './proceso.ts'
import { ejemploAMedias, ejemploCompleto } from './correo.ejemplo.ts'

const ID = '00000000-0000-4000-8000-000000000307'
const PIE = { pie: 'Satori, Conteo de Cocina' }
const con = (l: Partial<LugarCierre>, c: Partial<Cierre> = {}): Cierre => ({ ...ejemploCompleto, ...c,
  resumen: { ...ejemploCompleto.resumen, lugares: [{ ...ejemploCompleto.resumen.lugares[0], ...l }] } })

describe('contenido', () => {
  it('completo: área, fecha, quién, cuentas y «nada» faltó', () => {
    const t = verificarCorreo(html(ejemploCompleto), PIE)
    expect(t).toContain('Conteo cerrado completo')
    expect(t).toContain('Lo cerró Jefa F., 28 de diciembre de 2026 a las 10:05.')
    expect(t).toContain('40 de 40')
    expect(t).toContain('Nada: están todos los productos')
    expect(t).not.toContain('reemplaza al anterior')
    expect(asunto(ejemploCompleto)).toBe('Satori: conteo de Cocina cerrado (completo), 28 de diciembre de 2026')
  })
  it('a medias, corregido y tardío: lo dice, con el motivo, lo que faltó y los números distintos', () => {
    const t = verificarCorreo(html(ejemploAMedias), PIE)
    expect(asunto(ejemploAMedias)).toContain('(a medias, corregido, tardío)')
    for (const x of ['es el cierre número 2', '«Falta la cámara»', 'Se cerró tarde', '31 de 46', 'nadie lo contó', 'Sin confirmar: no vale', 'la vez pasada (21 de diciembre de 2026), 10', 'habían contado 7']) expect(t).toContain(x)
  })
  it('la lista de lo que faltó sale ENTERA (más de 10)', () => {
    const faltan = Array.from({ length: 34 }, (_, i) => `Producto ficticio ${i + 1}`)
    const t = html(con({ estado: 'sin_contar', faltan, total: 34, contados: 0 }))
    for (const f of faltan) expect(t).toContain(f)
  })
  it('escapa nombres, motivos y lugares; el asunto no lleva saltos', () => {
    const malo = '<img src=x onerror=alert(1)>"&'
    const h = html(con({ nombre: malo, faltan: [malo], salen: [{ nombre: malo }], quedan: [{ nombre: malo, antes: 1 }], estado: 'a_medias', reconteo_motivo: malo,
      distintos: [{ nombre: malo, unidad: malo, cantidad: 1, confirmado: false, fecha: null, vez_pasada: null }] }, { n: 2 }))
    expect(h).not.toContain('<img')
    expect(h.match(/&lt;img/g)!.length).toBeGreaterThanOrEqual(6)
    const r = { ...ejemploAMedias.resumen, motivo_reabierto: malo, quien: malo, local: malo }
    expect(html({ ...ejemploAMedias, resumen: r })).not.toContain('<img')
    expect(asunto({ ...ejemploCompleto, area: 'x\r\nBcc: y' })).not.toMatch(/[\r\n]/)
  })
  it('el mismo cierre arma siempre el mismo correo (la clave de Resend lo exige)', () => {
    expect(html(ejemploAMedias)).toBe(html(structuredClone(ejemploAMedias)))
  })
})

describe('destinatarios (secretos)', () => {
  it('sin forma de correo: vacío; copias sin repetir ni el principal', () => {
    expect(destinatarioDe('nada')).toBe('')
    const [a, b] = ['uno@ejemplo.test', 'dos@ejemplo.test']
    expect(copiasDe(`${b}, mal, ${b.toUpperCase()},${a}`, a)).toEqual([b])
    expect(copiasDe(undefined, a)).toEqual([])
    expect(remitenteDe(`Satori <${a}>`)).toBe(`Satori <${a}>`)
    expect(remitenteDe('Satori <mal>')).toBe('')
    expect(remitenteDe(undefined)).toBe('')
  })
})

/** La base de mentira: las reglas de inv_cierre_correo_tomar / _resultado. */
function base(o: Partial<Deps> = {}) {
  const f = { estado: 'pendiente', intento: 0, error: null as string | null }
  const enviar = vi.fn(async () => ({ ok: true, status: 200 }))
  const deps: Deps = {
    permiso: async () => true, falta: null, contador: true, log: () => {}, enviar,
    tomar: async () => {
      if (f.estado === 'enviado') return { tomar: false, motivo: 'enviado', contador: true }
      if (f.estado === 'enviando') return { tomar: false, motivo: 'en_curso' }
      f.estado = 'enviando'; f.intento++
      return { tomar: true, intento: f.intento, cierre: { ...ejemploCompleto, id: ID } }
    },
    resultado: async (_c, _i, ok, error) => { f.estado = ok ? 'enviado' : 'fallo'; f.error = error },
    ...o,
  }
  return { f, deps, enviar: (o.enviar as typeof enviar | undefined) ?? enviar }
}

describe('proceso', () => {
  it('doble toque: un solo correo', async () => {
    const b = base()
    const [x, y] = await Promise.all([procesar({ cierre_id: ID }, b.deps), procesar({ cierre_id: ID }, b.deps)])
    expect(b.enviar).toHaveBeenCalledTimes(1)
    expect([x.body.code, y.body.code].sort()).toEqual(['en_curso', 'enviado'])
    expect((await procesar({ cierre_id: ID }, b.deps)).body).toEqual({ ok: true, code: 'enviado', contador: true })
    expect(b.enviar).toHaveBeenCalledTimes(1)
  })
  it('sin permiso: 403, no toma ni manda', async () => {
    const tomar = vi.fn()
    const b = base({ permiso: async () => false, tomar })
    expect((await procesar({ cierre_id: ID, credencial: 'x' }, b.deps)).status).toBe(403)
    expect(tomar).not.toHaveBeenCalled()
    expect(b.enviar).not.toHaveBeenCalled()
  })
  it('id ilegible: 400', async () => { expect((await procesar({ cierre_id: 'x' }, base().deps)).status).toBe(400) })
  it.each([['Resend 500', vi.fn(async () => ({ ok: false, status: 500 })), 'resend_500'], ['sin red', vi.fn(async () => { throw new Error('x') }), 'sin_respuesta']])(
    '%s: queda «fallo» y el reenvío usa la MISMA clave', async (_n, enviar, code) => {
      const b = base({ enviar })
      expect((await procesar({ cierre_id: ID }, b.deps)).body).toEqual({ ok: false, code })
      expect(b.f).toMatchObject({ estado: 'fallo', error: code })
      const ok = vi.fn(async (c: { clave: string }) => ({ ok: !!c.clave, status: 200 }))
      expect((await procesar({ cierre_id: ID }, { ...b.deps, enviar: ok })).body.ok).toBe(true)
      expect((enviar.mock.calls as unknown as { clave: string }[][])[0][0].clave).toBe(ok.mock.calls[0][0].clave)
    })
  it('falta el remitente: no manda y queda dicho', async () => {
    const b = base({ falta: 'remitente' })
    expect((await procesar({ cierre_id: ID }, b.deps)).body.code).toBe('falta_remitente')
    expect(b.enviar).not.toHaveBeenCalled()
    expect(b.f).toMatchObject({ estado: 'fallo', error: 'falta_remitente' })
  })
  it('la respuesta no lleva nombres ni números del conteo', async () => {
    expect(Object.keys((await procesar({ cierre_id: ID }, base().deps)).body).sort()).toEqual(['code', 'contador', 'ok'])
  })
})
