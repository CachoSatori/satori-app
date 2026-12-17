// F1 · parser de comprobantes de Hacienda (spec docs/inventario/SPEC-compras-stock-costos.md §4.4). Muestras FICTICIAS.
import { describe, it, expect } from 'vitest'
import { leerXml, textoDe } from './xmlMini'
import { fechaFeNormal, margenSuma, parsearFe, partesClave, sumaDecimal } from './parseFe'
import { codigoHttp, decodificarB64, rutaXml, TOPE_XMLS_POR_PEDIDO, validarSobre, type ResultadoIngesta } from './sobreFe'
import { b64, CEDULA_EMISOR, CEDULA_RECEPTOR, claveFicticia, mensajeHaciendaFicticio, mensajeReceptorFicticio, xmlFicticio } from './fixturasFe.testutil'

const comp = (xml: string) => {
  const r = parsearFe(xml)
  if (r.clase !== 'comprobante') throw new Error(`esperaba comprobante, vino ${r.clase}: ${JSON.stringify(r)}`)
  return r
}

describe('xmlMini — lector sin DTD', () => {
  it('lee elementos, atributos, prefijos, CDATA, comentarios y entidades predefinidas', () => {
    const l = leerXml('﻿<?xml version="1.0"?><a:R x="1 &amp; 2"><!-- c --><B>uno &lt;2&gt; &#65;&#x42;</B><C><![CDATA[<no>]]></C><D/></a:R>')
    expect(l.ok).toBe(true)
    if (!l.ok) return
    expect(l.raiz.nombre).toBe('R')
    expect(l.raiz.atributos.x).toBe('1 & 2')
    expect(textoDe(l.raiz, 'B')).toBe('uno <2> AB')
    expect(textoDe(l.raiz, 'C')).toBe('<no>')
    expect(textoDe(l.raiz, 'D')).toBeNull()
  })
  it.each([
    ['DTD', '<!DOCTYPE r [<!ENTITY x SYSTEM "file:///etc/passwd">]><r>&x;</r>'],
    ['entidad desconocida', '<r>&x;</r>'],
    ['& suelto', '<r>a & b</r>'],
    ['sin cerrar', '<r><a></r>'],
    ['cierre cruzado', '<r><a></b></r>'],
    ['dos raíces', '<r/><s/>'],
    ['vacío', '   '],
    ['texto fuera', 'hola <r/>'],
    ['basura', '%PDF-1.4 binario'],
  ])('rechaza %s sin tirar', (_, x) => {
    expect(leerXml(x).ok).toBe(false)
  })
  it('DTD o ENTITY en cualquier lugar: se corta ANTES de leer, con motivo explícito (aunque venga después de la raíz)', () => {
    const l1 = leerXml('<!DOCTYPE r [<!ENTITY x SYSTEM "file:///etc/passwd">]><r>&x;</r>')
    const l2 = leerXml('<r><a/></r><!ENTITY x "y">')
    expect(l1.ok || l1.motivo).toMatch(/DTD/)
    expect(l2.ok || l2.motivo).toMatch(/DTD/)
  })
  it('tope de profundidad', () => {
    expect(leerXml('<a>'.repeat(70) + '</a>'.repeat(70)).ok).toBe(false)
  })
})

describe('parsearFe — factura v4.4', () => {
  const r = comp(xmlFicticio())
  it('cabecera', () => {
    expect(r.estado).toBe('ok')
    expect(r.motivos).toEqual([])
    const c = r.comprobante
    expect(c.clave).toBe(claveFicticia())
    expect(c.tipo).toBe('factura')
    expect(c.version).toBe('4.4')
    expect(c.consecutivo).toBe('00100001010000000001')
    expect(c.fecha_emision).toBe('2026-11-30T09:15:00-06:00')
    expect(c.emisor_cedula).toBe(CEDULA_EMISOR)
    expect(c.emisor_nombre).toBe('Proveedor de prueba 1')
    expect(c.receptor_cedula).toBe(CEDULA_RECEPTOR)
    expect(c.receptor_nombre).toBe('Negocio de prueba')
    expect(c.condicion_venta).toBe('02')
    expect(c.plazo_credito).toBe('30')
    expect(c.medio_pago).toBe('04')
    expect(c.moneda).toBe('CRC')
    expect(c.tipo_cambio).toBe('1.00000')
    expect(c.total_comprobante).toBe('10000.00000')
    expect(c.total_impuesto).toBe('650.00000')
    expect(c.ref_clave).toBeNull()
  })
  it('líneas: CABYS, código comercial (el de tipo 01), detalle, cantidad, unidad, precio, impuestos', () => {
    expect(r.lineas).toHaveLength(2)
    const [a, b] = r.lineas
    expect(a).toMatchObject({
      numero_linea: 1, cabys: '1234567890123', codigo_comercial_tipo: '01', codigo_comercial: 'ABC-24',
      detalle: 'Producto A caja 24 Ud & más', cantidad: '3.000', unidad: 'Unid', unidad_comercial: 'caja',
      precio_unitario: '1000.00000', monto_total: '3000.00000', descuento: '0.00000', subtotal: '3000.00000',
      impuesto_codigo: '01', impuesto_tarifa: '13.00', impuesto_monto: '650.00000', impuesto_neto: '650.00000',
      total_linea: '5650.00000',
    })
    expect(b.codigo_comercial).toBeNull()
    expect(b.impuesto_monto).toBeNull()
  })
  it('la firma ds:Signature y elementos nuevos (ProveedorSistemas) se ignoran', () => {
    expect(r.motivos).toEqual([])
  })
})

