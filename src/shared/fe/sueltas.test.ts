// Mig 274 — lógica pura del aviso de facturas sueltas: lectura sin inventar, textos, grupos, «Otro» con nota y la memoria
// de 5 minutos de la tarjeta. Datos ficticios.
// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { agrupar, claveMemoria, detalleTarjeta, filaRoja, grupoDe, leerSuelta, textoSinPapel, TITULO_GRUPO, errorDescarte, guardarMemoria, leerLista, leerMemoria, leerResumen, MEMORIA_MS,
  leerEstadoSuelta, olvidarMemoria, olvidarMemoriaSueltas, tarjetaRoja, tarjetaVisible, TEXTO_DESHACER_CRUCE, textoDeshacerCruce, textoHace,
  textoMasTarde, textoPospuesta, textoTotal, TITULO_CASO, veSueltas, type Suelta } from './sueltas'

const s = (id: string, caso: Suelta['caso'], dias: number): Suelta => ({
  id, caso, emisor_nombre: 'Emisor ficticio', emisor_cedula: '3101000999', consecutivo: '0001', clave_fin: '0000000001',
  fecha_emision: `2026-12-${String(20 - dias).padStart(2, '0')}`, moneda: 'CRC', total: 1000, dias, veces_pospuesta: 0, puede_descartar: true,
  sin_papel: false, dias_aviso: null,
})
const sp = (id: string, dias: number, aviso: number): Suelta => ({ ...s(id, 'sin_foto', dias), sin_papel: true, dias_aviso: aviso })

afterEach(() => localStorage.clear())

describe('274 · lectura', () => {
  it('lee la lista y descarta filas sin id o con un caso desconocido; lo que no es número no se inventa', () => {
    const l = leerLista({ hoy: '2026-12-16', local: 'local-a', desde: '2026-12-02',
      abiertas: [{ id: 'a', caso: 'sin_foto', total: '1250.5', dias: 4, veces_pospuesta: 2, puede_descartar: true },
                 { id: 'b', caso: 'otra_cosa' }, { caso: 'emisor' }, { id: 'c', caso: 'emisor', total: 'x', dias: -3 }],
      resueltas: [{ decision_id: 'd1', id: 'a', caso: 'sin_foto', accion: 'descartar', motivo: 'repetida', puede_deshacer: true },
                  { decision_id: 'd2', id: 'b', caso: 'sin_foto', accion: 'borrar' }] })
    expect(l.abiertas.map(x => x.id)).toEqual(['a', 'c'])
    expect(l.abiertas[0]).toMatchObject({ total: 1250.5, dias: 4, veces_pospuesta: 2, puede_descartar: true })
    expect(l.abiertas[1]).toMatchObject({ total: null, dias: 0, puede_descartar: false })
    expect(l.resueltas).toHaveLength(1)
    expect(l.resueltas[0]).toMatchObject({ accion: 'descartar', motivo: 'repetida', puede_deshacer: true })
    expect(leerLista(null)).toEqual({ hoy: null, local: null, desde: null, abiertas: [], resueltas: [] })
  })
  it('lee el resumen; sin datos es 0', () => {
    expect(leerResumen({ total: 3, sin_foto: 2, emisor: 1, viejas: 1, locales: [{ location_id: 'local-a', total: 3 }, { total: 9 }] }))
      .toEqual({ total: 3, sin_foto: 2, sin_pago: 0, emisor: 1, viejas: 1, viejas_sin_pago: 0, locales: [{ location_id: 'local-a', total: 3, sin_foto: 0, sin_pago: 0, emisor: 0, viejas: 0 }] })
    expect(leerResumen(undefined).total).toBe(0)
  })
})

describe('274 · tarjeta', () => {
  it('con 0 no se dibuja; con más de 7 días va en rojo; el detalle no dice lo que da 0', () => {
    expect(tarjetaVisible(leerResumen({ total: 0 }))).toBe(false)
    expect(tarjetaVisible(null)).toBe(false)
    expect(tarjetaVisible(leerResumen({ total: 1, sin_foto: 1 }))).toBe(true)
    expect(tarjetaRoja(leerResumen({ total: 2, viejas: 1 }))).toBe(true)
    expect(tarjetaRoja(leerResumen({ total: 2, viejas: 0 }))).toBe(false)
    expect(detalleTarjeta({ sin_foto: 2, emisor: 1 })).toBe('2 sin foto · 1 de un emisor que no conocemos')
    expect(detalleTarjeta({ sin_foto: 0, emisor: 3 })).toBe('3 de un emisor que no conocemos')
  })
  it('la ven owner, contador y manager; el cajero no', () => {
    expect(['owner', 'contador', 'manager', 'cajero', 'salonero'].filter(veSueltas)).toEqual(['owner', 'contador', 'manager'])
  })
})

