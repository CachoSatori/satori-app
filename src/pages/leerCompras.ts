// Inicio · las lecturas de la fila «Compras, stock y recetas». Las mismas funciones y las mismas cuentas de «Pendientes», pero SOLO
// LECTURA: mirar el Inicio no ordena facturas ni une pagos (eso corre al abrir «Pendientes»). Adentro de un paso, de a una.
import { getCruceSoloLectura } from '../shared/api/feCruce'
import { getResumenIngesta } from '../shared/api/feIngesta'
import { getPagoCandidatos, getServicios } from '../shared/api/feServicios'
import { getAvisosPrecio, getCola, getContenidoPendientes } from '../shared/api/invCompras'
import { leerPropuestas, misLocales } from '../shared/api/recetarioPublicar'
import { leerMarcasSinPapel } from '../modules/proveedores/sinFacturaFisica'
import { renglonInicio, renglonesDe, type Hecho, type Paso, type RenglonInicio } from '../shared/fe/comprasInicio'
import { agruparSinPapel, apartarSinPapel, avisosCompras, diasDesde, esFacturaDeCompra, repartirSinFoto } from '../shared/fe/cruce'
import { partesContenido, partesDosFotos, partesLineas, partesPedirFe, partesPrecios, partesSinFoto, type Leido, type Parte } from '../shared/fe/pendientesCompras'
import { estadoIngesta, haceCuanto } from '../shared/fe/resumenIngesta'

type R<T> = { ok: true; data: T } | { ok: false; error: string }
function dato<T>(r: R<T>): T {
  if (!r.ok) throw new Error(r.error)
  return r.data
}
const leido = (partes: readonly Parte[], falla: string | null = null): Leido => ({ listo: true, falla, partes })

async function cruce(rol: string): Promise<Omit<Hecho, 'en'>> {
  const ids = renglonesDe(rol, 'cruce')
  const conc = dato(await getCruceSoloLectura())
  const marcas = await leerMarcasSinPapel()
  const facturas = conc.comprobantes.filter(c => esFacturaDeCompra(c.tipo))
  const x = apartarSinPapel(repartirSinFoto(facturas, true), marcas, true, conc.hoy)
  const sinFoto = renglonInicio('sin-foto', leido(partesSinFoto(x.faltan, agruparSinPapel(x, null, new Map())),
    marcas === null ? 'No se pudo leer qué proveedores se pagan sin factura física.' : null))
  // Lo que todavía está en plazo no suma, pero se dice: es la parte de «Facturas sueltas» que este renglón no cuenta.
  const enPlazo = x.enEspera.length + x.enPlazo.length
  if (sinFoto.estado === 'listo' && enPlazo > 0) sinFoto.detalle += ` · aparte, ${enPlazo} todavía en plazo`
  const renglones: RenglonInicio[] = [sinFoto]
  if (ids.includes('pedir-fe')) {
    const a = avisosCompras(conc)
    renglones.push(renglonInicio('pedir-fe', { ...leido(partesPedirFe(a.faltaFeVencida)), apagado: a.activos ? undefined : 'Estos avisos están apagados.' }))
  }
  if (ids.includes('dos-fotos')) {
    const s = await getServicios(null)
    const p = await getPagoCandidatos(null)
    renglones.push(renglonInicio('dos-fotos', leido(partesDosFotos(facturas, s.ok ? s.data.emisores.filter(e => e.estado === 'por_confirmar').length : 0, p.ok ? p.data.facturas.length : 0),
      !s.ok ? s.error : !p.ok ? p.error : null)))
  }
  const dias = sinFoto.estado === 'listo' ? [...x.faltan, ...x.sinPago].map(c => diasDesde(c.fecha_emision, conc.hoy)).filter((d): d is number => d !== null) : []
  return { renglones, vieja: dias.length ? Math.max(...dias) : null }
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
  lineas: async () => ({ renglones: [renglonInicio('lineas', leido(partesLineas(dato(await getCola(null)))))] }),
  precios: async () => ({ renglones: [renglonInicio('precios', leido(partesPrecios(dato(await getAvisosPrecio(null, 8)).length)))] }),
  contenido: async () => ({ renglones: [renglonInicio('contenido', leido(partesContenido(dato(await getContenidoPendientes(null)).productos.length)))] }),
}
/** Rechaza si no se pudo leer. `en`: la hora en que se pidió. */
export async function leerPaso(paso: Paso, rol: string): Promise<Hecho> {
  const en = Date.now()
  return { ...await LEER[paso](rol), en }
}