describe('parsearFe — versiones tolerantes', () => {
  it('v4.3: Codigo como CABYS, MedioPago en la cabecera, TipoDoc', () => {
    const r = comp(xmlFicticio({ version: '4.3', raiz: 'NotaCreditoElectronica', referencia: claveFicticia({ numero: 9 }) }))
    expect(r.estado).toBe('ok')
    expect(r.comprobante.version).toBe('4.3')
    expect(r.lineas[0].cabys).toBe('1234567890123')
    expect(r.comprobante.medio_pago).toBe('04')
    expect(r.comprobante.ref_tipo_doc).toBe('01')
  })
  it('versión desconocida → revisar, sin perder los datos', () => {
    const r = comp(xmlFicticio({ version: '9.9' }))
    expect(r.estado).toBe('revisar')
    expect(r.motivos.join()).toMatch(/versión no reconocida/)
    expect(r.lineas).toHaveLength(2)
  })
  it('sin moneda = colones (v4.3 la permitía ausente), sin revisión', () => {
    const r = comp(xmlFicticio({ moneda: null }))
    expect(r.comprobante.moneda).toBe('CRC')
    expect(r.comprobante.tipo_cambio).toBe('1')
    expect(r.estado).toBe('ok')
  })
  it('moneda ilegible → XXX y revisar (la base la acepta; no se pierde)', () => {
    const r = comp(xmlFicticio({ moneda: 'colones' }))
    expect(r.comprobante.moneda).toBe('XXX')
    expect(r.estado).toBe('revisar')
  })
  it('moneda no prevista → revisar', () => {
    expect(comp(xmlFicticio({ moneda: 'JPY' })).motivos.join()).toMatch(/moneda no prevista/)
  })
  it('moneda no prevista: no se le aplica rango (ya está a revisar por la moneda)', () => {
    const r = comp(xmlFicticio({ moneda: 'JPY', tipoCambio: '3.40000' }))
    expect(r.estado).toBe('revisar')
    expect(r.motivos.join()).not.toMatch(/tipo de cambio/)
  })
  it('raíz nueva con Clave (p. ej. un recibo de pago v4.4) → «otro», a revisar', () => {
    const r = comp(xmlFicticio({ raiz: 'ReciboElectronicoPago' }))
    expect(r.comprobante.tipo).toBe('otro')
    expect(r.estado).toBe('revisar')
  })
  it('elemento desconocido se ignora', () => {
    expect(comp(xmlFicticio({ extra: '<OtroNuevo><X>1</X></OtroNuevo>' })).estado).toBe('ok')
  })
})

