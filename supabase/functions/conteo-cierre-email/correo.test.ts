// Correo del cierre del conteo (mig 307): contenido, escapado, una sola vez y falla visible. Sin red. Datos ficticios.
import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { asunto, html, type Cierre, type LugarCierre } from './correo.ts'
import { verificarCorreo } from './correo-estandar.verificar.ts'
import { copiasDe, destinatarioDe, remitenteDe } from './destinatario.ts'
import { pedidoResend } from './resend.ts'
import { procesar, type Deps } from './proceso.ts'
import { ejemploAMedias, ejemploCompleto, ejemploLunes } from './correo.ejemplo.ts'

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
  it('«no está acá» en un lugar que no vale: es un pendiente, no «salieron»', () => {
    const l = { salen: [{ nombre: 'Harina ficticia' }], total: 3, contados: 2 }
    for (const estado of ['reconteo', 'a_confirmar', 'sin_contar']) {
      const t = html(con({ ...l, estado }))
      expect(t).toContain('Harina ficticia (dijeron que no está acá)')
      expect(t).not.toContain('salieron de este lugar')
    }
    const t = html(con({ ...l, estado: 'listo', total: 2 }))
    expect(t).toContain('salieron de este lugar')
    expect(t).not.toContain('dijeron que no está acá')
  })
  it('lugar sin productos: dice cuál y qué hacer, y nunca «completo»', () => {
    const t = html({ ...ejemploCompleto, tipo: 'a_medias', resumen: { ...ejemploCompleto.resumen, area_anclada: false, aparte: [{ nombre: 'Bodega <b>', motivo: 'sin_productos' }] } })
    expect(t).toContain('Lugar sin productos: Bodega &lt;b&gt;.')
    expect(t).toContain('no arranca de este conteo')
    expect(t).not.toContain('cerrado completo')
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

describe('qué se cuenta y cada cuánto (mig 338)', () => {
  it('un cierre guardado antes de la 338 arma, letra por letra, el mismo correo (un reintento no puede cambiar)', () => {
    const h = (c: Cierre) => createHash('sha256').update(html(c)).digest('hex').slice(0, 16)
    expect([h(ejemploCompleto), h(ejemploAMedias)]).toEqual(['f69ce426ca14b515', '3621757284473cd7'])
  })
  it('un lunes: 66 de 66, y aparte lo que no tocaba, cuándo toca y lo que no se cuenta', () => {
    const t = verificarCorreo(html(ejemploLunes), PIE)
    for (const x of ['Conteo cerrado completo', '66 de 66', '118 productos se cuentan una vez al mes y en este conteo no tocaban: tocan el 1 de febrero de 2027.',
      '67 productos no se cuentan: se gastan al comprar.', 'Lugar sin nada para contar en este conteo: Empaques ficticios.', 'Nada: están todos los productos que tocaba contar.']) expect(t).toContain(x)
    expect(t).not.toContain('sin número')
  })
  it('de a uno, en singular; sin fecha no la inventa; los lugares van escapados', () => {
    const t = html({ ...ejemploLunes, resumen: { ...ejemploLunes.resumen, no_tocaban: 1, proximo_mensual: undefined, no_se_cuentan: 1, lugares_no_tocan: ['A <b>', 'B'] } })
    for (const x of ['1 producto se cuenta una vez al mes y en este conteo no tocaba.', '1 producto no se cuenta: se gasta al comprar.', 'Lugares sin nada para contar en este conteo: A &lt;b&gt;, B.']) expect(t).toContain(x)
  })
  it('«no está acá» de algo que no tocaba no es un pendiente; lo que sí tocaba y faltó se sigue diciendo', () => {
    const r = { ...ejemploLunes.resumen, total: 3, contados: 1, lugares: [{ ...ejemploLunes.resumen.lugares[0], estado: 'reconteo', total: 3, contados: 1, faltan: ['Queso ficticio'],
      salen: [{ nombre: 'Harina ficticia', no_tocaba: true }, { nombre: 'Salsa ficticia' }] }] }
    const t = html({ ...ejemploLunes, tipo: 'a_medias', resumen: r })
    expect(t).toContain('2 productos sin número'); expect(t).toContain('Queso ficticio'); expect(t).toContain('Salsa ficticia (dijeron que no está acá)'); expect(t).not.toContain('Harina ficticia')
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
    '%s: queda «fallo» y el reenvío manda EXACTAMENTE lo mismo', async (_n, enviar, code) => {
      const b = base({ enviar })
      expect((await procesar({ cierre_id: ID }, b.deps)).body).toEqual({ ok: false, code })
      expect(b.f).toMatchObject({ estado: 'fallo', error: code })
      const ok = vi.fn(async (c: object) => ({ ok: !!c, status: 200 }))
      expect((await procesar({ cierre_id: ID }, { ...b.deps, enviar: ok })).body.ok).toBe(true)
      expect((enviar.mock.calls as unknown as object[][])[0][0]).toEqual(ok.mock.calls[0][0])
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

describe('pedido a Resend (clave de idempotencia)', () => {
  const [de, para, conta, otro] = ['Satori <a@ejemplo.test>', 'b@ejemplo.test', 'c@ejemplo.test', 'Satori <d@ejemplo.test>']
  const cfg = { apiKey: 'k', de, para, copias: [conta] }
  const m = { cierre: ID, subject: 's', html: '<p>h</p>', soloContador: false }
  const clave = async (c = cfg, x = m) => (await pedidoResend(c, x)).init.headers['Idempotency-Key']
  it('el mismo pedido, la misma clave; corregir remitente o contador, otra', async () => {
    const k = await clave()
    expect(await clave()).toBe(k)
    expect(k.length).toBeLessThanOrEqual(256)
    const otras = [await clave({ ...cfg, de: otro }), await clave({ ...cfg, copias: [] }), await clave({ ...cfg, para: conta }), await clave(cfg, { ...m, soloContador: true }), await clave(cfg, { ...m, html: 'x' })]
    expect(new Set([k, ...otras]).size).toBe(6)
  })
  it('solo al contador: no le repite al negocio', async () => {
    const b = JSON.parse((await pedidoResend(cfg, { ...m, soloContador: true })).init.body)
    expect(b.to).toEqual([conta])
    expect(b.cc).toBeUndefined()
  })
})
