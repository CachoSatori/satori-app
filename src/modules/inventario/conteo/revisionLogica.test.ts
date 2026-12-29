// Inventario C3 · lógica de la revisión: I16, parcial, consumo sin ceros inventados, calendario y stock. Datos ficticios.
import { describe, expect, it } from 'vitest'
import {
  MOTIVO_I16, MOTIVO_I16_CONFIRMAR, MOTIVO_PARCIAL, MOTIVO_ROL, MOTIVO_ROL_CONFIRMAR, armarDetalle, motivoAConfirmar,
  puedeConfirmar, textoErrorConfirmar, armarLugares, celda, estadoStock, fechaCalendario, llegoDespues, parsearRevision,
  parsearStock, puedeAprobar, textoErrorAprobar, textoEsperado, type EnvioRevision, MOTIVO_RECONTEO_PEDIDO, motivoValido,
  puedePedirReconteo, textoErrorReconteo, MOTIVO_SIN_NUMEROS, TEXTO_ESTADO_REVISION, cuentaAMedias, estadoDeEnvio,
  textoAMedias, puedeAprobarDejando, MOTIVO_TODOS_SALEN, MOTIVO_DEJAR, MOTIVO_ACTUALIZAR_APP, type NoEsta,
} from './revisionLogica'

const envio = (x: Partial<EnvioRevision> = {}): EnvioRevision => ({
  id: 'e1', lugar_id: 'L1', lugar: 'Estante A', tipo: 'completo', estado: 'vigente', enviado_en: '2026-12-07T14:00:00Z',
  recibido_en: '2026-12-07T14:00:01Z', conto: 'Ana F.', empleado_id: 'emp-ana', origen: 'aparato', sesion: null,
  aparato: { nombre: 'Tablet', habilitado_por: 'u-jefe', habilitado_por_nombre: 'Jefe Ficticio', habilitado_en: '2026-12-01T12:00:00Z' },
  aprobado_por: null, aprobado_en: null, lineas: 3, fuera_banda: 0, a_confirmar: 0, reconteo: null, ...x,
})

