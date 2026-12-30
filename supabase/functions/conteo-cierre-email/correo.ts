// El correo del cierre del conteo (mig 307), puro: sin red ni Deno. Todo sale de la foto que guardó la base al cerrar
// (`resumen`), así un reintento arma EXACTAMENTE el mismo correo. Los nombres de productos, lugares y motivos van escapados.
// Lo que faltó va entero, lugar por lugar (no en tabla: el estándar corta las tablas en 10 filas y acá no se puede cortar).
import { cabecera, cifras, COLOR, documento, esc, fechaLarga, parrafo, pie, seccion, titulo } from './correo-estandar.ts'

export interface Distinto { nombre: string; unidad: string; cantidad: number; confirmado: boolean; fecha: string | null; vez_pasada: number | null }
export interface LugarCierre {
  nombre: string; estado: string; total: number; contados: number; faltan: string[]
  /** `no_tocaba` (338): ese día no se contaba. */
  salen: { nombre: string; no_tocaba?: boolean }[]; quedan: { nombre: string; antes: number | null }[]; distintos: Distinto[]; reconteo_motivo: string | null
}
export interface Cierre {
  /** `aparte`: lugares que no dejan arrancar el stock (sin productos, o dados de baja ese día sin conteo). */
  id: string; area: string; fecha: string; n: number; tipo: string; tardio: boolean; cerrado_en: string
  resumen: { total: number; contados: number; lugares_total: number; lugares_contados: number; quien: string; local: string
    area_anclada: boolean; motivo_reabierto: string | null; aparte?: { nombre: string; motivo: string }[]; lugares: LugarCierre[]
    /** 338: solo si hubo algo que ese día no se contaba. Un cierre de antes no los trae y su correo sale igual que siempre. */
    no_tocaban?: number; proximo_mensual?: string; no_se_cuentan?: number; lugares_no_tocan?: string[] }
}

const NOMBRE_AREA: Record<string, string> = { barra: 'Barra', cocina: 'Cocina' }
const num = (n: number): string => String(n).replace('.', ',')
/** Día y hora de Costa Rica (UTC−6 fijo). */
export function cuandoCR(iso: string): string {
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return ''
  const d = new Date(t - 6 * 3600_000).toISOString()
  return `${fechaLarga(d.slice(0, 10))} a las ${d.slice(11, 16)}`
}
const plural = (n: number, uno: string, varios: string) => (n === 1 ? uno : varios)

export function asunto(c: Cierre): string {
  const area = NOMBRE_AREA[c.area] ?? c.area
  const como = [c.tipo === 'completo' ? 'completo' : 'a medias', c.n > 1 ? 'corregido' : '', c.tardio ? 'tardío' : ''].filter(Boolean).join(', ')
  return `Satori: conteo de ${area} cerrado (${como}), ${fechaLarga(c.fecha)}`.replace(/[\r\n]+/g, ' ')
}

/** Por qué un lugar no quedó cerrado del todo ('' = quedó bien). `contados` 0 y todo por responder = nadie lo contó. */
function porQue(l: LugarCierre): string {
  if (l.estado === 'sin_contar') return 'nadie lo contó'
  if (l.estado === 'a_confirmar') return 'lo contado todavía no vale: tiene números muy distintos sin confirmar'
  if (l.estado === 'reconteo') return `lo contado no vale: se pidió contarlo de nuevo${l.reconteo_motivo ? ` («${l.reconteo_motivo}»)` : ''} y no llegó`
  if (l.estado === 'vale_reconteo') return `se pidió contarlo de nuevo${l.reconteo_motivo ? ` («${l.reconteo_motivo}»)` : ''} y no llegó; sigue valiendo el anterior`
  return ''
}

/** Los que «no están acá» salen solo si el lugar vale; si no, siguen ahí y les falta el número. */
const salen = (l: LugarCierre): boolean => l.estado === 'listo' || l.estado === 'a_medias'
const pendientes = (l: LugarCierre): string[] => [...l.faltan, ...(salen(l) ? [] : l.salen.filter(s => !s.no_tocaba).map(s => `${s.nombre} (dijeron que no está acá)`))]

/** 338: lo que ese día no se contaba a propósito. No es una falta: va aparte y en gris. */
function noTocaba(r: Cierre['resumen']): string[] {
  const m = r.no_tocaban ?? 0, n = r.no_se_cuentan ?? 0, l = r.lugares_no_tocan ?? []
  return [
    m > 0 ? `${m} ${plural(m, 'producto se cuenta', 'productos se cuentan')} una vez al mes y en este conteo no ${plural(m, 'tocaba', 'tocaban')}${r.proximo_mensual ? `: ${plural(m, 'toca', 'tocan')} el ${fechaLarga(r.proximo_mensual)}` : ''}.` : '',
    n > 0 ? `${n} ${plural(n, 'producto no se cuenta: se gasta', 'productos no se cuentan: se gastan')} al comprar.` : '',
    l.length > 0 ? `${plural(l.length, 'Lugar', 'Lugares')} sin nada para contar en este conteo: ${l.join(', ')}.` : '',
  ].filter(Boolean)
}