describe('parsearFe — nota de crédito', () => {
  it('lleva la clave de la factura que corrige, el código y la razón', () => {
    const fac = claveFicticia({ numero: 7 })
    const r = comp(xmlFicticio({ raiz: 'NotaCreditoElectronica', clave: claveFicticia({ numero: 8, tipo: '03' }), referencia: fac }))
    expect(r.comprobante.tipo).toBe('nota_credito')
    expect(r.comprobante.ref_clave).toBe(fac)
    expect(r.comprobante.ref_codigo).toBe('01')
    expect(r.comprobante.ref_razon).toBe('Anula documento de prueba')
    expect(r.comprobante.ref_tipo_doc).toBe('01')
    expect(r.estado).toBe('ok')
  })
  it('212: guarda TODAS las referencias (0, 1, 10; la 11.ª no entra y queda el motivo); v4.3 lee TipoDoc y FechaEmision', () => {
    const fac = claveFicticia({ numero: 7 })
    const una = comp(xmlFicticio({ raiz: 'NotaCreditoElectronica', clave: claveFicticia({ numero: 8, tipo: '03' }), referencia: fac }))
    expect(una.comprobante.referencias).toEqual([{ tipo_doc: '01', numero: fac, fecha: '2026-11-30T08:00:00-06:00', codigo: '01', razon: 'Anula documento de prueba' }])
    expect(comp(xmlFicticio()).comprobante.referencias).toEqual([])
    const refXml = (k: number) => `<InformacionReferencia><TipoDocIR>01</TipoDocIR><Numero>${claveFicticia({ numero: 100 + k })}</Numero><FechaEmisionIR>2026-11-30T08:00:00-06:00</FechaEmisionIR><Codigo>06</Codigo><Razon>Devolución ${k}</Razon></InformacionReferencia>`
    const diez = comp(xmlFicticio({ raiz: 'NotaCreditoElectronica', clave: claveFicticia({ numero: 9, tipo: '03' }), referencia: fac,
                                    extra: Array.from({ length: 9 }, (_, k) => refXml(k)).join('') }))
    expect(diez.comprobante.referencias).toHaveLength(10)
    expect(diez.comprobante.referencias[9].razon).toBe('Devolución 8')
    expect(diez.motivos.join()).not.toMatch(/InformacionReferencia/)
    const once = comp(xmlFicticio({ raiz: 'NotaCreditoElectronica', clave: claveFicticia({ numero: 9, tipo: '03' }), referencia: fac,
                                    extra: Array.from({ length: 10 }, (_, k) => refXml(k)).join('') }))
    expect(once.comprobante.referencias).toHaveLength(10)
    expect(once.motivos.join()).toMatch(/11 InformacionReferencia: se guardan las 10 primeras/)
    expect(once.comprobante.ref_clave).toBe(fac)   // ref_* sigue siendo la primera
    const v43 = comp(xmlFicticio({ raiz: 'NotaCreditoElectronica', version: '4.3', clave: claveFicticia({ numero: 8, tipo: '03' }), referencia: fac }))
    expect(v43.comprobante.referencias[0].tipo_doc).toBe('01')
  })
  it('nota sin referencia → revisar', () => {
    const r = comp(xmlFicticio({ raiz: 'NotaCreditoElectronica' }))
    expect(r.estado).toBe('revisar')
    expect(r.motivos.join()).toMatch(/InformacionReferencia/)
  })
})