describe('puedeAprobar', () => {
  it('EL ENCARGADO QUE CONTÓ NO APRUEBA (I16): ni con su sesión ni con su nombre elegido en el aparato', () => {
    expect(puedeAprobar('manager', 'u1', [], envio({ origen: 'sesion', sesion: { id: 'u1', nombre: 'X' } })))
      .toEqual({ ok: false, motivo: MOTIVO_I16 })
    expect(puedeAprobar('manager', 'u1', ['emp-ana'], envio())).toEqual({ ok: false, motivo: MOTIVO_I16 })
    expect(puedeAprobar('manager', 'u2', ['emp-otro'], envio())).toEqual({ ok: true })
  })
  it('295 · EL OWNER APRUEBA LO QUE CONTÓ O MANDÓ ÉL, pero no un parcial ni con números a confirmar', () => {
    const suyo = { origen: 'sesion', sesion: { id: 'u1', nombre: 'X' } } as const
    expect(puedeAprobar('owner', 'u1', [], envio(suyo))).toEqual({ ok: true })
    expect(puedeAprobar('owner', 'u1', ['emp-ana'], envio())).toEqual({ ok: true })
    expect(puedeAprobar('owner', 'u1', [], envio({ ...suyo, tipo: 'parcial' }))).toEqual({ ok: true })   // 301
    expect(puedeAprobar('owner', 'u1', [], envio({ ...suyo, a_confirmar: 1 }))).toEqual({ ok: false, motivo: motivoAConfirmar(1) })
    expect(puedeAprobar('contador', 'u1', ['emp-ana'], envio())).toEqual({ ok: false, motivo: MOTIVO_ROL })
  })
  it('301 · UN PARCIAL LO APRUEBA SOLO EL OWNER; una prueba o un parcial sin números, nadie', () => {
    expect(puedeAprobar('owner', 'u2', [], envio({ tipo: 'parcial' }))).toEqual({ ok: true })
    expect(puedeAprobar('manager', 'u2', [], envio({ tipo: 'parcial' }))).toEqual({ ok: false, motivo: MOTIVO_PARCIAL })
    expect(puedeAprobar('contador', 'u2', [], envio({ tipo: 'parcial' }))).toEqual({ ok: false, motivo: MOTIVO_ROL })
    expect(puedeAprobar('owner', 'u2', [], envio({ tipo: 'prueba' })).ok).toBe(false)
    expect(puedeAprobar('owner', 'u2', [], envio({ tipo: 'parcial', lineas: 0 }))).toEqual({ ok: false, motivo: MOTIVO_SIN_NUMEROS })
    expect(puedeAprobar('owner', 'u2', [], envio({ tipo: 'parcial', a_confirmar: 1 }))).toEqual({ ok: false, motivo: motivoAConfirmar(1) })
    expect(textoErrorAprobar('42501', 'un conteo a medias lo aprueba solo el owner: pedí que lo terminen')).toBe(MOTIVO_PARCIAL)
    expect(textoErrorAprobar('P0001', 'ese conteo no tiene ningún número: no hay qué aprobar')).toBe(MOTIVO_SIN_NUMEROS)
  })
  it('301 · estado propio y la cuenta de la confirmación (un 0 es un número; vacío no)', () => {
    expect(estadoDeEnvio(envio({ tipo: 'parcial', aprobado_en: 'x' }))).toBe('aprobado_a_medias')
    expect(estadoDeEnvio(envio({ tipo: 'parcial' }))).toBe('parcial')
    expect(TEXTO_ESTADO_REVISION.aprobado_a_medias).not.toBe(TEXTO_ESTADO_REVISION.aprobado)
    const filas = Array.from({ length: 21 }, (_, i) => ({ contado: i < 4 ? i : i === 4 ? 0 : null }))
    expect(textoAMedias(cuentaAMedias(filas))).toBe('Se contaron 5 de 21. Los otros 16 quedan sin número.')
    expect(textoAMedias(cuentaAMedias(filas, 6))).toBe('Se contaron 5 de 21. 6 salen del lugar. Los otros 10 quedan sin número.')   // 302
    expect(textoAMedias({ contados: 1, total: 2, sinContar: 1 })).toBe('Se contó 1 de 2. El otro queda sin número.')
  })
  it('302 · ronda 3: un completo sin números donde todo «no está» se aprueba solo si salen todos (también el manager)', () => {
    const ne = (id: string): NoEsta => ({ producto_id: id, nombre: id, quien: null, en: null, antes: null, otrosLugares: 0, enLugar: true, estado: 'propuesto' })
    const todo = envio({ lineas: 0, no_esta: [ne('p1'), ne('p2')] })
    expect(puedeAprobar('manager', 'u2', [], todo)).toEqual({ ok: true })
    expect(puedeAprobarDejando(puedeAprobar('manager', 'u2', [], todo), 'manager', 0, todo)).toEqual({ ok: true })
    expect(puedeAprobarDejando(puedeAprobar('owner', 'u2', [], todo), 'owner', 1, todo)).toEqual({ ok: false, motivo: MOTIVO_TODOS_SALEN })
    expect(puedeAprobarDejando(puedeAprobar('owner', 'u2', [], envio()), 'owner', 1, envio())).toEqual({ ok: true })        // con números, el owner deja
    expect(puedeAprobarDejando(puedeAprobar('manager', 'u2', [], envio()), 'manager', 1, envio())).toEqual({ ok: false, motivo: MOTIVO_DEJAR })
    expect(puedeAprobar('owner', 'u2', [], envio({ lineas: 0 }))).toEqual({ ok: false, motivo: MOTIVO_SIN_NUMEROS })      // sin «no está», nada
    expect(puedeAprobar('owner', 'u2', [], envio({ tipo: 'parcial', lineas: 0, no_esta: [ne('p1')] }))).toEqual({ ok: false, motivo: MOTIVO_SIN_NUMEROS })
  })
  it('302 · ronda 3: el pedido de actualizar la app de la base dice «Actualizá la app», no «Probá de nuevo»', () => {
    const m = 'esta app no muestra «no está en este lugar» (pedido desconocido): actualizá la app para ver 2 producto(s) antes de aprobar'
    expect(textoErrorAprobar('P0001', m)).toBe(MOTIVO_ACTUALIZAR_APP)
    expect(MOTIVO_ACTUALIZAR_APP).toMatch(/^Actualizá la app/)
  })
  it('el contador y los demás roles no aprueban; aprobado o reemplazado, tampoco', () => {
    expect(puedeAprobar('contador', 'u2', [], envio())).toEqual({ ok: false, motivo: MOTIVO_ROL })
    expect(puedeAprobar('barman', 'u2', [], envio()).ok).toBe(false)
    expect(puedeAprobar('owner', 'u2', [], envio({ aprobado_en: '2026-12-07T20:00:00Z' })).ok).toBe(false)
    expect(puedeAprobar('owner', 'u2', [], envio({ estado: 'reemplazado' })).ok).toBe(false)
    expect(puedeAprobar('owner', 'u2', [], null).ok).toBe(false)
  })
})

