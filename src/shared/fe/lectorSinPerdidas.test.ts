// Fase A · «Lector de FE sin pérdidas y sin ruido». Reproduce la FORMA de los casos del buzón real con datos 100 %
// FICTICIOS (cédulas de prueba, montos redondos, sin correos): del sobre que arma el script (base64) hasta lo que queda
// en una base falsa, pasando por `validarSobre` y `procesarSobre` como en la Edge.
//
// Muerden:
//   · volver a rechazar el sobre ENTERO por un XML mal codificado (T1, T2, contrato FE inválida);
//   · relajar UTF-8 para una FE (contrato: la FE con un byte inválido sigue siendo «error» de ESE ítem, 422);
//   · que una respuesta rara vuelva a dar 422 (T3, T4) o que una FE con cola deje de ser «roto».
import { describe, it, expect } from 'vitest'
import { procesarSobre } from './ingestaFe'
import { baseFalsa } from './ingestaFalsa.testutil'
import { CEDULA_RECEPTOR, claveFicticia, mensajeHaciendaFicticio, xmlFicticio } from './fixturasFe.testutil'
import { parsearFe } from './parseFe'
import { codigoHttp, decodificarItem, validarSobre, type SobreFe } from './sobreFe'
import { leerXml, raizDelPrefijo } from './xmlMini'

// ── armado de bytes ──────────────────────────────────────────────────────────────────────────────────────────────
const utf8 = (s: string) => new TextEncoder().encode(s)
/** Texto en UTF-8, pero cada «é» como UN byte Latin-1 (0xE9): lo que manda el proveedor que declara UTF-8. */
const conLatin1 = (s: string) => {
  const partes = s.split('é').map(utf8)
  const out: number[] = []
  partes.forEach((p, k) => { if (k) out.push(0xe9); out.push(...p) })
  return new Uint8Array(out)
}
const b64DeBytes = (b: Uint8Array) => {
  let bin = ''
  for (const x of b) bin += String.fromCharCode(x)
  return btoa(bin)
}
const b64 = (s: string) => b64DeBytes(utf8(s))

const sobreDe = (xmls: string[], lote = 'lote-fase-a-0001') => {
  const v = validarSobre({ fuente: 'prueba', lote, xmls: xmls.map(x => ({ b64: x })) })
  if (!v.ok) throw new Error(`sobre rechazado entero: ${v.error}`)
  return v.valor
}

// ── fixturas con la forma de los casos reales ────────────────────────────────────────────────────────────────────
const respuestaConDetalle = (clave: string, detalle: string) =>
  mensajeHaciendaFicticio(clave, '1').replace('<DetalleMensaje>Mensaje de prueba</DetalleMensaje>', `<DetalleMensaje>${detalle}</DetalleMensaje>`)

/** T2: 15 líneas, cada una con descuento. */
function fe15Descuentos() {
  const lineas = Array.from({ length: 15 }, () => ({ total: '1000.00000' }))
  return xmlFicticio({ clave: claveFicticia({ numero: 2 }), lineas, total: '15000.00000' })
    .replaceAll('<MontoDescuento>0.00000</MontoDescuento>', '<MontoDescuento>100.00000</MontoDescuento>')
}

/** T3: agua, 4 líneas en m³. */
function feAgua() {
  const lineas = Array.from({ length: 4 }, () => ({ total: '2500.00000' }))
  return xmlFicticio({ clave: claveFicticia({ numero: 3 }), lineas, total: '10000.00000' })
    .replaceAll('<UnidadMedida>Unid</UnidadMedida>', '<UnidadMedida>m³</UnidadMedida>')
}

const SEPARADOR_MIME = '\r\n\r\n------=_Part_0000_ficticio.0000000000000--\r\n'