describe('parsearFe — controles (lo dudoso va a revisar, nunca se descarta)', () => {
  it('la suma de líneas no calza', () => {
    const r = comp(xmlFicticio({ total: '10100.00000' }))
    expect(r.estado).toBe('revisar')
    expect(r.motivos).toContain('la suma de las líneas no calza con el total')
  })
  it('redondeo dentro del margen pasa', () => {
    expect(comp(xmlFicticio({ total: '10000.90000' })).estado).toBe('ok')
    expect(margenSuma(10000)).toBe(10)
    expect(margenSuma(100)).toBe(1)
  })
  it('fecha de la clave distinta de FechaEmision', () => {
    const r = comp(xmlFicticio({ fecha: '2026-12-01T09:15:00-06:00' }))
    expect(r.motivos).toContain('la fecha de la clave no coincide con FechaEmision')
  })
  it('sin receptor (tiquete) → revisar', () => {
    const r = comp(xmlFicticio({ raiz: 'TiqueteElectronico', receptor: null }))
    expect(r.comprobante.tipo).toBe('tiquete')
    expect(r.comprobante.receptor_cedula).toBeNull()
    expect(r.comprobante.receptor_nombre).toBeNull()
    expect(r.motivos).toContain('sin cédula del receptor')
  })
  it('(mig 275) nombre del receptor con la cuenta entre paréntesis: tal cual, espacios juntados, tope 200', () => {
    expect(comp(xmlFicticio({ receptorNombre: 'SOCIEDAD FICTICIA  LIMITADA ( CUENTA A )' })).comprobante.receptor_nombre)
      .toBe('SOCIEDAD FICTICIA LIMITADA ( CUENTA A )')
    expect(comp(xmlFicticio({ receptorNombre: 'N'.repeat(250) })).comprobante.receptor_nombre).toHaveLength(200)
  })
  it('número mal escrito → revisar con el campo', () => {
    const r = comp(xmlFicticio({ lineas: [{ total: '10.000,00' }], total: '10000.00000' }))
    expect(r.estado).toBe('revisar')
    expect(r.motivos.join()).toMatch(/MontoTotalLinea/)
  })
  it('sin líneas → revisar', () => {
    expect(comp(xmlFicticio({ lineas: [] })).motivos).toContain('sin líneas de detalle')
  })
  it('clave con letras (cédula alfanumérica, v4.4 nov-2026) entra a revisar, no se pierde', () => {
    const k = claveFicticia({ emisor: '3101A0000100' })
    const r = comp(xmlFicticio({ clave: k }))
    expect(r.comprobante.clave).toBe(k)
    expect(r.estado).toBe('revisar')
  })
  it('AUD-282: cédula del emisor de la clave distinta de Emisor/Identificacion/Numero → revisar con motivo (no se descarta)', () => {
    const r = comp(xmlFicticio({ emisorNumero: '999000000002' }))
    expect(r.estado).toBe('revisar')
    expect(r.motivos).toEqual(['la cédula del emisor de la clave no coincide con Emisor/Identificacion/Numero'])
    expect(r.lineas).toHaveLength(2)
  })
  it('AUD-282: la cédula del cuerpo va sin el cero a la izquierda que rellenan la clave → ok', () => {
    const k = claveFicticia({ emisor: '099900000001' })
    const r = comp(xmlFicticio({ clave: k, emisorNumero: '99900000001' }))   // 11 dígitos con 9: ninguna identificación real
    expect(r.motivos).toEqual([])
    expect(r.estado).toBe('ok')
    expect(r.comprobante.emisor_cedula).toBe('99900000001')
  })
  it('AUD-282: consecutivo de la clave distinto de NumeroConsecutivo → revisar con motivo', () => {
    const r = comp(xmlFicticio({ consecutivo: '00100001010000000002' }))
    expect(r.estado).toBe('revisar')
    expect(r.motivos).toEqual(['el consecutivo de la clave no coincide con NumeroConsecutivo'])
    expect(r.comprobante.consecutivo).toBe('00100001010000000002')   // se guarda lo del XML: la prueba queda a la vista
  })
  it('AUD-282: clave y cuerpo coherentes (factura y NC con otro consecutivo) → sin motivo de clave', () => {
    const nc = comp(xmlFicticio({ raiz: 'NotaCreditoElectronica', clave: claveFicticia({ numero: 8, tipo: '03' }), referencia: claveFicticia({ numero: 7 }) }))
    expect(nc.comprobante.consecutivo).toBe('00100001030000000008')
    expect(nc.motivos).toEqual([])
  })
  it('las partes de la clave', () => {
    const p = partesClave(claveFicticia())
    expect([p.pais, p.dia, p.mes, p.anio2, p.emisor, p.situacion]).toEqual(['506', '30', '11', '26', CEDULA_EMISOR, '1'])
  })
})

describe('parsearFe — XML roto o que no es comprobante', () => {
  it('XML roto → roto, con motivo', () => {
    const r = parsearFe(xmlFicticio().slice(0, 500))
    expect(r.clase).toBe('roto')
  })
  it('comprobante sin Clave → roto (sin clave no hay idempotencia)', () => {
    expect(parsearFe(xmlFicticio({ clave: null })).clase).toBe('roto')
  })
  it('Clave de largo equivocado → roto', () => {
    expect(parsearFe(xmlFicticio({ clave: '506123' })).clase).toBe('roto')
  })
  it('un XML cualquiera → no_comprobante', () => {
    expect(parsearFe('<?xml version="1.0"?><rss><channel/></rss>')).toEqual({ clase: 'no_comprobante', raiz: 'rss' })
  })
  it('MensajeReceptor (aceptación propia) → no_comprobante', () => {
    expect(parsearFe('<MensajeReceptor><NumeroCedulaEmisor>1</NumeroCedulaEmisor></MensajeReceptor>').clase).toBe('no_comprobante')
  })
  it('AUD-279: MensajeReceptor CON Clave de 50 (como manda el anexo v4.4) → no_comprobante, nunca un comprobante «otro»', () => {
    const k = claveFicticia()
    expect(k).toMatch(/^\d{50}$/)
    for (const v of ['4.4', '4.3'] as const) {
      expect(parsearFe(mensajeReceptorFicticio(k, v))).toEqual({ clase: 'no_comprobante', raiz: 'MensajeReceptor', motivo: 'mensaje del receptor, no es comprobante' })
    }
  })
  it('XML con DTD (XXE) → roto, sin leer la entidad', () => {
    const x = xmlFicticio().replace('<?xml version="1.0" encoding="utf-8"?>', '<?xml version="1.0"?><!DOCTYPE f [<!ENTITY e SYSTEM "file:///etc/passwd">]>')
    expect(parsearFe(x).clase).toBe('roto')
  })
})