describe('247 · «a confirmar»', () => {
  it('CON NÚMEROS A CONFIRMAR NO SE APRUEBA, y el motivo dice cuántos y qué hacer', () => {
    expect(puedeAprobar('owner', 'u2', [], envio({ fuera_banda: 2, a_confirmar: 2 }))).toEqual({ ok: false, motivo: motivoAConfirmar(2) })
    expect(motivoAConfirmar(1)).toMatch(/^Hay un número muy distinto .* «Confirmar»/)
    expect(motivoAConfirmar(3)).toMatch(/^Hay 3 números/)
    expect(puedeAprobar('owner', 'u2', [], envio({ fuera_banda: 2, a_confirmar: 0 }))).toEqual({ ok: true })
  })
  it('confirma el owner (también lo suyo, 295) o el manager que NO contó (I16); el contador no; un reemplazado tampoco', () => {
    expect(puedeConfirmar('manager', 'u2', [], envio({ a_confirmar: 1 }))).toEqual({ ok: true })
    expect(puedeConfirmar('owner', 'u1', ['emp-ana'], envio({ a_confirmar: 1 }))).toEqual({ ok: true })
    expect(puedeConfirmar('manager', 'u1', ['emp-ana'], envio({ a_confirmar: 1 }))).toEqual({ ok: false, motivo: MOTIVO_I16_CONFIRMAR })
    expect(puedeConfirmar('manager', 'u1', [], envio({ origen: 'sesion', sesion: { id: 'u1', nombre: 'X' } }))).toEqual({ ok: false, motivo: MOTIVO_I16_CONFIRMAR })
    expect(puedeConfirmar('contador', 'u2', [], envio())).toEqual({ ok: false, motivo: MOTIVO_ROL_CONFIRMAR })
    expect(puedeConfirmar('owner', 'u2', [], envio({ estado: 'reemplazado' })).ok).toBe(false)
  })
  it('parsearRevision lee a_confirmar (sin el campo: 0)', () => {
    expect(parsearRevision([{ id: 'e', lugar_id: 'L', a_confirmar: 2 }])[0].a_confirmar).toBe(2)
    expect(parsearRevision([{ id: 'e', lugar_id: 'L' }])[0].a_confirmar).toBe(0)
  })
  it('errores de la base al aprobar o confirmar → texto claro, NUNCA el mensaje crudo', () => {
    const crudoAprobar = 'hay 2 número(s) muy distintos a la vez pasada sin confirmar: confirmalos o que se vuelva a contar'
    expect(textoErrorAprobar('P0001', crudoAprobar)).toBe(motivoAConfirmar(2))
    expect(textoErrorConfirmar('42501', 'quien contó no confirma su propio conteo (I16)')).toBe(MOTIVO_I16_CONFIRMAR)
    expect(textoErrorConfirmar('42501', 'confirma owner o manager del local')).toBe(MOTIVO_ROL_CONFIRMAR)
    expect(textoErrorConfirmar('P0001', 'ese envío fue reemplazado: se revisa el último')).toMatch(/actualizá/)
    expect(textoErrorConfirmar('22023', 'envío desconocido')).toMatch(/ya no está/)
    expect(textoErrorConfirmar('PGRST202', 'Could not find the function public.inv_conteo_confirmar_fuera')).toMatch(/avisá al owner/)
    const raro = 'XX000: algo interno de postgres'
    for (const t of [textoErrorAprobar('XX000', raro), textoErrorConfirmar('XX000', raro)]) {
      expect(t).not.toContain(raro)
      expect(t).toMatch(/Probá de nuevo/)
    }
  })
})