export function html(c: Cierre): string {
  const r = c.resumen
  const area = NOMBRE_AREA[c.area] ?? c.area
  const reporte = `Conteo de ${area}`
  const periodo = `${r.local}, ${fechaLarga(c.fecha)}`
  const conFalta = r.lugares.filter(l => pendientes(l).length > 0 || porQue(l))
  const aparte = r.aparte ?? []
  const falta = r.total - r.contados
  const aparteDelConteo = noTocaba(r)
  const novedad = [
    c.n > 1 ? `Este correo reemplaza al anterior: es el cierre número ${c.n} de este conteo${r.motivo_reabierto ? `. Se había reabierto por: «${r.motivo_reabierto}»` : ''}.` : '',
    c.tardio ? 'Se cerró tarde, después del día del conteo.' : '',
  ].filter(Boolean)
  const lista = (nombre: string, detalle: string, items: string[]) =>
    parrafo(`<span style="font-weight:600">${esc(nombre)}</span>${detalle ? `<br><span style="color:${COLOR.gris}">${esc(detalle)}</span>` : ''}${items.length ? `<br>${items.join('<br>')}` : ''}`)

  const distintos = r.lugares.flatMap(l => l.distintos.map(d => ({ l, d })))
  const salieron = r.lugares.filter(l => l.salen.length > 0 && salen(l))
  const quedaron = r.lugares.filter(l => l.quedan.length > 0)

  return documento(asunto(c), [
    cabecera(reporte, periodo),
    titulo(c.tipo === 'completo' ? 'Conteo cerrado completo' : 'Conteo cerrado a medias',
      esc(`Lo cerró ${r.quien}, ${cuandoCR(c.cerrado_en)}.`)),
    ...novedad.map(t => parrafo(esc(t), COLOR.oroTexto)),
    cifras([
      { valor: `${r.contados} de ${r.total}`, etiqueta: 'productos contados' },
      { valor: `${r.lugares_contados} de ${r.lugares_total}`, etiqueta: 'lugares contados' },
    ]),
    parrafo(esc(r.area_anclada ? `El stock de ${area} arranca de este conteo.`
      : `Vale lo contado para el consumo real, pero el stock de ${area} no arranca de este conteo.`), COLOR.gris),
    ...aparteDelConteo.map(t => parrafo(esc(t), COLOR.gris)),
    ...aparte.map(x => parrafo(esc(x.motivo === 'sin_productos'
      ? `Lugar sin productos: ${x.nombre}. Mientras esté así, el stock no arranca. Si no se usa, que el jefe lo dé de baja en «Lugares y orden»: el próximo conteo ya no lo pide.`
      : `Lugar dado de baja sin conteo: ${x.nombre}. Por eso el stock no arranca de este conteo; el próximo ya no lo pide.`), COLOR.laca)),

    seccion('Lo que faltó anotar', falta === 0 ? undefined : `${falta} ${plural(falta, 'producto', 'productos')} sin número. Sin número no es cero.`),
    ...(conFalta.length === 0 ? [parrafo(aparteDelConteo.length > 0 ? 'Nada: están todos los productos que tocaba contar.' : 'Nada: están todos los productos de todos los lugares.', COLOR.musgo)]
      : conFalta.map(l => lista(l.nombre, [porQue(l), l.estado === 'sin_contar' ? '' : `${l.contados} de ${l.total} contados`].filter(Boolean).join(' · '), pendientes(l).map(esc)))),

    seccion('Números muy distintos a la vez pasada'),
    ...(distintos.length === 0 ? [parrafo('Ninguno.', COLOR.gris)]
      : distintos.map(({ l, d }) => lista(d.nombre, l.nombre, [
        `${esc(num(d.cantidad))} ${esc(d.unidad)}${d.vez_pasada !== null ? `; la vez pasada${d.fecha ? ` (${esc(fechaLarga(d.fecha))})` : ''}, ${esc(num(d.vez_pasada))}` : ''}. `
        + (d.confirmado ? 'Lo confirmaron.' : `<span style="color:${COLOR.laca}">Sin confirmar: no vale.</span>`)]))),

    ...(salieron.length + quedaron.length > 0 ? [seccion('«No está en este lugar»'),
      ...salieron.map(l => lista(l.nombre, 'salieron de este lugar', l.salen.map(s => esc(s.nombre)))),
      ...quedaron.map(l => lista(l.nombre, 'dijeron que no están, pero antes los habían contado o los volvieron a poner: siguen en el lugar, sin número',
        l.quedan.map(q => esc(q.nombre) + (q.antes ? ` (habían contado ${esc(num(q.antes))})` : ''))))] : []),

    parrafo('Para que completen o corrijan: Satori App, Inventario, «Ver conteos», y ahí «Reabrir el conteo» o «Pedir reconteo» de un lugar, con el motivo. '
      + 'Se puede contar hasta el día siguiente al del conteo. Cuando el jefe lo cierre de nuevo, llega otro correo.', COLOR.gris),
    pie(reporte, periodo),
  ].join('\n'))
}
