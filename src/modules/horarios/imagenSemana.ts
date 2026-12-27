// Horarios · la imagen para el grupo. Se dibuja en el aparato (Canvas → PNG → menú de compartir del teléfono; si no hay, se baja).
// Lleva lo publicado y cubierto: puesto, horario y nombre por día. NUNCA horas totales, topes, avisos, motivos ni celdas sin cubrir.
// Hecha para leerse en un teléfono sin acercar: 1080 px de ancho, una columna por día casi de borde a borde y nombres grandes.
// El armado (`datosImagen`) es puro y está probado; la función nunca recibe las cuentas.
import { diasDe, esManana, filasDe, horario, letraDia, nombresCortos, NOMBRE_TIPO, rotuloSemana } from './logica'
import type { Persona, Puesto, Turno } from './tipos'

export interface FilaImagen { titulo: string; sub: string; celdas: string[][] }
export interface BloqueImagen { titulo: string; filas: FilaImagen[] }
export interface DatosImagen { titulo: string; semana: string; actualizado: string; dias: { letra: string; numero: string }[]; bloques: BloqueImagen[] }

/** Una fila por puesto y horario, con todas sus plazas juntas (dos personas = dos renglones en la celda). */
export function datosImagen(v: { lunes: string; turnos: readonly Turno[]; puestos: readonly Puesto[]; personas: readonly Persona[] }, local: string, actualizado: string): DatosImagen {
  const nombres = nombresCortos(v.personas), grupos = new Map<string, { manana: boolean; f: FilaImagen }>()
  for (const f of filasDe(v.turnos.filter(t => t.empleado_id), v.puestos, v.lunes)) {
    const clave = JSON.stringify([f.puesto.id, f.entrada, f.salida, f.tipo])
    const g = grupos.get(clave) ?? { manana: esManana(f), f: { titulo: f.puesto.nombre, sub: horario(f) + (f.tipo === 'on_call' || f.tipo === 'prueba' ? ` ${NOMBRE_TIPO[f.tipo].toLowerCase()}` : ''), celdas: diasDe(v.lunes).map(() => [] as string[]) } }
    f.celdas.forEach((t, i) => { if (t?.empleado_id) g.f.celdas[i].push(nombres.get(t.empleado_id) ?? '') })
    grupos.set(clave, g)
  }
  const todos = [...grupos.values()]
  return {
    titulo: `Horario · ${local}`, semana: `Semana ${rotuloSemana(v.lunes)}`, actualizado,
    dias: diasDe(v.lunes).map(d => ({ letra: letraDia(d), numero: String(+d.slice(8)) })),
    bloques: [{ titulo: 'Mañana', filas: todos.filter(x => x.manana).map(x => x.f) }, { titulo: 'Tarde y noche', filas: todos.filter(x => !x.manana).map(x => x.f) }].filter(b => b.filas.length > 0),
  }
}

export const ANCHO = 1080
const COL0 = 142, COL = (ANCHO - COL0) / 7, RENGLON = 42, NOMBRE_PX = 31, NOMBRE_MIN = 20
const C = { crema: '#faf8f4', papel: '#ffffff', tinta: '#1f2120', gris: '#6e706c', oro: '#b48e50', oroTexto: '#8a6a33', linea: '#e6e1d6', panel: '#f3efe7' }
const SANS = "'DM Sans', system-ui, sans-serif", SERIF = "'Cormorant Garamond', Georgia, serif"
const altoFila = (f: FilaImagen) => Math.max(2, ...f.celdas.map(c => c.length)) * RENGLON + 18
export const altoImagen = (d: DatosImagen) => 150 + 74 + d.bloques.reduce((a, b) => a + 48 + b.filas.reduce((x, f) => x + altoFila(f), 0), 0) + 30