/** T4: «respuesta» corta con `<clave>` en minúscula y estado «procesando». */
const respuestaProcesando = (clave: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<MensajeHacienda><clave>${clave}</clave><ind-estado>procesando</ind-estado></MensajeHacienda>`

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe('fase A — casos del buzón (forma real, datos ficticios)', () => {
  it('T1: FE v4.4 + MensajeHacienda aceptada con un byte Latin-1 → FE guardada, respuesta anotada, 200', async () => {
    const clave = claveFicticia()
    const resp = conLatin1(respuestaConDetalle(clave, 'Comprobante aceptado con éxito'))
    expect(new TextDecoder().decode(resp)).toContain('�')           // de verdad NO es UTF-8 válido
    const s = sobreDe([b64(xmlFicticio()), b64DeBytes(resp)])
    expect(s.xmls.map(x => x.ok)).toEqual([true, true])
    const b = baseFalsa()
    const r = await procesarSobre(s, b.deps)
    expect(r.status).toBe(200)
    expect(b.comprobantes.has(clave)).toBe(true)
    expect(b.respuestas.size).toBe(1)
    expect((b.respuestas.get(clave) as { detalle: string }).detalle).toContain('éxito')   // windows-1252 → «é» bien
    expect(r.cuerpo.resultados[1]).toMatchObject({ resultado: 'nuevo', motivo: expect.stringMatching(/windows-1252/) })
  })

  it('T2: FE de 15 líneas y 15 descuentos + respuesta Latin-1 → las 15 líneas guardadas, 200', async () => {
    const clave = claveFicticia({ numero: 2 })
    const s = sobreDe([b64(fe15Descuentos()), b64DeBytes(conLatin1(respuestaConDetalle(clave, 'Aceptado con éxito')))])
    const b = baseFalsa()
    const r = await procesarSobre(s, b.deps)
    expect(r.status).toBe(200)
    const p = b.comprobantes.get(clave)!
    expect(p.estado).toBe('ok')
    const lineas = p.lineas as { descuento: string }[]
    expect(lineas).toHaveLength(15)
    expect(lineas.every(l => l.descuento === '100.00000')).toBe(true)
    expect(b.respuestas.size).toBe(1)
  })

  it('T3: FE de agua (m³) + respuesta con separador MIME después del cierre → no 422, respuesta guardada con nota', async () => {
    const clave = claveFicticia({ numero: 3 })
    const s = sobreDe([b64(feAgua()), b64(mensajeHaciendaFicticio(clave) + SEPARADOR_MIME)])
    const b = baseFalsa()
    const r = await procesarSobre(s, b.deps)
    expect(r.status).toBe(200)
    expect((b.comprobantes.get(clave)!.lineas as { unidad: string }[]).map(l => l.unidad)).toEqual(['m³', 'm³', 'm³', 'm³'])
    expect(b.respuestas.size).toBe(1)
    expect(r.cuerpo.resultados[1].motivo).toMatch(/después del cierre/)
  })

  it('T4: FE + «respuesta» corta con <clave> minúscula y «procesando» → FE guardada, respuesta no_comprobante anotada, 200', async () => {
    const clave = claveFicticia({ numero: 4 })
    const corta = respuestaProcesando(clave)
    expect(utf8(corta).length).toBeLessThan(200)
    const s = sobreDe([b64(xmlFicticio({ clave })), b64(corta)])
    const b = baseFalsa()
    const r = await procesarSobre(s, b.deps)
    expect(r.status).toBe(200)
    expect(b.comprobantes.has(clave)).toBe(true)
    expect(r.cuerpo.resultados[1].resultado).toBe('no_comprobante')
    expect(b.bitacora).toEqual([expect.objectContaining({ resultado: 'no_comprobante', motivo: expect.stringMatching(/procesando/) })])
  })

  it('T11: la misma NC en dos correos → la segunda «duplicado», los dos 200 (fe-procesada), la clave queda una vez', async () => {
    const fac = claveFicticia({ numero: 10 })
    const nc = claveFicticia({ numero: 11, tipo: '03' })
    const xml = xmlFicticio({ raiz: 'NotaCreditoElectronica', clave: nc, referencia: fac })
    const b = baseFalsa()
    const r1 = await procesarSobre(sobreDe([b64(xml)], 'lote-fase-a-0011'), b.deps)
    const r2 = await procesarSobre(sobreDe([b64(xml)], 'lote-fase-a-0012'), b.deps)
    expect([r1.status, r2.status]).toEqual([200, 200])
    expect([r1.cuerpo.resultados[0].resultado, r2.cuerpo.resultados[0].resultado]).toEqual(['nuevo', 'duplicado'])
    expect(b.versiones.get(nc)!.size).toBe(1)
  })

  it('reproceso (criterio 5): el correo T1 dos veces → la clave queda UNA vez, la segunda es duplicado', async () => {
    const clave = claveFicticia()
    const items = [b64(xmlFicticio()), b64DeBytes(conLatin1(respuestaConDetalle(clave, 'aceptado con éxito')))]
    const b = baseFalsa()
    const r1 = await procesarSobre(sobreDe(items, 'lote-fase-a-0021'), b.deps)
    const r2 = await procesarSobre(sobreDe(items, 'lote-fase-a-0022'), b.deps)
    expect([r1.status, r2.status]).toEqual([200, 200])
    expect(b.comprobantes.size).toBe(1)
    expect(b.objetos.size).toBe(1)
    expect(r2.cuerpo.resultados.map(x => x.resultado)).toEqual(['duplicado', 'duplicado'])
  })
})

describe('fase A — contrato: la FE sigue siendo UTF-8 estricto', () => {
  it('FE con un byte inválido → «error» de ESE ítem (nunca leída con tolerancia); la otra FE del sobre entra; 422', async () => {
    const buena = xmlFicticio({ clave: claveFicticia({ numero: 30 }) })
    const mala = conLatin1(xmlFicticio({ clave: claveFicticia({ numero: 31 }) }).replace('Negocio de prueba', 'Negocio de prueba é'))
    const s = sobreDe([b64(buena), b64DeBytes(mala)])
    expect(s.xmls[1]).toEqual({ ok: false, motivo: 'el XML no es UTF-8 válido' })
    const b = baseFalsa()
    const r = await procesarSobre(s, b.deps)
    expect(r.status).toBe(422)
    expect(b.comprobantes.has(claveFicticia({ numero: 30 }))).toBe(true)
    expect(b.comprobantes.has(claveFicticia({ numero: 31 }))).toBe(false)
    expect(r.cuerpo.resultados[1]).toMatchObject({ resultado: 'error', motivo: 'el XML no es UTF-8 válido' })
    expect(r.cuerpo.resultados[1].es_respuesta).toBeUndefined()
  })
  it.each(['NotaCreditoElectronica', 'NotaDebitoElectronica', 'TiqueteElectronico', 'FacturaElectronicaCompra'])(
    '%s con un byte inválido → error del ítem', raiz => {
      const x = conLatin1(xmlFicticio({ raiz, referencia: claveFicticia() }).replace('Proveedor de prueba 1</Nombre>', 'Proveedor é</Nombre>'))
      expect(decodificarItem(b64DeBytes(x)).ok).toBe(false)
    })
  it('una FE que se disfraza con un comentario que dice MensajeHacienda sigue siendo estricta', () => {
    const x = conLatin1('<?xml version="1.0"?><!-- <MensajeHacienda> -->' + xmlFicticio().replace(/^<\?xml[^>]*\?>/, '').replace('Negocio', 'Negocioé'))
    expect(decodificarItem(b64DeBytes(x))).toEqual({ ok: false, motivo: 'el XML no es UTF-8 válido' })
  })
  it('segunda barrera: un ítem leído con tolerancia que resultara FE no entra (error, 422)', async () => {
    const b = baseFalsa()
    const s: SobreFe = { fuente: 'prueba', lote: 'lote-fase-a-0040', latido: false, sin_xml: false,
      xmls: [{ ok: true, texto: xmlFicticio(), tolerante: true, nota: 'x' }] }
    const r = await procesarSobre(s, b.deps)
    expect(r.status).toBe(422)
    expect(b.comprobantes.size).toBe(0)
    expect(b.objetos.size).toBe(0)
  })
  it('FE con texto después del cierre (como el separador MIME) sigue rota: la tolerancia es solo para respuestas', () => {
    const r = parsearFe(xmlFicticio() + SEPARADOR_MIME)
    expect(r).toMatchObject({ clase: 'roto' })
    expect((r as { es_respuesta?: true }).es_respuesta).toBeUndefined()
  })
})

describe('fase A — la falla es por XML, no por sobre', () => {
  it('base64 inválido en un ítem → ese ítem «error», el resto se procesa', async () => {
    const s = sobreDe([b64(xmlFicticio()), '%%%%'])
    expect(s.xmls[1]).toEqual({ ok: false, motivo: 'base64 inválido' })
    const b = baseFalsa()
    const r = await procesarSobre(s, b.deps)
    expect(b.comprobantes.size).toBe(1)
    expect(r.status).toBe(422)   // pudo ser una FE: el correo queda «fe-error» para que lo mire el contador
  })
  it('la forma del sobre se sigue validando entera (falta b64, más de 1 MB, demasiados)', () => {
    const ok = { b64: b64(xmlFicticio()) }
    expect(validarSobre({ fuente: 'x', lote: 'lote-fase-a-0050', xmls: [ok, {}] }).ok).toBe(false)
    expect(validarSobre({ fuente: 'x', lote: 'lote-fase-a-0050', xmls: [ok, { b64: 'A'.repeat(1_500_000) }] }).ok).toBe(false)
    expect(validarSobre({ fuente: 'x', lote: 'lote-fase-a-0050', xmls: Array(21).fill(ok) }).ok).toBe(false)
    expect(validarSobre({ fuente: 'X', lote: 'lote-fase-a-0050', xmls: [ok] }).ok).toBe(false)
  })
  it('respuesta ilegible aun con tolerancia: «error» en la bitácora pero no frena el correo (200)', async () => {
    const s = sobreDe([b64(xmlFicticio()), b64('<MensajeHacienda><Clave>sin cerrar')])
    const b = baseFalsa()
    const r = await procesarSobre(s, b.deps)
    expect(r.status).toBe(200)
    expect(r.cuerpo.resultados[1]).toMatchObject({ resultado: 'error', es_respuesta: true })
    expect(b.bitacora[0].resultado).toBe('error')
  })
  it('la base rechaza la respuesta (22P02): la FE ya entró → 200 (fe-procesada), error anotado', async () => {
    const b = baseFalsa({ errorDato: 'fe_respuesta_registrar' })
    const r = await procesarSobre(sobreDe([b64(xmlFicticio()), b64(mensajeHaciendaFicticio(claveFicticia()))]), b.deps)
    expect(r.status).toBe(200)
    expect(b.comprobantes.size).toBe(1)
    expect(b.bitacora).toEqual([expect.objectContaining({ resultado: 'error' })])
  })
})

describe('fase A — respuestas de Hacienda tolerantes (solo respuestas)', () => {
  it('sin Clave válida → no_comprobante con motivo (antes: roto → 422)', () => {
    const r = parsearFe(mensajeHaciendaFicticio('123'))
    expect(r).toMatchObject({ clase: 'no_comprobante', motivo: expect.stringMatching(/sin Clave válida/) })
  })
  it('«procesando» aun con Clave válida → no_comprobante', () => {
    const x = mensajeHaciendaFicticio(claveFicticia()).replace('<Mensaje>1</Mensaje>', '<Estado>Procesando</Estado>')
    expect(parsearFe(x)).toMatchObject({ clase: 'no_comprobante', motivo: expect.stringMatching(/procesando/) })
  })
  it('cola después del cierre: se lee la respuesta con sus datos y la nota', () => {
    const r = parsearFe(mensajeHaciendaFicticio(claveFicticia(), '3') + SEPARADOR_MIME)
    expect(r).toMatchObject({ clase: 'respuesta', respuesta: { mensaje: 'rechazado', receptor_cedula: CEDULA_RECEPTOR } })
    expect((r as { notas: string[] }).notas).toEqual(['texto después del cierre de MensajeHacienda descartado'])
  })
  it('cola con OTRO elemento después de la respuesta → error que frena el correo (422), no se descarta en silencio', async () => {
    const clave = claveFicticia({ numero: 5 })
    const r = parsearFe(mensajeHaciendaFicticio(clave) + '\n<FacturaElectronica><Clave>x</Clave></FacturaElectronica>')
    expect(r).toEqual({ clase: 'roto', motivo: 'contenido después de la respuesta' })
    const b = baseFalsa()
    const p = await procesarSobre(sobreDe([b64(xmlFicticio({ clave })), b64(mensajeHaciendaFicticio(clave) + SEPARADOR_MIME + '<Otro/>')]), b.deps)
    expect(p.status).toBe(422)
    expect(b.comprobantes.has(clave)).toBe(true)   // la FE del correo igual entró
    expect(p.cuerpo.resultados[1]).toMatchObject({ resultado: 'error', motivo: 'contenido después de la respuesta' })
    expect(p.cuerpo.resultados[1].es_respuesta).toBeUndefined()
  })
  it('respuesta normal: sin notas', () => {
    expect(parsearFe(mensajeHaciendaFicticio(claveFicticia()))).toMatchObject({ clase: 'respuesta', notas: [] })
  })
  it('leerXml estricto sigue rechazando la cola; cortado la marca', () => {
    expect(leerXml('<a/>\n--x--').ok).toBe(false)
    expect(leerXml('<a></a>\n--x--', { cortarTrasRaiz: true })).toMatchObject({ ok: true, cola: true, colaConMarcado: false })
    expect(leerXml('<a></a>\n<b/>', { cortarTrasRaiz: true })).toMatchObject({ ok: true, cola: true, colaConMarcado: true })
    expect(leerXml('<a></a>\n  ', { cortarTrasRaiz: true })).toMatchObject({ ok: true, cola: false })
  })
  it('raizDelPrefijo: BOM, declaración, comentarios y prefijo de espacio de nombres', () => {
    expect(raizDelPrefijo('﻿<?xml version="1.0"?>\n<!-- x --><ns:MensajeHacienda xmlns:ns="y">')).toBe('MensajeHacienda')
    expect(raizDelPrefijo('\xef\xbb\xbf<MensajeHacienda>')).toBe('MensajeHacienda')
    expect(raizDelPrefijo('<!-- <MensajeHacienda> --><FacturaElectronica>')).toBe('FacturaElectronica')
    expect(raizDelPrefijo('texto<MensajeHacienda>')).toBeNull()
    expect(raizDelPrefijo('<!DOCTYPE x><MensajeHacienda>')).toBeNull()
  })
})

describe('fase A — código HTTP dice la verdad', () => {
  it('error de una respuesta → 200; error de algo que pudo ser FE → 422; base caída → 500', () => {
    expect(codigoHttp([{ resultado: 'nuevo' }, { resultado: 'error', es_respuesta: true }], false)).toBe(200)
    expect(codigoHttp([{ resultado: 'nuevo' }, { resultado: 'error' }], false)).toBe(422)
    expect(codigoHttp([{ resultado: 'error', es_respuesta: true }], true)).toBe(500)
  })
})

describe('fase A — sin XML: categoría aparte, sin contenido', () => {
  it.each([['pdf', 'sin_xml_pdf'], ['imagen', 'sin_xml_imagen'], ['otro', 'sin_xml_otro']])('sin_xml_tipo %s → bitácora sin_xml con motivo %s', async (tipo, motivo) => {
    const v = validarSobre({ fuente: 'prueba', lote: 'lote-fase-a-0060', sin_xml: true, sin_xml_tipo: tipo })
    expect(v.ok).toBe(true)
    if (!v.ok) return
    const b = baseFalsa()
    const r = await procesarSobre(v.valor, b.deps)
    expect(r.status).toBe(200)
    expect(b.bitacora).toEqual([{ resultado: 'sin_xml', clave: null, motivo }])
  })
  it('script viejo (sin la categoría): sin_xml con motivo nulo, como antes', async () => {
    const v = validarSobre({ fuente: 'prueba', lote: 'lote-fase-a-0061', sin_xml: true })
    if (!v.ok) throw new Error('rechazado')
    const b = baseFalsa()
    await procesarSobre(v.valor, b.deps)
    expect(b.bitacora).toEqual([{ resultado: 'sin_xml', clave: null, motivo: null }])
  })
  it.each([
    ['categoría desconocida', { sin_xml: true, sin_xml_tipo: 'factura.pdf' }],
    ['categoría sin sin_xml', { xmls: [{ b64: b64(xmlFicticio()) }], sin_xml_tipo: 'pdf' }],
  ])('rechaza %s (nunca un nombre de archivo)', (_, extra) => {
    expect(validarSobre({ fuente: 'prueba', lote: 'lote-fase-a-0062', ...extra }).ok).toBe(false)
  })
})