describe('254 · «Pedir reconteo»', () => {
  const rc = { motivo: 'faltó un estante', en: '2026-12-14T15:00:00Z', por: { id: 'u-m', nombre: 'Mana F.' } }
  it('parsearRevision lee el reconteo (motivo, cuándo, quién); sin motivo no hay reconteo', () => {
    const [e] = parsearRevision([{ id: 'e', lugar_id: 'L', reconteo: rc }])
    expect(e.reconteo).toEqual(rc)
    expect(parsearRevision([{ id: 'e', lugar_id: 'L', reconteo: { motivo: '' } }])[0].reconteo).toBeNull()
    expect(parsearRevision([{ id: 'e', lugar_id: 'L' }])[0].reconteo).toBeNull()
  })
  it('un envío sin aprobar con reconteo pedido no se aprueba (se aprueba el nuevo)', () => {
    expect(puedeAprobar('manager', 'u-otro', [], envio({ reconteo: rc }))).toEqual({ ok: false, motivo: MOTIVO_RECONTEO_PEDIDO })
    expect(puedeAprobar('manager', 'u-otro', [], envio()).ok).toBe(true)
  })
  it('pide reconteo owner, manager o contador (307), del envío vigente, una sola vez; el barman no', () => {
    expect(puedePedirReconteo('owner', envio()).ok).toBe(true)
    expect(puedePedirReconteo('manager', envio({ aprobado_en: '2026-12-14T15:00:00Z' })).ok).toBe(true)
    expect(puedePedirReconteo('contador', envio()).ok).toBe(true)
    expect(puedePedirReconteo('barman', envio()).ok).toBe(false)
    expect(puedePedirReconteo('manager', envio({ estado: 'reemplazado' })).ok).toBe(false)
    expect(puedePedirReconteo('manager', envio({ tipo: 'prueba' })).ok).toBe(false)
    expect(puedePedirReconteo('manager', envio({ reconteo: rc })).ok).toBe(false)
    expect(puedePedirReconteo('manager', null).ok).toBe(false)
  })
  it('motivo: sin espacios de más, de 3 a 200 letras', () => {
    expect(motivoValido('  faltó  ')).toBe('faltó')
    expect(motivoValido('ab')).toBeNull()
    expect(motivoValido('   ')).toBeNull()
    expect(motivoValido('x'.repeat(201))).toBeNull()
    expect(motivoValido('x'.repeat(200))).toHaveLength(200)
  })
  it('errores de la base → texto claro, nunca crudo', () => {
    expect(textoErrorReconteo('P0001', 'la fecha de conteo 2026-12-14 ya cerró: el reconteo no podría entrar')).toMatch(/ya cerró/)
    expect(textoErrorReconteo('42501', 'pide reconteo el owner, el contador o el manager del local')).toBe('Piden reconteo el owner, el contador y el manager del local.')
    expect(textoErrorReconteo('22023', 'escribí el motivo del reconteo (de 3 a 200 letras)')).toMatch(/^Escribí el motivo/)
    expect(textoErrorReconteo('XX000', 'algo raro')).not.toMatch(/algo raro/)
    expect(textoErrorAprobar('P0001', 'se pidió reconteo de ese lugar: se aprueba el conteo nuevo')).toBe(MOTIVO_RECONTEO_PEDIDO)
  })
})