export async function semanaPNG(d: DatosImagen): Promise<Blob | null> {
  try { await (document as Document & { fonts?: { ready: Promise<unknown> } }).fonts?.ready } catch { /* con lo que haya */ }
  const c = document.createElement('canvas')
  c.width = ANCHO; c.height = altoImagen(d)
  const x = c.getContext('2d')
  if (!x) return null
  const texto = (s: string, px: number, py: number, font: string, color: string, centro = false) => { x.font = font; x.fillStyle = color; x.textAlign = centro ? 'center' : 'left'; x.fillText(s, px, py) }
  /** El tamaño más grande que entra en `ancho`; si ni el mínimo entra, corta con «…». */
  const entra = (s: string, ancho: number, peso: number, max: number): [string, string] => {
    for (let px = max; px >= NOMBRE_MIN; px--) { x.font = `${peso} ${px}px ${SANS}`; if (x.measureText(s).width <= ancho) return [s, x.font] }
    let t = s
    while (t.length > 1 && x.measureText(`${t}…`).width > ancho) t = t.slice(0, -1)
    return [`${t}…`, x.font]
  }
  x.fillStyle = C.crema; x.fillRect(0, 0, c.width, c.height)
  texto(d.titulo, 24, 64, `600 54px ${SERIF}`, C.tinta)
  texto(d.semana, 24, 116, `600 38px ${SANS}`, C.oroTexto)
  x.textAlign = 'right'; x.font = `400 24px ${SANS}`; x.fillStyle = C.gris; x.fillText(d.actualizado, ANCHO - 24, 114)
  let y = 150
  x.fillStyle = C.tinta; x.fillRect(0, y, ANCHO, 74)
  d.dias.forEach((dia, i) => texto(`${dia.letra} ${dia.numero}`, COL0 + COL * (i + 0.5), y + 50, `600 38px ${SANS}`, C.crema, true))
  y += 74
  for (const b of d.bloques) {
    x.fillStyle = C.panel; x.fillRect(0, y, ANCHO, 48)
    texto(b.titulo.toUpperCase(), 16, y + 34, `600 25px ${SANS}`, C.oroTexto)
    y += 48
    for (const [k, f] of b.filas.entries()) {
      const alto = altoFila(f)
      x.fillStyle = k % 2 ? C.crema : C.papel; x.fillRect(0, y, ANCHO, alto)
      const [t, ft] = entra(f.titulo, COL0 - 18, 600, 30), [s, fs] = entra(f.sub, COL0 - 18, 500, 28)
      texto(t, 12, y + 40, ft, C.tinta); texto(s, 12, y + 76, fs, C.gris)
      f.celdas.forEach((nombres, i) => nombres.forEach((n, j) => {
        const [nn, fn] = entra(n, COL - 8, 600, NOMBRE_PX)
        texto(nn, COL0 + COL * (i + 0.5), y + 40 + j * RENGLON, fn, C.tinta, true)
      }))
      y += alto
      x.fillStyle = C.linea; x.fillRect(0, y - 1, ANCHO, 1)
    }
  }
  x.fillStyle = C.linea
  for (let i = 0; i < 7; i++) x.fillRect(COL0 + COL * i, 224, 1, y - 224)
  x.fillStyle = C.oro; x.fillRect(0, y, ANCHO, 4)
  return new Promise(r => c.toBlob(r, 'image/png'))
}

export type ResultadoCompartir = 'compartida' | 'bajada' | 'cancelada' | 'nada'
/** Con el menú del teléfono si acepta archivos; si no, se baja. Cancelar no es un error. */
export async function compartirSemana(d: DatosImagen, nombre: string, nav: Navigator = navigator): Promise<ResultadoCompartir> {
  const blob = await semanaPNG(d).catch(() => null)
  if (!blob) return 'nada'
  const f = new File([blob], nombre, { type: 'image/png' })
  if (typeof nav.share === 'function' && nav.canShare?.({ files: [f] })) {
    try { await nav.share({ files: [f], title: d.titulo }); return 'compartida' }
    catch (e) { if ((e as Error)?.name === 'AbortError') return 'cancelada' }
  }
  const url = URL.createObjectURL(blob), a = document.createElement('a')
  a.href = url; a.download = nombre; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
  return 'bajada'
}