describe('274 · filas y textos', () => {
  it('dos grupos, primero «sin foto», la más vieja primero', () => {
    const g = agrupar([s('e1', 'emisor', 0), s('a1', 'sin_foto', 4), s('a2', 'sin_foto', 9), s('e2', 'emisor', 2)])
    expect(g.map(x => [x.caso, x.filas.map(f => f.id)])).toEqual([['sin_foto', ['a2', 'a1']], ['emisor', ['e2', 'e1']]])
    expect(agrupar([s('e1', 'emisor', 0)]).map(x => x.caso)).toEqual(['emisor'])
  })
  it('textos de la spec', () => {
    expect(textoHace(0)).toBe('hoy')
    expect(textoHace(1)).toBe('hace 1 día')
    expect(textoHace(9)).toBe('hace 9 días')
    expect(textoPospuesta(0)).toBeNull()
    expect(textoPospuesta(1)).toBe('pospuesta 1 vez')
    expect(textoPospuesta(3)).toBe('pospuesta 3 veces')
    expect(textoMasTarde('2026-12-19')).toBe('Te la vuelvo a mostrar el 19 Dic 2026.')
    expect(textoTotal(1250000, 'CRC')).toBe('₡1.250.000')
    expect(textoTotal(12.5, 'USD')).toMatch(/^\$ 12[.,]50$/)
    expect(textoTotal(null, 'CRC')).toBe('—')
  })
  it('«Otro» pide 3 letras; los demás, nota opcional de 3 o más', () => {
    expect(errorDescarte(null, '')).toMatch(/motivo/)
    expect(errorDescarte('otro', '')).toMatch(/3 letras/)
    expect(errorDescarte('otro', '12 3 4')).toMatch(/3 letras/)
    expect(errorDescarte('otro', 'Alquiler')).toBeNull()
    expect(errorDescarte('repetida', '')).toBeNull()
    expect(errorDescarte('repetida', 'ab')).toMatch(/3 caracteres/)
    expect(errorDescarte('no_es_nuestra', 'Es de la casa vecina')).toBeNull()
  })
})

describe('274 · memoria de 5 minutos', () => {
  const datos = leerResumen({ total: 2, sin_foto: 2 })
  it('vale menos de 5 minutos, por usuario', () => {
    guardarMemoria('u1', 1_000_000, datos)
    expect(leerMemoria('u1', 1_000_000 + MEMORIA_MS - 1)?.total).toBe(2)
    expect(leerMemoria('u1', 1_000_000 + MEMORIA_MS)).toBeNull()
    expect(leerMemoria('u2', 1_000_001)).toBeNull()
  })
  it('un reloj que vuelve atrás o una memoria rota no valen; olvidar la borra', () => {
    guardarMemoria('u1', 1_000_000, datos)
    expect(leerMemoria('u1', 999_000)).toBeNull()
    localStorage.setItem(claveMemoria('u1'), '{roto')
    expect(leerMemoria('u1', 1_000_000)).toBeNull()
    guardarMemoria('u1', 1_000_000, datos)
    olvidarMemoria('u1')
    expect(leerMemoria('u1', 1_000_001)).toBeNull()
  })
})

