// Mejora 2 (24-dic) · Las 5 pestañas del Club por rol, qué espera en «Más» y adónde llegan los enlaces viejos.
import { describe, it, expect } from 'vitest'
import { pestanaDe, pestanasDe, puedeVer, subVistas, vistaInicial, vistasDeMas, type Vista } from './clubPestanas'

const VIEJAS_OWNER: Vista[] = ['escanear', 'miembros', 'negocios', 'excepciones', 'reportes', 'tablero', 'cohortes', 'ranking', 'embudo',
  'promociones', 'descuentos', 'campanas', 'locales']

describe('Club · pestañas por rol', () => {
  it('owner: exactamente 5, con Resultados primero; manager: las mismas sin Ajustes (los locales ya eran solo del owner)', () => {
    expect(pestanasDe('owner').map(p => p.etiqueta)).toEqual(['Resultados', 'Personas', 'Revisar', 'Promociones', 'Ajustes'])
    expect(pestanasDe('manager').map(p => p.etiqueta)).toEqual(['Resultados', 'Personas', 'Revisar', 'Promociones'])
    for (const r of ['cajero', 'contador', 'salonero', undefined]) expect(pestanasDe(r)).toEqual([])
  })
  it('no se perdió ninguna de las 13 de antes: todas se pueden abrir y (salvo Escanear, el botón de arriba) viven en una de las 5', () => {
    for (const v of VIEJAS_OWNER) {
      expect(puedeVer('owner', v)).toBe(true)
      expect(vistaInicial('owner', v)).toBe(v)
      if (v !== 'escanear') expect(pestanasDe('owner').some(p => p.id === pestanaDe(v))).toBe(true)
    }
  })
  it('permisos como antes: Campañas y Locales solo el owner; el manager que los pide cae en Resultados', () => {
    for (const v of ['campanas', 'locales'] as Vista[]) { expect(puedeVer('manager', v)).toBe(false); expect(vistaInicial('manager', v)).toBe('resultados') }
    expect(vistasDeMas('owner').map(v => v.etiqueta)).toEqual(['Cohortes', 'Ranking', 'Embudo', 'Campañas', 'Retos'])
    expect(vistasDeMas('manager').map(v => v.etiqueta)).toEqual(['Cohortes', 'Ranking', 'Embudo', 'Retos'])
  })
})

describe('Club · con qué abre', () => {
  it('owner y manager, Resultados; cajero, Escanear; contador, el Tablero (totales)', () => {
    expect(['owner', 'manager', 'cajero', 'contador', 'salonero'].map(r => vistaInicial(r, null)))
      .toEqual(['resultados', 'resultados', 'escanear', 'tablero', 'escanear'])
  })
  it('el cajero solo llega a lo suyo, pida lo que pida; el contador, solo al Tablero', () => {
    expect(vistaInicial('cajero', 'miembros')).toBe('miembros')
    for (const v of ['resultados', 'excepciones', 'reportes', 'negocios', 'tablero', 'personas', 'revisar']) {
      expect(vistaInicial('cajero', v)).toBe(v === 'personas' ? 'miembros' : 'escanear')
      expect(vistaInicial('contador', v)).toBe('tablero')
    }
  })
  it('los nombres nuevos también sirven en el enlace, y uno inventado no rompe', () => {
    expect(['personas', 'revisar', 'ajustes'].map(v => vistaInicial('owner', v))).toEqual(['miembros', 'excepciones', 'locales'])
    expect(vistaInicial('owner', 'constructor')).toBe('resultados')
    expect(vistaInicial('manager', 'nada')).toBe('resultados')
  })
})

describe('Club · «Más» hasta los 200 socios activos', () => {
  it('con 199, o sin poder contar, siguen en «Más»; con 200 vuelven como vistas de Resultados (y las pestañas siguen siendo 5)', () => {
    for (const s of [null, 0, 35, 199]) expect(subVistas('owner', 'resultados', s)).toEqual([])
    expect(subVistas('owner', 'resultados', 200).map(v => v.etiqueta)).toEqual(['Resumen', 'Cohortes', 'Ranking', 'Embudo', 'Campañas'])
    expect(subVistas('manager', 'resultados', 200).map(v => v.etiqueta)).toEqual(['Resumen', 'Cohortes', 'Ranking', 'Embudo'])
    expect(pestanasDe('owner')).toHaveLength(5)
  })
})
