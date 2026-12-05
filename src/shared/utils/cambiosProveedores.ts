// Hallazgo 297 (Grok, Baja): con la mig 215, cajero y manager siguen pudiendo cambiar el nombre y los alias de un proveedor.
// Queda en `suppliers_bitacora` (la leen owner y contador), pero nadie se enteraba. Renombrar o sumar un alias puede desviar
// el cruce de facturas o la elección del proveedor al pagar. Esta es la parte sin pantalla: qué filas cuentan, cómo se
// dice el cambio y la copia local de la marca «Visto» (por usuario). La marca que vale entre aparatos está en la base
// (mig 220, `aviso_visto`); la local es el respaldo si la base no responde.

/** Fila de `suppliers_bitacora` que lee el Inicio (solo `name` y `aliases`). */
export interface FilaBitacoraProveedor {
  id:        number          // identity de la bitácora: desempate estable del orden (R06)
  en:        string          // timestamptz (ISO)
  proveedor: string | null   // nombre al momento del cambio
  columna:   string          // 'name' | 'aliases'
  antes:     string | null
  despues:   string | null
  por:       string | null   // uid; null = sistema
  rol:       string
}

/** Ventana del aviso: los últimos 7 días. */
export const DIAS_AVISO_PROVEEDORES = 7
/** Cuántos cambios se muestran como máximo (con más: «50+»). */
export const MAX_CAMBIOS_AVISO = 50
/** Columnas que avisa: las que siguen editables por cajero y manager después de la 215. */
export const COLUMNAS_AVISO = ['name', 'aliases'] as const
/** Roles que NO avisan: el dueño (lo hizo él) y «sistema» (sin usuario: migraciones, service_role). */
export const ROLES_SIN_AVISO = ['owner', 'sistema'] as const

/** Roles que ven la tarjeta: los que pueden leer la bitácora (política `suppliers_bitacora_lee` de la 215). */
export function veCambiosProveedores(rol: string | null | undefined): boolean {
  return rol === 'owner' || rol === 'contador'
}

const claveVisto = (usuario: string) => `satori-proveedores-visto-${usuario}`

/** Instante (ISO) del cambio más nuevo que el usuario marcó «Visto» en este navegador; null = nunca. */
export function leerVisto(usuario: string): string | null {
  try { return localStorage.getItem(claveVisto(usuario)) } catch { return null }
}

/** El más nuevo de dos «visto hasta» (null = nunca). */
export function vistoMasNuevo(a: string | null, b: string | null): string | null {
  if (!a) return b
  if (!b) return a
  return new Date(a).getTime() >= new Date(b).getTime() ? a : b
}

/** Guarda la marca «Visto». Se guarda el `en` del cambio más nuevo mostrado (no el reloj del aparato). */
export function guardarVisto(usuario: string, en: string): void {
  try { localStorage.setItem(claveVisto(usuario), en) } catch { /* sin almacenamiento: vuelve a salir; no se pierde nada */ }
}

/**
 * Hasta dónde marca «Visto» (Grok 325). Sin más cambios afuera: el más nuevo mostrado. Con más (`hayMas`): el más nuevo
 * mostrado que sea ANTERIOR al primero que quedó afuera (`siguienteEn`), así un empate de instante en el borde no esconde
 * el que no se vio. null = no hay nada que marcar (no debería pasar: 50 cambios en el mismo instante).
 */
export function vistoHastaAlMarcar(mostrados: Pick<FilaBitacoraProveedor, 'en'>[], hayMas: boolean, siguienteEn: string | null): string | null {
  const tope = hayMas && siguienteEn ? new Date(siguienteEn).getTime() : Infinity
  let mejor: string | null = null
  let mejorMs = -Infinity
  for (const f of mostrados) {
    const t = new Date(f.en).getTime()
    if (!isNaN(t) && t < tope && t > mejorMs) { mejor = f.en; mejorMs = t }
  }
  return hayMas && !siguienteEn ? null : mejor
}

/**
 * Las filas que avisan: `name` o `aliases`, hechas por un rol que no es owner ni sistema, dentro de los últimos 7 días
 * (contados desde `ahora`) y más nuevas que la marca «Visto». De la más nueva a la más vieja; si empatan, por `id` (R06).
 */
export function cambiosParaAvisar(filas: FilaBitacoraProveedor[], visto: string | null, ahora: Date): FilaBitacoraProveedor[] {
  const desde = ahora.getTime() - DIAS_AVISO_PROVEEDORES * 86_400_000
  const vistoMs = visto ? new Date(visto).getTime() : NaN
  return filas
    .filter(f => (COLUMNAS_AVISO as readonly string[]).includes(f.columna))
    .filter(f => !(ROLES_SIN_AVISO as readonly string[]).includes(f.rol))
    .filter(f => {
      const t = new Date(f.en).getTime()
      return !isNaN(t) && t >= desde && (isNaN(vistoMs) || t > vistoMs)
    })
    .sort((a, b) => (new Date(b.en).getTime() - new Date(a.en).getTime()) || (b.id - a.id))
}

/** Los alias como lista. La bitácora guarda el arreglo como JSON (`["A", "B"]`); si no se puede leer, el texto tal cual. */
function listaAlias(v: string | null): string[] {
  if (!v) return []
  try {
    const x: unknown = JSON.parse(v)
    if (Array.isArray(x)) return x.map(String).map(s => s.trim()).filter(Boolean)
  } catch { /* cae abajo */ }
  return [v.trim()].filter(Boolean)
}

/** Cómo se dice el cambio: «Nombre: «A» → «B»», «Sumó el alias «X»», «Quitó el alias «Y»». */
export function textoCambio(f: Pick<FilaBitacoraProveedor, 'columna' | 'antes' | 'despues'>): string {
  if (f.columna === 'name') return `Nombre: «${f.antes ?? '—'}» → «${f.despues ?? '—'}»`
  const antes = listaAlias(f.antes)
  const despues = listaAlias(f.despues)
  const sumo = despues.filter(a => !antes.includes(a))
  const quito = antes.filter(a => !despues.includes(a))
  const partes: string[] = []
  if (sumo.length) partes.push(`Sumó ${sumo.length === 1 ? 'el alias' : 'los alias'} ${sumo.map(a => `«${a}»`).join(', ')}`)
  if (quito.length) partes.push(`Quitó ${quito.length === 1 ? 'el alias' : 'los alias'} ${quito.map(a => `«${a}»`).join(', ')}`)
  return partes.length ? partes.join(' · ') : 'Cambió los alias'
}