describe('parsearFe — respuesta de Hacienda', () => {
  it.each([['1', 'aceptado'], ['2', 'parcial'], ['3', 'rechazado'], ['9', 'desconocido']])('Mensaje %s → %s', (m, esperado) => {
    const r = parsearFe(mensajeHaciendaFicticio(claveFicticia(), m))
    expect(r.clase).toBe('respuesta')
    if (r.clase === 'respuesta') {
      expect(r.respuesta.mensaje).toBe(esperado)
      expect(r.respuesta.clave).toBe(claveFicticia())
      expect(r.respuesta.receptor_cedula).toBe(CEDULA_RECEPTOR)
    }
  })
})

describe('sumaDecimal — sin float', () => {
  it('suma exacta', () => {
    expect(sumaDecimal(['0.1', '0.2'])).toBe('0.3')
    expect(sumaDecimal(['650.00000', '-0.5'])).toBe('649.50000')
    expect(sumaDecimal(['-1', '0.25'])).toBe('-0.75')
  })
})

describe('sobreFe — lo que manda el script', () => {
  const xml = xmlFicticio()
  it('acepta un correo con XML y los decodifica (UTF-8 con tildes)', () => {
    const v = validarSobre({ fuente: 'santa-teresa', lote: 'lote-prueba-0001', xmls: [{ b64: b64(xml) }] })
    expect(v.ok).toBe(true)
    if (v.ok) expect(v.valor.xmls[0]).toEqual({ ok: true, texto: xml, tolerante: false, nota: null })
  })
  it('latido sin XML', () => {
    expect(validarSobre({ fuente: 'santa-teresa', latido: true })).toMatchObject({ ok: true, valor: { latido: true } })
  })
  it('sin_xml: solo el conteo', () => {
    expect(validarSobre({ fuente: 'x1', lote: 'lote-prueba-0002', sin_xml: true })).toMatchObject({ ok: true, valor: { sin_xml: true, xmls: [] } })
  })
  it.each([
    ['sin fuente', { lote: 'lote-prueba-0003', xmls: [{ b64: b64(xml) }] }],
    ['fuente con mayúsculas', { fuente: 'Santa', lote: 'lote-prueba-0003', xmls: [{ b64: b64(xml) }] }],
    ['sin lote', { fuente: 'x', xmls: [{ b64: b64(xml) }] }],
    ['sin XML', { fuente: 'x', lote: 'lote-prueba-0003', xmls: [] }],
    ['sin_xml con XML', { fuente: 'x', lote: 'lote-prueba-0003', sin_xml: true, xmls: [{ b64: b64(xml) }] }],
    ['demasiados', { fuente: 'x', lote: 'lote-prueba-0003', xmls: Array(TOPE_XMLS_POR_PEDIDO + 1).fill({ b64: b64(xml) }) }],
    ['XML de más de 1 MB', { fuente: 'x', lote: 'lote-prueba-0003', xmls: [{ b64: 'A'.repeat(1_500_000) }] }],
    ['no es objeto', [1, 2]],
  ])('rechaza %s', (_, body) => {
    expect(validarSobre(body).ok).toBe(false)
  })
  it('base64 de bytes que no son UTF-8 → null (no se «arregla» en silencio)', () => {
    expect(decodificarB64(btoa('\xff\xfe\xfa'))).toBeNull()
  })
  it('código HTTP: 200 todo guardado · 422 algún XML ilegible · 500 falla de base', () => {
    const r = (...xs: ResultadoIngesta[]) => xs.map(resultado => ({ resultado }))
    expect(codigoHttp(r('nuevo', 'duplicado', 'no_comprobante', 'revisar'), false)).toBe(200)
    expect(codigoHttp(r('nuevo', 'error'), false)).toBe(422)
    expect(codigoHttp(r('nuevo'), true)).toBe(500)
  })
  it('ruta del XML por año y mes de la clave, con el sha del XML (mig 201)', () => {
    const sha = 'ab'.repeat(32)
    expect(rutaXml(claveFicticia(), sha)).toBe(`2026/11/${claveFicticia()}/${sha}.xml`)
    expect(rutaXml(claveFicticia(), sha)).toMatch(new RegExp(`/${sha}\\.xml$`))
  })
  it('ruta sin un sha válido: tira (nunca una ruta compartida por dos XML)', () => {
    expect(() => rutaXml(claveFicticia(), '')).toThrow()
    expect(() => rutaXml(claveFicticia(), 'AB'.repeat(32))).toThrow()
  })
})

