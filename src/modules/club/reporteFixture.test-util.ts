// Fixture compartida de las pruebas de Club → Resultados: el reporte del mes. Datos y nombres inventados.
import type { ReporteMes } from '../../shared/api/club'

const n = (nombre: string, negocio: string | null, personas: number) =>
  ({ nombre, negocio, tipo: 'referente' as const, personas, tarjetas: 1, prom_3m: 0, nuevo_ritmo: true })

export function reporteDePrueba(over: Partial<ReporteMes> = {}): ReporteMes {
  return {
    mes: '2026-12', local: 'local-a', local_nombre: 'Local A', generado_en: '2026-12-24T20:05:00Z',
    config: { valor_credito_crc: 1000, personas_por_credito: 6, vencimiento_meses: 12, pm_pausado: true },
    socios: { visitas: 17, socios: 16, con_beneficio: 16, de_otro_local: 0, socios_de_otro_local: 0, altas: 3 },
    kpis: {
      tarjetas: 23, personas: 64, creditos_generados: 10.7, canjes: 1, creditos_canjeados: 1.5, valor_canjeado_crc: 1500, personas_vencidas: 0,
      referentes_con_visitas: 21, cupones_generados: 10, cupones_usados: 4, saldo_creditos_al_cierre: 5, cuentas_con_saldo: 3,
      anterior: { tarjetas: 20, personas: 52, canjes: 0, creditos_canjeados: 0 },
    },
    ranking: [n('Lucía Ejemplo', 'Hotel Brisa Ejemplo', 14), n('Luciano Prueba', 'Surf Shop Ejemplo', 9), n('Ana Ejemplo', null, 7),
      n('Bruno Prueba', 'Casa Mar Ejemplo', 6), n('Carla Ejemplo', 'Yoga Sol Ejemplo', 4), n('Sexto Prueba', null, 1)],
    subiendo: [], bajando: [], a_contactar: [], dormidos: { cuentas: 0, creditos: 0, lista: [] }, nuevos: { cuentas: 0, lista: [] },
    equipo: { personas_mes: 13, tarjetas_mes: 5, congelado_cuentas: 0, congelado_creditos: 0, congelado_valor_crc: 0, lista: [] },
    antiguedad: [], pm: { pausado: true, nota: null, pendiente_crc: 0, cargos_mes_crc: 0, pagos_mes_crc: 0 },
    calidad: { abiertas: 2, resueltas: 0, por_tipo: {}, promo_activa: true }, cerrado: false,
    ...over,
  }
}

export function reporteVacio(mes = '2026-12'): ReporteMes {
  const r = reporteDePrueba({ mes, ranking: [] })
  r.kpis = { ...r.kpis, tarjetas: 0, personas: 0, referentes_con_visitas: 0, cupones_generados: 0, cupones_usados: 0,
    anterior: { tarjetas: 0, personas: 0, canjes: 0, creditos_canjeados: 0 } }
  r.socios = { visitas: 0, socios: 0, con_beneficio: 0, de_otro_local: 0, socios_de_otro_local: 0, altas: 0 }
  r.equipo = { ...r.equipo, personas_mes: 0, tarjetas_mes: 0 }
  return r
}