describe('288 · fase 2', () => {
  it('el grupo «sin foto» dice «3 días o más» (decisión del dueño 19-dic, la regla es ≥ 3) (no «hace 3 días», que se leía como la fecha exacta)', () => {
    expect(TITULO_CASO.sin_foto).toBe('Sin foto, 3 días o más')
    expect(TITULO_CASO.emisor).toBe('No conocemos al emisor')
  })
  it('lee el estado sin inventar: sin «suelta: true» es no; un caso desconocido es null', () => {
    expect(leerEstadoSuelta({ suelta: true, caso: 'emisor', pospuesta_hasta: null })).toEqual({ suelta: true, caso: 'emisor', pospuesta_hasta: null })
    expect(leerEstadoSuelta({ suelta: 'si', caso: 'otro' })).toEqual({ suelta: false, caso: null, pospuesta_hasta: null })
    expect(leerEstadoSuelta(null)).toEqual({ suelta: false, caso: null, pospuesta_hasta: null })
  })
  it('el aviso del Cruce después de «Deshacer»: suelta, con «Más tarde», no suelta o sin saber', () => {
    expect(textoDeshacerCruce({ suelta: true, caso: 'sin_foto', pospuesta_hasta: null }))
      .toBe('Listo: volvió al cruce automático. Volvió a «🧾 Facturas sueltas» (Sin foto, 3 días o más).')
    expect(textoDeshacerCruce({ suelta: true, caso: 'emisor', pospuesta_hasta: null })).toMatch(/\(No conocemos al emisor\)\.$/)
    expect(textoDeshacerCruce({ suelta: false, caso: 'sin_foto', pospuesta_hasta: '2026-12-22' }))
      .toBe('Listo: volvió al cruce automático. En «🧾 Facturas sueltas» está con «Más tarde» hasta el 22 Dic 2026.')
    expect(textoDeshacerCruce({ suelta: false, caso: null, pospuesta_hasta: null })).toBe(TEXTO_DESHACER_CRUCE)
    expect(textoDeshacerCruce(null)).toBe(TEXTO_DESHACER_CRUCE)
  })
  it('olvidar desde el Cruce borra el número guardado de cualquier usuario del equipo, y nada más', () => {
    guardarMemoria('u1', 1_000_000, leerResumen({ total: 1 }))
    guardarMemoria('u2', 1_000_000, leerResumen({ total: 2 }))
    localStorage.setItem('otra-clave', 'x')
    olvidarMemoriaSueltas()
    expect(leerMemoria('u1', 1_000_001)).toBeNull()
    expect(leerMemoria('u2', 1_000_001)).toBeNull()
    expect(localStorage.getItem('otra-clave')).toBe('x')
  })
})

describe('308 · proveedor «sin factura física»', () => {
  it('lee sin_papel y dias_aviso solo en «sin foto» con días válidos; sin la 308 es una «sin foto» de siempre', () => {
    expect(leerSuelta({ id: 'a', caso: 'sin_foto', dias: 31, sin_papel: true, dias_aviso: 30 })).toMatchObject({ sin_papel: true, dias_aviso: 30 })
    expect(leerSuelta({ id: 'a', caso: 'sin_foto', dias: 5 })).toMatchObject({ sin_papel: false, dias_aviso: null })
    expect(leerSuelta({ id: 'a', caso: 'emisor', dias: 5, sin_papel: true, dias_aviso: 30 })).toMatchObject({ sin_papel: false, dias_aviso: null })
    expect(leerSuelta({ id: 'a', caso: 'sin_foto', dias: 5, sin_papel: true, dias_aviso: 'x' })).toMatchObject({ sin_papel: false, dias_aviso: null })
  })
  it('van en su propio grupo, entre «sin foto» y el emisor, la más vieja primero', () => {
    const g = agrupar([s('e1', 'emisor', 0), sp('f1', 31, 30), s('a1', 'sin_foto', 4), sp('f2', 45, 30)])
    expect(g.map(x => [x.caso, x.filas.map(f => f.id)])).toEqual([['sin_foto', ['a1']], ['sin_pago', ['f2', 'f1']], ['emisor', ['e1']]])
    expect(grupoDe(sp('f1', 31, 30))).toBe('sin_pago')
    expect(TITULO_GRUPO.sin_pago).toBe('Sin factura física y sin pago')
    expect(TITULO_GRUPO.sin_foto).toBe('Sin foto, 3 días o más')
  })
  it('rojo: una semana después de la emisión, o de vencida la espera de la marca', () => {
    expect(filaRoja(s('a', 'sin_foto', 8))).toBe(true)
    expect(filaRoja(s('a', 'sin_foto', 7))).toBe(false)
    expect(filaRoja(sp('f', 37, 30))).toBe(false)
    expect(filaRoja(sp('f', 38, 30))).toBe(true)
  })
  it('textos: la línea de la fila y la tarjeta del Inicio con «sin pago»', () => {
    expect(textoSinPapel({ dias_aviso: 30 })).toBe('Se paga sin factura física: avisa a los 30 días sin pago unido')
    expect(detalleTarjeta({ sin_foto: 1, sin_pago: 2, emisor: 1 })).toBe('1 sin foto · 2 sin pago · 1 de un emisor que no conocemos')
    expect(detalleTarjeta({ sin_foto: 0, sin_pago: 2, emisor: 0 })).toBe('2 sin pago')
    expect(leerResumen({ total: 3, sin_foto: 1, sin_pago: 2, locales: [{ location_id: 'l', total: 3, sin_pago: 2 }] }))
      .toMatchObject({ sin_pago: 2, locales: [{ sin_pago: 2 }] })
    expect(leerResumen({ total: 1, sin_foto: 1 }).sin_pago).toBe(0)   // sin la 308
    expect(leerResumen({ total: 3, viejas: 2, viejas_sin_pago: 1 }).viejas_sin_pago).toBe(1)
  })
})