describe('textoErrorAprobar: nunca el error crudo', () => {
  it('I16, parcial, reemplazado y 42501 de otro local', () => {
    expect(textoErrorAprobar('42501', 'quien contó no aprueba su propio conteo (I16)')).toBe(MOTIVO_I16)
    expect(textoErrorAprobar('P0001', 'un conteo parcial no se aprueba (no ancla)')).toBe(MOTIVO_PARCIAL)
    expect(textoErrorAprobar('P0001', 'ese envío fue reemplazado: se aprueba el último')).toMatch(/actualizá/)
    expect(textoErrorAprobar('42501', 'aprueba owner o manager del local')).toBe('No podés aprobar conteos de este local.')
  })
})

describe('armarLugares', () => {
  it('vale el vigente no de prueba; sin envío = sin contar; un lugar de baja con envío aparece', () => {
    const cfg = [{ id: 'L1', nombre: 'A', orden: 1 }, { id: 'L2', nombre: 'B', orden: 2 }, { id: 'L3', nombre: 'C', orden: 3 }, { id: 'L4', nombre: 'D', orden: 4 }]
    const es = [
      envio({ id: 'v', lugar_id: 'L1', aprobado_en: 'x' }), envio({ id: 'r', lugar_id: 'L1', estado: 'reemplazado' }),
      envio({ id: 'p', lugar_id: 'L2', tipo: 'parcial' }), envio({ id: 's', lugar_id: 'L3' }),
      envio({ id: 'pr', lugar_id: 'L4', tipo: 'prueba' }), envio({ id: 'b', lugar_id: 'L9', lugar: 'Viejo' }),
    ]
    const r = armarLugares(cfg, es)
    expect(r.map(l => [l.lugar_id, l.estado])).toEqual([
      ['L1', 'aprobado'], ['L2', 'parcial'], ['L3', 'sin_aprobar'], ['L4', 'sin_contar'], ['L9', 'sin_aprobar']])
    expect(r[0].reemplazados).toBe(1)
    expect(r[4].deBaja).toBe(true)
  })
})

