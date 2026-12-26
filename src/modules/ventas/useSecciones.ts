// Qué secciones están abiertas en la pestaña que se mira (rediseño de usabilidad, dic-2026, PR 3).
//
// La dirección sigue siendo la de siempre: `?tab=<pestaña>&v=<sección>`. Con `v` abre la pestaña con esa sección abierta y a
// la vista. Se pueden tener varias abiertas: `v` dice la última que se abrió.
//   · Tocar una sección reemplaza la dirección, sin sumar un paso: «Atrás» vuelve a la pestaña anterior.
//   · En «Ajustes» la pantalla («Metas») también es una sección: abre abierta, y cerrada si la dirección pide otra (así un
//     enlace a «Catálogo» no carga las metas). Abrirla o cerrarla no cambia la dirección.
//   · Si la dirección cambia por otra vía (un enlace, el menú, «Atrás»), manda la dirección.
import { useState } from 'react'
import type { Tab } from './ventasTabs'

/** A dónde llevar la pantalla: a una sección, o arriba de todo (`vista` null). Un objeto nuevo por cada pedido. */
export interface Foco { vista: Tab | null }

interface Estado { principal: Tab; pedida: Tab | null; abiertas: readonly Tab[]; foco: Foco | null; principalAbierta: boolean }

export function useSecciones(principal: Tab, pedida: Tab | null, plegable = false) {
  const [estado, setEstado] = useState<Estado>(() => ({
    principal, pedida, abiertas: pedida ? [pedida] : [], foco: pedida ? { vista: pedida } : null,
    principalAbierta: !plegable || !pedida,
  }))
  let actual = estado
  if (estado.principal !== principal || estado.pedida !== pedida) {
    const yaEsta = estado.principal === principal && (pedida ? estado.abiertas.includes(pedida) : estado.abiertas.length === 0)
    actual = yaEsta
      ? { ...estado, pedida }
      : { principal, pedida, abiertas: pedida ? [pedida] : [], foco: { vista: pedida }, principalAbierta: !plegable || !pedida }
    setEstado(actual)
  }
  /** Abre o cierra una sección. Devuelve la que tiene que quedar en la dirección. */
  const alternar = (v: Tab): Tab | null => {
    const abiertas = actual.abiertas.includes(v) ? actual.abiertas.filter(x => x !== v) : [...actual.abiertas, v]
    setEstado({ ...actual, abiertas, foco: null })
    return abiertas[abiertas.length - 1] ?? null
  }
  const alternarPrincipal = () => setEstado({ ...actual, foco: null, principalAbierta: !actual.principalAbierta })
  return { abiertas: actual.abiertas, foco: actual.foco, principalAbierta: actual.principalAbierta, alternar, alternarPrincipal }
}