describe('parsearFe — fecha', () => {
  it.each([
    ['2026-11-30T09:15:00', '2026-11-30T09:15:00-06:00', '2026-11-30T15:15:00.000Z'],
    ['2026-11-30T09:15:00.123', '2026-11-30T09:15:00.123-06:00', '2026-11-30T15:15:00.123Z'],
    ['2026-11-30T09:15', '2026-11-30T09:15-06:00', '2026-11-30T15:15:00.000Z'],
  ])('FechaEmision sin zona (%s) → hora de CR con -06:00, ok (v4.4 real la manda así)', (f, esperado, utc) => {
    const r = comp(xmlFicticio({ fecha: f }))
    expect(r.comprobante.fecha_emision).toBe(esperado)
    expect(r.estado).toBe('ok')
    expect(r.motivos).toEqual([])
    expect(new Date(r.comprobante.fecha_emision!).toISOString()).toBe(utc)   // 09:15 en CR = 15:15 UTC
  })
  it.each(['2026-11-30T09:15:00-06:00', '2026-11-30T15:15:00Z', '2026-11-30T09:15:00.5-06:00'])(
    'FechaEmision con zona (%s) → se guarda tal cual, ok', f => {
      const r = comp(xmlFicticio({ fecha: f }))
      expect(r.comprobante.fecha_emision).toBe(f)
      expect(r.estado).toBe('ok')
    })
  it.each(['30/11/2026 09:15', '2026-11-30 09:15:00', '2026-11-30', '2026-11-30T09:15:00-0600', '2026-11-30T09:15:00GMT'])(
    'FechaEmision con formato raro (%s) → revisar y sin fecha', f => {
      const r = comp(xmlFicticio({ fecha: f }))
      expect(r.estado).toBe('revisar')
      expect(r.comprobante.fecha_emision).toBeNull()
      expect(r.motivos).toContain('FechaEmision con formato desconocido')
    })
  it('sin zona igual controla la fecha de la clave', () => {
    const r = comp(xmlFicticio({ fecha: '2026-11-29T09:15:00' }))
    expect(r.comprobante.fecha_emision).toBe('2026-11-29T09:15:00-06:00')
    expect(r.motivos).toContain('la fecha de la clave no coincide con FechaEmision')
  })
  it('sin zona e imposible → revisar con fecha nula', () => {
    const r = comp(xmlFicticio({ fecha: '2026-11-31T09:15:00' }))
    expect(r.comprobante.fecha_emision).toBeNull()
    expect(r.motivos).toContain('FechaEmision imposible (mes, día u hora fuera de rango)')
  })
  it.each(['2026-13-30T09:15:00-06:00', '2026-11-32T09:15:00-06:00', '2026-02-29T09:15:00-06:00', '2026-11-00T09:15:00-06:00',
    '2026-11-30T25:15:00-06:00', '2026-11-30T09:61:00-06:00'])(
    'formato válido pero fecha imposible (%s) → revisar con fecha nula, no error', f => {
      const r = parsearFe(xmlFicticio({ fecha: f }))
      expect(r.clase).toBe('comprobante')
      if (r.clase !== 'comprobante') return
      expect(r.estado).toBe('revisar')
      expect(r.comprobante.fecha_emision).toBeNull()
      expect(r.motivos).toContain('FechaEmision imposible (mes, día u hora fuera de rango)')
    })
  // H1 (auditoría 16-dic): emisores de servicios con fracción de 7 dígitos y zona (.NET «o»; la zona puede ser -07/-08) o
  // de 9 dígitos sin zona. Ejemplos FICTICIOS con la misma forma que los reales.
  it.each([
    ['2026-11-30T09:15:00.1234567-06:00', '2026-11-30T09:15:00.123456-06:00', '2026-11-30T15:15:00.123Z'],
    ['2026-11-30T07:15:00.9999999-08:00', '2026-11-30T07:15:00.999999-08:00', '2026-11-30T15:15:00.999Z'],   // trunca, no redondea
    ['2026-11-30T09:15:00.123456789', '2026-11-30T09:15:00.123456-06:00', '2026-11-30T15:15:00.123Z'],      // sin zona = CR
    ['2026-11-30T15:15:00.12345678Z', '2026-11-30T15:15:00.123456Z', '2026-11-30T15:15:00.123Z'],
    ['2026-11-30T09:15:00.1234567', '2026-11-30T09:15:00.123456-06:00', '2026-11-30T15:15:00.123Z'],
  ])('FechaEmision con fracción de 7 a 9 dígitos (%s) → ok, truncada a 6, hora correcta', (f, esperado, utc) => {
    const r = comp(xmlFicticio({ fecha: f }))
    expect(r.comprobante.fecha_emision).toBe(esperado)
    expect(r.estado).toBe('ok')
    expect(r.motivos).toEqual([])
    expect(new Date(r.comprobante.fecha_emision!).toISOString()).toBe(utc)
  })
  it.each([
    '2026-11-30T09:15:00.1234567890',     // 10 dígitos
    '2026-11-30T09:15:00.',               // punto sin dígitos
    '2026-11-30T09:15.1234567',           // fracción sin segundos
    '2026-11-30T09:15:00,1234567',        // coma decimal
    '2026-11-30T09:15:00.1234567-0600',   // zona sin dos puntos
    '2026-11-30T09:15:00.1234567 -06:00', // espacio antes de la zona
    '2026-11-30T09:15:00.12a4567',        // letra en la fracción
    '2026-11-30T09:15:00.1234567-06:00x', // cola
    '2026-11-30T09:15:00.123456789Z+01:00',
  ])('fracción larga mal armada (%s) → sigue en revisar y sin fecha', f => {
    const r = comp(xmlFicticio({ fecha: f }))
    expect(r.estado).toBe('revisar')
    expect(r.comprobante.fecha_emision).toBeNull()
    expect(r.motivos).toContain('FechaEmision con formato desconocido')
  })
  it('fracción de 9 dígitos con fecha imposible o día distinto de la clave: los controles siguen', () => {
    const imposible = comp(xmlFicticio({ fecha: '2026-11-31T09:15:00.123456789' }))
    expect(imposible.comprobante.fecha_emision).toBeNull()
    expect(imposible.motivos).toContain('FechaEmision imposible (mes, día u hora fuera de rango)')
    const otroDia = comp(xmlFicticio({ fecha: '2026-11-29T09:15:00.1234567-06:00' }))
    expect(otroDia.comprobante.fecha_emision).toBe('2026-11-29T09:15:00.123456-06:00')
    expect(otroDia.motivos).toContain('la fecha de la clave no coincide con FechaEmision')
  })
  it('fechaFeNormal: lo que ya entraba no cambia; solo trunca la fracción larga y agrega -06:00 sin zona', () => {
    expect(fechaFeNormal('2026-11-30T09:15:00-06:00')).toBe('2026-11-30T09:15:00-06:00')
    expect(fechaFeNormal('2026-11-30T09:15:00.123456Z')).toBe('2026-11-30T09:15:00.123456Z')
    expect(fechaFeNormal('2026-11-30T09:15')).toBe('2026-11-30T09:15-06:00')
    expect(fechaFeNormal('2026-11-30T09:15:00.5')).toBe('2026-11-30T09:15:00.5-06:00')
    expect(fechaFeNormal('2026-11-30T09:15:00.123456789+01:00')).toBe('2026-11-30T09:15:00.123456+01:00')
  })
  it('29 de febrero bisiesto y 31 de diciembre siguen siendo válidos', () => {
    for (const f of ['2028-02-29T09:15:00-06:00', '2026-12-31T23:59:59Z']) {
      const r = parsearFe(xmlFicticio({ fecha: f }))
      if (r.clase !== 'comprobante') throw new Error('no es comprobante')
      expect(r.comprobante.fecha_emision).toBe(f)
      expect(r.motivos).not.toContain('FechaEmision imposible (mes, día u hora fuera de rango)')
    }
  })
})