describe('armarDetalle: consumo = vez pasada + compras − contado; nunca un cero inventado', () => {
  const productos = [{ id: 'p1', nombre: 'Ron', unidad: 'botella' }, { id: 'p2', nombre: 'Harina', unidad: 'g' }, { id: 'p3', nombre: 'Gin', unidad: 'botella' }]
  const lin = (producto_id: string, cantidad: number, x = {}) => ({ producto_id, cantidad, gramos_confirmado: false, fuera_banda: false, fuera_confirmado: false, contado_en: null, ...x })
  const base = {
    productos, fecha: '2026-12-07', fechaPrevia: '2026-12-01',
    lineas: [lin('p1', 4), lin('p2', 2), lin('p3', 1, { fuera_banda: true, fuera_confirmado: true })],
    lineasPrevias: [lin('p1', 6), lin('p3', 5)],
    lugaresPorProducto: new Map([['p1', 1], ['p2', 1], ['p3', 1]]), compartidos: new Set<string>(),
    movimientos: [
      // del día de la vez pasada: cuenta (va después de ella)
      { producto_id: 'p1', cantidad: 2, tipo: 'compra', estado: 'vigente', fecha: '2026-12-01', recibido_en: null },
      // del día del conteo nuevo: NO cuenta (va después del nuevo)
      { producto_id: 'p1', cantidad: 10, tipo: 'compra', estado: 'vigente', fecha: '2026-12-07', recibido_en: null },
      // NC: resta
      { producto_id: 'p1', cantidad: -1, tipo: 'nc', estado: 'vigente', fecha: '2026-12-03', recibido_en: null },
      // emitida antes, recibida dentro (día CR de recibido_en: 23:30 CR del 2-dic = 05:30 UTC del 3)
      { producto_id: 'p1', cantidad: 3, tipo: 'compra', estado: 'vigente', fecha: '2026-11-20', recibido_en: '2026-12-03T05:30:00Z' },
      { producto_id: 'p1', cantidad: 9, tipo: 'compra', estado: 'a_confirmar', fecha: '2026-12-02', recibido_en: null },
      { producto_id: 'p3', cantidad: 1, tipo: 'merma', estado: 'vigente', fecha: '2026-12-02', recibido_en: null },
    ],
  }
  it('ventana [vez pasada, conteo), NC resta, recibido_en en día CR, a confirmar aparte', () => {
    const f = armarDetalle(base).find(x => x.producto_id === 'p1')!
    expect(f.compras).toBe(4)
    expect(f.aConfirmar).toBe(1)
    expect(f.consumo).toBe(6 + 4 - 4)
  })
  it('sin vez pasada del producto, con un tipo sin regla o en varios lugares: consumo null (—), nunca 0', () => {
    const fs = armarDetalle(base)
    expect(fs.find(x => x.producto_id === 'p2')!.consumo).toBeNull()
    expect(fs.find(x => x.producto_id === 'p3')!.consumo).toBeNull()
    expect(fs.find(x => x.producto_id === 'p3')!.sinRegla).toBe(1)
    const multi = armarDetalle({ ...base, lugaresPorProducto: new Map([['p1', 2]]) }).find(x => x.producto_id === 'p1')!
    expect(multi.consumo).toBeNull()
    const sinPrev = armarDetalle({ ...base, fechaPrevia: null, lineasPrevias: null })
    for (const f of sinPrev) { expect(f.compras).toBeNull(); expect(f.vezPasada).toBeNull(); expect(f.consumo).toBeNull() }
  })
  it('«ESPERADO» NUNCA ES 0: es «—» hasta que haya recetas', () => {
    for (const f of armarDetalle(base)) { expect(f.esperado).toBeNull(); expect(textoEsperado(f)).toBe('—') }
    expect(celda(null)).toBe('—')
    expect(celda(0)).toBe('0')
  })
  it('marcas: fuera de banda confirmado y «¿son gramos?» (g con número chico sin confirmar)', () => {
    const fs = armarDetalle(base)
    const p3 = fs.find(x => x.producto_id === 'p3')!
    expect([p3.fueraBanda, p3.fueraConfirmado]).toEqual([true, true])
    expect(fs.find(x => x.producto_id === 'p2')!.pareceKilos).toBe(true)
    expect(fs.find(x => x.producto_id === 'p1')!.pareceKilos).toBe(false)
  })
  it('vacío no es cero: un producto del lugar sin línea queda sin contado', () => {
    const f = armarDetalle({ ...base, lineas: [] }).find(x => x.producto_id === 'p1')!
    expect(f.contado).toBeNull()
    expect(f.consumo).toBeNull()
  })
})

