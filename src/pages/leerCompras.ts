// Inicio · las lecturas de la fila «Compras, stock y recetas». Las mismas funciones y las mismas cuentas de «Pendientes», pero SOLO
// LECTURA: mirar el Inicio no ordena facturas ni une pagos (eso corre al abrir «Pendientes»).
import { getCruceSoloLectura } from '../shared/api/feCruce'
import { getResumenIngesta } from '../shared/api/feIngesta'
import { getPagoCandidatos, getServicios } from '../shared/api/feServicios'
import { getAvisosPrecio, getCola, getContenidoPendientes } from '../shared/api/invCompras'
import { getResumenSueltas } from '../shared/api/feSueltas'
import { leerPropuestas, misLocales } from '../shared/api/recetarioPublicar'
import { leerMarcasSinPapel } from '../modules/proveedores/sinFacturaFisica'
import { renglonInicio, renglonesDe, type Hecho, type Paso } from '../shared/fe/comprasInicio'
import { agruparSinPapel, apartarSinPapel, avisosCompras, diasDesde, esFacturaDeCompra, repartirSinFoto } from '../shared/fe/cruce'
import { filaRoja } from '../shared/fe/sueltas'
import { partesContenido, partesDosFotos, partesLineas, partesPedirFe, partesPrecios, partesSinFoto, type Leido, type Parte } from '../shared/fe/pendientesCompras'
import { estadoIngesta, haceCuanto } from '../shared/fe/resumenIngesta'

type R<T> = { ok: true; data: T } | { ok: false; error: string }
function dato<T>(r: R<T>): T {
  if (!r.ok) throw new Error(r.error)
  return r.data
}
const leido = (partes: readonly Parte[], falla: string | null = null): Leido => ({ listo: true, falla, partes })

/** El cruce es la única pesada: lo chico que le falta a cada rol (50 ms o menos en la base) va al lado y no suma espera. */
const cruce = (rol: string) => (renglonesDe(rol, 'cruce').includes('sin-foto') ? facturasSinFoto() : cruceDelContador())

async function facturasSinFoto(): Promise<Omit<Hecho, 'en'>> {
  const [r, marcas] = await Promise.all([getCruceSoloLectura(), leerMarcasSinPapel()])
  const conc = dato(r)
  const x = apartarSinPapel(repartirSinFoto(conc.comprobantes.filter(c => esFacturaDeCompra(c.tipo)), true), marcas, true, conc.hoy)
  const renglon = renglonInicio('sin-foto', leido(partesSinFoto(x.faltan, agruparSinPapel(x, null, new Map())),
    marcas === null ? 'No se pudo leer qué proveedores se pagan sin factura física.' : null))
  // Lo que todavía está en plazo no suma, pero se dice: es la parte de «Facturas sueltas» que este renglón no cuenta.
  const enPlazo = x.enEspera.length + x.enPlazo.length
  if (renglon.estado === 'listo' && enPlazo > 0) renglon.detalle += ` · aparte, ${enPlazo} todavía en plazo`
  // «Vencida», con la regla de «Facturas sueltas» (7 días, o 7 después de la espera de la marca), también las que siguen en plazo
  const dias = marcas === null ? [] : [...x.faltan, ...x.enEspera, ...x.sinPago]
    .map(c => ({ dias: diasDesde(c.fecha_emision, conc.hoy) ?? 0, dias_aviso: (c.supplier_id && marcas.get(c.supplier_id)) || null }))
  return { renglones: [renglon], vieja: dias.length ? Math.max(...dias.map(d => d.dias)) : null, vencida: dias.some(filaRoja) }
}

async function cruceDelContador(): Promise<Omit<Hecho, 'en'>> {
  const [r, [s, p]] = await Promise.all([getCruceSoloLectura(), getServicios(null).then(async x => [x, await getPagoCandidatos(null)] as const)])
  const conc = dato(r), a = avisosCompras(conc)
  return { renglones: [
    renglonInicio('dos-fotos', leido(partesDosFotos(conc.comprobantes.filter(c => esFacturaDeCompra(c.tipo)), s.ok ? s.data.emisores.filter(e => e.estado === 'por_confirmar').length : 0,
      p.ok ? p.data.facturas.length : 0), !s.ok ? s.error : !p.ok ? p.error : null)),
    renglonInicio('pedir-fe', { ...leido(partesPedirFe(a.faltaFeVencida)), apagado: a.activos ? undefined : 'Estos avisos están apagados.' }),
  ] }
}

async function recetas(): Promise<Omit<Hecho, 'en'>> {
  const locales = await misLocales()
  if (!locales) throw new Error('sin locales')
  let n = 0
  for (const l of locales) {
    const r = await leerPropuestas(l, 'enviada')
    if (!r.ok) throw new Error(r.error)
    n += r.dato.propuestas.filter(p => p.estado === 'enviada').length
  }
  return { renglones: [renglonInicio('recetas', leido([{ n, uno: 'receta revisada por el jefe', varios: 'recetas revisadas por los jefes' }]))] }
}

async function ingesta(): Promise<Omit<Hecho, 'en'>> {
  const r = await getResumenIngesta(1)
  if (!r.ok) throw new Error(r.error)
  const ahora = new Date()
  // Avisa solo el latido (6 h): un día sin facturas no es una falla. El latido sale ANTES de leer el correo, así que uno nuevo prueba
  // que el script corrió, no que leyó: por eso no se afirma que «están entrando», y la última factura va al lado como dato.
  return { renglones: [], ingesta: { ...estadoIngesta(r.resumen, ahora), ultima: haceCuanto(r.resumen.ultima, ahora).texto } }
}

const LEER: Readonly<Record<Paso, (rol: string) => Promise<Omit<Hecho, 'en'>>>> = {
  cruce, recetas, ingesta,
  vencidas: async () => ({ renglones: [], sueltas: dato(await getResumenSueltas()) }),
  lineas: async () => ({ renglones: [renglonInicio('lineas', leido(partesLineas(dato(await getCola(null)))))] }),
  precios: async () => ({ renglones: [renglonInicio('precios', leido(partesPrecios(dato(await getAvisosPrecio(null, 8)).length)))] }),
  contenido: async () => ({ renglones: [renglonInicio('contenido', leido(partesContenido(dato(await getContenidoPendientes(null)).productos.length)))] }),
}
/** Rechaza si no se pudo leer. `en`: la hora en que se pidió. */
export async function leerPaso(paso: Paso, rol: string): Promise<Hecho> {
  const en = Date.now()
  return { ...await LEER[paso](rol), en }
}