describe('fixturas: la cédula del emisor no puede ser real (repo público)', () => {
  it('12 dígitos que empiezan con 9: ni física, ni jurídica (3-xxx), ni DIMEX (1…), ni NITE', () => {
    expect(CEDULA_EMISOR).toMatch(/^9\d{11}$/)
    const sinCeros = CEDULA_EMISOR.replace(/^0+/, '')
    expect(sinCeros).not.toMatch(/^3\d{9}$/)          // jurídica
    expect(sinCeros).not.toMatch(/^[1-9]\d{8}$/)      // física
    expect(sinCeros).not.toMatch(/^1\d{10,11}$/)      // DIMEX
    expect(sinCeros).not.toMatch(/^\d{10}$/)          // NITE
    expect(partesClave(claveFicticia()).emisor).toBe(CEDULA_EMISOR)
  })
})

// Hallazgo 267 / G017-02: una FE en USD con tipo de cambio ~3,4 entró «ok» y su costo quedó ~130 veces abajo.
describe('parsearFe — cordura del tipo de cambio (267)', () => {
  const caso = (moneda: string | null, tipoCambio: string | null | undefined) => comp(xmlFicticio({ moneda, tipoCambio }))
  it.each([
    ['USD', '3.41700', 'tipo de cambio fuera de rango: 3.41700 para USD'],
    ['USD', '0.00196', 'tipo de cambio fuera de rango: 0.00196 para USD'],
    ['USD', '1.00000', 'tipo de cambio fuera de rango: 1.00000 para USD'],
    ['USD', '5100.00000', 'tipo de cambio fuera de rango: 5100.00000 para USD'],
    ['EUR', '5.80000', 'tipo de cambio fuera de rango: 5.80000 para EUR'],
    ['CRC', '500.00000', 'tipo de cambio fuera de rango: 500.00000 para CRC (debe ser 1)'],
    ['CRC', '0.50000', 'tipo de cambio fuera de rango: 0.50000 para CRC (debe ser 1)'],
  ])('%s con %s → revisar con motivo claro', (moneda, tc, motivo) => {
    const r = caso(moneda, tc)
    expect(r.estado).toBe('revisar')
    expect(r.motivos).toEqual([motivo])
    expect(r.comprobante.tipo_cambio).toBe(tc)   // se guarda lo que dice el XML: la prueba del error queda a la vista
  })
  it.each([
    ['USD', '510.00000'], ['USD', '444.85000'], ['USD', '700.00000'], ['USD', '350'], ['USD', '900'],
    ['EUR', '590.12000'], ['EUR', '1100'], ['CRC', '1.00000'], ['CRC', '1'],
  ])('%s con %s → ok', (moneda, tc) => {
    const r = caso(moneda, tc)
    expect(r.motivos).toEqual([])
    expect(r.estado).toBe('ok')
  })
  it('bordes del rango: 349,99 y 900,01 en USD → revisar', () => {
    expect(caso('USD', '349.99').estado).toBe('revisar')
    expect(caso('USD', '900.01').estado).toBe('revisar')
  })
  it('USD sin TipoCambio → revisar «falta TipoCambio para USD» (antes valía 1 y entraba ok)', () => {
    const r = caso('USD', null)
    expect(r.estado).toBe('revisar')
    expect(r.motivos).toEqual(['falta TipoCambio para USD'])
  })
  it('CRC sin TipoCambio → ok (1)', () => {
    const r = caso('CRC', null)
    expect(r.estado).toBe('ok')
    expect(r.comprobante.tipo_cambio).toBe('1')
  })
  it.each(['USD', 'EUR'])('%s con TipoCambio ilegible → revisar, con los dos motivos', (moneda) => {
    const r = caso(moneda, 'quinientos')
    expect(r.estado).toBe('revisar')
    expect(r.motivos.join(' | ')).toMatch(/TipoCambio no es un número/)
    expect(r.motivos.join(' | ')).toMatch(new RegExp(`tipo de cambio ilegible para ${moneda}`))
  })
  it.each([['vacío', ''], ['solo espacios', '   '], ['con un elemento adentro', '<Valor>510</Valor>']])(
    'USD con TipoCambio %s → revisar «ilegible», no «falta»', (_, tc) => {
      const r = caso('USD', tc)
      expect(r.estado).toBe('revisar')
      expect(r.motivos).toEqual(['tipo de cambio ilegible para USD'])
    })
  it('TipoCambio cero o negativo: sigue el motivo de antes', () => {
    expect(caso('USD', '0').motivos).toEqual(['TipoCambio no positivo'])
    expect(caso('USD', '-510').motivos).toEqual(['TipoCambio no positivo'])
  })
})