describe('calendario y stock', () => {
  it('fechaCalendario = último lunes o día 1 (como _inv_conteo_fecha)', () => {
    expect(fechaCalendario('2026-12-10')).toBe('2026-12-07') // jueves → lunes 7
    expect(fechaCalendario('2026-12-07')).toBe('2026-12-07')
    expect(fechaCalendario('2026-12-03')).toBe('2026-12-01') // el lunes 30-nov es del mes anterior
    expect(fechaCalendario('2027-01-02')).toBe('2027-01-01')
  })
  it('llegoDespues (336): con hora de llegada manda la hora del conteo; sin ella, la fecha de la factura', () => {
    const m = (fecha: string, recibido_en: string | null) => ({ fecha, recibido_en })
    // contado el 7 a las 11:00 CR
    const once = '2026-12-07T17:00:00Z'
    expect(llegoDespues(m('2026-12-07', '2026-12-07T15:00:00Z'), '2026-12-07', once)).toBe(false)   // 09:00: ya estaba, aunque la factura sea de ese día
    expect(llegoDespues(m('2026-12-05', '2026-12-07T23:00:00Z'), '2026-12-07', once)).toBe(true)    // 17:00
    expect(llegoDespues(m('2026-12-07', null), '2026-12-07', once)).toBe(true)
    expect(llegoDespues(m('2026-12-06', null), '2026-12-07', once)).toBe(false)
    // conteo sin hora: el principio del día de Costa Rica (23:30 del 6 = 05:30 UTC del 7)
    expect(llegoDespues(m('2026-12-01', '2026-12-07T05:30:00Z'), '2026-12-07', null)).toBe(false)
    expect(llegoDespues(m('2026-12-01', '2026-12-07T06:00:00Z'), '2026-12-07', null)).toBe(true)
    // un número corregido días después: tope, el fin del día siguiente
    expect(llegoDespues(m('2026-12-05', '2026-12-09T15:00:00Z'), '2026-12-07', '2026-12-12T15:00:00Z')).toBe(true)
  })
  it('armarDetalle: la compra que llegó la mañana del conteo entra una sola vez, antes', () => {
    const una = (fechaPrevia: string, fecha: string) => armarDetalle({
      productos: [{ id: 'p', nombre: 'P', unidad: 'botella' }], fechaPrevia, fecha, lugaresPorProducto: new Map([['p', 1]]), compartidos: new Set(),
      lineas: [{ producto_id: 'p', cantidad: 5, gramos_confirmado: false, fuera_banda: false, fuera_confirmado: false, contado_en: `${fecha}T17:00:00Z` }],
      lineasPrevias: [{ producto_id: 'p', cantidad: 5, gramos_confirmado: false, fuera_banda: false, fuera_confirmado: false, contado_en: `${fechaPrevia}T17:00:00Z` }],
      movimientos: [{ producto_id: 'p', cantidad: 6, tipo: 'compra', estado: 'vigente', fecha: '2026-12-07', recibido_en: '2026-12-07T15:00:00Z' }],
    })[0].compras
    expect([una('2026-11-30', '2026-12-07'), una('2026-12-07', '2026-12-14')]).toEqual([6, 0])
  })
  it('estadoStock: negativo, sin total, sin regla, anclado', () => {
    const s = parsearStock({ local: 'x', area: 'barra', fecha: '2026-12-10', ultima_ancla: '2026-12-07', productos: [
      { producto_id: 'a', nombre: 'A', unidad: 'u', ancla: '2026-12-07', conteo: 1, flujos: -3, stock: -2, negativo: true, sin_total: false, sin_regla: 0, compras_a_confirmar: 0 },
      { producto_id: 'b', nombre: 'B', unidad: 'u', ancla: null, conteo: null, flujos: 0, stock: null, negativo: false, sin_total: true, sin_regla: 0, compras_a_confirmar: 2 },
      { producto_id: 'c', nombre: 'C', unidad: 'u', ancla: '2026-12-07', conteo: 1, flujos: 0, stock: null, negativo: false, sin_total: false, sin_regla: 1, compras_a_confirmar: 0 },
      { producto_id: 'd', nombre: 'D', unidad: 'u', ancla: '2026-12-07', conteo: 1, flujos: 0, stock: 1, negativo: false, sin_total: false, sin_regla: 0, compras_a_confirmar: 0 },
    ] })
    expect(s.productos.map(estadoStock)).toEqual(['negativo', 'sin_total', 'sin_regla', 'anclado'])
  })
  it('parsearRevision descarta filas sin id', () => {
    expect(parsearRevision([{ id: 'e', lugar_id: 'L' }, { lugar_id: 'L' }, null])).toHaveLength(1)
  })
})

describe('287 · marcaUnidadConfirmada', () => {
  it('g → «¿son gramos? confirmó que sí»; por paquete → «¿paquetes? confirmó N»; sin confirmar → nada', async () => {
    const { marcaUnidadConfirmada } = await import('./revisionLogica')
    expect(marcaUnidadConfirmada({ unidad: 'g', contado: 3, gramosConfirmado: true })).toBe('¿son gramos? confirmó que sí')
    expect(marcaUnidadConfirmada({ unidad: 'ud', contado: 4.5, gramosConfirmado: true })).toBe('¿paquetes? confirmó 4,5')
    expect(marcaUnidadConfirmada({ unidad: 'ud', contado: 6000, gramosConfirmado: false })).toBeNull()
  })
})
