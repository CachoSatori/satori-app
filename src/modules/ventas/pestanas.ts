// Lo que comparten la fila de pestañas de Ventas (`PestanasVentas.tsx`) y su contenido.

/** Ids de ARIA: cada pestaña controla el mismo panel de contenido. */
export const PANEL_ID = 'vt-panel'
export const idEntrada = (id: string) => `vt-tab-${id}`

/** Holgura en px: los navegadores redondean el desplazamiento. */
const HOLGURA = 4

/** Hacia qué lados quedan pestañas sin ver. */
export function ladosConMas(e: Pick<HTMLElement, 'scrollLeft' | 'clientWidth' | 'scrollWidth'>) {
  return { izq: e.scrollLeft > HOLGURA, der: e.scrollLeft + e.clientWidth < e.scrollWidth - HOLGURA }
}

/** El botón de una sección (`SeccionVentas.tsx`). */
export const idSeccion = (id: string) => `vt-sec-${id}`
