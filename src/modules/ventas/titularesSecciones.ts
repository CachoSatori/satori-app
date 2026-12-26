// El titular de cada sección de Ventas (rediseño de usabilidad, dic-2026, PR 3): qué hay adentro, sin abrirla. Solo usa lo
// que la pestaña ya tiene cargado; lo que pediría una lectura propia va sin número.
import type { Comp } from '../../shared/types/ventas'
import { estadoCompetencia } from './rangosPorDefecto'
import type { Tab } from './ventasTabs'

const QUE_HAY: Partial<Record<Tab, string>> = {
  metas:        'Meta de cada mes, margen y metas de desempeño',
  competencias: 'Ranking y premio de cada competencia',
  icp:          'Propina electrónica sobre la venta, y su tendencia de seis meses',
  cajeros:      'Venta por caja y turno, delivery y detalle por día',
  salolineas:   'Quién comandó cada producto, no quién cerró la factura',
  mix:          'La pantalla de antes, con su propio año y mes',
  menueng:      'La pantalla de antes: margen y popularidad de cada plato',
  config:       'Categoría, clase del mix y rinde de cada producto',
  internas:     'Mesas de dueños, regalías y errores',
}

const cuantas = (n: number, una: string, varias = una) => `${n} ${n === 1 ? una : varias}`

/** `comps` = `null` mientras no se leyeron (o si fallaron): sin número, para no decir «ninguna» sin saber. */
export function titularDe(vista: Tab, comps: readonly Comp[] | null, hoy: string): string {
  if (vista === 'competencias' && comps) {
    const estados = comps.map(c => estadoCompetencia(c, hoy))
    const enCurso = estados.filter(e => e === 'active').length
    const proximas = estados.filter(e => e === 'upcoming').length
    const partes = [enCurso > 0 && cuantas(enCurso, 'en curso'), proximas > 0 && cuantas(proximas, 'próxima', 'próximas')].filter(Boolean)
    return partes.length > 0 ? partes.join(' · ') : 'Ninguna en curso'
  }
  return QUE_HAY[vista] ?? ''
}
