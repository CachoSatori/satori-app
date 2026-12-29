// Inicio · las lecturas de la fila «Compras, stock y recetas». Las mismas funciones y las mismas cuentas de «Pendientes», pero SOLO
// LECTURA: mirar el Inicio no ordena facturas ni une pagos (eso corre al abrir «Pendientes»).
import { getCruceSoloLectura } from '../shared/api/feCruce'
import { getResumenIngesta } from '../shared/api/feIngesta'
import { getPagoCandidatos, getServicios } from '../shared/api/feServicios'
import { getAvisosPrecio, getCola, getContenidoPendientes } from '../shared/api/invCompras'
import { getResumenSueltas } from '../shared/api/feSueltas'
import { leerPropuestas, misLocales } from '../shared/api/recetarioPublicar'
import { leerMarcasSinPapel } from '../modules/proveedores/sinFacturaFisica'
import { renglonInicio, renglonesDe, textoDias, type Hecho, type Paso } from '../shared/fe/comprasInicio'
import { agruparSinPapel, apartarSinPapel, avisosCompras, diasDesde, esFacturaDeCompra, repartirSinFoto, type ComprobanteCruce } from '../shared/fe/cruce'
import { filaRoja } from '../shared/fe/sueltas'
import { partesContenido, partesDosFotos, partesLineas, partesPedirFe, partesPrecios, partesSinFoto, type Leido, type Parte } from '../shared/fe/pendientesCompras'
import { estadoIngesta, haceCuanto } from '../shared/fe/resumenIngesta'

type R<T> = { ok: true; data: T } | { ok: false; error: string }
function dato<T>(r: R<T>): T {
  if (!r.ok) throw new Error(r.error)
  return r.data
}
const leido = (partes: readonly Parte[], falla: string | null = null): Leido => ({ listo: true, falla, partes })

/** Con el cruce sale solo lo que a la base no le cuesta: la marca (una tabla) y los servicios (13 ms, sin `fe_conciliacion`). */
const cruce = (rol: string) => (renglonesDe(rol, 'cruce').includes('sin-foto') ? facturasSinFoto() : cruceDelContador())

async function facturasSinFoto(): Promise<Omit<Hecho, 'en'>> {
  const [r, marcas] = await Promise.all([getCruceSoloLectura(), leerMarcasSinPapel()])
  const conc = dato(r)
  // Sin la marca (308) no se sabe cuántas esperan otro plazo: el número no vale, pero lo vencido se avisa igual con lo que sí se leyó.
  const x = apartarSinPapel(repartirSinFoto(conc.comprobantes.filter(c => esFacturaDeCompra(c.tipo)), true), marcas, true, conc.hoy)
  const renglon = renglonInicio('sin-foto', leido(partesSinFoto(x.faltan, agruparSinPapel(x, null, new Map())),
    marcas === null ? 'No se pudo leer qué proveedores se pagan sin factura física.' : null))
  const edad = (c: ComprobanteCruce) => diasDesde(c.fecha_emision, conc.hoy) ?? 0
  const masVieja = (cs: readonly ComprobanteCruce[]) => Math.max(...cs.map(edad))
  // Lo que todavía está en plazo no suma, pero se dice: explica el rojo cuando la vieja es una de ésas.
  const enPlazo = [...x.enEspera, ...x.enPlazo], sinResolver = [...x.faltan, ...x.enEspera, ...x.sinPago]
  const plazo = enPlazo.length > 0 ? `${enPlazo.length} en plazo, la más vieja de ${textoDias(masVieja(enPlazo))}` : ''
  if (renglon.estado === 'sin-comprobar') { if (sinResolver.length > 0) renglon.detalle += ` Hay ${sinResolver.length} sin foto ni pago, la más vieja de ${textoDias(masVieja(sinResolver))}.` }
  else if (plazo) renglon.detalle = renglon.cosas > 0 ? `${renglon.detalle} · aparte, ${plazo}` : `Nada con el plazo cumplido · ${plazo}`
  // «Vencida», con la regla de «Facturas sueltas»: 7 días, o 7 después de la espera de la marca. También las que siguen en plazo.
  return {
    renglones: [renglon], vieja: sinResolver.length ? masVieja(sinResolver) : null, enPlazo: marcas === null ? undefined : enPlazo.length,
    vencida: sinResolver.some(c => filaRoja({ dias: edad(c), dias_aviso: (c.supplier_id && marcas?.get(c.supplier_id)) || null })),
  }
}

async function cruceDelContador(): Promise<Omit<Hecho, 'en'>> {
  const [r, s] = await Promise.all([getCruceSoloLectura(), getServicios(null, true)])
  const conc = dato(r), a = avisosCompras(conc)
  const p = await getPagoCandidatos(null, null, true)   // corre `fe_conciliacion` otra vez (211): en el mismo turno, pero DESPUÉS del cruce, nunca a la par
  return { renglones: [
    renglonInicio('dos-fotos', leido(partesDosFotos(conc.comprobantes.filter(c => esFacturaDeCompra(c.tipo)), s.ok ? s.data.emisores.filter(e => e.estado === 'por_confirmar').length : 0,
      p.ok ? p.data.facturas.length : 0), !s.ok ? s.error : !p.ok ? p.error : null)),
    renglonInicio('pedir-fe', { ...leido(partesPedirFe(a.faltaFeVencida)), apagado: a.activos ? undefined : 'Estos avisos están apagados.' }),
  ] }
}

async function recetas(): Promise<Omit<Hecho, 'en'>> {
  const locales = await misLocales()
  if (!locales?.length) throw new Error('sin locales')   // el dueño los ve todos: ninguno no es «cero recetas»
  let n = 0
  for (const l of locales) {
    const r = await leerPropuestas(l, 'enviada')
    if (!r.ok) throw new Error(r.error)
    n += r.dato.propuestas.filter(p => p.estado === 'enviada').length
  }
  return { renglones: [renglonInicio('recetas', leido([{ n, uno: 'receta revisada por el jefe', varios: 'recetas revisadas por los jefes' }]))] }
}

async function ingesta(): Promise<Omit<Hecho, 'en'>> {
  const r = await getResumenIngesta(1, true)
  if (!r.ok) throw new Error(r.error)
  const ahora = new Date()
  // Avisa solo el latido (6 h): un día sin facturas no es una falla. El latido sale ANTES de leer el correo, así que uno nuevo prueba
  // que el script corrió, no que leyó: por eso no se afirma que «están entrando», y la última factura va al lado como dato.
  return { renglones: [], ingesta: { ...estadoIngesta(r.resumen, ahora), ultima: haceCuanto(r.resumen.ultima, ahora).texto } }
}

const LEER: Readonly<Record<Paso, (rol: string) => Promise<Omit<Hecho, 'en'>>>> = {
  cruce, recetas, ingesta,
  vencidas: async () => ({ renglones: [], sueltas: dato(await getResumenSueltas(true)) }),
  lineas: async () => ({ renglones: [renglonInicio('lineas', leido(partesLineas(dato(await getCola(null, true)))))] }),
  precios: async () => ({ renglones: [renglonInicio('precios', leido(partesPrecios(dato(await getAvisosPrecio(null, 8, true)).length)))] }),
  contenido: async () => ({ renglones: [renglonInicio('contenido', leido(partesContenido(dato(await getContenidoPendientes(null, true)).productos.length)))] }),
}
/** Rechaza si no se pudo leer. `en`: la hora en que se pidió. */
export async function leerPaso(paso: Paso, rol: string): Promise<Hecho> {
  const en = Date.now()
  return { ...await LEER[paso](rol), en }
}
